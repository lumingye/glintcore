# 部署

## 本地启动

需要 Node.js 22.13 或更高（推荐 24）（数据库用 Node 自带的 SQLite，不用装 npm 依赖）。在仓库根目录：

    npm start                     # 或 scripts/start-linux.sh、scripts/start-windows.ps1

默认只听 `127.0.0.1:4317`，数据放在 `.work/data`。第一次启动会建数据库和管理员钥匙 `owner-token.txt`。钥匙只留在服务器上，不要提交到 Git。

设置都走环境变量，可以照 `.env.example` 写进 systemd 的服务文件：

| 变量 | 作用 | 默认 |
|---|---|---|
| `GLINT_CORE_DATA_DIR` | 数据目录 | `.work/data` |
| `GLINT_CORE_PORT` | 端口 | `4317` |
| `GLINT_CORE_HOST` / `GLINT_CORE_ALLOW_EXTERNAL` | 听外部网卡。只在已有防火墙和 HTTPS 时打开 | 只听本机 |
| `GLINT_TZ` | 定时提醒的时区 | 系统时区 |
| `GLINT_DLC` | 可选扩展，目前只有 `study` | 不开 |

## 服务器

- 用一个专门的低权限用户跑，数据目录放在持久的位置。systemd 示例见 `deploy/glint-core.service.example`。
- 前面放 HTTPS 反向代理，示例见 `deploy/nginx.example.conf`。**`client_max_body_size` 设成 16m**：上传是 JSON 加 base64，nginx 默认的 1m 会在请求到达 Core 之前就返回 413。
- 不要直接把 4317 端口开到公网。

## 备份

    npm run backup                                # 只备份数据库（不含图片、字体、声音）
    node scripts/backup.mjs --full                # 数据库加全部素材文件，带逐个文件的校验清单

只备份数据库是原样复制，里面有钥匙的散列（不是原文），恢复后原来的钥匙照样能用，所以这份备份要像钥匙一样收好。完整备份不带钥匙，恢复以后要重新配对手机、重新给 AI 开钥匙；恢复前会逐个文件校验，有缺失、多余或被改过的文件就拒绝，不动现有数据。
