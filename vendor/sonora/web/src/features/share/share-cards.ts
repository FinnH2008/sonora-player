import { mixHex } from '../../studio/filter-worlds.js';
import type { ExtractedCoverPalette } from '../player/cover-colors.js';
import { type FittedText, fitText, type MeasureText } from './card-text.js';

export type ShareLook = 'vinyl' | 'sound' | 'strips' | 'line' | 'year';

export interface ShareCardModel {
  title: string;
  artist: string;
  cover: CanvasImageSource | null;
  palette: ExtractedCoverPalette;
  /** Lautstärkeverlauf des Titels, 0 bis 1. */
  peaks: readonly number[];
  line: string | null;
  year: ShareYear | null;
}

export interface ShareYear {
  year: number;
  minutes: number;
  rows: readonly { label: string; value: string }[];
}

export interface CardSize {
  width: number;
  height: number;
}

export const CARD_SIZES = {
  story: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
} as const satisfies Record<string, CardSize>;

/** So lang ist ein Durchlauf, danach beginnt die Bewegung nahtlos von vorn. */
export const LOOP_SECONDS = 6;

const TAU = Math.PI * 2;
const DISPLAY = "'Inter Tight Variable', 'Inter Variable', sans-serif";
const BODY = "'Inter Variable', sans-serif";
const PAPER = '#f4f4f2';

type Pen = CanvasRenderingContext2D;

function wave(time: number, turns: number, shift = 0): number {
  return Math.sin((time / LOOP_SECONDS) * TAU * turns + shift);
}

function measureWith(pen: Pen, weight: number): MeasureText {
  return (text, size) => {
    pen.font = `${String(weight)} ${String(size)}px ${DISPLAY}`;
    return pen.measureText(text).width;
  };
}

/** Farbfeld aus dem Cover, dunkel genug für weiße Schrift. */
function paintLight(
  pen: Pen,
  size: CardSize,
  model: ShareCardModel,
  t: number,
) {
  const { width, height } = size;
  const { mesh1Hex, mesh2Hex, mesh3Hex } = model.palette;
  pen.fillStyle = mixHex(mesh3Hex, '#08080a', 0.72);
  pen.fillRect(0, 0, width, height);
  const spots = [
    { color: mesh1Hex, x: 0.16, y: 0.14, r: 0.95, shift: 0 },
    { color: mesh2Hex, x: 0.92, y: 0.46, r: 0.85, shift: 2.1 },
    { color: mesh1Hex, x: 0.3, y: 1, r: 0.8, shift: 4.2 },
  ];
  for (const spot of spots) {
    const x = (spot.x + 0.09 * wave(t, 1, spot.shift)) * width;
    const y = (spot.y + 0.05 * wave(t, 1, spot.shift + 1.6)) * height;
    const radius = spot.r * width;
    const glow = pen.createRadialGradient(x, y, 0, x, y, radius);
    const color = mixHex(spot.color, '#08080a', 0.28);
    glow.addColorStop(0, color);
    glow.addColorStop(1, `${color}00`);
    pen.fillStyle = glow;
    pen.fillRect(0, 0, width, height);
  }
}

/** Dunkelt den unteren Teil ab, dort steht die Schrift. */
function paintShade(pen: Pen, { width, height }: CardSize, from: number) {
  const shade = pen.createLinearGradient(0, height * from, 0, height);
  shade.addColorStop(0, 'rgba(6, 6, 8, 0)');
  shade.addColorStop(1, 'rgba(6, 6, 8, 0.72)');
  pen.fillStyle = shade;
  pen.fillRect(0, height * from, width, height * (1 - from));
}

function paintCover(
  pen: Pen,
  model: ShareCardModel,
  x: number,
  y: number,
  side: number,
) {
  if (model.cover) {
    pen.drawImage(model.cover, x, y, side, side);
    return;
  }
  const fill = pen.createLinearGradient(x, y, x + side, y + side);
  fill.addColorStop(0, model.palette.mesh1Hex);
  fill.addColorStop(1, mixHex(model.palette.mesh2Hex, '#08080a', 0.4));
  pen.fillStyle = fill;
  pen.fillRect(x, y, side, side);
  pen.fillStyle = PAPER;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.font = `800 ${String(side * 0.42)}px ${DISPLAY}`;
  pen.fillText(
    (model.title.trim().at(0) ?? 'S').toUpperCase(),
    x + side / 2,
    y + side / 2,
  );
}

