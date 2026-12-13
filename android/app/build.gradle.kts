plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 构建号来自 GitHub Actions（run_number），每次推送 +1，手机上可以直接覆盖安装。
val buildNumber = System.getenv("BUILD_NUMBER")?.toIntOrNull() ?: 1

// 固定签名：钥匙不进仓库，只在 Actions 里从保密设置解出来。没有就退回普通调试签名。
val screenStoreFile: String? = System.getenv("SCREEN_STORE_FILE")?.takeIf { it.isNotBlank() }
val screenStorePassword: String? = System.getenv("SCREEN_STORE_PASSWORD")?.takeIf { it.isNotBlank() }
val phoneUi = rootProject.layout.projectDirectory.dir("phone-ui")
val phoneUiAssets = layout.buildDirectory.dir("generated/phoneUiAssets")
val npm = if (System.getProperty("os.name").startsWith("Windows")) listOf("cmd.exe", "/d", "/c", "npm.cmd") else listOf("npm")

val installPhoneUi by tasks.registering(Exec::class) {
    workingDir(phoneUi.asFile)
    commandLine(npm + listOf("ci", "--no-audit", "--no-fund", "--prefer-offline"))
    inputs.files(phoneUi.file("package.json"), phoneUi.file("package-lock.json"))
    outputs.file(phoneUi.file("node_modules/.package-lock.json"))
}

val buildPhoneUi by tasks.registering(Exec::class) {
    dependsOn(installPhoneUi)
    workingDir(phoneUi.asFile)
    commandLine(npm + listOf("run", "build", "--", "--logLevel", "warn"))
    inputs.dir(phoneUi.dir("src"))
    inputs.files(phoneUi.file("index.html"), phoneUi.file("vite.config.ts"), phoneUi.file("tsconfig.json"),
        phoneUi.file("package.json"), phoneUi.file("package-lock.json"))
    outputs.dir(phoneUi.dir("dist"))
}

val packPhoneUi by tasks.registering(Sync::class) {
    dependsOn(buildPhoneUi)
    from(phoneUi.dir("dist")) { into("phone-ui") }
    for (name in listOf(
        "@fontsource-variable/noto-sans-sc", "@fontsource-variable/noto-serif-sc",
        "@fontsource-variable/cormorant-garamond", "@fontsource-variable/jetbrains-mono",
        "@fontsource/pinyon-script", "react", "react-dom", "scheduler",
        "motion", "framer-motion", "motion-dom", "motion-utils", "lucide-react", "tailwindcss",
    )) {
        from(phoneUi.dir("node_modules/$name")) {
            include("LICENSE", "LICENSE.md")
            into("phone-ui/licenses")
            rename { name.substringAfterLast('/') + ".txt" }
        }
    }
    into(phoneUiAssets)
}

android {
    namespace = "app.glintcore.screen"
    compileSdk = 34
    sourceSets["main"].assets.srcDir(phoneUiAssets)

    defaultConfig {
        applicationId = "app.glintcore.screen"
        minSdk = 29
        targetSdk = 34
        versionCode = buildNumber
        versionName = "0.3.0-cards.$buildNumber"
    }

    signingConfigs {
        if (screenStoreFile != null && screenStorePassword != null) {
            create("screen") {
                storeFile = file(screenStoreFile)
                storePassword = screenStorePassword
                keyAlias = "glint-screen"
                keyPassword = screenStorePassword
                storeType = "pkcs12"
            }
        }
    }

    buildTypes {
        getByName("debug") {
            signingConfigs.findByName("screen")?.let { signingConfig = it }
        }
        getByName("release") {
            signingConfigs.findByName("screen")?.let { signingConfig = it }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    testOptions { unitTests.isIncludeAndroidResources = true }
}

tasks.named("preBuild") { dependsOn(packPhoneUi) }

dependencies {
    // 音乐：Glint 自己放歌（后台播放、通知栏和锁屏的播放卡）
    implementation("androidx.media3:media3-exoplayer:1.4.1")
    implementation("androidx.media3:media3-session:1.4.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.12.2")
}

tasks.withType<Test>().configureEach {
    providers.gradleProperty("robolectricDependencyDir").orNull?.let {
        systemProperty("robolectric.offline", "true")
        systemProperty("robolectric.dependency.dir", it)
    }
}
