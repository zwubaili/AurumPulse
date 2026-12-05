// AurumPulse Chrome Extension - Content Script
// 专为复杂大厂站点（淘宝/天猫/Trusted Types/高强CSS隔离）加固：
// 1. 零 innerHTML（纯 DOM API 构建，100% 免疫 Trusted Types / CSP 拦截）
// 2. 使用自定义标签 <aurumpulse-float> 挂载到 <html>，100% 免疫 div 全局样式与 body transform/overflow
// 3. 接收 background 主动推送 + storage 双保险同步，绝不丢 tabId

(() => {
  if (window.top !== window) return;
  if (location.hostname === "127.0.0.1" && location.port === "8765") return;

  const INSTANCE_TOKEN = `${chrome.runtime?.id || "ext"}-${Date.now()}`;
  const existing = document.getElementById("aurumpulse-ext-host");
  if (existing) {
    // 如果页面里已有当前活跃脚本创建的有效节点，不重复创建；
    // 如果是扩展重载后遗留的旧僵尸节点，直接移除并用新实例接管！
    if (window.__aurumPulseActive && existing.dataset.instance === window.__aurumPulseActive) {
      return;
    }
    existing.remove();
  }
  window.__aurumPulseActive = INSTANCE_TOKEN;

  function isCtxValid() {
    try {
      return !!(chrome && chrome.runtime && chrome.runtime.id && window.__aurumPulseActive === INSTANCE_TOKEN);
    } catch (_) {
      return false;
    }
  }

  function safeSend(msg, cb) {
    if (!isCtxValid()) return;
    try {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) {
          if (cb) cb(null, chrome.runtime.lastError);
          return;
        }
        if (cb) cb(resp, null);
      });
    } catch (_) {}
  }

  function safeStorageGet(keys, cb) {
    if (!isCtxValid()) return;
    try {
      chrome.storage.local.get(keys, (res) => {
        if (!isCtxValid() || chrome.runtime.lastError) return;
        cb(res || {});
      });
    } catch (_) {}
  }

  function safeStorageSet(obj) {
    if (!isCtxValid()) return;
    try {
      chrome.storage.local.set(obj, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  }

  const host = document.createElement("aurumpulse-float");
  host.id = "aurumpulse-ext-host";
  host.dataset.instance = INSTANCE_TOKEN;

  function applyBaseHostStyle(visible) {
    host.style.setProperty("all", "initial", "important");
    host.style.setProperty("display", visible ? "block" : "none", "important");
    host.style.setProperty("position", "fixed", "important");
    host.style.setProperty("z-index", "2147483647", "important");
    host.style.setProperty("visibility", "visible", "important");
    host.style.setProperty("opacity", "1", "important");
    host.style.setProperty("pointer-events", "auto", "important");
    host.style.setProperty("width", "auto", "important");
    host.style.setProperty("height", "auto", "important");
    host.style.setProperty("margin", "0", "important");
    host.style.setProperty("padding", "0", "important");
    host.style.setProperty("transform", "none", "important");
  }

  function ensureMounted() {
    const root = document.documentElement || document.body;
    if (root && host.parentNode !== root) {
      root.appendChild(host);
    } else if (root && root.lastChild !== host) {
      root.appendChild(host);
    }
  }

  applyBaseHostStyle(false);
  ensureMounted();

  const shadow = host.attachShadow({ mode: "open" });

  // 纯 DOM API 构建（不使用 innerHTML，免疫 Trusted Types）
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "className") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "style") node.style.cssText = v;
      else node.setAttribute(k, v);
    }
    for (const ch of children) {
      if (ch) node.appendChild(ch);
    }
    return node;
  }

  const styleEl = el("style", {
    text: `
      :host {
        --bg: rgba(255, 255, 255, 0.94);
        --border: rgba(228, 231, 236, 0.96);
        --text: #16181d;
        --muted: #667085;
        --hover: rgba(15, 23, 42, 0.06);
        --up: #e25d88;
        --down: #189e8e;
        --gold: #f59e0b;
        --shadow: 0 10px 28px rgba(16, 24, 40, 0.18);
      }
      :host([data-theme="dark"]) {
        --bg: rgba(23, 26, 33, 0.94);
        --border: rgba(42, 48, 61, 0.96);
        --text: #eef1f6;
        --muted: #939db0;
        --hover: rgba(255, 255, 255, 0.08);
        --up: #f48fb1;
        --down: #4fd1c5;
        --gold: #fbbf24;
        --shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
      }
      .wrap {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 6px;
        line-height: 1.2;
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
      .lbl { font-size: 11px; color: var(--muted); font-weight: 500; }
      .val { font-size: 13px; font-weight: 700; }
      .pct { font-size: 11px; font-weight: 600; }
      .up { color: var(--up); }
      .down { color: var(--down); }
      .closed { color: var(--muted); }
      .sep { width: 1px; height: 13px; background: var(--border); }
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
      .icon-btn:hover { background: var(--hover); color: var(--text); }
    `,
  });

  const alertText = el("span", { text: "🔔 价格预警触发" });
  const alertDismissBtn = el("button", { className: "alert-ok", text: "知道了" });
  const alertToast = el("div", { className: "alert-toast" }, [alertText, alertDismissBtn]);

  const drag = el("div", { className: "drag", title: "按住拖动位置", text: "⋮⋮" });
  const auLbl = el("span", { className: "lbl", text: "AU9999" });
  const auVal = el("span", { className: "val", text: "--" });
  const auPct = el("span", { className: "pct", text: "--" });
  const xauVal = el("span", { className: "val", text: "--" });
  const xauPct = el("span", { className: "pct", text: "--" });
  const pnlSep = el("span", { className: "sep extra", style: "display:none" });
  const pnlVal = el("span", { className: "val", text: "--" });
  const pnlItem = el("div", { className: "item extra", style: "display:none" }, [
    el("span", { className: "lbl", text: "浮盈" }),
    pnlVal,
  ]);

  const items = el("div", { className: "items" }, [
    el("div", { className: "item" }, [auLbl, auVal, auPct]),
    el("span", { className: "sep extra" }),
    el("div", { className: "item extra" }, [el("span", { className: "lbl", text: "XAU" }), xauVal, xauPct]),
    pnlSep,
    pnlItem,
  ]);

  const openBtn = el("button", { className: "icon-btn", title: "打开本地完整终端", text: "↗" });
  const compactBtn = el("button", { className: "icon-btn", title: "收起 / 展开", text: "−" });
  const hideBtn = el("button", { className: "icon-btn", title: "关闭悬浮条", text: "×" });
  const ops = el("div", { className: "ops" }, [openBtn, compactBtn, hideBtn]);

  const bar = el("div", { className: "bar" }, [drag, items, ops]);
  const wrap = el("div", { className: "wrap" }, [alertToast, bar]);

  shadow.appendChild(styleEl);
  shadow.appendChild(wrap);

  const mediaDark = window.matchMedia("(prefers-color-scheme: dark)");
  let myTabId = null;
  let activeTabId = null;
  let settings = { compact: false, themeMode: "system", pos: null };

  function applyTheme(mode) {
    const resolved = mode === "system" ? (mediaDark.matches ? "dark" : "light") : mode;
    host.setAttribute("data-theme", resolved);
  }

  mediaDark.addEventListener("change", () => {
    if (settings.themeMode === "system") applyTheme("system");
  });

  function applyPosition() {
    if (!settings.pos) {
      host.style.setProperty("left", "auto", "important");
      host.style.setProperty("top", "auto", "important");
      host.style.setProperty("right", "20px", "important");
      host.style.setProperty("bottom", "20px", "important");
      return;
    }
    const rect = host.getBoundingClientRect();
    const w = rect.width || 280;
    const h = rect.height || 44;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, settings.pos.left));
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, settings.pos.top));
    host.style.setProperty("left", `${left}px`, "important");
    host.style.setProperty("top", `${top}px`, "important");
    host.style.setProperty("right", "auto", "important");
    host.style.setProperty("bottom", "auto", "important");
  }

  function updateVisibility() {
    const shouldShow = myTabId !== null && activeTabId === myTabId;
    if (shouldShow) {
      ensureMounted();
      applyBaseHostStyle(true);
      applyPosition();
      requestAnimationFrame(applyPosition);
    } else {
      applyBaseHostStyle(false);
    }
  }

  function applySettings(s) {
    settings = { ...settings, ...s };
    bar.classList.toggle("compact", !!settings.compact);
    compactBtn.textContent = settings.compact ? "+" : "−";
    applyTheme(settings.themeMode || "system");
    if (myTabId !== null && activeTabId === myTabId) applyPosition();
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
    const plat = q.platform || {};
    const au = plat.active_quote || q.au9999;
    const xau = q.xau_usd;
    const auOpen = au.market_open !== false;
    const xauOpen = xau.market_open !== false;
    const auCls = !auOpen ? "closed" : au.change >= 0 ? "up" : "down";
    const xauCls = !xauOpen ? "closed" : xau.change >= 0 ? "up" : "down";
    auLbl.textContent = plat.active_source === "czbank" ? "浙商" : plat.active_source === "xau_cny" ? "折合" : "AU9999";

    auVal.textContent = `¥${fmt(au.price)}`;
    auVal.className = `val ${auCls}`;
    auPct.textContent = `${sign(au.change_pct)}%`;
    auPct.className = `pct ${auCls}`;

    xauVal.textContent = `$${fmt(xau.price)}`;
    xauVal.className = `val ${xauCls}`;
    xauPct.textContent = `${sign(xau.change_pct)}%`;
    xauPct.className = `pct ${xauCls}`;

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

  // 拖拽逻辑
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
    host.style.setProperty("left", `${left}px`, "important");
    host.style.setProperty("top", `${top}px`, "important");
    host.style.setProperty("right", "auto", "important");
    host.style.setProperty("bottom", "auto", "important");
  });

  drag.addEventListener("pointerup", (e) => {
    if (!dragging) return;
    dragging = false;
    drag.releasePointerCapture(e.pointerId);
    const rect = host.getBoundingClientRect();
    settings.pos = { left: rect.left, top: rect.top };
    safeStorageSet({ settings });
  });

  window.addEventListener("resize", () => {
    if (myTabId !== null && activeTabId === myTabId) applyPosition();
  });

  compactBtn.addEventListener("click", () => {
    settings.compact = !settings.compact;
    safeStorageSet({ settings });
  });

  hideBtn.addEventListener("click", () => {
    safeSend({ type: "HIDE_FLOAT" });
  });

  openBtn.addEventListener("click", () => {
    window.open("http://127.0.0.1:8765", "_blank");
  });

  alertDismissBtn.addEventListener("click", () => {
    safeSend({ type: "DISMISS_ALERT" });
  });

  function loadAllState() {
    safeStorageGet(["settings", "activeTabId", "latestQuote", "activeAlert"], (res) => {
      if (res.settings) applySettings(res.settings);
      activeTabId = res.activeTabId ?? null;
      if (res.latestQuote) renderQuote(res.latestQuote);
      else safeSend({ type: "REFRESH_NOW" });
      applyAlert(res.activeAlert);
      updateVisibility();
    });
  }

  // 接收 background 主动推送的显隐和 tabId（双保险）
  chrome.runtime.onMessage.addListener((msg) => {
    if (!isCtxValid() || !msg) return;
    if (msg.type === "SYNC_TAB_STATE") {
      if (typeof msg.myTabId === "number") myTabId = msg.myTabId;
      if ("activeTabId" in msg) activeTabId = msg.activeTabId;
      loadAllState();
    }
  });

  // 主动请求一次本页 tabId（带一次重试防止 SW 刚唤醒时丢失）
  function requestMyTabId(retry = 1) {
    safeSend({ type: "GET_MY_TAB_ID" }, (resp, err) => {
      if (err || !resp || typeof resp.tabId !== "number") {
        if (retry > 0) setTimeout(() => requestMyTabId(retry - 1), 300);
        return;
      }
      myTabId = resp.tabId;
      loadAllState();
    });
  }
  requestMyTabId();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (!isCtxValid() || area !== "local") return;
    if (changes.settings && changes.settings.newValue) {
      applySettings(changes.settings.newValue);
    }
    if ("activeTabId" in changes) {
      activeTabId = changes.activeTabId.newValue ?? null;
      updateVisibility();
    }
    if (changes.latestQuote && changes.latestQuote.newValue) {
      renderQuote(changes.latestQuote.newValue);
    }
    if ("activeAlert" in changes) {
      applyAlert(changes.activeAlert.newValue);
    }
  });
})();
