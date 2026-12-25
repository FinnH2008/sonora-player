/**
 * ISO/IEC 18004 QR Code Generator (Byte Mode, ECC Levels L/M/Q, Versions 1..6)
 * Zero external dependencies — returns the module matrix, `true` is dark.
 */

/** Fehlerkorrektur: L verkraftet rund 7 %, M 15 % und Q 25 % falsche Felder. */
export type QrErrorLevel = 'L' | 'M' | 'Q';

interface QrLayout {
  /** Datenwörter je Block. */
  blocks: readonly number[];
  ecPerBlock: number;
}

/** Versionen 1 bis 6; größere bräuchten zusätzliche Versionsfelder. */
const QR_LAYOUTS: Record<QrErrorLevel, readonly QrLayout[]> = {
  L: [
    { blocks: [19], ecPerBlock: 7 },
    { blocks: [34], ecPerBlock: 10 },
    { blocks: [55], ecPerBlock: 15 },
    { blocks: [80], ecPerBlock: 20 },
    { blocks: [108], ecPerBlock: 26 },
    { blocks: [68, 68], ecPerBlock: 18 },
  ],
  M: [
    { blocks: [16], ecPerBlock: 10 },
    { blocks: [28], ecPerBlock: 16 },
    { blocks: [44], ecPerBlock: 26 },
    { blocks: [32, 32], ecPerBlock: 18 },
    { blocks: [43, 43], ecPerBlock: 24 },
    { blocks: [27, 27, 27, 27], ecPerBlock: 16 },
  ],
  Q: [
    { blocks: [13], ecPerBlock: 13 },
    { blocks: [22], ecPerBlock: 22 },
    { blocks: [17, 17], ecPerBlock: 18 },
    { blocks: [24, 24], ecPerBlock: 26 },
    { blocks: [15, 15, 16, 16], ecPerBlock: 18 },
    { blocks: [19, 19, 19, 19], ecPerBlock: 24 },
  ],
};

const QR_LEVEL_BITS: Record<QrErrorLevel, number> = {
  L: 0b01,
  M: 0b00,
  Q: 0b11,
};
/** Moduskennung und Längenangabe belegen zusammen anderthalb Wörter. */
const QR_HEADER_WORDS = 3;

interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  layout: QrLayout;
  level: QrErrorLevel;
}

function specOf(level: QrErrorLevel, version: number): QrVersionSpec | null {
  const layout = QR_LAYOUTS[level][version - 1];
  if (!layout) return null;
  return {
    version,
    size: 17 + version * 4,
    dataCodewords: layout.blocks.reduce((sum, words) => sum + words, 0),
    layout,
    level,
  };
}

/** Höchste Fehlerkorrektur ab `wanted` abwärts, in die der Text noch passt. */
function chooseSpec(
  byteLength: number,
  wanted: QrErrorLevel,
): QrVersionSpec | null {
  const levels = (['Q', 'M', 'L'] as const).slice(
    ['Q', 'M', 'L'].indexOf(wanted),
  );
  for (const level of levels) {
    for (let version = 1; version <= QR_LAYOUTS[level].length; version += 1) {
      const spec = specOf(level, version);
      if (spec && byteLength + QR_HEADER_WORDS <= spec.dataCodewords) {
        return spec;
      }
    }
  }
  return null;
}

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255] ?? 0;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  const logA = GF_LOG[a] ?? 0;
  const logB = GF_LOG[b] ?? 0;
  return GF_EXP[logA + logB] ?? 0;
}

function buildReedSolomonGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i] ?? 1;
    for (let j = 0; j < poly.length; j++) {
      const p = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ p;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(p, factor);
    }
    poly = next;
  }
  return poly;
}

function computeReedSolomonEc(data: Uint8Array, ecLength: number): Uint8Array {
  const gen = buildReedSolomonGenerator(ecLength);
  const msg = new Uint8Array(data.length + ecLength);
  msg.set(data, 0);

  for (let i = 0; i < data.length; i++) {
    const coef = msg[i] ?? 0;
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        msg[i + j] = (msg[i + j] ?? 0) ^ gfMul(gen[j] ?? 0, coef);
      }
    }
  }
  return msg.slice(data.length);
}

