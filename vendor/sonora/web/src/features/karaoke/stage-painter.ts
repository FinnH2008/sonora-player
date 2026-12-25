export interface StageScene {
  width: number;
  height: number;
  /** Laufende Zeit in Sekunden, bei reduzierter Bewegung fest. */
  time: number;
  level: number;
  beat: number;
  /** Anteil des Songs, der gesungen ist: So viele Lichter sind an. */
  progress: number;
  /** 0 ruhig, 1 Applaus */
  cheer: number;
  colors: readonly [string, string, string];
}

/** Platz für die Bedienung vor dem Publikum. */
const RAIL_HEIGHT = 84;

interface Fan {
  x: number;
  row: number;
  size: number;
  seed: number;
}

/** Fester Zufall, damit das Publikum bei jedem Bild dasselbe ist. */
function chance(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

/** Zwei Reihen Köpfe, hinten kleiner und dichter. */
export function buildCrowd(width: number, height: number): Fan[] {
  const fans: Fan[] = [];
  for (const row of [0, 1]) {
    const size =
      Math.min(height * 0.045, width * 0.075) * (row === 0 ? 0.72 : 1);
    const step = size * 2.5;
    const count = Math.ceil(width / step) + 1;
    for (let i = 0; i < count; i += 1) {
      const seed = i * 7.3 + row * 91;
      fans.push({
        x: (i + (chance(seed) - 0.5) * 0.7 + row * 0.5) * step,
        row,
        size: size * (0.88 + chance(seed + 1) * 0.28),
        seed,
      });
    }
  }
  return fans;
}

let glowSprite: HTMLCanvasElement | null = null;

/** Ein Handylicht, einmal gemalt und dann nur noch gestempelt. */
function lampGlow(): HTMLCanvasElement {
  if (glowSprite) return glowSprite;
  const radius = 64;
  const sprite = document.createElement('canvas');
  sprite.width = radius * 2;
  sprite.height = radius * 2;
  const pen = sprite.getContext('2d');
  if (pen) {
    const glow = pen.createRadialGradient(
      radius,
      radius,
      0,
      radius,
      radius,
      radius,
    );
    glow.addColorStop(0, 'rgba(255, 255, 250, 1)');
    glow.addColorStop(0.09, 'rgba(255, 250, 232, 0.95)');
    glow.addColorStop(0.16, 'rgba(255, 240, 205, 0.34)');
    glow.addColorStop(0.45, 'rgba(255, 232, 185, 0.1)');
    glow.addColorStop(1, 'rgba(255, 232, 185, 0)');
    pen.fillStyle = glow;
    pen.fillRect(0, 0, radius * 2, radius * 2);
  }
  glowSprite = sprite;
  return sprite;
}

function paintBeams(pen: CanvasRenderingContext2D, scene: StageScene): void {
  const { width, height, time, level, beat, colors } = scene;
  pen.globalCompositeOperation = 'lighter';
  const count = width < 700 ? 4 : 6;
  const reach = height * 1.05;
  for (let i = 0; i < count; i += 1) {
    const x = ((i + 0.5) / count) * width;
    const swing =
      Math.sin(time * (0.42 + (i % 3) * 0.09) + i * 1.7) * 0.34 +
      (0.5 - (i + 0.5) / count) * 0.5;
    const spread = reach * (0.075 + beat * 0.03);
    pen.save();
    pen.translate(x, -height * 0.03);
    pen.rotate(swing);
    const beam = pen.createLinearGradient(0, 0, 0, reach);
    const color = colors[i % colors.length] ?? colors[0];
    beam.addColorStop(0, color);
    beam.addColorStop(1, `${color}00`);
    pen.fillStyle = beam;
    pen.globalAlpha = Math.min(1, 0.3 + level * 0.45 + beat * 0.25);
    // Zwei Kegel übereinander: weicher Rand, heller Kern
    for (const part of [1, 0.45]) {
      pen.beginPath();
      pen.moveTo(-6 * part, 0);
      pen.lineTo(6 * part, 0);
      pen.lineTo(spread * part, reach);
      pen.lineTo(-spread * part, reach);
      pen.closePath();
      pen.fill();
    }
    pen.restore();
  }
  pen.globalAlpha = 1;
  pen.globalCompositeOperation = 'source-over';
}

function paintFan(
  pen: CanvasRenderingContext2D,
  fan: Fan,
  scene: StageScene,
): void {
  const { height, time, beat, cheer, progress } = scene;
  const { size, seed } = fan;
  const isFront = fan.row === 1;
  const hop =
    beat * size * 0.35 +
    cheer * Math.abs(Math.sin(time * 7 + seed)) * size * 0.9;
  const x = fan.x;
  const y = height - RAIL_HEIGHT - size * (isFront ? 0.6 : 2) - hop;
  // Alle schwenken gemeinsam, jede Person ein wenig versetzt.
  const sway = Math.sin(time * 1.7 + chance(seed + 2) * 0.9) * size;
  pen.fillStyle = isFront ? '#050507' : '#101017';
  pen.strokeStyle = pen.fillStyle;
  pen.beginPath();
  pen.arc(x + sway * 0.12, y, size * 0.62, 0, Math.PI * 2);
  pen.ellipse(x, y + size * 1.75, size * 1.15, size * 1.2, 0, 0, Math.PI * 2);
  pen.rect(x - size * 1.15, y + size * 1.75, size * 2.3, height);
  pen.fill();

  const wantsLight = chance(seed + 3);
  const isLit = wantsLight < progress * 0.9;
  if (!isLit && cheer < 0.05 && chance(seed + 4) > 0.3) return;
  const side = chance(seed + 5) < 0.5 ? -1 : 1;
  const handX = x + side * size * 0.95 + sway;
  const handY = y - size * (1.5 + chance(seed + 6) * 0.7);
  pen.lineWidth = size * 0.36;
  pen.lineCap = 'round';
  pen.beginPath();
  pen.moveTo(x + side * size * 0.75, y + size * 1.2);
  pen.quadraticCurveTo(x + side * size * 1.25, y - size * 0.2, handX, handY);
  pen.stroke();
  if (!isLit) return;
  const glowSize = size * (1.5 + beat * 0.8);
  pen.drawImage(
    lampGlow(),
    handX - glowSize,
    handY - glowSize,
    glowSize * 2,
    glowSize * 2,
  );
}

/** Scheinwerfer, Bühnenlicht und das Publikum, das nach und nach leuchtet. */
export function paintStage(
  pen: CanvasRenderingContext2D,
  scene: StageScene,
  crowd: readonly Fan[],
): void {
  const { width, height, colors, level } = scene;
  pen.globalAlpha = 1;
  pen.fillStyle = '#07070a';
  pen.fillRect(0, 0, width, height);
  paintBeams(pen, scene);
  const floor = pen.createRadialGradient(
    width / 2,
    height,
    0,
    width / 2,
    height,
    Math.max(width, height) * 0.6,
  );
  floor.addColorStop(0, colors[0]);
  floor.addColorStop(1, `${colors[0]}00`);
  pen.fillStyle = floor;
  pen.globalAlpha = 0.3 + level * 0.3;
  pen.fillRect(0, 0, width, height);
  pen.globalAlpha = 1;
  for (const fan of crowd) paintFan(pen, fan, scene);
}
