/**
 * AurumPulse v2.0.0 纯浏览器插件核心引擎（MV3 Service Worker 模块）
 * 彻底替代原 server.py + macro_events.py + updater.py，零 Python 依赖。
 */

const TROY_OUNCE_TO_GRAM = 31.1034768;
const GITHUB_LATEST_API = "https://api.github.com/repos/zwubaili/AurumPulse/releases/latest";

const SOURCE_META = {
  au9999: { label: "上金所 AU9999", short: "AU9999" },
  czbank: { label: "浙商积存金", short: "浙商" },
  xau_cny: { label: "国际折合", short: "折合" },
};

const EVENT_META = {
  fomc: { short_title: "美联储议息", impact: "降息/鸽派 → 利多黄金；加息/鹰派 → 利空黄金" },
  nfp: { short_title: "美国非农", impact: "就业低于预期 → 利多黄金；就业强劲 → 利空黄金" },
  cpi: { short_title: "美国CPI", impact: "通胀回落 → 利多黄金；通胀反弹 → 短期压制黄金" },
  pce: { short_title: "美国核心PCE", impact: "低于预期 → 强化降息利多；高于预期 → 利空黄金" },
  powell: { short_title: "鲍威尔讲话", impact: "表态偏鸽 → 利多黄金；强调维持高利率 → 利空黄金" },
  custom: { short_title: "自定义节点", impact: "用户自定义关注的黄金波动节点" },
};

const OFFICIAL_FOMC_ET_DATES = [
  [2025, 1, 29], [2025, 3, 19], [2025, 5, 7], [2025, 6, 18],
  [2025, 7, 30], [2025, 9, 17], [2025, 10, 29], [2025, 12, 10],
  [2026, 1, 28], [2026, 3, 18], [2026, 4, 29], [2026, 6, 17],
  [2026, 7, 29], [2026, 9, 16], [2026, 10, 28], [2026, 12, 9],
  [2027, 1, 27], [2027, 3, 17], [2027, 4, 28], [2027, 6, 16],
  [2027, 7, 28], [2027, 9, 15], [2027, 10, 27], [2027, 12, 15],
];

const WEEKDAY_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

// 内存缓存（Service Worker 存活期间有效）
const _mem = {
  marketTs: 0,
  marketData: null,
  lastActiveSource: null,
  czFailCount: 0,
  czCooldownUntil: 0,
  klineCache: {},
  newsTs: 0,
  newsData: null,
  macroFeedTs: 0,
  macroFeedEvents: [],
};

// ========== 工具函数 ==========
function roundN(v, d = 2) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  const f = Math.pow(10, d);
  return Math.round(n * f) / f;
}

