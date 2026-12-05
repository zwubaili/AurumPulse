#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AurumPulse v1.x -> v2.0.0 纯插件版 数据无损迁移脚本
将本地 gold_app.db 中的持仓交易、价格预警、平台偏好与自定义宏观节点导出为 JSON，
在 v2.0.0 插件大屏点击「导入备份」即可一键还原。
"""

import json
import os
import sqlite3
import datetime

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "gold_app.db")
OUT_PATH = os.path.join(BASE_DIR, "aurumpulse_backup.json")


def export_db():
    if not os.path.exists(DB_PATH):
        print(f"未找到数据库文件: {DB_PATH}")
        return
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    def safe_rows(sql):
        try:
            cur.execute(sql)
            return [dict(r) for r in cur.fetchall()]
        except Exception:
            return []

    txs = safe_rows("SELECT id, trade_date, action, asset, grams, price_per_gram, fee, note FROM transactions ORDER BY id ASC")
    alerts = safe_rows("SELECT id, symbol, condition, target_price, note, enabled, triggered_at FROM alerts ORDER BY id DESC")
    for a in alerts:
        a["enabled"] = bool(a.get("enabled"))
    settings_rows = safe_rows("SELECT key, value FROM settings")
    settings = {r["key"]: r["value"] for r in settings_rows}
    macro_custom = safe_rows("SELECT id, title, event_time, impact FROM macro_custom_events ORDER BY id ASC")
    conn.close()

    payload = {
        "app": "AurumPulse",
        "version": "v2.0.0",
        "exported_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "transactions": txs,
        "alerts": alerts,
        "settings": settings,
        "macro_custom": macro_custom,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    print(f"导出成功: {OUT_PATH}")
    print(f"  - 交易记录: {len(txs)} 条")
    print(f"  - 价格预警: {len(alerts)} 条")
    print(f"  - 自定义宏观节点: {len(macro_custom)} 条")


if __name__ == "__main__":
    export_db()
