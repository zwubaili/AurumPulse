const enabledChk = document.getElementById("enabledChk");
const compactChk = document.getElementById("compactChk");
const themeSel = document.getElementById("themeSel");
const statusHint = document.getElementById("statusHint");

let settings = { enabled: true, compact: false, themeMode: "system", pos: null };

const alertBox = document.getElementById("alertBox");
const alertMsg = document.getElementById("alertMsg");

chrome.storage.local.get(["settings", "latestQuote", "activeAlert"], (res) => {
  if (res.settings) settings = { ...settings, ...res.settings };
  enabledChk.checked = !!settings.enabled;
  compactChk.checked = !!settings.compact;
  themeSel.value = settings.themeMode || "system";

  if (res.activeAlert && res.activeAlert.text) {
    alertBox.style.display = "block";
    alertMsg.textContent = `🔔 ${res.activeAlert.text}`;
  }

  if (res.latestQuote) {
    const src = res.latestQuote.source === "local" ? "已联动本地终端（含实时浮盈）" : "直连公开实时行情";
    statusHint.textContent = `${src} · 更新于 ${res.latestQuote.updatedAt}`;
  }
});

document.getElementById("dismissAlertBtn").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "DISMISS_ALERT" }, () => {
    alertBox.style.display = "none";
  });
});

function save() {
  chrome.storage.local.set({ settings });
}

enabledChk.addEventListener("change", () => {
  settings.enabled = enabledChk.checked;
  save();
});

compactChk.addEventListener("change", () => {
  settings.compact = compactChk.checked;
  save();
});

themeSel.addEventListener("change", () => {
  settings.themeMode = themeSel.value;
  save();
});

document.getElementById("openAppBtn").addEventListener("click", () => {
  chrome.tabs.create({ url: "http://127.0.0.1:8765" });
});

document.getElementById("resetPosBtn").addEventListener("click", () => {
  settings.pos = null;
  save();
});
