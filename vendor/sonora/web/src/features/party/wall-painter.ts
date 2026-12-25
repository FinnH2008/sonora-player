import { cellShare } from './light-wall.js';

/**
 * Zeichnet die Lichtwand. Mit WebGL übernimmt die Grafikkarte die Punktformen;
 * ohne WebGL malt ein 2D-Canvas dieselben Punkte einzeln.
 */
export interface WallPainter {
  /**
   * Je Punkt vier Werte: Rot, Grün, Blau, Größe. In `solid` steht, wie weit
   * der Punkt schon ein volles Feld ist (0 rund, 255 deckendes Quadrat).
   */
  paint: (
    cells: Uint8ClampedArray,
    solid: Uint8ClampedArray,
    blend: Uint8ClampedArray,
  ) => void;
  /**
   * Der fertig gewebte Code, zu dem sich die Punkte umbauen. `blend` in
   * `paint` sagt je Punkt, wie weit er schon vom alten zum neuen Bild ist.
   */
  setCode: (from: HTMLCanvasElement, to: HTMLCanvasElement) => void;
  dispose: () => void;
}

const VERTEX = `attribute vec2 a;
varying vec2 v;
void main() {
  v = vec2(a.x, -a.y) * 0.5 + 0.5;
  gl_Position = vec4(a, 0.0, 1.0);
}`;

const FRAGMENT = `precision highp float;
varying vec2 v;
uniform sampler2D cells;
uniform sampler2D solids;
uniform sampler2D before;
uniform sampler2D after;
uniform float size;
uniform float soft;
void main() {
  vec2 at = v * size;
  vec2 texel = (min(floor(at), size - 1.0) + 0.5) / size;
  vec4 cell = texture2D(cells, texel);
  vec2 state = texture2D(solids, texel).ra;
  float solid = state.y;
  float reach = cell.a * 0.5;
  float corner = reach * (1.0 - solid);
  vec2 d = abs(fract(at) - 0.5) - (reach - corner);
  float edge = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - corner;
  float inside = solid > 0.998 ? 1.0 : clamp(0.5 - edge / soft, 0.0, 1.0);
  vec3 code = mix(texture2D(before, v).rgb, texture2D(after, v).rgb, state.x);
  vec3 ink = mix(cell.rgb, code, solid);
  gl_FragColor = vec4(mix(vec3(0.031, 0.031, 0.039), ink, inside), 1.0);
}`;

function setupGl(gl: WebGLRenderingContext, size: number): WallPainter | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const corners = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  const position = gl.getAttribLocation(program, 'a');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const textures = [0, 1, 2, 3].map((unit) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    // Die Punkte bleiben hart getrennt, das Bild des Codes wird geglättet.
    const filter = unit < 2 ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  });
  gl.uniform1i(gl.getUniformLocation(program, 'cells'), 0);
  gl.uniform1i(gl.getUniformLocation(program, 'solids'), 1);
  gl.uniform1i(gl.getUniformLocation(program, 'before'), 2);
  gl.uniform1i(gl.getUniformLocation(program, 'after'), 3);
  gl.uniform1f(gl.getUniformLocation(program, 'size'), size);
  const soft = gl.getUniformLocation(program, 'soft');
  const states = new Uint8Array(size * size * 2);
  return {
    setCode: (from, to) => {
      [from, to].forEach((image, index) => {
        gl.activeTexture(gl.TEXTURE2 + index);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          image,
        );
      });
    },
    paint: (cells, solid, blend) => {
      for (let index = 0; index < size * size; index += 1) {
        states[index * 2] = blend[index] ?? 0;
        states[index * 2 + 1] = solid[index] ?? 0;
      }
      const { width, height } = gl.canvas;
      gl.viewport(0, 0, width, height);
      gl.uniform1f(soft, (size / Math.max(1, width)) * 1.2);
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        size,
        size,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array(cells.buffer),
      );
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.LUMINANCE_ALPHA,
        size,
        size,
        0,
        gl.LUMINANCE_ALPHA,
        gl.UNSIGNED_BYTE,
        states,
      );
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose: () => {
      for (const texture of textures) gl.deleteTexture(texture);
      gl.deleteBuffer(corners);
      gl.deleteProgram(program);
    },
  };
}

