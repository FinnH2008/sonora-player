import { useRef } from 'react';
import {
  clock,
  type DeviceLookProps,
  type LookControls,
  LookSeek,
  LookTransport,
  Marquee,
  QualityKey,
  SwipeArt,
} from './LookParts.js';

const LEDS = 18;

/** Lautstärke als Säule aus Lämpchen; ohne Regler zeigt sie den Pegel. */
function LedColumn({
  look,
  controls,
}: {
  look: DeviceLookProps;
  controls: LookControls;
}) {
  const { volume } = controls;
  const rectRef = useRef<DOMRect | null>(null);
  const lamps = Array.from({ length: LEDS }, (_, index) => {
    const step = LEDS - 1 - index;
    return (
      <i
        key={step}
        data-lit={look.canSetVolume && volume.value * LEDS > step}
        style={
          look.canSetVolume
            ? undefined
            : {
                opacity: `calc(0.18 + clamp(0, var(--lk-level) * ${String(LEDS)} - ${String(step)}, 1))`,
                background: 'var(--lk-light)',
              }
        }
      />
    );
  });
  if (!look.canSetVolume) {
    return (
      <div className="radio__leds" aria-hidden="true">
        {lamps}
      </div>
    );
  }
  const move = (clientY: number) => {
    const rect = rectRef.current;
    if (rect) volume.preview(1 - (clientY - rect.top) / rect.height);
  };
  return (
    <div className="flex flex-col items-center gap-2">
      <div
        role="slider"
        tabIndex={0}
        data-no-sheet-swipe="true"
        aria-label="Lautstärke"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(volume.value * 100)}
        aria-valuetext={`${String(Math.round(volume.value * 100))} Prozent`}
        onKeyDown={(event) => {
          const step = event.key.startsWith('Page') ? 0.1 : 0.02;
          if (['ArrowRight', 'ArrowUp', 'PageUp'].includes(event.key)) {
            volume.set(volume.value + step);
          } else if (
            ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(event.key)
          ) {
            volume.set(volume.value - step);
          } else return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onPointerDown={(event) => {
          event.stopPropagation();
          rectRef.current = event.currentTarget.getBoundingClientRect();
          event.currentTarget.setPointerCapture(event.pointerId);
          move(event.clientY);
        }}
        onPointerMove={(event) => {
          if (volume.isDragging) move(event.clientY);
        }}
        onPointerUp={volume.commit}
        onPointerCancel={volume.cancel}
        className="radio__leds"
      >
        {lamps}
      </div>
      <button
        type="button"
        onClick={look.onToggleMute}
        aria-label={look.isMuted ? 'Ton einschalten' : 'Stummschalten'}
        aria-pressed={look.isMuted}
        className="radio__level st-tabular"
      >
        {look.isMuted ? 'Stumm' : Math.round(volume.value * 100)}
      </button>
    </div>
  );
}

/** Tischradio: Holz, Stoff vor der Membran und eine beleuchtete Skala. */
export function RadioLook({
  look,
  controls,
}: {
  look: DeviceLookProps;
  controls: LookControls;
}) {
  const { position } = controls;
  return (
    <div className="radio">
      <div className="radio__cabinet">
        <div className="radio__grille">
          <span aria-hidden="true" className="radio__cone" />
          <span aria-hidden="true" className="radio__cloth" />
          <div className="radio__sleeve">
            <SwipeArt
              title={look.title}
              subtitle={look.subtitle}
              coverUrl={look.coverUrl}
              onPrevious={look.onPrevious}
              onNext={look.onNext}
              className="h-full w-full"
            />
          </div>
          <LedColumn look={look} controls={controls} />
        </div>
        <div className="radio__side">
          <div className="radio__glass">
            <Marquee
              text={look.title}
              className="text-[22px] font-extrabold leading-tight lg:text-[30px]"
            />
            <div className="flex items-center gap-3">
              <Marquee
                text={look.subtitle}
                className="min-w-0 flex-1 text-[15px] lg:text-[17px]"
              />
              <QualityKey
                look={look}
                withWorld={false}
                className="radio__quality"
              />
            </div>
            <LookSeek
              position={position}
              durationSec={look.durationSec}
              className="radio__scale"
            >
              <svg
                viewBox="0 0 200 26"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {Array.from({ length: 41 }, (_, index) => (
                  <line
                    key={index}
                    x1={index * 5}
                    x2={index * 5}
                    y1={index % 10 === 0 ? 2 : index % 5 === 0 ? 9 : 14}
                    y2="26"
                  />
                ))}
              </svg>
              <span
                aria-hidden="true"
                className="radio__pointer"
                style={{ left: `${String(position.value * 100)}%` }}
              />
            </LookSeek>
            <div className="st-tabular flex justify-between text-[13px] font-semibold">
              <span>{controls.elapsed}</span>
              <span aria-hidden="true">{clock(look.durationSec / 2)}</span>
              <span>{clock(look.durationSec)}</span>
            </div>
          </div>
          <LookTransport look={look} withStop className="radio__keys" />
        </div>
      </div>
      <span aria-hidden="true" className="radio__table" />
    </div>
  );
}
