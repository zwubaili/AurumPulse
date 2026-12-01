// AurumPulse Chrome Extension - Content Script (Shadow DOM 隔离的常驻轻量悬浮条 + 呼吸灯预警提醒)

(() => {
  if (window.top !== window) return;
  if (document.getElementById("aurumpulse-ext-host")) return;

  const host = document.createElement("div");
  host.id = "aurumpulse-ext-host";
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;right:20px;bottom:20px;";
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <style>
      :host {
        --bg: rgba(255, 255, 255, 0.92);
        --border: rgba(228, 231, 236, 0.95);
        --text: #16181d;
        --muted: #667085;
        --hover: rgba(15, 23, 42, 0.06);
        --up: #e25d88;
        --down: #189e8e;
        --gold: #f59e0b;
        --shadow: 0 10px 28px rgba(16, 24, 40, 0.16);
      }
      :host([data-theme="dark"]) {
        --bg: rgba(23, 26, 33, 0.92);
        --border: rgba(42, 48, 61, 0.95);
        --text: #eef1f6;
        --muted: #939db0;
        --hover: rgba(255, 255, 255, 0.08);
        --up: #f48fb1;
        --down: #4fd1c5;
        --gold: #fbbf24;
        --shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
      }
      .wrap {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 6px;
      }
      .alert-toast {
        display: none;
        align-items: center;
        gap: 8px;
        max-width: 340px;
        padding: 7px 11px;
        border-radius: 12px;
        background: var(--bg);
        border: 1px solid var(--gold);
        box-shadow: 0 8px 24px rgba(245, 158, 11, 0.28);
        color: var(--text);
        font-size: 12px;
        line-height: 1.35;
      }
      .alert-toast.show { display: inline-flex; }
      .alert-ok {
        border: none;
        border-radius: 7px;
        background: var(--gold);
        color: #16181d;
        font-size: 11px;
        font-weight: 700;
        padding: 3px 8px;
        cursor: pointer;
        white-space: nowrap;
      }
      @keyframes pulseRing {
        0% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.55), var(--shadow); }
        70% { box-shadow: 0 0 0 10px rgba(245, 158, 11, 0), var(--shadow); }
        100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0), var(--shadow); }
      }
      .bar {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        padding: 7px 11px;
        border-radius: 999px;
        background: var(--bg);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        border: 1px solid var(--border);
        box-shadow: var(--shadow);
        color: var(--text);
        user-select: none;
        font-variant-numeric: tabular-nums;
      }
      .bar.alerting {
        border-color: var(--gold);
        animation: pulseRing 1.4s infinite;
      }
      .bar.hidden { display: none; }
      .bar.compact .extra { display: none; }
      .drag {
        cursor: grab;
        color: var(--muted);
        font-size: 13px;
        letter-spacing: -2px;
        padding: 2px 4px;
      }
      .drag:active { cursor: grabbing; }
      .items {
        display: inline-flex;
        align-items: center;
        gap: 9px;
      }
      .item {
        display: inline-flex;
        align-items: baseline;
        gap: 5px;
        white-space: nowrap;
      }
      .lbl {
        font-size: 11px;
        color: var(--muted);
        font-weight: 500;
      }
      .val {
        font-size: 13px;
        font-weight: 700;
      }
      .pct {
        font-size: 11px;
        font-weight: 600;
      }
      .up { color: var(--up); }
      .down { color: var(--down); }
      .sep {
        width: 1px;
        height: 13px;
        background: var(--border);
      }
      .ops {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        margin-left: 2px;
      }
      .icon-btn {
        width: 22px;
        height: 22px;
        border: none;
        border-radius: 50%;
        background: transparent;
        color: var(--muted);
        font-size: 13px;
        line-height: 1;
        cursor: pointer;
        display: grid;
        place-items: center;
      }
      .icon-btn:hover {
        background: var(--hover);
        color: var(--text);
      }
    </style>
    <div class="wrap">
      <div class="alert-toast" id="alertToast">
        <span id="alertText">🔔 价格预警触发</span>
        <button class="alert-ok" id="alertDismissBtn">知道了</button>
      </div>
      <div class="bar" id="bar">
        <div class="drag" id="drag" title="按住拖动到浏览器任意位置">⋮⋮</div>
        <div class="items">
          <div class="item">
            <span class="lbl">AU9999</span>
            <span class="val" id="auVal">--</span>
            <span class="pct" id="auPct">--</span>
          </div>
          <span class="sep extra"></span>
          <div class="item extra">
            <span class="lbl">XAU</span>
            <span class="val" id="xauVal">--</span>
            <span class="pct" id="xauPct">--</span>
          </div>
          <span class="sep extra" id="pnlSep" style="display:none"></span>
          <div class="item extra" id="pnlItem" style="display:none">
            <span class="lbl">浮盈</span>
            <span class="val" id="pnlVal">--</span>
          </div>
        </div>
        <div class="ops">
          <button class="icon-btn" id="openBtn" title="打开本地完整黄金终端">↗</button>
          <button class="icon-btn" id="compactBtn" title="收起 / 展开">−</button>
          <button class="icon-btn" id="hideBtn" title="隐藏悬浮条（可在右上角插件图标重新开启）">×</button>
        </div>
      </div>
    </div>
  `;

  const bar = shadow.getElementById("bar");
  const drag = shadow.getElementById("drag");
  const compactBtn = shadow.getElementById("compactBtn");
  const hideBtn = shadow.getElementById("hideBtn");
  const openBtn = shadow.getElementById("openBtn");
  const alertToast = shadow.getElementById("alertToast");
  const alertText = shadow.getElementById("alertText");
  const alertDismissBtn = shadow.getElementById("alertDismissBtn");

  const mediaDark = window.matchMedia("(prefers-color-scheme: dark)");
  let settings = { enabled: true, compact: false, themeMode: "system", pos: null };

  function applyTheme(mode) {
    const resolved = mode === "system" ? (mediaDark.matches ? "dark" : "light") : mode;
    host.setAttribute("data-theme", resolved);
  }

  mediaDark.addEventListener("change", () => {
    if (settings.themeMode === "system") applyTheme("system");
  });

  function applyPosition(pos) {
    if (!pos) return;
    const left = Math.max(8, Math.min(window.innerWidth - 150, pos.left));
    const top = Math.max(8, Math.min(window.innerHeight - 48, pos.top));
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;
    host.style.right = "auto";
    host.style.bottom = "auto";
  }

  function applySettings(s) {
    settings = { ...settings, ...s };
    bar.classList.toggle("hidden", !settings.enabled);
    bar.classList.toggle("compact", !!settings.compact);
    compactBtn.textContent = settings.compact ? "+" : "−";
    applyTheme(settings.themeMode || "system");
    if (settings.pos) applyPosition(settings.pos);
  }

  function applyAlert(alertObj) {
    if (alertObj && alertObj.text) {
      bar.classList.add("alerting");
      alertText.textContent = `🔔 ${alertObj.text}`;
      alertToast.classList.add("show");
    } else {
      bar.classList.remove("alerting");
      alertToast.classList.remove("show");
    }
  }

  function fmt(n, d = 2) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return "--";
    return Number(n).toFixed(d);
  }

  function sign(n, d = 2) {
    const v = Number(n);
    if (Number.isNaN(v)) return "--";
    return `${v > 0 ? "+" : ""}${v.toFixed(d)}`;
  }

  function renderQuote(q) {
    if (!q || !q.au9999) return;
    const au = q.au9999;
    const xau = q.xau_usd;
    const auCls = au.change >= 0 ? "up" : "down";
    const xauCls = xau.change >= 0 ? "up" : "down";

    const auVal = shadow.getElementById("auVal");
    const auPct = shadow.getElementById("auPct");
    auVal.textContent = `¥${fmt(au.price)}`;
    auVal.className = `val ${auCls}`;
    auPct.textContent = `${sign(au.change_pct)}%`;
    auPct.className = `pct ${auCls}`;

    const xauVal = shadow.getElementById("xauVal");
    const xauPct = shadow.getElementById("xauPct");
    xauVal.textContent = `$${fmt(xau.price)}`;
    xauVal.className = `val ${xauCls}`;
    xauPct.textContent = `${sign(xau.change_pct)}%`;
    xauPct.className = `pct ${xauCls}`;

    const pnlItem = shadow.getElementById("pnlItem");
    const pnlSep = shadow.getElementById("pnlSep");
    const pnlVal = shadow.getElementById("pnlVal");
    if (q.pnl !== null && q.pnl !== undefined) {
      pnlItem.style.display = "";
      pnlSep.style.display = "";
      pnlVal.textContent = sign(q.pnl);
      pnlVal.className = `val ${q.pnl === 0 ? "" : q.pnl > 0 ? "up" : "down"}`;
    } else {
      pnlItem.style.display = "none";
      pnlSep.style.display = "none";
    }
  }

  let dragging = false;
  let ox = 0;
  let oy = 0;

  drag.addEventListener("pointerdown", (e) => {
    dragging = true;
    const rect = host.getBoundingClientRect();
    ox = e.clientX - rect.left;
    oy = e.clientY - rect.top;
    drag.setPointerCapture(e.pointerId);
  });

  drag.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const rect = host.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, e.clientX - ox));
    const top = Math.max(8, Math.min(window.innerHeight - rect.height - 8, e.clientY - oy));
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;
    host.style.right = "auto";
    host.style.bottom = "auto";
  });

  drag.addEventListener("pointerup", (e) => {
    if (!dragging) return;
    dragging = false;
    drag.releasePointerCapture(e.pointerId);
    const rect = host.getBoundingClientRect();
    settings.pos = { left: rect.left, top: rect.top };
    chrome.storage.local.set({ settings });
  });

  compactBtn.addEventListener("click", () => {
    settings.compact = !settings.compact;
    chrome.storage.local.set({ settings });
  });

  hideBtn.addEventListener("click", () => {
    settings.enabled = false;
    chrome.storage.local.set({ settings });
  });

  openBtn.addEventListener("click", () => {
    window.open("http://127.0.0.1:8765", "_blank");
  });

  alertDismissBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "DISMISS_ALERT" });
  });

  chrome.storage.local.get(["settings", "latestQuote", "activeAlert"], (res) => {
    if (res.settings) applySettings(res.settings);
    if (res.latestQuote) renderQuote(res.latestQuote);
    else chrome.runtime.sendMessage({ type: "REFRESH_NOW" });
    applyAlert(res.activeAlert);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.settings && changes.settings.newValue) {
      applySettings(changes.settings.newValue);
    }
    if (changes.latestQuote && changes.latestQuote.newValue) {
      renderQuote(changes.latestQuote.newValue);
    }
    if ("activeAlert" in changes) {
      applyAlert(changes.activeAlert.newValue);
    }
  });
})();
