// AurumPulse Chrome Extension - Background Service Worker
// 极简排他逻辑：全浏览器仅维护唯一 activeTabId，点击显示时自动重置位置并仅在当前页置顶显示

const LOCAL_BASE = "http://127.0.0.1:8765";
const TROY_OUNCE_GRAMS = 31.1034768;
const GITHUB_LATEST_API = "https://api.github.com/repos/zwubaili/AurumPulse/releases/latest";

function compareSemver(a, b) {
  const pa = String(a || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

async function checkGithubUpdate() {
  try {
    const res = await fetch(GITHUB_LATEST_API, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) return;
    const data = await res.json();
    const latest = (data.tag_name || "").trim();
    const current = chrome.runtime.getManifest().version;
    if (latest && compareSemver(latest, current) > 0) {
      await chrome.storage.local.set({
        updateInfo: {
          version: latest,
          url: data.html_url || "https://github.com/zwubaili/AurumPulse/releases/latest",
        },
      });
    } else {
      await chrome.storage.local.remove("updateInfo");
    }
  } catch (_) {}
}

const DEFAULT_SETTINGS = {
  compact: false,
  themeMode: "system",
  pos: null,
};

let blinkTimer = null;
let blinkPhase = false;
let latestAuPriceText = "";
let latestAuUp = true;
let latestAuOpen = true;

function isDomesticMarketOpen() {
  const now = new Date();
  const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
  const wd = bj.getDay();
  const hm = bj.getHours() * 60 + bj.getMinutes();

  if (wd >= 1 && wd <= 5 && ((hm >= 540 && hm < 690) || (hm >= 810 && hm < 900) || hm >= 1260)) {
    return true;
  }
  if (wd >= 2 && wd <= 6 && hm < 150) {
    return true;
  }
  return false;
}

function updateNormalBadge() {
  if (!latestAuPriceText) return;
  chrome.action.setBadgeText({ text: latestAuPriceText });
  const bgColor = !latestAuOpen ? "#71717a" : latestAuUp ? "#e25d88" : "#189e8e";
  chrome.action.setBadgeBackgroundColor({ color: bgColor });
}

function startBadgeBlink() {
  if (blinkTimer) return;
  blinkPhase = false;
  blinkTimer = setInterval(() => {
    blinkPhase = !blinkPhase;
    if (blinkPhase) {
      chrome.action.setBadgeText({ text: "预警" });
      chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
    } else {
      chrome.action.setBadgeText({ text: latestAuPriceText || "!" });
      chrome.action.setBadgeBackgroundColor({ color: "#f43f5e" });
    }
  }, 700);
}

function stopBadgeBlink() {
  if (blinkTimer) {
    clearInterval(blinkTimer);
    blinkTimer = null;
  }
  updateNormalBadge();
}

async function fetchFromLocalServer() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const [mRes, pRes] = await Promise.all([
      fetch(`${LOCAL_BASE}/api/market`, { signal: controller.signal }),
      fetch(`${LOCAL_BASE}/api/portfolio`, { signal: controller.signal }),
    ]);
    if (!mRes.ok) throw new Error("local market failed");
    const market = await mRes.json();
    const portfolio = pRes.ok ? await pRes.json() : null;
    const activeAu = (market.platform && market.platform.active_quote) || market.au9999;
    return {
      source: "local",
      updatedAt: market.updated_at,
      uiState: market.ui_state || null,
      platform: market.platform || null,
      au9999: activeAu,
      xau_usd: market.xau_usd,
      pnl: portfolio ? portfolio.summary.unrealized_pnl_cny : null,
      pnlPct: portfolio ? portfolio.summary.unrealized_pnl_pct : null,
      triggeredAlerts: market.triggered_alerts || [],
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDirectSina() {
  const res = await fetch("https://hq.sinajs.cn/list=hf_XAU,nf_AU0,fx_susdcny", {
    headers: { Referer: "https://finance.sina.com.cn/" },
  });
  const buf = await res.arrayBuffer();
  const text = new TextDecoder("gbk").decode(buf);
  const map = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/var hq_str_(\w+)="(.*)";/);
    if (m) map[m[1]] = m[2].split(",");
  }

  const xau = map.hf_XAU || [];
  const au = map.nf_AU0 || [];
  const fx = map.fx_susdcny || [];

  const usdCny = parseFloat(fx[1]) || 7.24;
  let xauPrice = parseFloat(xau[0]) || 0;
  let xauPrev = parseFloat(xau[7]) || xauPrice;
  let auPrice = parseFloat(au[8]) || 0;
  let auPrev = parseFloat(au[5]) || auPrice;

  if (!auPrice && xauPrice) {
    auPrice = Number(((xauPrice * usdCny) / TROY_OUNCE_GRAMS).toFixed(2));
    auPrev = auPrice;
  }
  if (!xauPrice && auPrice) {
    xauPrice = Number(((auPrice * TROY_OUNCE_GRAMS) / usdCny).toFixed(2));
    xauPrev = xauPrice;
  }

  const auChange = Number((auPrice - auPrev).toFixed(2));
  const auPct = auPrev ? Number(((auChange / auPrev) * 100).toFixed(2)) : 0;
  const xauChange = Number((xauPrice - xauPrev).toFixed(2));
  const xauPct = xauPrev ? Number(((xauChange / xauPrev) * 100).toFixed(2)) : 0;

  return {
    source: "direct",
    updatedAt: new Date().toTimeString().slice(0, 8),
    au9999: { price: auPrice, change: auChange, change_pct: auPct, market_open: isDomesticMarketOpen() },
    xau_usd: { price: xauPrice, change: xauChange, change_pct: xauPct },
    pnl: null,
    pnlPct: null,
    triggeredAlerts: [],
  };
}

async function handleTriggeredAlerts(list) {
  if (!list || !list.length) return;

  const messages = list.map((a) => {
    const sym = a.symbol === "AU9999" ? "国内 AU9999" : "国际 XAU/USD";
    const dir = a.condition === "above" ? "突破" : "跌破";
    return `${sym} 已${dir}目标价 ${a.target_price}（现价 ${a.current_price}）${a.note ? " · " + a.note : ""}`;
  });

  const alertPayload = {
    id: Date.now(),
    time: new Date().toTimeString().slice(0, 8),
    text: messages.join(" ｜ "),
  };

  await chrome.storage.local.set({ activeAlert: alertPayload });
  startBadgeBlink();

  chrome.notifications.create(`aurum-alert-${alertPayload.id}`, {
    type: "basic",
    iconUrl: "icon.png",
    title: "🔔 AurumPulse 黄金价格预警",
    message: alertPayload.text,
    priority: 2,
  });
}

let lastSyncedUiTs = 0;

function pushUiStateToLocal(patch) {
  const ts = Date.now();
  lastSyncedUiTs = ts;
  fetch(`${LOCAL_BASE}/api/ui-state`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...patch, updated_ts: ts }),
  }).catch(() => {});
}

