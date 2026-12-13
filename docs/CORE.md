# Glint Core

把东西放到手机桌面上的自托管服务器。

你（或者你的 AI）在服务器上放一张「卡片」，手机桌面上的小组件就会显示它。卡片能点、能翻页，可以定时出现，也可以带声音、带小动画。服务器跑在你自己的机器上，内容不进别人的云。


## 它由三部分组成

| 部分 | 是什么 | 在哪 |
|---|---|---|
| **Core** | 服务器。存卡片，告诉手机现在该显示什么，记下哪里被点了 | 本仓库 |
| **GlintCore** | 安卓 app，带桌面小组件。自己把卡片画出来，没网也能看、能点 | 仓库里的 `android/` |
| **写卡片的人** | 你自己，或者你的 AI。卡片就是一个网页 | 见下面「写一张卡片」 |

## 能做什么

- **样子随便定**：卡片是网页，字体、颜色、背景图都由你定，不受系统字体限制
- **跟着大小变**：小组件拉大拉小，卡片重新排版，不会被压扁
- **能点**：按钮可以翻页、换面，几十毫秒就换好；点了什么会传回服务器
- **链接**：点一下打开网页
- **透明、异形**：卡片可以不铺底色，用一张透明背景的图当形状
- **定时**：提前放好，写上几点出现、几点消失，手机到点自己换
- **声音**：卡片出现时响一声，或者点按钮时响。手机静音、震动、勿扰时，出现音不响
- **小动画**：卡片里的一小块可以循环动，比如一条在游的鱼
- **能编辑**：卡片可以有自己的数据。待办直接在小组件上打勾；要打字、画画，点一下会在桌面上弹出小窗，不用进 app
- **双向**：人在手机上改的字、画的画会传回服务器，AI 读得到；AI 也能往里写，比如往待办里加一条。谁后改听谁的
- **更新提示音**：AI 放的东西换上桌面时叮一声。可以关，夜里默认不响，AI 放惊喜时也可以选静悄悄地换
- **给 AI 的信箱和提醒**：用户改了什么、到点该提醒什么，都记给 AI，但不叫醒它
- **学习（可选扩展）**：遗忘曲线复习，加一个轻型的学习记忆库（查重、薄弱点、错题）。默认不开，见下面「学习（可选扩展）」
- **多个小组件**：桌面放几个都行，每个显示不同的卡
- **谁来管**：每个小组件可以由 AI 管、由你管，或者一起管（谁后改听谁的）

## 快速开始

需要 Node 22.13 以上。服务器没有任何 npm 依赖，数据库用 Node 自带的 SQLite。

**1. 启动 Core**

    npm test
    npm start

第一次启动会生成一把管理员钥匙：`.work/data/owner-token.txt`（位置可以用 `GLINT_CORE_DATA_DIR` 改）。默认只监听本机 `127.0.0.1:4317`。要让手机连上，需要你自己在前面配一层 HTTPS（比如 nginx 反向代理）。

**2. 装 GlintCore**

在 `android/` 里自己编译 apk（见 [android/README.md](../android/README.md)），装上，然后把小组件拖到桌面。

**3. 配对**

在服务器上生成一个 6 位配对码（10 分钟有效，只能用一次）：

    curl -X POST -H "Authorization: Bearer $(cat .work/data/owner-token.txt)" \
      http://127.0.0.1:4317/api/screen/pair-codes

打开 app，填上你的服务器地址和配对码，点「配对」。手机会拿到一把只读的钥匙，以后自己去取卡片，不用再配。

**4. 放第一张卡**

    curl -X POST -H "Authorization: Bearer <钥匙>" -H "content-type: application/json" \
      http://127.0.0.1:4317/api/screen/cards \
      -d '{"id":"hello","title":"你好","html":"<p style=\"font-size:24px\">你好</p><script>glint.states=[\"main\"]</script>"}'

手机大约 15 分钟内会取到。打开 app 或者点一下小组件，会马上去取。

## 让 AI 来放卡片

看 AI 跑在哪儿，有两种接法：

**AI 和 Core 在同一台机器上**（比如跑在服务器上的 Claude Code）：**不需要 MCP**。它直接调本机的接口 `http://127.0.0.1:4317/api/screen/...` 就行，跟上面的 curl 一样。这样最省事，也不用对外开任何东西。

**AI 不在这台机器上**（网页版聊天、别的电脑）：**用 MCP**。地址是你 HTTPS 域名下的 `POST /mcp`（JSON-RPC 的 `tools/list` 和 `tools/call`）。

不管哪种，都建议给 AI **单独开一把钥匙**，只给它需要的权限，别直接给管理员钥匙：

    curl -X POST -H "Authorization: Bearer $(cat .work/data/owner-token.txt)" -H "content-type: application/json" \
      http://127.0.0.1:4317/api/credentials -d '{"name":"my-agent","scopes":["read","content.write"]}'

