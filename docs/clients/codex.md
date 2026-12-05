# Codex 怎么接 Glint Core

用给 Codex 单独开的 Core 钥匙连接 MCP。权限只选 `read` 和 `content.write`，读信箱只需要 `read`。把钥匙保存在仓库外的私有文件或密钥管理器里。配置只引用环境变量名，避免把钥匙写进仓库、聊天、命令历史或日志。

## 用 Bearer 请求头连接

在启动 Codex 的终端里，从私有文件加载钥匙。下面的 PowerShell 命令适用于只有一行钥匙的文件，将两个示例值换成你的 Core HTTPS 地址和私有文件路径。

```powershell
$env:GLINT_CORE_URL = 'https://your-core.example'
$env:GLINT_CORE_TOKEN_FILE = 'D:\private\codex-local.txt'
$env:GLINT_CORE_TOKEN = (Get-Content -LiteralPath $env:GLINT_CORE_TOKEN_FILE -Raw).Trim()
codex mcp add glint --url "$env:GLINT_CORE_URL/mcp" --bearer-token-env-var GLINT_CORE_TOKEN
codex
```

如果私有文件是带标签的凭据便笺，用下面的方式提取 `GLINT_CORE_TOKEN` 这一行，替换上面的第三条命令。

```powershell
$glintKeyText = Get-Content -LiteralPath $env:GLINT_CORE_TOKEN_FILE -Raw
$glintKeyLine = [regex]::Match($glintKeyText, '(?m)^[ \t]*(?:export +)?GLINT_CORE_TOKEN[ \t]*[:=][ \t]*["'']?([A-Za-z0-9_-]{20,128})["'']?[ \t]*\r?$')
if (!$glintKeyLine.Success) { throw '私有文件缺少 GLINT_CORE_TOKEN 字段' }
$env:GLINT_CORE_TOKEN = $glintKeyLine.Groups[1].Value
Remove-Variable glintKeyText,glintKeyLine
```

也可以在 Codex 的个人 `config.toml` 里设置同样的连接。Codex 会从启动它的进程环境读取变量，并发送 `Authorization: Bearer <钥匙>`。启动后输入 `/mcp` 看 `glint` 和工具列表。

```toml
[mcp_servers.glint]
url = "https://your-core.example/mcp"
bearer_token_env_var = "GLINT_CORE_TOKEN"
```

Codex 设置参考 [MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) 和 [配置参考](https://learn.chatgpt.com/docs/config-file/config-reference)。

## 客户端无法设请求头时

在私有的连接器设置里填下面的地址，换成自己的 Core 地址和限权钥匙。使用这种地址时省略 `Authorization` 请求头。Core 会拒绝通过这个路径使用管理员钥匙。

```text
https://your-core.example/mcp/k/<钥匙>
```

完整链接就是凭据。只在反向代理已经对该路径关闭访问日志或做了脱敏时使用。用完可撤销这把专用钥匙。

## 没有「用户发消息」钩子时读信

把 [AGENTS.example.md](AGENTS.example.md) 里的约定复制到你那个 Codex 项目根目录的 `AGENTS.md`。只有这个窗口已经分到了信件类别时，才在用户新消息后的第一次回复或 Glint 操作之前调一次 `agent_inbox`。同一用户回合里的后续工具调用不再重复查。`AGENTS.md` 是 Codex 启动时读取的项目指令。配置指令后重新启动会话。 [Codex 的项目指令文档](https://learn.chatgpt.com/docs/agent-configuration/agents-md)

按窗口约定选一个过滤器。以下是学习和日常聊天分开收信的例子（`study`、`mistakes` 两类信只有开了学习扩展才会有）。

| 窗口 | `agent_inbox` 参数 |
| --- | --- |
| 学习，收学习检查和每周错题 | `{"kinds":"study,mistakes","limit":10,"markRead":true}` |
| 日常聊天，收双方约定交给它的其余类别 | `{"notKinds":"study,mistakes","limit":10,"markRead":true}` |

`kinds` 和 `notKinds` 都是逗号分隔的字符串，可以同时传，Core 只返回同时满足两项的信。还可以按 `cards` 或 `slots` 缩小范围。正常只查未读。平常用 `markRead:true`，它只把**这次返回**的信标为已读，别的窗口要的信不受影响；不标的话同一封信每轮都会再读到一遍。初次接入、排查和下面的测试脚本用 `markRead:false`。这些参数用于协作分流，持有同等权限的客户端依然可以请求其他类别。

## 可以直接跑的例子

例子使用 Node.js 22 或更新版本，从仓库根目录运行，无需安装依赖。脚本支持纯钥匙文件、带 `GLINT_CORE_TOKEN` 字段的私有文本文件，或进程环境中的 `GLINT_CORE_TOKEN`。它执行 MCP 初始化、列工具、按指定类别读一次信箱，只打印 HTTP 状态和条数。

```powershell
$env:GLINT_CORE_URL = 'https://your-core.example'
$env:GLINT_CORE_TOKEN_FILE = 'D:\private\codex-local.txt'
$env:GLINT_INBOX_KINDS = 'study,mistakes'
$env:GLINT_INBOX_NOT_KINDS = 'change,remind,error'
node docs/clients/codex-smoke.mjs
```

日常窗口可以清除 `GLINT_INBOX_KINDS`，并把 `GLINT_INBOX_NOT_KINDS` 设成 `study,mistakes`。参数以自己窗口约定为准。如果要用带钥匙的路径，在脚本命令末尾加 `--url-key`。加 `--list-only` 只验证握手和工具发现。