function getBjNow() {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utcMs + 8 * 3600000);
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function fmtBjDateTime(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function storageGet(keys) {
  return chrome.storage.local.get(keys);
}

async function storageSet(obj) {
  return chrome.storage.local.set(obj);
}

function getAppVersion() {
  try {
    return "v" + chrome.runtime.getManifest().version;
  } catch (_) {
    return "v2.0.0";
  }
}

// ========== 交易时段判定（北京时间） ==========
function getMarketStatus() {
  const bj = getBjNow();
  const wd = bj.getDay(); // 0=周日, 1=周一 .. 6=周六
  const mins = bj.getHours() * 60 + bj.getMinutes();

  // 1. 上金所 AU9999：周一~五 09:00-11:30, 13:30-15:30, 20:00-24:00；周二~六 00:00-02:30
  let auOpen = false;
  let auStatus = "休市中";
  if (wd >= 1 && wd <= 5) {
    if ((mins >= 540 && mins < 690) || (mins >= 810 && mins < 930) || mins >= 1200) {
      auOpen = true;
      auStatus = "交易中";
    } else if (wd >= 2 && mins < 150) {
      auOpen = true;
      auStatus = "夜盘交易中";
    } else if (mins >= 690 && mins < 810) {
      auStatus = "午休 13:30开";
    } else if (mins >= 930 && mins < 1200) {
      auStatus = "盘间休市 20:00开";
    } else {
      auStatus = "休市 09:00开";
    }
  } else if (wd === 6 && mins < 150) {
    auOpen = true;
    auStatus = "夜盘交易中";
  } else {
    auStatus = "周末休市";
  }

  // 2. 浙商积存金：周一 07:00 ~ 周六 04:00
  let czOpen = false;
  if (wd === 1) czOpen = mins >= 420;
  else if (wd >= 2 && wd <= 5) czOpen = true;
  else if (wd === 6) czOpen = mins < 240;

  // 3. 国际 XAU/USD：周一 06:00 ~ 周六 05:00
  let xauOpen = false;
  if (wd === 1) xauOpen = mins >= 360;
  else if (wd >= 2 && wd <= 5) xauOpen = true;
  else if (wd === 6) xauOpen = mins < 300;

  return {
    au_open: auOpen,
    au_status: auStatus,
    cz_open: czOpen,
    cz_status: czOpen ? "交易中" : "周末休市",
    xau_open: xauOpen,
    xau_status: xauOpen ? "交易中" : "周末休市",
  };
}

// ========== 行情抓取（新浪 + 浙商积存金） ==========
async function fetchSinaRaw() {
  const url = "https://hq.sinajs.cn/list=hf_XAU,gds_AU9999,fx_susdcny";
  const resp = await fetchWithTimeout(url, { cache: "no-store" }, 5000);
  if (!resp.ok) throw new Error(`Sina HTTP ${resp.status}`);
  const buf = await resp.arrayBuffer();
  const text = new TextDecoder("gbk", { fatal: false }).decode(buf);

  const parseLine = (key) => {
    const m = text.match(new RegExp(`hq_str_${key}="([^"]*)"`));
    return m ? m[1].split(",") : [];
  };

  const xau = parseLine("hf_XAU");
  const au = parseLine("gds_AU9999");
  const fx = parseLine("fx_susdcny");

  const xauPrice = parseFloat(xau[0]);
  const xauPrev = parseFloat(xau[7]) || xauPrice;
  const xauHigh = parseFloat(xau[4]) || xauPrice;
  const xauLow = parseFloat(xau[5]) || xauPrice;

  const auPrice = parseFloat(au[0]);
  const auPrev = parseFloat(au[7]) || auPrice;
  const auHigh = parseFloat(au[4]) || auPrice;
  const auLow = parseFloat(au[5]) || auPrice;

  const usdCny = parseFloat(fx[1]) || parseFloat(fx[8]) || 7.25;

  if (!Number.isFinite(xauPrice) || xauPrice < 500 || !Number.isFinite(auPrice) || auPrice < 100) {
    throw new Error("Sina quote invalid");
  }

  return {
    xau: {
      price: roundN(xauPrice, 2),
      prev_close: roundN(xauPrev, 2),
      change: roundN(xauPrice - xauPrev, 2),
      change_pct: xauPrev ? roundN(((xauPrice - xauPrev) / xauPrev) * 100, 2) : 0,
      high: roundN(xauHigh, 2),
      low: roundN(xauLow, 2),
    },
    au: {
      price: roundN(auPrice, 2),
      prev_close: roundN(auPrev, 2),
      change: roundN(auPrice - auPrev, 2),
      change_pct: auPrev ? roundN(((auPrice - auPrev) / auPrev) * 100, 2) : 0,
      high: roundN(auHigh, 2),
      low: roundN(auLow, 2),
    },
    usd_cny: roundN(usdCny, 4),
  };
}

async function fetchCzbankMarket() {
  const now = Date.now();
  if (now < _mem.czCooldownUntil) return null;
  try {
    const resp = await fetchWithTimeout(
      "https://ms.jr.jd.com/gw/generic/hj/h5/m/latestPrice",
      { cache: "no-store" },
      3000
    );
    if (!resp.ok) throw new Error(`CZ HTTP ${resp.status}`);
    const json = await resp.json();
    const d = json?.resultData?.datas || {};
    const price = parseFloat(d.price);
    if (!Number.isFinite(price) || price < 100) throw new Error("CZ price invalid");
    const prev = parseFloat(d.yesterdayPrice) || price;
    const change = roundN(price - prev, 2);
    const pct = prev ? roundN((change / prev) * 100, 2) : 0;
    _mem.czFailCount = 0;
    return {
      price: roundN(price, 2),
      prev_close: roundN(prev, 2),
      change,
      change_pct: pct,
      high: roundN(parseFloat(d.maxPrice) || price, 2),
      low: roundN(parseFloat(d.minPrice) || price, 2),
    };
  } catch (_) {
    _mem.czFailCount += 1;
    if (_mem.czFailCount >= 2) {
      _mem.czCooldownUntil = now + 5 * 60 * 1000;
    }
    return null;
  }
}

function selectActiveSource(preferred, st, quotes) {
  const pref = ["auto", "au9999", "czbank", "xau_cny"].includes(preferred) ? preferred : "auto";
  let active = "au9999";
  let reason = "";

  if (pref === "auto") {
    if (st.au_open) {
      active = "au9999";
      reason = "智能自动 · 上金所开盘中";
    } else if (st.cz_open && quotes.czbank) {
      active = "czbank";
      reason = `智能自动 · AU9999${st.au_status}，浙商接力`;
    } else if (st.xau_open) {
      active = "xau_cny";
      reason = `智能自动 · 国内休市，国际折合接力`;
    } else {
      active = quotes.czbank ? "czbank" : "au9999";
      reason = "智能自动 · 全球周末休市";
    }
  } else if (pref === "czbank") {
    active = quotes.czbank ? "czbank" : "au9999";
    reason = quotes.czbank ? "手动常驻 · 浙商积存金" : "浙商暂不可用，临时回退 AU9999";
  } else if (pref === "xau_cny") {
    active = "xau_cny";
    reason = "手动常驻 · 国际现货折合人民币";
  } else {
    active = "au9999";
    reason = "手动常驻 · 上金所 AU9999";
  }

  const meta = SOURCE_META[active] || SOURCE_META.au9999;
  const activeQuote = quotes[active] || quotes.au9999;
  const isOpen =
    active === "au9999" ? st.au_open : active === "czbank" ? st.cz_open : st.xau_open;
  const statusText =
    active === "au9999" ? st.au_status : active === "czbank" ? st.cz_status : st.xau_status;

  return {
    preferred_source: pref,
    active_source: active,
    source_label: meta.label,
    short_badge: meta.short,
    switch_reason: reason,
    is_open: isOpen,
    status_text: statusText,
    active_quote: activeQuote,
  };
}

// ========== 价格历史与预警 ==========
async function recordAndGetHistory(xauUsd, auCny, usdCny, isLive) {
  const { aurum_price_history = [] } = await storageGet(["aurum_price_history"]);
  const nowSec = Math.floor(Date.now() / 1000);
  let hist = Array.isArray(aurum_price_history) ? aurum_price_history : [];

  if (isLive) {
    const last = hist[hist.length - 1];
    if (!last || nowSec - last.ts >= 30) {
      hist.push({ ts: nowSec, xau_usd: xauUsd, au9999_cny: auCny, usd_cny: usdCny });
      const cutoff = nowSec - 86400;
      hist = hist.filter((p) => p.ts >= cutoff);
      if (hist.length > 2880) hist = hist.slice(-2880);
      await storageSet({ aurum_price_history: hist });
    }
  }
  return hist;
}

async function evaluateAlerts(auPrice, xauPrice) {
  const { aurum_alerts = [] } = await storageGet(["aurum_alerts"]);
  const alerts = Array.isArray(aurum_alerts) ? aurum_alerts : [];
  const triggered = [];
  const nowStr = fmtBjDateTime(getBjNow());
  let changed = false;

  for (const a of alerts) {
    if (!a.enabled || a.triggered_at) continue;
    const cur = a.symbol === "AU9999" ? auPrice : xauPrice;
    const hit =
      (a.condition === "above" && cur >= a.target_price) ||
      (a.condition === "below" && cur <= a.target_price);
    if (hit) {
      a.triggered_at = nowStr;
      a.enabled = false;
      changed = true;
      triggered.push({ ...a, current_price: cur });
    }
  }
  if (changed) {
    await storageSet({ aurum_alerts: alerts });
  }
  return triggered;
}

// ========== 主行情聚合入口 ==========
async function getMarketData(force = false) {
  const now = Date.now();
  if (!force && _mem.marketData && now - _mem.marketTs < 8000) {
    return _mem.marketData;
  }

  const { aurum_settings = {}, aurum_market_cache = null } = await storageGet([
    "aurum_settings",
    "aurum_market_cache",
  ]);
  const preferred = aurum_settings.preferred_source || "auto";
  const st = getMarketStatus();

  let live = true;
  let sina = null;
  let cz = null;

  try {
    [sina, cz] = await Promise.all([fetchSinaRaw(), fetchCzbankMarket()]);
  } catch (_) {
    live = false;
  }

  if (!live || !sina) {
    const cached = _mem.marketData || aurum_market_cache;
    if (cached) {
      return { ...cached, live: false, updated_at: fmtBjDateTime(getBjNow()) };
    }
    throw new Error("暂时无法连接行情接口，请检查网络");
  }

  sina.xau.market_open = st.xau_open;
  sina.xau.market_status = st.xau_status;
  sina.au.market_open = st.au_open;
  sina.au.market_status = st.au_status;
  if (cz) {
    cz.market_open = st.cz_open;
    cz.market_status = st.cz_status;
  }

  const xauCnyPrice = roundN((sina.xau.price * sina.usd_cny) / TROY_OUNCE_TO_GRAM, 2);
  const xauCnyPrev = roundN((sina.xau.prev_close * sina.usd_cny) / TROY_OUNCE_TO_GRAM, 2);
  const xauCnyQuote = {
    price: xauCnyPrice,
    prev_close: xauCnyPrev,
    change: roundN(xauCnyPrice - xauCnyPrev, 2),
    change_pct: xauCnyPrev ? roundN(((xauCnyPrice - xauCnyPrev) / xauCnyPrev) * 100, 2) : 0,
    high: roundN((sina.xau.high * sina.usd_cny) / TROY_OUNCE_TO_GRAM, 2),
    low: roundN((sina.xau.low * sina.usd_cny) / TROY_OUNCE_TO_GRAM, 2),
    market_open: st.xau_open,
    market_status: st.xau_status,
  };

  const quotes = { au9999: sina.au, czbank: cz, xau_cny: xauCnyQuote };
  const platform = selectActiveSource(preferred, st, quotes);
  const switched = _mem.lastActiveSource && _mem.lastActiveSource !== platform.active_source;
  _mem.lastActiveSource = platform.active_source;

  const activeDomesticPrice = platform.active_quote.price;
  const premium = roundN(activeDomesticPrice - xauCnyPrice, 2);
  const premiumPct = xauCnyPrice ? roundN((premium / xauCnyPrice) * 100, 2) : 0;

  const history = await recordAndGetHistory(sina.xau.price, activeDomesticPrice, sina.usd_cny, true);
  const triggeredAlerts = switched ? [] : await evaluateAlerts(activeDomesticPrice, sina.xau.price);

  const payload = {
    live: true,
    app_version: getAppVersion(),
    updated_at: fmtBjDateTime(getBjNow()),
    xau_usd: sina.xau,
    au9999: sina.au,
    czbank: cz,
    usd_cny: sina.usd_cny,
    xau_cny_gram: xauCnyPrice,
    intl_cny_per_g: xauCnyPrice,
    premium_cny: premium,
    premium_pct: premiumPct,
    market_status: st,
    platform,
    history,
    triggered_alerts: triggeredAlerts,
  };

  _mem.marketData = payload;
  _mem.marketTs = now;
  await storageSet({ aurum_market_cache: payload });
  return payload;
}

// ========== K 线数据（24H / 7D / 30D / 1Y） ==========
async function fetchKlineData(symbol = "AU9999", rng = "30d") {
  if (rng === "24h") {
    const m = await getMarketData(false);
    const pts = (m.history || []).map((p) => {
      const d = new Date(p.ts * 1000);
      const label = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      const val =
        symbol === "XAUUSD"
          ? p.xau_usd
          : symbol === "XAU_CNY"
          ? roundN((p.xau_usd * p.usd_cny) / TROY_OUNCE_TO_GRAM, 2)
          : p.au9999_cny;
      return { label, price: val };
    });
    const prices = pts.map((p) => p.price).filter(Number.isFinite);
    return {
      symbol,
      range: rng,
      source_desc: "本地实时分时",
      min: prices.length ? Math.min(...prices) : 0,
      max: prices.length ? Math.max(...prices) : 0,
      points: pts,
    };
  }

  const cacheKey = `${symbol}_${rng}`;
  const cached = _mem.klineCache[cacheKey];
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
    return cached.data;
  }

  const m = await getMarketData(false);
  const usdCny = m.usd_cny || 7.25;
  let url = "";
  let limit = rng === "7d" ? 80 : rng === "30d" ? 30 : 250;

  if (symbol === "AU9999") {
    url =
      rng === "7d"
        ? "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_k=/InnerFuturesNewService.getFewMinLine?symbol=AU0&type=60"
        : "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_k=/InnerFuturesNewService.getDailyKLine?symbol=AU0";
  } else {
    url =
      "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_k=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=XAU";
    if (rng === "7d") limit = 10;
  }

  const resp = await fetchWithTimeout(url, { cache: "no-store" }, 6000);
  const text = await resp.text();
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) throw new Error("K线数据解析失败");
  const rows = JSON.parse(match[0]);
  const sliced = rows.slice(-limit);

  const points = sliced
    .map((r) => {
      const dateStr = r.d || r.date || "";
      let close = parseFloat(r.c || r.close);
      if (!Number.isFinite(close)) return null;
      if (symbol === "XAU_CNY") {
        close = roundN((close * usdCny) / TROY_OUNCE_TO_GRAM, 2);
      } else {
        close = roundN(close, 2);
      }
      const label = rng === "7d" && dateStr.length > 10 ? dateStr.slice(5, 16) : dateStr.slice(5, 10);
      return { label, price: close };
    })
    .filter(Boolean);

  const prices = points.map((p) => p.price).filter(Number.isFinite);
  const result = {
    symbol,
    range: rng,
    source_desc: symbol === "AU9999" ? "新浪沪金 AU0" : "新浪国际现货 XAU",
    min: prices.length ? Math.min(...prices) : 0,
    max: prices.length ? Math.max(...prices) : 0,
    points,
  };
  _mem.klineCache[cacheKey] = { ts: Date.now(), data: result };
  return result;
}

