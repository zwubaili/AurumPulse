// AurumPulse Chrome Extension - Background Service Worker
// 支持：
// 1. 优先从本地 AurumPulse 终端拉取行情、持仓浮盈与价格预警；未启动时降级直连公开行情
// 2. 触发预警时：工具栏角标交替闪烁 + Windows/Chrome 系统级桌面弹窗 + 同步所有网页悬浮条呼吸灯高亮

const LOCAL_BASE = "http://127.0.0.1:8765";
const TROY_OUNCE_GRAMS = 31.1034768;

const DEFAULT_SETTINGS = {
  enabled: true,
  compact: false,
  themeMode: "system",
  pos: null,
};

let blinkTimer = null;
let blinkPhase = false;
let latestAuPriceText = "";
let latestAuUp = true;

function updateNormalBadge() {
  if (!latestAuPriceText) return;
  chrome.action.setBadgeText({ text: latestAuPriceText });
  chrome.action.setBadgeBackgroundColor({
    color: latestAuUp ? "#e25d88" : "#189e8e",
  });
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
    return {
      source: "local",
      updatedAt: market.updated_at,
      au9999: market.au9999,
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
    au9999: { price: auPrice, change: auChange, change_pct: auPct },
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

  // 触发 Windows / Chrome 系统级弹窗通知
  chrome.notifications.create(`aurum-alert-${alertPayload.id}`, {
    type: "basic",
    iconUrl: "icon.png",
    title: "🔔 AurumPulse 黄金价格预警",
    message: alertPayload.text,
    priority: 2,
  });
}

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
  }

  await chrome.storage.local.set({ latestQuote: quote });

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

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.local.get("settings");
  if (!cur.settings) {
    await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  }
  chrome.alarms.create("aurum_poll", { periodInMinutes: 0.25 });
  refreshQuote();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create("aurum_poll", { periodInMinutes: 0.25 });
  refreshQuote();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "aurum_poll") {
    refreshQuote();
  }
});

chrome.notifications.onClicked.addListener(() => {
  chrome.tabs.create({ url: LOCAL_BASE });
  chrome.storage.local.remove("activeAlert");
  stopBadgeBlink();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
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
});
