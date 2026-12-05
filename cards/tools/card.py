#!/usr/bin/env python3
"""放卡、看点击、看小组件、看学习进度——每样一条命令，输出尽量短（省 token）。

  card.py put <卡片文件夹 或 单个 .html> [--slot N] [--priority P] [--from 'YYYY-MM-DD HH:MM'] [--until ...] [--title T] [--silent] [--rules JSON]
      --silent：换上桌面时手机不叮（惊喜、例行自动更新）
      --rules：跟着卡走的提醒，JSON 数组，比如 '[{"kind":"timer","time":"22:00","check":"study","toUser":true}]'
      文件夹名就是卡片 id；里面 index.html 是卡片，其余文件都当资源上传。
  card.py events [--card ID] [--hours H]     最近的点击（默认 24 小时）
  card.py widgets                            桌面上的小组件
  card.py study                              学习卡组：到期几张、最近复习（要开学习扩展）
本机直接调 127.0.0.1:4317，不走 MCP。
"""
import base64, json, mimetypes, os, re, sqlite3, sys, time, urllib.request
from datetime import datetime, timedelta, timezone

# 服务器地址和钥匙所在目录：环境变量优先，否则用仓库里的 .work/data（照 README 启动的 Core）
CORE = os.environ.get("GLINT_CORE_URL", "http://127.0.0.1:4317").rstrip("/")
_HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("GLINT_CORE_DATA_DIR") or os.path.join(_HERE, "..", "..", ".work", "data")
LOCAL = datetime.now().astimezone().tzinfo  # 时间按这台电脑的时区读写
MIME = {".wav": "audio/wav", ".mp3": "audio/mpeg", ".ttf": "font/ttf", ".otf": "font/otf", ".woff2": "font/woff2",
        ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml"}


def token():
    if os.environ.get("GLINT_CORE_TOKEN"):
        return os.environ["GLINT_CORE_TOKEN"].strip()
    try:
        return open(os.path.join(DATA, "owner-token.txt")).read().strip()
    except FileNotFoundError:
        raise SystemExit(f"找不到钥匙：{DATA}/owner-token.txt。先启动 Core，或设 GLINT_CORE_DATA_DIR / GLINT_CORE_TOKEN")


def call(path, body=None):
    req = urllib.request.Request(CORE + path, method="POST" if body is not None else "GET",
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + token(), "content-type": "application/json"})
    with urllib.request.urlopen(req) as f:
        return json.load(f)


