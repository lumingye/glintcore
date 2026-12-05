# 部署说明

这份说明是从 README 里拆出来的，方便第一次上手时先走最短路径。合并进仓库时，可以并入已有的 [docs/DEPLOYMENT.md](DEPLOYMENT.md)，并改 README 里的链接。

回到 [README](../README.md) 的「第一次上手」：先在本机把 Core 跑起来，再选下面一种方式让手机能连上。

---

## 方式一：云服务器＋域名（推荐）

1. 在服务器上取本仓库的代码，先按 README 里的[启动服务器](../README.md#1-启动服务器)确认本机健康检查成功。准备一个指向服务器的域名及对应的 TLS 证书。
2. 正式运行时可用 systemd 接管 Core。示例假定程序在 `/opt/glint-core`，Node 在 `/usr/bin/node`，运行账号和组都是 `glint-core`。先建好服务账号和可写的 `/var/lib/glint-core`，按实际路径调整服务文件，尤其要确认 `ExecStart` 中的 Node 能加载 `node:sqlite`。将调整好的文件安装为 `/etc/systemd/system/glint-core.service`；停止前台实例后，执行 `sudo systemctl daemon-reload` 和 `sudo systemctl enable --now glint-core`。用 `systemctl status glint-core` 检查服务状态。[systemd 示例](../deploy/glint-core.service.example)
3. 让 nginx 在 443 提供 HTTPS，反向代理到同机的 `127.0.0.1:4317`。把模板中的 `example.invalid` 换成自己的域名，配置证书与私钥路径，保留 `client_max_body_size 16m`（图片上传使用 base64）。用 `nginx -t` 检查配置，再重新加载 nginx。公网只需开放 HTTPS 服务，Core 继续监听本机。[nginx 示例](../deploy/nginx.example.conf)
4. 从手机浏览器打开 `https://你的域名/api/health`，应看到 `"ok":true`。app 配对时填写域名根地址。

如果之后要在这台服务器上生成配对码或放卡，先在管理终端执行：

```sh
export GLINT_CORE_DATA_DIR=/var/lib/glint-core
```

这样会用到和服务相同的数据目录与管理员钥匙。

---

## 方式二：家里的电脑或 NAS＋隧道

在运行 Core 的同一台机器上启动隧道，目标填 `http://127.0.0.1:4317`。先确认本机健康检查通过，再选一种接法：

- **Cloudflare Tunnel** 适合想用公网 HTTPS 临时试连的人。运行 `cloudflared tunnel --url http://127.0.0.1:4317`，保持进程运行，手机打开它打印的地址加 `/api/health`。临时地址可能在重启后变化；长期配对请用命名隧道和固定域名。[Quick Tunnels 文档](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
- **Tailscale Serve** 适合只给自己网络中的设备使用。在主机和手机上接入同一 tailnet，主机运行 `tailscale serve --bg http://127.0.0.1:4317`，按提示启用 HTTPS。手机保持 Tailscale 连接，用输出的 HTTPS 地址做健康检查。远程 AI 也要有进入这个网络的权限；只在公网运行的连接器通常够不到这个地址。[Serve 文档](https://tailscale.com/docs/reference/tailscale-cli/serve)

家里的机器休眠、断电或隧道离线时，同步会暂停；已缓存的卡仍可在手机上使用。

---

## 方式三：先只在电脑上试服务器

见 README 里[启动服务器](../README.md#1-启动服务器)末尾的本地放卡命令。保持 Core 运行后，另开终端执行 `card.py put cards/hello`，再用 curl 查看 `/api/screen/current`。第一次放卡会打印「已放上 hello」，响应的 `cards` 数组中应有 `"id":"hello"`。想看实际桌面画面时，再选前两种方式之一接手机。
