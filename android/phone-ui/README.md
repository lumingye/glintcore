# GlintCore 手机管理端

这个目录保留新版设计的 React 组件与 Motion 动效。Android 主界面载入随 APK 打包的本地资源，字体也在 APK 内。原来的配对、卡片下载、桌面渲染和通知继续由 Android 执行。

界面通过 `phoneState.ts` 里的操作类型读取状态和提交操作。页面不会收到 Core 凭据或卡片 HTML。切换小组件的管理方式或选卡时，弹层内先预览选择，按「确定」后应用。小组件规则和随卡规则分别列出。

运行 `./gradlew :app:assembleDebug` 会编译前端并打包。Android 设备上的系统 WebView 应支持构建目标 Chromium 111。浏览器可以用下面的命令运行相同界面代码的操作验收。

```sh
cd phone-ui
npm ci
npm run build
node verify-ui.mjs
```

本机已有 Chrome 时，设置 `GLINT_BROWSER_EXE` 为它的可执行文件路径。未设置时 Playwright 使用其安装的 Chromium。输出目录默认是 `build/acceptance`，可用 `GLINT_UI_EVIDENCE` 指定。验收脚本注入测试数据和操作回执，并记录截图、动画断言和交互轨迹。Android 功能和打包检查使用 `./gradlew :app:testDebugUnitTest :app:assembleDebug`。
