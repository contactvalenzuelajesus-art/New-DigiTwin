plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val releaseWorkerUrl = (project.findProperty("WORKER_BASE_URL") as String?)
    ?: System.getenv("WORKER_BASE_URL")
    ?: ""

android {
    namespace = "com.aplusglobal.digitwin"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.aplusglobal.digitwin"
        minSdk = 26
        targetSdk = 35
        versionCode = 2
        versionName = "0.2.1"
    }
    buildTypes {
        debug {
            buildConfigField("String", "WORKER_BASE_URL", "\"http://10.0.2.2:8080\"")
        }
        release {
            val safeReleaseUrl = releaseWorkerUrl.trim()
            if (gradle.startParameter.taskNames.any { it.contains("Release", ignoreCase = true) }) {
                require(safeReleaseUrl.startsWith("https://")) {
                    "Set -PWORKER_BASE_URL=https://... (HTTPS required) for release builds."
                }
            }
            buildConfigField("String", "WORKER_BASE_URL", "\"${safeReleaseUrl}\"")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.06.00")
    implementation(composeBom)
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-compose:1.9.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
