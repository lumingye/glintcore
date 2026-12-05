#!/usr/bin/env python3
"""单词卡：从学习卡组里挑到期的词，填进 vocab.html，生成一个卡片文件夹（再用 card.py put 放上去）。

  make_vocab.py <输出文件夹> [--n 5] [--deck 卡组名] [--title 标题] [--tag 角标] [--piper 声音模型.onnx]

需要服务器开着学习扩展（GLINT_DLC=study）。
一张学习卡对应一个卡组：--deck 不写就用输出文件夹的名字（也就是卡片 id）。卡组还没有就自动建一个，
卡里会写上 <meta name="glint-study-deck">，这张卡的「学没学」「这周错题」提醒只看这个卡组，几样东西一起学不会混。
在小组件上按「忘了 / 模糊 / 记得」会记一次复习，遗忘曲线自己排下次什么时候再出现。
--piper：装了 Piper（https://github.com/rhasspy/piper）就给每个词配音，点 🔊 播放；不给就没有声音。
"""
import html, json, os, shutil, subprocess, sys, urllib.parse

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "cards", "tools"))
from card import call, opt  # noqa: E402

TPL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vocab.html")


def main():
    a = sys.argv[1:]
    if not a or a[0].startswith("--"):
        sys.exit(__doc__)
    out = a[0].rstrip("/")
    n = int(opt(a, "--n", 5))
    name = opt(a, "--deck") or os.path.basename(out)
    deck = next((d["id"] for d in call("/api/decks") if d["name"] == name or d["id"] == name), None)
    if not deck:
        deck = call("/api/decks", {"name": name})["id"]
        print(f"新建了卡组「{name}」，往里加词：import_words.py 词表.csv --deck {name}")
    title, tag = opt(a, "--title", "单词复习"), opt(a, "--tag", "English · 复习")
    piper = opt(a, "--piper")

    due = call(f"/api/study/due?limit={n}&deckId={urllib.parse.quote(deck)}")
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    words = []
    for i, c in enumerate(due[:n], 1):
        sound = ""
        if piper:
            sound = f"w{i}.wav"
            subprocess.run(["piper", "-m", piper, "-f", os.path.join(out, sound)], input=c["front"].encode(), check=True, capture_output=True)
        words.append({"id": c["id"], "front": html.escape(c["front"]), "back": html.escape(c["back"]), "sound": sound})
    page = open(TPL, encoding="utf-8").read()
    page = page.replace("__DECK__", html.escape(deck)).replace("__TITLE__", html.escape(title)).replace("__TAG__", html.escape(tag)).replace("__WORDS__", json.dumps(words, ensure_ascii=False))
    open(os.path.join(out, "index.html"), "w", encoding="utf-8").write(page)
    print(f"{len(words)} 个词：" + "、".join(w["front"] for w in words) if words else "今天没有到期的词")


if __name__ == "__main__":
    main()
