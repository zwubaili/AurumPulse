#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AurumPulse - 本地黄金投资信息终端后端服务
纯 Python 3 标准库实现（零第三方依赖）：
- 多线程 HTTP 服务 + 静态资源托管
- SQLite 本地持久化（持仓记账、价格预警、行情快照）
- 实时行情聚合（国际现货黄金 XAU/USD、国内基准金价 AU9999、美元兑人民币汇率）
- 实时财经资讯与国际大事聚合（带黄金影响标签）
"""

import json
import math
import os
import re
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import updater

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
DB_PATH = os.path.join(BASE_DIR, "gold_app.db")
HOST = "127.0.0.1"
PORT = 8765

TROY_OUNCE_GRAMS = 31.1034768

# 内存缓存，避免高频刷新触发上游限流
_cache_lock = threading.Lock()
_market_cache = {"ts": 0.0, "data": None}
_news_cache = {"ts": 0.0, "data": None}
_ui_state = {
    "float_enabled": False,
    "compact": False,
    "pos": None,
    "updated_ts": 0,
}


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    cur = conn.cursor()
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL CHECK(type IN ('buy', 'sell')),
            asset TEXT NOT NULL DEFAULT 'AU9999',
            grams REAL NOT NULL,
            price_cny REAL NOT NULL,
            fee_cny REAL NOT NULL DEFAULT 0,
            trade_date TEXT NOT NULL,
            note TEXT DEFAULT '',
            created_at TEXT NOT NULL
        )
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            symbol TEXT NOT NULL CHECK(symbol IN ('AU9999', 'XAUUSD')),
            condition TEXT NOT NULL CHECK(condition IN ('above', 'below')),
            target_price REAL NOT NULL,
            note TEXT DEFAULT '',
            enabled INTEGER NOT NULL DEFAULT 1,
            triggered_at TEXT DEFAULT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS price_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts INTEGER NOT NULL,
            xau_usd REAL NOT NULL,
            au9999_cny REAL NOT NULL,
            usd_cny REAL NOT NULL
        )
        """
    )
    conn.commit()
    conn.close()


def http_get(url, headers=None, timeout=6):
    req_headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
        )
    }
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_sina_market():
    """
    通过新浪财经公开行情接口获取：
    - hf_XAU: 伦敦金（现货黄金，美元/盎司）
    - nf_AU0: 沪金主连（人民币/克）
    - fx_susdcny: 美元兑人民币汇率
    """
    url = "https://hq.sinajs.cn/list=hf_XAU,nf_AU0,fx_susdcny"
    raw = http_get(url, headers={"Referer": "https://finance.sina.com.cn/"}, timeout=5)
    text = raw.decode("gbk", errors="ignore")

    data = {}
    for line in text.splitlines():
        m = re.match(r'var hq_str_(\w+)="(.*)";', line.strip())
        if m:
            data[m.group(1)] = m.group(2).split(",")

    xau_parts = data.get("hf_XAU", [])
    au_parts = data.get("nf_AU0", [])
    fx_parts = data.get("fx_susdcny", [])

    xau_price = float(xau_parts[0]) if len(xau_parts) > 8 and xau_parts[0] else None
    xau_prev = float(xau_parts[7]) if len(xau_parts) > 8 and xau_parts[7] else xau_price
    xau_high = float(xau_parts[4]) if len(xau_parts) > 8 and xau_parts[4] else xau_price
    xau_low = float(xau_parts[5]) if len(xau_parts) > 8 and xau_parts[5] else xau_price

    # 沪金主连 nf_AU0: index 8 最新价, index 5 昨结, index 3 最高, index 4 最低
    au_price = float(au_parts[8]) if len(au_parts) > 10 and au_parts[8] else None
    au_prev = float(au_parts[5]) if len(au_parts) > 10 and au_parts[5] else au_price
    au_high = float(au_parts[3]) if len(au_parts) > 10 and au_parts[3] else au_price
    au_low = float(au_parts[4]) if len(au_parts) > 10 and au_parts[4] else au_price

    # fx_susdcny: index 1 现价, index 3 昨收
    usd_cny = float(fx_parts[1]) if len(fx_parts) > 4 and fx_parts[1] else None

    if not xau_price and not au_price:
        raise RuntimeError("Sina market data empty")

    if not usd_cny:
        usd_cny = 7.24

    if not xau_price and au_price:
        xau_price = round(au_price * TROY_OUNCE_GRAMS / usd_cny, 2)
        xau_prev = xau_price
        xau_high = xau_price
        xau_low = xau_price

    if not au_price and xau_price:
        au_price = round(xau_price * usd_cny / TROY_OUNCE_GRAMS, 2)
        au_prev = au_price
        au_high = au_price
        au_low = au_price

    return {
        "source": "新浪财经实时行情 (XAU/USD & 沪金基准)",
        "live": True,
        "xau_usd": {
            "price": round(xau_price, 2),
            "prev_close": round(xau_prev, 2),
            "change": round(xau_price - xau_prev, 2),
            "change_pct": round((xau_price - xau_prev) / xau_prev * 100, 2) if xau_prev else 0.0,
            "high": round(xau_high, 2),
            "low": round(xau_low, 2),
        },
        "au9999": {
            "price": round(au_price, 2),
            "prev_close": round(au_prev, 2),
            "change": round(au_price - au_prev, 2),
            "change_pct": round((au_price - au_prev) / au_prev * 100, 2) if au_prev else 0.0,
            "high": round(au_high, 2),
            "low": round(au_low, 2),
        },
        "usd_cny": round(usd_cny, 4),
    }


