import './account.css';
import type { UpnpRendererProfile } from '@sonora/core';
import { motion } from 'motion/react';
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import type { PublicUserDto } from '../../client.js';
import { BrandLogo, LOGO_VARIANTS } from '../../components/BrandLogo.js';
import { ACCENT_PRESETS } from '../../design-system/accent.js';
import {
  type DeviceThemePreference,
  loadUiPrefs,
  saveUiPrefs,
  type UiPrefs,
} from '../../prefs.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { SpeakerBody } from '../remote/SpeakerBody.js';
import { shownPlayerStyle } from './account-model.js';
import { AppGuide, KeyRing } from './AppAccess.js';
import { BackstagePass } from './BackstagePass.js';
import { PlayfulExtras } from './PlayfulExtras.js';
import { SwipeTry } from './SwipeTry.js';
import { isStandalone } from '../../utils/app-features.js';

const PLAYER_STYLES: readonly {
  id: DeviceThemePreference;
  label: string;
  body: UpnpRendererProfile | null;
}[] = [
  { id: 'sonora', label: 'Standard', body: null },
  { id: 'kugel', label: 'Kugel', body: 'devialet-phantom' },
  { id: 'receiver', label: 'Receiver', body: 'yamaha-avr' },
  { id: 'tischradio', label: 'Tischradio', body: 'teufel-radio' },
];