钥匙只在这一次返回里出现，之后查不到，自己存好。不要了可以 `DELETE /api/credentials/<id>` 作废。

**接口一览**（HTTP 和 MCP 是同一套功能）：

| 要做的事 | HTTP | MCP 工具 | 需要的权限 |
|---|---|---|---|
| 放卡 / 更新卡 | `POST /api/screen/cards` | `screen_card_put` | content.write |
| 看有哪些卡 | `GET /api/screen/cards` | `screen_card_list` | read |
| 看一张卡（含网页） | `GET /api/screen/cards/<id>` | `screen_card_get` | read |
| 撤下一张卡 | `POST /api/screen/cards/<id>/archive` | `screen_card_archive` | content.write |
| 现在该显示什么 | `GET /api/screen/current` | `screen_current` | read |
| 看点击记录 | `GET /api/screen/events` | `screen_events` | read |
| 看桌面上有哪些小组件 | `GET /api/screen/widgets` | `screen_widgets` | read |
| 指定某个小组件放哪张 | `POST /api/screen/widgets/assign` | `screen_widget_assign` | content.write |
| 读卡片数据（人改的字、画的画） | `GET /api/screen/data/<卡片id>?device=` | `screen_card_data_get` | read |
| 写卡片数据（比如加一条待办） | `POST /api/screen/data` | `screen_card_data_set` | content.write |
| 生成配对码 | `POST /api/screen/pair-codes` | `screen_pair_code` | admin |

卡片要用的图片、字体、声音，先用 `POST /api/assets` 上传（`{name, mimeType, dataBase64}`），拿到资源 id，放卡时写进 `files`：`{"bg.png": "<资源id>"}`。网页里就用 `bg.png` 这个名字引用。

放卡的其他参数：`priority`（越大越靠前），`showFrom` / `showUntil`（毫秒时间戳，定时出现和消失），`silent`（这一版换上桌面时手机不叮，适合惊喜和例行更新），`pages`（卡片附带的其他网页，比如编辑页：`{"edit.html": "<html>…"}`）。同一个 `id` 再放一次就是新的一版，手机会自动换掉旧的。

## 写一张卡片

卡片就是一个网页。手机会自动补上视口设置和运行脚本，你只要写内容。

**1. 有几面**

    <script>glint.states = ['front', 'back'];</script>

手机会把每一面都提前画好。画哪一面时，`<html>` 上会有 `data-state="front"`，用 CSS 控制每一面显示什么：

    .back { display: none; }
    html[data-state=back] .front { display: none; }
    html[data-state=back] .back { display: block; }

最多 24 面。

**2. 能点的东西**

    <span data-action="flip" data-goto="back">翻过来</span>

`data-action` 是这次点击的名字（会传回服务器），`data-goto` 是点了以后换到哪一面。

**3. 链接**

    <a href="https://example.com">去看看</a>

只认 `http://` 和 `https://` 开头的。

**4. 声音**

    <meta name="glint-sound" content="ding.wav">       <!-- 这张卡出现时响一次 -->
    <span data-action="poke" data-sound="pop.wav">戳</span>   <!-- 点了响 -->

声音走媒体音量。出现音在静音、震动、勿扰时不响；屏幕关着时会先等着，你下次用手机时再补（两小时内）。

**5. 小动画**

    <div class="tank" data-anim data-anim-frames="16">
      <div class="fish"></div>   <!-- 用 CSS animation 让它动 -->
    </div>

标了 `data-anim` 的那一块会被截成一帧帧小图轮播。外框要固定不动，动的东西在框里动。帧数默认 12，最多 48（内存不够时手机自己隔帧取）；一圈多长默认取页面里最长的那个 CSS 动画，也可以用 `data-anim-ms` 指定。每一面最多一块。动画只在亮屏、桌面在前台时播。

**6. 跟着大小排版**

小组件有大有小，字号建议用 `clamp(最小, vmin, 最大)`，布局用 flex。可以用 `@media (max-height: 120px)` 给特别小的尺寸单独排。

**7. 卡片自己的数据**

卡片网页里有 `glint.data`，就是这张卡在这台手机上存的数据（一开始是 `null`）。按它来画：

    var items = (glint.data && glint.data.items) || [];

在小组件上直接改一个开关（比如打勾），用 `data-toggle` 写出数据里的路径：

    <li data-toggle="items.0.done">买牛奶</li>

点一下，`items[0].done` 就在真和假之间切换，小组件马上重画。

**8. 弹窗编辑页**

要打字、画画、拖东西，用 `data-edit` 指向卡片附带的一个网页：

    <span data-edit="edit.html">编辑</span>

