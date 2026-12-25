import { VolumeIcon } from '../../../studio/icons.js';
import {
  type DeviceLookProps,
  Dial,
  FavoriteKey,
  type LookControls,
  LookSeek,
  LookTransport,
  Marquee,
  QualityKey,
  SwipeArt,
} from './LookParts.js';

const START = 215;
const SWEEP = 290;
const TICKS = 73;

function arcPath(radius: number): string {
  const at = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return `${(200 + radius * Math.cos(rad)).toFixed(2)} ${(200 + radius * Math.sin(rad)).toFixed(2)}`;
  };
  return `M ${at(START)} A ${String(radius)} ${String(radius)} 0 1 1 ${at(START + SWEEP)}`;
}

/** Kugel: ein Glasorb mit dem Cover darin, zwei Membranen pumpen den Bass. */
export function SphereLook({
  look,
  controls,
}: {
  look: DeviceLookProps;
  controls: LookControls;
}) {
  const { dial, position } = controls;
  return (
    <div className="sphere">
      <div className="sphere__stage">
        <span aria-hidden="true" className="sphere__shock" />
        <span
          aria-hidden="true"
          className="sphere__shock sphere__shock--late"
        />
        <span aria-hidden="true" className="sphere__floor" />
        <div className="orb">
          <span aria-hidden="true" className="orb__wing orb__wing--left" />
          <span aria-hidden="true" className="orb__wing orb__wing--right" />
          <div className="orb__body">
            <SwipeArt
              title={look.title}
              subtitle={look.subtitle}
              coverUrl={look.coverUrl}
              onPrevious={look.onPrevious}
              onNext={look.onNext}
              className="orb__art"
            />
            <span aria-hidden="true" className="orb__shade" />
            <span aria-hidden="true" className="orb__gloss" />
          </div>
        </div>
        <Dial
          controls={controls}
          mode="ring"
          startDeg={START}
          sweepDeg={SWEEP}
          className="sphere__ring"
        >
          <svg viewBox="0 0 400 400" aria-hidden="true">
            {Array.from({ length: TICKS }, (_, index) => {
              const ratio = index / (TICKS - 1);
              const isLit = ratio <= dial.value && dial.value > 0;
              return (
                <line
                  key={index}
                  x1="200"
                  x2="200"
                  y1={index % 6 === 0 ? 6 : 11}
                  y2="22"
                  transform={`rotate(${String(START + ratio * SWEEP)} 200 200)`}
                  className="sphere__tick"
                  data-lit={isLit}
                />
              );
            })}
            <path d={arcPath(186)} className="sphere__grip" />
            <g
              transform={`rotate(${String(START + dial.value * SWEEP)} 200 200)`}
            >
              <circle cx="200" cy="14" r="20" className="sphere__halo" />
              <circle cx="200" cy="14" r="9" className="sphere__pearl" />
            </g>
          </svg>
        </Dial>
        {look.canSetVolume ? (
          <button
            type="button"
            onClick={look.onToggleMute}
            aria-label={look.isMuted ? 'Ton einschalten' : 'Stummschalten'}
            aria-pressed={look.isMuted}
            className="sphere__mute st-focus"
          >
            <VolumeIcon size={18} />
            <span className="st-tabular">
              {look.isMuted
                ? 'Stumm'
                : `${String(Math.round(dial.value * 100))} %`}
            </span>
          </button>
        ) : null}
      </div>

      <div className="sphere__panel">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <Marquee
              text={look.title}
              className="st-display text-[28px] font-extrabold leading-tight lg:text-[44px]"
            />
            <Marquee
              text={look.subtitle}
              className="text-[16px] text-[#c9c3b6] lg:text-[19px]"
            />
          </div>
          <FavoriteKey look={look} className="sphere__heart st-focus" />
        </div>
        <div>
          <LookSeek position={position} durationSec={look.durationSec}>
            <span className="sphere__track" aria-hidden="true">
              <span
                style={{ transform: `scaleX(${String(position.value)})` }}
              />
            </span>
            <span
              className="sphere__bead"
              aria-hidden="true"
              style={{ left: `${String(position.value * 100)}%` }}
            />
          </LookSeek>
          <div className="flex items-center justify-between text-[13px] text-[#c9c3b6]">
            <span className="st-tabular">{controls.elapsed}</span>
            <QualityKey look={look} className="lk-quality st-focus" />
            <span className="st-tabular">{controls.remaining}</span>
          </div>
        </div>
        <LookTransport look={look} className="sphere__keys" />
      </div>
    </div>
  );
}
