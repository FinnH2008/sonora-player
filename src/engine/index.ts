import './without-icu.js';
import net from 'node:net';
import os from 'node:os';
import readline from 'node:readline';
import { startEngine } from './engine.js';
import type { FromEngine, ToEngine } from './protocol.js';

/** Start in der App: Node läuft in einem eigenen Prozess, siehe EngineService.kt */
const [directory, page, migrations, socket] = process.argv.slice(2);
if (!directory || !page || !migrations || !socket) {
  console.error('Aufruf: index.mjs <Daten> <Oberfläche> <Tabellen> <Leitung>');
  process.exit(1);
}

// Einlesen und Umwandeln dürfen Musik und Oberfläche nie ausbremsen. `ffmpeg` erbt das.
try {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // Manche Geräte erlauben das nicht.
}

process.on('unhandledRejection', (error) => {
  console.error('Kern:', error);
});

const line = net.connect(socket);
line.on('error', (error) => {
  console.error('Leitung zur App:', error.message);
});
// Ohne App hat der Kern keine Aufgabe mehr. Sie startet ihn bei Bedarf neu.
line.on('close', () => {
  process.exit(0);
});
const send = (message: FromEngine): void => {
  line.write(`${JSON.stringify(message)}\n`);
};

const engine = startEngine({ directory, page, migrations }, send);
engine.then(
  ({ origin, token }) => {
    send({ type: 'ready', origin, token });
  },
  (error: unknown) => {
    console.error('Sonora startet nicht:', error);
    process.exit(1);
  },
);

readline.createInterface({ input: line }).on('line', (text) => {
  const message = JSON.parse(text) as ToEngine;
  void engine
    .then(async (running) => {
      switch (message.type) {
        case 'music':
          running.readMusic(message.folders);
          break;
        case 'charging':
          await running.setCharging(message.value);
          break;
        case 'places':
          running.koffer.setPlaces(message.places);
          break;
        case 'network':
          running.koffer.setNetwork(message.isFree);
          break;
      }
    })
    .catch((error: unknown) => {
      console.error('Kern:', error);
    });
});
