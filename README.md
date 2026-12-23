# Sonora Player

Schlanker Musikplayer für Android, gedacht für alte Handys, die nur noch Musik abspielen sollen (Zielgeräte: Sony Xperia Z5 Compact und Samsung Galaxy XCover Pro). Läuft ab Android 6.

Die App nutzt nur Android-Bordmittel und keine Zusatzbibliotheken. Sie hat keine Internet-Berechtigung.

## Funktionen

- Titel, Alben und Künstler von internem Speicher und SD-Karte, mit Suche
- Wiedergabe im Hintergrund mit vorbereitetem Folgetitel für möglichst nahtlose Übergänge
- Zufall, Wiederholen (alles oder einzelner Titel), Sperrbildschirm- und Kopfhörersteuerung
- Pause, wenn der Kopfhörer abgezogen wird oder ein Anruf kommt
- Merkt sich Warteschlange und Stelle im Titel
- Optional als Startbildschirm: Menü (⋮) → „Als Startbildschirm verwenden“

Welche Formate laufen, hängt vom Gerät ab. MP3, AAC, FLAC, Ogg Vorbis und WAV kann Android ab Werk.

## Installieren

1. Unter „Actions“ den neuesten Lauf öffnen und `sonora-player-debug` herunterladen.
2. ZIP entpacken und `app-debug.apk` auf dem Handy öffnen. Android fragt einmal, ob die Quelle erlaubt ist.

Die Debug-APKs sind je Build unterschiedlich signiert. Meldet Android beim Aktualisieren einen Konflikt, die alte Version zuerst deinstallieren. Die Musik bleibt dabei erhalten.

## Bauen

Benötigt JDK 17 oder neuer und das Android-SDK (Plattform 35).

```sh
./gradlew testDebugUnitTest lintDebug assembleDebug
```
