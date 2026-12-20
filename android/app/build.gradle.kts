plugins {
    id("com.android.application")
}

android {
    namespace = "com.ikc.lanops"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ikc.lanops"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets {
        getByName("main") {
            // 直接把仓库的移动端页面（含本机业务内核）打进 APK，无重复副本。
            assets.srcDirs("../../public/mobile")
        }
    }
}

dependencies {
    // 纯 Android Framework WebView 壳，无第三方依赖；页面由控制台 /mobile/ 提供。
}