function glPainter(
  canvas: HTMLCanvasElement,
  gl: WebGLRenderingContext,
  size: number,
  onRestored: () => void,
): WallPainter | null {
  let painter = setupGl(gl, size);
  let code: Parameters<WallPainter['setCode']> | null = null;
  if (!painter && !gl.isContextLost()) return null;
  // iOS entzieht Seiten im Hintergrund den Grafikspeicher.
  const lose = (event: Event) => {
    event.preventDefault();
    painter = null;
  };
  const restore = () => {
    painter = setupGl(gl, size);
    if (code) painter?.setCode(...code);
    onRestored();
  };
  canvas.addEventListener('webglcontextlost', lose);
  canvas.addEventListener('webglcontextrestored', restore);
  return {
    paint: (cells, solid, blend) => {
      painter?.paint(cells, solid, blend);
    },
    setCode: (from, to) => {
      code = [from, to];
      painter?.setCode(from, to);
    },
    dispose: () => {
      canvas.removeEventListener('webglcontextlost', lose);
      canvas.removeEventListener('webglcontextrestored', restore);
      painter?.dispose();
    },
  };
}

function flatPainter(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  size: number,
): WallPainter {
  let code: Parameters<WallPainter['setCode']> | null = null;
  /** Malt den Ausschnitt eines Punktes aus dem gewebten Code darüber. */
  const drawCode = (
    index: number,
    share: number,
    blend: number,
    at: readonly [number, number, number, number],
  ) => {
    if (!code) return;
    const [from, to] = code;
    for (const [image, alpha] of [
      [from, share],
      [to, share * blend],
    ] as const) {
      if (alpha <= 0) continue;
      const step = image.width / size;
      context.globalAlpha = alpha;
      context.drawImage(
        image,
        (index % size) * step,
        Math.floor(index / size) * step,
        step,
        step,
        ...at,
      );
    }
    context.globalAlpha = 1;
  };
  return {
    setCode: (from, to) => {
      code = [from, to];
    },
    paint: (cells, solid, blend) => {
      const cell = canvas.width / size;
      context.fillStyle = '#08080a';
      context.fillRect(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < size * size; index += 1) {
        const x = index % size;
        const y = Math.floor(index / size);
        const at = index * 4;
        const share = cellShare(solid[index]);
        context.fillStyle = `rgb(${String(cells[at])},${String(cells[at + 1])},${String(cells[at + 2])})`;
        if (share >= 1) {
          const left = Math.round(x * cell);
          const top = Math.round(y * cell);
          const area = [
            left,
            top,
            Math.round((x + 1) * cell) - left,
            Math.round((y + 1) * cell) - top,
          ] as const;
          context.fillRect(...area);
          drawCode(index, 1, cellShare(blend[index]), area);
          continue;
        }
        const side = (cell * (cells[at + 3] ?? 0)) / 255;
        context.beginPath();
        context.roundRect(
          (x + 0.5) * cell - side / 2,
          (y + 0.5) * cell - side / 2,
          side,
          side,
          (side / 2) * (1 - share),
        );
        context.fill();
        if (share > 0) {
          drawCode(index, share, cellShare(blend[index]), [
            (x + 0.5) * cell - side / 2,
            (y + 0.5) * cell - side / 2,
            side,
            side,
          ]);
        }
      }
    },
    dispose: () => {},
  };
}

export function createWallPainter(
  canvas: HTMLCanvasElement,
  size: number,
  onRestored: () => void,
): WallPainter | null {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
  if (gl) return glPainter(canvas, gl, size, onRestored);
  const context = canvas.getContext('2d');
  return context ? flatPainter(canvas, context, size) : null;
}
