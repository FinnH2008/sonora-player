plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Alle Fassungen müssen mit demselben Schlüssel unterschrieben sein, sonst nimmt Android kein Update an.
val signingFile: String? = System.getenv("SONORA_KEYSTORE")

android {
    namespace = "app.sonora.player"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.sonora.player"
        minSdk = 24
        targetSdk = 34
        versionCode = 4
        versionName = "0.4.0"
    }
    signingConfigs {
        if (signingFile != null) {
            create("sonora") {
                storeFile = file(signingFile)
                storePassword = System.getenv("SONORA_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SONORA_KEY_ALIAS")
                keyPassword = System.getenv("SONORA_KEYSTORE_PASSWORD")
            }
        }
    }
    buildTypes {
        debug {
            // x86_64 für den Emulator.
            ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("sonora")
            ndk { abiFilters += "arm64-v8a" }
        }
    }
    packaging {
        // ffmpeg ist ein eigenes Programm und muss als Datei auf dem Gerät liegen.
        jniLibs.useLegacyPackaging = true
    }
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("sonora"))
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    lint {
        // Kein Play-Store-Release, targetSdk 34 ist bewusst gewählt.
        disable += listOf("OldTargetApi", "GradleDependency", "AndroidGradlePluginVersion")
    }
    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
}

/** Kern und Oberfläche aus `pnpm build` als ein Paket. */
val packSonora by tasks.registering(Zip::class) {
    from(rootProject.layout.projectDirectory.dir("dist")) { include("engine/**", "page/**") }
    from(rootProject.layout.projectDirectory) { include("LICENSE", "THIRD-PARTY.txt") }
    archiveFileName = "sonora.zip"
    destinationDirectory = layout.buildDirectory.dir("sonora")
    val dist = rootProject.layout.projectDirectory.dir("dist").asFile
    doFirst { check(dist.resolve("engine/index.mjs").isFile) { "Zuerst `pnpm build` ausführen." } }
}
tasks.named("preBuild") { dependsOn(packSonora) }

// Bewusst keine Laufzeit-Abhängigkeiten: nur Android-Bordmittel.
dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.16.1")
}
