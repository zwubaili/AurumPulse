#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AurumPulse 黄金核心宏观波动节点引擎（A+B 双源聚合）
- A 底座：官方 Tier-1 固定日程（美联储议息 FOMC、美国非农 NFP、美国 CPI、美国核心 PCE），
  自动按美东夏令时/冬令时换算为北京时间（UTC+8）。
- B 增量：公开财经日历严格白名单抓取（仅收直接冲击金价的一级事件，失败静默回退到底座）。
- 自定义：支持用户通过 SQLite 手动补充/删除自定义节点。
"""

import calendar
import datetime
import json
import re
import time
import urllib.request

TZ_BJ = datetime.timezone(datetime.timedelta(hours=8))

# 精简标题（4~6字）与利多/利空速查口诀
EVENT_META = {
    "fomc": {
        "short_title": "美联储议息",
        "impact": "降息/鸽派 → 利多黄金；加息/鹰派 → 利空黄金",
        "level": "high",
    },
    "nfp": {
        "short_title": "美国非农",
        "impact": "就业低于预期 → 利多黄金；就业强劲 → 利空黄金",
        "level": "high",
    },
    "cpi": {
        "short_title": "美国CPI",
        "impact": "通胀回落 → 利多黄金；通胀反弹 → 短期压制黄金",
        "level": "high",
    },
    "pce": {
        "short_title": "美国核心PCE",
        "impact": "低于预期 → 强化降息利多；高于预期 → 利空黄金",
        "level": "high",
    },
    "powell": {
        "short_title": "鲍威尔讲话",
        "impact": "表态偏鸽 → 利多黄金；强调维持高利率 → 利空黄金",
        "level": "high",
    },
    "custom": {
        "short_title": "自定义节点",
        "impact": "用户自定义关注的黄金波动节点",
        "level": "high",
    },
}

# 美联储 FOMC 官方利率决议公布日（美东时间 14:00，对应北京时间次日 02:00/03:00）
OFFICIAL_FOMC_ET_DATES = [
    # 2025
    (2025, 1, 29), (2025, 3, 19), (2025, 5, 7), (2025, 6, 18),
    (2025, 7, 30), (2025, 9, 17), (2025, 10, 29), (2025, 12, 10),
    # 2026
    (2026, 1, 28), (2026, 3, 18), (2026, 4, 29), (2026, 6, 17),
    (2026, 7, 29), (2026, 9, 16), (2026, 10, 28), (2026, 12, 9),
    # 2027
    (2027, 1, 27), (2027, 3, 17), (2027, 4, 28), (2027, 6, 16),
    (2027, 7, 28), (2027, 9, 15), (2027, 10, 27), (2027, 12, 15),
]

WEEKDAY_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

# B 源缓存（6 小时）
_FEED_CACHE = {"ts": 0.0, "events": []}
_FEED_TTL = 6 * 3600


def _nth_weekday(year, month, weekday, n):
    """返回指定年月的第 n 个某星期几（weekday: 0=周一 .. 6=周日，n>=1 或 n=-1 表示最后一个）"""
    cal = calendar.monthcalendar(year, month)
    days = [week[weekday] for week in cal if week[weekday] != 0]
    return days[n - 1] if n > 0 else days[n]


def is_us_dst(year, month, day):
    """判断美东日期是否处于夏令时（3月第二个周日 ~ 11月第一个周日）"""
    dst_start = datetime.date(year, 3, _nth_weekday(year, 3, 6, 2))
    dst_end = datetime.date(year, 11, _nth_weekday(year, 11, 6, 1))
    d = datetime.date(year, month, day)
    return dst_start <= d < dst_end


def et_to_bj(year, month, day, hour, minute=0):
    """将美东时间精确换算为北京时间（UTC+8），自动处理夏/冬令时"""
    offset_hours = 12 if is_us_dst(year, month, day) else 13
    dt_et = datetime.datetime(year, month, day, hour, minute, tzinfo=TZ_BJ)
    return dt_et + datetime.timedelta(hours=offset_hours)


def generate_official_events(now_bj=None):
    """生成 A 底座：官方 Tier-1 黄金宏观节点（覆盖当前月及未来 2 个月）"""
    now_bj = now_bj or datetime.datetime.now(TZ_BJ)
    events = []

    # 1. FOMC 利率决议（美东 14:00 -> 北京次日 02:00/03:00）
    for y, m, d in OFFICIAL_FOMC_ET_DATES:
        dt_bj = et_to_bj(y, m, d, 14, 0)
        if abs((dt_bj - now_bj).days) <= 65:
            events.append({
                "category": "fomc",
                "title": EVENT_META["fomc"]["short_title"],
                "dt": dt_bj,
                "impact": EVENT_META["fomc"]["impact"],
                "source": "official",
            })

    # 2. 月度固定规律事件：非农 NFP、CPI、核心 PCE（覆盖上月、本月、下两月）
    for delta_m in (-1, 0, 1, 2):
        total_m = now_bj.year * 12 + (now_bj.month - 1) + delta_m
        y, m = divmod(total_m, 12)
        m += 1

        # 非农：每月首个周五 08:30 ET
        nfp_day = _nth_weekday(y, m, 4, 1)
        events.append({
            "category": "nfp",
            "title": EVENT_META["nfp"]["short_title"],
            "dt": et_to_bj(y, m, nfp_day, 8, 30),
            "impact": EVENT_META["nfp"]["impact"],
            "source": "official",
        })

        # CPI：通常为每月第二个周三 08:30 ET
        cpi_day = _nth_weekday(y, m, 2, 2)
        if cpi_day < 10:
            cpi_day = _nth_weekday(y, m, 2, 3)
        events.append({
            "category": "cpi",
            "title": EVENT_META["cpi"]["short_title"],
            "dt": et_to_bj(y, m, cpi_day, 8, 30),
            "impact": EVENT_META["cpi"]["impact"],
            "source": "official",
        })

        # 核心 PCE：通常为每月最后一个周五 08:30 ET
        pce_day = _nth_weekday(y, m, 4, -1)
        events.append({
            "category": "pce",
            "title": EVENT_META["pce"]["short_title"],
            "dt": et_to_bj(y, m, pce_day, 8, 30),
            "impact": EVENT_META["pce"]["impact"],
            "source": "official",
        })

    return events


def _classify_feed_title(raw_title):
    """严格白名单过滤：只接收直接冲击黄金的 Tier-1 事件"""
    t = (raw_title or "").strip()
    if not t:
        return None
    if re.search(r"美联储.*(利率|议息|FOMC)|FOMC.*利率", t, re.I):
        return "fomc"
    if re.search(r"美国.*非农就业", t):
        return "nfp"
    if re.search(r"美国.*(未季调|季调后)?CPI(年率|月率)", t, re.I):
        return "cpi"
    if re.search(r"美国.*核心PCE物价指数", t, re.I):
        return "pce"
    if re.search(r"鲍威尔.*(讲话|发表|出席|听证)", t):
        return "powell"
    return None


def fetch_public_feed_events(now_bj=None):
    """
    B 增量：尝试抓取公开财经日历（仅白名单 Tier-1 事件），
    任何网络/解析异常均静默返回空列表，绝不影响主流程。
    """
    now_ts = time.time()
    if now_ts - _FEED_CACHE["ts"] < _FEED_TTL:
        return _FEED_CACHE["events"]

    now_bj = now_bj or datetime.datetime.now(TZ_BJ)
    results = []
    # 抓取今天起未来 7 天的公开财经日历（金十公开静态 JSON）
    for offset in range(0, 7):
        day = now_bj.date() + datetime.timedelta(days=offset)
        url = f"https://cdn-rili.jin10.com/web_data/{day.year}/daily/{day.month:02d}/{day.day:02d}/economics.json"
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"},
            )
            with urllib.request.urlopen(req, timeout=2.5) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="ignore"))
            if not isinstance(data, list):
                continue
            for item in data:
                if not isinstance(item, dict):
                    continue
                country = str(item.get("country") or "")
                if country and "美国" not in country:
                    continue
                raw_name = f"{country}{item.get('name') or ''}"
                cat = _classify_feed_title(raw_name)
                if not cat:
                    continue
                pub_time = str(item.get("pub_time") or "")
                # 常见格式：YYYY-MM-DDTHH:MM:SS.000Z 或 YYYY-MM-DD HH:MM:SS
                dt_bj = _parse_pub_time(pub_time)
                if not dt_bj:
                    continue
                meta = EVENT_META[cat]
                results.append({
                    "category": cat,
                    "title": meta["short_title"],
                    "dt": dt_bj,
                    "impact": meta["impact"],
                    "source": "feed",
                })
        except Exception:
            continue

    _FEED_CACHE["ts"] = now_ts
    _FEED_CACHE["events"] = results
    return results


def _parse_pub_time(s):
    if not s:
        return None
    try:
        if s.endswith("Z"):
            dt_utc = datetime.datetime.strptime(s[:19], "%Y-%m-%dT%H:%M:%S").replace(
                tzinfo=datetime.timezone.utc
            )
            return dt_utc.astimezone(TZ_BJ)
        if "T" in s:
            return datetime.datetime.strptime(s[:16], "%Y-%m-%dT%H:%M").replace(tzinfo=TZ_BJ)
        return datetime.datetime.strptime(s[:16], "%Y-%m-%d %H:%M").replace(tzinfo=TZ_BJ)
    except Exception:
        return None


def format_countdown(dt_bj, now_bj):
    """
    分级倒计时（无秒级跳动）：
    - 已过去 1 小时内：刚刚公布
    - <=24 小时：X小时Y分后 / Y分钟后（is_urgent=True）
    - >24 小时：明天 / 后天 / N天后（is_urgent=False）
    """
    diff_sec = int((dt_bj - now_bj).total_seconds())
    if diff_sec <= 0:
        return "刚刚公布", True, diff_sec
    if diff_sec <= 86400:
        total_mins = max(1, (diff_sec + 59) // 60)
        hours, mins = divmod(total_mins, 60)
        if hours > 0 and mins > 0:
            text = f"{hours}小时{mins}分后"
        elif hours > 0:
            text = f"{hours}小时后"
        else:
            text = f"{mins}分钟后"
        return text, True, diff_sec

    day_diff = (dt_bj.date() - now_bj.date()).days
    if day_diff == 1:
        return "明天", False, diff_sec
    if day_diff == 2:
        return "后天", False, diff_sec
    return f"{day_diff}天后", False, diff_sec


def build_macro_payload(custom_rows=None, now_bj=None, enable_feed=True):
    """
    汇总 A（官方底座）+ B（白名单抓取）+ 自定义节点，去重并输出前端所需结构：
    - week_events: 本周内（含 1 小时内刚公布 ~ 本周日 23:59）事件
    - upcoming_events: 未来 30 天内全部事件
    - next_event: 最近 1 条即将到来的事件（用于本周无事件时的低调提示）
    """
    now_bj = now_bj or datetime.datetime.now(TZ_BJ)
    merged = {}

    # 1. 先载入 A 底座
    for ev in generate_official_events(now_bj):
        key = (ev["category"], ev["dt"].strftime("%Y-%m-%d"))
        merged[key] = ev

    # 2. 叠加 B 增量（同类型同日以实抓时间为准，新增如鲍威尔讲话直接并入）
    feed_ok = False
    if enable_feed:
        feed_list = fetch_public_feed_events(now_bj)
        feed_ok = len(feed_list) > 0
        for ev in feed_list:
            key = (ev["category"], ev["dt"].strftime("%Y-%m-%d"))
            merged[key] = ev

    # 3. 合并用户自定义节点
    all_events = list(merged.values())
    for row in (custom_rows or []):
        dt_bj = _parse_pub_time(row.get("event_time", ""))
        if not dt_bj:
            continue
        all_events.append({
            "id": row.get("id"),
            "category": "custom",
            "title": (row.get("title") or "自定义节点")[:12],
            "dt": dt_bj,
            "impact": row.get("impact") or EVENT_META["custom"]["impact"],
            "source": "custom",
        })

    # 过滤掉 1 小时前已结束的事件，按时间升序排列
    cutoff_past = now_bj - datetime.timedelta(hours=1)
    cutoff_30d = now_bj + datetime.timedelta(days=30)
    # 本周日 23:59:59
    days_to_sunday = 6 - now_bj.weekday()
    end_of_week = datetime.datetime(
        now_bj.year, now_bj.month, now_bj.day, 23, 59, 59, tzinfo=TZ_BJ
    ) + datetime.timedelta(days=days_to_sunday)

    upcoming = []
    week_events = []

    for ev in sorted(all_events, key=lambda x: x["dt"]):
        dt = ev["dt"]
        if dt < cutoff_past or dt > cutoff_30d:
            continue
        countdown, is_urgent, diff_sec = format_countdown(dt, now_bj)
        weekday_str = WEEKDAY_CN[dt.weekday()]
        time_hm = dt.strftime("%H:%M")
        date_md = dt.strftime("%m-%d")

        # 紧凑单行展示文案
        if is_urgent:
            short_display = f"{ev['title']} · {countdown}"
        else:
            short_display = f"{ev['title']} · {weekday_str} {time_hm}（{countdown}）"

        item = {
            "id": ev.get("id"),
            "key": f"{ev['category']}_{dt.strftime('%Y%m%d_%H%M')}",
            "category": ev["category"],
            "title": ev["title"],
            "event_time": dt.strftime("%Y-%m-%d %H:%M"),
            "date_md": date_md,
            "weekday": weekday_str,
            "time_hm": time_hm,
            "countdown": countdown,
            "is_urgent": is_urgent,
            "diff_sec": diff_sec,
            "short_display": short_display,
            "impact": ev["impact"],
            "source": ev["source"],
        }
        upcoming.append(item)
        if dt <= end_of_week:
            week_events.append(item)

    return {
        "now": now_bj.strftime("%Y-%m-%d %H:%M"),
        "week_events": week_events,
        "upcoming_events": upcoming,
        "next_event": upcoming[0] if upcoming else None,
        "feed_active": feed_ok,
    }
