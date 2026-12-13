# cards：示例卡片和放卡工具

| 东西 | 是什么 |
|---|---|
| `calibrate/` | 屏幕校准卡：四边刻度，正中显示画的尺寸。第一次装好先放它 |
| `hello/` | 最简单的互动示例：两面、翻面按钮、一个存进卡片数据的开关、一个链接。写新卡可以从它抄起 |
| `todo/` | 待办：小组件上直接打勾，点「编辑」弹出小窗加删改 |
| `sketch/` | 小画板：弹出小窗画画，画完显示在小组件上 |
| `mini-count/` `mini-word/` `mini-pet/` `mini-button/` | 1×1 也能放的小卡：倒数天数、一个字、小水母动画、戳一下（或打开某张卡）。数据写法在各自 index.html 开头的注释和 docs/CORE.md「大小和 1×1」 |
| `en/` | 上面几张卡的英文版（文件夹名带 `-en`，卡片 id 也带 `-en`），例如 `card.py put cards/en/hello-en` |
| `tools/card.py` | 放卡和查看的小工具，见下面 |

一个文件夹就是一张卡：`index.html` 是卡片本身，其他 `.html` 是弹窗里的页面，图片、声音、字体会一起上传。也可以只给一个 `.html` 文件。

## card.py

    python3 -I cards/tools/card.py put cards/hello                  # 放一张卡（文件夹名就是卡片 id）
    python3 -I cards/tools/card.py put 我的卡片.html --slot 2 --silent # 指定放到 2 号小组件，换上时不响
    python3 -I cards/tools/card.py widgets                          # 桌面上有哪些小组件
    python3 -I cards/tools/card.py events --hours 6                 # 最近 6 小时的点击

`put` 还能加 `--priority P`（越大越靠前）、`--from 'YYYY-MM-DD HH:MM'` 和 `--until …`（定时出现和消失，按这台电脑的时区）、`--title 标题`、`--rules JSON`（跟着卡走的提醒，写法见 [docs/CORE.md](../docs/CORE.md)「给 AI 的信箱和提醒」）。

默认连本机 `http://127.0.0.1:4317`，钥匙从仓库里的 `.work/data/owner-token.txt` 读。连别的地方就设 `GLINT_CORE_URL`，加上 `GLINT_CORE_DATA_DIR` 或直接给 `GLINT_CORE_TOKEN`。

## 可选的扩展

单词卡和每日小知识不在这里，在 [`dlc/`](../dlc)：

- `dlc/study/`：英语单词卡，配合服务器的学习功能（遗忘曲线排复习）
- `dlc/news/`：每日小知识，每天从维基百科取推荐条目、历史上的今天和每日一图

生成的东西放在 `.work/out/`（不进仓库）。
