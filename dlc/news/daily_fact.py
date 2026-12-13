#!/usr/bin/env python3
"""每日小知识：维基百科当天的推荐条目、历史上的今天、每日一图，排成三面的卡。
不调用 AI，不花钱。放过的条目记在 .work/out/fact-seen.json，不重复。
  daily_fact.py <输出文件夹> [--date YYYY-MM-DD] [--days 2] [--lang zh]
一张卡里放今天和明天两天（--days，默认 2），卡按手机当地日期自己挑。
卡里用了 new Date()，手机每天零点会自己重画，不用等同步就换成新一天。
"""
import datetime, hashlib, html, io, json, os, random, sys, urllib.parse, urllib.request
from PIL import Image

UA = {"User-Agent": "glint-core-daily/0.1", "Accept-Language": "zh-cn"}
HERE = os.path.dirname(os.path.abspath(__file__))
SEEN = os.path.join(HERE, "..", "..", ".work", "out", "fact-seen.json")


def get(url, raw=False):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=25) as f:
        b = f.read()
    return b if raw else json.loads(b)


def summary(lang, title):
    try:
        return get(f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/" + urllib.parse.quote(title.replace(" ", "_")))
    except Exception:
        return {}


def zh(text):
    """中文维基的「历史上的今天」不分简繁：交给维基自己的简繁转换，失败就原样。"""
    if not text:
        return text
    try:
        q = urllib.parse.urlencode({"action": "parse", "format": "json", "contentmodel": "wikitext", "variant": "zh-cn",
                                    "prop": "text", "disablelimitreport": 1, "text": text})
        h = get("https://zh.wikipedia.org/w/api.php?" + q)["parse"]["text"]["*"]
        import re
        return html.unescape(re.sub(r"<[^>]+>", "", h)).strip() or text
    except Exception:
        return text


def save_img(url, path, px=640):
    im = Image.open(io.BytesIO(get(url, raw=True))).convert("RGB")
    im.thumbnail((px, px))
    im.save(path, quality=84, optimize=True)


def collect(date, out, lang, seen):
    """取一天的三篇，图存成 <日期>-xxx.jpg。返回 (faces, full)。"""
    used = lambda t: t in seen and seen[t] != str(date)  # 同一天重跑不算重复
    feed = get(f"https://api.wikimedia.org/feed/v1/wikipedia/{lang}/featured/{date:%Y/%m/%d}")
    pre = f"{date:%m%d}-"
    faces = []
    full = {}  # 弹窗里看的全文
    rnd = random.Random(str(date))

    # 一、推荐条目（看过了就从历史上的今天里另挑一条当主角）
    tfa = feed.get("tfa") or {}
    t_title = (tfa.get("titles") or {}).get("normalized")
    cand = []
    if t_title and not used(t_title):
        cand.append(t_title)
    for ev in feed.get("onthisday") or []:
        for pg in ev.get("pages") or []:
            n = (pg.get("titles") or {}).get("normalized")
            if n and not used(n) and pg.get("thumbnail"):
                cand.append(n)
    main_title = cand[0] if cand else t_title
    s = summary(lang, main_title) if main_title else {}
    if s.get("extract"):
        img = None
        if s.get("thumbnail", {}).get("source"):
            try:
                save_img(s["thumbnail"]["source"], os.path.join(out, pre + "fact.jpg"))
                img = pre + "fact.jpg"
            except Exception:
                pass
        text = s["extract"]
        full[("fact")] = text
        if len(text) > 220:
            cut = max(text.rfind("。", 0, 220), text.rfind(". ", 0, 220))
            text = text[: cut + 1] if cut > 80 else text[:220] + "…"
        faces.append(("fact", "今天的小知识", s.get("titles", {}).get("normalized") or main_title, text, img))
        seen[main_title] = str(date)

    # 二、历史上的今天：挑一件带图的、主角没用过的
    evs = [e for e in (feed.get("onthisday") or []) if any(p.get("thumbnail") for p in e.get("pages") or [])]
    if evs:
        ev = rnd.choice(evs)
        pg = next(p for p in ev["pages"] if p.get("thumbnail"))
        img = None
        try:
            save_img(pg["thumbnail"]["source"], os.path.join(out, pre + "day.jpg"), 480)
            img = pre + "day.jpg"
        except Exception:
            pass
        dtext = zh(ev.get("text", ""))
        more = zh(pg.get("extract", "")) if pg.get("extract") else ""
        full["day"] = dtext + ("\n\n" + more if more else "")
        faces.append(("day", "历史上的今天", f"{ev.get('year')} 年 · {date.month} 月 {date.day} 日", dtext, img))

    # 三、每日一图
    im = feed.get("image") or {}
    src = (im.get("thumbnail") or {}).get("source")
    if src:
        try:
            save_img(src, os.path.join(out, pre + "pic.jpg"), 720)
            desc = (im.get("description") or {}).get("text", "")
            full["pic"] = desc
            faces.append(("pic", "每日一图", (im.get("artist") or {}).get("text", "")[:40], desc[:160], pre + "pic.jpg"))
        except Exception:
            pass

    return faces, full


def render(days):
    """days: [(date, faces, full)]。每天一个 .dd 外壳（不能叫 .day，会和「历史上的今天」那一面的类名撞），卡按手机日期挑一天显示。"""
    css, body, names, secs = [], [], [], []
    for date, faces, full in days:
        dk = f"d{date:%Y%m%d}"
        b = []
        dnames = []  # 这一天自己有的面
        for k, tag, title, text, img in faces:
            if img:
                dnames.append(k)
            dnames.append(k + "-t")
        names.append(dnames)
        first = {f[0]: (f[0] if f[4] else f[0] + "-t") for f in faces}
        order = [f[0] for f in faces]
        for i, (k, tag, title, text, img) in enumerate(faces):
            nxt = first[order[(i + 1) % len(order)]]
            no = f"<span>{i + 1}/{len(faces)}</span>"
            if img:
                css.append(f"html[data-state={k}] .{k}{{display:flex}}")
                b.append(
                    f'<div class="f ph {k}" data-action="text" data-goto="{k}-t">'
                    f'<div class="bg" style="background-image:url({img})"></div><div class="im" style="background-image:url({img})"></div>'
                    f'<div class="cap"><div class="tag">{html.escape(tag)}{no}</div><div class="t">{html.escape(title)}</div></div></div>'
                )
            css.append(f"html[data-state={k}-t] .{k}-t{{display:flex}}")
            b.append(
                f'<div class="f tf {k}-t"><div class="tx" data-edit="read.html#{dk}-{k}">'
                f'<div class="tag">{html.escape(tag)}{no}</div>'
                f'<div class="t">{html.escape(title)}</div><div class="p">{html.escape(text)}</div></div>'
                f'<div class="row"><span class="b" data-edit="read.html#{dk}-{k}">看全文</span>'
                f'<span class="src">维基百科 · CC BY-SA</span>'
                f'<span class="b hot" data-action="next" data-goto="{nxt}">下一篇 ›</span></div></div>'
            )
            secs.append(
                f'<section id="{dk}-{k}">' + (f'<img src="{img}">' if img else "")
                + f'<div class="tag">{html.escape(tag)}</div><h1>{html.escape(title)}</h1>'
                + "".join(f"<p>{html.escape(x)}</p>" for x in full.get(k, text).split("\n\n") if x.strip())
                + "</section>"
            )
        body.append(f'<div class="dd" data-d="{date}" data-s="{" ".join(dnames)}">' + "".join(b) + "</div>")
    css = list(dict.fromkeys(css))
    return css, body, names, secs


def main():
    a = sys.argv[1:]
    out = a[0]
    date = datetime.date.fromisoformat(a[a.index("--date") + 1]) if "--date" in a else datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date()
    lang = a[a.index("--lang") + 1] if "--lang" in a else "zh"
    ndays = int(a[a.index("--days") + 1]) if "--days" in a else 2
    seen = json.load(open(SEEN)) if os.path.exists(SEEN) else {}
    if isinstance(seen, list):
        seen = {t: "" for t in seen}
    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out):
        os.remove(os.path.join(out, f))
    days = []
    for i in range(ndays):
        d = date + datetime.timedelta(days=i)
        try:
            faces, full = collect(d, out, lang, seen)
        except Exception as e:
            if i == 0:
                raise
            print(f"{d}: 没取到（{e}），只放前面几天")
            break
        if faces:
            days.append((d, faces, full))
        elif i == 0:
            raise SystemExit("今天的内容一样都没取到")
    css, body, names, secs = render(days)
    # 要能看全，先看照片。小组件是画好的图滑不动，
    # 所以每篇两面：先是整张照片（不裁，模糊底衬），点一下看文字；文字点一下弹出能上下滑的全文。
    page = f"""<!doctype html><html><head><meta charset="utf-8"><title>每日小知识</title><style>
*{{box-sizing:border-box;margin:0;padding:0}}
html,body{{width:100%;height:100%;overflow:hidden;background:transparent;font-family:serif}}
.dd{{position:absolute;inset:0;display:none}}.dd.on{{display:block}}
.f{{position:absolute;inset:0;border-radius:22px;overflow:hidden;background:#fbf8f2;color:#2f2b27;display:none;flex-direction:column}}
.ph .bg{{position:absolute;inset:-10%;background:center/cover no-repeat;filter:blur(18px) brightness(.85)}}
.ph .im{{position:absolute;inset:0;background:center/contain no-repeat}}
.cap{{position:absolute;left:0;right:0;bottom:0;padding:14% 6% 5%;background:linear-gradient(transparent,rgba(20,16,12,.72));color:#fff}}
.cap .tag{{color:#f3d7a8}}.cap .tag span{{color:rgba(255,255,255,.7)}}
.tx{{flex:1;min-height:0;padding:6% 6% 2%;display:flex;flex-direction:column;gap:2.5%}}
.tag{{display:flex;justify-content:space-between;font-size:clamp(9px,3.4vmin,12px);letter-spacing:.12em;color:#b07a3c}}
.tag span{{color:#b5aa98;letter-spacing:0}}
.t{{font-size:clamp(13px,6.2vmin,21px);font-weight:bold;line-height:1.25}}
.p{{flex:1;min-height:0;overflow:hidden;font-size:clamp(10px,4.1vmin,14px);line-height:1.55;color:#4d463e;-webkit-mask-image:linear-gradient(#000 75%,transparent)}}
.row{{display:flex;align-items:center;gap:8px;padding:0 6% 5%}}
.b{{padding:4px 11px;border-radius:999px;font-size:clamp(10px,3.8vmin,13px);border:1px solid rgba(176,122,60,.45);color:#b07a3c;white-space:nowrap}}
.b.hot{{background:#b07a3c;color:#fbf8f2}}
.src{{flex:1;text-align:center;font-size:clamp(7px,2.6vmin,9px);color:#b5aa98}}
{"".join(css)}
</style></head><body>{"".join(body)}<script>
(function(){{var t=new Date(),p=function(n){{return(n<10?'0':'')+n}},k=t.getFullYear()+'-'+p(t.getMonth()+1)+'-'+p(t.getDate());
var ds=[].slice.call(document.querySelectorAll('.dd')),on=ds.filter(function(d){{return d.getAttribute('data-d')<=k}}).pop()||ds[0];on.classList.add('on');
glint.states=(on.getAttribute('data-s')||'').split(' ').filter(Boolean);}})();</script></body></html>"""
    read = f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>全文</title><style>