function Block({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <motion.section
      aria-labelledby={id}
      initial={{ opacity: 0, y: 36 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={SPRING.glide}
      className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-12"
    >
      <div>
        <h2 id={id} className="st-display text-[24px] font-bold leading-tight">
          {title}
        </h2>
        <p className="mt-1 max-w-[44ch] text-[15px] text-[var(--st-text-2)]">
          {hint}
        </p>
      </div>
      <div className="min-w-0">{children}</div>
    </motion.section>
  );
}

/** Konto: der eigene Pass, Aussehen, Gesten und Zugänge für andere Apps. */
export function AccountView({ user }: { user: PublicUserDto }) {
  const [prefs, setPrefs] = useState(loadUiPrefs);
  useEffect(() => {
    const sync = () => {
      setPrefs(loadUiPrefs());
    };
    window.addEventListener('sonora:ui-prefs-changed', sync);
    return () => {
      window.removeEventListener('sonora:ui-prefs-changed', sync);
    };
  }, []);
  const update = (next: Partial<UiPrefs>) => {
    triggerHapticFeedback(8);
    saveUiPrefs(next);
    setPrefs((previous) => ({ ...previous, ...next }));
  };
  const accent =
    ACCENT_PRESETS.find((preset) => preset.id === prefs.accentColor)?.hex ??
    '#f26b3a';
  const playerStyle = shownPlayerStyle(prefs);

  return (
    <div className="space-y-14">
      <h1 className="sr-only">Konto</h1>
      <section
        aria-label="Dein Pass"
        className="acc-stage"
        style={{ '--acc-light': accent } as CSSProperties}
      >
        <div aria-hidden="true" className="st-pulse acc-stage__beams" />
        <div className="grid gap-2 px-5 pb-8 sm:px-10 lg:grid-cols-2 lg:items-center lg:gap-10">
          <BackstagePass
            user={user}
            accentHex={accent}
            logo={prefs.logoVariant}
          />
          <div className="space-y-7">
            <div>
              <p id="acc-color" className="st-display text-[22px] font-bold">
                Deine Farbe
              </p>
              <div
                role="radiogroup"
                aria-labelledby="acc-color"
                className="-ml-1.5 mt-2 flex flex-wrap gap-1"
              >
                {ACCENT_PRESETS.map((preset) => {
                  const isChosen = preset.id === prefs.accentColor;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={isChosen}
                      aria-label={preset.label}
                      onClick={() => {
                        update({ accentColor: preset.id });
                      }}
                      className="acc-swatch"
                    >
                      <motion.span
                        aria-hidden="true"
                        className="block h-9 w-9"
                        style={{ background: preset.hex }}
                        initial={false}
                        animate={{
                          borderRadius: isChosen ? 11 : 18,
                          scale: isChosen ? 1.16 : 0.86,
                          rotate: isChosen ? 45 : 0,
                        }}
                        transition={SPRING.bouncy}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <p id="acc-logo" className="st-display text-[22px] font-bold">
                Dein Logo
              </p>
              <div
                role="radiogroup"
                aria-labelledby="acc-logo"
                className="-ml-3 mt-1 flex flex-wrap"
              >
                {LOGO_VARIANTS.map((option) => {
                  const isChosen = option.id === prefs.logoVariant;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={isChosen}
                      onClick={() => {
                        update({ logoVariant: option.id });
                      }}
                      className="acc-logo"
                    >
                      {isChosen ? (
                        <motion.span
                          layoutId="acc-logo-chosen"
                          aria-hidden="true"
                          transition={SPRING.snappy}
                          className="absolute inset-0 rounded-[18px] bg-white/15"
                        />
                      ) : null}
                      <BrandLogo
                        variant={option.id}
                        className="relative h-12 w-12"
                      />
                      <span className="relative">{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      <Block
        id="acc-swipe"
        title="Titel wischen"
        hint="Zieh die Zeile nach links oder rechts. So verhält sich jeder Titel in deinen Listen."
      >
        <SwipeTry />
      </Block>

      <Block
        id="acc-player"
        title="Aussehen des Players"
        hint="Der große Player kann aussehen wie ein echtes Gerät."
      >
        <div
          role="radiogroup"
          aria-labelledby="acc-player"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {PLAYER_STYLES.map((option) => {
            const isChosen = option.id === playerStyle;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isChosen}
                onClick={() => {
                  update({ deviceTheme: option.id });
                }}
                className="st-focus relative flex cursor-pointer flex-col items-center gap-2 rounded-3xl px-3 pb-3 pt-5 text-[15px] font-medium"
              >
                {isChosen ? (
                  <motion.span
                    layoutId="acc-player-chosen"
                    aria-hidden="true"
                    transition={SPRING.snappy}
                    className="absolute inset-0 rounded-3xl bg-[var(--st-accent-soft)]"
                  />
                ) : null}
                {option.body ? (
                  <SpeakerBody
                    profile={option.body}
                    isPlaying={isChosen}
                    className="relative h-[84px]"
                  />
                ) : (
                  <span className="relative flex h-[84px] items-center">
                    <BrandLogo
                      variant={prefs.logoVariant}
                      className="h-14 w-14"
                    />
                  </span>
                )}
                <span className="relative">{option.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={playerStyle === 'auto'}
          onClick={() => {
            update(
              playerStyle === 'auto'
                ? { deviceTheme: 'sonora' }
                : { deviceTheme: 'auto', adaptiveDeviceUi: true },
            );
          }}
          className="st-focus mt-3 flex min-h-[56px] w-full cursor-pointer items-center justify-between gap-4 rounded-2xl text-left"
        >
          <span>
            <span className="block text-[16px] font-semibold">
              Nach dem Lautsprecher richten
            </span>
            <span className="block text-[14px] text-[var(--st-text-2)]">
              Wechselt von selbst, sobald ein passendes Gerät verbunden ist
            </span>
          </span>
          <span
            aria-hidden="true"
            className="flex h-8 w-[52px] shrink-0 items-center rounded-full p-1 transition-colors"
            style={{
              justifyContent:
                playerStyle === 'auto' ? 'flex-end' : 'flex-start',
              background:
                playerStyle === 'auto'
                  ? 'var(--st-accent)'
                  : 'var(--st-hairline-strong)',
            }}
          >
            <motion.span
              layout
              transition={SPRING.snappy}
              className="block h-6 w-6 rounded-full bg-white"
            />
          </span>
        </button>
      </Block>

      <Block
        id="acc-extras"
        title="Kleine Extras"
        hint="Dinge, die niemand braucht und trotzdem Freude machen."
      >
        <PlayfulExtras prefs={prefs} onChange={update} />
      </Block>

      {isStandalone() ? null : (
        <>
          <Block
            id="acc-apps"
            title="Andere Musik-Apps"
            hint="Deine Sammlung läuft auch in Apps, die OpenSubsonic verstehen."
          >
            <AppGuide user={user} />
          </Block>

          <Block
            id="acc-keys"
            title="Schlüsselbund"
            hint="Ein Schlüssel ersetzt dein Passwort auf einem Gerät. Geht es verloren, sperrst du nur diesen einen."
          >
            <KeyRing />
          </Block>
        </>
      )}
    </div>
  );
}
