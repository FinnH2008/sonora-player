import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import type { FastifyInstance } from 'fastify';
import { isPrivateLanIpv4 } from '../../vendor/sonora/server/src/upnp-control-point.js';
import { isLanPartyGuestUrl } from '../../vendor/sonora/server/src/app.js';

const LOOK_AGAIN_MS = 15_000;

/** Von außen gibt es nur die Party und Musik für Lautsprecher. */
export function isOpenAtHome(url: string): boolean {
  if (url.includes('..') || /%2e/i.test(url)) return false;
  return url.startsWith('/dlna/') || isLanPartyGuestUrl(url);
}

function homeAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .filter(({ family, internal }) => family === 'IPv4' && !internal)
    .map(({ address }) => address)
    .filter((address) => isPrivateLanIpv4(address));
}

/**
 * Sonora hört sonst nur auf dieses Handy. Erst wenn jemand eine Party
 * startet oder auf einem Lautsprecher spielt, geht im Heimnetz dieselbe
 * Portnummer auf, und auch dann nur für diese beiden Zwecke.
 */
export class HomeNetwork {
  private readonly servers = new Map<string, http.Server>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly app: FastifyInstance,
    private readonly findAddresses = homeAddresses,
  ) {}

  async open(): Promise<void> {
    this.timer ??= setInterval(() => {
      void this.follow();
    }, LOOK_AGAIN_MS).unref();
    await this.follow();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const server of this.servers.values()) {
      server.close();
      server.closeAllConnections();
    }
    this.servers.clear();
  }

  /** Das WLAN kann wechseln, während die App läuft. */
  private async follow(): Promise<void> {
    const addresses = this.findAddresses();
    for (const [address, server] of this.servers) {
      if (addresses.includes(address)) continue;
      server.close();
      this.servers.delete(address);
    }
    await Promise.all(
      addresses
        .filter((address) => !this.servers.has(address))
        .map((address) => this.listen(address)),
    );
  }

  private listen(address: string): Promise<void> {
    const { port } = this.app.server.address() as AddressInfo;
    const server = http.createServer((request, response) => {
      if (isOpenAtHome(request.url ?? '')) {
        this.app.routing(request, response);
        return;
      }
      response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Das gibt es nur auf dem Handy selbst.');
    });
    this.servers.set(address, server);
    return new Promise((resolve) => {
      // Verschwindet das WLAN, meldet Android jeden offenen Zugang gleich mehrfach
      // als kaputt. Unbeantwortet beendete das den ganzen Kern.
      server.on('error', (error) => {
        console.warn('Kein Zugang im Heimnetz:', address, error.message);
        server.close();
        if (this.servers.get(address) === server) this.servers.delete(address);
        resolve();
      });
      server.listen(port, address, resolve);
    });
  }
}
