import './remote.css';
import type { UpnpRendererProfile } from '@sonora/core';
import { type ReactNode, useId } from 'react';
import { SPEAKER_STYLES } from './speaker-styles.js';

interface BodyProps {
  /** Eindeutiger Vorsatz für Farbverläufe. */
  id: string;
  light: string;
  volume: number;
  coverSrc: string | null;
}

const BARS = Array.from({ length: 11 }, (_, index) => index);

/** Pegelbalken, die mit der Musik tanzen. */
function Bars({
  x,
  y,
  width,
  height,
  color,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}) {
  const step = width / BARS.length;
  return (
    <g>
      {BARS.map((index) => (
        <rect
          key={index}
          className="spk-bar"
          x={x + index * step}
          y={y}
          width={step * 0.62}
          height={height}
          fill={color}
          style={{ animationDelay: `${String(((index * 7) % 11) * -0.13)}s` }}
        />
      ))}
    </g>
  );
}

/** Drehknopf, der die Lautstärke zeigt. */
function Knob({
  cx,
  cy,
  r,
  fill,
  mark,
  volume,
}: {
  cx: number;
  cy: number;
  r: number;
  fill: string;
  mark: string;
  volume: number;
}) {
  return (
    <g>
      <circle
        cx={cx}
        cy={cy + r * 0.12}
        r={r * 1.08}
        fill="#000"
        opacity={0.4}
      />
      <circle cx={cx} cy={cy} r={r} fill={fill} />
      <circle
        cx={cx}
        cy={cy}
        r={r * 0.82}
        fill="none"
        stroke="#fff"
        strokeOpacity={0.18}
      />
      <g
        className="spk-knob"
        style={{
          transformOrigin: `${String(cx)}px ${String(cy)}px`,
          transform: `rotate(${String(-135 + volume * 2.7)}deg)`,
        }}
      >
        <rect
          x={cx - r * 0.07}
          y={cy - r * 0.86}
          width={r * 0.14}
          height={r * 0.4}
          rx={r * 0.07}
          fill={mark}
        />
      </g>
    </g>
  );
}

function Cone({
  cx,
  cy,
  r,
  rim,
  cone,
  cap,
}: {
  cx: number;
  cy: number;
  r: number;
  rim: string;
  cone: string;
  cap: string;
}) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={rim} />
      <circle cx={cx} cy={cy} r={r * 0.9} fill="#0b0b0d" />
      <g
        className="spk-cone"
        style={{ transformOrigin: `${String(cx)}px ${String(cy)}px` }}
      >
        <circle cx={cx} cy={cy} r={r * 0.8} fill={cone} />
        <circle
          cx={cx}
          cy={cy}
          r={r * 0.56}
          fill="none"
          stroke="#fff"
          strokeOpacity={0.09}
          strokeWidth={r * 0.05}
        />
        <circle cx={cx} cy={cy} r={r * 0.28} fill={cap} />
      </g>
    </g>
  );
}

