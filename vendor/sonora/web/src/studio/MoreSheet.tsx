import { motion } from 'motion/react';
import { type ReactNode, useEffect, useState } from 'react';
import type { StudioNavSection } from '../App.js';
import type { PublicUserDto } from '../client.js';
import {
  BrandLogo,
  LOGO_VARIANTS,
  useLogoVariant,
} from '../components/BrandLogo.js';
import { ACCENT_PRESETS } from '../design-system/accent.js';
import { SheetShell } from '../design-system/Sheet.js';
import type { ThemeMode } from '../design-system/theme.js';
import { loadUiPrefs, saveUiPrefs } from '../prefs.js';
import {
  ClockIcon,
  CommandIcon,
  KeyboardIcon,
  LogoutIcon,
  PartyIcon,
  RadioIcon,
  RouteIcon,
  RemoteIcon,
  SettingsIcon,
  SparkIcon,
  SunriseIcon,
  SyncIcon,
  UserIcon,
} from './icons.js';
import { SPRING, staggerDelay } from './motion.js';
import { isStandalone } from '../utils/app-features.js';

export interface MoreSheetProps {
  open: boolean;
  onClose: () => void;
  user: PublicUserDto;
  isAdmin: boolean;
  activeNav: StudioNavSection;
  radioLive: boolean;
  partyLive: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (next: StudioNavSection) => void;
  onOpenSpeakers: () => void;
  onOpenCommandPalette: () => void;
  onOpenShortcuts: () => void;
  onStartTour: () => void;
  isSyncing: boolean;
  onQuickSync: () => void;
  onLogout: () => void;
}

interface Destination {
  /** Lautsprecher haben keine eigene Seite, sie öffnen das Geräte-Blatt. */
  id: StudioNavSection | 'speakers';
  label: string;
  hint: string;
  icon: ReactNode;
  tint: string;
}

/** Ziele im „Mehr“-Bereich. Verwaltung nur für Administratoren. */
export function resolveMoreDestinations(isAdmin: boolean): Destination[] {
  const list: Destination[] = [
    {
      id: 'radio',
      label: 'Radio',
      hint: 'Sender aus aller Welt',
      icon: <RadioIcon size={22} />,
      tint: '#ff6a3d',
    },
    {
      id: 'jam',
      label: 'Party',
      hint: 'Gemeinsam hören',
      icon: <PartyIcon size={22} />,
      tint: '#c86bff',
    },
    {
      id: 'speakers',
      label: 'Lautsprecher',
      hint: 'Musik im ganzen Haus',
      icon: <RemoteIcon size={22} />,
      tint: '#4fc3f7',
    },
    {
      id: 'alarm',
      label: 'Wecker',
      hint: 'Mit Musik aufwachen',
      icon: <SunriseIcon size={22} />,
      tint: '#ff9a5c',
    },
    {
      id: 'history',
      label: 'Hörverlauf',
      hint: 'Was zuletzt lief',
      icon: <ClockIcon size={22} />,
      tint: '#ffd166',
    },
    {
      id: 'account',
      label: isStandalone() ? 'Aussehen' : 'Konto & Zugänge',
      hint: isStandalone() ? 'Farbe, Logo, Player' : 'Aussehen, andere Apps',
      icon: <UserIcon size={22} />,
      tint: '#7ee0a1',
    },
  ];
  if (isAdmin) {
    list.push({
      id: 'admin',
      label: 'Verwaltung',
      hint: isStandalone()
        ? 'Musik, Geräte, System'
        : 'Mediatheken, Nutzer, System',
      icon: <SettingsIcon size={22} />,
      tint: '#b9b9c0',
    });
  }
  return list;
}

function Row({
  icon,
  label,
  trailing,
  onClick,
  danger,
  index,
}: {
  icon: ReactNode;
  label: string;
  trailing?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  index: number;
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: 0.12 + staggerDelay(index, 0.03) }}
      whileTap={{ scale: 0.98 }}
      className="flex h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors hover:bg-white/5"
      style={{ color: danger ? '#ff6b6b' : 'var(--st-text)' }}
    >
      <span
        className="flex w-6 justify-center"
        style={{ color: danger ? '#ff6b6b' : 'var(--st-text-2)' }}
      >
        {icon}
      </span>
      <span className="flex-1">{label}</span>
      {trailing}
    </motion.button>
  );
}

