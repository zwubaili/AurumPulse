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
    if (typeof syncRiskMeterWithLive === "function") syncRiskMeterWithLive();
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

  // ========== 买金风控诊断卡（通俗大白话渲染 + 私有仓库 Gist 远程拉取） ==========
  const RISK_URL_STORAGE_KEY = "aurumpulse_risk_signal_url";
  const DEFAULT_RISK_SIGNAL_URL = "https://gist.githubusercontent.com/zwubaili/72844bb1cf4ee423a7083642f2aa0c68/raw/latest_signal.json";
  let riskReqSeq = 0;
  let lastRiskSignal = null;
  let lastRiskSource = { label: "本地快照", tone: "local" };

  function toFiniteNum(val) {
    if (val === null || val === undefined || val === "") return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }

  function estimatePercentileFromAnchors(premPct, anchors) {
    if (!Array.isArray(anchors) || anchors.length < 2) return null;
    const pts = anchors
      .map((a) => ({ pct: toFiniteNum(a && a.pct), val: toFiniteNum(a && a.prem_pct) }))
      .filter((p) => p.pct !== null && p.val !== null)
      .sort((a, b) => a.pct - b.pct);
    if (pts.length < 2) return null;
    if (premPct <= pts[0].val) {
      const slope = (pts[1].val - pts[0].val) / Math.max(1, pts[1].pct - pts[0].pct);
      const est = slope > 0 ? pts[0].pct - (pts[0].val - premPct) / slope : pts[0].pct;
      return Math.max(1, Math.min(pts[0].pct, est));
    }
    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    if (premPct >= last.val) {
      const slope = (last.val - prev.val) / Math.max(1, last.pct - prev.pct);
      const est = slope > 0 ? last.pct + (premPct - last.val) / slope : last.pct;
      return Math.max(last.pct, Math.min(99, est));
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (premPct >= a.val && premPct <= b.val) {
        const span = b.val - a.val;
        const t = span > 1e-6 ? (premPct - a.val) / span : 0.5;
        return a.pct + t * (b.pct - a.pct);
      }
    }
    return null;
  }

  function syncRiskMeterWithLive() {
    if (lastRiskSignal) {
      renderRiskSignal(lastRiskSignal, lastRiskSource.label, lastRiskSource.tone);
    }
  }

  function isValidSignalPayload(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return false;
    if (typeof data.date !== "string" || !data.date.trim()) return false;
    const hasCoreField =
      toFiniteNum(data.cn_premium_pct) !== null ||
      (Array.isArray(data.suggested_buy_grid_cny) && data.suggested_buy_grid_cny.length >= 2) ||
      toFiniteNum(data.crowding_score_0_to_3) !== null;
    return hasCoreField;
  }

  function isAllowedSignalUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch (_) {
      return false;
    }
  }

  async function getSavedRiskUrl() {
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        const res = await chrome.storage.local.get(RISK_URL_STORAGE_KEY);
        return (res && res[RISK_URL_STORAGE_KEY]) || "";
      }
      return localStorage.getItem(RISK_URL_STORAGE_KEY) || "";
    } catch (_) {
      return "";
    }
  }

  async function setSavedRiskUrl(url) {
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        await chrome.storage.local.set({ [RISK_URL_STORAGE_KEY]: url });
      } else {
        localStorage.setItem(RISK_URL_STORAGE_KEY, url);
      }
    } catch (_) {}
  }

  function renderRiskSignal(sig, sourceLabel, sourceTone = "local") {
    lastRiskSignal = sig;
    lastRiskSource = { label: sourceLabel, tone: sourceTone };
    const metaEl = document.getElementById("riskDiagMeta");
    const sourcePillEl = document.getElementById("riskSourcePill");
    const statusDotEl = document.getElementById("riskStatusDot");
    const levelBarsEl = document.getElementById("riskLevelBars");
    const lightValEl = document.getElementById("riskLightVal");
    const lightSubEl = document.getElementById("riskLightSub");
    const premBadgeEl = document.getElementById("riskPremBadge");
    const premValEl = document.getElementById("riskPremVal");
    const premThumbEl = document.getElementById("riskPremThumb");
    const premSubEl = document.getElementById("riskPremSub");
    const volTagEl = document.getElementById("riskVolTag");
    const gridValEl = document.getElementById("riskGridVal");
    const gridSubEl = document.getElementById("riskGridSub");
    const triXauEl = document.getElementById("riskTriXau");
    const triFxEl = document.getElementById("riskTriFx");
    const triPremEl = document.getElementById("riskTriPrem");
    const pulsePillEl = document.getElementById("riskPulsePill");
    const pulseTagEl = document.getElementById("riskPulseTag");
    const pulseSubEl = document.getElementById("riskPulseSub");
    if (!metaEl || !sig) return;

    if (sourcePillEl) {
      sourcePillEl.className = "risk-source-pill";
      if (sourceTone === "cloud") {
        sourcePillEl.textContent = "云端同步";
        sourcePillEl.classList.add("is-cloud");
      } else if (sourceTone === "warn") {
        sourcePillEl.textContent = "已回退本地";
        sourcePillEl.classList.add("is-warn");
      } else {
        sourcePillEl.textContent = "本地快照";
      }
    }
    metaEl.textContent = sourceTone === "warn"
      ? `${sig.date || "--"} · ${sourceLabel}`
      : `截至 ${sig.date || "--"}`;

    // 1. 当前状态与三段热度灯（零 Emoji，纯几何指示器）
    const score = toFiniteNum(sig.crowding_score_0_to_3);
    const segs = levelBarsEl ? Array.from(levelBarsEl.querySelectorAll(".risk-seg")) : [];
    segs.forEach((s) => { s.className = "risk-seg"; });
    if (statusDotEl) statusDotEl.className = "risk-status-dot";

    if (score === null) {
      lightValEl.textContent = "暂无状态数据";
      lightSubEl.textContent = "等待完整行情因子更新";
    } else if (score >= 3) {
      if (statusDotEl) statusDotEl.classList.add("is-danger");
      segs.forEach((s) => s.classList.add("is-danger"));
      lightValEl.textContent = "市场过热，别追高";
      lightSubEl.textContent = "涨幅、波动与国内差价同时偏高，防急跌洗盘";
    } else if (score === 2) {
      if (statusDotEl) statusDotEl.classList.add("is-warn");
      segs.slice(0, 2).forEach((s) => s.classList.add("is-warn"));
      lightValEl.textContent = "局部偏热，慢点买";
      lightSubEl.textContent = "已有两项指标偏高，建议放慢节奏分批控制仓位";
    } else {
      if (statusDotEl) statusDotEl.classList.add("is-ok");
      segs.slice(0, 1).forEach((s) => s.classList.add("is-ok"));
      lightValEl.textContent = "状态正常，按计划买";
      lightSubEl.textContent = "未出现明显扎堆过热，可按自己节奏定投";
    }

    // 2. 国内买贵了吗 + 2004 年以来价位标尺（含 3 层防溢出冗余机制：脏数据熔断 / 休市防错配 / 极值破表提示）
    const anchors = Array.isArray(sig.cn_premium_anchors) ? sig.cn_premium_anchors : [];
    const liveM = state && state.market ? state.market : null;
    const livePlat = liveM && liveM.platform ? liveM.platform : {};
    const liveAuObj = liveM ? (livePlat.active_quote || liveM.au9999) : null;
    const liveAu = liveAuObj ? toFiniteNum(liveAuObj.price) : null;
    const liveIntl = liveM ? toFiniteNum(liveM.intl_cny_per_g) : null;
    const isDomesticClosed = Boolean(liveAuObj && liveAuObj.market_open === false);
    const isIntlFallback = livePlat.active_source === "xau_cny";

    let useLiveMarket = false;
    let liveFallbackNote = "";
    let premPct = toFiniteNum(sig.cn_premium_pct);
    let premP = toFiniteNum(sig.cn_premium_percentile);
    let curAuPrice = toFiniteNum(sig.au9999_cny);
    let baseIntlPrice = toFiniteNum(sig.xau_cny_g);

    if (liveAu !== null && liveAu > 100 && liveIntl !== null && liveIntl > 100) {
      if (isDomesticClosed || isIntlFallback) {
        // 冗余保护 2：休市或切换国际折合时，避免拿停盘价与实时国际价错配出“伪溢价”
        liveFallbackNote = isDomesticClosed ? "国内休市 · 沿用最近有效差价" : "国际折合模式 · 沿用国内基准差价";
      } else {
        const rawLivePrem = ((liveAu - liveIntl) / liveIntl) * 100;
        // 冗余保护 1：极端脏数据物理熔断区间 [-10%, +15%]
        if (rawLivePrem >= -10 && rawLivePrem <= 15) {
          useLiveMarket = true;
          curAuPrice = liveAu;
          baseIntlPrice = liveIntl;
          premPct = rawLivePrem;
          const liveEstP = estimatePercentileFromAnchors(premPct, anchors);
          if (liveEstP !== null) premP = liveEstP;
        } else {
          liveFallbackNote = "实时报价波动异常 · 已熔断回退基准";
        }
      }
    }

    const premDotsEl = document.getElementById("riskPremDots");
    const premTipEl = document.getElementById("riskPremTooltip");
    const premMeterEl = document.getElementById("riskPremMeter");

    const showMeterTip = (pctPos, title, priceStr, subStr) => {
      if (!premTipEl) return;
      premTipEl.textContent = "";
      const row1 = document.createElement("div");
      const tSpan = document.createElement("span");
      tSpan.className = "risk-tip-title";
      tSpan.textContent = title;
      const pSpan = document.createElement("span");
      pSpan.className = "risk-tip-price num";
      pSpan.textContent = priceStr;
      row1.appendChild(tSpan);
      row1.appendChild(pSpan);
      premTipEl.appendChild(row1);
      if (subStr) {
        const sSpan = document.createElement("span");
        sSpan.className = "risk-tip-sub num";
        sSpan.textContent = subStr;
        premTipEl.appendChild(sSpan);
      }
      premTipEl.style.left = `${pctPos}%`;
      premTipEl.className = "risk-meter-tooltip";
      if (pctPos <= 22) premTipEl.classList.add("align-left");
      else if (pctPos >= 78) premTipEl.classList.add("align-right");
    };

    const hideMeterTip = () => {
      if (premTipEl) premTipEl.classList.add("hidden");
    };

    // 防止 15 秒行情刷新重建锚点时残留僵尸 Tooltip
    hideMeterTip();
    if (premMeterEl) {
      premMeterEl.onmouseleave = hideMeterTip;
    }

    if (premPct === null || premP === null) {
      if (premBadgeEl) {
        premBadgeEl.textContent = "--";
        premBadgeEl.className = "risk-pill-num num";
      }
      if (premDotsEl) premDotsEl.textContent = "";
      if (premThumbEl) {
        premThumbEl.classList.add("hidden");
        premThumbEl.onmouseenter = null;
        premThumbEl.onfocus = null;
        premThumbEl.onmouseleave = null;
        premThumbEl.onblur = null;
      }
      premValEl.textContent = "暂无国内差价";
      premSubEl.textContent = "等待国内 AU9999 行情同步";
    } else {
      const premSign = premPct >= 0 ? `+${premPct.toFixed(2)}%` : `${premPct.toFixed(2)}%`;
      const isExtremeHigh = premP >= 98;
      const isExtremeLow = premP <= 2;

      const fmtSpreadCny = (diffCny, fallbackSign = premSign) => {
        if (diffCny === null) return `差价 ${fallbackSign}`;
        if (Math.abs(diffCny) < 0.05) return "与国际持平";
        return diffCny > 0
          ? `比国际贵 ¥${diffCny.toFixed(1)}/克`
          : `比国际便宜 ¥${Math.abs(diffCny).toFixed(1)}/克`;
      };

      const curSpreadCny = (curAuPrice !== null && baseIntlPrice !== null)
        ? (curAuPrice - baseIntlPrice)
        : (baseIntlPrice !== null ? baseIntlPrice * (premPct / 100) : null);

      if (premBadgeEl) {
        premBadgeEl.textContent = fmtSpreadCny(curSpreadCny, premSign);
        premBadgeEl.className = "risk-pill-num num " + (premP >= 90 ? "is-up" : premP <= 20 ? "is-down" : "");
      }
      const clampedThumb = Math.max(2, Math.min(98, premP));
      if (premThumbEl) {
        premThumbEl.classList.remove("hidden");
        premThumbEl.style.left = `${clampedThumb}%`;
        const showCurrentTip = () => {
          const priceStr = curAuPrice !== null ? `¥${curAuPrice.toFixed(2)}/克` : "--";
          const tagTitle = useLiveMarket ? "当前" : "最近基准";
          const extremeNote = isExtremeHigh
            ? "已达历史顶部极值"
            : isExtremeLow
              ? "已达历史底部极值"
              : `2004 年以来 ${premP.toFixed(0)}% 分位`;
          showMeterTip(
            clampedThumb,
            `${tagTitle} ·`,
            fmtSpreadCny(curSpreadCny, premSign),
            `国内 ${priceStr}（${premSign} · ${extremeNote}）`
          );
        };
        premThumbEl.onmouseenter = showCurrentTip;
        premThumbEl.onfocus = showCurrentTip;
        premThumbEl.onmouseleave = hideMeterTip;
        premThumbEl.onblur = hideMeterTip;
      }

      // 渲染 5 个 2004 年以来关键分位差价点（主行先说每克贵/便宜几元，副行附今日折合参考价）
      if (premDotsEl) {
        premDotsEl.textContent = "";
        anchors.forEach((a) => {
          const pct = toFiniteNum(a && a.pct);
          const aprem = toFiniteNum(a && a.prem_pct);
          if (pct === null || aprem === null) return;
          const dot = document.createElement("button");
          dot.type = "button";
          dot.className = "risk-meter-dot " + (pct <= 20 ? "zone-low" : pct >= 90 ? "zone-high" : "zone-mid");
          dot.style.left = `${Math.max(2, Math.min(98, pct))}%`;
          dot.setAttribute("aria-label", `${a.label || ""}差价参考`);
          const openTip = () => {
            const pSign = aprem >= 0 ? `+${aprem.toFixed(2)}%` : `${aprem.toFixed(2)}%`;
            const diffCny = baseIntlPrice !== null ? baseIntlPrice * (aprem / 100) : null;
            const refPrice = baseIntlPrice !== null ? baseIntlPrice + diffCny : null;
            const mainStr = fmtSpreadCny(diffCny, pSign);
            const subStr = refPrice !== null
              ? `折合今日 ≈ ¥${refPrice.toFixed(2)}/克（${pSign}）`
              : `2004 年以来 ${pct}% 分位`;
            showMeterTip(pct, `${a.label || `${pct}%位`} ·`, mainStr, subStr);
          };
          dot.addEventListener("mouseenter", openTip);
          dot.addEventListener("focus", openTip);
          dot.addEventListener("mouseleave", hideMeterTip);
          dot.addEventListener("blur", hideMeterTip);
          premDotsEl.appendChild(dot);
        });
      }

      // 冗余保护 3：极值破表提示 + 精炼单行大白话（确保全屏 4 栏底行齐平不折行）
      if (isExtremeHigh) {
        premValEl.textContent = "极度偏贵（破极值）";
        premSubEl.textContent = liveFallbackNote || "突破 2004 年以来极值 · 警惕急回落";
      } else if (premP >= 90) {
        premValEl.textContent = "国内偏贵";
        const isPolicy = String(sig.cn_premium_regime || "").includes("政策");
        premSubEl.textContent = liveFallbackNote || (isPolicy
          ? "持续偏贵 · 注意政策因素，慎等回调"
          : `高于历史 ${premP.toFixed(0)}% 交易日 · 1 月内易回落`);
      } else if (isExtremeLow) {
        premValEl.textContent = "极度划算（破极值）";
        premSubEl.textContent = liveFallbackNote || "跌破 2004 年以来极值 · 罕见折价";
      } else if (premP <= 20) {
        premValEl.textContent = "比较划算";
        premSubEl.textContent = liveFallbackNote || "2004 年以来低水分区间 · 买得划算";
      } else {
        premValEl.textContent = "价格合理";
        premSubEl.textContent = liveFallbackNote || "2004 年以来正常差价 · 没多花冤枉钱";
      }
    }

    // 3. 建议补仓间隔（大号金融等宽数字 + 单位层级）
    const grid = Array.isArray(sig.suggested_buy_grid_cny) ? sig.suggested_buy_grid_cny : null;
    const g0 = grid && grid.length >= 2 ? toFiniteNum(grid[0]) : null;
    const g1 = grid && grid.length >= 2 ? toFiniteNum(grid[1]) : null;
    const volP = toFiniteNum(sig.volatility_percentile);
    if (g0 !== null && g1 !== null) {
      gridValEl.textContent = "";
      gridValEl.appendChild(document.createTextNode(`每跌 ¥${g0.toFixed(1)} ~ ${g1.toFixed(1)}`));
      const unitSpan = document.createElement("span");
      unitSpan.className = "risk-grid-unit";
      unitSpan.textContent = "/克";
      gridValEl.appendChild(unitSpan);

      const isHighVol = volP !== null && volP >= 80;
      if (volTagEl) {
        volTagEl.textContent = isHighVol ? "高波动 · 宽间隔" : "波动平稳";
        volTagEl.className = isHighVol ? "risk-vol-tag is-high" : "risk-vol-tag";
      }
      gridSubEl.textContent = isHighVol
        ? "近期晃动较大，拉宽间隔更不容易过早满仓"
        : "近期波动平稳，可按常规间隔分批低吸";
    } else {
      if (volTagEl) {
        volTagEl.textContent = "--";
        volTagEl.className = "risk-vol-tag";
      }
      gridValEl.textContent = "暂无补仓建议";
      gridSubEl.textContent = "等待波动率模型更新";
    }

    // 4. 涨跌原因三列拆解（同频粉涨绿跌）+ 盘中小时状态
    const tri = sig.cn_tri_attribution;
    const setTriCell = (el, rawVal) => {
      if (!el) return;
      const n = toFiniteNum(rawVal);
      if (n === null) {
        el.textContent = "--";
        el.className = "risk-tri-v is-flat";
        return;
      }
      el.textContent = n >= 0 ? `+${n.toFixed(2)}%` : `${n.toFixed(2)}%`;
      if (Math.abs(n) < 0.005) {
        el.className = "risk-tri-v is-flat";
      } else {
        el.className = n > 0 ? "risk-tri-v is-up" : "risk-tri-v is-down";
      }
    };
    if (tri && typeof tri === "object") {
      setTriCell(triXauEl, tri.xau_usd_contrib_pct);
      setTriCell(triFxEl, tri.usdcny_contrib_pct);
      setTriCell(triPremEl, tri.cn_premium_contrib_pct);
    } else {
      setTriCell(triXauEl, null);
      setTriCell(triFxEl, null);
      setTriCell(triPremEl, null);
    }

    const hp = sig.hourly_pulse;
    if (hp && typeof hp === "object") {
      const sessName = String(hp.session || "").split("(")[0] || "盘中";
      const ret1h = toFiniteNum(hp.ret_1h_pct);
      const timeShort = String(hp.latest_bar_bj || "--").replace(/^\d{4}-/, "");
      if (hp.is_pulse_now) {
        const dir = ret1h !== null && ret1h < 0 ? "急跌" : "急拉";
        if (pulsePillEl) pulsePillEl.className = "risk-pulse-pill is-alert";
        if (pulseTagEl) pulseTagEl.textContent = `${sessName}${dir}异动`;
        pulseSubEl.textContent = ret1h !== null
          ? `1 小时波动 ${ret1h >= 0 ? "+" : ""}${ret1h.toFixed(2)}%（${timeShort}），切勿冲动追单`
          : `检测到盘中急剧异动（${timeShort}），切勿冲动追单`;
      } else {
        if (pulsePillEl) pulsePillEl.className = "risk-pulse-pill";
        if (pulseTagEl) pulseTagEl.textContent = `${sessName}平稳`;
        pulseSubEl.textContent = `最新小时监测 ${timeShort} · 未触发盘中急涨急跌`;
      }
    } else {
      if (pulsePillEl) pulsePillEl.className = "risk-pulse-pill";
      if (pulseTagEl) pulseTagEl.textContent = "无小时数据";
      pulseSubEl.textContent = "暂无盘中小时级监测数据";
    }
  }

  async function fetchJsonWithTimeout(url, timeoutMs = 8000) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const resp = await fetch(url, {
        cache: "no-store",
        signal: controller ? controller.signal : undefined,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function loadRiskSignal() {
    const seq = ++riskReqSeq;
    const metaEl = document.getElementById("riskDiagMeta");
    const refBtn = document.getElementById("riskRefreshBtn");
    const refText = document.getElementById("riskRefreshText");
    if (refBtn) refBtn.disabled = true;
    if (refText) refText.textContent = "刷新中...";

    try {
      const savedUrl = (await getSavedRiskUrl()).trim();
      const remoteUrl = savedUrl || DEFAULT_RISK_SIGNAL_URL;
      if (seq !== riskReqSeq) return;
      let remoteErrReason = "";

      if (remoteUrl) {
        if (!isAllowedSignalUrl(remoteUrl)) {
          remoteErrReason = "云端链接格式无效，已回退本地快照";
        } else {
          try {
            const sep = remoteUrl.includes("?") ? "&" : "?";
            const data = await fetchJsonWithTimeout(`${remoteUrl}${sep}_t=${Date.now()}`, 8000);
            if (seq !== riskReqSeq) return;
            if (isValidSignalPayload(data)) {
              renderRiskSignal(data, "云端自动同步", "cloud");
              return;
            }
            remoteErrReason = "云端内容为空或非信号格式（请填 Raw 直链）";
          } catch (_) {
            if (seq !== riskReqSeq) return;
            remoteErrReason = "云端拉取失败或超时";
          }
        }
      }

      // 未配置远程 URL 或拉取失败时，回退读取插件内置快照
      try {
        const localUrl = (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL)
          ? chrome.runtime.getURL("latest_signal.json")
          : "latest_signal.json";
        const data = await fetchJsonWithTimeout(localUrl, 5000);
        if (seq !== riskReqSeq) return;
        if (isValidSignalPayload(data)) {
          renderRiskSignal(data, remoteErrReason || "本地快照", remoteErrReason ? "warn" : "local");
          return;
        }
      } catch (_) {}

      if (seq === riskReqSeq && metaEl) metaEl.textContent = "暂未读取到有效诊断数据";
    } finally {
      if (seq === riskReqSeq) {
        if (refBtn) refBtn.disabled = false;
        if (refText) refText.textContent = "刷新";
      }
    }
  }

  function initRiskDiagCard() {
    const cfgBtn = document.getElementById("riskConfigBtn");
    const refBtn = document.getElementById("riskRefreshBtn");
    const cfgBar = document.getElementById("riskConfigBar");
    const urlInput = document.getElementById("riskUrlInput");
    const errEl = document.getElementById("riskConfigError");
    const saveBtn = document.getElementById("riskUrlSaveBtn");
    const cancelBtn = document.getElementById("riskUrlCancelBtn");

    const hideConfigError = () => {
      if (errEl) {
        errEl.textContent = "";
        errEl.classList.add("hidden");
      }
    };

    if (cfgBtn && cfgBar && urlInput) {
      cfgBtn.addEventListener("click", async () => {
        const isHidden = cfgBar.classList.contains("hidden");
        hideConfigError();
        if (isHidden) {
          urlInput.value = await getSavedRiskUrl();
          cfgBar.classList.remove("hidden");
          urlInput.focus();
        } else {
          cfgBar.classList.add("hidden");
        }
      });
    }

    if (cancelBtn && cfgBar) {
      cancelBtn.addEventListener("click", () => {
        hideConfigError();
        cfgBar.classList.add("hidden");
      });
    }

    if (saveBtn && cfgBar && urlInput) {
      const handleSave = async () => {
        const trimmed = urlInput.value.trim();
        if (trimmed && !isAllowedSignalUrl(trimmed)) {
          if (errEl) {
            errEl.textContent = "请输入以 https:// 开头的 Raw 直链";
            errEl.classList.remove("hidden");
          }
          return;
        }
        hideConfigError();
        await setSavedRiskUrl(trimmed);
        cfgBar.classList.add("hidden");
        loadRiskSignal();
      };
      saveBtn.addEventListener("click", handleSave);
      urlInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") handleSave();
        if (e.key === "Escape") {
          hideConfigError();
          cfgBar.classList.add("hidden");
        }
      });
    }

    if (refBtn) {
      refBtn.addEventListener("click", () => loadRiskSignal());
    }
    loadRiskSignal();
    // 每 15 分钟自动静默同步一次最新风控诊断
    setInterval(() => loadRiskSignal(), 15 * 60 * 1000);
  }

  // ========== 初始化 ==========
  applyTheme(state.themeMode);
  updateNotifyIcon();
  initFloatingBar();
  initMacroModal();
  initBackupButtons();
  initRiskDiagCard();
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
