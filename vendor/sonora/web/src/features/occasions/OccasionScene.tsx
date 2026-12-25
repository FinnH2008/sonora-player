import type { OccasionId } from '@sonora/core';
import type { CSSProperties, ReactNode } from 'react';
import './occasions.css';

const COLORS: Readonly<Record<OccasionId, { base: string; glow: string }>> = {
  weihnachten: { base: '#0f2a22', glow: '#8c2b2b' },
  silvester: { base: '#0b0d1f', glow: '#3b3476' },
  geburtstag: { base: '#3a1526', glow: '#c4563f' },
  karneval: { base: '#2a1547', glow: '#c0762a' },
  valentinstag: { base: '#3b0d1c', glow: '#b8375a' },
  halloween: { base: '#130f1c', glow: '#a4501a' },
};

export function occasionColors(id: OccasionId): Record<string, string> {
  const { base, glow } = COLORS[id];
  return { '--oc-base': base, '--oc-glow': glow };
}

/** Feste Streuung statt Zufall, damit nichts beim Zeichnen springt. */
function scatter(index: number, spread: number): number {
  return ((index * 61.8) % 100) * (spread / 100);
}

function delay(seconds: number): CSSProperties {
  return { animationDelay: `${seconds.toFixed(2)}s` };
}

const HEART =
  'M60 96 C24 72 16 54 20 40 C24 26 46 22 60 42 C74 22 96 26 100 40 C104 54 96 72 60 96 Z';
const TREE_LIGHTS = [
  [60, 38],
  [50, 54],
  [70, 60],
  [44, 74],
  [62, 78],
  [80, 82],
  [36, 92],
  [56, 95],
] as const;
const WARM = ['#ffd27a', '#ff8a6b', '#f4f4f2'] as const;
const BURSTS = [
  { x: 72, y: 40, radius: 34, color: '#ffd27a', wait: 0 },
  { x: 34, y: 66, radius: 24, color: '#8fb4ff', wait: 1.2 },
  { x: 86, y: 86, radius: 20, color: '#ff9bb0', wait: 2.3 },
] as const;
const CONFETTI = ['#ffd27a', '#ff6f61', '#6fd0c5', '#b79bff', '#f4f4f2'];

