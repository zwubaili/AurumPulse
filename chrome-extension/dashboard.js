(() => {
  const TROY_OUNCE_GRAMS = 31.1034768;

  const state = {
    market: null,
    portfolio: null,
    alerts: [],
    news: [],
    chartSymbol: "AU9999",
    chartRange: localStorage.getItem("aurum_chart_range") || "30d",
    klineData: null,
    newsCategory: "all",
    newsKeyword: "",
    themeMode: localStorage.getItem("aurum_theme_mode") || "system",
  };

  const $ = (id) => document.getElementById(id);

  // ========== 主题管理（深色 / 浅色 / 跟随系统） ==========
  const mediaDark = window.matchMedia("(prefers-color-scheme: dark)");

  const THEME_ICONS = {
    dark: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
    light: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`,
    system: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" stroke="none"/></svg>`,
  };
  const THEME_LABELS = { dark: "深色模式", light: "浅色模式", system: "跟随系统" };

  function applyTheme(mode) {
    state.themeMode = mode;
    localStorage.setItem("aurum_theme_mode", mode);
    const resolved = mode === "system" ? (mediaDark.matches ? "dark" : "light") : mode;
    document.documentElement.setAttribute("data-theme", resolved);

    const themeBtn = $("themeToggleBtn");
    if (themeBtn) {
      themeBtn.innerHTML = THEME_ICONS[mode] || THEME_ICONS.dark;
      themeBtn.title = `当前：${THEME_LABELS[mode] || "深色模式"}（点击切换）`;
    }

    if (state.market) drawChart();
  }

  function updateNotifyIcon() {
    const btn = $("notifyPermBtn");
    if (!btn) return;
    const granted = "Notification" in window && Notification.permission === "granted";
    btn.classList.toggle("is-active", granted);
    if (granted) {
      btn.title = "桌面通知已开启";
      btn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`;
    } else {
      btn.title = "桌面通知未开启，点击开启";
      btn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
    }
  }

  mediaDark.addEventListener("change", () => {
    if (state.themeMode === "system") applyTheme("system");
  });

  // ========== 工具函数 ==========
  function fmtNum(n, digits = 2) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return "--";
    return Number(n).toLocaleString("zh-CN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function signStr(n, digits = 2) {
    const v = Number(n);
    if (Number.isNaN(v)) return "--";
    return `${v > 0 ? "+" : ""}${fmtNum(v, digits)}`;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function playAlertBeep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.25);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch (_) {}
  }

  // ========== API 请求 ==========
  async function api(url, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    let body = {};
    if (options.body) {
      try {
        body = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
      } catch (_) {}
    }
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: "API_REQUEST", path: url, method, body }, (resp) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || "扩展后台未响应"));
          return;
        }
        if (!resp || !resp.ok) {
          reject(new Error((resp && resp.error) || "请求失败"));
          return;
        }
        resolve(resp.data);
      });
    });
  }

  // ========== 行情渲染 ==========
  function renderMarket(m) {
    state.market = m;

    const dot = $("liveDot");
    dot.className = `dot ${m.live ? "live" : "offline"}`;
    $("liveStatusText").textContent = m.live
      ? `实时行情 · ${m.updated_at.slice(11)}`
      : `离线参考模式 · ${m.updated_at.slice(11)}`;
    $("chartSourceText").textContent = `${m.source} · 每 15 秒自动刷新`;

    // 国内主卡片（支持自动/手动常驻平台）
    const plat = m.platform || {};
    const au = plat.active_quote || m.au9999;
    const auUp = au.change >= 0;
    const auOpen = au.market_open !== false;
    if ($("auPlatformTitle")) {
      $("auPlatformTitle").textContent = `国内实时金价 · ${plat.source_label || "AU9999"}`;
    }
    if ($("platformReason")) {
      $("platformReason").textContent = plat.switch_reason || "";
    }
    if (plat.preferred_source) {
      document.querySelectorAll(".plat-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.platform === plat.preferred_source);
      });
    }
    $("auPrice").textContent = `¥${fmtNum(au.price, 2)}`;
    $("auPrice").className = `ticker-price num ${!auOpen ? "closed-num" : auUp ? "up" : "down"}`;
    $("auDelta").textContent = `${signStr(au.change, 2)} (${signStr(au.change_pct, 2)}%)`;
    $("auDelta").className = `delta num ${!auOpen ? "closed-pill" : auUp ? "up-pill" : "down-pill"}`;
    $("auRange").textContent = `高 ${fmtNum(au.high, 2)} / 低 ${fmtNum(au.low, 2)}`;
    $("auMarketStatus").textContent = au.market_status || "--";
    $("auMarketStatus").className = `status-tag ${auOpen ? "open" : "closed"}`;

    // XAU/USD
    const xau = m.xau_usd;
    const xauUp = xau.change >= 0;
    const xauOpen = xau.market_open !== false;
    $("xauPrice").textContent = `$${fmtNum(xau.price, 2)}`;
    $("xauPrice").className = `ticker-price num ${!xauOpen ? "closed" : xauUp ? "up" : "down"}`;
    $("xauDelta").textContent = `${signStr(xau.change, 2)} (${signStr(xau.change_pct, 2)}%)`;
    $("xauDelta").className = `delta num ${!xauOpen ? "closed-pill" : xauUp ? "up-pill" : "down-pill"}`;
    $("xauRange").textContent = `高 ${fmtNum(xau.high, 2)} / 低 ${fmtNum(xau.low, 2)}`;
    $("xauMarketStatus").textContent = xau.market_status || "--";
    $("xauMarketStatus").className = `status-tag ${xau.market_open ? "open" : "closed"}`;

    // 汇率与内外盘溢价
    $("fxPrice").textContent = fmtNum(m.usd_cny, 4);
    $("intlCny").textContent = `¥${fmtNum(m.intl_cny_per_g, 2)}`;
    const premUp = m.premium_cny >= 0;
    $("premiumVal").textContent = `溢价 ${signStr(m.premium_cny, 2)} (${signStr(m.premium_pct, 2)}%)`;
    $("premiumVal").className = `delta num ${premUp ? "up-pill" : "down-pill"}`;

    // 联动换算器默认值
    if (!$("calcUsdOz").value) {
      $("calcUsdOz").value = xau.price;
      $("calcCnyG").value = m.intl_cny_per_g;
    }
    if (!$("simAddPrice").value) {
      $("simAddPrice").value = au.price;
    }

    drawChart();
    if (m.app_version && $("updateBtnText") && !$("updateBtn")?.disabled) {
      $("updateBtnText").textContent = m.app_version;
      $("updateBtn").dataset.defaultText = m.app_version;
    }
    if (m.ui_state) syncFloatFromServer(m.ui_state);
    updateFloatingBar();
    handleTriggeredAlerts(m.triggered_alerts || []);
  }

  function handleTriggeredAlerts(list) {
    if (!list.length) return;
    const msgs = list.map((a) => {
      const dir = a.condition === "above" ? "突破" : "跌破";
      const sym = a.symbol === "AU9999" ? (state.market?.platform?.source_label || "国内金价") : "国际 XAU/USD";
      return `${sym} 已${dir}目标价 ${a.target_price}（现价 ${a.current_price}）${a.note ? " · " + a.note : ""}`;
    });

    const banner = $("alertBanner");
    banner.innerHTML = `<span>🔔 <strong>价格预警触发：</strong>${escapeHtml(msgs.join(" ｜ "))}</span>
      <button class="btn btn-sm" id="closeBannerBtn">知道了</button>`;
    banner.classList.remove("hidden");
    $("closeBannerBtn").onclick = () => banner.classList.add("hidden");

    playAlertBeep();
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("AurumPulse 黄金价格预警", { body: msgs.join("\n") });
    }
    loadAlerts();
  }

  // ========== 高清 Canvas 多周期走势图 ==========
  async function loadKline() {
    try {
      const data = await api(`/api/kline?symbol=${encodeURIComponent(state.chartSymbol)}&range=${encodeURIComponent(state.chartRange)}`);
      state.klineData = data;
      if ($("chartSourceText") && data.source_desc) {
        const rngMap = { "24h": "24H 分时", "7d": "近 7 天", "30d": "近 30 天", "1y": "近 1 年" };
        $("chartSourceText").textContent = `${data.source_desc} · ${rngMap[data.range] || data.range}（区间低 ${fmtNum(data.min, 2)} / 高 ${fmtNum(data.max, 2)}）`;
      }
      drawChart();
    } catch (_) {
      drawChart();
    }
  }

  function drawChart() {
    const canvas = $("priceChart");
    if (!canvas) return;

    let pts = [];
    if (state.klineData && state.klineData.points && state.klineData.points.length) {
      pts = state.klineData.points;
    } else if (state.market && state.market.history && state.market.history.length) {
      const key = state.chartSymbol === "XAUUSD" ? "xau_usd" : "au9999_cny";
      pts = state.market.history.map((p) => {
        const d = new Date(p.ts * 1000);
        return {
          ts: p.ts,
          label: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
          price: Number(p[key]),
        };
      });
    }
    if (!pts.length) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(rect.width, 300);
    const h = Math.max(rect.height, 240);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);

    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    const cs = getComputedStyle(document.documentElement);
    const upColor = cs.getPropertyValue("--up").trim();
    const downColor = cs.getPropertyValue("--down").trim();
    const borderColor = cs.getPropertyValue("--border").trim();
    const mutedColor = cs.getPropertyValue("--text-muted").trim();

    const vals = pts.map((p) => Number(p.price));
    let minVal = Math.min(...vals);
    let maxVal = Math.max(...vals);

    // 收集辅助线（持仓均价线 + 启用中的预警线）
    const guides = [];
    const isCnyChart = state.chartSymbol === "AU9999" || state.chartSymbol === "XAUCNY";
    const avgCost = state.portfolio && state.portfolio.summary ? Number(state.portfolio.summary.avg_cost_cny || 0) : 0;
    if (isCnyChart && avgCost > 0) {
      guides.push({ val: avgCost, label: `成本 ¥${fmtNum(avgCost, 2)}`, color: "#f59e0b" });
    }
    const alertSym = isCnyChart ? "AU9999" : "XAUUSD";
    (state.alerts || []).forEach((a) => {
      if (a.enabled && a.symbol === alertSym) {
        const tp = Number(a.target_price);
        if (tp >= minVal * 0.9 && tp <= maxVal * 1.1) {
          guides.push({ val: tp, label: `预警 ${fmtNum(tp, 2)}`, color: "#8b5cf6" });
        }
      }
    });

    guides.forEach((g) => {
      if (g.val < minVal) minVal = g.val;
      if (g.val > maxVal) maxVal = g.val;
    });

    const padVal = Math.max((maxVal - minVal) * 0.14, 0.5);
    const lo = minVal - padVal;
    const hi = maxVal + padVal;

    const isUp = vals[vals.length - 1] >= vals[0];
    const lineColor = isUp ? upColor : downColor;

    const pad = { top: 20, right: 68, bottom: 26, left: 12 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    ctx.clearRect(0, 0, w, h);

    // 横向网格与右侧刻度
    ctx.strokeStyle = borderColor;
    ctx.fillStyle = mutedColor;
    ctx.font = "11px -apple-system, sans-serif";
    ctx.textAlign = "left";
    ctx.setLineDash([4, 4]);

    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const y = pad.top + (plotH * i) / ticks;
      const v = hi - ((hi - lo) * i) / ticks;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillText(fmtNum(v, 2), pad.left + plotW + 8, y + 4);
    }
    ctx.setLineDash([]);

    // 折线与面积渐变
    const coords = pts.map((p, idx) => {
      const x = pad.left + (plotW * idx) / Math.max(pts.length - 1, 1);
      const y = pad.top + ((hi - Number(p.price)) / (hi - lo)) * plotH;
      return { x, y, ts: p.ts, label: p.label, price: Number(p.price) };
    });

    const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
    grad.addColorStop(0, lineColor + "40");
    grad.addColorStop(1, lineColor + "02");

    ctx.beginPath();
    coords.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
    ctx.lineTo(coords[coords.length - 1].x, pad.top + plotH);
    ctx.lineTo(coords[0].x, pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    coords.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 2;
    ctx.stroke();

    // 绘制成本线与预警线
    guides.forEach((g) => {
      const gy = pad.top + ((hi - g.val) / (hi - lo)) * plotH;
      if (gy < pad.top || gy > pad.top + plotH) return;
      ctx.save();
      ctx.strokeStyle = g.color;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.left, gy);
      ctx.lineTo(pad.left + plotW, gy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = g.color;
      ctx.font = "11px -apple-system, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(g.label, pad.left + 4, gy - 4);
      ctx.restore();
    });

    // 标注区间最高/最低点
    let maxIdx = 0;
    let minIdx = 0;
    for (let i = 1; i < coords.length; i++) {
      if (coords[i].price > coords[maxIdx].price) maxIdx = i;
      if (coords[i].price < coords[minIdx].price) minIdx = i;
    }
    if (coords.length > 2) {
      ctx.font = "10px -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = upColor;
      ctx.fillText(`高 ${fmtNum(coords[maxIdx].price, 2)}`, Math.min(Math.max(coords[maxIdx].x, 36), pad.left + plotW - 36), Math.max(coords[maxIdx].y - 6, 12));
      ctx.fillStyle = downColor;
      ctx.fillText(`低 ${fmtNum(coords[minIdx].price, 2)}`, Math.min(Math.max(coords[minIdx].x, 36), pad.left + plotW - 36), Math.min(coords[minIdx].y + 13, pad.top + plotH - 2));
    }

    // 最新点高亮
    const last = coords[coords.length - 1];
    ctx.beginPath();
    ctx.arc(last.x, last.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = lineColor;
    ctx.fill();

    // 底部时间标签
    ctx.fillStyle = mutedColor;
    ctx.font = "11px -apple-system, sans-serif";
    ctx.textAlign = "center";
    const labelCount = Math.min(5, coords.length);
    for (let i = 0; i < labelCount; i++) {
      const idx = Math.round((i * (coords.length - 1)) / Math.max(labelCount - 1, 1));
      const label = coords[idx].label || "";
      ctx.fillText(label, coords[idx].x, h - 6);
    }
  }

  // ========== 持仓记账 ==========
  function renderPortfolio(pf) {
    state.portfolio = pf;
    const s = pf.summary;

    $("pfGrams").textContent = `${fmtNum(s.total_grams, 4)} g`;
    $("pfAvgCost").textContent = `¥${fmtNum(s.avg_cost_cny, 2)} /g`;
    $("pfMarketVal").textContent = `¥${fmtNum(s.market_value_cny, 2)}`;

    const uUp = s.unrealized_pnl_cny >= 0;
    $("pfUnrealized").textContent = `${signStr(s.unrealized_pnl_cny, 2)} (${signStr(s.unrealized_pnl_pct, 2)}%)`;
    $("pfUnrealized").className = `stat-val num ${s.unrealized_pnl_cny === 0 ? "" : uUp ? "up" : "down"}`;

    const rUp = s.realized_pnl_cny >= 0;
    $("pfRealized").textContent = `${signStr(s.realized_pnl_cny, 2)}`;
    $("pfRealized").className = `stat-val num ${s.realized_pnl_cny === 0 ? "" : rUp ? "up" : "down"}`;

    $("pfFees").textContent = `¥${fmtNum(s.total_fees_cny, 2)}`;

    const tbody = $("txTableBody");
    if (!pf.transactions.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">暂无持仓记录，在上方记一笔吧</td></tr>`;
    } else {
      tbody.innerHTML = pf.transactions
        .map((tx) => {
          const isBuy = tx.type === "buy";
          return `<tr>
            <td class="num">${escapeHtml(tx.trade_date)}</td>
            <td><span class="tag-dir ${isBuy ? "up-pill" : "down-pill"}">${isBuy ? "买入" : "卖出"}</span></td>
            <td>${escapeHtml(tx.asset)}</td>
            <td class="num num-col">${fmtNum(tx.grams, 4)}</td>
            <td class="num num-col">¥${fmtNum(tx.price_cny, 2)}</td>
            <td class="num num-col">¥${fmtNum(tx.fee_cny, 2)}</td>
            <td>${escapeHtml(tx.note || "-")}</td>
            <td><button class="link-danger" data-del-tx="${tx.id}">删除</button></td>
          </tr>`;
        })
        .join("");
    }
    updateSimulation();
    updateFloatingBar();
  }

  function exportCsv() {
    if (!state.portfolio || !state.portfolio.transactions.length) {
      alert("当前没有可导出的持仓记录");
      return;
    }
    const header = ["日期", "方向", "品种", "克重(g)", "单价(元/克)", "手续费(元)", "备注"];
    const rows = state.portfolio.transactions.map((t) => [
      t.trade_date,
      t.type === "buy" ? "买入" : "卖出",
      t.asset,
      t.grams,
      t.price_cny,
      t.fee_cny,
      `"${String(t.note || "").replace(/"/g, '""')}"`,
    ]);
    const csv = "\uFEFF" + [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `黄金持仓账单_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }

  // ========== 价格预警 ==========
  function renderAlerts(alerts) {
    state.alerts = alerts;
    const list = $("alertList");
    if (!alerts.length) {
      list.innerHTML = `<li class="empty-cell">暂无预警规则，在上方添加一条目标价提醒</li>`;
      return;
    }
    list.innerHTML = alerts
      .map((a) => {
        const sym = a.symbol === "AU9999" ? "国内金价" : "国际 XAU/USD";
        const cond = a.condition === "above" ? "突破 ≥" : "跌破 ≤";
        const cls = `alert-item ${a.triggered_at ? "triggered" : ""} ${a.enabled ? "" : "disabled"}`;
        const srcLabel = state.market?.platform?.source_label;
        const statusText = a.triggered_at
          ? `已于 ${a.triggered_at.slice(11)} 触发`
          : a.enabled
          ? (a.symbol === "AU9999" && srcLabel ? `监控中 · 跟随${srcLabel}` : "监控中")
          : "已暂停";
        return `<li class="${cls}">
          <div>
            <div class="alert-title num">${sym} ${cond} ${fmtNum(a.target_price, 2)}</div>
            <div class="alert-sub">${statusText}${a.note ? " · " + escapeHtml(a.note) : ""}</div>
          </div>
          <div class="alert-ops">
            <button class="btn btn-sm" data-toggle-alert="${a.id}">${a.enabled ? "暂停" : "启用"}</button>
            <button class="link-danger" data-del-alert="${a.id}">删除</button>
          </div>
        </li>`;
      })
      .join("");
  }

  // ========== 资讯 & 实时国际大事 ==========
  function renderNews() {
    const kw = state.newsKeyword.trim().toLowerCase();
    const filtered = state.news.filter((it) => {
      if (state.newsCategory !== "all" && it.category !== state.newsCategory) return false;
      if (kw && !`${it.title} ${it.summary} ${it.tag}`.toLowerCase().includes(kw)) return false;
      return true;
    });

    const box = $("newsList");
    if (!filtered.length) {
      box.innerHTML = `<div class="empty-cell">没有匹配的资讯或国际大事</div>`;
      return;
    }

    box.innerHTML = filtered
      .map((it) => {
        const titleEl = it.url
          ? `<a class="news-title" href="${escapeHtml(it.url)}" target="_blank" rel="noopener">${escapeHtml(it.title)}</a>`
          : `<div class="news-title">${escapeHtml(it.title)}</div>`;
        return `<article class="news-item">
          <div class="news-meta">
            <span><span class="news-tag ${it.impact}">${escapeHtml(it.tag)}</span> · ${escapeHtml(it.source)}</span>
            <span class="num">${escapeHtml(it.time)}</span>
          </div>
          ${titleEl}
          <p class="news-summary">${escapeHtml(it.summary)}</p>
        </article>`;
      })
      .join("");
  }

  // ========== 换算器 & 补仓试算 ==========
  function updateSimulation() {
    const addG = parseFloat($("simAddGrams").value);
    const addP = parseFloat($("simAddPrice").value);
    const curG = state.portfolio ? state.portfolio.summary.total_grams : 0;
    const curCost = state.portfolio ? state.portfolio.summary.total_cost_cny : 0;

    if (!addG || addG <= 0 || !addP || addP <= 0) {
      $("simResult").textContent = "输入克重与单价，即时查看补仓后新均价";
      return;
    }
    const newG = curG + addG;
    const newAvg = (curCost + addG * addP) / newG;
    $("simResult").textContent = `补仓后总持仓 ${fmtNum(newG, 4)} g，新成本均价约 ¥${fmtNum(newAvg, 2)} /克`;
  }

  // ========== 数据加载 ==========
  async function loadMarket(force = false) {
    const m = await api(`/api/market${force ? "?force=1" : ""}`);
    renderMarket(m);
  }

  async function loadPortfolio() {
    const pf = await api("/api/portfolio");
    renderPortfolio(pf);
  }

  async function loadAlerts() {
    const res = await api("/api/alerts");
    renderAlerts(res.alerts || []);
  }

  async function loadNews(force = false) {
    const res = await api(`/api/news${force ? "?force=1" : ""}`);
    state.news = res.items || [];
    $("newsUpdatedText").textContent = `${res.live ? "实时聚合" : "离线提示"} · 更新于 ${res.updated_at.slice(11)}`;
    renderNews();
  }

  async function refreshAll(force = false) {
    await loadMarket(force);
    await Promise.all([loadPortfolio(), loadAlerts(), loadNews(force)]);
  }

  // ========== 事件绑定 ==========
  function bindEvents() {
    // 主题循环切换图标（自动 -> 浅色 -> 深色）
    $("themeToggleBtn")?.addEventListener("click", () => {
      const order = ["system", "light", "dark"];
      const next = order[(order.indexOf(state.themeMode) + 1) % order.length];
      applyTheme(next);
    });

    // 刷新图标按钮
    $("refreshAllBtn")?.addEventListener("click", () => {
      const btn = $("refreshAllBtn");
      btn.classList.remove("spinning");
      void btn.offsetWidth;
      btn.classList.add("spinning");
      setTimeout(() => btn.classList.remove("spinning"), 650);
      refreshAll(true);
    });

    // 检查更新（极简纯文字版本号，有新版时亮绿点）
    $("updateBtn")?.addEventListener("click", async () => {
      const btn = $("updateBtn");
      const textEl = $("updateBtnText");
      const defaultText = btn.dataset.defaultText || textEl.textContent || "v1.4.0";
      btn.disabled = true;
      textEl.textContent = "检查中...";
      try {
        const info = await api("/api/update/check");
        const verText = info.current_version || defaultText;
        btn.dataset.defaultText = verText;
        if (!info.has_update) {
          btn.classList.remove("has-update");
          textEl.textContent = verText;
          alert(`当前已是最新版（${verText}）`);
          return;
        }
        btn.classList.add("has-update");
        textEl.textContent = verText;
        if (confirm(`发现新版本 ${info.latest_version}（当前 ${verText}）！\n\n点击确定将下载新版插件包，解压覆盖原目录后在扩展页点刷新 ↻ 即可（您的持仓与预警数据不会丢失）。`)) {
          window.open(info.download_url || info.release_url, "_blank");
        }
      } catch (err) {
        alert(err.message);
        textEl.textContent = defaultText;
      } finally {
        btn.disabled = false;
      }
    });

    // 通知权限（亮色铃铛=已开启，灰色斜线铃铛=未开启）
    $("notifyPermBtn")?.addEventListener("click", async () => {
      if (!("Notification" in window)) {
        alert("当前浏览器不支持桌面通知");
        return;
      }
      if (Notification.permission === "granted") {
        alert("桌面通知已开启，价格预警命中时会自动弹窗提醒。");
        return;
      }
      await Notification.requestPermission();
      updateNotifyIcon();
    });

    // 平台自动/手动常驻切换
    document.querySelectorAll(".plat-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const pref = btn.dataset.platform;
        document.querySelectorAll(".plat-btn").forEach((b) => b.classList.toggle("active", b === btn));
        try {
          const res = await api("/api/platform", {
            method: "POST",
            body: JSON.stringify({ preferred_source: pref }),
          });
          if (res.market) renderMarket(res.market);
          await loadPortfolio();
          if (state.chartRange === "24h") loadKline();
        } catch (err) {
          alert(err.message);
        }
      });
    });

    // 走势图周期切换
    document.querySelectorAll("[data-chart-range]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.chartRange === state.chartRange);
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-chart-range]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.chartRange = btn.dataset.chartRange;
        localStorage.setItem("aurum_chart_range", state.chartRange);
        loadKline();
      });
    });

    // 走势图切换
    document.querySelectorAll("[data-chart-symbol]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-chart-symbol]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.chartSymbol = btn.dataset.chartSymbol;
        loadKline();
      });
    });

    // 持仓表单默认今天日期 + 方向切换 + 填现价 + 实时金额预览
    const dateInput = document.querySelector('#txForm input[name="trade_date"]');
    dateInput.value = new Date().toISOString().slice(0, 10);

    function updateTxTotalPreview() {
      const el = $("txTotalPreview");
      if (!el) return;
      const g = parseFloat($("txGramsInput")?.value || "0") || 0;
      const p = parseFloat($("txPriceInput")?.value || "0") || 0;
      const f = parseFloat($("txFeeInput")?.value || "0") || 0;
      const dir = $("txTypeInput")?.value || "buy";
      const total = g > 0 && p > 0 ? (dir === "buy" ? g * p + f : Math.max(0, g * p - f)) : 0;
      el.textContent = `本笔金额 ¥${fmtNum(total, 2)}`;
    }

    document.querySelectorAll(".tx-dir-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tx-dir-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        if ($("txTypeInput")) $("txTypeInput").value = btn.dataset.txDir;
        updateTxTotalPreview();
      });
    });

    if ($("fillCurrentPriceBtn")) {
      $("fillCurrentPriceBtn").addEventListener("click", () => {
        const px = state.market?.platform?.active_quote?.price || state.market?.au9999?.price;
        if (px && $("txPriceInput")) {
          $("txPriceInput").value = Number(px).toFixed(2);
          updateTxTotalPreview();
        }
      });
    }

    ["txGramsInput", "txPriceInput", "txFeeInput"].forEach((id) => {
      if ($(id)) $(id).addEventListener("input", updateTxTotalPreview);
    });

    $("txForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/api/transactions", {
          method: "POST",
          body: JSON.stringify(Object.fromEntries(fd.entries())),
        });
        e.target.querySelector('input[name="grams"]').value = "";
        e.target.querySelector('input[name="note"]').value = "";
        updateTxTotalPreview();
        await loadPortfolio();
      } catch (err) {
        alert(err.message);
      }
    });

    $("txTableBody").addEventListener("click", async (e) => {
      const id = e.target.dataset.delTx;
      if (!id) return;
      if (!confirm("确定删除这条持仓记录吗？")) return;
      await api(`/api/transactions/${id}`, { method: "DELETE" });
      await loadPortfolio();
    });

    $("exportCsvBtn").addEventListener("click", exportCsv);

    // 预警表单
    $("alertForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/api/alerts", {
          method: "POST",
          body: JSON.stringify(Object.fromEntries(fd.entries())),
        });
        e.target.reset();
        await loadAlerts();
      } catch (err) {
        alert(err.message);
      }
    });

    $("alertList").addEventListener("click", async (e) => {
      const toggleId = e.target.dataset.toggleAlert;
      const delId = e.target.dataset.delAlert;
      if (toggleId) {
        await api(`/api/alerts/${toggleId}/toggle`, { method: "POST" });
        await loadAlerts();
      } else if (delId) {
        await api(`/api/alerts/${delId}`, { method: "DELETE" });
        await loadAlerts();
      }
    });

    // 资讯切换与搜索
    document.querySelectorAll("[data-news-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-news-cat]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.newsCategory = btn.dataset.newsCat;
        renderNews();
      });
    });

    $("newsSearch").addEventListener("input", (e) => {
      state.newsKeyword = e.target.value;
      renderNews();
    });

    // 换算器双向联动
    $("calcUsdOz").addEventListener("input", () => {
      const fx = state.market ? state.market.usd_cny : 7.24;
      const v = parseFloat($("calcUsdOz").value);
      $("calcCnyG").value = Number.isNaN(v) ? "" : ((v * fx) / TROY_OUNCE_GRAMS).toFixed(2);
    });

    $("calcCnyG").addEventListener("input", () => {
      const fx = state.market ? state.market.usd_cny : 7.24;
      const v = parseFloat($("calcCnyG").value);
      $("calcUsdOz").value = Number.isNaN(v) ? "" : ((v * TROY_OUNCE_GRAMS) / fx).toFixed(2);
    });

    $("simAddGrams").addEventListener("input", updateSimulation);
    $("simAddPrice").addEventListener("input", updateSimulation);

    window.addEventListener("resize", () => {
      if (state.market) drawChart();
    });
  }

  // ========== 轻量化悬浮条 & 置顶迷你小窗 ==========
  let pipWindow = null;

  function updateFloatingBar() {
    const m = state.market;
    if (!m) return;
    const plat = m.platform || {};
    const au = plat.active_quote || m.au9999;
    const xau = m.xau_usd;
    const auUp = au.change >= 0;
    const auOpen = au.market_open !== false;
    const auCls = !auOpen ? "closed-num" : auUp ? "up" : "down";
    if ($("fltAuLabel")) {
      $("fltAuLabel").textContent = plat.active_source === "czbank" ? "浙商" : plat.active_source === "xau_cny" ? "折合" : "AU9999";
    }
    const xauUp = xau.change >= 0;

    $("fltAuPrice").textContent = `¥${fmtNum(au.price, 2)}`;
    $("fltAuPrice").className = `float-val num ${auCls}`;
    $("fltAuPct").textContent = `${signStr(au.change_pct, 2)}%`;
    $("fltAuPct").className = `float-pct num ${auCls}`;

    $("fltXauPrice").textContent = `$${fmtNum(xau.price, 2)}`;
    $("fltXauPrice").className = `float-val num ${xauUp ? "up" : "down"}`;
    $("fltXauPct").textContent = `${signStr(xau.change_pct, 2)}%`;
    $("fltXauPct").className = `float-pct num ${xauUp ? "up" : "down"}`;

    if (state.portfolio) {
      const pnl = state.portfolio.summary.unrealized_pnl_cny;
      const pnlCls = pnl === 0 ? "" : pnl > 0 ? "up" : "down";
      $("fltPnl").textContent = `${signStr(pnl, 2)}`;
      $("fltPnl").className = `float-val num ${pnlCls}`;
    }

    // 若已打开置顶迷你小窗，同步刷新内容
    if (pipWindow && !pipWindow.closed) {
      const doc = pipWindow.document;
      const elAu = doc.getElementById("pipAu");
      const elXau = doc.getElementById("pipXau");
      const elPnl = doc.getElementById("pipPnl");
      if (elAu) {
        elAu.textContent = `¥${fmtNum(au.price, 2)} (${signStr(au.change_pct, 2)}%)`;
        elAu.className = `val ${!auOpen ? "closed" : auUp ? "up" : "down"}`;
      }
      if (elXau) {
        elXau.textContent = `$${fmtNum(xau.price, 2)} (${signStr(xau.change_pct, 2)}%)`;
        elXau.className = `val ${xauUp ? "up" : "down"}`;
      }
      if (elPnl && state.portfolio) {
        const pnl = state.portfolio.summary.unrealized_pnl_cny;
        elPnl.textContent = `浮盈 ${signStr(pnl, 2)}`;
        elPnl.className = `val ${pnl === 0 ? "" : pnl > 0 ? "up" : "down"}`;
      }
    }
  }

  async function openPipMiniBar() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const bg = isDark ? "#171a21" : "#ffffff";
    const fg = isDark ? "#eef1f6" : "#16181d";
    const muted = isDark ? "#939db0" : "#667085";
    const up = isDark ? "#f48fb1" : "#e25d88";
    const down = isDark ? "#4fd1c5" : "#189e8e";

    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>AurumPulse 悬浮行情</title>
      <style>
        *{box-sizing:border-box;margin:0;padding:0}
        body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;background:${bg};color:${fg};
          display:flex;align-items:center;justify-content:space-between;gap:12px;height:100vh;padding:0 14px;font-variant-numeric:tabular-nums;}
        .item{display:flex;align-items:baseline;gap:6px;white-space:nowrap}
        .lbl{font-size:11px;color:${muted}}
        .val{font-size:13px;font-weight:700}
        .up{color:${up}} .down{color:${down}} .closed{color:${muted}}
      </style></head><body>
        <div class="item"><span class="lbl">AU9999</span><span id="pipAu" class="val">--</span></div>
        <div class="item"><span class="lbl">XAU</span><span id="pipXau" class="val">--</span></div>
        <div class="item"><span id="pipPnl" class="val">--</span></div>
      </body></html>`;

    try {
      if ("documentPictureInPicture" in window) {
        pipWindow = await window.documentPictureInPicture.requestWindow({ width: 420, height: 52 });
        pipWindow.document.open();
        pipWindow.document.write(html);
        pipWindow.document.close();
        // 排他性：打开置顶小窗时隐藏页内悬浮条，关闭后恢复
        const bar = $("floatingBar");
        const wasHidden = bar.classList.contains("hidden");
        bar.classList.add("hidden");
        pipWindow.addEventListener("pagehide", () => {
          pipWindow = null;
          if (!wasHidden) bar.classList.remove("hidden");
        });
      } else {
        pipWindow = window.open("", "AurumPulseMiniBar", "width=430,height=64,menubar=no,toolbar=no,location=no,status=no");
        if (pipWindow) {
          pipWindow.document.open();
          pipWindow.document.write(html);
          pipWindow.document.close();
        }
      }
      updateFloatingBar();
    } catch (err) {
      alert("无法打开置顶小窗：" + err.message);
    }
  }

  let lastUiSyncTs = 0;

  function pushUiState(patch) {
    const ts = Date.now();
    lastUiSyncTs = ts;
    api("/api/ui-state", {
      method: "POST",
      body: JSON.stringify({ ...patch, updated_ts: ts }),
    }).catch(() => {});
  }

  function applyFloatPos(bar, pos) {
    if (!pos) {
      bar.style.left = "auto";
      bar.style.top = "auto";
      bar.style.right = "24px";
      bar.style.bottom = "24px";
      return;
    }
    const rect = bar.getBoundingClientRect();
    const w = rect.width || 280;
    const h = rect.height || 44;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, pos.left));
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, pos.top));
    bar.style.left = `${left}px`;
    bar.style.top = `${top}px`;
    bar.style.right = "auto";
    bar.style.bottom = "auto";
  }

  function syncFloatFromServer(st) {
    if (!st || !st.updated_ts || st.updated_ts <= lastUiSyncTs) return;
    lastUiSyncTs = st.updated_ts;
    const bar = $("floatingBar");
    const collapseBtn = $("floatCollapseBtn");
    if (!bar) return;
    bar.classList.toggle("hidden", !st.float_enabled);
    bar.classList.toggle("compact", !!st.compact);
    if (collapseBtn) collapseBtn.textContent = st.compact ? "+" : "−";
    if (st.float_enabled) {
      requestAnimationFrame(() => applyFloatPos(bar, st.pos));
    }
  }

  function initFloatingBar() {
    const bar = $("floatingBar");
    const handle = $("floatDragHandle");
    const collapseBtn = $("floatCollapseBtn");
    const closeBtn = $("floatCloseBtn");
    const toggleBtn = $("toggleFloatBtn");

    // 默认隐藏，等待与服务端/插件共享状态同步
    bar.classList.add("hidden");
    api("/api/ui-state").then(syncFloatFromServer).catch(() => {});

    // 切回终端页时立即同步最新共享位置与开关状态
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        api("/api/ui-state").then(syncFloatFromServer).catch(() => {});
      }
    });

    // 拖拽逻辑（拖动结束同步给插件）
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    handle.addEventListener("pointerdown", (e) => {
      dragging = true;
      const rect = bar.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      bar.classList.add("dragging");
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const rect = bar.getBoundingClientRect();
      const maxLeft = window.innerWidth - rect.width - 8;
      const maxTop = window.innerHeight - rect.height - 8;
      const left = Math.max(8, Math.min(maxLeft, e.clientX - offsetX));
      const top = Math.max(8, Math.min(maxTop, e.clientY - offsetY));
      bar.style.left = `${left}px`;
      bar.style.top = `${top}px`;
      bar.style.right = "auto";
      bar.style.bottom = "auto";
    });

    handle.addEventListener("pointerup", (e) => {
      if (!dragging) return;
      dragging = false;
      bar.classList.remove("dragging");
      handle.releasePointerCapture(e.pointerId);
      const rect = bar.getBoundingClientRect();
      pushUiState({ pos: { left: rect.left, top: rect.top } });
    });

    collapseBtn.addEventListener("click", () => {
      const compact = bar.classList.toggle("compact");
      collapseBtn.textContent = compact ? "+" : "−";
      pushUiState({ compact });
    });

    closeBtn.addEventListener("click", () => {
      bar.classList.add("hidden");
      pushUiState({ float_enabled: false });
    });

    // 与插件完全一致：开启时自动重置位置并置顶，关闭时隐藏
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        const willShow = bar.classList.contains("hidden");
        bar.classList.toggle("hidden", !willShow);
        if (willShow) {
          applyFloatPos(bar, null);
          pushUiState({ float_enabled: true, pos: null });
        } else {
          pushUiState({ float_enabled: false });
        }
      });
    }

    $("floatPipBtn").addEventListener("click", openPipMiniBar);
  }

  // 静默检查 GitHub 新版本（打开页面延迟 3 秒执行，不打扰首屏加载）
  async function checkUpdateSilently() {
    const btn = $("updateBtn");
    const textEl = $("updateBtnText");
    if (!btn || !textEl) return;
    try {
      const info = await api("/api/update/check");
      if (info.current_version) {
        textEl.textContent = info.current_version;
        btn.dataset.defaultText = info.current_version;
      }
      if (info.has_update) {
        btn.classList.add("has-update");
        btn.title = `发现新版本 ${info.latest_version}，点击一键更新`;
      } else {
        btn.classList.remove("has-update");
        btn.title = `当前已是最新版（${info.current_version || ""}），点击重新检查`;
      }
    } catch (_) {
      // 离线或 GitHub 限流时静默忽略
    }
  }

  // ========== 黄金宏观波动节点（顶部单行事件带 + 弹窗） ==========
  let macroData = null;

  function notifyMacroIfNeeded(events) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    let notified = {};
    try {
      notified = JSON.parse(localStorage.getItem("aurum_macro_notified") || "{}");
    } catch (_) {}
    let changed = false;
    events.forEach((ev) => {
      if (ev.diff_sec > 0 && ev.diff_sec <= 3600 && !notified[ev.key]) {
        new Notification(`AurumPulse 宏观波动提醒：${ev.title}`, {
          body: `${ev.countdown}（${ev.event_time}）\n${ev.impact}`,
        });
        notified[ev.key] = Date.now();
        changed = true;
      }
    });
    if (changed) {
      localStorage.setItem("aurum_macro_notified", JSON.stringify(notified));
    }
  }

  let lastMacroRibbonKey = "";

  function renderMacroRibbon(data) {
    const ribbon = $("macroRibbon");
    const viewport = $("macroRibbonViewport");
    const track = $("macroRibbonTrack");
    if (!ribbon || !viewport || !track || !data) return;

    const list = data.upcoming_events || [];
    const hasUrgent = list.some((e) => e.is_urgent);
    ribbon.classList.toggle("has-urgent", hasUrgent);

    if (!list.length) {
      lastMacroRibbonKey = "__empty__";
      track.classList.remove("scrolling");
      track.innerHTML = `<span class="macro-empty">近期暂无高影响宏观波动节点</span>`;
      return;
    }

    // 文案未变化时不重建 DOM，避免每 60 秒轮询导致滚动条跳回起点
    const key = list.map((e) => `${e.short_display}@@${e.url || ""}`).join("|");
    if (key === lastMacroRibbonKey) return;
    lastMacroRibbonKey = key;

    const unitHtml =
      list
        .map(
          (ev, idx) =>
            `<span class="macro-chip num ${ev.is_urgent || idx === 0 ? "urgent" : ""}" data-url="${escapeHtml(ev.url || "")}">${escapeHtml(ev.short_display)}</span>`
        )
        .join(`<span class="macro-chip-sep">·</span>`) + `<span class="macro-chip-sep">·</span>`;

    // 先测单组宽度，按视口宽度自动补足重复次数，保证半程宽度 >= 视口宽度，彻底杜绝右侧断档
    track.classList.remove("scrolling");
    track.innerHTML = `<div class="macro-ribbon-group">${unitHtml}</div>`;
    const unitW = track.firstElementChild?.getBoundingClientRect().width || 300;
    const viewW = viewport.getBoundingClientRect().width || 900;
    const repeat = Math.max(1, Math.ceil(viewW / Math.max(unitW, 120)));
    const halfHtml = `<div class="macro-ribbon-group">${unitHtml}</div>`.repeat(repeat);

    track.innerHTML = halfHtml + halfHtml;
    const halfW = unitW * repeat;
    const durationSec = Math.max(16, Math.round(halfW / 42));
    track.style.setProperty("--marquee-duration", `${durationSec}s`);
    track.classList.add("scrolling");
  }

  function renderMacroModal(data) {
    const list = $("macroEventList");
    if (!list || !data) return;
    const items = data.upcoming_events || [];
    if (!items.length) {
      list.innerHTML = `<li class="empty-cell">未来 30 天暂无关键宏观节点</li>`;
      return;
    }
    const srcMap = { official: "官方日程", feed: "日历同步", custom: "自定义", breaking: "实时突发" };
    list.innerHTML = items
      .map((ev) => {
        const delBtn =
          ev.source === "custom" && ev.id
            ? `<button class="link-danger" data-del-macro="${ev.id}" style="margin-left:8px;">删除</button>`
            : "";
        return `<li class="macro-event-item ${ev.is_urgent ? "urgent" : ""}">
          <div>
            <div class="macro-event-title">
              <span>${escapeHtml(ev.title)}</span>
              <span class="macro-src-tag">${srcMap[ev.source] || "官方日程"}</span>
              ${delBtn}
            </div>
            <div class="macro-event-impact">${escapeHtml(ev.impact || "")}</div>
          </div>
          <div class="macro-event-right num">
            <div class="macro-event-cd">${escapeHtml(ev.countdown)}</div>
            <div class="macro-event-time">${ev.date_md} ${ev.weekday} ${ev.time_hm}</div>
          </div>
        </li>`;
      })
      .join("");
  }

  async function loadMacroEvents() {
    try {
      macroData = await api("/api/macro-events");
      renderMacroRibbon(macroData);
      if (!$("macroModal")?.classList.contains("hidden")) {
        renderMacroModal(macroData);
      }
      notifyMacroIfNeeded(macroData.week_events || []);
    } catch (_) {}
  }

  function initMacroModal() {
    const modal = $("macroModal");
    const openModal = () => {
      if (!modal) return;
      modal.classList.remove("hidden");
      if (macroData) renderMacroModal(macroData);
      else loadMacroEvents();
    };
    const closeModal = () => modal?.classList.add("hidden");

    // 事件委托：点击滚动文案直接新标签页跳转，绝不触发弹窗
    $("macroRibbonTrack")?.addEventListener("click", (e) => {
      const chip = e.target.closest(".macro-chip");
      if (!chip) return;
      e.stopPropagation();
      const url = (chip.dataset.url || "").trim();
      if (/^https?:\/\//i.test(url)) {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    });

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (macroData) {
          lastMacroRibbonKey = "";
          renderMacroRibbon(macroData);
        }
      }, 300);
    });
    // 弹窗严格收口到右侧「日程 ▸」按钮
    $("openMacroModalBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      openModal();
    });
    $("closeMacroModalBtn")?.addEventListener("click", closeModal);
    $("macroModalBackdrop")?.addEventListener("click", closeModal);

    $("macroEventList")?.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-del-macro]");
      if (!btn) return;
      const id = btn.dataset.delMacro;
      try {
        await api(`/api/macro-events/${id}`, { method: "DELETE" });
        await loadMacroEvents();
      } catch (err) {
        alert(err.message);
      }
    });

    $("macroAddForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/api/macro-events", {
          method: "POST",
          body: JSON.stringify({
            title: fd.get("title"),
            event_time: fd.get("event_time"),
            impact: fd.get("impact"),
          }),
        });
        e.target.reset();
        await loadMacroEvents();
      } catch (err) {
        alert(err.message);
      }
    });
  }

  // ========== 数据备份导出 / 导入 ==========
  function initBackupButtons() {
    $("exportJsonBtn")?.addEventListener("click", async () => {
      try {
        const data = await api("/api/backup/export");
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `aurumpulse_backup_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
      } catch (err) {
        alert("导出失败：" + err.message);
      }
    });

    $("importJsonBtn")?.addEventListener("click", () => $("importJsonFile")?.click());
    $("importJsonFile")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const res = await api("/api/backup/import", {
          method: "POST",
          body: JSON.stringify(parsed),
        });
        alert(`导入成功！已还原 ${res.counts.transactions} 条交易、${res.counts.alerts} 条预警、${res.counts.macro_custom} 条自定义节点。`);
        refreshAll(true);
        loadMacroEvents();
      } catch (err) {
        alert("导入失败：" + err.message);
      } finally {
        e.target.value = "";
      }
    });
  }

  // ========== 初始化 ==========
  applyTheme(state.themeMode);
  updateNotifyIcon();
  initFloatingBar();
  initMacroModal();
  initBackupButtons();
  bindEvents();
  refreshAll(false);
  loadKline();
  loadMacroEvents();
  setTimeout(checkUpdateSilently, 3000);

  // 自动定时刷新：行情/持仓 15 秒，资讯与宏观倒计时 60 秒（无秒级跳动）
  setInterval(async () => {
    try {
      await loadMarket(false);
      await loadPortfolio();
    } catch (_) {}
  }, 15000);

  setInterval(() => {
    loadNews(false).catch(() => {});
    loadMacroEvents();
  }, 60000);
})();
