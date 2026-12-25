import unorm from 'unorm';

/**
 * Das Node für Android ist ohne ICU gebaut. Ihm fehlen `Intl` und
 * `normalize`, `localeCompare` vergleicht nur Zeichencodes, und `TextDecoder`
 * stürzt bei manchen Kodierungen ab. Hier steht Ersatz für das, was der
 * Sonora-Kern davon braucht. Regexe mit `\p{…}` rechnet schon der Build um.
 */

type Form = 'NFC' | 'NFD' | 'NFKC' | 'NFKD';

/** Zeichen bis U+02FF sind immer schon zusammengesetzt. */
const COMPOSED = /^[\0-\u02ff]*$/;
// eslint-disable-next-line no-control-regex
const ASCII = /^[\0-\x7f]*$/;

export function normalize(text: string, form: Form = 'NFC'): string {
  if (ASCII.test(text) || (form === 'NFC' && COMPOSED.test(text))) return text;
  switch (form) {
    case 'NFC':
      return unorm.nfc(text);
    case 'NFD':
      return unorm.nfd(text);
    case 'NFKC':
      return unorm.nfkc(text);
    case 'NFKD':
      return unorm.nfkd(text);
    default:
      throw new RangeError(`Unbekannte Form: ${String(form)}`);
  }
}

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const plain = (text: string): string =>
  (ASCII.test(text) ? text : normalize(text, 'NFD').replace(/[\u0300-\u036f]/g, ''))
    .toLowerCase()
    .replaceAll('ß', 'ss');

/** Sortiert „Ähre“ bei A ein und „apfel“ vor „Zebra“. */
export function compare(a: string, b: string): number {
  // Bei gleichem Wort kommt die kleine Schreibweise zuerst, wie mit ICU.
  return order(plain(a), plain(b)) || order(b, a);
}

/** Rechnet mit den Zeitzonen von Android. Das geht ohne Unterbrechung, also merkt es niemand. */
function inZone<T>(timeZone: string, read: () => T): T {
  const before = process.env.TZ;
  process.env.TZ = timeZone;
  try {
    return read();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

/** Unbekannte Zonen behandelt Android wie UTC und nennt sie auch so. */
function isKnown(timeZone: string): boolean {
  if (/^(UTC|GMT|Etc\/(UTC|GMT|UCT|Zulu|Universal|Greenwich))$/.test(timeZone)) {
    return true;
  }
  if (!/^[A-Za-z]+(\/[A-Za-z0-9_+-]+){1,2}$/.test(timeZone)) return false;
  const year = Date.UTC(2024, 0, 1);
  return inZone(timeZone, () =>
    // Irgendwann in der Geschichte wich jede echte Zone von UTC ab.
    [-3_000_000_000_000, -1_500_000_000_000, 0, year, year + 15_552_000_000].some(
      (at) => new Date(at).getTimezoneOffset() !== 0,
    ),
  );
}

export class DateTimeFormat {
  readonly #timeZone: string | undefined;

  constructor(_locale?: string, options: { timeZone?: string } = {}) {
    if (options.timeZone !== undefined && !isKnown(options.timeZone)) {
      throw new RangeError(`Invalid time zone specified: ${options.timeZone}`);
    }
    this.#timeZone = options.timeZone;
  }

  formatToParts(date: Date = new Date()): { type: string; value: string }[] {
    const read = () =>
      Object.entries({
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate(),
        hour: date.getHours(),
        minute: date.getMinutes(),
        second: date.getSeconds(),
      }).map(([type, value]) => ({ type, value: String(value) }));
    return this.#timeZone === undefined ? read() : inZone(this.#timeZone, read);
  }
}

const NativeDecoder = globalThis.TextDecoder;

export class SafeTextDecoder extends NativeDecoder {
  readonly #latin: boolean;
  readonly #strict: boolean;

  constructor(label = 'utf-8', options: TextDecoderOptions = {}) {
    const latin = /^(latin1|iso-8859-1|windows-1252|ascii|us-ascii)$/i.test(
      label.trim(),
    );
    super(latin ? 'utf-8' : label, { ignoreBOM: options.ignoreBOM ?? false });
    this.#latin = latin;
    this.#strict = options.fatal ?? false;
  }

  override get fatal(): boolean {
    return this.#strict;
  }

  override decode(
    input?: Parameters<TextDecoder['decode']>[0],
    options?: TextDecodeOptions,
  ): string {
    if (this.#latin) {
      if (!input) return '';
      const bytes = ArrayBuffer.isView(input)
        ? Buffer.from(input.buffer, input.byteOffset, input.byteLength)
        : Buffer.from(input);
      return bytes.toString('latin1');
    }
    const text = super.decode(input, options);
    if (this.#strict && text.includes('\ufffd')) {
      throw new TypeError('The encoded data was not valid');
    }
    return text;
  }
}

if (typeof Intl === 'undefined') {
  Object.assign(globalThis, {
    Intl: { DateTimeFormat },
    TextDecoder: SafeTextDecoder,
  });
  Object.defineProperties(String.prototype, {
    normalize: {
      configurable: true,
      writable: true,
      value(this: string, form?: Form) {
        return normalize(String(this), form);
      },
    },
    localeCompare: {
      configurable: true,
      writable: true,
      value(this: string, other: string) {
        return compare(String(this), String(other));
      },
    },
  });
}
