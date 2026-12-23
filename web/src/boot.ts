/**
 * Läuft vor der Sonora-Oberfläche und stellt ihr alles bereit, was sonst Server und Browser liefern:
 * die API (backend.ts), die Mediensteuerung und das Speichern.
 */
import { Backend, emptyState, type State } from './backend';
import { Library, type NativeTrack } from './library';

/** Gegenstück in Kotlin: WebBridge.kt */
interface NativeBridge {
  saveState(json: string): void;
  /** Leeres JSON-Objekt = nichts läuft. */
  playback(json: string): void;
  isHome(): boolean;
  toggleHome(): void;
  openSettings(): void;
}

declare global {
  interface Window {
    SonoraNative?: NativeBridge;
    sonoraLocal: {
      action(name: string, seconds?: number): void;
      libraryChanged(): void;
      flush(): void;
      /** Schließt das oberste Fenster. false = keins offen. */
      back(): boolean;
      isHome(): boolean;
      toggleHome(): void;
      openSettings(): void;
    };
    /** Gesetzt vom Build (build.mjs) in main.tsx. */
    sonoraRefresh?: () => void;
  }
}

const native = window.SonoraNative;
const realFetch = window.fetch.bind(window);
const loadJson = async <T>(path: string, fallback: T): Promise<T> => {
  const response = await realFetch(path, { cache: 'no-store' });
  return response.ok ? ((await response.json()) as T) : fallback;
};

let saveTimer = 0;
let dirty = false;
let current: Backend | undefined;

function flush() {
  window.clearTimeout(saveTimer);
  saveTimer = 0;
  if (!dirty || !current) return;
  dirty = false;
  native?.saveState(JSON.stringify(current.state));
}

const ready: Promise<Backend> = Promise.all([
  loadJson<NativeTrack[]>('/local/library.json', []),
  loadJson<Partial<State>>('/local/state.json', {}),
]).then(([tracks, saved]) => {
  current = new Backend(
    new Library(tracks),
    { ...emptyState(), ...saved },
    () => {
      dirty = true;
      if (!saveTimer) saveTimer = window.setTimeout(flush, 1000);
    },
    async (trackId) => {
      const response = await realFetch(`/local/lyrics/${trackId}`);
      return response.ok ? response.text() : null;
    },
  );
  return current;
});

window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  const binary = /^\/api\/(stream\/|v1\/cover\/)/.test(url.pathname);
  if (url.origin !== location.origin || binary || !/^\/(api|healthz)(\/|$)/.test(url.pathname)) {
    return realFetch(input, init);
  }
  const method = (init?.method ?? 'GET').toUpperCase();
  const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  const reply = await (await ready).handle(method, url, body);
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { 'Content-Type': 'application/json' },
  });
};

/**
 * Android WebView kennt keine Media Session. Dieser Ersatz reicht Titel und Zustand an den
 * Android-Dienst weiter und nimmt von dort die Tasten von Sperrbildschirm und Kopfhörer entgegen.
 */
class LocalMediaSession {
  private handlers = new Map<string, (details: MediaSessionActionDetails) => void>();
  private position: MediaPositionState = {};
  private meta: MediaMetadataInit | null = null;
  private state: MediaSessionPlaybackState = 'none';
  private last = '';
  private queued = false;

  get metadata() { return this.meta as MediaMetadata | null; }
  set metadata(value: MediaMetadata | null) { this.meta = value as MediaMetadataInit | null; this.publish(); }
  get playbackState() { return this.state; }
  set playbackState(value: MediaSessionPlaybackState) { this.state = value; this.publish(); }

  setActionHandler(action: string, handler: ((details: MediaSessionActionDetails) => void) | null) {
    if (handler) this.handlers.set(action, handler);
    else this.handlers.delete(action);
  }

  setPositionState(state: MediaPositionState = {}) {
    this.position = state;
    this.publish();
  }

  run(action: string, seekTime?: number) {
    this.handlers.get(action)?.({ action: action as MediaSessionAction, seekTime } as MediaSessionActionDetails);
  }

  /** Mehrere Änderungen desselben Moments gehen als eine Meldung hinaus. */
  private publish() {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      const json = this.meta
        ? JSON.stringify({
            title: this.meta.title ?? '', artist: this.meta.artist ?? '', album: this.meta.album ?? '',
            cover: this.meta.artwork?.at(-1)?.src ?? '', playing: this.state === 'playing',
            positionMs: Math.round((this.position.position ?? 0) * 1000),
            durationMs: Math.round((this.position.duration ?? 0) * 1000), speed: this.position.playbackRate ?? 1,
          })
        : '{}';
      if (json === this.last) return;
      this.last = json;
      native?.playback(json);
    });
  }
}

const session = new LocalMediaSession();
if (native) {
  Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true });
  window.MediaMetadata ??= class {
    constructor(init: MediaMetadataInit) { Object.assign(this, init); }
  } as unknown as typeof MediaMetadata;
}

window.sonoraLocal = {
  action: (name, seconds) => session.run(name, seconds),
  libraryChanged: () => {
    void Promise.all([ready, loadJson<NativeTrack[] | null>('/local/library.json', null)]).then(([backend, tracks]) => {
      if (!tracks) return;
      backend.library = new Library(tracks);
      window.sonoraRefresh?.();
    });
  },
  flush,
  back: () => {
    if (!document.querySelector('[aria-modal="true"]')) return false;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return true;
  },
  isHome: () => native?.isHome() ?? false,
  toggleHome: () => native?.toggleHome(),
  openSettings: () => native?.openSettings(),
};
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
