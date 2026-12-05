/**
 * AurumPulse v2.0.0 后台 Service Worker（100% 纯浏览器插件，零本地后端依赖）
 */
importScripts("engine.js");

let latestQuote = null;
let activeAlert = null;
let floatEnabled = false;
let activeFloatTabId = null;

function isWebTab(tab) {
  if (!tab || !tab.url) return false;
  return tab.url.startsWith("http://") || tab.url.startsWith("https://");
}

function updateBadge(quote) {
  if (activeAlert) {
    chrome.action.setBadgeText({ text: "!" });
    chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
    return;
  }
  if (!quote || !quote.au9999 || !quote.au9999.price) {
    chrome.action.setBadgeText({ text: "" });
    return;
  }
  const price = Math.round(Number(quote.au9999.price));
  const isOpen = quote.platform ? quote.platform.is_open : true;
  chrome.action.setBadgeText({ text: String(price) });
  chrome.action.setBadgeBackgroundColor({
    color: isOpen ? (Number(quote.au9999.change) >= 0 ? "#d9468f" : "#16a34a") : "#64748b",
  });
}

function broadcastFloatState() {
  chrome.storage.local.set({ floatEnabled, activeTabId: activeFloatTabId });
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (!isWebTab(tab)) continue;
      chrome.tabs.sendMessage(
        tab.id,
        { type: "SYNC_TAB_STATE", myTabId: tab.id, activeTabId: activeFloatTabId },
        () => { void chrome.runtime.lastError; }
      );
    }
  });
}

async function refreshQuote() {
  try {
    const market = await getMarketData(false);
    const activeQuote = market.platform?.active_quote || market.au9999;
    const portfolio = await computePortfolio(activeQuote.price);

    latestQuote = {
      source: "standalone",
      updatedAt: (market.updated_at || "").slice(11, 19),
      au9999: activeQuote,
      xau_usd: market.xau_usd,
      platform: market.platform,
      market_status: market.market_status,
      portfolio,
      pnl: portfolio.summary.total_grams > 0 ? portfolio.summary.unrealized_pnl_cny : null,
    };

    if (market.triggered_alerts && market.triggered_alerts.length > 0) {
      const a = market.triggered_alerts[0];
      const dir = a.condition === "above" ? "突破" : "跌破";
      const sym = a.symbol === "AU9999" ? (market.platform?.source_label || "国内金价") : "XAU/USD";
      const text = `${sym} 已${dir} ${a.target_price}（现价 ${a.current_price}）`;
      activeAlert = { text, time: Date.now() };
      chrome.storage.local.set({ activeAlert });
      chrome.notifications.create(`aurum_alert_${Date.now()}`, {
        type: "basic",
        iconUrl: "icon.png",
        title: "AurumPulse 黄金价格预警",
        message: text,
        priority: 2,
      });
    }

    chrome.storage.local.set({ latestQuote });
    updateBadge(latestQuote);
    broadcastFloatState();
  } catch (_) {}
}

async function checkUpdateInBackground() {
  try {
    const info = await checkGitHubUpdate();
    if (info.has_update) {
      await chrome.storage.local.set({
        updateInfo: {
          version: info.latest_version,
          download_url: info.download_url,
          release_url: info.release_url,
        },
      });
    } else {
      await chrome.storage.local.remove("updateInfo");
    }
  } catch (_) {}
}

async function initOnWake() {
  const res = await chrome.storage.local.get(["floatEnabled", "activeAlert", "latestQuote"]);
  floatEnabled = !!res.floatEnabled;
  activeAlert = res.activeAlert || null;
  latestQuote = res.latestQuote || null;
  updateBadge(latestQuote);
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create("poll_quote", { periodInMinutes: 1 });
  chrome.alarms.create("check_update", { periodInMinutes: 720 });
  refreshQuote();
  checkUpdateInBackground();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create("poll_quote", { periodInMinutes: 1 });
  chrome.alarms.create("check_update", { periodInMinutes: 720 });
  initOnWake().then(refreshQuote);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "poll_quote") refreshQuote();
  if (alarm.name === "check_update") checkUpdateInBackground();
});

chrome.tabs.onActivated.addListener((info) => {
  if (!floatEnabled) return;
  activeFloatTabId = info.tabId;
  broadcastFloatState();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "API_REQUEST") {
    handleApiRequest(msg.path, msg.method || "GET", msg.body || {})
      .then((data) => {
        if (msg.path === "/api/platform" || msg.path.startsWith("/api/transactions") || msg.path.startsWith("/api/alerts")) {
          refreshQuote();
        }
        sendResponse({ ok: true, data });
      })
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "GET_MY_TAB_ID") {
    sendResponse({ tabId: sender?.tab?.id ?? null, activeTabId: activeFloatTabId });
    return true;
  }

  if (msg.type === "SHOW_FLOAT") {
    floatEnabled = true;
    activeFloatTabId = msg.tabId ?? sender?.tab?.id ?? null;
    chrome.storage.local.set({ floatEnabled: true, activeTabId: activeFloatTabId });
    broadcastFloatState();
    refreshQuote();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "HIDE_FLOAT") {
    floatEnabled = false;
    activeFloatTabId = null;
    chrome.storage.local.set({ floatEnabled: false, activeTabId: null });
    broadcastFloatState();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "DISMISS_ALERT") {
    activeAlert = null;
    chrome.storage.local.remove("activeAlert");
    updateBadge(latestQuote);
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "GET_STATE") {
    const tabId = sender?.tab?.id ?? null;
    const visible = floatEnabled && tabId !== null && tabId === activeFloatTabId;
    sendResponse({ quote: latestQuote, visible });
    return true;
  }
});

initOnWake();
