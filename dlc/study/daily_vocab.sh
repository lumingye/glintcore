#!/bin/sh
# 每天换一次单词卡。放进 crontab，比如每天早上 7 点：
#   0 7 * * * /path/to/glintcore/dlc/study/daily_vocab.sh >> /path/to/glintcore/.work/daily-vocab.log 2>&1
# 一张卡一个卡组：DECK 是卡组名，也是卡片 id（默认 english）。学两样东西就挂两行，各用各的 DECK。
# CHECK_AT：每天几点看今天学没学这个卡组，没学就在手机上提醒（默认 22:00，设成空就不查）。
# 跟上一次一样（今天没有新到期的词）就不重放，手机不会白白重画。
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
DECK=${DECK:-english}
CHECK_AT=${CHECK_AT-22:00}
OUT="$HERE/../../.work/out/$DECK"
python3 -I "$HERE/make_vocab.py" "$OUT" --n 5 "$@"
NEW=$(sha256sum "$OUT/index.html" | cut -c1-16)
[ "$NEW" = "$(cat "$OUT.last" 2>/dev/null)" ] && { echo "$(date -Is) 跟上次一样，不放"; exit 0; }
RULES='[]'
[ -n "$CHECK_AT" ] && RULES='[{"kind":"timer","key":"check","time":"'"$CHECK_AT"'","check":"study","toUser":true,"toAgent":true}]'
python3 -I "$HERE/../../cards/tools/card.py" put "$OUT" --title 单词复习 --silent --rules "$RULES"
echo "$NEW" > "$OUT.last"