function clipRound(
  pen: Pen,
  x: number,
  y: number,
  side: number,
  radius: number,
) {
  pen.beginPath();
  pen.roundRect(x, y, side, side, radius);
  pen.clip();
}

function paintLines(
  pen: Pen,
  text: FittedText,
  x: number,
  top: number,
  weight: number,
  leading: number,
): number {
  pen.textBaseline = 'alphabetic';
  pen.font = `${String(weight)} ${String(text.size)}px ${DISPLAY}`;
  text.lines.forEach((line, index) => {
    pen.fillText(line, x, top + text.size * (0.82 + index * leading));
  });
  return top + text.size * leading * text.lines.length;
}

/** Titel und Interpret unten links, dazu klein der Absender. */
function paintCredits(
  pen: Pen,
  { width, height }: CardSize,
  model: ShareCardModel,
) {
  const margin = width * 0.075;
  const box = width - margin * 2;
  const title = fitText(
    model.title,
    { width: box, maxLines: 2, from: width * 0.115, to: width * 0.05 },
    measureWith(pen, 800),
  );
  const artist = fitText(
    model.artist,
    { width: box, maxLines: 1, from: width * 0.048, to: width * 0.034 },
    measureWith(pen, 500),
  );
  const bottom = height - margin * (height > width ? 1.9 : 1.1);
  const titleHeight = title.size * title.lines.length;
  pen.fillStyle = PAPER;
  pen.textAlign = 'left';
  paintLines(
    pen,
    title,
    margin,
    bottom - titleHeight - artist.size * 1.7,
    800,
    1,
  );
  pen.globalAlpha = 0.8;
  paintLines(pen, artist, margin, bottom - artist.size, 500, 1);
  pen.globalAlpha = 1;
}

function paintSignature(pen: Pen, { width, height }: CardSize, sender: string) {
  const margin = width * 0.075;
  pen.fillStyle = PAPER;
  pen.globalAlpha = 0.75;
  pen.textAlign = 'left';
  pen.textBaseline = 'top';
  pen.font = `600 ${String(width * 0.032)}px ${BODY}`;
  pen.fillText(sender, margin, height > width ? height * 0.062 : margin);
  pen.globalAlpha = 1;
}

/** Die Platte rollt aus der Hülle und dreht sich, das Cover ist ihr Etikett. */
function drawVinyl(pen: Pen, size: CardSize, model: ShareCardModel, t: number) {
  const { width, height } = size;
  paintLight(pen, size, model, t);
  paintShade(pen, size, 0.55);
  const isTall = height > width;
  const side = width * (isTall ? 0.66 : 0.5);
  const x = width * 0.075;
  const y = isTall ? height * 0.2 : height * 0.13;
  const radius = side * 0.485;
  const pull = side * (0.4 + 0.045 * wave(t, 1));
  const cx = x + side / 2 + pull;
  const cy = y + side / 2;

  pen.save();
  pen.shadowColor = 'rgba(0, 0, 0, 0.55)';
  pen.shadowBlur = width * 0.05;
  pen.shadowOffsetY = width * 0.025;
  pen.fillStyle = '#0c0c0e';
  pen.beginPath();
  pen.arc(cx, cy, radius, 0, TAU);
  pen.fill();
  pen.restore();
  pen.lineWidth = Math.max(1, width / 900);
  for (let ring = 0; ring < 34; ring += 1) {
    pen.strokeStyle = `rgba(255, 255, 255, ${ring % 9 === 0 ? '0.13' : '0.05'})`;
    pen.beginPath();
    pen.arc(cx, cy, radius * (0.44 + ring * 0.0162), 0, TAU);
    pen.stroke();
  }
  // Das Licht steht still, nur die Platte dreht sich darunter.
  for (const angle of [-0.7, Math.PI - 0.7]) {
    const shine = pen.createConicGradient(angle - 0.32, cx, cy);
    shine.addColorStop(0, 'rgba(255, 255, 255, 0)');
    shine.addColorStop(0.05, 'rgba(255, 255, 255, 0.24)');
    shine.addColorStop(0.1, 'rgba(255, 255, 255, 0)');
    shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
    pen.fillStyle = shine;
    pen.beginPath();
    pen.arc(cx, cy, radius, 0, TAU);
    pen.fill();
  }
  pen.save();
  pen.translate(cx, cy);
  pen.rotate((t / LOOP_SECONDS) * TAU * 3);
  pen.beginPath();
  pen.arc(0, 0, radius * 0.38, 0, TAU);
  pen.clip();
  paintCover(pen, model, -radius * 0.38, -radius * 0.38, radius * 0.76);
  pen.restore();
  pen.fillStyle = '#0c0c0e';
  pen.beginPath();
  pen.arc(cx, cy, radius * 0.03, 0, TAU);
  pen.fill();

  pen.save();
  pen.shadowColor = 'rgba(0, 0, 0, 0.6)';
  pen.shadowBlur = width * 0.06;
  pen.shadowOffsetX = width * 0.012;
  pen.fillStyle = '#111';
  pen.fillRect(x, y, side, side);
  pen.restore();
  pen.save();
  clipRound(pen, x, y, side, side * 0.012);
  paintCover(pen, model, x, y, side);
  pen.restore();
}

