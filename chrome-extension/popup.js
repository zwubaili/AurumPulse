const floatSwitch = document.getElementById("floatSwitch");
const pillSub = document.getElementById("pillSub");
const compactRow = document.getElementById("compactRow");
const compactChk = document.getElementById("compactChk");
const themeSel = document.getElementById("themeSel");
const statusHint = document.getElementById("statusHint");
const alertBox = document.getElementById("alertBox");
const alertMsg = document.getElementById("alertMsg");
const updateBar = document.getElementById("updateBar");
const updateText = document.getElementById("updateText");
const updateBtn = document.getElementById("updateBtn");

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
  compactRow.classList.toggle("disabled", !floatEnabled);
  compactChk.disabled = !floatEnabled;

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
    updateBar.onclick = () => updateBtn.click();
  }

  if (res.activeAlert && res.activeAlert.text) {
    alertBox.style.display = "block";
    alertMsg.textContent = `🔔 ${res.activeAlert.text}`;
  }

  if (latestQuoteCache) {
    statusHint.textContent = `纯插件实时行情 · 更新于 ${latestQuoteCache.updatedAt || "--"}`;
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
  const dashUrl = chrome.runtime.getURL("dashboard.html");
  chrome.tabs.query({ url: dashUrl }, (tabs) => {
    if (tabs && tabs.length > 0) {
      chrome.tabs.update(tabs[0].id, { active: true });
      chrome.windows.update(tabs[0].windowId, { focused: true });
    } else {
      chrome.tabs.create({ url: dashUrl });
    }
  });
});

// 底部「检查更新」按钮：纯插件版直接检测 GitHub Release 并引导下载新版 zip
const CURRENT_VER = `v${chrome.runtime.getManifest().version}`;
const DEFAULT_UPDATE_TEXT = `检查更新 ${CURRENT_VER}`;
updateBtn.textContent = DEFAULT_UPDATE_TEXT;

updateBtn.addEventListener("click", () => {
  updateBtn.disabled = true;
  updateBtn.textContent = "检查中...";

  sendMsg({ type: "API_REQUEST", path: "/api/update/check", method: "GET" }, (resp) => {
    updateBtn.disabled = false;
    if (!resp || !resp.ok) {
      alert(`检查更新失败：${(resp && resp.error) || "请检查网络连接"}`);
      updateBtn.textContent = DEFAULT_UPDATE_TEXT;
      return;
    }
    const info = resp.data;
    if (!info.has_update) {
      updateBtn.textContent = "当前已是最新版";
      alert(`当前已是最新版（${info.current_version}）`);
      setTimeout(() => {
        updateBtn.textContent = DEFAULT_UPDATE_TEXT;
      }, 2000);
      return;
    }

    updateBtn.textContent = `下载新版 ${info.latest_version}`;
    updateBtn.classList.add("highlight");
    if (confirm(`发现新版本 ${info.latest_version}（当前 ${info.current_version}）！\n\n点击确定将下载新版插件包，解压覆盖原目录后在扩展页点刷新 ↻ 即可（持仓与预警数据不会丢失）。`)) {
      chrome.tabs.create({ url: info.download_url || info.release_url });
    }
  });
});
