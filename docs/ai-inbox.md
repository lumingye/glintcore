# AI 信箱和钩子

这份说明是从 README 里「让 AI 来放卡片」第 3 步拆出来的。开钥匙、接 MCP、告诉 AI 怎么写卡，仍见 [README 这一节](../README.md#让-ai-来放卡片)。

---

## 信箱怎么工作

你在手机上做了什么、到点该说什么，都记进「给 AI 的信箱」，等 AI 下次回复你时顺手读，不会在你没说话时把它叫起来。

### 想让 AI 自己醒过来，可以自己接

Core 不带这个功能。可以在服务器上写个定时任务。为了不白花钱，建议：

- 只叫醒你点名的那几类（信箱可按 `kind`、`card` 过滤）；
- 到点先查信箱，空的就不叫；
- 一天最多一次，改动攒着一起处理；
- 开一个短的新会话，只带几条记忆、过滤后的信箱和要写的那张卡，别叫回原来的长对话（缓存冷了等于原价重读整段历史）；
- 先手动跑一次，量过花多少钱再长期挂着。

### Claude Code 钩子

把 `tools/agent-hooks/claude-code-inbox-hook.py` 设成 `UserPromptSubmit` 钩子。你每发一条消息，钩子就把没读的信带进这一轮，取到后标成已读。给钩子设置 `GLINT_CORE_TOKEN_FILE` 指向独立 AI 钥匙文件；远程连接另设 `GLINT_CORE_URL`。

Claude Code 的 `-p`（在脚本、定时任务里调用）同样会跑这个钩子。用 `GLINT_INBOX_WHERE=dir:` 认文件夹，别让后台任务把聊天的信拿走。

### 在哪读（`GLINT_INBOX_WHERE`）

- 不设：任何运行钩子的对话都可取当前未读信。并行对话有机会同时取到同一封；想分流时可设下方筛选；
- `tmux:名字`：只在某个 tmux 会话里读；
- `dir:路径`：只在某个文件夹里开的对话读，比如专门建一个「学习」文件夹。

### 收哪些（`GLINT_INBOX_FILTER`）

比如学习那个对话写 `kind=study,mistakes`，聊天的对话写 `notKind=study,mistakes`（这两类信要装了单词卡扩展才有）。谁都没收的信会留着。也能按卡片（`card=`）、小组件编号（`slot=`）分。

例子：一个专门学习的对话，在那个文件夹的 `.claude/settings.json` 里：

```
"command": "GLINT_INBOX_WHERE=dir:~/study GLINT_INBOX_FILTER=kind=study,mistakes python3 /path/to/claude-code-inbox-hook.py"
```

别的 AI 调 MCP 工具 `agent_inbox`，同样可以带这些筛选。

---

## 提醒可以跟着卡片走

放卡时带上 `rules`，比如单词卡自带「每天 22:00 看看学没学，没学就提醒」。它不管这张卡放在几号小组件，在不在桌面，都照样工作。每台手机各有一份，用户在 app 里点开小组件就能单独关掉。想绑在某个小组件上也可以，用 `screen_rule_set` 给 `slot`。