*{{box-sizing:border-box;margin:0;padding:0}}
html,body{{background:#fbf8f2;color:#2f2b27;font-family:serif}}
body{{padding:22px 22px 80px}}
section{{display:none}}section.on{{display:block}}
img{{width:100%;border-radius:14px;margin-bottom:16px;display:block}}
.tag{{font-size:12px;letter-spacing:.12em;color:#b07a3c;margin-bottom:6px}}
h1{{font-size:21px;line-height:1.3;margin-bottom:12px}}
p{{font-size:15.5px;line-height:1.75;color:#4d463e;margin-bottom:12px}}
.x{{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);padding:9px 26px;border-radius:999px;background:#b07a3c;color:#fbf8f2;font-size:14px;border:0}}
.src{{font-size:11px;color:#b5aa98;margin-top:18px}}
</style></head><body>{secs}<div class="src">图文：维基百科 · CC BY-SA</div>
<button class="x" onclick="glint.close()">关上</button>
<script>var k=(location.hash||'#').slice(1),e=document.getElementById(k)||document.querySelector('section');e.classList.add('on');</script></body></html>"""
    open(os.path.join(out, "read.html"), "w", encoding="utf-8").write(read)
    open(os.path.join(out, "index.html"), "w", encoding="utf-8").write(page)
    os.makedirs(os.path.dirname(SEEN), exist_ok=True)
    json.dump(dict(list(seen.items())[-2000:]), open(SEEN, "w"), ensure_ascii=False)
    for d, faces, _ in days:
        print(f"{d}: " + " / ".join(f"{f[1]}「{f[2]}」" for f in faces))


if __name__ == "__main__":
    main()