def mcp(name, args):
    r = call("/mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})["result"]
    if r.get("isError"):
        raise SystemExit("失败：" + json.dumps(r.get("structuredContent"), ensure_ascii=False))
    return r["structuredContent"]


def opt(args, name, default=None):
    if name in args:
        i = args.index(name)
        v = args[i + 1]
        del args[i:i + 2]
        return v
    return default


def ms(s):
    return int(datetime.strptime(s, "%Y-%m-%d %H:%M").replace(tzinfo=LOCAL).timestamp() * 1000) if s else None


def local_time(t):
    return datetime.fromtimestamp(t / 1000, LOCAL).strftime("%m-%d %H:%M")


def put(args):
    silent = "--silent" in args
    if silent:
        args.remove("--silent")
    slot, prio, title = opt(args, "--slot"), opt(args, "--priority", "0"), opt(args, "--title")
    rules = opt(args, "--rules")
    try:
        rules = json.loads(rules) if rules else None
    except ValueError as e:
        raise SystemExit(f"--rules 不是合法的 JSON：{e}")
    t_from, t_until = ms(opt(args, "--from")), ms(opt(args, "--until"))
    d = args[0].rstrip("/")
    single = os.path.isfile(d)  # 也可以直接给一个 .html 文件：文件名就是卡片 id，没有别的资源
    cid = os.path.splitext(os.path.basename(d))[0] if single else os.path.basename(d)
    html = open(d if single else f"{d}/index.html", encoding="utf-8").read()
    if title is None:
        m = re.search(r"<title>(.*?)</title>", html, re.S)
        title = m.group(1).strip() if m else cid
    files, pages = {}, {}
    for root, _, names in ([] if single else os.walk(d)):
        for n in sorted(names):
            p = os.path.join(root, n)
            rel = os.path.relpath(p, d)
            if rel == "index.html" or n.startswith("."):
                continue
            if n.endswith(".html"):
                pages[rel] = open(p, encoding="utf-8").read()  # 编辑页之类的网页跟卡片一起存
                continue
            ext = os.path.splitext(n)[1].lower()
            mime = MIME.get(ext) or mimetypes.guess_type(n)[0] or "application/octet-stream"
            a = call("/api/assets", {"name": n, "mimeType": mime, "dataBase64": base64.b64encode(open(p, "rb").read()).decode()})
            files[rel] = a["asset"]["id"]
    sc = mcp("screen_card_put", {"id": cid, "title": title, "html": html, "files": files, "pages": pages, "priority": int(prio), "silent": silent,
                                 **({"showFrom": t_from} if t_from else {}), **({"showUntil": t_until} if t_until else {}), **({"rules": rules} if rules is not None else {})})
    line = f"已放上 {sc['id']}「{title}」第 {sc['rev']} 版，{len(files) + len(pages)} 个文件"
    if t_from:
        line += f"，{local_time(t_from)} 出现"
    if slot:
        a = mcp("screen_widget_assign", {"slot": int(slot), "cardId": cid})
        line += f" → {slot} 号（{a['note']}）"
    print(line)


def events(args):
    card, hours = opt(args, "--card"), float(opt(args, "--hours", "24"))
    db = sqlite3.connect(f"file:{DATA}/glint-core.sqlite?mode=ro", uri=True)
    q = "SELECT at, card_id, action, state FROM screen_card_events WHERE at > ?" + (" AND card_id = ?" if card else "") + " ORDER BY at"
    rows = db.execute(q, (int((time.time() - hours * 3600) * 1000),) + ((card,) if card else ())).fetchall()
    for at, c, a, s in rows:
        print(f"{local_time(at)} {c} {a} @{s}")
    print(f"共 {len(rows)} 次")


def widgets(_):
    d = call("/api/screen/widgets")
    for w in d["widgets"]:
        print(f"{w['slot']} 号 {w['size']} {w['mode']} 显示 {w['showing']}@{w['state']}" + (f" 指定 {w['assigned']}" if w["assigned"] else ""))
    for dev, ids in d["hidden"].items():
        if ids:
            print(f"用户不要的：{', '.join(ids)}")


def study(_):
    db = sqlite3.connect(f"file:{DATA}/glint-core.sqlite?mode=ro", uri=True)
    now = int(time.time() * 1000)
    rows = db.execute("""SELECT c.front, (SELECT next_schedule FROM review_events r WHERE r.card_id=c.id ORDER BY reviewed_at DESC LIMIT 1),
                         (SELECT max(reviewed_at) FROM review_events r WHERE r.card_id=c.id),
                         (SELECT group_concat(rating,'') FROM (SELECT rating FROM review_events r WHERE r.card_id=c.id ORDER BY reviewed_at))
                         FROM study_cards c WHERE c.archived_at IS NULL""").fetchall()
    due = [r for r in rows if not r[1] or json.loads(r[1]).get("dueAt", 0) <= now]
    last = max((r[2] or 0) for r in rows)
    print(f"{len(rows)} 张，到期 {len(due)} 张，上次复习 {local_time(last) if last else '从没'}")
    for f, _, at, hist in sorted([r for r in rows if r[2]], key=lambda r: -r[2])[:5]:
        print(f"  {local_time(at)} {f[:24]}  评分 {hist}")


if __name__ == "__main__":
    a = sys.argv[1:]
    {"put": put, "events": events, "widgets": widgets, "study": study}[a[0]](a[1:])