/** Der Titel als Klangblume: jeder Strahl ist ein Moment des Stücks. */
function drawSound(pen: Pen, size: CardSize, model: ShareCardModel, t: number) {
  const { width, height } = size;
  paintLight(pen, size, model, t);
  paintShade(pen, size, 0.6);
  const isTall = height > width;
  const cx = width / 2;
  const cy = isTall ? height * 0.39 : height * 0.36;
  const inner = width * (isTall ? 0.25 : 0.17);
  const reach = width * (isTall ? 0.19 : 0.13);
  const count = 132;
  const accent = mixHex(model.palette.accentHex, PAPER, 0.45);
  pen.lineCap = 'round';
  pen.lineWidth = (inner * TAU) / count / 1.9;
  for (let i = 0; i < count; i += 1) {
    const along = i / count;
    const peak = samplePeak(model.peaks, along);
    // Eine Welle läuft einmal je Durchlauf um das Cover herum.
    const crest = Math.max(0, Math.cos((along - t / LOOP_SECONDS) * TAU)) ** 6;
    const length = reach * (0.1 + peak * 0.72) * (0.72 + crest * 0.55);
    const angle = along * TAU - Math.PI / 2;
    const from = inner + width * 0.028;
    pen.strokeStyle = crest > 0.08 ? mixHex(accent, PAPER, crest) : accent;
    pen.globalAlpha = 0.62 + crest * 0.38;
    pen.beginPath();
    pen.moveTo(cx + Math.cos(angle) * from, cy + Math.sin(angle) * from);
    pen.lineTo(
      cx + Math.cos(angle) * (from + length),
      cy + Math.sin(angle) * (from + length),
    );
    pen.stroke();
  }
  pen.globalAlpha = 1;
  pen.save();
  pen.translate(cx, cy);
  pen.beginPath();
  pen.arc(0, 0, inner * (1 + 0.012 * wave(t, 6)), 0, TAU);
  pen.clip();
  paintCover(pen, model, -inner * 1.02, -inner * 1.02, inner * 2.04);
  pen.restore();
}

export function samplePeak(peaks: readonly number[], along: number): number {
  if (peaks.length === 0) {
    // Ohne Messwerte eine ruhige, gleichbleibende Form
    return 0.45 + 0.3 * Math.sin(along * 41) * Math.sin(along * 17 + 1);
  }
  const max = Math.max(0.05, ...peaks);
  const value =
    peaks[Math.min(peaks.length - 1, Math.floor(along * peaks.length))];
  return Math.min(1, Math.max(0, (value ?? 0) / max));
}

