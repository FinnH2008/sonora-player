import type { HourlyListenStat } from '@sonora/core';
import { motion, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import { CountUp } from '../../studio/CountUp.js';
import { mixHex } from '../../studio/filter-worlds.js';
import { SPRING } from '../../studio/motion.js';

/** Himmel im Tagesverlauf: Nacht, Morgenrot, Mittag, Abendrot. */
const SKY = [
  [0, '#6f79e8'],
  [6, '#e88aa8'],
  [12, '#ffd37a'],
  [18, '#f08a5c'],
  [24, '#6f79e8'],
] as const;

export function skyColor(hour: number): string {
  for (let i = 1; i < SKY.length; i += 1) {
    const to = SKY[i];
    const from = SKY[i - 1];
    if (from && to && hour <= to[0]) {
      return mixHex(from[1], to[1], (hour - from[0]) / (to[0] - from[0]));
    }
  }
  return SKY[0][1];
}

const INNER = 74;
const REACH = 66;

/** Ein Tag als Uhr: Mitternacht oben, Mittag unten, je Stunde ein Strahl. */
export function DayClock({
  hours,
  totalMinutes,
  durationText,
}: {
  hours: readonly HourlyListenStat[];
  totalMinutes: number;
  durationText: string;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [picked, setPicked] = useState<number | null>(null);
  const max = Math.max(1, ...hours.map((bucket) => bucket.playCount));
  const peak = hours.reduce<HourlyListenStat | null>(
    (best, bucket) =>
      bucket.playCount > (best?.playCount ?? 0) ? bucket : best,
    null,
  );
  const shown = picked === null ? null : hours[picked];
  const now = new Date();
  const nowAngle = ((now.getHours() + now.getMinutes() / 60) / 24) * 360;

  return (
    <section aria-label="Deine Hörzeiten" className="st-pulse hs-clock p-5">
      <svg
        viewBox="0 0 320 320"
        aria-hidden="true"
        className="mx-auto block w-full max-w-[400px]"
      >
        {hours.map((bucket, index) => {
          const length = 5 + (bucket.playCount / max) * REACH;
          const isOn = picked === null || picked === bucket.hour;
          return (
            <g
              key={bucket.hour}
              transform={`rotate(${String((bucket.hour + 0.5) * 15)} 160 160)`}
              className="hs-clock__bar"
              onClick={() => {
                setPicked((prev) =>
                  prev === bucket.hour ? null : bucket.hour,
                );
              }}
            >
              <path d="M152 10h16v78h-16z" fill="transparent" />
              <motion.line
                x1={160}
                x2={160}
                y1={160 - INNER}
                initial={{ y2: 160 - INNER }}
                animate={{
                  y2: 160 - INNER - length,
                  opacity: isOn ? 1 : 0.3,
                }}
                transition={
                  reduceMotion
                    ? { duration: 0 }
                    : { ...SPRING.soft, delay: index * 0.022 }
                }
                stroke={
                  bucket.playCount > 0 ? skyColor(bucket.hour) : '#3a3f63'
                }
                strokeWidth={picked === bucket.hour ? 13 : 10}
                strokeLinecap="round"
              />
            </g>
          );
        })}
        <circle
          cx={160}
          cy={160 - INNER + 12}
          r={3.5}
          fill="#ffffff"
          transform={`rotate(${nowAngle.toFixed(1)} 160 160)`}
        />
        <g fill="#a9aecf" fontSize="12" textAnchor="middle">
          <text x="160" y="120">
            0
          </text>
          <text x="208" y="164">
            6
          </text>
          <text x="160" y="211">
            12
          </text>
          <text x="112" y="164">
            18
          </text>
        </g>
      </svg>
      <div className="mt-2 text-center" aria-live="polite">
        <p className="st-display text-[34px] font-bold leading-tight">
          {shown ? (
            `${String(shown.playCount)} Titel`
          ) : (
            <>
              <CountUp
                value={totalMinutes}
                format={(minutes) =>
                  minutes >= 60
                    ? `${String(Math.floor(minutes / 60))} Std. ${String(Math.round(minutes) % 60)} Min.`
                    : `${String(Math.round(minutes))} Min.`
                }
              />
              <span className="sr-only">{durationText} gehört</span>
            </>
          )}
        </p>
        <p className="mt-1 text-[14px] text-[#b9bdd8]">
          {shown
            ? `zwischen ${String(shown.hour)} und ${String((shown.hour + 1) % 24)} Uhr`
            : peak
              ? `Am liebsten zwischen ${String(peak.hour)} und ${String((peak.hour + 1) % 24)} Uhr`
              : 'In dieser Zeit lief noch nichts'}
        </p>
      </div>
      <ul className="sr-only">
        {hours
          .filter((bucket) => bucket.playCount > 0)
          .map((bucket) => (
            <li key={bucket.hour}>
              {String(bucket.hour)} Uhr: {String(bucket.playCount)} Titel
            </li>
          ))}
      </ul>
    </section>
  );
}