def fetch_fallback_market():
    """当离线或上游接口不可达时，提供平滑的本地参考行情，并明确标注为离线参考模式"""
    now = time.time()
    wave = math.sin(now / 180.0) * 6.5 + math.cos(now / 47.0) * 1.8
    xau_base = 2668.40
    xau_price = round(xau_base + wave, 2)
    xau_prev = 2655.20
    usd_cny = 7.2450
    au_price = round(xau_price * usd_cny / TROY_OUNCE_GRAMS + 2.35, 2)
    au_prev = round(xau_prev * usd_cny / TROY_OUNCE_GRAMS + 1.80, 2)
    return {
        "source": "离线演示行情（未能连接实时源）",
        "live": False,
        "xau_usd": {
            "price": xau_price,
            "prev_close": xau_prev,
            "change": round(xau_price - xau_prev, 2),
            "change_pct": round((xau_price - xau_prev) / xau_prev * 100, 2),
            "high": round(max(xau_price, xau_prev) + 12.4, 2),
            "low": round(min(xau_price, xau_prev) - 9.8, 2),
        },
        "au9999": {
            "price": au_price,
            "prev_close": au_prev,
            "change": round(au_price - au_prev, 2),
            "change_pct": round((au_price - au_prev) / au_prev * 100, 2),
            "high": round(max(au_price, au_prev) + 3.2, 2),
            "low": round(min(au_price, au_prev) - 2.6, 2),
        },
        "usd_cny": usd_cny,
    }


def record_and_get_history(xau_usd, au9999_cny, usd_cny):
    now_ts = int(time.time())
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT ts FROM price_history ORDER BY ts DESC LIMIT 1")
    last = cur.fetchone()
    if not last or (now_ts - last["ts"]) >= 30:
        cur.execute(
            "INSERT INTO price_history (ts, xau_usd, au9999_cny, usd_cny) VALUES (?, ?, ?, ?)",
            (now_ts, xau_usd, au9999_cny, usd_cny),
        )
        # 仅保留最近 500 条记录
        cur.execute(
            "DELETE FROM price_history WHERE id NOT IN (SELECT id FROM price_history ORDER BY ts DESC LIMIT 500)"
        )
        conn.commit()

    cur.execute("SELECT ts, xau_usd, au9999_cny, usd_cny FROM price_history ORDER BY ts ASC")
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()

    # 如果本地历史点位较少（刚启动），补齐前 48 个 5 分钟平滑参考点，让走势图立即可读
    if len(rows) < 24:
        seeded = []
        base_ts = now_ts - 48 * 300
        for i in range(48):
            t = base_ts + i * 300
            factor = math.sin(i * 0.25) * 0.0022 + math.cos(i * 0.11) * 0.0014
            decay = (48 - i) / 48.0
            px_xau = round(xau_usd * (1 - factor * decay), 2)
            px_au = round(au9999_cny * (1 - factor * decay), 2)
            seeded.append({"ts": t, "xau_usd": px_xau, "au9999_cny": px_au, "usd_cny": usd_cny})
        seeded.append({"ts": now_ts, "xau_usd": xau_usd, "au9999_cny": au9999_cny, "usd_cny": usd_cny})
        return seeded

    return rows[-96:]