// ========== 持仓与交易计算 ==========
async function computePortfolio(activePrice) {
  const { aurum_transactions = [] } = await storageGet(["aurum_transactions"]);
  const txs = [...aurum_transactions]
    .map((t) => ({
      ...t,
      type: t.type || t.action || "buy",
      price_cny: Number(t.price_cny ?? t.price_per_gram) || 0,
      fee_cny: Number(t.fee_cny ?? t.fee) || 0,
    }))
    .sort((a, b) => `${a.trade_date}_${a.id}`.localeCompare(`${b.trade_date}_${b.id}`));

  let grams = 0;
  let costBasis = 0;
  let realizedPnl = 0;
  let totalFees = 0;

  for (const t of txs) {
    const g = Number(t.grams) || 0;
    const p = t.price_cny;
    const fee = t.fee_cny;
    totalFees += fee;
    if (t.type === "buy") {
      grams += g;
      costBasis += g * p + fee;
    } else if (t.type === "sell" && grams > 0) {
      const avg = costBasis / grams;
      const sellG = Math.min(g, grams);
      realizedPnl += sellG * p - fee - sellG * avg;
      grams -= sellG;
      costBasis -= sellG * avg;
      if (grams < 1e-6) {
        grams = 0;
        costBasis = 0;
      }
    }
  }

  const avgCost = grams > 0 ? costBasis / grams : 0;
  const marketValue = grams * activePrice;
  const unrealizedPnl = marketValue - costBasis;
  const unrealizedPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;

  return {
    summary: {
      total_grams: roundN(grams, 4),
      avg_cost_cny: roundN(avgCost, 2),
      total_cost_cny: roundN(costBasis, 2),
      cost_basis_cny: roundN(costBasis, 2),
      market_value_cny: roundN(marketValue, 2),
      unrealized_pnl_cny: roundN(unrealizedPnl, 2),
      unrealized_pnl_pct: roundN(unrealizedPct, 2),
      realized_pnl_cny: roundN(realizedPnl, 2),
      total_fees_cny: roundN(totalFees, 2),
      current_price: roundN(activePrice, 2),
    },
    transactions: [...txs].reverse(),
  };
}

