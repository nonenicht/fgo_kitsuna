# Kitsuna 账号抓取：mitmproxy 插件。
# 游戏登录时，服务器会把整个账号的数据（从者、礼装、魔术礼装、技能盘、冠位等）一次发回来（日服的“login/top”响应）。
# 这个插件只做一件事：认出这条响应，把配队要用的那几张表另存成一个小文件，其余内容（含登录凭据）一律不保存。
#
# 用法（capture.ps1 会自动这样启动）：
#   mitmdump -s kitsuna_capture.py --set kitsuna_out=保存目录 --listen-port 8080
# 抓到后在保存目录写：
#   kitsuna-account-YYYYMMDD-HHMMSS.json   精简后的账号数据（给 Kitsuna 导入）
#   kitsuna-capture-done.txt               写好的文件名（capture.ps1 用它判断抓到了）
# 表的取舍和 src/account/toplogin.js 的 KEEP_TABLES 一致。
# 注意：日志只能写英文（ASCII）。在 Windows 上，插件往 mitmproxy 日志里写中文会让 mitmproxy 卡住、请求一直没有响应
# （2026-12-06 实测，设 PYTHONIOENCODING=utf-8 也一样）。
import json
import logging
import os
import time

from mitmproxy import ctx, http

KEEP_TABLES = [
    "userSvt", "userSvtStorage", "userSvtCollection", "userSvtAppendPassiveSkill", "userSvtAppendPassiveSkillLv",
    "userSvtCommandCard", "userSvtCommandCode", "userCommandCode", "userEquip", "userClassBoardSquare",
    "userSvtGrand", "userGame", "userClassStatistics",
]
# 只看游戏的服务器
GAME_HOSTS = ("fate-go.jp", "fate-go.us", "sdo.com", "bilibiligame.net", "komoejoy.com", "netmarble.net")


def _is_login(flow: http.HTTPFlow) -> bool:
    url = flow.request.pretty_url
    if not any(h in flow.request.pretty_host for h in GAME_HOSTS):
        return False
    return "/login/top" in url or "_key=toplogin" in url


def _merge(cache: dict) -> dict:
    """把 replaced / updated 里要保留的表合在一起（toplogin 里整张表都在 replaced 里）。"""
    tables = {}
    for act in ("replaced", "updated"):
        for name, rows in (cache.get(act) or {}).items():
            if name in KEEP_TABLES and isinstance(rows, list):
                tables.setdefault(name, []).extend(rows)
    if "userGame" in tables:
        tables["userGame"] = [
            {"userId": g.get("userId"), "name": g.get("name"), "friendCode": g.get("friendCode")} for g in tables["userGame"]
        ]
    return tables


class KitsunaCapture:
    def load(self, loader):
        loader.add_option("kitsuna_out", str, ".", "folder to save captured account data")

    def response(self, flow: http.HTTPFlow):
        if not _is_login(flow) or flow.response is None:
            return
        try:
            body = json.loads(flow.response.get_text())
        except Exception as e:  # 不是 JSON（国服是 base64 等），交给用户手动处理
            logging.warning(f"[kitsuna] login response is not JSON, not saved: {e}")
            return
        responses = body.get("response") or []
        if not any(r.get("nid") == "login" and str(r.get("resCode")) in ("00", "0") for r in responses):
            logging.info("[kitsuna] login request seen but not a successful login response, waiting")
            return
        cache = body.get("cache") or {}
        names = sorted(set((cache.get("replaced") or {}).keys()) | set((cache.get("updated") or {}).keys()))
        tables = _merge(cache)
        out = {
            "kitsunaCapture": 1,
            "capturedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "region": "JP" if "fate-go.jp" in flow.request.pretty_host else None,
            "serverTime": cache.get("serverTime"),
            "tableNames": names,
            "tables": tables,
        }
        folder = ctx.options.kitsuna_out
        os.makedirs(folder, exist_ok=True)
        name = time.strftime("kitsuna-account-%Y%m%d-%H%M%S.json")
        path = os.path.join(folder, name)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False)
        with open(os.path.join(folder, "kitsuna-capture-done.txt"), "w", encoding="utf-8") as f:
            f.write(path)
        n_svt = len(tables.get("userSvt", [])) + len(tables.get("userSvtStorage", []))
        logging.warning(f"[kitsuna] saved account data: {os.path.basename(path)} ({n_svt} servant/CE rows)")


addons = [KitsunaCapture()]
