import {
  type GalaxyCamera,
  type GalaxyViewport,
  NEAR_PLANE,
  type PlacedStar,
  projectPoint,
  starColor,
  starCss,
  viewScale,
} from './galaxy-camera.js';

export interface GalaxyFrame {
  camera: GalaxyCamera;
  view: GalaxyViewport;
  timeSec: number;
  /** 0 = alles in einem Punkt, 1 = die Galaxie ist entfaltet. */
  reveal: number;
  beat: number;
  /** Dunkelt den Himmel ab, während eine Route leuchtet. */
  dim: number;
}

export interface GalaxyRenderer {
  draw: (frame: GalaxyFrame) => void;
  resize: (view: GalaxyViewport, pixelRatio: number) => void;
  dispose: () => void;
}

const DUST_COUNT = 700;
const NEBULA_COUNT = 220;
const FLOATS_PER_POINT = 9;

const VERTEX = `
attribute vec3 aPosition;
attribute vec3 aColor;
attribute vec3 aSeed; // Phase, Größe, Art (0 Stern, 1 Staub, 2 Nebel)
uniform vec3 uCamera;
uniform vec2 uView;
uniform float uScale;
uniform float uTime;
uniform float uReveal;
uniform float uBeat;
uniform float uDensity;
uniform float uDim;
uniform float uRatio;
varying vec4 vColor;
varying float vKind;
void main() {
  vec3 p = aPosition;
  float far = step(0.5, aSeed.z) * step(aSeed.z, 1.5);
  float fog = step(1.5, aSeed.z);
  if (far < 0.5) {
    float r = length(p.xy);
    float turn = (1.0 - uReveal) * (5.2 - 2.6 * r);
    float c = cos(turn);
    float s = sin(turn);
    p.xy = mat2(c, s, -s, c) * p.xy * uReveal;
    p.z += (1.0 - uReveal) * 0.5 * (aSeed.x / 6.2831 - 0.5);
  }
  float depth = uCamera.z - p.z;
  if (depth < ${NEAR_PLANE.toFixed(3)}) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec4(0.0);
    vKind = 0.0;
    return;
  }
  vec2 screen = (p.xy - uCamera.xy) * uScale / depth;
  gl_Position = vec4(screen.x / (uView.x * 0.5), -screen.y / (uView.y * 0.5), 0.0, 1.0);
  float twinkle = 0.78 + 0.22 * sin(uTime * (0.7 + aSeed.y) + aSeed.x);
  float size = (2.2 + aSeed.y * 3.4) * uDensity;
  size += min(26.0, (0.42 + aSeed.y * 0.5) / depth);
  size *= 1.0 + uBeat * 0.55 * aSeed.y;
  float light = twinkle * (0.72 + 0.28 * uDensity);
  light *= smoothstep(${NEAR_PLANE.toFixed(3)}, 0.045, depth);
  light *= 1.0 - 0.72 * uDim;
  if (far > 0.5) {
    size = 1.4 + aSeed.y * 1.6;
    light = 0.4 * twinkle * uReveal;
  }
  if (fog > 0.5) {
    size = min(420.0, uScale * 0.34 / depth);
    light = 0.05 * uReveal * (1.0 + uBeat * 0.9) * smoothstep(0.1, 0.5, depth) * (1.0 - 0.5 * uDim);
  }
  gl_PointSize = size * uRatio;
  vColor = vec4(aColor, light);
  vKind = fog;
}`;

const FRAGMENT = `
precision mediump float;
varying vec4 vColor;
varying float vKind;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float soft = (1.0 - d) * (1.0 - d);
  float core = smoothstep(0.42, 0.0, d);
  float glow = mix(soft * 0.75 + core, soft, vKind);
  vec3 color = mix(vColor.rgb, vec3(1.0), core * 0.65 * (1.0 - vKind));
  gl_FragColor = vec4(color * glow * vColor.a, 1.0);
}`;

/** Gleichmäßige Streuung ohne Zufall, damit der Himmel jedes Mal gleich ist. */
function halton(index: number, base: number): number {
  let result = 0;
  let fraction = 1 / base;
  let rest = index + 1;
  while (rest > 0) {
    result += fraction * (rest % base);
    rest = Math.floor(rest / base);
    fraction /= base;
  }
  return result;
}

