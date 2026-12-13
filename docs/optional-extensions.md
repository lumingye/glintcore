# 可选扩展：单词卡、每日小知识、音乐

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

## 音乐（`GLINT_DLC=music`）

AI 建歌单，手机上的 Glint 自己放：后台播放，通知栏和锁屏有播放卡，app 里有「音乐」页（歌单、能拖的进度条、同步歌词），还有一个「Glint 音乐」小组件（时间自己走，进度条只在亮屏放歌时每秒推一次）。

**分成两块，第二块可以整块拿掉：**

- `server/core/music.mjs`：通用部分。记哪些歌单是经 Glint 建的、每次改动记一笔、能撤销、重复的歌跳过。**只改经 Glint 建的歌单**，别的歌单一律不碰。手机只认「一首歌的 id」和「一个能放的地址」。
- `server/core/music-netease.mjs`：网易云音乐来源。⚠️ 用的是网易云网页版的**非官方接口**，网易云改了规则就可能失灵；**上架应用商店的版本不应带这一块**（设 `GLINT_MUSIC_SOURCE=none` 或删掉这个文件）。

**启用：**

```bash
# 凭证只放在一个 600 权限的文件里，不写进代码、不进 git
install -m 600 /dev/null /path/to/netease.env
echo 'NETEASE_MUSIC_U=<网易云网页版登录后 Cookie 里的 MUSIC_U>' > /path/to/netease.env

GLINT_DLC=music \
GLINT_MUSIC_NETEASE_ENV=/path/to/netease.env \
GLINT_MUSIC_NETEASE_REAL_IP=<一个国内 IP，服务器在国外时才需要> \
npm start
```

| 变量 | 作用 |
|---|---|
| `GLINT_MUSIC_NETEASE_ENV` | 凭证文件。不设也能用，只是会员歌放不了、不能建歌单 |
| `GLINT_MUSIC_NETEASE_REAL_IP` | 服务器在国外时，网易云不给歌；请求里带上这个国内 IP（yt-dlp 等工具的通行做法） |
| `GLINT_MUSIC_NETEASE_PUBLIC` | `true` 时 AI 建的歌单是公开的；默认私密，只有账号主人看得到 |
| `GLINT_MUSIC_SOURCE` | `none`：不加载任何来源 |

**接口**（手机的钥匙只能读；写要 `content.write`）：

| 方法 | 地址 | 作用 |
|---|---|---|
| GET | `/api/music/lists` | 经 Glint 建的歌单 |
| GET | `/api/music/lists/<id>` | 歌单里的歌 |
| POST | `/api/music/lists` | 建歌单 `{name, tracks?: ["netease:123", …]}` |
| POST | `/api/music/lists/<id>` | 改歌单 `{add?: […], remove?: […], name?}`；已经在的歌跳过 |
| DELETE | `/api/music/lists/<id>` | 删歌单（能撤销：会按原来的歌重建） |
| GET | `/api/music/ledger` | 改动记录 |
| POST | `/api/music/undo` | 撤销最近一笔，或 `{entryId}` 指定一笔 |
| GET | `/api/music/search?q=` | 搜歌 |
| GET | `/api/music/stream/<歌 id>` | 现在能放的地址 `{url, expiresAt}`；放不了时带 `reason`：`vip` / `login` / `unavailable` |
| GET | `/api/music/lyric/<歌 id>` | 歌词 `{lrc, tlrc}` |
| POST | `/api/music/next` | 塞一首「下一首」`{track, note?}`：手机放歌时每 30 秒来取，插到正在放的这首后面，放到时显示「{助手名} 点的」和那句话 |
| GET | `/api/music/next` | 塞过的歌、到没到手机上（手机的钥匙取到的是还没送到的） |
| DELETE | `/api/music/next/<id>` | 手机还没取走前撤回 |
| GET | `/api/music/plays?limit=` | 用户在 Glint 里放过的歌：放完 / 跳过 / 停下、听了多久、是不是 AI 塞的（用户关了「AI 能看播放历史」时返回 403） |
| DELETE | `/api/music/plays` | 清空播放历史（只有手机的钥匙可以） |
| GET | `/api/music/prefs` | 用户给音乐设的开关（手机的钥匙和带 `content.write` 的钥匙都能读，AI 好知道自己被允许做什么） |
| POST | `/api/music/prefs` | 改开关，只传要改的 `{tell: true}`，值必须是 true / false；只有手机的钥匙可以 |

**AI 怎么用**（`$CORE` 是 Core 地址，`$KEY` 是带 `content.write` 的钥匙）：

```bash
# 搜歌，拿到 "netease:<数字>" 这样的 id
curl -s -H "Authorization: Bearer $KEY" "$CORE/api/music/search?q=Clair%20de%20Lune"
# 建歌单，顺手放几首
curl -s -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"name":"下雪那天","tracks":["netease:123","netease:456"]}' "$CORE/api/music/lists"
# 偷偷塞一首下一首
curl -s -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"track":"netease:789","note":"外面下雪了"}' "$CORE/api/music/next"
# 看最近听了什么
curl -s -H "Authorization: Bearer $KEY" "$CORE/api/music/plays?limit=20"
```

**用户的开关**：音乐是用户自己的，AI 能拿它做什么由用户定，**由 Core 执行**，不是靠 AI 自觉。开关在 app 音乐页右上角的齿轮里，`GET /api/music/prefs` 能读到：

| 开关 | 默认 | 关掉以后 |
|---|---|---|
| `recordPlays` | 开 | 手机报上来的播放记录照样回执（手机会清掉），但服务器不存 |
| `agentSeesPlays` | 开 | AI 读 `GET /api/music/plays` 得到 403 |
| `tell` | 关 | 开着才在 AI 的信箱留「在听什么」；手机报播放时带的 `tell` 字段已不再起作用 |
| `agentCanQueue` | 开 | AI 的 `POST /api/music/next` 得到 403（手机取歌不受影响） |
| `agentCanEditLists` | 开 | AI 建、改、删歌单和撤销都得到 403 |

被开关挡住时返回 `403 {error, reason: "user_off"}`。看到这个就是用户不想让你做这件事：别换个办法绕，也不用反复试，想做的话直接跟用户说。手机自己的钥匙不受这些开关限制。

**播放历史**：手机每放完或切走一首就记一笔（不到 3 秒的不算，断网先存手机里），只存歌名、歌手、听了多久。AI 想看再看，不会推给它。「放完告诉{助手名}」（`tell`，默认关）打开后，每首还会在 AI 的信箱（`/api/agent/inbox`，`kind: music`）留一条。用户可以随时在齿轮里清空历史。

**手机这边**：服务器没开音乐时，app 里不出现「音乐」页；「Glint 音乐」小组件放上去只会显示「还没在放歌」。手机只认「一首歌的 id」和 Core 给的播放地址，凭证从不到手机上；封面经 app 自己转一手，只放行网易云的图片域名（`MainActivity.kt` 里 `music.126.net` 那一行，换来源时改它）。

参考了三个 MIT 项目，见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。
