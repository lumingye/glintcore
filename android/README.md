# GlintCore（安卓）

GlintCore 的安卓桌面小组件。Core 上放的卡片（网页），由它画到手机桌面上。

- 手机自己画：用看不见的网页视图把每一面提前画成图，点一下只是换图，几十毫秒
- 没网也能看、能点；点击先排队，有网再传回去
- 自定义字体和背景、跟着大小排版、透明异形、链接、定时、声音、小动画、多个小组件
- 能编辑：小组件上直接打勾；打字、画画在桌面弹出的小窗里做，存的东西会传回 Core
- 不读手机型号、系统版本等用不上的信息

卡片怎么写、AI 怎么接、配对怎么做，都在仓库根目录的 README 里。

## 安装

在 `android/` 里自己编译（见下面）。仓库的自动检查每次推送都会打一个未签名的调试包，可以在那次运行的附件里下载。需要 Android 10 以上；按钮摆放和动画需要 Android 12 以上。

## 自己编译

管理端界面来自 `phone-ui/`。构建需要 Node.js 24 和 npm，Gradle 会按锁文件安装依赖，把编译后的界面和字体装进 APK。

    ./gradlew assembleRelease

没有签名配置时会打出未签名的包。要签名的话，设环境变量 `SCREEN_STORE_FILE`（PKCS12 文件）和 `SCREEN_STORE_PASSWORD`，别名是 `glint-screen`。签名钥匙不要放进仓库。

完整的单元测试：`./gradlew :app:testDebugUnitTest :app:assembleDebug`。

## 代码在哪

| 文件 | 做什么 |
|---|---|
| `Renderer.kt` | 用网页视图把卡片的每一面、每一帧动画画成图 |
| `Screen.kt` | 尺寸、画图排队、推到桌面、摆按钮和动画、处理点击 |
| `CardSync.kt` | 配对、同步、下载卡片、回传点击、小组件编号和谁来管、定时闹钟 |
| `Sound.kt` | 出现音、按钮音、更新提示音 |
| `CardData.kt` | 卡片自己的数据（待办、画…），打勾，跟 Core 同步 |
| `EditActivity.kt` | 桌面上弹出的编辑小窗 |
| `LinkActivity.kt` | 点链接时交给浏览器 |
| `MainActivity.kt` | 管理端 WebView 和 Android 配对、小组件、存储、通知与诊断的接口 |
| `phone-ui/` | 手机管理端界面、字标、动效和浏览器检查 |
| `assets/runtime/glint.js` | 卡片网页里的运行脚本 |

许可证：PolyForm Noncommercial 1.0.0，见 [LICENSE](LICENSE)。