async function applyServerUiState(st) {
  if (!st || !st.updated_ts || st.updated_ts <= lastSyncedUiTs) return;
  lastSyncedUiTs = st.updated_ts;
  const cur = await chrome.storage.local.get(["settings", "floatEnabled"]);
  const nextSettings = {
    ...DEFAULT_SETTINGS,
    ...(cur.settings || {}),
    compact: !!st.compact,
    pos: st.pos ?? null,
  };
  await chrome.storage.local.set({
    settings: nextSettings,
    floatEnabled: !!st.float_enabled,
    ...(st.float_enabled ? {} : { activeTabId: null }),
  });
  if (st.float_enabled) {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs[0] && tabs[0].id) {
      syncActiveTab(tabs[0].id);
    }
  }
}

// 插件侧（拖动位置、极简胶囊模式）变更时，自动同步给本地终端
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.settings && changes.settings.newValue) {
    const s = changes.settings.newValue;
    pushUiStateToLocal({ compact: !!s.compact, pos: s.pos ?? null });
  }
});

async function refreshQuote() {
  let quote = null;
  try {
    quote = await fetchFromLocalServer();
  } catch (_) {
    try {
      quote = await fetchDirectSina();
    } catch (_) {
      return;
    }
  }

  const au = quote.au9999;
  if (au && au.price) {
    latestAuPriceText = String(Math.round(au.price));
    latestAuUp = au.change >= 0;
    latestAuOpen = typeof au.market_open === "boolean" ? au.market_open : isDomesticMarketOpen();
  }

  await chrome.storage.local.set({ latestQuote: quote });
  if (quote.uiState) {
    await applyServerUiState(quote.uiState);
  }

  if (quote.triggeredAlerts && quote.triggeredAlerts.length) {
    await handleTriggeredAlerts(quote.triggeredAlerts);
  } else {
    const stored = await chrome.storage.local.get("activeAlert");
    if (stored.activeAlert) {
      startBadgeBlink();
    } else {
      stopBadgeBlink();
    }
  }
}

