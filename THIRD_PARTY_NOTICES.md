# 参考与致谢（Third-party notices）

GlintCore 的音乐扩展（`server/core/music.mjs`、`server/core/music-netease.mjs`、
安卓端 `Music.kt`、手机界面 `MusicTab.tsx`）参考了下面三个开源项目。
**我们只借了做法和接口的用法，没有复制它们的代码**；按它们的 MIT 许可证，在这里写明出处并附上原版权声明。

| 项目 | 借了什么 |
|---|---|
| [gobly2333/Freq](https://github.com/gobly2333/Freq) | 播放器的样子（小播放条＋完整播放页、同步歌词、点歌词跳转、能拖的进度条）；凭证和取歌地址都留在服务器、手机只拿一个短期能放的地址；会员歌拿不到就直说、不放试听；网易云几个只读接口的用法 |
| [Rainlxyl/netease-music-mcp-safe](https://github.com/Rainlxyl/netease-music-mcp-safe) | 写账号的规矩：每次改动都记账、能撤销、重复操作不加第二遍、默认只动自己建的歌单 |
| [Vael-KY/netease-music-mcp](https://github.com/Vael-KY/netease-music-mcp) | 歌单增删曲目接口的用法 |

网易云音乐的接口是非官方的网页版接口，不是公开的开放平台，与网易云音乐没有任何关联或授权。

---

## gobly2333/Freq

```
MIT License

Copyright (c) 2026 Cici and Sunnymilk
```

## Rainlxyl/netease-music-mcp-safe

```
MIT License

Copyright (c) 2026 Vael-KY contributors
Copyright (c) 2026 Rain safe deployment edition contributors
```

## Vael-KY/netease-music-mcp

```
MIT License

Copyright (c) 2026 Vael-KY
```

## MIT 许可证原文（以上三项相同）

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
