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

// 底部「检查更新」按钮：不跳转网页；无更新弹出提示，有更新直接后台自动更新
const CURRENT_VER = `v${chrome.runtime.getManifest().version}`;
const DEFAULT_UPDATE_TEXT = `检查更新 ${CURRENT_VER}`;
updateBtn.textContent = DEFAULT_UPDATE_TEXT;

updateBtn.addEventListener("click", async () => {
  const LOCAL_BASE = "http://127.0.0.1:8765";
  updateBtn.disabled = true;
  updateBtn.textContent = "检查中...";

  try {
    const checkRes = await fetch(`${LOCAL_BASE}/api/update/check`);
    const info = await checkRes.json();
    if (!checkRes.ok) throw new Error(info.error || "检查更新失败");

    if (!info.has_update) {
      updateBtn.textContent = "当前已是最新版";
      alert(`当前已是最新版（${info.current_version}）`);
      setTimeout(() => {
        updateBtn.textContent = DEFAULT_UPDATE_TEXT;
      }, 2000);
      return;
    }

    // 有新版本：直接后台自动更新，不跳转
    updateBtn.textContent = `正在后台更新 ${info.latest_version}...`;
    updateBtn.classList.add("highlight");
    statusHint.textContent = `发现新版本 ${info.latest_version}，正在后台自动更新...`;

    const applyRes = await fetch(`${LOCAL_BASE}/api/update/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await applyRes.json();
    if (!applyRes.ok) throw new Error(data.error || "自动更新失败");

    updateBtn.textContent = `已更新至 ${info.latest_version}`;
    updateBtn.classList.remove("highlight");
    statusHint.textContent = data.message || `已自动更新至 ${info.latest_version}`;
    alert(`${data.message}\n\n服务正在后台自动重启；请到扩展管理页点一下刷新 ↻ 生效新版插件。`);
  } catch (err) {
    const msg = err && err.message && !err.message.includes("Failed to fetch")
      ? err.message
      : "未连接到本地服务，请先启动 AurumPulse（双击 start.bat）后再检查更新。";
    alert(msg);
    updateBtn.textContent = DEFAULT_UPDATE_TEXT;
    updateBtn.classList.remove("highlight");
  } finally {
    updateBtn.disabled = false;
  }
});