// ========== 财经快讯 & 国际大事（双频道并行抓取） ==========
async function fetchNews(force = false) {
  if (!force && _mem.newsData && Date.now() - _mem.newsTs < 60000) {
    return _mem.newsData;
  }
  try {
    const urls = [
      { url: "https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&k=&num=20&page=1", cat: "finance" },
      { url: "https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2515&k=&num=15&page=1", cat: "world" },
    ];
    const settled = await Promise.allSettled(
      urls.map((u) => fetchWithTimeout(u.url, { cache: "no-store" }, 5000).then((r) => r.json()))
    );
    const seen = new Set();
    const rawList = [];
    settled.forEach((res, idx) => {
      if (res.status !== "fulfilled") return;
      const arr = res.value?.result?.data || [];
      const defaultCat = urls[idx].cat;
      for (const it of arr) {
        const title = (it.title || "").trim();
        if (!title || seen.has(title)) continue;
        seen.add(title);
        rawList.push({ ...it, _defaultCat: defaultCat });
      }
    });
    rawList.sort((a, b) => (Number(b.ctime) || 0) - (Number(a.ctime) || 0));

    const items = rawList.slice(0, 35).map((it) => {
      const title = it.title || "";
      const isWorld =
        it._defaultCat === "world" ||
        /美联储|美债|中东|伊朗|以色列|俄乌|关税|特朗普|黄金|央行|非农|CPI|美国|欧洲|日本/.test(title);
      const isBull = /降息|避险|冲突|增持|新高|大涨|突破/.test(title);
      const isBear = /加息|大跌|跳水|回落|走强/.test(title);
      const d = new Date((Number(it.ctime) || Date.now() / 1000) * 1000);
      return {
        title,
        summary: (it.intro || "").slice(0, 120),
        url: it.url || it.wapurl || "",
        time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
        ctime: Number(it.ctime) || Math.floor(Date.now() / 1000),
        category: isWorld ? "world" : "finance",
        source: it.media_name || "新浪财经",
        tag: isBull ? "利多信号" : isBear ? "压制信号" : isWorld ? "国际宏观" : "财经快讯",
        impact: isBull ? "bull" : isBear ? "bear" : "neutral",
      };
    });
    const nowTime = fmtBjDateTime(getBjNow()).slice(11);
    const res = { live: true, fetched_at: nowTime, updated_at: nowTime, items };
    _mem.newsData = res;
    _mem.newsTs = Date.now();
    return res;
  } catch (_) {
    return _mem.newsData || { live: false, fetched_at: "--", updated_at: "--", items: [] };
  }
}