/** Das Cover in Bahnen zerlegt, die wie Wellen gegeneinander laufen. */
function drawStrips(
  pen: Pen,
  size: CardSize,
  model: ShareCardModel,
  t: number,
) {
  const { width, height } = size;
  pen.fillStyle = mixHex(model.palette.mesh3Hex, '#08080a', 0.78);
  pen.fillRect(0, 0, width, height);
  const strips = 9;
  const side = Math.max(width, height * 0.72);
  const stripWidth = width / strips;
  for (let i = 0; i < strips; i += 1) {
    const phase = i * 0.62;
    const shift = height * 0.055 * wave(t, 1, phase);
    const zoom = 1.14 + 0.07 * wave(t, 1, phase + 1.3);
    pen.save();
    pen.beginPath();
    pen.rect(i * stripWidth, 0, stripWidth + 1, height);
    pen.clip();
    const grown = side * zoom;
    paintCover(
      pen,
      model,
      (width - grown) / 2 + stripWidth * 0.55 * wave(t, 1, phase + 0.6),
      height * 0.36 - grown / 2 + shift,
      grown,
    );
    // Lichtkante, damit die Bahnen wie gefaltetes Papier wirken
    const edge = pen.createLinearGradient(
      i * stripWidth,
      0,
      (i + 1) * stripWidth,
      0,
    );
    const light = 0.5 + 0.5 * wave(t, 1, phase + 0.6);
    edge.addColorStop(0, `rgba(255, 255, 255, ${String(0.2 * light)})`);
    edge.addColorStop(0.35, 'rgba(255, 255, 255, 0)');
    edge.addColorStop(1, `rgba(0, 0, 0, ${String(0.2 + 0.34 * light)})`);
    pen.fillStyle = edge;
    pen.fillRect(i * stripWidth, 0, stripWidth + 1, height);
    pen.restore();
  }
  const base = mixHex(model.palette.mesh3Hex, '#08080a', 0.82);
  const foot = pen.createLinearGradient(0, height * 0.42, 0, height * 0.86);
  foot.addColorStop(0, `${base}00`);
  foot.addColorStop(1, base);
  pen.fillStyle = foot;
  pen.fillRect(0, height * 0.42, width, height * 0.58);
  const head = pen.createLinearGradient(0, 0, 0, height * 0.16);
  head.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  head.addColorStop(1, 'rgba(0, 0, 0, 0)');
  pen.fillStyle = head;
  pen.fillRect(0, 0, width, height * 0.16);
}

/** Eine Zeile aus dem Song, die Wort für Wort aufleuchtet. */
function drawLine(pen: Pen, size: CardSize, model: ShareCardModel, t: number) {
  const { width, height } = size;
  paintLight(pen, size, model, t);
  paintShade(pen, size, 0.6);
  const isTall = height > width;
  const margin = width * 0.075;
  const text = fitText(
    model.line ?? model.title,
    {
      width: width - margin * 2,
      maxLines: isTall ? 8 : 5,
      from: width * 0.15,
      to: width * 0.055,
    },
    measureWith(pen, 800),
  );
  const measure = measureWith(pen, 800);
  const leading = 1.06;
  const blockHeight = text.size * leading * text.lines.length;
  const top = (isTall ? height * 0.42 : height * 0.4) - blockHeight / 2;
  const words = text.lines.flatMap((line, row) => {
    let x = margin;
    return line.split(' ').map((word) => {
      const placed = { word, x, row };
      x += measure(`${word} `, text.size);
      return placed;
    });
  });
  pen.textAlign = 'left';
  pen.textBaseline = 'alphabetic';
  // Zwei Drittel des Durchlaufs singen, dann leuchtet die ganze Zeile.
  const sung = (t / LOOP_SECONDS) * 1.5 * words.length;
  words.forEach((item, index) => {
    const glow = Math.min(1, Math.max(0, sung - index + 0.35));
    pen.font = `800 ${String(text.size)}px ${DISPLAY}`;
    pen.fillStyle = PAPER;
    pen.globalAlpha = 0.32 + 0.68 * glow;
    pen.fillText(
      item.word,
      item.x,
      top +
        text.size * (0.82 + item.row * leading) -
        Math.sin(Math.min(1, glow) * Math.PI) * text.size * 0.07,
    );
  });
  pen.globalAlpha = 1;
}

function paintLineCredits(pen: Pen, size: CardSize, model: ShareCardModel) {
  const { width, height } = size;
  const margin = width * 0.075;
  const side = width * 0.15;
  const y = height - margin * (height > width ? 1.9 : 1) - side;
  pen.save();
  clipRound(pen, margin, y, side, side * 0.14);
  paintCover(pen, model, margin, y, side);
  pen.restore();
  const x = margin + side + width * 0.035;
  const box = { width: width - x - margin, maxLines: 1 };
  pen.fillStyle = PAPER;
  pen.textAlign = 'left';
  paintLines(
    pen,
    fitText(
      model.title,
      { ...box, from: width * 0.05, to: width * 0.034 },
      measureWith(pen, 700),
    ),
    x,
    y + side * 0.18,
    700,
    1,
  );
  pen.globalAlpha = 0.8;
  paintLines(
    pen,
    fitText(
      model.artist,
      { ...box, from: width * 0.038, to: width * 0.03 },
      measureWith(pen, 500),
    ),
    x,
    y + side * 0.58,
    500,
    1,
  );
  pen.globalAlpha = 1;
}