const SCENES: Readonly<Record<OccasionId, () => ReactNode>> = {
  weihnachten: () => (
    <>
      <path
        d="M60 22 L78 50 H70 L88 76 H78 L98 104 H22 L42 76 H32 L50 50 H42 Z"
        fill="#1f5a45"
        stroke="#4c9a7b"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        className="oc-twinkle"
        d="M60 8 L63 17 L72 18 L65 24 L67 33 L60 28 L53 33 L55 24 L48 18 L57 17 Z"
        fill="#ffd27a"
      />
      {TREE_LIGHTS.map(([x, y], index) => (
        <circle
          key={index}
          className="oc-twinkle"
          style={delay(-index * 0.7)}
          cx={x}
          cy={y}
          r="2.6"
          fill={WARM[index % WARM.length]}
        />
      ))}
      {Array.from({ length: 12 }, (_, index) => (
        <circle
          key={index}
          className="oc-fall"
          style={delay(-index * 1.3)}
          cx={-6 + scatter(index, 126)}
          cy={26 + scatter(index * 3, 34)}
          r={1 + (index % 3) * 0.7}
          fill="#f4f4f2"
        />
      ))}
    </>
  ),
  silvester: () =>
    BURSTS.map((burst) => (
      <g key={burst.wait} className="oc-burst" style={delay(burst.wait)}>
        {Array.from({ length: 18 }, (_, index) => {
          const angle = (index / 18) * Math.PI * 2;
          const reach = burst.radius * (index % 2 === 0 ? 1 : 0.7);
          return (
            <g key={index}>
              <line
                x1={burst.x + Math.cos(angle) * reach * 0.45}
                y1={burst.y + Math.sin(angle) * reach * 0.45}
                x2={burst.x + Math.cos(angle) * reach}
                y2={burst.y + Math.sin(angle) * reach}
                stroke={burst.color}
                strokeWidth="1.3"
                strokeLinecap="round"
              />
              <circle
                cx={burst.x + Math.cos(angle) * reach}
                cy={burst.y + Math.sin(angle) * reach}
                r="1.6"
                fill="#fff"
              />
            </g>
          );
        })}
      </g>
    )),
  geburtstag: () =>
    [32, 60, 88].map((x, index) => (
      <g key={x}>
        <rect
          x={x - 5}
          y={62 - (index === 1 ? 12 : 0)}
          width="10"
          height={46 + (index === 1 ? 12 : 0)}
          rx="3"
          fill={['#ffd27a', '#f4f4f2', '#ff9bb0'][index]}
        />
        <circle
          className="oc-twinkle"
          style={delay(-index * 0.8)}
          cx={x}
          cy={46 - (index === 1 ? 12 : 0)}
          r="15"
          fill="#ffb35c"
          opacity="0.28"
        />
        <path
          className="oc-flame"
          style={delay(-index * 0.37)}
          d={`M${String(x)} ${String(34 - (index === 1 ? 12 : 0))} c7 9 7 20 0 23 c-7 -3 -7 -14 0 -23 Z`}
          fill="#ffe0a0"
        />
      </g>
    )),
  karneval: () =>
    Array.from({ length: 24 }, (_, index) => (
      <rect
        key={index}
        className="oc-fall"
        style={delay(-index * 0.83)}
        x={scatter(index, 116)}
        y={18 + scatter(index * 7, 52)}
        width={index % 2 === 0 ? 8 : 5}
        height={index % 2 === 0 ? 4 : 5}
        rx={index % 3 === 0 ? 2.5 : 0.8}
        fill={CONFETTI[index % CONFETTI.length]}
      />
    )),
  valentinstag: () => (
    <g className="st-pulse oc-beat">
      <path
        className="oc-heart"
        d={HEART}
        fill="#ff6f8e"
        stroke="#ffc2cf"
        strokeWidth="1.2"
      />
      <path
        className="oc-heart"
        style={delay(-0.12)}
        d="M32 44 C32 36 40 33 46 36"
        fill="none"
        stroke="#ffe3ea"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </g>
  ),
  halloween: () => (
    <>
      <circle cx="66" cy="52" r="34" fill="#f2b45a" />
      <circle cx="56" cy="44" r="6" fill="#dc9a42" />
      <circle cx="78" cy="62" r="8" fill="#dc9a42" />
      <circle cx="72" cy="36" r="3.5" fill="#dc9a42" />
      {[
        { x: 62, y: 62, size: 1 },
        { x: 92, y: 34, size: 0.62 },
        { x: 34, y: 88, size: 0.76 },
      ].map((bat, index) => (
        <g
          key={index}
          transform={`translate(${String(bat.x)} ${String(bat.y)}) scale(${String(bat.size)})`}
        >
          <g className="oc-bat" style={delay(-index * 2.7)}>
            <path
              className="oc-wings"
              style={delay(-index * 0.13)}
              d="M0 -3 L3 -7 L4 -2 C12 -12 22 -9 27 -2 C21 -3 18 0 17 4 C12 0 7 2 0 9 C-7 2 -12 0 -17 4 C-18 0 -21 -3 -27 -2 C-22 -9 -12 -12 -4 -2 L-3 -7 Z"
              fill="#130f1c"
            />
          </g>
        </g>
      ))}
    </>
  ),
};

export function OccasionScene({ id }: { id: OccasionId }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" className="oc-scene">
      {SCENES[id]()}
    </svg>
  );
}

/** Die Szene als quadratisches Cover der Detailseite. */
export function OccasionCover({ id }: { id: OccasionId }) {
  return (
    <div className="oc-cover" style={occasionColors(id)}>
      <OccasionScene id={id} />
    </div>
  );
}
