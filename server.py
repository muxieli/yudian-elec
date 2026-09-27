# -*- coding: utf-8 -*-
"""
电气一二次元件实物图教学系统 —— Python 服务端

技术栈：Flask + 原生 ES module（前端不需要构建步骤）

职责：
    1. 托管前端页面与静态资源（全部本地化，完全离线可用）
    2. 提供元件知识库 REST API（分类 / 列表 / 详情 / 检索）
    3. 元件的增删改查（写回 data/components.json）
    4. 自测题库、倒闸操作实训与选型数据表的 API

两种跑法：
    · 本地版 —— 就是本文件：页面与接口都在这里，元件可以增删改；
    · 静态版 —— python tools/make_static.py 导出一份纯静态站点，可部署到
                Cloudflare Pages / 对象存储。接口由前端就地复刻，只能看。

启动：
    python server.py
    浏览器访问 http://127.0.0.1:5000
"""

from __future__ import annotations

import json
import os
import random
import sqlite3
import threading
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from flask import Flask, jsonify, render_template, request, send_from_directory

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")

app = Flask(
    __name__,
    static_folder=os.path.join(BASE_DIR, "static"),
    template_folder=os.path.join(BASE_DIR, "templates"),
)
app.config["JSON_AS_ASCII"] = False
# 模板跟随文件变化：本地改完 templates/index.html 刷新浏览器就生效，不必重启服务。
# 只影响本地这一份 —— 静态托管那边没有模板引擎。
app.config["TEMPLATES_AUTO_RELOAD"] = True

_lock = threading.Lock()
_cache: Dict[str, Any] = {}
_cache_mtime: Dict[str, float] = {}


# --------------------------------------------------------------------------- #
# 数据加载
# --------------------------------------------------------------------------- #
def load_json(name: str, use_cache: bool = True) -> Any:
    """读取 data/ 目录下的 JSON 数据文件。

    带缓存，但会比对文件修改时间：只要 data/ 下的 JSON 被改动过，
    下一次请求就会自动重新加载，无需重启服务。
    """
    path = os.path.join(DATA_DIR, name)
    if not os.path.exists(path):
        raise FileNotFoundError(f"数据文件不存在: {path}")

    mtime = os.path.getmtime(path)
    with _lock:
        if use_cache and name in _cache and _cache_mtime.get(name) == mtime:
            return _cache[name]

    with open(path, "r", encoding="utf-8") as fp:
        data = json.load(fp)

    with _lock:
        if use_cache:
            _cache[name] = data
            _cache_mtime[name] = mtime
    return data


def get_components() -> List[Dict[str, Any]]:
    return load_json("components.json")["components"]


def find_component(component_id: str) -> Optional[Dict[str, Any]]:
    for item in get_components():
        if item["id"] == component_id:
            return item
    return None


def search_blob(item: Dict[str, Any]) -> str:
    """检索用文本：名称、英文、文字符号、一句话定位、功能定位、工作原理、结构组成名称。

    列表接口（/api/components?q=）、检索接口（/api/search）与前端本地过滤
    必须用同一份文本，否则「服务端能搜到、页面上搜不到」。
    """
    return " ".join(
        [
            item["name"],
            item["en"],
            item["textSymbol"],
            item["tagline"],
            item["summary"],
            item["principle"],
            " ".join(s["name"] for s in item["structure"]),
        ]
    ).lower()


def brief(item: Dict[str, Any]) -> Dict[str, Any]:
    """列表接口用的精简字段。"""
    return {
        "id": item["id"],
        "name": item["name"],
        "en": item["en"],
        "category": item["category"],
        "textSymbol": item["textSymbol"],
        "tagline": item["tagline"],
        "accent": item.get("accent", "#4cc9f0"),
        "symbol": item["symbol"],
        # 真实外形尺寸（宽/高/深 mm）：前端用它把所有元件按同一系数缩放，
        # 元件之间的相对大小才是真的
        "sizeMm": item.get("sizeMm"),
        # 3D 模型模板：新增元件没有专属构建器时，指定复用哪一个现成的
        # （留空则用默认模型），见 static/js/scene.js 的 modelTemplates
        "model": item.get("model"),
        # 前端本地检索用的同一份检索文本，保证与服务端筛选结果一致
        "kw": search_blob(item),
    }


# --------------------------------------------------------------------------- #
# 页面
# --------------------------------------------------------------------------- #
@app.route("/")
def index():
    meta = load_json("components.json")["meta"]
    return render_template("index.html", meta=meta)


