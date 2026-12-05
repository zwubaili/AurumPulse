#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AurumPulse 本地一键更新器（纯 Python 标准库）
- 自动检查 GitHub 最新 Release
- 下载并覆盖新版代码，严格保留用户本地 gold_app.db（持仓与预警数据）
"""

import io
import json
import os
import shutil
import sys
import urllib.request
import zipfile

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
APP_VERSION = "1.4.5"
GITHUB_LATEST_API = "https://api.github.com/repos/zwubaili/AurumPulse/releases/latest"

# 绝对不允许被更新覆盖的用户数据文件
PROTECTED_FILES = {"gold_app.db"}


def _parse_ver(v):
    parts = str(v or "").lstrip("vV").split(".")
    nums = []
    for i in range(3):
        try:
            nums.append(int(parts[i]))
        except Exception:
            nums.append(0)
    return tuple(nums)


def _http_get(url, headers=None, timeout=15):
    req_headers = {
        "User-Agent": "AurumPulse-Updater/1.3.0",
        "Accept": "application/vnd.github+json",
    }
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def check_update():
    raw = _http_get(GITHUB_LATEST_API, timeout=8)
    data = json.loads(raw.decode("utf-8", errors="ignore"))
    latest_tag = (data.get("tag_name") or "").strip()
    release_url = data.get("html_url") or "https://github.com/zwubaili/AurumPulse/releases/latest"
    notes = (data.get("body") or "").strip()

    zip_url = None
    for asset in data.get("assets", []):
        name = (asset.get("name") or "").lower()
        if name.endswith(".zip"):
            zip_url = asset.get("browser_download_url")
            break

    has_update = bool(latest_tag and _parse_ver(latest_tag) > _parse_ver(APP_VERSION))
    return {
        "current_version": f"v{APP_VERSION}",
        "latest_version": latest_tag or f"v{APP_VERSION}",
        "has_update": has_update,
        "download_url": zip_url,
        "release_url": release_url,
        "notes": notes,
    }


def apply_update(force=False):
    info = check_update()
    if not info["has_update"] and not force:
        return {
            "ok": True,
            "updated": False,
            "message": f"当前已是最新版本 ({info['current_version']})",
            "info": info,
        }

    zip_url = info.get("download_url")
    if not zip_url:
        raise RuntimeError("最新 Release 中未找到 .zip 更新包")

    zip_bytes = _http_get(zip_url, headers={"Accept": "application/octet-stream"}, timeout=30)
    updated_files = []

    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            rel = member.filename.replace("\\", "/")
            # 去掉顶层 AurumPulse/ 前缀
            if rel.startswith("AurumPulse/"):
                rel = rel[len("AurumPulse/") :]
            if not rel or rel.startswith("/") or ".." in rel.split("/"):
                continue

            base_name = os.path.basename(rel)
            if base_name in PROTECTED_FILES:
                continue

            target_path = os.path.join(BASE_DIR, rel.replace("/", os.sep))
            os.makedirs(os.path.dirname(target_path), exist_ok=True)
            with zf.open(member, "r") as src, open(target_path, "wb") as dst:
                shutil.copyfileobj(src, dst)
            updated_files.append(rel)

    return {
        "ok": True,
        "updated": True,
        "version": info["latest_version"],
        "files_count": len(updated_files),
        "message": f"已更新至 {info['latest_version']}（共更新 {len(updated_files)} 个文件，个人持仓数据已完整保留）",
    }


if __name__ == "__main__":
    force_flag = "--force" in sys.argv
    print(f"AurumPulse Updater (current: v{APP_VERSION})")
    print("Checking GitHub latest release...")
    try:
        res = apply_update(force=force_flag)
        print(res["message"])
    except Exception as e:
        print("Update failed:", e)
        sys.exit(1)
