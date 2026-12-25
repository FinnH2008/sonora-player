import type { UpnpRendererStatus } from '@sonora/core';
import { motion } from 'motion/react';
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useRef,
  useState,
} from 'react';
import { Button, Input } from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { useUpnpCast } from './UpnpCastContext.js';
import {
  dragVolume,
  ringPath,
  ringPoint,
  volumeFromOffset,
} from './volume-ring.js';

const BOX = 340;
const CENTER = BOX / 2;
const RADIUS = 156;
const ARC = ringPath(CENTER, RADIUS);

export function describeSpeaker(
  status: UpnpRendererStatus | null,
  isActive: boolean,
): string {
  if (!isActive || !status) return 'Bereit';
  switch (status.transportState) {
    case 'PLAYING':
      return status.currentTitle
        ? `Spielt „${status.currentTitle}“`
        : 'Spielt gerade';
    case 'PAUSED_PLAYBACK':
      return 'Pausiert';
    case 'TRANSITIONING':
      return 'Lädt';
    default:
      return 'Bereit';
  }
}

/** Lautstärke als Ring um das Gerät: ziehen, tippen oder Pfeiltasten. */
export function VolumeRing({
  label,
  volume,
  isMuted,
  disabled = false,
  onChange,
  children,
}: {
  label: string;
  volume: number;
  isMuted: boolean;
  disabled?: boolean;
  onChange: (volume: number) => void;
  children: ReactNode;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const lastRef = useRef(volume);
  const [isDragging, setIsDragging] = useState(false);
  const knob = ringPoint(volume, CENTER, RADIUS);

  const at = (event: ReactPointerEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return volume;
    return volumeFromOffset(
      event.clientX - rect.left - rect.width / 2,
      event.clientY - rect.top - rect.height / 2,
    );
  };
  const push = (next: number) => {
    if (next === lastRef.current) return;
    if (Math.floor(next / 10) !== Math.floor(lastRef.current / 10)) {
      triggerHapticFeedback(5);
    }
    lastRef.current = next;
    onChange(next);
  };

  return (
    <div className="rm-dial">
      <input
        type="range"
        aria-label={label}
        aria-valuetext={isMuted ? 'Stumm' : `${String(volume)} Prozent`}
        min={0}
        max={100}
        step={2}
        disabled={disabled}
        value={volume}
        onChange={(event) => {
          push(Number(event.target.value));
        }}
        className="sr-only"
      />
      <svg
        ref={svgRef}
        viewBox={`0 0 ${String(BOX)} ${String(BOX)}`}
        aria-hidden="true"
        className="rm-dial__ring"
      >
        <path
          d={ARC}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.16}
          strokeWidth={isDragging ? 12 : 7}
          strokeLinecap="round"
          style={{ transition: 'stroke-width 180ms ease' }}
        />
        <path
          d={ARC}
          fill="none"
          stroke="var(--rm-light)"
          strokeOpacity={isMuted ? 0.35 : 1}
          strokeWidth={isDragging ? 12 : 7}
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${String(Math.max(0.01, volume))} 200`}
          style={{ transition: 'stroke-width 180ms ease' }}
        />
        {disabled ? null : (
          <circle
            className="rm-dial__knob"
            cx={knob.x}
            cy={knob.y}
            r={isDragging ? 15 : 11}
            fill="#ffffff"
            style={{ transition: 'r 180ms ease' }}
          />
        )}
        {disabled ? null : (
          <path
            d={ARC}
            data-testid="volume-ring"
            className="rm-dial__hit"
            fill="none"
            stroke="transparent"
            strokeWidth={52}
            strokeLinecap="round"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              setIsDragging(true);
              lastRef.current = volume;
              push(at(event));
            }}
            onPointerMove={(event) => {
              if (isDragging) push(dragVolume(lastRef.current, at(event)));
            }}
            onPointerUp={() => {
              setIsDragging(false);
            }}
            onPointerCancel={() => {
              setIsDragging(false);
            }}
          />
        )}
      </svg>
      <div className="rm-dial__body">{children}</div>
      <motion.p
        aria-hidden="true"
        initial={false}
        animate={{ scale: isDragging ? 1.35 : 1 }}
        transition={SPRING.bouncy}
        className="st-display st-tabular pointer-events-none absolute inset-x-0 bottom-[3%] text-center text-[30px] font-bold"
      >
        {isMuted ? 'Stumm' : volume}
      </motion.p>
    </div>
  );
}

/** Suchergebnis in Worten, direkt bei der Liste. */
export function ScanNote({ className = '' }: { className?: string }) {
  const { isScanning, scanOutcome, renderers } = useUpnpCast();
  const text = isScanning
    ? 'Ich höre mich im Heimnetz um.'
    : scanOutcome === 'found'
      ? renderers.length === 1
        ? 'Ein Lautsprecher gefunden.'
        : `${String(renderers.length)} Lautsprecher gefunden.`
      : scanOutcome === 'none'
        ? 'Kein Lautsprecher hat sich gemeldet. Ist er an und im selben WLAN wie Sonora?'
        : null;
  return (
    <p role="status" className={`text-[15px] ${className}`.trim()}>
      {text}
    </p>
  );
}

/** Für Geräte, die die Suche nicht sieht, etwa hinter Docker oder einem VLAN. */
export function AddressForm({ onAdded }: { onAdded?: () => void }) {
  const { isBusy, registerRenderer } = useUpnpCast();
  const [address, setAddress] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const url = address.trim();
        if (!url) return;
        void registerRenderer(url).then((isAdded) => {
          if (!isAdded) return;
          setAddress('');
          onAdded?.();
        });
      }}
    >
      <Input
        label="Adresse der Gerätebeschreibung"
        type="url"
        inputMode="url"
        placeholder="http://192.168.178.40:49152/description.xml"
        hint="Hilft, wenn die Suche das Gerät nicht sieht, zum Beispiel aus Docker heraus."
        value={address}
        onChange={(event) => {
          setAddress(event.target.value);
        }}
      />
      <Button type="submit" disabled={isBusy || !address.trim()}>
        Verbinden
      </Button>
    </form>
  );
}
