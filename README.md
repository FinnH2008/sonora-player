# Sonora Player

Die Handy-Oberfläche von [Sonora](https://github.com/FinnH2008/Sonora---Audio) als eigenständige Android-App: gleiche Ansicht, gleiche Klangfilter, aber mit der Musik auf dem Gerät und ohne Server. Gedacht für alte Handys, die nur noch Musik abspielen sollen (Zielgeräte: Sony Xperia Z5 Compact und Samsung Galaxy XCover Pro).

Die App hat keine Internet-Berechtigung.

## Voraussetzungen

- Android 6 oder neuer
- Android System WebView 111 oder neuer. Ist sie zu alt, sagt die App das beim Start.

## Was geht

- Startseite, Alben, Künstler, Titel, Ordner, Suche, Playlists, Sammlungen, Hörverlauf und Rückblick
- Player mit Warteschlange, Klangfiltern und Songtexten aus `.lrc`-Dateien neben dem Titel (ab Android 11 nur, wenn Android den Zugriff erlaubt)
- Steuerung über Benachrichtigung, Sperrbildschirm und Kopfhörertasten
- Optional als Startbildschirm: Mehr → „Als Startbildschirm“

Alles, was einen Server oder das Netz braucht, ist ausgeblendet: Internetradio, Party, Lautsprecher im Heimnetz, Wecker, Konto, Galaxie, KI-Playlists, Teilen und Herunterladen.

Playlists, Favoriten und Verlauf liegen nur in der App. Beim Deinstallieren gehen sie verloren, die Musik bleibt erhalten.

## Aufbau

- `web/build.mjs` baut die Oberfläche unverändert aus einem Sonora-Checkout und passt dabei nur die dort aufgelisteten Stellen an. Das Ergebnis liegt eingecheckt in `app/src/main/assets/www`, der Sonora-Stand in `SONORA_VERSION`.
- `web/src/backend.ts` beantwortet die API-Aufrufe der Oberfläche direkt im Gerät.
- `app/` zeigt die Oberfläche in einer WebView, liest Androids Medienindex und hält die Wiedergabe im Hintergrund am Leben.

## Bauen

Benötigt JDK 17 oder neuer und das Android-SDK (Plattform 35):

```sh
./gradlew testDebugUnitTest lintDebug assembleDebug
```

Oberfläche erneuern, etwa nach einem Sonora-Update (Node.js 22, Sonora daneben ausgecheckt und dort `pnpm install` ausgeführt):

```sh
node web/build.mjs ../Sonora---Audio
node web/test.mjs ../Sonora---Audio
```

## Lizenz

AGPL-3.0-only, wie Sonora. Lizenzen der enthaltenen Bibliotheken stehen in Sonoras `THIRD-PARTY.md`, die der Schriften in `app/src/main/assets/www/fonts`.
