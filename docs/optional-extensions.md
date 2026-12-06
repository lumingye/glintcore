# 可选扩展：单词卡和每日小知识

这份说明是从 README 里拆出来的。第一次试用请先走通 [README 的第一次上手](../README.md#第一次上手)，再回来启用扩展。

下面的命令在 Core 已经启动后运行。单词卡需要打开服务端的 `study` 模块；每日小知识是一组独立脚本，只需能连上 Core 和维基媒体站点。

两条 cron 示例中的 `/path/to/glintcore` 都要换成实际仓库路径。运行任务的用户要能写仓库的 `.work/`，并能连接 Core；用独立密钥时，在任务环境中设置 `GLINT_CORE_TOKEN`。

---

## 单词卡（`dlc/study`）

小组件上一个一个背单词，按「忘了 / 模糊 / 记得」打分，遗忘曲线排下次什么时候再出现：记得的隔得越来越久，忘了的明天再来。

- **简单的学习记录**（`study_memory`）：先挑卡组，再按需要查一块：最近学过的、最近错得最多的（附上后来的正确率，看学会没有）、接下来几天的复习安排。天数、条数都能调，不会一口气全读。只做了够用的版本，想要更多自己改（`server/core/agent-notes.mjs` 里的 `studyMemory`）。
- **定时检查**：比如每天 22:00 看一下今天学没学。没学，手机提醒你；学了，告诉 AI，让它下次夸你。
- 装了 [Piper](https://github.com/rhasspy/piper) 就能给每个词配音（离线），不装就没有声音。

启用时，用 `GLINT_DLC=study` 重启现有的 Core 实例。用 systemd 的话，在服务的 `[Service]` 段设置 `Environment=GLINT_DLC=study`，重新加载配置并重启服务。检查 `/api/health` 返回的 `dlc` 数组中是否有 `study`。脚本用 `DECK` 给卡片命名，并找到同名学习卡组。

```sh
GLINT_DLC=study npm start                                  # 前台运行方式；以下命令在第二个终端执行
python3 -I dlc/study/import_words.py dlc/study/sample-english.csv --deck english
DECK=english dlc/study/daily_vocab.sh                      # 先手动跑一次：挑 5 个到期的词，做成卡放上去
# 每天早上 7 点自动换（crontab -e）：
# 0 7 * * * DECK=english /path/to/glintcore/dlc/study/daily_vocab.sh >> /path/to/glintcore/.work/daily-vocab.log 2>&1
```

- 每天 22:00 会看一眼这个卡组今天学没学，没学就在手机上提醒，学了就告诉 AI。换时间用 `CHECK_AT=21:30`，不要就写 `CHECK_AT=`。
- 再学一样（比如日语）：导一份词表到 `--deck japanese`，crontab 再加一行 `DECK=japanese`。两张卡、两个卡组、两条曲线，互不干扰。
- 想要朗读：装好 Piper，在命令后面加 `--piper 模型.onnx`。
- **想歇一阵**：让 AI 冻结这个卡组（`study_freeze`）。冻结期间不出新的复习、不提醒；解冻后每张卡接着冻结前剩下的时间算，不会一下子堆出一大堆到期的。

词表是 CSV，至少两列 `front`（单词）和 `back`（意思），`sample-english.csv` 是一份 12 个词的样例。换成考试题库、乐理，一样的用法。

学习卡一张对一个卡组，是为了同时学几样东西时不混：英语没背，不会因为今天背了日语就算「学过了」。用上面的脚本生成卡片时，卡组没有会自动建好，不用记着先去开。类型规则也写在 [卡片类型和实测上限](cards-and-limits.md#不同类型的卡规则不一样)。

---

## 每日小知识（`dlc/news`）

每天零点自动换一期，三面：今天的推荐条目、历史上的今天、每日一图。先显示一整张照片，点一下翻到文字，「看全文」弹出一个能上下滑的小窗。

- 内容来自维基百科（默认中文，自动转简体），看过的条目会记下来，不会重复。
- 由服务器上的定时任务生成，换的时候不响，不调用 AI。
- 定时任务每次把今天和明天两期一起放进卡里，手机到零点自己换，不用等同步。

先给运行脚本的 Python 安装 Pillow，用它缩小图片。下面以 Linux 虚拟环境为例，在仓库根目录执行。

```sh
python3 -m venv .work/news-venv
. .work/news-venv/bin/activate
python3 -m pip install Pillow
dlc/news/daily_news.sh                                      # 先手动跑一次，看看效果
# 每天早上 7 点 05 分生成今天和明天两期（crontab -e）：
# 5 7 * * * PATH=/path/to/glintcore/.work/news-venv/bin:/usr/local/bin:/usr/bin:/bin /path/to/glintcore/dlc/news/daily_news.sh >> /path/to/glintcore/.work/daily-news.log 2>&1
```