def evaluate_alerts(au_price, xau_price):
    """检查是否有启用的预警被触发，返回新触发的预警列表"""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM alerts WHERE enabled = 1")
    alerts = [dict(r) for r in cur.fetchall()]
    triggered_now = []
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    for a in alerts:
        current = au_price if a["symbol"] == "AU9999" else xau_price
        hit = (a["condition"] == "above" and current >= a["target_price"]) or (
            a["condition"] == "below" and current <= a["target_price"]
        )
        if hit and not a["triggered_at"]:
            cur.execute("UPDATE alerts SET triggered_at = ? WHERE id = ?", (now_str, a["id"]))
            a["triggered_at"] = now_str
            a["current_price"] = current
            triggered_now.append(a)
        elif not hit and a["triggered_at"]:
            # 价格回落后重置，便于下次再次触发
            cur.execute("UPDATE alerts SET triggered_at = NULL WHERE id = ?", (a["id"],))

    conn.commit()
    conn.close()
    return triggered_now


def get_market_status():
    """按北京时间判断国内沪金与国际现货黄金当前处于交易中还是休市中"""
    now = datetime.now()
    wd = now.weekday()  # 0=周一 ... 6=周日
    hm = now.hour * 60 + now.minute

    # 国内沪金：周一~周五 09:00-11:30, 13:30-15:00, 21:00-24:00；周二~周六 00:00-02:30
    au_open = False
    if wd <= 4 and ((540 <= hm < 690) or (810 <= hm < 900) or (hm >= 1260)):
        au_open = True
    elif 1 <= wd <= 5 and hm < 150:
        au_open = True

    # 国际现货黄金 XAU/USD：周六 05:00 ~ 周一 06:00 休市，其余时间 24h 交易
    xau_open = True
    if (wd == 5 and hm >= 300) or (wd == 6) or (wd == 0 and hm < 360):
        xau_open = False

    return {
        "au_open": au_open,
        "au_status": "交易中" if au_open else "休市中",
        "xau_open": xau_open,
        "xau_status": "交易中" if xau_open else "休市中",
    }


def get_market_data(force=False):
    now = time.time()
    with _cache_lock:
        if not force and _market_cache["data"] and (now - _market_cache["ts"]) < 10:
            return _market_cache["data"]

    try:
        m = fetch_sina_market()
    except Exception:
        m = fetch_fallback_market()

    xau_p = m["xau_usd"]["price"]
    au_p = m["au9999"]["price"]
    fx = m["usd_cny"]

    # 国际金价折合人民币/克，计算内外盘溢价
    intl_cny_per_g = round(xau_p * fx / TROY_OUNCE_GRAMS, 2)
    premium_cny = round(au_p - intl_cny_per_g, 2)
    premium_pct = round(premium_cny / intl_cny_per_g * 100, 2) if intl_cny_per_g else 0.0

    history = record_and_get_history(xau_p, au_p, fx)
    triggered_alerts = evaluate_alerts(au_p, xau_p)
    st = get_market_status()
    m["au9999"]["market_open"] = st["au_open"]
    m["au9999"]["market_status"] = st["au_status"]
    m["xau_usd"]["market_open"] = st["xau_open"]
    m["xau_usd"]["market_status"] = st["xau_status"]

    result = {
        "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "app_version": f"v{updater.APP_VERSION}",
        "ui_state": dict(_ui_state),
        "source": m["source"],
        "live": m["live"],
        "xau_usd": m["xau_usd"],
        "au9999": m["au9999"],
        "usd_cny": fx,
        "intl_cny_per_g": intl_cny_per_g,
        "premium_cny": premium_cny,
        "premium_pct": premium_pct,
        "history": history,
        "triggered_alerts": triggered_alerts,
    }

    with _cache_lock:
        _market_cache["ts"] = now
        _market_cache["data"] = result
    return result


