中文 | [English](README.en.md)

<h1 align="center">
  <img src="docs/images/hero.svg" width="100%" alt="GlintCore（光隙核心）：让你的 AI 在手机桌面上留下东西。自托管的安卓桌面小组件系统。">
</h1>

**让你的 AI 在手机桌面上留下东西。**

早上解锁手机，桌面上已经换好了一张今天的小知识。昨晚背过的单词，今天换成了你最容易忘的那几个。
你在小组件上勾掉一件待办，在小画板上画一笔；手机同步后，接好信箱的 AI 下次跟你说话时就能读到。
它不用被叫醒，也不用你打开任何 app。它只是一直在那儿。

GlintCore 是一套**自托管**的桌面小组件系统：
你的 AI 在你自己的服务器上放「卡片」，手机桌面上的小组件把卡片画出来。
卡片能点、能翻面、能编辑，人在手机上做的事情会传回去，AI 读得到。

目前**只有安卓版**。
服务器这边叫做 **Core**；手机上的 app 和桌面小组件也叫 GlintCore。

<p align="center"><img src="docs/images/cards-preview.png" width="100%" alt="自带的卡片：待办、单词卡、每日小知识（照片面和文字面）"></p>

<p align="center"><img src="docs/images/app-screens.png" width="100%" alt="手机 app：配对、小组件列表、给小组件选卡"></p>

<sub>示例图用示例数据生成：卡片由 app 自带的卡片运行脚本（`glint.js`）按 340×180 dp 的小组件尺寸画出，app 界面是打包进 APK 的同一份管理端界面（`android/phone-ui`），都在桌面浏览器里渲染，不是真机桌面截图。</sub>

---

## 目录

