import {
  type DeviceLookProps,
  Dial,
  type LookControls,
  LookSeek,
  LookTransport,
  Marquee,
  QualityKey,
  SwipeArt,
} from './LookParts.js';

const START = -140;
const SWEEP = 280;
const SEGMENTS = 44;

function Needle({ label, source }: { label: string; source: string }) {
  return (
    <div className="vu" data-source={source} aria-hidden="true">
      <svg viewBox="0 0 200 112">
        <path d="M28 74 A92 92 0 0 1 172 74" className="vu__arc" />
        <path d="M137 52 A92 92 0 0 1 172 74" className="vu__hot" />
        {[-50, -36, -22, -8, 6, 20, 34, 48].map((deg, index) => (
          <line
            key={deg}
            x1="100"
            x2="100"
            y1={index % 2 === 0 ? 26 : 32}
            y2="40"
            transform={`rotate(${String(deg)} 100 132)`}
            className="vu__tick"
          />
        ))}
        <text x="100" y="78" textAnchor="middle" className="vu__label">
          {label}
        </text>
        <g className="vu__needle">
          <line x1="100" y1="132" x2="100" y2="28" />
        </g>
      </svg>
    </div>
  );
}

/** Receiver: Aluminiumfront, leuchtende Anzeige, zwei Zeiger, ein Drehknopf. */
export function ReceiverLook({
  look,
  controls,
}: {
  look: DeviceLookProps;
  controls: LookControls;
}) {
  const { dial, position } = controls;
  const knobDeg = START + dial.value * SWEEP;
  return (
    <div className="receiver">
      <span aria-hidden="true" className="receiver__screws" />
      <div className="receiver__window">
        <div className="flex items-center justify-between gap-3">
          <span className="receiver__state">
            <i aria-hidden="true" />
            {look.isPlaying ? 'Spielt' : 'Pause'}
          </span>
          <QualityKey look={look} className="lk-quality st-focus" />
        </div>
        <div className="flex items-center gap-4">
          <SwipeArt
            title={look.title}
            subtitle={look.subtitle}
            coverUrl={look.coverUrl}
            onPrevious={look.onPrevious}
            onNext={look.onNext}
            className="receiver__art"
          />
          <div className="receiver__text min-w-0 flex-1">
            <Marquee
              text={look.title}
              className="text-[23px] font-bold leading-tight lg:text-[32px]"
            />
            <Marquee
              text={look.subtitle}
              className="mt-1 text-[15px] opacity-75 lg:text-[17px]"
            />
          </div>
        </div>
        <div className="receiver__text">
          <LookSeek position={position} durationSec={look.durationSec}>
            <span className="receiver__segments" aria-hidden="true">
              {Array.from({ length: SEGMENTS }, (_, index) => (
                <i
                  key={index}
                  data-lit={index / SEGMENTS < position.value}
                  data-head={
                    Math.floor(position.value * SEGMENTS - 0.0001) === index
                  }
                />
              ))}
            </span>
          </LookSeek>
          <div className="st-tabular flex justify-between text-[14px]">
            <span>{controls.elapsed}</span>
            <span>{controls.remaining}</span>
          </div>
        </div>
      </div>

      <div className="receiver__meters">
        <Needle label="Bass" source="bass" />
        <Needle label="Pegel" source="level" />
      </div>

      <div className="receiver__dial">
        <svg viewBox="0 0 240 240" aria-hidden="true" className="absolute">
          {Array.from({ length: 29 }, (_, index) => {
            const ratio = index / 28;
            return (
              <line
                key={index}
                x1="120"
                x2="120"
                y1={index % 7 === 0 ? 3 : 8}
                y2="16"
                transform={`rotate(${String(START + ratio * SWEEP)} 120 120)`}
                data-lit={ratio <= dial.value && dial.value > 0}
              />
            );
          })}
        </svg>
        <Dial
          controls={controls}
          mode="knob"
          startDeg={START}
          sweepDeg={SWEEP}
          className="knob"
        >
          <span
            aria-hidden="true"
            className="knob__grip"
            style={{ transform: `rotate(${String(knobDeg)}deg)` }}
          />
          <span aria-hidden="true" className="knob__face" />
          <span
            aria-hidden="true"
            className="knob__mark"
            style={{ transform: `rotate(${String(knobDeg)}deg)` }}
          />
        </Dial>
        {look.canSetVolume ? (
          <button
            type="button"
            onClick={look.onToggleMute}
            aria-label={look.isMuted ? 'Ton einschalten' : 'Stummschalten'}
            aria-pressed={look.isMuted}
            className="receiver__level st-tabular"
          >
            {look.isMuted
              ? 'Stumm'
              : `${String(Math.round(dial.value * 100))} %`}
          </button>
        ) : (
          <span className="receiver__level st-tabular">{controls.elapsed}</span>
        )}
      </div>

      <LookTransport look={look} withStop className="receiver__keys" />
    </div>
  );
}
