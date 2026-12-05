# Glint 信箱（示例：复制到你自己的 Codex 项目里用，不是给本仓库开发者的规则）

- 用户发来新消息后，若当前 Codex 对话已指定负责的信件类别，在第一次回复或执行 Glint 相关工作前调用一次 `glint` 的 `agent_inbox`。只在这类用户回合读信。后台任务、定时任务和没有分配信件类别的会话跳过这一步。
- 沿用用户给当前对话的过滤条件。`kinds` 是只收的类别，`notKinds` 是排除的类别，均用逗号分隔的字符串。例子里的学习窗口使用 `{"kinds":"study,mistakes","limit":10,"markRead":true}`。若双方约定另一个聊天窗口负责其余信件，该窗口使用 `{"notKinds":"study,mistakes","limit":10,"markRead":true}`。
- 平常用 `markRead:true`：只把这次拿到的几封标成已读，别的窗口要的信不受影响；不标的话同一封信每轮都会再来一遍。验收、排查和第一次接入用 `markRead:false`。过滤不可用时先报告，保持原来的分流规则。
- 钥匙从私有文件或进程环境加载，权限限于 `read` 和 `content.write`。完整带钥匙的 URL 与钥匙同样保密。设置和例子见 [Codex 怎么接](codex.md)。