// ========== 黄金核心宏观波动节点引擎（A+B 双源） ==========
function nthWeekday(year, month, weekday, n) {
  // weekday: 0=周日 .. 6=周六; n>=1 或 n=-1
  const days = [];
  const d = new Date(year, month - 1, 1);
  while (d.getMonth() === month - 1) {
    if (d.getDay() === weekday) days.push(d.getDate());
    d.setDate(d.getDate() + 1);
  }
  return n > 0 ? days[n - 1] : days[days.length + n];
}

function isUsDst(year, month, day) {
  const start = new Date(year, 2, nthWeekday(year, 3, 0, 2));
  const end = new Date(year, 10, nthWeekday(year, 11, 0, 1));
  const cur = new Date(year, month - 1, day);
  return cur >= start && cur < end;
}

function etToBjDate(year, month, day, hour, minute = 0) {
  const offset = isUsDst(year, month, day) ? 12 : 13;
  return new Date(year, month - 1, day, hour + offset, minute, 0);
}

function generateOfficialMacroEvents(nowBj) {
  const events = [];
  for (const [y, m, d] of OFFICIAL_FOMC_ET_DATES) {
    const dt = etToBjDate(y, m, d, 14, 0);
    if (Math.abs(dt - nowBj) <= 95 * 86400000) {
      events.push({ category: "fomc", title: EVENT_META.fomc.short_title, dt, impact: EVENT_META.fomc.impact, source: "official" });
    }
  }
  for (const dm of [-1, 0, 1, 2, 3]) {
    const base = new Date(nowBj.getFullYear(), nowBj.getMonth() + dm, 1);
    const y = base.getFullYear();
    const m = base.getMonth() + 1;
    const nfpDay = nthWeekday(y, m, 5, 1);
    events.push({ category: "nfp", title: EVENT_META.nfp.short_title, dt: etToBjDate(y, m, nfpDay, 8, 30), impact: EVENT_META.nfp.impact, source: "official" });
    let cpiDay = nthWeekday(y, m, 3, 2);
    if (cpiDay < 10) cpiDay = nthWeekday(y, m, 3, 3);
    events.push({ category: "cpi", title: EVENT_META.cpi.short_title, dt: etToBjDate(y, m, cpiDay, 8, 30), impact: EVENT_META.cpi.impact, source: "official" });
    const pceDay = nthWeekday(y, m, 5, -1);
    events.push({ category: "pce", title: EVENT_META.pce.short_title, dt: etToBjDate(y, m, pceDay, 8, 30), impact: EVENT_META.pce.impact, source: "official" });
  }
  return events;
}

function classifyMacroTitle(raw) {
  const t = String(raw || "");
  if (/美联储.*(利率|议息|FOMC)|FOMC.*利率/i.test(t)) return "fomc";
  if (/美国.*非农就业/.test(t)) return "nfp";
  if (/美国.*(未季调|季调后)?CPI(年率|月率)/i.test(t)) return "cpi";
  if (/美国.*核心PCE物价指数/i.test(t)) return "pce";
  if (/鲍威尔.*(讲话|发表|出席|听证)/.test(t)) return "powell";
  return null;
}