@app.route("/favicon.ico")
def favicon():
    return send_from_directory(os.path.join(BASE_DIR, "static"), "favicon.svg", mimetype="image/svg+xml")


@app.route("/sw.js")
def service_worker():
    """Service Worker 必须能从站点根路径取到。

    放在 /static/ 下的话，它的默认作用域就只有 /static/ 这一层，
    拦不到页面与 data/ 的请求，离线缓存等于没做。这里补一条根路径的路由，
    让本地版与部署版行为一致。
    """
    return send_from_directory(
        os.path.join(BASE_DIR, "static"), "sw.js", mimetype="application/javascript"
    )


# --------------------------------------------------------------------------- #
# API
# --------------------------------------------------------------------------- #
@app.route("/api/meta")
def api_meta():
    payload = load_json("components.json")
    # 凡是顶层以 Diagram 结尾的键都算一张图纸。新增图纸只需在 components.json
    # 里加一个 xxxDiagram 对象，这里不必再改代码。
    diagrams = [v for k, v in payload.items() if k.endswith("Diagram") and isinstance(v, dict)]
    return jsonify(
        {
            "meta": payload["meta"],
            "categories": payload["categories"],
            "diagrams": diagrams,
            "primaryDiagram": payload.get("primaryDiagram"),
            "total": len(payload["components"]),
        }
    )


@app.route("/api/components")
def api_components():
    """元件列表，支持 ?category=primary|secondary 与 ?q=关键字 检索。"""
    category = (request.args.get("category") or "").strip().lower()
    keyword = (request.args.get("q") or "").strip().lower()

    items = get_components()
    valid = {c["id"] for c in load_json("components.json")["categories"]}
    if category in valid:
        items = [i for i in items if i["category"] == category]

    if keyword:
        items = [i for i in items if keyword in search_blob(i)]

    return jsonify({"count": len(items), "items": [brief(i) for i in items]})


@app.route("/api/components/<component_id>")
def api_component_detail(component_id: str):
    item = find_component(component_id)
    if item is None:
        return jsonify({"error": "not_found", "id": component_id}), 404
    return jsonify(item)


# --------------------------------------------------------------------------- #
# 元件增删改（写回 data/components.json）
#
# 只做"数据层"该做的事：校验、落盘、让缓存失效。三点约定：
#   1. model 字段保留但已不再影响显示（三维模型已下线），新元件可以不带；
#   2. 实物图按 <id>.jpg / <id>.png 命名，接口不代管文件，
#      删除元件只是把它从数据里摘掉，文件留着，方便误删后恢复；
#   3. 每次落盘前在同目录留一份 components.json.bak。
# --------------------------------------------------------------------------- #
REQUIRED_FIELDS = ("id", "name", "category", "textSymbol", "tagline", "symbol", "structure")


def save_components(payload: Dict[str, Any]) -> None:
    """备份后整份写回 components.json，并让读取缓存立刻失效。

    整份重写会把 JSON 的空白重排一遍（内容不变），所以先留 .bak。
    """
    path = os.path.join(DATA_DIR, "components.json")
    with _lock:
        with open(path, "r", encoding="utf-8") as fp:
            old = fp.read()
        with open(path + ".bak", "w", encoding="utf-8") as fp:
            fp.write(old)
        with open(path, "w", encoding="utf-8") as fp:
            json.dump(payload, fp, ensure_ascii=False, indent=2)
        _cache.pop("components.json", None)
        _cache_mtime.pop("components.json", None)


@app.route("/api/components", methods=["POST"])
def api_component_create():
    """新增元件。body 为一个完整元件对象。

    最少要带的字段见 REQUIRED_FIELDS；category 必须是已存在的分类 id；
    id 不能与现有元件重复（id 同时决定实物图与模型的文件名，必须唯一且稳定）。
    """
    item = request.get_json(silent=True)
    if not isinstance(item, dict):
        return jsonify({"error": "bad_request", "message": "body 必须是 JSON 对象"}), 400

    missing = [k for k in REQUIRED_FIELDS if not item.get(k)]
    if missing:
        return jsonify({"error": "missing_fields", "fields": missing}), 400

    payload = load_json("components.json", use_cache=False)
    if item["id"] in {c["id"] for c in payload["components"]}:
        return jsonify({"error": "duplicate_id", "id": item["id"]}), 409
    valid_cats = [c["id"] for c in payload["categories"]]
    if item["category"] not in valid_cats:
        return jsonify({"error": "bad_category", "valid": valid_cats}), 400

    payload["components"].append(item)
    save_components(payload)
    return jsonify({"ok": True, "id": item["id"], "total": len(payload["components"])}), 201


