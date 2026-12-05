#!/usr/bin/env python3
"""Claude Code 的 UserPromptSubmit 钩子：用户一发消息，把 Glint 信箱里没读的信带进这一轮，读完标已读。

不叫醒 AI：本来就要回复用户，顺手看一眼，不多花一次调用。

两个设置（环境变量，写在钩子命令前面，见 README「信箱」一节）：

  GLINT_INBOX_WHERE   在哪读
      any（默认）       随对话走：哪个对话先开口就给哪个；读过就标已读，不会重复
      tmux:<名字>       只在这个 tmux 会话里读
      dir:<路径>        只在这个文件夹（或它下面）开的对话里读，比如一个专门学习的文件夹

  GLINT_INBOX_FILTER  收哪些（网址参数的写法，可以组合）
      kind=study,mistakes        只收学习检查和错题
      notKind=study,mistakes     其余的都收，学习的留给别的对话
      card=vocab / notCard=…     按卡片
      slot=2 / notSlot=…         按小组件编号
      信的种类：change（用户改了小组件或卡里的东西）、study、mistakes、remind（定时提醒）、error

  连接：GLINT_CORE_URL（默认 http://127.0.0.1:4317），
        GLINT_CORE_TOKEN 或 GLINT_CORE_TOKEN_FILE（默认找 Core 数据目录里的 owner-token.txt）。
        最好给 AI 单独开一把有 read 和 content.write 权限的钥匙。
  时间按 GLINT_TZ 显示（比如 Asia/Shanghai），不设就用系统时区。
  出错不打断对话，只往 GLINT_INBOX_LOG（默认 ~/.cache/glint-inbox.err.log）记一行。
"""
import datetime, json, os, subprocess, sys, urllib.parse, urllib.request

LOG = os.path.expanduser(os.environ.get("GLINT_INBOX_LOG", "~/.cache/glint-inbox.err.log"))


def here_ok(hook_input):
    where = os.environ.get("GLINT_INBOX_WHERE", "any").strip()
    if where in ("", "any"):
        return True
    if where.startswith("tmux:"):
        if not os.environ.get("TMUX"):
            return False
        try:
            name = subprocess.run(["tmux", "display-message", "-p", "#S"], capture_output=True, text=True, timeout=1).stdout.strip()
        except Exception:
            return False
        return name == where[5:]
    if where.startswith("dir:"):
        want = os.path.realpath(os.path.expanduser(where[4:]))
        cwd = os.path.realpath(hook_input.get("cwd") or os.getcwd())
        return cwd == want or cwd.startswith(want + os.sep)
    raise ValueError(f"GLINT_INBOX_WHERE 看不懂：{where}")


def token():
    if os.environ.get("GLINT_CORE_TOKEN"):
        return os.environ["GLINT_CORE_TOKEN"].strip()
    for p in (os.environ.get("GLINT_CORE_TOKEN_FILE"), ".work/data/owner-token.txt"):
        if p and os.path.exists(os.path.expanduser(p)):
            return open(os.path.expanduser(p)).read().strip()
    raise FileNotFoundError("找不到钥匙：设 GLINT_CORE_TOKEN 或 GLINT_CORE_TOKEN_FILE")


def main():
    try:
        hook_input = json.load(sys.stdin)
    except Exception:
        hook_input = {}
    if not here_ok(hook_input):
        return
    base = os.environ.get("GLINT_CORE_URL", "http://127.0.0.1:4317").rstrip("/")
    h = {"Authorization": "Bearer " + token(), "content-type": "application/json"}
    query = dict(urllib.parse.parse_qsl(os.environ.get("GLINT_INBOX_FILTER", "")))
    query["limit"] = "20"
    with urllib.request.urlopen(urllib.request.Request(f"{base}/api/agent/inbox?{urllib.parse.urlencode(query)}", headers=h), timeout=2) as f:
        items = json.load(f)["items"]
    if not items:
        return
    local = datetime.datetime.now().astimezone().tzinfo
    if os.environ.get("GLINT_TZ"):
        from zoneinfo import ZoneInfo
        local = ZoneInfo(os.environ["GLINT_TZ"])
    lines = [f"- {datetime.datetime.fromtimestamp(i['at'] / 1000, local):%m-%d %H:%M} [{i['kind']}] {i['text']}" for i in items]
    print("【Glint 信箱】手机那边有新消息（不用专门回这条，自然地接上就好）：\n" + "\n".join(lines))
    # 只标自己拿走的这几封，别的对话要的信留着
    body = json.dumps({"ids": [i["id"] for i in items]}).encode()
    urllib.request.urlopen(urllib.request.Request(f"{base}/api/agent/inbox/read", data=body, headers=h, method="POST"), timeout=2).read()


try:
    main()
except Exception as e:
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a") as f:
            f.write(f"{datetime.datetime.now():%m-%d %H:%M:%S} {type(e).__name__}: {e}\n")
    except Exception:
        pass
sys.exit(0)