async function fetchMacroFeed(nowBj) {
  if (Date.now() - _mem.macroFeedTs < 6 * 3600 * 1000) return _mem.macroFeedEvents;
  const tasks = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(nowBj.getFullYear(), nowBj.getMonth(), nowBj.getDate() + i);
    const url = `https://cdn-rili.jin10.com/web_data/${d.getFullYear()}/daily/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}/economics.json`;
    tasks.push(
      fetchWithTimeout(url, { cache: "no-store" }, 2500)
        .then((resp) => (resp.ok ? resp.json() : []))
        .catch(() => [])
    );
  }
  const settled = await Promise.allSettled(tasks);
  const results = [];
  for (const res of settled) {
    const arr = res.status === "fulfilled" && Array.isArray(res.value) ? res.value : [];
    for (const it of arr) {
      const country = String(it.country || "");
      if (country && !country.includes("美国")) continue;
      const cat = classifyMacroTitle(`${country}${it.name || ""}`);
      if (!cat || !it.pub_time) continue;
      const parsed = new Date(it.pub_time);
      if (Number.isNaN(parsed.getTime())) continue;
      const bjDt = new Date(parsed.getTime() + parsed.getTimezoneOffset() * 60000 + 8 * 3600000);
      results.push({ category: cat, title: EVENT_META[cat].short_title, dt: bjDt, impact: EVENT_META[cat].impact, source: "feed" });
    }
  }
  _mem.macroFeedTs = Date.now();
  _mem.macroFeedEvents = results;
  return results;
}

function formatMacroCountdown(dt, nowBj) {
  const diffSec = Math.floor((dt - nowBj) / 1000);
  if (diffSec <= 0) return { text: "刚刚公布", isUrgent: true, diffSec };
  if (diffSec <= 86400) {
    const totalMins = Math.max(1, Math.ceil(diffSec / 60));
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    const text = h > 0 && m > 0 ? `${h}小时${m}分后` : h > 0 ? `${h}小时后` : `${m}分钟后`;
    return { text, isUrgent: true, diffSec };
  }
  const d0 = new Date(nowBj.getFullYear(), nowBj.getMonth(), nowBj.getDate());
  const d1 = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const days = Math.round((d1 - d0) / 86400000);
  const text = days === 1 ? "明天" : days === 2 ? "后天" : `${days}天后`;
  return { text, isUrgent: false, diffSec };
}

async function getMacroEventsPayload() {
  const nowBj = getBjNow();
  const merged = new Map();
  for (const ev of generateOfficialMacroEvents(nowBj)) {
    const key = `${ev.category}_${ev.dt.getFullYear()}-${pad2(ev.dt.getMonth() + 1)}-${pad2(ev.dt.getDate())}`;
    merged.set(key, ev);
  }
  const feed = await fetchMacroFeed(nowBj);
  for (const ev of feed) {
    const key = `${ev.category}_${ev.dt.getFullYear()}-${pad2(ev.dt.getMonth() + 1)}-${pad2(ev.dt.getDate())}`;
    merged.set(key, ev);
  }

  const { aurum_macro_custom = [] } = await storageGet(["aurum_macro_custom"]);
  const all = [...merged.values()];
  for (const row of aurum_macro_custom) {
    const m = String(row.event_time || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!m) continue;
    all.push({
      id: row.id,
      category: "custom",
      title: String(row.title || "自定义节点").slice(0, 12),
      dt: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0),
      impact: row.impact || EVENT_META.custom.impact,
      source: "custom",
    });
  }

  const cutoffPast = new Date(nowBj.getTime() - 3600000);
  const cutoff30d = new Date(nowBj.getTime() + 30 * 86400000);
  const cutoff90d = new Date(nowBj.getTime() + 90 * 86400000);
  const upcoming = [];

  all.sort((a, b) => a.dt - b.dt);
  for (const ev of all) {
    if (ev.dt < cutoffPast || ev.dt > cutoff90d) continue;
    // 优先取 30 天内；若不足 3 件，自动向后顺延补足至至少 3 件固定大事件
    if (ev.dt > cutoff30d && upcoming.length >= 3) break;
    const { text, isUrgent, diffSec } = formatMacroCountdown(ev.dt, nowBj);
    const wd = WEEKDAY_CN[ev.dt.getDay()];
    const hm = `${pad2(ev.dt.getHours())}:${pad2(ev.dt.getMinutes())}`;
    const md = `${pad2(ev.dt.getMonth() + 1)}-${pad2(ev.dt.getDate())}`;
    const shortDisplay = isUrgent ? `${ev.title} · ${text}` : `${ev.title} · ${wd} ${hm}（${text}）`;
    const eventUrl =
      ev.source === "custom"
        ? `https://www.bing.com/search?q=${encodeURIComponent(ev.title + " 黄金 最新")}`
        : "https://rili.jin10.com/";
    upcoming.push({
      id: ev.id || null,
      key: `${ev.category}_${ev.dt.getFullYear()}${pad2(ev.dt.getMonth() + 1)}${pad2(ev.dt.getDate())}_${hm}`,
      category: ev.category,
      title: ev.title,
      event_time: `${ev.dt.getFullYear()}-${md} ${hm}`,
      date_md: md,
      weekday: wd,
      time_hm: hm,
      countdown: text,
      is_urgent: isUrgent,
      diff_sec: diffSec,
      short_display: shortDisplay,
      impact: ev.impact,
      source: ev.source,
      url: eventUrl,
    });
  }

  // 叠加高阈值突发重大快讯（仅限近 3 小时内直接冲击黄金/宏观的一级关键词，最多 2 条）
  try {
    const newsRes = await fetchNews(false);
    const nowSec = Math.floor(Date.now() / 1000);
    const breakingRe = /美联储|鲍威尔|降息|加息|非农|CPI|关税|中东|伊朗|以色列|俄乌|央行.*购金|现货黄金|国际金价/;
    const breakingItems = (newsRes.items || [])
      .filter((it) => breakingRe.test(it.title || "") && (!it.ctime || nowSec - it.ctime <= 3 * 3600))
      .slice(0, 2);
    for (const it of breakingItems) {
      const cleanTitle = String(it.title || "").replace(/【.*?】/g, "").trim();
      const shortTitle = cleanTitle.length > 16 ? cleanTitle.slice(0, 16) + "…" : cleanTitle;
      let newsUrl = String(it.url || "").trim();
      if (newsUrl.startsWith("//")) newsUrl = "https:" + newsUrl;
      if (!/^https?:\/\//i.test(newsUrl)) {
        newsUrl = `https://www.bing.com/search?q=${encodeURIComponent(shortTitle + " 黄金")}`;
      }
      upcoming.push({
        id: null,
        key: `breaking_${it.time}_${shortTitle}`,
        category: "breaking",
        title: shortTitle,
        event_time: `${nowBj.getFullYear()}-${pad2(nowBj.getMonth() + 1)}-${pad2(nowBj.getDate())} ${it.time || ""}`,
        date_md: `${pad2(nowBj.getMonth() + 1)}-${pad2(nowBj.getDate())}`,
        weekday: "今日",
        time_hm: it.time || "",
        countdown: "实时突发",
        is_urgent: false,
        diff_sec: 999999,
        short_display: `突发 · ${shortTitle}`,
        impact: `${it.tag || "重大快讯"}（${it.source || "新浪财经"}）：${cleanTitle}`,
        source: "breaking",
        url: newsUrl,
      });
    }
  } catch (_) {}

  return {
    now: fmtBjDateTime(nowBj).slice(0, 16),
    week_events: upcoming,
    upcoming_events: upcoming,
    next_event: upcoming[0] || null,
    feed_active: feed.length > 0,
  };
}