@app.route("/api/components/<component_id>", methods=["PUT", "PATCH"])
def api_component_update(component_id: str):
    """修改元件：只覆盖 body 里出现的字段，id 不允许改。"""
    patch = request.get_json(silent=True)
    if not isinstance(patch, dict):
        return jsonify({"error": "bad_request", "message": "body 必须是 JSON 对象"}), 400

    payload = load_json("components.json", use_cache=False)
    for idx, comp in enumerate(payload["components"]):
        if comp["id"] != component_id:
            continue
        merged = dict(comp)
        merged.update(patch)
        merged["id"] = component_id  # id 改了，图与模型的对应关系就断了
        if merged.get("category") not in [c["id"] for c in payload["categories"]]:
            return jsonify({"error": "bad_category"}), 400
        payload["components"][idx] = merged
        save_components(payload)
        return jsonify({"ok": True, "id": component_id})

    return jsonify({"error": "not_found", "id": component_id}), 404


@app.route("/api/components/<component_id>", methods=["DELETE"])
def api_component_delete(component_id: str):
    """删除元件。只从数据里摘掉，static/images 与 static/models 里的文件保留。"""
    payload = load_json("components.json", use_cache=False)
    before = len(payload["components"])
    payload["components"] = [c for c in payload["components"] if c["id"] != component_id]
    if len(payload["components"]) == before:
        return jsonify({"error": "not_found", "id": component_id}), 404

    save_components(payload)
    return jsonify({"ok": True, "removed": component_id, "total": len(payload["components"])})


@app.route("/api/categories")
def api_categories():
    """分类列表：新增元件时 category 只能从这里挑。"""
    payload = load_json("components.json")
    counts = {}
    for c in payload["components"]:
        counts[c["category"]] = counts.get(c["category"], 0) + 1
    return jsonify(
        {
            "categories": [
                dict(c, count=counts.get(c["id"], 0)) for c in payload["categories"]
            ]
        }
    )


@app.route("/api/quiz")
def api_quiz():
    """随机抽取若干道自测题，?n=8 控制题目数量。"""
    try:
        count = int(request.args.get("n", 8))
    except ValueError:
        count = 8
    count = max(1, min(count, 60))

    bank = load_json("quiz.json")["questions"]
    picked = random.sample(bank, min(count, len(bank)))
    # 打乱选项顺序
    for q in picked:
        correct_text = q["options"][q["answer"]]
        opts = q["options"][:]
        random.shuffle(opts)
        q = dict(q)
        q["options"] = opts
        q["answer"] = opts.index(correct_text)
    return jsonify({"count": len(picked), "questions": picked})


@app.route("/api/quiz/all")
def api_quiz_all():
    return jsonify(load_json("quiz.json"))


@app.route("/api/operations")
def api_operations():
    return jsonify(load_json("operations.json"))


@app.route("/api/search")
def api_search():
    """检索接口：与 /api/components?q= 使用同一份检索文本，结果保持一致。"""
    keyword = (request.args.get("q") or "").strip().lower()
    result = [i for i in get_components() if keyword and keyword in search_blob(i)] if keyword else []
    return jsonify({"count": len(result), "items": [brief(i) for i in result]})


@app.route("/api/sponsors")
def api_sponsors():
    """赞助商与广告位（data/sponsors.json）。内容为空时前端会自动隐藏整块。"""
    return jsonify(load_json("sponsors.json"))


@app.route("/api/selection")
def api_selection():
    """选型计算用的数据表：电压档位、负荷经验系数、断路器电流档、电缆载流量、互感器变比。

    单独放在 data/selection.json 而不是塞进 components.json：前者是「工程经验数据」，
    随规范与样本更新；后者是「教学内容」，两者的变更节奏完全不同。
    """
    return jsonify(load_json("selection.json"))