function Kugel({ id, light }: BodyProps) {
  return (
    <>
      <defs>
        <radialGradient id={`${id}-shell`} cx="0.36" cy="0.24" r="0.85">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#dcd8d0" />
          <stop offset="1" stopColor="#6e675c" />
        </radialGradient>
        <linearGradient id={`${id}-dome`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fbe3ad" />
          <stop offset="0.5" stopColor="#c8964a" />
          <stop offset="1" stopColor="#5f421b" />
        </linearGradient>
        <radialGradient id={`${id}-eye`} cx="0.4" cy="0.32" r="0.8">
          <stop offset="0" stopColor="#4a4640" />
          <stop offset="1" stopColor="#0c0b0a" />
        </radialGradient>
      </defs>
      {/* Seitliche Bassmembranen */}
      <ellipse
        className="spk-side spk-side--left"
        cx="47"
        cy="130"
        rx="23"
        ry="52"
        fill={`url(#${id}-dome)`}
      />
      <ellipse
        className="spk-side spk-side--right"
        cx="193"
        cy="130"
        rx="23"
        ry="52"
        fill={`url(#${id}-dome)`}
      />
      <path
        d="M52 130 C52 74 80 50 120 50 S188 74 188 130 160 210 120 210 52 186 52 130Z"
        fill={`url(#${id}-shell)`}
      />
      <ellipse cx="98" cy="82" rx="34" ry="16" fill="#fff" opacity="0.55" />
      <circle cx="120" cy="132" r="41" fill="#a9a398" />
      <circle cx="120" cy="132" r="38" fill={`url(#${id}-eye)`} />
      <g className="spk-cone" style={{ transformOrigin: '120px 132px' }}>
        <circle cx="120" cy="132" r="25" fill="#1d1b18" />
        <circle cx="120" cy="132" r="11" fill={light} />
      </g>
      <circle className="spk-led" cx="120" cy="196" r="2.6" fill={light} />
    </>
  );
}

function Tischradio({ id, light, volume }: BodyProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-wood`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c57c46" />
          <stop offset="0.5" stopColor="#93512a" />
          <stop offset="1" stopColor="#5a2d16" />
        </linearGradient>
        <pattern
          id={`${id}-cloth`}
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
        >
          <rect width="6" height="6" fill="#241813" />
          <circle cx="3" cy="3" r="1.5" fill="#5e4434" />
        </pattern>
      </defs>
      <path
        d="M70 72 C74 40 166 40 170 72"
        fill="none"
        stroke="#2a1a12"
        strokeWidth="9"
      />
      <rect x="42" y="206" width="22" height="9" rx="2" fill="#1d120c" />
      <rect x="176" y="206" width="22" height="9" rx="2" fill="#1d120c" />
      <rect
        x="20"
        y="70"
        width="200"
        height="138"
        rx="24"
        fill={`url(#${id}-wood)`}
      />
      <path
        d="M30 98 C80 90 130 106 210 95 M28 178 C90 188 150 170 212 183"
        stroke="#3f1f0e"
        strokeOpacity="0.35"
        strokeWidth="2"
        fill="none"
      />
      <rect
        x="33"
        y="84"
        width="110"
        height="110"
        rx="16"
        fill={`url(#${id}-cloth)`}
      />
      <g className="spk-cone" style={{ transformOrigin: '88px 139px' }}>
        <circle cx="88" cy="139" r="42" fill="#0e0806" opacity="0.5" />
        <circle cx="88" cy="139" r="16" fill="#000" opacity="0.45" />
      </g>
      <rect x="153" y="86" width="54" height="30" rx="7" fill="#160a07" />
      <Bars x={158} y={92} width={46} height={18} color={light} />
      <Knob
        cx={180}
        cy={156}
        r={25}
        fill="#ecdcc3"
        mark="#7d2417"
        volume={volume}
      />
      <circle className="spk-led" cx="180" cy="194" r="2.4" fill={light} />
    </>
  );
}

function Receiver({ id, light, volume }: BodyProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-alu`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d8dde3" />
          <stop offset="0.1" stopColor="#a3abb5" />
          <stop offset="1" stopColor="#5d6671" />
        </linearGradient>
        <radialGradient id={`${id}-knob`} cx="0.35" cy="0.25" r="0.9">
          <stop offset="0" stopColor="#f3f6f9" />
          <stop offset="1" stopColor="#6e7883" />
        </radialGradient>
      </defs>
      <rect x="26" y="204" width="24" height="10" rx="3" fill="#0c0e11" />
      <rect x="190" y="204" width="24" height="10" rx="3" fill="#0c0e11" />
      <rect x="8" y="98" width="224" height="108" rx="7" fill="#22272d" />
      <rect
        x="8"
        y="104"
        width="224"
        height="102"
        rx="6"
        fill={`url(#${id}-alu)`}
      />
      <rect x="22" y="116" width="128" height="46" rx="4" fill="#0f0b04" />
      <Bars x={30} y={124} width={114} height={30} color={light} />
      {[30, 52, 74, 96, 118].map((x) => (
        <rect
          key={x}
          x={x}
          y="176"
          width="14"
          height="7"
          rx="2"
          fill="#39414a"
        />
      ))}
      <circle className="spk-led" cx="146" cy="180" r="3" fill={light} />
      <Knob
        cx={191}
        cy={153}
        r={32}
        fill={`url(#${id}-knob)`}
        mark="#22272d"
        volume={volume}
      />
    </>
  );
}

function Streamer({ id, light, coverSrc }: BodyProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-case`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5b666f" />
          <stop offset="1" stopColor="#1b2228" />
        </linearGradient>
        <clipPath id={`${id}-clip`}>
          <circle cx="120" cy="128" r="59" />
        </clipPath>
      </defs>
      <ellipse cx="120" cy="210" rx="70" ry="6" fill="#0a0e11" />
      <rect
        x="34"
        y="42"
        width="172"
        height="168"
        rx="48"
        fill={`url(#${id}-case)`}
      />
      <rect
        x="36"
        y="44"
        width="168"
        height="164"
        rx="46"
        fill="none"
        stroke="#fff"
        strokeOpacity="0.16"
        strokeWidth="2"
      />
      <circle cx="120" cy="128" r="68" fill="#05080a" />
      <circle
        className="spk-ring"
        cx="120"
        cy="128"
        r="64"
        fill="none"
        stroke={light}
        strokeWidth="3.5"
        strokeDasharray="110 24"
      />
      <g clipPath={`url(#${id}-clip)`}>
        {coverSrc ? (
          <image
            href={coverSrc}
            x="61"
            y="69"
            width="118"
            height="118"
            preserveAspectRatio="xMidYMid slice"
          />
        ) : (
          <Bars x={84} y={108} width={76} height={40} color={light} />
        )}
      </g>
    </>
  );
}

function Graphit({ id, light, volume }: BodyProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-front`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5a5e68" />
          <stop offset="0.12" stopColor="#363941" />
          <stop offset="1" stopColor="#1a1c21" />
        </linearGradient>
        <radialGradient id={`${id}-gold`} cx="0.35" cy="0.25" r="0.9">
          <stop offset="0" stopColor="#f6dfb4" />
          <stop offset="1" stopColor="#80602f" />
        </radialGradient>
        <radialGradient id={`${id}-glass`} cx="0.5" cy="0.4" r="0.7">
          <stop offset="0" stopColor="#1b3a6b" />
          <stop offset="1" stopColor="#060b16" />
        </radialGradient>
      </defs>
      <circle cx="42" cy="209" r="7" fill="#80602f" />
      <circle cx="198" cy="209" r="7" fill="#80602f" />
      <rect
        x="6"
        y="84"
        width="228"
        height="122"
        rx="16"
        fill={`url(#${id}-front)`}
      />
      <circle cx="120" cy="145" r="47" fill={`url(#${id}-gold)`} />
      <circle cx="120" cy="145" r="42" fill={`url(#${id}-glass)`} />
      <Bars x={92} y={128} width={58} height={34} color={light} />
      <Knob
        cx={43}
        cy={145}
        r={24}
        fill={`url(#${id}-gold)`}
        mark="#2c2111"
        volume={50}
      />
      <Knob
        cx={197}
        cy={145}
        r={24}
        fill={`url(#${id}-gold)`}
        mark="#2c2111"
        volume={volume}
      />
      <circle className="spk-led" cx="120" cy="198" r="2.4" fill={light} />
    </>
  );
}

function Stein({ id, light }: BodyProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-stone`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#a9a598" />
          <stop offset="0.32" stopColor="#f4f1e7" />
          <stop offset="1" stopColor="#8d897c" />
        </linearGradient>
        <pattern
          id={`${id}-holes`}
          width="7"
          height="7"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="3.5" cy="3.5" r="1.45" fill="#4e4b42" />
        </pattern>
      </defs>
      <rect
        x="66"
        y="26"
        width="108"
        height="186"
        rx="38"
        fill={`url(#${id}-stone)`}
      />
      <rect
        x="66"
        y="62"
        width="108"
        height="126"
        fill={`url(#${id}-holes)`}
        opacity="0.85"
      />
      <ellipse cx="120" cy="38" rx="38" ry="9" fill="#fffdf5" opacity="0.8" />
      <g className="spk-cone" style={{ transformOrigin: '120px 126px' }}>
        <circle cx="120" cy="126" r="36" fill="#3b382f" opacity="0.28" />
      </g>
      <ellipse
        className="spk-led"
        cx="120"
        cy="38"
        rx="4"
        ry="2"
        fill="#4e4b42"
      />
      <rect
        x="112"
        y="197"
        width="16"
        height="3"
        rx="1.5"
        fill={light}
        className="spk-led"
      />
    </>
  );
}

function Standard({ id, light }: BodyProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-box`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4b4346" />
          <stop offset="1" stopColor="#171315" />
        </linearGradient>
        <radialGradient id={`${id}-paper`} cx="0.4" cy="0.35" r="0.8">
          <stop offset="0" stopColor="#5a5357" />
          <stop offset="1" stopColor="#1c191b" />
        </radialGradient>
      </defs>
      <rect
        x="58"
        y="22"
        width="124"
        height="190"
        rx="14"
        fill={`url(#${id}-box)`}
      />
      <rect
        x="59"
        y="23"
        width="122"
        height="188"
        rx="13"
        fill="none"
        stroke="#fff"
        strokeOpacity="0.14"
        strokeWidth="2"
      />
      <Cone cx={120} cy={66} r={24} rim="#80787b" cone="#2a2628" cap={light} />
      <Cone
        cx={120}
        cy={145}
        r={47}
        rim="#80787b"
        cone={`url(#${id}-paper)`}
        cap={light}
      />
      <circle className="spk-led" cx="120" cy="202" r="2.4" fill={light} />
    </>
  );
}

function drawBody(profile: UpnpRendererProfile, props: BodyProps): ReactNode {
  switch (profile) {
    case 'devialet-phantom':
      return <Kugel {...props} />;
    case 'teufel-radio':
      return <Tischradio {...props} />;
    case 'yamaha-avr':
      return <Receiver {...props} />;
    case 'wiim-streamer':
      return <Streamer {...props} />;
    case 'denon-heos':
      return <Graphit {...props} />;
    case 'sonos-speaker':
      return <Stein {...props} />;
    case 'generic-hifi':
      return <Standard {...props} />;
  }
}

/** Das Gerät als gezeichnetes Objekt. Spielt es, bewegt es sich. */
export function SpeakerBody({
  profile,
  isPlaying = false,
  volume = 40,
  coverSrc = null,
  className = '',
}: {
  profile: UpnpRendererProfile;
  isPlaying?: boolean;
  volume?: number;
  coverSrc?: string | null;
  className?: string;
}) {
  const id = useId();
  return (
    <svg
      viewBox="0 0 240 220"
      aria-hidden="true"
      data-speaker={profile}
      className={`spk ${isPlaying ? 'spk--on' : ''} ${className}`.trim()}
    >
      {drawBody(profile, {
        id,
        light: SPEAKER_STYLES[profile].light,
        volume,
        coverSrc,
      })}
    </svg>
  );
}
