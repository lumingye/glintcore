#!/usr/bin/env python3
"""把一份词表导进一个新卡组：import_words.py <词表.csv> [--deck 卡组名]

CSV 第一行是表头，至少要有 front（正面，比如英文）和 back（背面，比如中文意思）两列，可选 language（默认 en-US）。
同名卡组已经有了就往里加（同一份词表别导两次，会重复）。生成单词卡时 make_vocab.py 的 --deck 写同一个名字（或者输出文件夹就叫这个名字）。需要服务器开着学习扩展（GLINT_DLC=study）。
"""
import os, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "cards", "tools"))
from card import call, opt  # noqa: E402

a = sys.argv[1:]
if not a or a[0].startswith("--"):
    sys.exit(__doc__)
name = opt(a, "--deck", "english")
# 同名卡组已经有了就往里加，没有才新建
deck = next((d for d in call("/api/decks") if d["name"] == name), None) or call("/api/decks", {"name": name})
r = call("/api/import/cards.csv", {"csv": open(a[0], encoding="utf-8").read(), "deckId": deck["id"]})
print(f"卡组「{name}」{deck['id']}：导入 {r['imported']} 个" + (f"，{len(r['errors'])} 行有问题：{r['errors']}" if r.get("errors") else ""))