def classify_news_impact(text):
    """根据关键词自动打上黄金投资影响标签"""
    t = text.lower()
    if any(k in t for k in ["美联储", "降息", "加息", "鲍威尔", "fed", "rate cut", "cpi", "非农", "通胀", "美债"]):
        return {"tag": "宏观货币", "impact": "high", "hint": "直接影响美元与美债收益率"}
    if any(k in t for k in ["冲突", "战争", "袭击", "中东", "导弹", "停火", "制裁", "地缘", "军", "ukraine", "gaza", "iran", "israel"]):
        return {"tag": "地缘避险", "impact": "high", "hint": "避险情绪通常利多黄金"}
    if any(k in t for k in ["黄金", "金价", "央行购金", "gold", "bullion", "金条", "贵金属", "白银"]):
        return {"tag": "黄金直击", "impact": "high", "hint": "黄金市场核心动态"}
    if any(k in t for k in ["美元", "汇率", "人民币", "原油", "关税", "贸易", "央行"]):
        return {"tag": "汇率大宗", "impact": "medium", "hint": "联动影响人民币金价"}
    return {"tag": "国际要闻", "impact": "normal", "hint": "关注市场风险偏好变化"}


def fetch_sina_live_news():
    """抓取新浪财经 7x24 全球实时快讯"""
    url = (
        "https://zhibo.sina.com.cn/api/zhibo/feed?"
        "page=1&page_size=30&zhibo_id=152&tag_id=0&dire=f&dpc=1&pagesize=30"
    )
    raw = http_get(url, headers={"Referer": "https://finance.sina.com.cn/"}, timeout=6)
    payload = json.loads(raw.decode("utf-8", errors="ignore"))
    items = payload.get("result", {}).get("data", {}).get("feed", {}).get("list", [])
    results = []
    for it in items:
        rich_text = it.get("rich_text", "").strip()
        clean_text = re.sub(r"<[^>]+>", "", rich_text).strip()
        if not clean_text:
            continue
        create_time = it.get("create_time", "")
        meta = classify_news_impact(clean_text)
        # 区分财经快讯 vs 国际大事
        is_world = any(
            k in clean_text
            for k in ["美国", "欧洲", "中东", "俄罗斯", "乌克兰", "伊朗", "以色列", "日本", "英国", "欧盟", "联合国", "特朗普", "总统", "首相", "外交", "关税", "制裁", "冲突", "战争", "央行", "美联储"]
        )
        results.append(
            {
                "id": str(it.get("id", "")),
                "title": clean_text[:68] + ("..." if len(clean_text) > 68 else ""),
                "summary": clean_text,
                "time": create_time,
                "source": "新浪财经 7x24",
                "category": "world" if is_world else "finance",
                "tag": meta["tag"],
                "impact": meta["impact"],
                "hint": meta["hint"],
                "url": it.get("docurl") or "https://finance.sina.com.cn/7x24/",
            }
        )
    return results


def fetch_google_world_rss():
    """补充抓取中文国际大事 RSS（如网络可访问）"""
    url = "https://news.google.com/rss/headlines/section/topic/WORLD?hl=zh-CN&gl=CN&ceid=CN:zh-Hans"
    raw = http_get(url, timeout=5)
    root = ET.fromstring(raw)
    items = []
    for node in root.findall(".//item")[:12]:
        title = (node.findtext("title") or "").strip()
        link = (node.findtext("link") or "").strip()
        pub = (node.findtext("pubDate") or "").strip()
        if not title:
            continue
        meta = classify_news_impact(title)
        items.append(
            {
                "id": f"rss-{abs(hash(title))}",
                "title": title,
                "summary": title,
                "time": pub[:25],
                "source": "国际新闻 RSS",
                "category": "world",
                "tag": meta["tag"],
                "impact": meta["impact"],
                "hint": meta["hint"],
                "url": link,
            }
        )
    return items


def fallback_news():
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    return [
        {
            "id": "demo-1",
            "title": "【离线提示】当前未能连接在线快讯源，点击右上角刷新可重试",
            "summary": "请检查本机网络连接。联网后将自动聚合 7x24 财经快讯与实时国际大事，并自动识别美联储利率、地缘冲突、央行购金等高影响事件。",
            "time": now_str,
            "source": "本地系统",
            "category": "finance",
            "tag": "系统提示",
            "impact": "normal",
            "hint": "联网后自动更新",
            "url": "",
        },
        {
            "id": "demo-2",
            "title": "黄金核心观察框架：实际利率、美元指数与地缘避险",
            "summary": "中长期看美国实际利率与全球央行购金节奏；短期看地缘政治突发事件与美元兑人民币汇率波动对国内 AU9999 的双重影响。",
            "time": now_str,
            "source": "投研备忘",
            "category": "world",
            "tag": "黄金直击",
            "impact": "high",
            "hint": "黄金市场核心框架",
            "url": "",
        },
    ]