# --------------------------------------------------------------------------- #
# 招聘信息栏（本地版）
#
# 线上由 Cloudflare Pages Functions + D1 提供，本地没有那个运行时，这里用 Python
# 自带的 sqlite3 复刻同一套接口与同一张表，让本地也能投稿、审核、看效果。
# 数据落在 data/jobs.db，不进部署包。
#
# 与线上一致的三条约定：新投稿一律 pending；公开列表只给"已通过且未过期"的；
# secret_phone（核实手机号）任何公开接口都不返回。
# --------------------------------------------------------------------------- #
JOBS_DB_PATH = os.path.join(DATA_DIR, "jobs.db")
JOBS_ADMIN_KEY = os.environ.get("ELEC_ADMIN_KEY", "local-admin")
JOBS_CATEGORIES = ["招聘", "求职", "供应", "求购", "合作", "二手", "其他"]
JOBS_RATE_LIMIT = 3  # 同一 IP 每小时最多投几条

_JOBS_SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, company TEXT, city TEXT, category TEXT,
  salary TEXT, headcount TEXT, description TEXT NOT NULL,
  contact TEXT, secret_phone TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  publish_at TEXT, expire_at TEXT, created_at TEXT NOT NULL, ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, expire_at);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);
"""


def jobs_conn():
    conn = sqlite3.connect(JOBS_DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.executescript(_JOBS_SCHEMA)
    return conn


def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def jobs_clean(value: Any, limit: int = 500) -> str:
    return str(value if value is not None else "").strip()[:limit]


def is_mobile(phone: str) -> bool:
    return (
        len(phone) == 11
        and phone.isdigit()
        and phone[0] == "1"
        and phone[1] in "3456789"
    )


@app.route("/api/jobs", methods=["GET", "POST"])
def api_jobs():
    """公开接口：GET 取列表（仅展示期内的）/ POST 投稿"""
    if request.method == "GET":
        conn = jobs_conn()
        try:
            # 不给 contact：访客一律经工作室对接（与线上版保持一致）
            rows = conn.execute(
                """SELECT id, title, company, city, category, salary, headcount, description,
                          publish_at, expire_at, created_at
                     FROM jobs
                    WHERE status = 'approved' AND (expire_at IS NULL OR expire_at > ?)
                    ORDER BY created_at DESC LIMIT 100""",
                (iso_now(),),
            ).fetchall()
            return jsonify(
                {
                    "count": len(rows),
                    "items": [dict(r) for r in rows],
                    "categories": JOBS_CATEGORIES,
                }
            )
        finally:
            conn.close()

    body = request.get_json(silent=True) or {}
    # 蜜罐字段：表单里对人是隐藏的，机器人会老老实实填上
    if jobs_clean(body.get("website"), 60):
        return jsonify({"ok": True, "id": 0})

    title = jobs_clean(body.get("title"), 60)
    description = jobs_clean(body.get("description"), 2000)
    secret_phone = jobs_clean(body.get("secretPhone"), 20)
    category = jobs_clean(body.get("category"), 10)
    if category not in JOBS_CATEGORIES:
        category = "其他"

    if len(title) < 2:
        return jsonify({"error": "invalid", "message": "职位名称太短"}), 400
    if len(description) < 10:
        return jsonify({"error": "invalid", "message": "岗位要求请写详细一点（至少 10 个字）"}), 400
    if not is_mobile(secret_phone):
        return jsonify({"error": "invalid", "message": "请填一个 11 位的手机号（仅工作室可见）"}), 400

    ip = request.headers.get("X-Forwarded-For", request.remote_addr or "")
    hour_ago = (
        datetime.fromtimestamp(datetime.now(timezone.utc).timestamp() - 3600, timezone.utc)
        .isoformat()
        .replace("+00:00", "Z")
    )
    now = iso_now()

    conn = jobs_conn()
    try:
        hit = conn.execute(
            "SELECT COUNT(*) AS n FROM jobs WHERE ip = ? AND created_at > ?", (ip, hour_ago)
        ).fetchone()
        if hit and hit["n"] >= JOBS_RATE_LIMIT:
            return jsonify({"error": "rate_limited", "message": "提交太频繁，请过一小时再试"}), 429

        cur = conn.execute(
            """INSERT INTO jobs (title, company, city, category, salary, headcount, description,
                                 contact, secret_phone, status, created_at, ip)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)""",
            (
                title,
                jobs_clean(body.get("company"), 60),
                jobs_clean(body.get("city"), 40),
                category,
                jobs_clean(body.get("salary"), 40),
                jobs_clean(body.get("headcount"), 20),
                description,
                jobs_clean(body.get("contact"), 80),
                secret_phone,
                now,
                ip,
            ),
        )
        conn.commit()
        return jsonify({"ok": True, "id": cur.lastrowid})
    finally:
        conn.close()


@app.route("/api/jobs-admin", methods=["GET", "POST"])
def api_jobs_admin():
    """招聘管理端：所有操作都要带 x-admin-key 头"""
    if not JOBS_ADMIN_KEY or request.headers.get("x-admin-key", "") != JOBS_ADMIN_KEY:
        return jsonify({"error": "unauthorized", "message": "管理密钥不正确"}), 401

    conn = jobs_conn()
    try:
        if request.method == "GET":
            status = jobs_clean(request.args.get("status"), 20)
            if status:
                rows = conn.execute(
                    "SELECT * FROM jobs WHERE status = ? ORDER BY created_at DESC LIMIT 300",
                    (status,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM jobs ORDER BY created_at DESC LIMIT 300"
                ).fetchall()
            return jsonify({"ok": True, "items": [dict(r) for r in rows]})

        body = request.get_json(silent=True) or {}
        try:
            job_id = int(body.get("id") or 0)
        except (TypeError, ValueError):
            job_id = 0
        action = jobs_clean(body.get("action"), 20)
        if not job_id:
            return jsonify({"error": "bad_request", "message": "缺少 id"}), 400

        if action == "delete":
            conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
            conn.commit()
            return jsonify({"ok": True, "id": job_id, "deleted": True})

        if action == "approve":
            try:
                days = int(body.get("days") or 30)
            except (TypeError, ValueError):
                days = 30
            days = max(1, min(days, 180))
            start = iso_now()
            end = (
                datetime.fromtimestamp(
                    datetime.now(timezone.utc).timestamp() + days * 86400, timezone.utc
                )
                .isoformat()
                .replace("+00:00", "Z")
            )
            conn.execute(
                "UPDATE jobs SET status = 'approved', publish_at = ?, expire_at = ? WHERE id = ?",
                (start, end, job_id),
            )
            conn.commit()
            return jsonify({"ok": True, "id": job_id, "publishAt": start, "expireAt": end})

        if action in ("reject", "pending"):
            nxt = "rejected" if action == "reject" else "pending"
            conn.execute("UPDATE jobs SET status = ? WHERE id = ?", (nxt, job_id))
            conn.commit()
            return jsonify({"ok": True, "id": job_id, "status": nxt})

        if action == "period":
            end = jobs_clean(body.get("expireAt"), 40)
            if not end:
                return jsonify({"error": "bad_period", "message": "请给出展示结束时间"}), 400
            conn.execute("UPDATE jobs SET expire_at = ? WHERE id = ?", (end, job_id))
            conn.commit()
            return jsonify({"ok": True, "id": job_id, "expireAt": end})

        return jsonify({"error": "bad_action", "message": f"不认识的动作：{action}"}), 400
    finally:
        conn.close()


@app.route("/api/health")
def api_health():
    return jsonify({"status": "ok", "components": len(get_components())})


@app.errorhandler(404)
def handle_404(_err):
    if request.path.startswith("/api/"):
        return jsonify({"error": "not_found", "path": request.path}), 404
    return render_template("index.html", meta=load_json("components.json")["meta"]), 404


if __name__ == "__main__":
    meta = load_json("components.json")["meta"]
    contact = meta.get("contact", {})
    # 调试模式会打开 Werkzeug 的交互式调试器 —— 只要服务能被外部访问到，
    # 它就是一个可以执行任意代码的入口，所以默认关闭，需要时用环境变量临时开。
    debug = os.environ.get("ELEC_DEBUG") == "1"

    # 服务监听 0.0.0.0，同一局域网内的手机 / 电脑可以直接访问，
    # 把地址念给同事即可，不用部署。取不到就只提示本机地址。
    lan = ""
    try:
        import socket

        _s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        _s.connect(("8.8.8.8", 80))
        lan = _s.getsockname()[0]
        _s.close()
    except Exception:  # noqa: BLE001
        lan = ""

    print("=" * 62)
    print(f"  {meta['title']}")
    print("  元件数量:", len(get_components()))
    print(f"  联系方式: {contact.get('name', '')}  QQ {contact.get('qq', '')}  {contact.get('email', '')}")
    print("  本机访问: http://127.0.0.1:5000")
    if lan:
        print(f"  局域网访问: http://{lan}:5000 （同一 WiFi 下的手机/电脑可直接打开）")
    if debug:
        print("  [调试模式] 已开启，仅限本机开发，不要对外开放")
    print("=" * 62)
    app.run(host="0.0.0.0", port=5000, debug=debug, use_reloader=False)
