/**
 * Läuft vor der Sonora-Oberfläche und verbindet sie mit Android: Mediensteuerung,
 * Zurück-Taste und die Zeilen im Menü. Gegenstück in Kotlin: WebBridge.kt
 */
export interface UpdateState {
  status: 'idle' | 'checking' | 'loading' | 'ready' | 'installing' | 'current' | 'failed';
  current: string;
  version: string | null;
  progress: number;
  problem: string | null;
  automatic: boolean;
}

interface NativeBridge {
  /** Leeres JSON-Objekt = nichts läuft. */
  playback(json: string): void;
  isHome(): boolean;
  toggleHome(): void;
  openSettings(): void;
  updateState(): string;
  lookForUpdate(): void;
  installUpdate(): void;
  setAutomaticUpdates(value: boolean): void;
  share(name: string, type: string, base64: string): void;
}

declare global {
  interface Window {
    SonoraNative?: NativeBridge;
    sonoraLocal?: {
      action(name: string, seconds?: number): void;
      libraryChanged(): void;
      updateChanged(): void;
      /** Schließt das oberste Fenster. false = keins offen. */
      back(): boolean;
    };
    /** Gesetzt in main.tsx, siehe patches.ts. */
    sonoraRefresh?: () => void;
  }
}

const native = window.SonoraNative;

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

/** Teilen kennt die WebView nicht. Musikkarten gehen deshalb über Android. */
async function share({ files }: ShareData): Promise<void> {
  const file = files?.[0];
  if (!file || !native) return;
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(String(reader.result));
    };
    reader.onerror = () => {
      reject(new Error('Bild nicht lesbar'));
    };
    reader.readAsDataURL(file);
  });
  native.share(file.name, file.type, url.slice(url.indexOf(',') + 1));
}
if (native) {
  Object.defineProperties(navigator, {
    share: { value: share, configurable: true },
    canShare: {
      value: ({ files }: ShareData = {}) => files?.length === 1,
      configurable: true,
    },
  });
}

/** Beim Einlesen kommen Titel im Sekundentakt; so oft muss niemand neu laden. */
const REFRESH_GAP_MS = 3000;
let refreshTimer = 0;
let refreshedAt = 0;

if (native) {
  window.sonoraLocal = {
    action: (name, seconds) => {
      session.run(name, seconds);
    },
    libraryChanged: () => {
      refreshTimer ||= window.setTimeout(
        () => {
          refreshTimer = 0;
          refreshedAt = Date.now();
          window.sonoraRefresh?.();
        },
        Math.max(0, refreshedAt + REFRESH_GAP_MS - Date.now()),
      );
    },
    updateChanged: () => {
      window.dispatchEvent(new Event('sonora:update'));
    },
    back: () => {
      if (!document.querySelector('[aria-modal="true"]')) return false;
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      return true;
    },
  };
}