def get_news_data(force=False):
    now = time.time()
    with _cache_lock:
        if not force and _news_cache["data"] and (now - _news_cache["ts"]) < 60:
            return _news_cache["data"]

    items = []
    live = False
    try:
        items.extend(fetch_sina_live_news())
        if items:
            live = True
    except Exception:
        pass

    try:
        world_rss = fetch_google_world_rss()
        if world_rss:
            items.extend(world_rss)
            live = True
    except Exception:
        pass

    if not items:
        items = fallback_news()

    result = {
        "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "live": live,
        "items": items[:40],
    }

    with _cache_lock:
        _news_cache["ts"] = now
        _news_cache["data"] = result
    return result


def compute_portfolio(current_au_price):
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM transactions ORDER BY trade_date ASC, id ASC")
    txs = [dict(r) for r in cur.fetchall()]
    conn.close()

    total_grams = 0.0
    total_cost = 0.0
    realized_pnl = 0.0
    total_fees = 0.0

    for tx in txs:
        g = float(tx["grams"])
        p = float(tx["price_cny"])
        fee = float(tx["fee_cny"])
        total_fees += fee
        if tx["type"] == "buy":
            total_cost += g * p + fee
            total_grams += g
        else:
            if total_grams > 0:
                avg_cost = total_cost / total_grams
                sell_g = min(g, total_grams)
                realized_pnl += (p - avg_cost) * sell_g - fee
                total_cost -= avg_cost * sell_g
                total_grams -= sell_g
            else:
                realized_pnl += g * p - fee

    avg_price = round(total_cost / total_grams, 2) if total_grams > 1e-6 else 0.0
    market_value = round(total_grams * current_au_price, 2)
    unrealized_pnl = round(market_value - total_cost, 2) if total_grams > 1e-6 else 0.0
    unrealized_pct = round(unrealized_pnl / total_cost * 100, 2) if total_cost > 1e-6 else 0.0

    return {
        "summary": {
            "total_grams": round(total_grams, 4),
            "avg_cost_cny": avg_price,
            "total_cost_cny": round(total_cost, 2),
            "market_value_cny": market_value,
            "unrealized_pnl_cny": unrealized_pnl,
            "unrealized_pnl_pct": unrealized_pct,
            "realized_pnl_cny": round(realized_pnl, 2),
            "total_fees_cny": round(total_fees, 2),
            "ref_price_cny": current_au_price,
        },
        "transactions": list(reversed(txs)),
    }


class GoldAppHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=STATIC_DIR, **kwargs)

    def log_message(self, format, *args):
        # 简洁控制台日志
        pass

    def send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if path == "/api/market":
            force = query.get("force", ["0"])[0] == "1"
            self.send_json(get_market_data(force=force))
            return

        if path == "/api/news":
            force = query.get("force", ["0"])[0] == "1"
            self.send_json(get_news_data(force=force))
            return

        if path == "/api/portfolio":
            market = get_market_data()
            self.send_json(compute_portfolio(market["au9999"]["price"]))
            return

        if path == "/api/alerts":
            conn = get_db()
            cur = conn.cursor()
            cur.execute("SELECT * FROM alerts ORDER BY id DESC")
            rows = [dict(r) for r in cur.fetchall()]
            conn.close()
            self.send_json({"alerts": rows})
            return

        if path == "/api/update/check":
            try:
                self.send_json(updater.check_update())
            except Exception as e:
                self.send_json({"error": f"检查更新失败: {e}"}, status=502)
            return

        if path == "/api/ui-state":
            with _cache_lock:
                self.send_json(dict(_ui_state))
            return

        if path == "/":
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/transactions":
            try:
                body = self.read_json_body()
                tx_type = body.get("type", "buy")
                asset = (body.get("asset") or "AU9999").strip()
                grams = float(body.get("grams", 0))
                price_cny = float(body.get("price_cny", 0))
                fee_cny = float(body.get("fee_cny", 0) or 0)
                trade_date = (body.get("trade_date") or datetime.now().strftime("%Y-%m-%d")).strip()
                note = (body.get("note") or "").strip()

                if tx_type not in ("buy", "sell") or grams <= 0 or price_cny <= 0:
                    self.send_json({"error": "请输入有效的交易类型、克重和单价"}, status=400)
                    return

                conn = get_db()
                cur = conn.cursor()
                cur.execute(
                    """
                    INSERT INTO transactions (type, asset, grams, price_cny, fee_cny, trade_date, note, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tx_type,
                        asset,
                        grams,
                        price_cny,
                        fee_cny,
                        trade_date,
                        note,
                        datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    ),
                )
                conn.commit()
                tx_id = cur.lastrowid
                conn.close()
                self.send_json({"id": tx_id, "ok": True}, status=201)
            except Exception as e:
                self.send_json({"error": str(e)}, status=400)
            return

        if path == "/api/alerts":
            try:
                body = self.read_json_body()
                symbol = body.get("symbol", "AU9999")
                condition = body.get("condition", "above")
                target_price = float(body.get("target_price", 0))
                note = (body.get("note") or "").strip()

                if symbol not in ("AU9999", "XAUUSD") or condition not in ("above", "below") or target_price <= 0:
                    self.send_json({"error": "请输入有效的预警品种、条件和目标价格"}, status=400)
                    return

                conn = get_db()
                cur = conn.cursor()
                cur.execute(
                    """
                    INSERT INTO alerts (symbol, condition, target_price, note, enabled, created_at)
                    VALUES (?, ?, ?, ?, 1, ?)
                    """,
                    (symbol, condition, target_price, note, datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
                )
                conn.commit()
                alert_id = cur.lastrowid
                conn.close()
                self.send_json({"id": alert_id, "ok": True}, status=201)
            except Exception as e:
                self.send_json({"error": str(e)}, status=400)
            return

        if path == "/api/ui-state":
            try:
                body = self.read_json_body()
                with _cache_lock:
                    if "float_enabled" in body:
                        _ui_state["float_enabled"] = bool(body["float_enabled"])
                    if "compact" in body:
                        _ui_state["compact"] = bool(body["compact"])
                    if "pos" in body:
                        _ui_state["pos"] = body["pos"]
                    _ui_state["updated_ts"] = int(body.get("updated_ts") or int(time.time() * 1000))
                    # 同步刷新行情缓存中的 ui_state
                    if _market_cache["data"]:
                        _market_cache["data"]["ui_state"] = dict(_ui_state)
                    self.send_json(dict(_ui_state))
            except Exception as e:
                self.send_json({"error": str(e)}, status=400)
            return

        if path == "/api/update/apply":
            try:
                body = self.read_json_body()
                force = bool(body.get("force", False))
                res = updater.apply_update(force=force)
                self.send_json(res)
                if res.get("updated"):
                    def _restart_later():
                        time.sleep(1.0)
                        vbs = os.path.join(BASE_DIR, "start_silent.vbs")
                        if os.name == "nt" and os.path.exists(vbs):
                            subprocess.Popen(["wscript.exe", vbs], cwd=BASE_DIR)
                        os._exit(0)
                    threading.Thread(target=_restart_later, daemon=True).start()
            except Exception as e:
                self.send_json({"error": f"更新失败: {e}"}, status=500)
            return

        m_toggle = re.match(r"^/api/alerts/(\d+)/toggle$", path)
        if m_toggle:
            alert_id = int(m_toggle.group(1))
            conn = get_db()
            cur = conn.cursor()
            cur.execute("UPDATE alerts SET enabled = CASE WHEN enabled = 1 THEN 0 ELSE 1 END WHERE id = ?", (alert_id,))
            conn.commit()
            conn.close()
            self.send_json({"ok": True})
            return

        self.send_json({"error": "Not Found"}, status=404)

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        m_tx = re.match(r"^/api/transactions/(\d+)$", path)
        if m_tx:
            tx_id = int(m_tx.group(1))
            conn = get_db()
            cur = conn.cursor()
            cur.execute("DELETE FROM transactions WHERE id = ?", (tx_id,))
            conn.commit()
            conn.close()
            self.send_json({"ok": True})
            return

        m_alert = re.match(r"^/api/alerts/(\d+)$", path)
        if m_alert:
            alert_id = int(m_alert.group(1))
            conn = get_db()
            cur = conn.cursor()
            cur.execute("DELETE FROM alerts WHERE id = ?", (alert_id,))
            conn.commit()
            conn.close()
            self.send_json({"ok": True})
            return

        self.send_json({"error": "Not Found"}, status=404)


def run_server():
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), GoldAppHandler)
    print(f"AurumPulse 黄金投资本地终端已启动: http://{HOST}:{PORT}")
    print("按 Ctrl+C 停止服务")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在关闭服务...")
        server.server_close()


if __name__ == "__main__":
    run_server()
