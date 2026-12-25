import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { expect, vi } from 'vitest';
import type { FromEngine, ToEngine } from '../src/engine/protocol.js';

const project = path.resolve(import.meta.dirname, '..');

export interface Tracks {
  items: { id: string; title: string }[];
}

/**
 * Der gebaute Kern, gestartet wie in der App: gleiche Node-Fassung, gleiche
 * Leitung. Vorher `pnpm build`. Mit SONORA_NODE und SONORA_SQLITE laufen auch
 * die ARM-Dateien, etwa unter qemu-aarch64.
 */
export class Kernel {
  readonly messages: FromEngine[] = [];
  origin = '';
  token = '';
  private readonly server: net.Server;
  private line: net.Socket | null = null;
  private child: ChildProcess | null = null;

  /** `greeting` schickt die App gleich nach dem Verbinden. */
  constructor(
    private readonly root: string,
    greeting: readonly ToEngine[],
  ) {
    this.server = net.createServer((connection) => {
      this.line = connection;
      readline.createInterface({ input: connection }).on('line', (text) => {
        this.messages.push(JSON.parse(text) as FromEngine);
      });
      for (const message of greeting) this.tell(message);
    });
  }

  async start(): Promise<this> {
    const socket = path.join(this.root, 'kern.sock');
    fs.mkdirSync(this.root, { recursive: true });
    await new Promise<void>((resolve) => this.server.listen(socket, resolve));
    const engine = path.join(project, 'dist/engine');
    this.child = spawn(
      process.env.SONORA_NODE ?? path.join(project, 'build/node-host/bin/node'),
      [
        path.join(engine, 'index.mjs'),
        path.join(this.root, 'daten'),
        path.join(project, 'dist/page'),
        path.join(engine, 'migrations'),
        socket,
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          SONORA_SQLITE:
            process.env.SONORA_SQLITE ??
            path.join(project, 'build/sqlite/host/better_sqlite3.node'),
        },
      },
    );
    await vi.waitFor(() => expect(this.find('ready')).toHaveLength(1), {
      timeout: 50_000,
    });
    ({ origin: this.origin = '', token: this.token = '' } =
      this.find('ready')[0] ?? {});
    return this;
  }

  /** Ohne App beendet sich der Kern von selbst. */
  async stop(): Promise<void> {
    const ended = new Promise((resolve) => this.child?.once('exit', resolve));
    this.line?.destroy();
    expect(await ended).toBe(0);
    this.server.close();
  }

  find<T extends FromEngine['type']>(type: T) {
    return this.messages.filter(
      (message): message is Extract<FromEngine, { type: T }> =>
        message.type === type,
    );
  }

  tell(message: ToEngine): void {
    this.line?.write(`${JSON.stringify(message)}\n`);
  }

  ask(route: string, method = 'GET', body?: unknown): Promise<Response> {
    return fetch(this.origin + route, {
      method,
      headers: {
        cookie: `sonora_session=${this.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async call<T>(route: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await this.ask(route, method, body);
    const text = await response.text();
    expect(response.ok, `${route}: ${String(response.status)} ${text}`).toBe(true);
    return JSON.parse(text) as T;
  }

  async titles(): Promise<string[]> {
    const { items } = await this.call<Tracks>('/api/v1/tracks?limit=100');
    return items.map(({ title }) => title).sort();
  }
}