async function syncActiveTab(tabId) {
  const res = await chrome.storage.local.get("floatEnabled");
  if (!res.floatEnabled) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || !tab.url || (!tab.url.startsWith("http://") && !tab.url.startsWith("https://"))) {
      await chrome.storage.local.set({ activeTabId: null });
      return;
    }
    const u = new URL(tab.url);
    if (u.hostname === "127.0.0.1" && u.port === "8765") {
      await chrome.storage.local.set({ activeTabId: null });
      return;
    }
    // 换页面时若该旧标签页还没注入脚本，自动补注，确保切换标签页无缝保持显示
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    } catch (_) {}
    await chrome.storage.local.set({ activeTabId: tabId });
    chrome.tabs.sendMessage(tabId, { type: "SYNC_TAB_STATE", myTabId: tabId, activeTabId: tabId }, () => {
      void chrome.runtime.lastError;
    });
  } catch (_) {}
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  syncActiveTab(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab && tab.active) {
    syncActiveTab(tabId);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const res = await chrome.storage.local.get("activeTabId");
  if (res.activeTabId === tabId) {
    await chrome.storage.local.set({ activeTabId: null });
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.local.get("settings");
  if (!cur.settings) {
    await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  }
  await chrome.storage.local.set({ floatEnabled: false, activeTabId: null });
  chrome.alarms.create("aurum_poll", { periodInMinutes: 0.25 });
  chrome.alarms.create("aurum_update_check", { periodInMinutes: 720 });
  refreshQuote();
  checkGithubUpdate();
});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.storage.local.set({ activeTabId: null });
  chrome.alarms.create("aurum_poll", { periodInMinutes: 0.25 });
  chrome.alarms.create("aurum_update_check", { periodInMinutes: 720 });
  refreshQuote();
  checkGithubUpdate();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "aurum_poll") {
    refreshQuote();
  } else if (alarm.name === "aurum_update_check") {
    checkGithubUpdate();
  }
});

chrome.notifications.onClicked.addListener(() => {
  chrome.tabs.create({ url: LOCAL_BASE });
  chrome.storage.local.remove("activeAlert");
  stopBadgeBlink();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;

  if (msg.type === "GET_MY_TAB_ID") {
    sendResponse({ tabId: sender.tab ? sender.tab.id : null });
    return;
  }

  if (msg.type === "REFRESH_NOW") {
    refreshQuote().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "DISMISS_ALERT") {
    chrome.storage.local.remove("activeAlert").then(() => {
      stopBadgeBlink();
      sendResponse({ ok: true });
    });
    return true;
  }

  // 显示悬浮条：开启跟随（换页面自动保持）+ 自动重置位置 + 仅当前活跃页唯一显示
  if (msg.type === "SHOW_FLOAT") {
    const targetTabId = msg.tabId ?? (sender.tab ? sender.tab.id : null);
    chrome.storage.local.get("settings", async (res) => {
      const nextSettings = { ...DEFAULT_SETTINGS, ...(res.settings || {}), pos: null };
      await chrome.storage.local.set({
        settings: nextSettings,
        floatEnabled: true,
        activeTabId: targetTabId,
      });
      pushUiStateToLocal({ float_enabled: true, compact: !!nextSettings.compact, pos: null });
      if (targetTabId !== null) {
        chrome.tabs.sendMessage(
          targetTabId,
          { type: "SYNC_TAB_STATE", myTabId: targetTabId, activeTabId: targetTabId },
          () => {
            void chrome.runtime.lastError;
          }
        );
      }
      sendResponse({ ok: true, floatEnabled: true, activeTabId: targetTabId });
    });
    return true;
  }

  // 关闭悬浮条：全局关闭并同步给本地终端
  if (msg.type === "HIDE_FLOAT") {
    pushUiStateToLocal({ float_enabled: false });
    chrome.storage.local.set({ floatEnabled: false, activeTabId: null }).then(() => {
      sendResponse({ ok: true, floatEnabled: false, activeTabId: null });
    });
    return true;
  }
});