- [它和别的桌面小组件有什么不一样](#它和别的桌面小组件有什么不一样)
- [部署之前：你需要什么](#部署之前你需要什么)
- [第一次上手](#第一次上手)
  - [1. 启动服务器](#1-启动服务器)
  - [2. 让手机能连上](#2-让手机能连上)
  - [3. 装 app，配对](#3-装-app配对)
  - [4. 把小组件放到桌面](#4-把小组件放到桌面)
  - [5. 校准屏幕（第一次一定要做）](#5-校准屏幕第一次一定要做)
  - [6. 放第一张卡](#6-放第一张卡)
- [自带的示例卡片](#自带的示例卡片)
- [可选扩展：单词卡、每日小知识和音乐](#可选扩展单词卡每日小知识和音乐)
- [你可以拿它做什么](#你可以拿它做什么)
- [它们怎么串起来](#它们怎么串起来)
- [让 AI 来放卡片](#让-ai-来放卡片)
- [隐私和安全](#隐私和安全)
- [文件在哪](#文件在哪)
- [常见问题](#常见问题)
- [参考与致谢](#参考与致谢)
- [许可](#许可)

---

## 它和别的桌面小组件有什么不一样

**app 只是媒介，内容可以一直长下去。**

别的小组件工具，一个小组件就是一个写好的功能：天气就是天气，待办就是待办，想要新东西就得等开发者更新 app。
GlintCore 反过来：小组件里显示什么，由放卡片的人决定。卡片就是一小份网页，今天是待办，明天是一个小画板，后天可以是 AI 给你写的一封信、一个小游戏、一张只在你生日那天出现的贺卡。
**app 一行都不用改。**

- **持续迭代**：卡片随时可以换新版，手机自己拉下来、自己重画。AI 可以一点点改进它给你做的东西。
- **数据在你手里**：服务器是你自己的，卡片和编辑记录由你自己的 Core 保存，手机保留本地副本。你可以决定给哪个 AI 开钥匙。
- **日常同步不用调用模型**：你在手机上做了什么，会记进「给 AI 的信箱」，等你下次跟它说话时它顺手读。定时更新的卡片由服务器上的脚本生成，不调用 AI。
- **没网也能用**：已经下载并画好的卡可以在本机翻面、打勾。点击先排队，联网后再传给 Core；新卡和远端修改也在同步后到达。

| 常见情况 | GlintCore | 实际是什么样 |
|---|---|---|
| 内容放在开发者的服务器上 | 自己部署，服务器是你自己的 | 云服务器、家里的电脑、先在自己电脑上试，三种都行 |
| AI 做的东西要自己搬到桌面上 | AI 直接把卡放到桌面上 | AI 放卡、指定放在几号小组件，全程不用你碰代码 |
| 小组件的功能跟着 app 更新走 | 卡片带版本，你的操作 AI 读得回来 | 你说一句「这里改改」，几分钟后同一张卡就出了新版，你在上面按过的、写过的都还在 |

---

## 部署之前：你需要什么

只想试放一张卡？准备 Node.js 和 Python 3，就能先在自己的电脑上跑通。想把它看到手机桌面上，再准备安卓手机和它能访问的 HTTPS 地址。

| 准备什么 | 什么时候用 |
|---|---|
| Node.js（推荐 24）、npm | 与本仓库 CI 一致。Core 使用 Node 内置 SQLite，启动和运行服务端测试均可跳过 `npm install`。可先执行 `node -e "require('node:sqlite')"` 检查当前 Node。 |
| Python 3、curl | 命令行示例用 Python 脚本放卡、用 curl 检查服务和申请配对码。下面的命令按 Bash / sh 编写。 |
| 能持续运行的主机 | 初次试用可用自己的电脑。长期同步时，运行 Core 的云服务器、家用电脑或 NAS 要保持开机，数据目录要可写并持久保存。 |
| 安卓手机、HTTPS 地址 | Android 10 起可安装，部分按钮布局和动画需要 Android 12 或更高。手机和远程 AI 各自都要能访问发给它的地址。目前没有苹果版。 |
| 支持 HTTP 或 MCP 的 AI | 可选。手动放卡、校准和点击都可以先独立试。MCP 是 AI 客户端调用 Core 工具的一种接口。 |

**版本要求**

- **Node.js 22.13 或更高**（推荐 24，与 CI 一致）。Core 用的是 Node 内置的 `node:sqlite`，22.12 及更早的版本没有它，启动会报 `No such built-in module: node:sqlite`。22.x 上能跑，但会打印一行 SQLite 是实验功能的提示，不影响使用。`package.json` 里写的 `>=22.5` 偏低，22.5–22.12 需要额外加 `--experimental-sqlite` 参数。
- **Python 3.9 或更高**可以覆盖仓库里全部脚本：放卡用的 `cards/tools/card.py` 3.6 起就能用，单词卡和每日小知识的脚本要 3.7，Claude Code 信箱钩子设了 `GLINT_TZ` 时要 3.9。每日小知识另外需要 Pillow。
- **Windows**：Core 本身可以跑，仓库带了 PowerShell 启动脚本 `scripts/start-windows.ps1`（相当于 `npm start`，默认数据目录 `.work\data`）。但 README 里的 `curl`、`$(cat ...)`、`${GLINT_CORE_DATA_DIR:-...}` 这些写法是 Bash 的，在 Windows 上建议用 Git Bash 或 WSL 照抄。

<!-- TODO: Windows 上还没实测过整套流程；测过之后可以删掉上面「建议用 Git Bash 或 WSL」或改成实测结论。 -->

作者的单人日常环境用 1 核即可运行，服务内存约 25 MB；这是参考值。磁盘可从几十 MB 起步，图片、声音、历史记录和备份会持续占用空间。

---

## 第一次上手

按顺序做完这 6 步，桌面上就会出现第一张能打勾的待办卡。如果只想先确认服务器能放卡，做完第 1 步就可以暂停。

<p align="center"><img src="docs/images/steps.svg" width="100%" alt="第一次上手的六步：1 启动 Core，2 让手机连得上，3 装 app 配对，4 放到桌面，5 校准屏幕，6 放第一张卡。只想先试放卡，做完第 1 步就够。"></p>

### 1. 启动服务器

首次下载按下面三行操作。已经有代码的话，只需在仓库根目录执行最后一行：

```sh
git clone https://github.com/lumingye/glintcore.git
cd glintcore
npm start
```

保持这个终端运行，另开终端执行：

```sh
curl -fsS http://127.0.0.1:4317/api/health
```

看到 `"ok":true` 就能继续。要跑服务端测试，在仓库根目录执行 `npm test`。

第一次启动时，Core 在数据目录创建数据库和管理员钥匙 `owner-token.txt`。后续命令在仓库根目录执行。默认数据目录是 `.work/data`；使用 systemd 示例时是 `/var/lib/glint-core`。在有权读取该目录的管理终端执行 `export GLINT_CORE_DATA_DIR=/var/lib/glint-core`，后面的配对和放卡命令就会使用同一实例。管理员钥匙只留在服务端。

| 变量 | 作用 | 默认 |
|---|---|---|
| `GLINT_CORE_DATA_DIR` | 数据库、钥匙和上传素材所在目录 | 仓库的 `.work/data` |
| `GLINT_CORE_PORT` | Core 的 HTTP 端口 | `4317` |
| `GLINT_TZ` | 提醒的默认时区，例如 `Asia/Shanghai` | 系统时区 |
| `GLINT_DLC` | 设为 `study` 启用单词卡和学习接口 | 关闭 |
| `GLINT_CORE_HOST` / `GLINT_CORE_ALLOW_EXTERNAL` | 仅在明确需要监听其他网卡时配置 | 仅监听本机 |

`.env.example` 只是配置示例，**Core 不会自动读取 `.env` 文件**：`npm start` 就是 `node server/index.mjs`，只看进程环境变量。所以光复制一份 `.env` 不会生效，要在 shell 里 `export`（或者像 `GLINT_DLC=study npm start` 这样写在命令前面），或者写进 systemd 的服务配置，然后重启 Core。

想先只在电脑上确认能放卡（可以暂时不接手机），保持 Core 运行，另开终端，在同一仓库根目录执行：

```sh
python3 -I cards/tools/card.py put cards/hello
curl -fsS -H "Authorization: Bearer $(cat "${GLINT_CORE_DATA_DIR:-.work/data}/owner-token.txt")" \
  http://127.0.0.1:4317/api/screen/current
```

（`python3 -I` 里的 `-I` 是 Python 的隔离模式，请保留。）第一次放卡会打印「已放上 hello」，响应的 `cards` 数组中应有 `"id":"hello"`。这一步验证了服务端能保存并列出卡片。想看实际桌面画面时，再做下面的第 2 步。

### 2. 让手机能连上

手机要连的是 **HTTPS** 地址。选一种方式，然后在**手机浏览器**打开 `https://你的地址/api/health`，应看到 `"ok":true`。电脑本机能打开而手机打不开时，先检查 HTTPS 证书、域名或隧道连通性。手机上的 `127.0.0.1` 指手机自己。

| 你现在想做什么 | 选哪种 | 怎么判断走通了 |
|---|---|---|
| 手机在外面也能用，或让云端 AI 连接 | 云服务器＋域名（推荐长期使用） | 手机浏览器能打开自己域名的 `/api/health` |
| Core 放在家里，手机也要连 | 家用电脑或 NAS＋隧道 | 手机通过隧道地址能打开同一个健康检查 |
| 先看看能不能放一张卡 | 只在电脑上试（见上面第 1 步） | 本机接口返回刚放的卡片 ID，全程可跳过手机配对和校准 |

**云服务器＋域名（推荐）** 概要：在服务器上取本仓库的代码，先按第 1 步确认本机健康检查成功；准备一个指向服务器的域名及对应的 TLS 证书；可用 systemd 接管 Core，再用 nginx 在 443 提供 HTTPS，反向代理到同机的 `127.0.0.1:4317`。app 配对时填写域名根地址。完整命令、服务账号、配置示例和检查步骤见 [部署说明](docs/deploy-options.md#方式一云服务器域名推荐)。仓库里还有 [systemd 示例](deploy/glint-core.service.example)、[nginx 示例](deploy/nginx.example.conf) 和 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。

**家里的电脑或 NAS＋隧道** 概要：在运行 Core 的同一台机器上启动隧道，目标填 `http://127.0.0.1:4317`。先确认本机健康检查通过。可用 [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) 做公网 HTTPS 临时试连，或用 [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) 只给自己网络中的设备使用。家里的机器休眠、断电或隧道离线时，同步会暂停；已缓存的卡仍可在手机上使用。命令和注意点见 [部署说明](docs/deploy-options.md#方式二家里的电脑或-nas隧道)。

### 3. 装 app，配对

1. 安装 app。到仓库的 [Releases](https://github.com/lumingye/glintcore/releases) 下载最新的 `glintcore-v版本号.apk`，装到手机上。以后出新版，下载新的直接覆盖安装，卡片和配对都还在。手机第一次装 APK 时，系统会提示「出于安全考虑，已禁止安装此来源的应用」，按提示进「设置」，给你用来打开 APK 的那个 app（浏览器或文件管理）打开「允许安装未知应用」，再返回安装。

   **认准正版**：正式包都用同一把钥匙签名，证书的 SHA-256 指纹是

       9A:6F:7E:F9:2A:31:B7:8A:6E:09:BD:04:52:42:53:72:36:B1:82:38:86:E7:60:78:50:59:A8:12:36:46:69:39

   别人改过再打的包签名一定对不上。想核对的话，电脑上用 Android SDK 的 `apksigner verify --print-certs glintcore-v版本号.apk` 看一眼。

   也可以自己编译：用 JDK 17、Android SDK 34 和 Node.js 24 在 `android/` 目录运行 `./gradlew assembleDebug`，产物在 `app/build/outputs/apk/debug/app-debug.apk`。自己编译的包签名跟正式包不一样，两者不能互相覆盖安装。仓库的 `check` 工作流每次也会打一个这样的调试包，在那次运行的 Artifacts 里，保留 14 天。
2. 在服务器上生成一个 6 位配对码（10 分钟内有效，只能用一次）：

    ```sh
    curl -X POST -H "Authorization: Bearer $(cat "${GLINT_CORE_DATA_DIR:-.work/data}/owner-token.txt")" \
         http://127.0.0.1:4317/api/screen/pair-codes
    ```

    如果 Core 是用 systemd 示例跑在 `/var/lib/glint-core` 的，先在这个终端执行 `export GLINT_CORE_DATA_DIR=/var/lib/glint-core`，否则会读不到那把管理员钥匙。
3. 打开 app，填 HTTPS 根地址（例如 `https://glint.example.com`）和刚生成的 6 位码。app 只接受 `https://` 开头的地址（填 `http://` 或局域网 IP 会提示「网址要以 https:// 开头」），证书也要是手机系统信任的，自签证书不行。手机拿到独立设备凭据，用来取卡、同步本机编辑、上报小组件与点击。配对码用过或过期就重新生成。

### 4. 把小组件放到桌面

回到手机桌面，长按空白处或者双指捏合，找到「GlintCore」拖出来，拉成你想要的大小。可以放好几个，每个会自动编号。

### 5. 校准屏幕（第一次一定要做）

有的手机桌面告诉 app 的小组件尺寸跟实际不一样。尺寸报错了，画面会被缩小，边上留出空白条，字也会偏小。

<p align="center"><img src="docs/images/calibrate.png" width="70%" alt="校准卡：四边刻度贴着小组件边缘，虚线圆是正圆"></p>

1. 放校准卡：

    ```sh
    python3 -I cards/tools/card.py put cards/calibrate
    ```

2. 在 app 的「小组件」页点这个编号，选「我管」和「屏幕校准」，再点「确定」。刚放的卡还没出现时，可到「设置 → 调试」点「马上同步」。
3. 看小组件：
   - 黑框的四条边都贴着小组件边缘，虚线圆是正圆：不用改，跳过。
   - **左右两边有空白**：宽度报小了。到「设置 → 调试 → 尺寸校准」，把「宽」的系数调大一点（比如 1.0 → 1.05），保存并重画。
   - **上下两边有空白**：同样，把「高」的系数调大。
   - 要是刻度被切掉了，就往小调。
4. 重复到四边都贴合为止。卡片正中的数字是它这次是按多大画的，调的时候可以对照。

系数对这台手机上的所有小组件都生效，调一次就够了。换桌面启动器以后再看一眼。

### 6. 放第一张卡

```sh
python3 -I cards/tools/card.py put cards/todo
```

回到 app，点刚才校准的那个小组件，把「屏幕校准」换成「待办」并点「确定」。试着勾掉一项，再点「编辑」加一条；能在桌面看到改动，就走完了第一张卡的流程。

已有自己的 HTML 文件时，可以用 `python3 -I cards/tools/card.py put my-card.html --title 你好 --silent`。文件名（去掉 `.html`）或文件夹名就是卡片 ID，只能用 1–64 个英文字母、数字、下划线或短横线；显示标题可以用中文。带素材时传整个卡片文件夹：`index.html` 是主页面，其他 `.html` 是附页，图片（只收 PNG、JPEG、WebP，GIF 不收）、声音和字体一同上传。同 ID 重发会升版，主页面、附页和素材清单整套替换，卡片数据单独保存。

`card.py put` 默认连 `http://127.0.0.1:4317`。从其他机器放卡时，设置 `GLINT_CORE_URL` 为可达的 HTTPS 根地址，给 `GLINT_CORE_TOKEN` 配一把独立的 AI 钥匙。`events` 和 `study` 子命令直接读本地 SQLite，需要在有数据目录的主机上运行。

---

## 自带的示例卡片

都在 `cards/` 里，拿去就能用，也可以照着改。

- **屏幕校准**（`cards/calibrate`）：四边刻度加正中的尺寸。第一次装好先放它，见上面「校准屏幕」。
- **你好**（`cards/hello`）：最简单的互动示例，两面、翻面按钮、一个会记住的开关、一个链接。自己写卡可以从它抄起。
- **待办**（`cards/todo`）：在小组件上直接打勾；点「编辑」弹出小窗，加事情、改字。AI 也能往里加。
- **小画板**（`cards/sketch`）：在桌面上弹出的小窗里随手画，画完就贴在小组件上。AI 能把这张画拿回去看。
- **1×1 小卡**（`cards/mini-*`）：一个格子大小的小组件也能放卡。四个例子：一个按钮（`mini-button`）、点一下加一的计数（`mini-count`）、一只会动的小宠物（`mini-pet`）、一个字加一句话（`mini-word`）。

英文版的示例卡在 `cards/en/`。

<p align="center"><img src="docs/images/real-device.png" width="80%" alt="真机截图：左边是桌面上的小画板和待办小组件，右边是点「画」弹出的画板"></p>
<p align="center"><sub>真机截图。左：桌面上的小画板和待办；右：点「画」弹出的画板。</sub></p>

卡片都是网页。普通卡、按日期换的卡、定时卡、学习卡的识别方式和规则不一样，详见 [卡片类型和实测上限](docs/cards-and-limits.md#不同类型的卡规则不一样)。

---

## 可选扩展：单词卡、每日小知识和音乐

第一次试用可以先跳过，走通上面的「第一次上手」再说。下面几项都要在 Core 已经启动之后再配置。

- **单词卡**（`dlc/study`）：小组件上一个一个背单词，按「忘了 / 模糊 / 记得」打分，遗忘曲线排下次什么时候再出现。启用时用 `GLINT_DLC=study` 重启 Core，再用脚本导入词表、每天换卡。装了 [Piper](https://github.com/rhasspy/piper) 就能给每个词配音（离线）。
- **音乐**（代码在 `server/core/music*.mjs`）：AI 给你建歌单，Glint 自己放（后台播放、通知栏和锁屏的播放卡、带进度条的「正在播放」小组件、同步滚动的歌词），还能悄悄塞一首「下一首」、看你最近听了什么。启用时用 `GLINT_DLC=music` 重启 Core。歌从哪来是一个可以整块拿掉的「来源」，目前只有网易云音乐（非官方接口，凭证只放在服务器上）。
- **每日小知识**（`dlc/news`）：每天零点自动换一期（今天的推荐条目、历史上的今天、每日一图），内容来自维基百科（默认中文，自动转简体）。由服务器上的定时任务生成，换的时候不响，不调用 AI。

单词卡和每日小知识只是简单的示例，演示学习库和定时推送可以怎么用。实际使用请根据自己的需求，让机自行编排调整（学什么、怎么复习、推什么、几点推）。不需要的话可以不开（单词卡默认关闭，每日小知识不配定时任务就不会跑），也可以自行剥离。

完整的启用命令、crontab 示例和注意点见 [可选扩展说明](docs/optional-extensions.md)。

---

## 你可以拿它做什么

卡片能做到的事情（每一项都实测过）：

| 能力 | 说明 |
|---|---|
| 样子随便定 | 卡片是网页，字体、颜色、背景、圆角都由你定；跟着小组件的大小重新排版 |
| 透明、异形 | 可以不铺底色，用透明图片做出任意形状 |
| 能点、能翻面 | 一张卡最多 24 面，每面最多 12 个能点的地方；点了什么都会传回服务器 |
| 小组件上直接操作 | 打勾、翻面、开关，不用打开 app |
| 弹窗编辑 | 打字、画画，在桌面上弹出的小窗里做；能上下滑的长文也放这里 |
| 双向 | 人改的字、画的画传回服务器，AI 能读；AI 也能往里写。AI 写入要带上刚读到的数据版本；期间手机有新编辑时，Core 会提示冲突，AI 需要重读再改 |
| 声音 | 卡片出现时、点按钮时响；静音、震动、勿扰模式下不响 |
| 小动画 | 卡片里一小块循环播放，最多 48 帧，背景可以透明（由网页截成帧，不是 GIF）；帧太大会自动缩小，不会卡死 |
| 各种尺寸 | 从 1×1 的一个格子到整屏，卡片跟着小组件的大小重新排版 |
| 多种语言 | app 界面有英文、简体中文、繁体中文、日文、韩文、德文、法文、西班牙文，默认跟着系统，也能在设置里改 |
| 定时 | 提前放好，几点出现、几点消失 |
| 多个小组件 | 每个小组件有编号，每个可以选「AI 管 / 我管 / 一起管」 |
| 更新提醒 | AI 放了新东西叮一声，通知栏也可以提醒；都能关，夜里默认不响；AI 放惊喜时可以选静悄悄地放 |
| 给 AI 的信箱 | 你改了什么、到点该说什么，记给 AI，不叫醒它 |
| 按时提醒 | 绑在某个小组件上，每条都能单独开关 |

一些可以试的方向：倒计时、纪念日、一封定时出现的信、桌面宠物、每周回顾、只有你们俩懂的小游戏。

截图卡、网页状态卡、一次性卡（拆礼物、刮刮卡、只能看一遍的信）这类路子是通的，但还没有做成示例。说明和实测上限见 [卡片类型和实测上限](docs/cards-and-limits.md#还没做成示例但照现有的功能就能做的)。

---

## 它们怎么串起来

<p align="center"><img src="docs/images/how-it-works.svg" width="100%" alt="写卡片的人（你自己或你的 AI）把卡片放到 Core（你的服务器），手机上的 GlintCore（安卓 app 和桌面小组件）同步并把卡片画出来；点击、打勾、编辑、画画会传回 Core，记进给 AI 的信箱，AI 下次回复你时顺手读。"></p>

<details>
<summary>文字版流程图</summary>

```
写卡片的人（你自己，或者你的 AI）
      │  放卡、改卡里的数据、指定哪个小组件放哪张、设提醒
      ▼
    Core（你的服务器，存一切）
      │  手机定期同步，也会在到点或操作后尝试更新
      ▼
  GlintCore（安卓 app ＋ 桌面小组件）
      │  在后台把卡片网页画成图，贴到小组件上
      │  点击、打勾、编辑、画画 → 传回 Core
      ▼
    Core 把变化记进「给 AI 的信箱」，AI 下次回复你时顺手读
```

</details>

手机自己画图，不用服务器开浏览器截图，所以服务器很轻。

---

## 让 AI 来放卡片

1. **给 AI 单独开一把钥匙**，只给它需要的权限：

    ```sh
    curl -X POST -H "Authorization: Bearer $(cat "${GLINT_CORE_DATA_DIR:-.work/data}/owner-token.txt")" \
         -H "content-type: application/json" \
         -d '{"name":"my-agent","scopes":["read","content.write"]}' \
         http://127.0.0.1:4317/api/credentials
    ```

   `read` 用于读卡和查信，`content.write` 用于放卡、改卡片数据和标记已读。上传图片、字体或声音还需要 `asset.write`；启用单词卡并需要写学习数据时再加 `study.write`。把接口返回的 `token` 配给 AI。全部权限见 [docs/SECURITY.md](docs/SECURITY.md)。

2. **接上**：看你的 AI 在哪儿跑。

   | AI 在哪儿 | 怎么接 | 信箱怎么读 |
   |---|---|---|
   | 和 Core 在同一台机器、能跑命令（Claude Code、Codex 等） | 用本机地址连接 Core。`card.py put` 通过 HTTP 上传素材，再调用本机 MCP 放卡 | Claude Code：用下面的钩子，自动带进来。别的：在它的说明文件里写「开始前先读信箱」，让它自己去读 |
   | Claude Code 的 `-p`（脚本、定时任务里调用） | 同上 | 钩子照样会跑。用 `GLINT_INBOX_WHERE=dir:` 认文件夹，别让后台任务把聊天的信拿走 |
   | 支持 MCP、能设请求头的客户端 | MCP 地址：你的 HTTPS 域名加 `/mcp`，请求头带 `Authorization: Bearer <钥匙>` | 调工具 `agent_inbox` |
   | 支持自定义远程 MCP、但不能设请求头的客户端 | 把连接器地址填成 `https://你的域名/mcp/k/<钥匙>` | 同上；在项目说明里写一句「回复前先看一眼信箱」 |

   客户端必须能访问这个地址。带钥匙的链接本身就是密码：只放第 1 步开的那种**有限权限的钥匙**（管理员钥匙会被拒绝），别分享出去；反向代理最好别把这个路径记进访问日志（nginx 里给 `/mcp/k/` 单独写一段 `access_log off;`）。不用了就把那把钥匙作废。

   MCP 一连上只列 8 个常用工具，其余的（提醒、历史、素材、学习等）收在 `advanced` 后面：不带参数先列出这把钥匙能做什么、每个工具的名字和一句话，要用哪个再 `describe` 看参数。

3. **信箱**：你在手机上做了什么、到点该说什么，都记进「给 AI 的信箱」，等 AI 下次回复你时顺手读，不会在你没说话时把它叫起来。想让 AI 自己醒过来，可以自己接（Core 不带这个功能）。信箱消息由钩子注入 AI 的上下文；想要阅后即焚，需要按自己的 AI 客户端自己补。客户端没有钩子的，要让 AI 自己去读（调 `agent_inbox`，见上表）。用 Claude Code 的话，把 `tools/agent-hooks/claude-code-inbox-hook.py` 设成 `UserPromptSubmit` 钩子；给钩子设置 `GLINT_CORE_TOKEN_FILE` 指向独立 AI 钥匙文件，远程连接另设 `GLINT_CORE_URL`。提醒也可以跟着卡片走。

   叫醒任务怎么省钱、钩子的筛选变量（`GLINT_INBOX_WHERE`、`GLINT_INBOX_FILTER`）、配置例子，以及 `rules` / `screen_rule_set` 的用法，见 [AI 信箱和钩子](docs/ai-inbox.md)。

4. **告诉 AI 卡片怎么写**：把 `docs/CORE.md` 里「卡片怎么写」那节给它看就行。最基本的规则只有两条：用 `glint.states` 列出有几面，用 `data-action` 和 `data-goto` 写点了去哪一面。

接口一览、全部写法、上限，都在 [docs/CORE.md](docs/CORE.md)。


### 调用要花多少 token

一位测试者用 MCP 实际放卡、改卡时记下的量。是按请求和返回的字符数折算的**估算**，不是用分词器数的，只看个大概：

| 操作 | 大约多少 token（不含卡片网页本身） |
|---|---|
| 新建一张卡 / 改一张卡 | 100–130 |
| 指定放到几号小组件 | 90–110 |
| 写一次卡片数据 | 70–90 |
| 读一次卡片数据 | 80–100 |
| 看一次全部小组件（6 个） | 350–400 |

- 大头在卡片网页本身：一张约 1000 字的小卡，网页要 300–400 token，所以放一张卡总共四五百 token，八成花在卡面上。
- 看全部小组件最贵，核对时尽量只读那一张卡的数据，别反复拉全表。
- 不常用的工具收在 `advanced` 后面，先只列名字，要用哪个再看参数，不会一次把几十个工具说明全塞进上下文。学习记录也是先挑卡组、再查一小块。

---

## 隐私和安全

- 诊断信息包含 app 版本、Android 接口级别（SDK）和屏幕密度，便于排查显示差异。手机还会同步小组件编号、尺寸、选卡和操作记录。
- app 里的选卡列表（「小组件」页点开某个编号后的「选择显示的卡片」，以及「卡片存储」页）只显示卡片名称和大小，不显示内容；手机桌面会展示卡片内容，编辑弹窗里也能看见数据。
- Core 保存卡片、素材、编辑记录和信箱；手机缓存卡片及待同步操作。接入远程 AI 后，它读取的内容会进入该客户端；使用隧道时，连接也会经过你选的服务。
- 迁移或换机前先备份：`npm run backup` 备份数据库；含图片、字体和音频的卡还需备份素材，可用 `node scripts/backup.mjs --full`。在仓库根目录运行，使用与服务相同的 `GLINT_CORE_DATA_DIR`。[备份说明](docs/DEPLOYMENT.md#备份)


---

## 文件在哪

| 位置 | 是什么 | 详细说明 |
|---|---|---|
| `server/`、`test/`、`package.json` | **Core**：服务器 | [docs/CORE.md](docs/CORE.md) |
| `android/` | **GlintCore**：安卓 app 和桌面小组件 | [android/README.md](android/README.md) |
| `cards/` | 示例卡片，和放卡、做卡的工具 | [cards/README.md](cards/README.md)、[卡片类型和实测上限](docs/cards-and-limits.md) |
| `dlc/` | 可选扩展：单词卡、每日小知识（音乐在 `server/core/music*.mjs`） | [可选扩展说明](docs/optional-extensions.md) |
| `deploy/` | nginx 和 systemd 的配置示例 | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)、[部署说明](docs/deploy-options.md) |
| `tools/agent-hooks/` | Claude Code 读信箱的钩子 | [AI 信箱和钩子](docs/ai-inbox.md) |
| `docs/clients/` | 接 Codex 等别的 AI 的说明 | |

---

## 常见问题

**为什么是安卓 app（APK），不是网页或苹果版？**
手机桌面上的小组件只能由装在手机上的 app 提供，网页放不到桌面上。安卓可以直接装 APK，不用上架应用商店，自己部署的人最方便。苹果的小组件要另写一套，还要开发者账号，现在还没有，欢迎一起做。

**我自己做的前端（app、网页、墨水屏……）能接吗？**
能。Core 只认接口，不管对面是谁。自带的安卓 app 只用到下面这几个接口，照着实现就能接上：

| 做什么 | 接口 |
|---|---|
| 用配对码换一把手机钥匙 | `POST /api/screen/pair` |
| 现在该显示哪些卡 | `GET /api/screen/current` |
| 下载一张卡（网页、弹窗页、图片） | `GET /api/screen/cards/<id>/...` |
| 读写卡片数据（待办、画） | `GET /api/screen/data/<卡片id>`、`POST /api/screen/data` |
| 传回点击 | `POST /api/screen/events` |
| 报告桌面上有哪些小组件 | `POST /api/screen/widgets` |
| 提醒：确认收到、开关 | `POST /api/screen/reminders/ack`、`POST /api/screen/rules/toggle` |

卡片就是普通网页，任何能打开网页的东西都能显示。具体的请求和返回可以对照 `android/app/src/main/java/app/glintcore/screen/CardSync.kt` 和 `server/index.mjs`。

**手机浏览器打不开 `/api/health`？**
电脑本机能打开而手机打不开时，先检查 HTTPS 证书、域名或隧道连通性。手机上的 `127.0.0.1` 指手机自己，不能拿来填进 app。

**刚放的卡还没出现在小组件上？**
到 app 的「设置 → 调试」点「马上同步」。然后再到「小组件」页，给对应编号选上这张卡并点「确定」。

**小组件两边有空白、字也偏小？**
多半是尺寸报错了。第一次使用一定要先做[屏幕校准](#5-校准屏幕第一次一定要做)。

**GitHub Actions 里找不到 APK，或 Artifacts 已经没了？**
附件只保留 14 天。正式包一直在 [Releases](https://github.com/lumingye/glintcore/releases)。想要调试包就自己编译：用 JDK 17、Android SDK 34 和 Node.js 24 在 `android/` 目录运行 `./gradlew assembleDebug`，产物在 `app/build/outputs/apk/debug/app-debug.apk`。

**装新版时提示「应用未安装」或签名冲突？**
签名不一样的包不能互相覆盖：正式包（Releases）、`check` 工作流打的调试包、自己编译的包，三种签名各不相同，调试包每次运行的签名也不一样。换一种就得先卸载旧的再装，卸载后要重新配对。一直用 Releases 里的正式包就不会遇到。

**家里的 Core 突然连不上了？**
机器休眠、断电或隧道离线时，同步会暂停；已经缓存并画好的卡仍可在手机上使用。

**配对或放卡时提示找不到 `owner-token.txt`？**
命令默认读仓库的 `.work/data`。如果 Core 是按 systemd 示例跑的，数据目录是 `/var/lib/glint-core`，需要先 `export GLINT_CORE_DATA_DIR=/var/lib/glint-core`。

---

## 参考与致谢

音乐扩展参考了 [gobly2333/Freq](https://github.com/gobly2333/Freq)、[Rainlxyl/netease-music-mcp-safe](https://github.com/Rainlxyl/netease-music-mcp-safe) 和 [Vael-KY/netease-music-mcp](https://github.com/Vael-KY/netease-music-mcp)（都是 MIT 许可证）。借了什么、原版权声明和许可证原文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## 许可

许可证是 [PolyForm Noncommercial 1.0.0](LICENSE)：个人学习、自己用、做着玩、研究都可以，可以修改，转发时要带上许可证和版权声明。

**允许二传、二改（非商业），转发或修改时请保留许可证并注明出处（附上本仓库链接）。**

**禁止一切形式使用本项目的盈利行为。**