/** Das Musikjahr: Jahresringe wie bei einem Baum, darüber die Zahlen. */
function drawYear(pen: Pen, size: CardSize, model: ShareCardModel, t: number) {
  const { width, height } = size;
  const year = model.year;
  if (!year) return;
  paintLight(pen, size, model, t);
  const isTall = height > width;
  const margin = width * 0.075;
  pen.lineWidth = width * 0.0032;
  for (let ring = 0; ring < 26; ring += 1) {
    const base = width * (0.06 + ring * 0.042);
    pen.strokeStyle = PAPER;
    pen.globalAlpha = 0.06 + 0.2 * Math.max(0, wave(t, 1, -ring * 0.36)) ** 3;
    pen.beginPath();
    for (let step = 0; step <= 90; step += 1) {
      const angle = (step / 90) * TAU;
      const radius =
        base *
        (1 +
          0.05 * Math.sin(angle * 3 + ring * 0.4) +
          0.025 * Math.sin(angle * 7 - ring * 0.7 + (t / LOOP_SECONDS) * TAU));
      const x = width * 0.84 + Math.cos(angle) * radius;
      const y = height * 0.2 + Math.sin(angle) * radius;
      if (step === 0) pen.moveTo(x, y);
      else pen.lineTo(x, y);
    }
    pen.stroke();
  }
  pen.globalAlpha = 1;
  paintShade(pen, size, 0.4);

  pen.fillStyle = PAPER;
  pen.textAlign = 'left';
  const heading = fitText(
    `Mein ${String(year.year)}`,
    { width: width * 0.85, maxLines: 1, from: width * 0.19, to: width * 0.1 },
    measureWith(pen, 800),
  );
  let y = isTall ? height * 0.22 : height * 0.15;
  y = paintLines(pen, heading, margin, y, 800, 1.1);
  const minutes = fitText(
    `${year.minutes.toLocaleString('de-DE')} Minuten Musik`,
    { width: width * 0.85, maxLines: 1, from: width * 0.062, to: width * 0.04 },
    measureWith(pen, 600),
  );
  paintLines(pen, minutes, margin, y + width * 0.012, 600, 1);

  const rowHeight = isTall ? height * 0.076 : height * 0.1;
  const rowsTop =
    height - margin * (isTall ? 1.9 : 0.9) - rowHeight * year.rows.length;
  year.rows.forEach((row, index) => {
    const top = rowsTop + rowHeight * index;
    pen.globalAlpha = 0.28;
    pen.fillRect(margin, top, width - margin * 2, Math.max(1, width / 600));
    pen.globalAlpha = 0.8;
    pen.font = `500 ${String(width * 0.036)}px ${BODY}`;
    pen.textBaseline = 'middle';
    pen.textAlign = 'left';
    pen.fillText(row.label, margin, top + rowHeight / 2);
    pen.globalAlpha = 1;
    const value = fitText(
      row.value,
      {
        width: width * 0.56,
        maxLines: 1,
        from: width * 0.054,
        to: width * 0.034,
      },
      measureWith(pen, 700),
    );
    pen.font = `700 ${String(value.size)}px ${DISPLAY}`;
    pen.textAlign = 'right';
    pen.fillText(value.lines[0] ?? '', width - margin, top + rowHeight / 2);
  });
}

/** Zeichnet eine Karte zu einem Zeitpunkt. Gleiche Zeit, gleiches Bild. */
export function drawShareCard(
  pen: Pen,
  size: CardSize,
  look: ShareLook,
  model: ShareCardModel,
  timeSec: number,
  sender: string,
): void {
  const t = ((timeSec % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
  pen.save();
  pen.globalAlpha = 1;
  if (look === 'vinyl') drawVinyl(pen, size, model, t);
  else if (look === 'sound') drawSound(pen, size, model, t);
  else if (look === 'strips') drawStrips(pen, size, model, t);
  else if (look === 'line') drawLine(pen, size, model, t);
  else drawYear(pen, size, model, t);
  if (look === 'line') paintLineCredits(pen, size, model);
  else if (look !== 'year') paintCredits(pen, size, model);
  paintSignature(pen, size, sender);
  pen.restore();
}