// ========== GitHub 版本检测 ==========
function parseVer(v) {
  return String(v || "")
    .replace(/^v/i, "")
    .split(".")
    .map((x) => parseInt(x, 10) || 0);
}

function isNewerVer(latest, current) {
  const a = parseVer(latest);
  const b = parseVer(current);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

async function checkGitHubUpdate() {
  const current = getAppVersion();
  const resp = await fetchWithTimeout(
    GITHUB_LATEST_API,
    { headers: { Accept: "application/vnd.github+json" } },
    8000
  );
  if (!resp.ok) throw new Error(`GitHub HTTP ${resp.status}`);
  const data = await resp.json();
  const latest = data.tag_name || current;
  const asset = (data.assets || []).find((a) => /\.zip$/i.test(a.name || ""));
  return {
    current_version: current,
    latest_version: latest,
    has_update: isNewerVer(latest, current),
    release_url: data.html_url || "https://github.com/zwubaili/AurumPulse/releases/latest",
    download_url: asset?.browser_download_url || data.html_url || "https://github.com/zwubaili/AurumPulse/releases/latest",
  };
}

// ========== 数据备份导出 / 导入 ==========
async function exportAllData() {
  const data = await storageGet([
    "aurum_transactions",
    "aurum_alerts",
    "aurum_settings",
    "aurum_macro_custom",
  ]);
  return {
    app: "AurumPulse",
    version: getAppVersion(),
    exported_at: fmtBjDateTime(getBjNow()),
    transactions: data.aurum_transactions || [],
    alerts: data.aurum_alerts || [],
    settings: data.aurum_settings || {},
    macro_custom: data.aurum_macro_custom || [],
  };
}

async function importAllData(payload) {
  if (!payload || typeof payload !== "object") throw new Error("无效的备份文件格式");
  const update = {};
  if (Array.isArray(payload.transactions)) update.aurum_transactions = payload.transactions;
  if (Array.isArray(payload.alerts)) update.aurum_alerts = payload.alerts;
  if (payload.settings && typeof payload.settings === "object") update.aurum_settings = payload.settings;
  if (Array.isArray(payload.macro_custom)) update.aurum_macro_custom = payload.macro_custom;
  await storageSet(update);
  return {
    ok: true,
    counts: {
      transactions: (update.aurum_transactions || []).length,
      alerts: (update.aurum_alerts || []).length,
      macro_custom: (update.aurum_macro_custom || []).length,
    },
  };
}

// ========== 统一路由分发（替代原 /api/* HTTP 路由） ==========
async function handleApiRequest(path, method = "GET", body = {}) {
  const [cleanPath, queryStr] = String(path || "").split("?");
  const params = new URLSearchParams(queryStr || "");

  if (cleanPath === "/api/market" && method === "GET") {
    return getMarketData(params.get("force") === "1");
  }
  if (cleanPath === "/api/portfolio" && method === "GET") {
    const m = await getMarketData(false);
    const activePrice = m.platform?.active_quote?.price || m.au9999.price;
    return computePortfolio(activePrice);
  }
  if (cleanPath === "/api/platform" && method === "POST") {
    const pref = String(body.preferred_source || "auto").trim();
    const { aurum_settings = {} } = await storageGet(["aurum_settings"]);
    aurum_settings.preferred_source = pref;
    await storageSet({ aurum_settings });
    _mem.marketTs = 0;
    const market = await getMarketData(true);
    return { ok: true, platform: market.platform, market };
  }
  if (cleanPath === "/api/kline" && method === "GET") {
    return fetchKlineData(params.get("symbol") || "AU9999", params.get("range") || "30d");
  }
  if (cleanPath === "/api/news" && method === "GET") {
    return fetchNews(params.get("force") === "1");
  }
  if (cleanPath === "/api/transactions" && method === "POST") {
    const { aurum_transactions = [] } = await storageGet(["aurum_transactions"]);
    const txType = body.type === "sell" || body.action === "sell" ? "sell" : "buy";
    const priceCny = Number(body.price_cny ?? body.price_per_gram) || 0;
    const feeCny = Number(body.fee_cny ?? body.fee) || 0;
    const item = {
      id: Date.now(),
      trade_date: body.trade_date || fmtBjDateTime(getBjNow()).slice(0, 10),
      type: txType,
      asset: body.asset || "AU9999",
      grams: Number(body.grams) || 0,
      price_cny: priceCny,
      fee_cny: feeCny,
      note: String(body.note || "").slice(0, 80),
    };
    if (item.grams <= 0 || item.price_cny <= 0) throw new Error("克重和单价必须大于 0");
    aurum_transactions.push(item);
    await storageSet({ aurum_transactions });
    return { ok: true, id: item.id };
  }
  const mTxDel = cleanPath.match(/^\/api\/transactions\/(\d+)$/);
  if (mTxDel && method === "DELETE") {
    const id = Number(mTxDel[1]);
    const { aurum_transactions = [] } = await storageGet(["aurum_transactions"]);
    await storageSet({ aurum_transactions: aurum_transactions.filter((t) => Number(t.id) !== id) });
    return { ok: true };
  }
  if (cleanPath === "/api/alerts" && method === "GET") {
    const { aurum_alerts = [] } = await storageGet(["aurum_alerts"]);
    return { alerts: aurum_alerts };
  }
  if (cleanPath === "/api/alerts" && method === "POST") {
    const { aurum_alerts = [] } = await storageGet(["aurum_alerts"]);
    const item = {
      id: Date.now(),
      symbol: body.symbol === "XAUUSD" ? "XAUUSD" : "AU9999",
      condition: body.condition === "below" ? "below" : "above",
      target_price: Number(body.target_price) || 0,
      note: String(body.note || "").slice(0, 60),
      enabled: true,
      triggered_at: null,
    };
    if (item.target_price <= 0) throw new Error("目标价格必须大于 0");
    aurum_alerts.unshift(item);
    await storageSet({ aurum_alerts });
    return { ok: true, id: item.id };
  }
  const mAlertToggle = cleanPath.match(/^\/api\/alerts\/(\d+)\/toggle$/);
  if (mAlertToggle && method === "POST") {
    const id = Number(mAlertToggle[1]);
    const { aurum_alerts = [] } = await storageGet(["aurum_alerts"]);
    for (const a of aurum_alerts) {
      if (Number(a.id) === id) {
        a.enabled = !a.enabled;
        if (a.enabled) a.triggered_at = null;
      }
    }
    await storageSet({ aurum_alerts });
    return { ok: true };
  }
  const mAlertDel = cleanPath.match(/^\/api\/alerts\/(\d+)$/);
  if (mAlertDel && method === "DELETE") {
    const id = Number(mAlertDel[1]);
    const { aurum_alerts = [] } = await storageGet(["aurum_alerts"]);
    await storageSet({ aurum_alerts: aurum_alerts.filter((a) => Number(a.id) !== id) });
    return { ok: true };
  }
  if (cleanPath === "/api/macro-events" && method === "GET") {
    return getMacroEventsPayload();
  }
  if (cleanPath === "/api/macro-events" && method === "POST") {
    const { aurum_macro_custom = [] } = await storageGet(["aurum_macro_custom"]);
    const title = String(body.title || "").trim().slice(0, 12);
    const event_time = String(body.event_time || "").trim().replace("T", " ").slice(0, 16);
    if (!title || !event_time) throw new Error("请填写事件标题和时间");
    const item = { id: Date.now(), title, event_time, impact: String(body.impact || "").trim().slice(0, 80) };
    aurum_macro_custom.push(item);
    await storageSet({ aurum_macro_custom });
    return { ok: true, id: item.id };
  }
  const mMacroDel = cleanPath.match(/^\/api\/macro-events\/(\d+)$/);
  if (mMacroDel && method === "DELETE") {
    const id = Number(mMacroDel[1]);
    const { aurum_macro_custom = [] } = await storageGet(["aurum_macro_custom"]);
    await storageSet({ aurum_macro_custom: aurum_macro_custom.filter((x) => Number(x.id) !== id) });
    return { ok: true };
  }
  if (cleanPath === "/api/update/check" && method === "GET") {
    return checkGitHubUpdate();
  }
  if (cleanPath === "/api/backup/export" && method === "GET") {
    return exportAllData();
  }
  if (cleanPath === "/api/backup/import" && method === "POST") {
    return importAllData(body);
  }
  if (cleanPath === "/api/ui-state") {
    const { aurum_ui_state = { float_enabled: false, compact: false, pos: null } } = await storageGet(["aurum_ui_state"]);
    if (method === "POST") {
      const next = { ...aurum_ui_state, ...body };
      await storageSet({ aurum_ui_state: next });
      return { ok: true, state: next };
    }
    return aurum_ui_state;
  }

  throw new Error(`Unknown API: ${method} ${cleanPath}`);
}