/**
 * „Mehr“: alle weiteren Bereiche, Einstellungen fürs Aussehen und das Konto
 * in einem Glas-Blatt, das von unten hereingleitet und sich wegwischen lässt.
 */
export function MoreSheet({
  open,
  onClose,
  user,
  isAdmin,
  activeNav,
  radioLive,
  partyLive,
  theme,
  onToggleTheme,
  onNavigate,
  onOpenSpeakers,
  onOpenCommandPalette,
  onOpenShortcuts,
  onStartTour,
  isSyncing,
  onQuickSync,
  onLogout,
}: MoreSheetProps) {
  const logoVariant = useLogoVariant();
  const [accent, setAccent] = useState(() => loadUiPrefs().accentColor);

  useEffect(() => {
    const sync = () => {
      setAccent(loadUiPrefs().accentColor);
    };
    window.addEventListener('sonora:ui-prefs-changed', sync);
    return () => {
      window.removeEventListener('sonora:ui-prefs-changed', sync);
    };
  }, []);

  const destinations = resolveMoreDestinations(isAdmin);
  const go = (id: Destination['id']) => {
    onClose();
    if (id === 'speakers') onOpenSpeakers();
    else onNavigate(id);
  };
  let rowIndex = 0;

  return (
    <SheetShell open={open} onClose={onClose} label="Mehr">
      <div className="flex items-center gap-3 px-1 pb-4 pt-2">
        <span
          className="flex h-12 w-12 items-center justify-center rounded-full text-[15px] font-semibold"
          style={{
            background:
              'linear-gradient(140deg, var(--st-accent) -40%, var(--st-raised) 70%)',
            border: '1px solid var(--st-hairline-strong)',
          }}
        >
          {user.username.slice(0, 2).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="st-display truncate text-[19px] font-semibold">
            {user.username}
          </p>
          <p className="text-[13px] text-[var(--st-text-2)]">
            {isStandalone()
              ? 'Musik von diesem Rechner'
              : isAdmin
                ? 'Administrator'
                : 'Mitglied'}
          </p>
        </div>
      </div>

      <div
        data-tour="more-places"
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-3"
      >
        {destinations.map((d, i) => {
          const active = activeNav === d.id;
          return (
            <motion.button
              key={d.id}
              type="button"
              onClick={() => {
                go(d.id);
              }}
              initial={{ opacity: 0, y: 18, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{
                ...SPRING.soft,
                delay: staggerDelay(i, 0.04),
              }}
              whileTap={{ scale: 0.95 }}
              aria-current={active ? 'page' : undefined}
              className="relative flex min-h-[92px] flex-col justify-between overflow-hidden rounded-2xl p-3.5 text-left"
              style={{
                background: `linear-gradient(150deg, ${d.tint}26 0%, rgba(255,255,255,0.03) 70%)`,
                border: active
                  ? `1px solid ${d.tint}`
                  : '1px solid var(--st-hairline)',
              }}
            >
              <span
                className="flex items-center justify-between"
                style={{ color: d.tint }}
              >
                {d.icon}
                {(d.id === 'radio' && radioLive) ||
                (d.id === 'jam' && partyLive) ? (
                  <span className="rounded-full bg-[var(--st-accent)] px-1.5 text-[10px] font-bold leading-[16px] text-[#1a0d06]">
                    Live
                  </span>
                ) : null}
              </span>
              <span>
                <span className="block text-[15px] font-semibold text-[var(--st-text)]">
                  {d.label}
                </span>
                <span className="block truncate text-[12px] text-[var(--st-text-2)]">
                  {d.hint}
                </span>
              </span>
            </motion.button>
          );
        })}
      </div>

      <div className="mt-4 rounded-2xl border border-[var(--st-hairline)] bg-white/[0.02] p-1">
        {isAdmin ? (
          <Row
            index={rowIndex++}
            icon={
              <span
                className="flex"
                style={{
                  animation: isSyncing
                    ? 'st-spin 1.1s linear infinite'
                    : undefined,
                }}
              >
                <SyncIcon size={20} />
              </span>
            }
            label="Mediathek abgleichen"
            onClick={() => {
              onQuickSync();
            }}
          />
        ) : null}
        <Row
          index={rowIndex++}
          icon={<RouteIcon size={20} />}
          label="Rundgang durch die App"
          onClick={() => {
            onClose();
            onStartTour();
          }}
        />
        <Row
          index={rowIndex++}
          icon={<CommandIcon size={20} />}
          label="Befehle & Schnellsuche"
          trailing={
            <kbd className="text-[12px] text-[var(--st-text-3)]">⌘K</kbd>
          }
          onClick={() => {
            onClose();
            onOpenCommandPalette();
          }}
        />
        <Row
          index={rowIndex++}
          icon={<KeyboardIcon size={20} />}
          label="Tastenkürzel"
          trailing={
            <kbd className="text-[12px] text-[var(--st-text-3)]">?</kbd>
          }
          onClick={() => {
            onClose();
            onOpenShortcuts();
          }}
        />
        <Row
          index={rowIndex++}
          icon={<SparkIcon size={20} />}
          label="Darstellung"
          trailing={
            <span className="text-[13px] text-[var(--st-text-2)]">
              {theme === 'dark' ? 'Dunkel' : 'Hell'}
            </span>
          }
          onClick={onToggleTheme}
        />
      </div>

      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...SPRING.soft, delay: 0.26 }}
        className="mt-4 rounded-2xl border border-[var(--st-hairline)] bg-white/[0.02] p-4"
      >
        <p className="mb-2 text-[13px] font-semibold text-[var(--st-text-2)]">
          Akzentfarbe
        </p>
        <div
          role="radiogroup"
          aria-label="Akzentfarbe"
          className="flex flex-wrap items-center gap-1"
        >
          {ACCENT_PRESETS.map((preset) => {
            const active = accent === preset.id;
            return (
              <motion.button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={preset.label}
                title={preset.label}
                whileTap={{ scale: 0.85 }}
                onClick={() => {
                  saveUiPrefs({ accentColor: preset.id });
                }}
                className="flex h-11 w-11 items-center justify-center rounded-full"
              >
                <motion.span
                  aria-hidden="true"
                  animate={{ scale: active ? 1.1 : 1 }}
                  transition={SPRING.bouncy}
                  className="h-6 w-6 rounded-full"
                  style={{
                    backgroundColor: preset.hex,
                    boxShadow: active
                      ? `0 0 0 2px var(--st-bg), 0 0 0 4px ${preset.hex}, 0 0 16px ${preset.hex}`
                      : undefined,
                  }}
                />
              </motion.button>
            );
          })}
        </div>
        <p className="mb-2 mt-4 text-[13px] font-semibold text-[var(--st-text-2)]">
          Logo
        </p>
        <div
          role="radiogroup"
          aria-label="Logo"
          className="grid grid-cols-3 gap-2"
        >
          {LOGO_VARIANTS.map((option) => {
            const active = logoVariant === option.id;
            return (
              <motion.button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={option.description}
                whileTap={{ scale: 0.94 }}
                onClick={() => {
                  saveUiPrefs({ logoVariant: option.id });
                }}
                className="flex flex-col items-center gap-1.5 rounded-xl py-2.5 text-[12px] font-medium"
                style={{
                  border: active
                    ? '1px solid var(--st-text)'
                    : '1px solid var(--st-hairline)',
                  color: active ? 'var(--st-text)' : 'var(--st-text-2)',
                }}
              >
                <BrandLogo variant={option.id} className="h-8 w-8" />
                {option.label}
              </motion.button>
            );
          })}
        </div>
      </motion.section>

      {isStandalone() ? null : (
        <div className="mt-4 rounded-2xl border border-[var(--st-hairline)] bg-white/[0.02] p-1">
          <Row
            index={rowIndex}
            icon={<LogoutIcon size={20} />}
            label="Abmelden"
            danger
            onClick={() => {
              onClose();
              onLogout();
            }}
          />
        </div>
      )}
    </SheetShell>
  );
}