function computeBchFormatInfo(
  level: QrErrorLevel,
  maskPattern: number,
): number {
  const data = (QR_LEVEL_BITS[level] << 3) | (maskPattern & 0b111);
  let rem = data << 10;
  const generator = 0b10100110111;
  for (let bit = 14; bit >= 10; bit--) {
    if ((rem >>> bit) & 1) {
      rem ^= generator << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

export function encodeQrMatrix(
  text: string,
  errorLevel: QrErrorLevel = 'L',
): boolean[][] {
  const utf8Bytes = new TextEncoder().encode(text);
  const spec = chooseSpec(utf8Bytes.length, errorLevel) ?? specOf('L', 6);
  if (!spec) return [];
  const payload = utf8Bytes.slice(0, spec.dataCodewords - QR_HEADER_WORDS);

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte mode (0100)
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for versions 1..9)
  pushBits(payload.length, 8);
  for (const b of payload) {
    pushBits(b, 8);
  }
  // Terminator (up to 4 zero bits)
  const maxBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, Math.max(0, maxBits - bits.length));
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const dataWords = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) {
      byte = (byte << 1) | (bits[i * 8 + b] ?? 0);
    }
    dataWords[i] = byte;
  }
  let padToggle = true;
  for (let i = bits.length / 8; i < spec.dataCodewords; i++) {
    dataWords[i] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }

  // Split into blocks and compute Reed-Solomon EC
  const { blocks, ecPerBlock } = spec.layout;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let blockStart = 0;
  for (const blockSize of blocks) {
    const slice = dataWords.slice(blockStart, blockStart + blockSize);
    blockStart += blockSize;
    dataBlocks.push(slice);
    ecBlocks.push(computeReedSolomonEc(slice, ecPerBlock));
  }

  const finalCodewords: number[] = [];
  for (const [parts, longest] of [
    [dataBlocks, Math.max(...blocks)],
    [ecBlocks, ecPerBlock],
  ] as const) {
    for (let i = 0; i < longest; i++) {
      for (const part of parts) {
        const word = part[i];
        if (word !== undefined) finalCodewords.push(word);
      }
    }
  }

  const size = spec.size;
  const modules: boolean[][] = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false),
  );
  const isFunction: boolean[][] = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false),
  );

  const setFunctionModule = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    const mRow = modules[r];
    const fRow = isFunction[r];
    if (mRow && fRow) {
      mRow[c] = dark;
      fRow[c] = true;
    }
  };

  // Finder patterns + separators
  const drawFinder = (topR: number, leftC: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = topR + dr;
        const c = leftC + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter =
          dr >= 0 &&
          dr <= 6 &&
          dc >= 0 &&
          dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6);
        const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunctionModule(r, c, inOuter || inInner);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunctionModule(6, i, i % 2 === 0);
    setFunctionModule(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = spec.version > 1 ? [6, size - 7] : [];
  for (const cy of centers) {
    for (const cx of centers) {
      const overlapsFinder =
        (cy <= 8 && cx <= 8) ||
        (cy <= 8 && cx >= size - 9) ||
        (cy >= size - 9 && cx <= 8);
      if (overlapsFinder) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dy), Math.abs(dx));
          setFunctionModule(cy + dy, cx + dx, dist !== 1);
        }
      }
    }
  }

  // Dark module & reserve format info areas
  setFunctionModule(4 * spec.version + 9, 8, true);
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      if (!isFunction[8]?.[i]) setFunctionModule(8, i, false);
      if (!isFunction[i]?.[8]) setFunctionModule(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    if (!isFunction[8]?.[size - 1 - i]) {
      setFunctionModule(8, size - 1 - i, false);
    }
    if (!isFunction[size - 1 - i]?.[8]) {
      setFunctionModule(size - 1 - i, 8, false);
    }
  }

  // Place data bits in zigzag upward/downward 2-column strips
  let bitIdx = 0;
  const totalBits = finalCodewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = rightCol - j;
        if (isFunction[r]?.[c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          const word = finalCodewords[bitIdx >>> 3] ?? 0;
          dark = ((word >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        // Apply mask pattern 0: (r + c) % 2 === 0
        if ((r + c) % 2 === 0) {
          dark = !dark;
        }
        const mRow = modules[r];
        if (mRow) {
          mRow[c] = dark;
        }
      }
    }
    upward = !upward;
  }

  // Write format info bits for mask 0
  const formatBits = computeBchFormatInfo(spec.level, 0);
  for (let i = 0; i <= 5; i++) {
    setFunctionModule(8, i, ((formatBits >>> i) & 1) === 1);
  }
  setFunctionModule(8, 7, ((formatBits >>> 6) & 1) === 1);
  setFunctionModule(8, 8, ((formatBits >>> 7) & 1) === 1);
  setFunctionModule(7, 8, ((formatBits >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i++) {
    setFunctionModule(14 - i, 8, ((formatBits >>> i) & 1) === 1);
  }
  for (let i = 0; i < 8; i++) {
    setFunctionModule(8, size - 1 - i, ((formatBits >>> i) & 1) === 1);
  }
  for (let i = 8; i < 15; i++) {
    setFunctionModule(size - 15 + i, 8, ((formatBits >>> i) & 1) === 1);
  }

  return modules;
}