点了会在桌面上弹出一个小窗，打开 `edit.html`。这个页面是活的，能输入、能画。里面同样读 `glint.data`，改完调用：

    glint.save({ items: [...] });   // 保存、关窗、小组件重画、传给服务器
    glint.close();                  // 不保存，直接关

人在手机上存的数据会传回 Core。AI 先用 `screen_card_data_get` 读取完整对象和 `version`，写入时给 `screen_card_data_set` 传 `expectedVersion`。版本冲突会拒绝覆盖，需重新读取并保留已有内容。`data` 必须是对象；旧客户端误传的 JSON 对象字符串会兼容解析。`screen_card_history` 可读最近 100 次数据快照与改动，读取不会清空信箱。

首次连接 MCP 只显示放卡、小组件、信箱和卡片数据等 8 个常用工具；其余通过 `advanced` 查询与调用，原有权限仍然生效：不带参数先列出这把钥匙能做什么、每个工具的名字和一句话，要用哪个再 `describe` 看参数。旧工具名仍可直接调用，需要全部列出时设置 `GLINT_MCP_TOOLSET=all`。

**9. 透明**

不给 `body` 铺底色，背景就是透明的。用一张透明背景的 PNG 当背景，就能做出异形卡片。

**10. 大小和 1×1**

小组件最小能缩到 1×1。画的时候卡片根上会带尺寸档位，按它换排版：

    html[data-size=mini] .sub { display: none; }   /* mini：约 1×1，宽高都 ≤100dp */
                                                   /* small：一条边 ≤100dp，或宽高都 ≤130dp；其余是 normal */

真实大小在 CSS 变量 `--glint-w`、`--glint-h`（dp）和 `glint.size`（`{w, h, tier}`）里。不认这个属性的旧卡照旧画。

**11. 换卡和打开别的卡**

    <span data-open="todo">待办</span>   <!-- 点一下，在弹窗里整张打开 todo 这张卡（1×1 按钮用这个） -->
    <span data-card="todo">待办</span>   <!-- 点一下，把这个小组件换成 todo（做「菜单卡」用） -->

两种都只能打开手机上现在可显示的卡。弹窗里的卡是活的：点带 `data-goto` 的地方直接翻面。`data-card` 换上的卡，之后 AI 新指定了卡、或者有新到点的卡，照旧会换掉它。点 `data-action` 的按钮会回传给 AI（`screen_events`），什么都不用加就能当「戳一下」用。

示例：`cards/mini-count`（倒数）、`mini-word`（一个字）、`mini-pet`（小动画）、`mini-button`（戳一下 / 打开某张卡），英文版在 `cards/en/`。

## 给 AI 的信箱和提醒

**信箱**：用户在手机上改了小组件（换卡、换管法）或者改了卡里的内容（打勾、写字、画画），Core 记一条给 AI。到点的提醒有话要说，也放这里。

**信箱不叫醒 AI。** 叫醒一次就要多花一次调用的钱。建议 AI 在本来就要回复用户的时候顺手读一下：比如 Claude Code 可以加一个 `UserPromptSubmit` 钩子，用户一发消息就去 `GET /api/agent/inbox` 取没读的，带进这一轮，再 `POST /api/agent/inbox/read` 标成已读。远程的 AI 用 MCP 工具 `agent_inbox`。

**规则**都绑在某个小组件编号上，每条都能单独开关（手机 app 里、或者 AI 用 `screen_rule_set`）：

| 规则 | 做什么 |
|---|---|
| 改动提醒（`kind: change`） | 这个小组件被用户改了，记进信箱。每个小组件默认一条，开着 |
| 按时提醒（`kind: timer`） | 每天几点做一件事：`check: none` 直接提醒；`study` 看今天学没学，没学就提醒用户，学了就把学了什么告诉 AI；`mistakes` 把这周忘掉的整理出来（`study` 和 `mistakes` 要开学习扩展），写进某张卡的数据里（卡片读 `glint.data.mistakes`） |

`toUser: true` 在手机通知栏提醒用户，`toAgent: true` 放进信箱。时间按服务器的 `GLINT_TZ` 时区算（不设就用系统时区）。

## 学习（可选扩展）

学习功能默认不开。启动服务器时加 `GLINT_DLC=study` 才打开（写进 `.env` 或服务的环境变量里）：学习的工具和接口才会出现，提醒里才能用 `check: study` 和 `check: mistakes`，小组件上按「记得 / 忘了」才会记复习。配好的英语单词卡在 [`dlc/study/`](../dlc/study)。

打开以后，学习卡和遗忘曲线由 `study_*` 工具管理。

