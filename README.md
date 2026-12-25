# Sonora Player

[Sonora](https://github.com/FinnH2008/Sonora) als eigenständige Android-App: dieselbe Oberfläche und dieselben Funktionen wie im Browser auf dem Handy, aber der Server steckt in der App und spielt die Musik vom Gerät. Gedacht für alte Handys, die nur noch Musik abspielen sollen (Zielgeräte: Sony Xperia Z5 Compact und Samsung Galaxy XCover Pro).

## Installieren

Die neueste `Sonora-Android-….apk` von der [Release-Seite](https://github.com/FinnH2008/sonora-player/releases/latest) laden und öffnen. Voraussetzungen:

- Android 7 oder neuer, 64 Bit (arm64)
- Android System WebView 111 oder neuer. Ist sie zu alt, sagt die App das beim Start.

Danach holt sich Sonora neue Fassungen selbst: kurz nach dem Start und dann alle sechs Stunden, nur im WLAN. Ab Android 12 werden sie still eingespielt, wenn die App nicht zu sehen ist und keine Musik läuft. Ältere Geräte fragen vor dem Einspielen nach, das schreibt Android vor. Einmalig muss „Unbekannte Apps installieren“ für Sonora erlaubt sein. Unter „Mehr“ lässt sich das abschalten oder von Hand anstoßen.

## Was anders ist als im Browser

- Musik aus dem Speicher und von der SD-Karte liest Sonora von selbst ein. Ein Konto braucht es nicht.
- Die Klanganalyse läuft nur am Ladegerät.
- `.lrc`-Dateien neben dem Titel zeigt Sonora ab Android 11 nur, wenn Android den Zugriff erlaubt. Songtexte aus dem Netz gehen immer.
- Aus dem WLAN ist Sonora nur erreichbar, solange Party, Lautsprecher, Wecker oder DLNA es brauchen, und dann auch nur dafür.
- Der Wecker spielt auf einem Lautsprecher im WLAN, wie in Sonora. Das Handy muss dafür an sein.
- Die KI-Playlists brauchen Ollama auf einem Computer im Heimnetz. Für das Handy ist das Modell zu groß.
- AirPlay aus der [Desktop-App](https://github.com/FinnH2008/sonora-desktop) fehlt, weil es das auch in der Weboberfläche nicht gibt.

Playlists, Favoriten, Verlauf und der Inhalt des Koffers liegen nur in der App. Beim Deinstallieren gehen sie verloren, deine übrige Musik bleibt erhalten.

## Koffer

Unter „Mehr“ holt der Koffer Musik von deinem Sonora-Server aufs Handy: Alben, Playlists, Favoriten und einzelne Titel. Sonora sucht den Server im WLAN auf Port 3000, sonst gibst du seine Adresse ein. Dann meldest du dich mit deinem Konto an. Das Passwort speichert die App nicht. Sie legt stattdessen auf dem Server einen Zugang „Koffer auf dem Handy“ an, den du dort unter „Konto & Zugänge“ widerrufen kannst.

- Die Titel kommen im Original, mit Cover und Songtext. Mit „Platz sparen“ wird verlustfreie Musik zu Opus mit 192 kbit/s.
- Geladen wird nur im WLAN ohne Mengengrenze, auch bei ausgeschaltetem Bildschirm.
- Playlists, Favoriten und Alben gleicht Sonora alle 30 Minuten ab, solange die App läuft. Playlists und Favoriten legt sie auch auf dem Handy an. Umgekehrt ändert der Koffer auf dem Server nichts.
- Was du auspackst, löscht er vom Handy, außer es steckt noch in einem anderen gepackten Stück.

## Aufbau

- `vendor/sonora` ist der unveränderte Quelltext von Sonora, der Stand steht in `VERSION.json`. `pnpm sync` holt einen neueren aus einem Checkout.
- `src/engine` startet Sonora auf Node.js in einem eigenen Prozess der App. `without-icu.ts` ergänzt, was Node für Android fehlt.
- `src/engine/koffer` lädt Musik vom eigenen Server und führt Buch darüber.
- `src/web` passt die wenigen Stellen der Oberfläche an, die auf dem Handy anders sind (`patches.ts`).
- `app` zeigt die Oberfläche in einer WebView, hält die Wiedergabe im Hintergrund am Leben und kümmert sich um Musikordner, Wecker und Updates.
- `native` und `scripts` bauen SQLite und ffmpeg für Android und laden Node.js.

## Bauen

Benötigt Linux, Node.js 22, pnpm, JDK 17 oder neuer, CMake und das Android-SDK mit Plattform 35 und NDK 27.2.12479018:

```sh
pnpm install
node scripts/fetch-node.mjs
scripts/build-native.sh host arm64-v8a x86_64
scripts/build-ffmpeg.sh arm64-v8a x86_64
pnpm build && pnpm typecheck && pnpm test
./gradlew testDebugUnitTest lintDebug assembleDebug
```

## Neue Fassung veröffentlichen

`versionName` und `versionCode` in `app/build.gradle.kts` erhöhen, `CHANGELOG.md` ergänzen und auf der Release-Seite ein Release mit einem neuen Tag wie `v0.4.1` anlegen. GitHub Actions baut und unterschreibt die APK und hängt sie nach etwa zehn Minuten an. Dafür müssen drei Secrets im Repository liegen: `SONORA_KEYSTORE_BASE64`, `SONORA_KEYSTORE_PASSWORD` und `SONORA_KEY_ALIAS`.

Alle Fassungen brauchen denselben Schlüssel. Geht er verloren, nimmt kein Handy mehr ein Update an.

## Lizenz

AGPL-3.0-only, wie Sonora. Die Lizenzen der enthaltenen Programme und Pakete stehen in `THIRD-PARTY.txt`.
