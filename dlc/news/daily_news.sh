#!/bin/sh
# 每天换一次「每日小知识」：维基百科当天的推荐条目、历史上的今天、每日一图。不调用 AI。
# 放进 crontab，比如每天早上 7 点 05 分：
#   5 7 * * * /path/to/glintcore/dlc/news/daily_news.sh >> /path/to/glintcore/.work/daily-news.log 2>&1
# 需要 Python 的 Pillow（pip install pillow），用来缩小图片。
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT="$HERE/../../.work/out/daily-fact"
python3 -I "$HERE/daily_fact.py" "$OUT" "$@"
python3 -I "$HERE/../../cards/tools/card.py" put "$OUT" --title 每日小知识 --silent