**一张学习卡对一个卡组。** 卡片里写 `<meta name="glint-study-deck" content="卡组id">`，Core 就知道这张卡管哪个卡组：它带的 `check: study` 只看这个卡组今天学没学，`check: mistakes` 只整理这个卡组的错题。卡组不存在时放卡会被拒绝（404）。不写这一行的卡，检查的是全部卡组。`dlc/study/make_vocab.py` 会自动建卡组、写好这一行。

**冻结卡组**：`study_freeze` 暂停一个卡组，卡不再到期，每张卡记住还剩多久；绑在这个卡组上的「学没学」「错题」提醒也不响。`study_unfreeze` 恢复，每张卡从剩下的时间接着算。

**学习记录**：一个简单的版本，够用就好，想要更多可以自己改（在 `server/core/agent-notes.mjs` 的 `studyMemory`）。原则是先挑卡组、再查一小块，不一口气全读，省 AI 的上下文：

- `study_memory` 不带参数：只列卡组（多少张、今天到期几张、最近什么时候学过、冻没冻）
- 带 `deckId`（id 或名字）和 `view`：
  - `recent`：最近学过的几张，同一张只算一次（`limit`，默认 20）
  - `mistakes`：最近几天按「忘了」最多的几张（`days` 默认 7，`limit` 默认 10），每张附上最近 `recentDays` 天（默认 3）的正确率，看后来学会了没有
  - `schedule`：接下来几天每天到期几张（`days` 默认 7），加上已经过期没复习的
- `study_find`：找跟某句话一样或很像的卡。写新内容之前查一下，不教重复的

用 MCP 的 `study_card_create` 建卡时默认会查重：跟已有的卡几乎一样，就不建，返回那张已有的。

## 上限

手机在后台画卡，用不了显卡，全靠处理器一笔一笔算。写卡片时记住这几条：

- **网页**：最大 512KB（附带的编辑页算在一起）。图片、字体、声音另外上传，单个文件最大 8MB，图片边长不超过 4096 像素。图片只收 PNG、JPEG、WebP，GIF 不收。
- **面数**：最多 24 面；每面最多 12 个能点的地方
- **画的时间**：先给 30 秒载入网页，之后每面加 10 秒，最多 3 分钟。画好第一面就先换上桌面，其他面在后台接着画。到点没画完，画好几面就用几面
- **很贵的效果**：`filter: blur()`、`mix-blend-mode`、`backdrop-filter`、SVG 滤镜（比如噪点），用处理器算非常慢，元素一多就会慢到分钟级。想要这些效果，先在电脑上做成一张图，再放进卡片
- **动画**：每面一块，最多 48 帧。只让动的那一小块标 `data-anim`，不动的背景放在外面，帧小、能放的帧多。帧越大越占内存；整张卡大小的动画，刚换上时会卡十几秒，转两三圈后就顺了

实测参考（2026-12，一台普通安卓手机）：6 面、每面 80 个带渐变和阴影的元素，几秒；12 面、每面 200 个再加模糊和混合，一两分钟；24 面、每面 400 个全开，画不完。

## 小组件编号和「谁来管」

app 会给桌面上每个小组件编一个号（1、2、3……）。每次同步，手机会把这些报给 Core：编号、大小、谁在管、正在显示哪张、停在哪一面。

每个小组件有三种管法，在 app 里切换：

- **AI 管**（默认）：显示 `screen_widget_assign` 指定的那张；没指定就显示最靠前的那张
- **你管**：只显示你在 app 里选的那张，AI 改不了
- **一起管**：你选的和 AI 指定的，谁后改听谁的

你在手机上点「不要这张」的卡，手机会删掉它的文件、以后不再下载，也会报给 Core，AI 就知道别往那张上指。

## 更新提示音

手机同步时，如果有小组件换了内容，会叮一声。以下情况不响：

- 用户在 app 里关掉了
- 夜里 0 点到 8 点（默认开，可以关）
- 手机静音、震动、勿扰
- 那张卡放的时候标了 `silent`
- 新卡自带出现音（只响它自己的）
- 用户自己在手机上点的、改的

## 隐私

- 手机只报上面说的那几样：小组件编号、大小、管法、显示哪张、停在哪面、不要了哪些卡、你点了哪里，以及你在卡片里存的数据（写的字、画的画）
- **不读**手机型号、系统版本这些用不上的信息
- 手机拿到的钥匙只能读卡片、传回点击和它自己存的数据，改不了服务器上的别的内容

## 不做的事

不做托管服务、公开注册、多用户 SaaS、插件市场，也不内置 AI。使用和修改的风险由你自己承担。

许可证：PolyForm Noncommercial 1.0.0，禁止一切形式使用本项目的盈利行为，见 [LICENSE](../LICENSE) 和 README 末尾。
