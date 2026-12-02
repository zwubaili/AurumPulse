const floatSwitch = document.getElementById("floatSwitch");
const pillSub = document.getElementById("pillSub");
const compactChk = document.getElementById("compactChk");
const themeSel = document.getElementById("themeSel");
const statusHint = document.getElementById("statusHint");
const alertBox = document.getElementById("alertBox");
const alertMsg = document.getElementById("alertMsg");
const updateBar = document.getElementById("updateBar");
const updateText = document.getElementById("updateText");

const mediaDark = window.matchMedia("(prefers-color-scheme: dark)");
let settings = { compact: false, themeMode: "system", pos: null };
let floatEnabled = false;
let currentTab = null;

function applyTheme(mode) {
  const resolved = mode === "system" ? (mediaDark.matches ? "dark" : "light") : mode;
  document.documentElement.setAttribute("data-theme", resolved);
}

mediaDark.addEventListener("change", () => {
  if (settings.themeMode === "system") applyTheme("system");
});

function canShowOnTab(tab) {
  if (!tab || !tab.url) return false;
  if (!tab.url.startsWith("http://") && !tab.url.startsWith("https://")) return false;
  try {
    const u = new URL(tab.url);
    if (u.hostname === "127.0.0.1" && u.port === "8765") return false;
  } catch (_) {}
  return true;
}

function sendMsg(msg, cb) {
  chrome.runtime.sendMessage(msg, (resp) => {
    void chrome.runtime.lastError;
    if (cb) cb(resp);
  });
}

function renderSwitchUI(quote) {
  floatSwitch.checked = floatEnabled;
  if (floatEnabled) {
    const px = quote && quote.au9999 && quote.au9999.price ? `¥${Number(quote.au9999.price).toFixed(2)}` : "跟随当前页";
    pillSub.textContent = `(${px})`;
  } else {
    pillSub.textContent = "(已关闭)";
  }
}

chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  currentTab = tabs && tabs[0] ? tabs[0] : null;
});

let latestQuoteCache = null;

chrome.storage.local.get(["settings", "floatEnabled", "latestQuote", "activeAlert", "updateInfo"], (res) => {
  if (res.settings) settings = { ...settings, ...res.settings };
  floatEnabled = !!res.floatEnabled;
  latestQuoteCache = res.latestQuote || null;

  applyTheme(settings.themeMode || "system");
  compactChk.checked = !!settings.compact;
  themeSel.value = settings.themeMode || "system";

  if (res.updateInfo && res.updateInfo.version) {
    updateBar.style.display = "flex";
    updateText.textContent = `🎉 发现新版本 ${res.updateInfo.version}`;
    updateBar.onclick = () => chrome.tabs.create({ url: res.updateInfo.url });
  }

  if (res.activeAlert && res.activeAlert.text) {
    alertBox.style.display = "block";
    alertMsg.textContent = `🔔 ${res.activeAlert.text}`;
  }

  if (latestQuoteCache) {
    const src = latestQuoteCache.source === "local" ? "已联动本地终端" : "直连实时行情";
    statusHint.textContent = `${src} · 更新于 ${latestQuoteCache.updatedAt}`;
  }

  renderSwitchUI(latestQuoteCache);
});

floatSwitch.addEventListener("change", async () => {
  const wantOn = floatSwitch.checked;
  if (!wantOn) {
    sendMsg({ type: "HIDE_FLOAT" }, () => {
      floatEnabled = false;
      renderSwitchUI(latestQuoteCache);
    });
    return;
  }

  const targetId = currentTab && canShowOnTab(currentTab) ? currentTab.id : null;
  if (targetId !== null) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: targetId },
        files: ["content.js"],
      });
    } catch (_) {}
  }

  sendMsg({ type: "SHOW_FLOAT", tabId: targetId }, () => {
    floatEnabled = true;
    renderSwitchUI(latestQuoteCache);
  });
});

document.getElementById("dismissAlertBtn").addEventListener("click", () => {
  sendMsg({ type: "DISMISS_ALERT" }, () => {
    alertBox.style.display = "none";
  });
});

compactChk.addEventListener("change", () => {
  settings.compact = compactChk.checked;
  chrome.storage.local.set({ settings });
});

themeSel.addEventListener("change", () => {
  settings.themeMode = themeSel.value;
  applyTheme(settings.themeMode);
  chrome.storage.local.set({ settings });
});

document.getElementById("openAppBtn").addEventListener("click", () => {
  chrome.tabs.create({ url: "http://127.0.0.1:8765" });
});