/** Punktdaten für die Grafikkarte: Nebel, ferner Staub, dann die Titel. */
export function buildPointData(stars: readonly PlacedStar[]): Float32Array {
  const fogStep = Math.max(1, Math.floor(stars.length / NEBULA_COUNT));
  const fog = stars.filter((_, index) => index % fogStep === 0);
  const data = new Float32Array(
    (fog.length + DUST_COUNT + stars.length) * FLOATS_PER_POINT,
  );
  let offset = 0;
  const push = (...values: number[]) => {
    data.set(values, offset);
    offset += FLOATS_PER_POINT;
  };
  for (const star of fog) {
    push(star.x, star.y, -0.05, ...starColor(star.energy), 0, 0, 2);
  }
  for (let i = 0; i < DUST_COUNT; i += 1) {
    const z = -0.8 - halton(i, 5) * 3;
    const reach = (2.2 + Math.abs(z)) * 1.7;
    push(
      (halton(i, 2) - 0.5) * 2 * reach,
      (halton(i, 3) - 0.5) * 2 * reach,
      z,
      0.8,
      0.86,
      1,
      halton(i, 7) * 6.28,
      halton(i, 11),
      1,
    );
  }
  stars.forEach((star, i) => {
    push(
      star.x,
      star.y,
      star.z,
      ...starColor(star.energy),
      halton(i % 4096, 7) * 6.28,
      halton(i % 4096, 11) ** 2,
      0,
    );
  });
  return data;
}

/** Viele Titel: kleinere Punkte, sonst wird die Mitte ein weißer Fleck. */
export function starDensity(count: number): number {
  return Math.min(1, Math.max(0.3, 26 / Math.sqrt(Math.max(1, count))));
}

function compile(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function createWebGlRenderer(
  canvas: HTMLCanvasElement,
  stars: readonly PlacedStar[],
): GalaxyRenderer | null {
  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: 'low-power',
  });
  if (!gl) return null;
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  if (!vertex || !fragment) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const data = buildPointData(stars);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  ['aPosition', 'aColor', 'aSeed'].forEach((name, index) => {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(
      location,
      3,
      gl.FLOAT,
      false,
      FLOATS_PER_POINT * 4,
      index * 12,
    );
  });
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(0.016, 0.018, 0.034, 1);

  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const at = {
    camera: uniform('uCamera'),
    view: uniform('uView'),
    scale: uniform('uScale'),
    time: uniform('uTime'),
    reveal: uniform('uReveal'),
    beat: uniform('uBeat'),
    density: uniform('uDensity'),
    dim: uniform('uDim'),
    ratio: uniform('uRatio'),
  };
  gl.uniform1f(at.density, starDensity(stars.length));
  const pointCount = data.length / FLOATS_PER_POINT;

  return {
    resize(view, pixelRatio) {
      canvas.width = Math.round(view.width * pixelRatio);
      canvas.height = Math.round(view.height * pixelRatio);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(at.ratio, pixelRatio);
    },
    draw(frame) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform3f(at.camera, frame.camera.x, frame.camera.y, frame.camera.z);
      gl.uniform2f(at.view, frame.view.width, frame.view.height);
      gl.uniform1f(at.scale, viewScale(frame.view));
      gl.uniform1f(at.time, frame.timeSec % 3600);
      gl.uniform1f(at.reveal, frame.reveal);
      gl.uniform1f(at.beat, frame.beat);
      gl.uniform1f(at.dim, frame.dim);
      gl.drawArrays(gl.POINTS, 0, pointCount);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
    },
  };
}

/** Ohne Grafikkarte: dieselbe Karte mit einfachen Punkten. */
function createCanvasRenderer(
  canvas: HTMLCanvasElement,
  stars: readonly PlacedStar[],
): GalaxyRenderer {
  const context = canvas.getContext('2d');
  const colors = stars.map((star) => starCss(star.energy));
  const density = starDensity(stars.length);
  let ratio = 1;
  return {
    resize(view, pixelRatio) {
      ratio = pixelRatio;
      canvas.width = Math.round(view.width * ratio);
      canvas.height = Math.round(view.height * ratio);
    },
    draw({ camera, view, reveal, dim }) {
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.globalAlpha = 1;
      context.fillStyle = '#040509';
      context.fillRect(0, 0, view.width, view.height);
      context.globalAlpha = 0.85 * reveal * (1 - 0.6 * dim);
      stars.forEach((star, index) => {
        const point = projectPoint(star, camera, view);
        if (
          !point ||
          point.x < 0 ||
          point.y < 0 ||
          point.x > view.width ||
          point.y > view.height
        ) {
          return;
        }
        const size = 1.2 + density + Math.min(8, 0.3 / point.depth);
        context.fillStyle = colors[index] ?? '#fff';
        context.fillRect(point.x - size / 2, point.y - size / 2, size, size);
      });
    },
    dispose() {
      // Eine einfache Zeichenfläche hält nichts fest.
    },
  };
}

export function createGalaxyRenderer(
  canvas: HTMLCanvasElement,
  stars: readonly PlacedStar[],
): GalaxyRenderer {
  return (
    createWebGlRenderer(canvas, stars) ?? createCanvasRenderer(canvas, stars)
  );
}
