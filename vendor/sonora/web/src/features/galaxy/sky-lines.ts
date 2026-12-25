import {
  type GalaxyCamera,
  type GalaxyViewport,
  type PlacedStar,
  projectPoint,
  type ScreenPoint,
  starCss,
} from './galaxy-camera.js';

const TAU = Math.PI * 2;

/** Alles, was über den Sternen gezeichnet wird: Spur, Sternbild, Leuchtringe. */
export interface SkyLinesFrame {
  camera: GalaxyCamera;
  view: GalaxyViewport;
  timeSec: number;
  beat: number;
  /** Gerade gezogene Linie in Bildpunkten. */
  trail: readonly ScreenPoint[];
  route: readonly PlacedStar[];
  /** 0 bis 1: wie weit sich das Sternbild schon verbunden hat. */
  routeProgress: number;
  /** Stelle des laufenden Titels in der Route, sonst -1. */
  routeCurrent: number;
  playing: PlacedStar | null;
  selected: PlacedStar | null;
  calm: boolean;
}

function glowDot(
  context: CanvasRenderingContext2D,
  at: ScreenPoint,
  radius: number,
  color: string,
): void {
  const glow = context.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius);
  glow.addColorStop(0, '#ffffff');
  glow.addColorStop(0.25, color);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  context.fillStyle = glow;
  context.beginPath();
  context.arc(at.x, at.y, radius, 0, TAU);
  context.fill();
}

function drawTrail(
  context: CanvasRenderingContext2D,
  trail: readonly ScreenPoint[],
): void {
  for (let i = 1; i < trail.length; i += 1) {
    const a = trail[i - 1];
    const b = trail[i];
    if (!a || !b) continue;
    const age = i / trail.length;
    context.strokeStyle = `rgba(255, 236, 206, ${String(0.25 + age * 0.75)})`;
    context.lineWidth = 1 + age * 3;
    context.beginPath();
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
    context.stroke();
  }
  const head = trail.at(-1);
  if (head) glowDot(context, head, 26, 'rgba(255, 190, 110, 0.85)');
}

export function drawSkyLines(
  context: CanvasRenderingContext2D,
  frame: SkyLinesFrame,
): void {
  const { camera, view, timeSec, beat, route, calm } = frame;
  context.clearRect(0, 0, view.width, view.height);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.globalCompositeOperation = 'lighter';

  if (frame.trail.length > 1) drawTrail(context, frame.trail);

  if (route.length > 1) {
    const points = route.map((star) => projectPoint(star, camera, view));
    const reached = frame.routeProgress * (route.length - 1);
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const to = route[i];
      const part = Math.min(1, reached - (i - 1));
      if (!a || !b || !to || part <= 0) continue;
      const played = frame.routeCurrent >= i;
      context.strokeStyle = starCss(to.energy, played ? 0.95 : 0.5);
      context.lineWidth = played ? 2.2 : 1.3;
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(a.x + (b.x - a.x) * part, a.y + (b.y - a.y) * part);
      context.stroke();
    }
    points.forEach((point, i) => {
      const star = route[i];
      if (!point || !star || reached < i - 0.05) return;
      const pop = Math.min(1, (reached - i) * 1.5 + 0.4);
      glowDot(context, point, 11 * pop + beat * 4, starCss(star.energy, 0.8));
    });
    // Ein Komet läuft das Sternbild ab und zeigt die Richtung.
    if (!calm && frame.routeProgress >= 1) {
      const place = ((timeSec * 0.09) % 1) * (route.length - 1);
      for (let tail = 0; tail < 12; tail += 1) {
        const at = Math.max(0, place - tail * 0.035);
        const index = Math.min(route.length - 2, Math.floor(at));
        const a = points[index];
        const b = points[index + 1];
        if (!a || !b) continue;
        const t = at - index;
        context.globalAlpha = (1 - tail / 12) * 0.8;
        glowDot(
          context,
          { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
          9 - tail * 0.55,
          'rgba(255, 240, 215, 0.7)',
        );
      }
      context.globalAlpha = 1;
    }
  }

  if (frame.playing) {
    const point = projectPoint(frame.playing, camera, view);
    if (point) {
      const base = Math.min(58, Math.max(15, 5.2 / point.depth));
      glowDot(
        context,
        point,
        base * (0.95 + beat * 0.5),
        starCss(frame.playing.energy, 0.75),
      );
      // Schallwellen, die vom laufenden Titel ausgehen
      for (let ring = 0; ring < 3; ring += 1) {
        const phase = calm ? ring / 3 : (timeSec * 0.42 + ring / 3) % 1;
        context.strokeStyle = starCss(
          frame.playing.energy,
          (1 - phase) * (0.55 + beat * 0.45),
        );
        context.lineWidth = 1.6;
        context.beginPath();
        context.arc(point.x, point.y, base * (1 + phase * 2.4), 0, TAU);
        context.stroke();
      }
    }
  }

  if (frame.selected) {
    const point = projectPoint(frame.selected, camera, view);
    if (point) {
      const radius = Math.min(54, Math.max(16, 5.4 / point.depth));
      const turn = calm ? 0 : timeSec * 0.8;
      context.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      context.lineWidth = 1.6;
      for (let part = 0; part < 4; part += 1) {
        context.beginPath();
        context.arc(
          point.x,
          point.y,
          radius,
          turn + part * (TAU / 4) + 0.25,
          turn + (part + 1) * (TAU / 4) - 0.25,
        );
        context.stroke();
      }
    }
  }
  context.globalCompositeOperation = 'source-over';
}
