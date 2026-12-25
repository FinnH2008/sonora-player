import type { FsMountRoot, Library, ScanRun } from '@sonora/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  type AdminBrowseFsResponseDto,
  type PublicUserDto,
  type ScanProgressDto,
  sonoraApi,
  SonoraApiClientError,
} from '../client.js';
import { BrandLogo, useLogoVariant } from '../components/BrandLogo.js';
import { Button, useToast } from '../design-system/components.js';
import type { ThemeMode } from '../design-system/theme.js';
import { AccountStep } from '../features/setup/AccountStep.js';
import { MountDiscoveryStep } from '../features/setup/MountDiscoveryStep.js';
import { QualityProfileStep } from '../features/setup/QualityProfileStep.js';
import { ScanProgressStep } from '../features/setup/ScanProgressStep.js';
import { RisingItem, RisingTitle } from '../features/setup/SetupParts.js';
import { SetupSummaryStep } from '../features/setup/SetupSummaryStep.js';
import { type SignInMode, SignInPanel } from '../features/setup/SignInPanel.js';
import {
  MUTE_STRINGS,
  StringsStage,
  type StringsStageHandle,
} from '../features/setup/StringsStage.js';
import {
  STRING_COUNT,
  type StringBand,
} from '../features/setup/strings-model.js';
import {
  clearWizardStep,
  loadWizardStep,
  saveWizardStep,
} from '../features/setup/wizard-progress.js';
import { SPRING, staggerDelay } from '../studio/motion.js';
import { StudioAura } from '../studio/StudioAura.js';
import { getTimeOfDayGreeting } from '../utils/greeting.js';
import { suggestPassword } from '../utils/passwordStrength.js';

export interface AuthSetupViewProps {
  brandName: string;
  setupRequired: boolean;
  setupTokenRequired: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (user: PublicUserDto) => void;
  onJoinPartyCode?: (inviteCode: string) => void;
  initialWizardOpen?: boolean;
  /** Bereits angelegtes Konto, wenn die Einrichtung nach einem Neuladen weitergeht. */
  resumeAdmin?: PublicUserDto | undefined;
}

export type OnboardingStep = 1 | 2 | 3 | 4 | 5 | 6;
export type AudioResolutionKbps = 256 | 320 | 512 | 1411 | 4608 | 9216;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function shouldShowOnboardingWizard(
  setupRequired: boolean,
  hasCreatedAdmin: boolean,
  interactiveWizardActive = false,
): boolean {
  return setupRequired || hasCreatedAdmin || interactiveWizardActive;
}

const WIZARD_STEPS: ReadonlyArray<{
  step: OnboardingStep;
  name: string;
  title: string;
  intro: string;
}> = [
  {
    step: 1,
    name: 'Start',
    title: 'Deine Musik, dein Server',
    intro:
      'In ein paar Minuten ist alles eingerichtet. Halte nur bereit, wo deine Musik liegt.',
  },
  {
    step: 2,
    name: 'Konto',
    title: 'Dein Konto',
    intro: 'Damit verwaltest du die Musik und lädst andere ein.',
  },
  {
    step: 3,
    name: 'Musik',
    title: 'Wo liegt deine Musik?',
    intro: 'Deine Dateien bleiben, wo sie sind. Es wird nichts verändert.',
  },
  {
    step: 4,
    name: 'Einlesen',
    title: 'Wir hören uns um',
    intro: 'Titel, Alben und Cover wandern in deine Mediathek.',
  },
  {
    step: 5,
    name: 'Klang',
    title: 'Wie soll es klingen?',
    intro: 'Das gilt für alle Geräte. Ändern kannst du es jederzeit.',
  },
  {
    step: 6,
    name: 'Fertig',
    title: 'Alles gestimmt',
    intro: 'Such dir etwas aus und dreh auf.',
  },
];

const SIGN_IN_INTRO: Record<SignInMode, { title: string; intro: string }> = {
  login: {
    title: '',
    intro: 'Melde dich an und hör dort weiter, wo du aufgehört hast.',
  },
  party: {
    title: 'Komm zur Party',
    intro: 'Mit dem Code vom Gastgeber wünschst du dir Titel, ganz ohne Konto.',
  },
  invite: {
    title: 'Schön, dass du da bist',
    intro: 'Löse deine Einladung ein und leg dein eigenes Konto an.',
  },
};

/** Zeit für den Schlussakkord, bevor die App aufgeht. */
const FINALE_MS = 520;
const WIDE_LAYOUT_PX = 1024;

/** Auf breiten Bildschirmen füllen die Saiten die linke Seite, sonst liegen sie oben. */
function setupStringBand(
  width: number,
  height: number,
  isWizard: boolean,
): StringBand {
  if (width < WIDE_LAYOUT_PX) return { top: 88, bottom: 178 };
  return isWizard
    ? { top: height * 0.22, bottom: height * 0.84 }
    : { top: height * 0.17, bottom: height * 0.55 };
}

export function AuthSetupView({
  brandName,
  setupRequired,
  setupTokenRequired,
  theme,
  onToggleTheme,
  onAuthenticated,
  onJoinPartyCode,
  initialWizardOpen = false,
  resumeAdmin,
}: AuthSetupViewProps) {
  const logoVariant = useLogoVariant();
  const { pushToast } = useToast();
  const prefersReducedMotion = useReducedMotion();

  const [interactiveWizardActive, setInteractiveWizardActive] =
    useState<boolean>(
      setupRequired || initialWizardOpen || resumeAdmin !== undefined,
    );
  const [wizardStep, setWizardStep] = useState<OnboardingStep>(() =>
    resumeAdmin ? (loadWizardStep() ?? 3) : 1,
  );
  const [stepDirection, setStepDirection] = useState<1 | -1>(1);
  const [createdAdmin, setCreatedAdmin] = useState<PublicUserDto | null>(
    resumeAdmin ?? null,
  );
  const [isFinishingWizard, setIsFinishingWizard] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const stringsRef = useRef<StringsStageHandle | null>(null);

  function goToStep(nextStep: OnboardingStep) {
    setStepDirection(nextStep >= wizardStep ? 1 : -1);
    setWizardStep(nextStep);
    setFormError(null);
    window.scrollTo({ top: 0 });
    if (nextStep >= 3) saveWizardStep(nextStep);
  }

  const [authMode, setAuthMode] = useState<SignInMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [setupToken, setSetupToken] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Step 3: Multi-root mounted volume discovery & safe folder browser
  const [fsRoots, setFsRoots] = useState<FsMountRoot[]>([]);
  const [selectedRootId, setSelectedRootId] = useState<string | undefined>(
    undefined,
  );
  const [browseData, setBrowseData] = useState<AdminBrowseFsResponseDto | null>(
    null,
  );
  const [isBrowsing, setIsBrowsing] = useState(false);
  const [connectingRootPath, setConnectingRootPath] = useState<string | null>(
    null,
  );
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [newLibName, setNewLibName] = useState('');
  const [newLibPath, setNewLibPath] = useState('');
  const [step3Error, setStep3Error] = useState<string | null>(null);

  // Step 4: Non-blocking scan progress, auto-sync watcher & schedule
  const [scanRuns, setScanRuns] = useState<ScanRun[]>([]);
  const [activeProgress, setActiveProgress] = useState<
    Record<string, ScanProgressDto>
  >({});
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [watcherEnabled, setWatcherEnabled] = useState(true);
  const [scheduleIntervalMinutes, setScheduleIntervalMinutes] = useState(0);
  const [isSavingSync, setIsSavingSync] = useState(false);

  // Step 5: Optional server settings (Studio Lossless / Balanced Opus / Kompakt MP3)
  const [defaultTranscodeFormat, setDefaultTranscodeFormat] = useState<
    'opus' | 'mp3' | 'raw'
  >('raw');
  const [defaultTranscodeBitrate, setDefaultTranscodeBitrate] =
    useState<AudioResolutionKbps>(9216);
  const [metadataLookupEnabled, setMetadataLookupEnabled] = useState(false);
  const [preferEmbeddedArt, setPreferEmbeddedArt] = useState(true);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Step 6: PWA installation prompt
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [pwaInstalled, setPwaInstalled] = useState(false);

  useEffect(() => {
    if (setupRequired || initialWizardOpen) {
      setInteractiveWizardActive(true);
    }
  }, [setupRequired, initialWizardOpen]);

  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setPwaInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const showOnboardingWizard = shouldShowOnboardingWizard(
    setupRequired,
    createdAdmin !== null,
    interactiveWizardActive,
  );

  const stringBand = useCallback(
    (width: number, height: number) =>
      setupStringBand(width, height, showOnboardingWizard),
    [showOnboardingWizard],
  );

  // Der Abschluss klingt als voller Akkord.
  useEffect(() => {
    if (wizardStep === 6) stringsRef.current?.strum();
  }, [wizardStep]);

  // Solange eingelesen wird, zupft der Fortschritt mit.
  const scannedFiles = Object.values(activeProgress).reduce(
    (sum, entry) => sum + entry.filesScanned,
    0,
  );
  useEffect(() => {
    if (wizardStep === 4 && scannedFiles > 0) stringsRef.current?.strum();
  }, [wizardStep, scannedFiles]);

  // Nach einem Neuladen im Ordner-Schritt die Ordnerliste wieder füllen.
  const resumedRef = useRef(false);
  useEffect(() => {
    if (resumedRef.current || !resumeAdmin || wizardStep !== 3) return;
    resumedRef.current = true;
    void loadFolderBrowser('');
  });

  const refreshWizardScans = useCallback(async () => {
    try {
      const scansRes = await sonoraApi.adminListScans();
      setScanRuns(scansRes.scanRuns);
      setActiveProgress(scansRes.activeProgress);
    } catch {
      // Ignore transient poll errors while session is establishing
    }
  }, []);

  // Poll non-blocking live scan progress while user is in Step 4
  useEffect(() => {
    if (!showOnboardingWizard || wizardStep !== 4) return;
    void refreshWizardScans();
    const timer = window.setInterval(() => {
      void refreshWizardScans();
    }, 1500);
    return () => {
      window.clearInterval(timer);
    };
  }, [showOnboardingWizard, wizardStep, refreshWizardScans]);

  async function ensureWizardAdminSession(): Promise<PublicUserDto | null> {
    if (createdAdmin) return createdAdmin;
    try {
      const res = await sonoraApi.getMe();
      setCreatedAdmin(res.user);
      return res.user;
    } catch {
      return null;
    }
  }

  async function loadFolderBrowser(subpath: string, rootId?: string) {
    setIsBrowsing(true);
    setStep3Error(null);
    try {
      await ensureWizardAdminSession();
      const [rootsResult, libsResult] = await Promise.allSettled([
        sonoraApi.adminDiscoverFsRoots(),
        sonoraApi.adminListLibraries(),
      ]);

      const discoveredRoots =
        rootsResult.status === 'fulfilled' ? rootsResult.value.roots : [];
      if (rootsResult.status === 'fulfilled') {
        setFsRoots(discoveredRoots);
      }
      if (libsResult.status === 'fulfilled') {
        setLibraries(libsResult.value.libraries);
      }

      const fallbackRoot =
        rootId ??
        selectedRootId ??
        discoveredRoots.find((r) => r.readable)?.id ??
        discoveredRoots[0]?.id;

      if (fallbackRoot !== selectedRootId) {
        setSelectedRootId(fallbackRoot);
      }

      try {
        const fsRes = await sonoraApi.adminBrowseFs(subpath, fallbackRoot);
        setBrowseData(fsRes);
        if (!newLibPath) {
          setNewLibPath(fsRes.currentPath);
          setNewLibName(
            fsRes.relativePath
              ? (fsRes.relativePath.split('/').pop() ?? 'Musikarchiv')
              : (discoveredRoots.find(
                  (r) => r.id === (fsRes.rootId ?? fallbackRoot),
                )?.label ?? 'Hauptmediathek'),
          );
        }
      } catch (browseErr) {
        setBrowseData(null);
        const firstRoot = discoveredRoots[0];
        if (!firstRoot || firstRoot.readable) {
          setStep3Error(
            browseErr instanceof Error
              ? browseErr.message
              : 'Die Ordner ließen sich nicht laden.',
          );
        }
      }
    } catch (err) {
      setStep3Error(
        err instanceof Error
          ? err.message
          : 'Die Ordner ließen sich nicht laden.',
      );
    } finally {
      setIsBrowsing(false);
    }
  }

  function handleSuggestPassword() {
    setFormError(null);
    setPassword(suggestPassword());
    setShowPassword(true);
    stringsRef.current?.strum();
    if (!username.trim()) {
      setUsername('admin');
    }
  }

  async function createAdminAccount(continueInWizard: boolean) {
    setFormError(null);

    if (createdAdmin) {
      if (continueInWizard) {
        goToStep(3);
        await loadFolderBrowser('');
      } else {
        clearWizardStep();
        enterApp(createdAdmin);
      }
      return;
    }

    const trimmedUser = username.trim();
    if (trimmedUser.length < 3) {
      stringsRef.current?.buzz();
      setFormError('Der Benutzername braucht mindestens 3 Zeichen.');
      return;
    }
    if (password.length < 8) {
      stringsRef.current?.buzz();
      setFormError('Das Passwort braucht mindestens 8 Zeichen.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await sonoraApi.completeSetup({
        username: trimmedUser,
        password,
        setupToken: setupToken.trim() || undefined,
      });

      setCreatedAdmin(res.user);
      if (continueInWizard) {
        goToStep(3);
        await loadFolderBrowser('');
      } else {
        clearWizardStep();
        enterApp(res.user);
      }
    } catch (err) {
      const msg =
        err instanceof SonoraApiClientError
          ? err.message
          : 'Der Server antwortet nicht. Versuch es gleich noch einmal.';
      stringsRef.current?.buzz();
      setFormError(msg);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSetupSubmit(e: FormEvent) {
    e.preventDefault();
    await createAdminAccount(true);
  }

  async function handleAddLibraryInWizard(e: FormEvent) {
    e.preventDefault();
    setStep3Error(null);
    if (!newLibName.trim() || !newLibPath.trim()) {
      setStep3Error('Bitte gib einen Namen und einen Ordnerpfad an.');
      return;
    }
    try {
      await ensureWizardAdminSession();
      await sonoraApi.adminCreateLibrary({
        name: newLibName.trim(),
        rootPath: newLibPath.trim(),
        isEnabled: true,
        autoScan: true,
      });
      await loadFolderBrowser('', selectedRootId);
      setNewLibName('');
      setNewLibPath('');
    } catch (err) {
      setStep3Error(
        err instanceof Error
          ? err.message
          : 'Der Ordner ließ sich nicht verbinden.',
      );
    }
  }

  async function handleConnectCandidateMount(root: FsMountRoot) {
    setStep3Error(null);
    setConnectingRootPath(root.path);
    try {
      await ensureWizardAdminSession();
      await sonoraApi.adminCreateLibrary({
        name: root.label,
        rootPath: root.path,
        isEnabled: true,
        autoScan: true,
      });
      await loadFolderBrowser('', root.id);
    } catch (err) {
      setStep3Error(
        err instanceof Error
          ? err.message
          : 'Der Ordner ließ sich nicht verbinden.',
      );
    } finally {
      setConnectingRootPath(null);
    }
  }

  async function handleStartWizardScan() {
    setScanError(null);
    if (libraries.length === 0) {
      setScanError('Verbinde zuerst einen Musikordner.');
      return;
    }
    setIsScanning(true);
    try {
      await ensureWizardAdminSession();
      for (const lib of libraries) {
        await sonoraApi.adminTriggerScan(lib.id, false);
      }
      await refreshWizardScans();
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Das Einlesen ließ sich nicht starten.',
      );
    } finally {
      setIsScanning(false);
    }
  }

  async function handleContinueFromStep4() {
    setIsSavingSync(true);
    try {
      await ensureWizardAdminSession();
      await Promise.all([
        sonoraApi.adminSetSetting('scan.watcher_enabled', watcherEnabled),
        sonoraApi.adminSetSetting(
          'scan.schedule_interval_minutes',
          scheduleIntervalMinutes,
        ),
      ]);
      await refreshWizardScans();
      goToStep(5);
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Die Einstellung ließ sich nicht speichern.',
        'danger',
      );
    } finally {
      setIsSavingSync(false);
    }
  }

  async function handleSaveOptionalSettings(e: FormEvent) {
    e.preventDefault();
    setIsSavingSettings(true);
    try {
      await ensureWizardAdminSession();
      await Promise.all([
        sonoraApi.adminSetSetting(
          'transcode.default_format',
          defaultTranscodeFormat,
        ),
        sonoraApi.adminSetSetting(
          'transcode.default_bitrate_kbps',
          defaultTranscodeBitrate,
        ),
        sonoraApi.adminSetSetting(
          'metadata.lookup_enabled',
          metadataLookupEnabled,
        ),
        sonoraApi.adminSetSetting(
          'metadata.prefer_embedded_art',
          preferEmbeddedArt,
        ),
      ]);
      goToStep(6);
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Die Einstellungen ließen sich nicht speichern.',
        'danger',
      );
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function handleInstallPwaClick() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setPwaInstalled(true);
      setDeferredPrompt(null);
      pushToast(`${brandName} wurde installiert`, 'success');
    }
  }

  async function handleFinishWizard() {
    clearWizardStep();
    if (createdAdmin) {
      enterApp(createdAdmin);
      return;
    }
    setIsFinishingWizard(true);
    try {
      const me = await sonoraApi.getMe();
      setCreatedAdmin(me.user);
      enterApp(me.user);
    } catch {
      setInteractiveWizardActive(false);
      pushToast('Bitte melde dich mit deinem Konto an.', 'info');
    } finally {
      setIsFinishingWizard(false);
    }
  }

  /** Schlussakkord, dann öffnet sich die App. */
  function enterApp(user: PublicUserDto) {
    if (prefersReducedMotion) {
      onAuthenticated(user);
      return;
    }
    setIsLeaving(true);
    stringsRef.current?.strum();
    window.setTimeout(() => {
      onAuthenticated(user);
    }, FINALE_MS);
  }

  function handleJoinParty(code: string) {
    if (onJoinPartyCode) {
      onJoinPartyCode(code);
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('party', code);
    window.location.href = url.toString();
  }

  const activeStep =
    WIZARD_STEPS.find((entry) => entry.step === wizardStep) ?? WIZARD_STEPS[0];
  const signIn = SIGN_IN_INTRO[authMode];
  const title = showOnboardingWizard
    ? (activeStep?.title ?? '')
    : signIn.title || getTimeOfDayGreeting();
  const intro = showOnboardingWizard ? activeStep?.intro : signIn.intro;
  const sceneKey = showOnboardingWizard
    ? `step-${String(wizardStep)}`
    : authMode;

  const heading = (
    <div>
      {showOnboardingWizard ? (
        <p className="st-tabular mb-2 text-[14px] font-medium text-[var(--st-text-2)] lg:hidden">
          Schritt {String(wizardStep)} von {String(WIZARD_STEPS.length)}
        </p>
      ) : null}
      <RisingTitle
        key={title}
        text={title}
        className={
          showOnboardingWizard
            ? 'text-[36px] leading-[1.04] sm:text-[44px]'
            : 'text-[44px] leading-[1.02] sm:text-[60px] xl:text-[84px]'
        }
      />
      <p className="mt-2 max-w-[34ch] text-[16px] leading-relaxed text-[var(--st-text-2)] lg:text-[17px]">
        {intro}
      </p>
    </div>
  );

  return (
    <div
      className="relative isolate min-h-[100dvh] overflow-x-hidden bg-[var(--st-bg)] text-[var(--st-text)]"
      data-theme={theme}
    >
      <StudioAura colorA="#6b4a2a" colorB="#1a2f4a" intensity={0.7} />
      <StringsStage
        ref={stringsRef}
        theme={theme}
        litCount={
          isLeaving ? STRING_COUNT : showOnboardingWizard ? wizardStep : 0
        }
        band={stringBand}
      />

      <motion.div
        animate={
          isLeaving ? { opacity: 0, scale: 1.02 } : { opacity: 1, scale: 1 }
        }
        transition={{ duration: 0.3, delay: isLeaving ? 0.2 : 0 }}
        className="relative z-10"
        onKeyDown={(event) => {
          if (event.key.length === 1 || event.key === 'Backspace') {
            stringsRef.current?.pluck();
          }
        }}
      >
        <header className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 px-5 pt-[max(1rem,var(--sn-safe-top))] sm:px-8 lg:px-12 lg:pt-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandLogo variant={logoVariant} className="h-8 w-8 shrink-0" />
            <p className="st-display truncate text-[18px] font-bold">
              {brandName}
            </p>
          </div>
          <div className="flex shrink-0 items-center">
            {!setupRequired && showOnboardingWizard ? (
              <button
                type="button"
                onClick={() => {
                  if (createdAdmin) {
                    void handleFinishWizard();
                    return;
                  }
                  setStepDirection(-1);
                  setInteractiveWizardActive(false);
                }}
                className={HEADER_BUTTON}
              >
                Schließen
              </button>
            ) : null}
            <button
              type="button"
              onClick={onToggleTheme}
              className={HEADER_BUTTON}
            >
              {theme === 'dark' ? 'Hell' : 'Dunkel'}
            </button>
          </div>
        </header>

        <div className="lg:grid lg:min-h-[100dvh] lg:grid-cols-[minmax(0,1fr)_minmax(0,600px)] lg:gap-12 lg:px-12">
          <div className="hidden lg:block">
            <div className="sticky top-0 h-[100dvh]">
              {showOnboardingWizard ? (
                <ol aria-label="Schritte der Einrichtung">
                  {WIZARD_STEPS.map((entry, index) => {
                    const state =
                      entry.step === wizardStep
                        ? 'now'
                        : entry.step < wizardStep
                          ? 'done'
                          : 'next';
                    return (
                      <motion.li
                        key={entry.step}
                        aria-current={state === 'now' ? 'step' : undefined}
                        initial={
                          prefersReducedMotion ? false : { opacity: 0, x: -20 }
                        }
                        animate={{ opacity: state === 'next' ? 0.55 : 1, x: 0 }}
                        transition={{
                          ...SPRING.soft,
                          delay: staggerDelay(index, 0.05),
                        }}
                        className="absolute left-0 -translate-y-full pb-3"
                        style={{
                          top: `${String(22 + (62 * index) / (WIZARD_STEPS.length - 1))}%`,
                        }}
                      >
                        <motion.span
                          initial={false}
                          animate={{ scale: state === 'now' ? 1 : 0.62 }}
                          transition={
                            prefersReducedMotion ? { duration: 0 } : SPRING.soft
                          }
                          className="st-display block origin-bottom-left text-[44px] font-bold leading-none"
                        >
                          {entry.name}
                        </motion.span>
                      </motion.li>
                    );
                  })}
                </ol>
              ) : (
                <div className="absolute inset-x-0 top-[62%]">{heading}</div>
              )}
            </div>
          </div>

          <main
            {...MUTE_STRINGS}
            className="px-5 pb-[max(2rem,var(--sn-safe-bottom))] pt-[calc(210px+var(--sn-safe-top))] sm:mx-auto sm:max-w-[640px] sm:px-8 lg:flex lg:w-full lg:max-w-none lg:items-center lg:px-0 lg:py-24"
          >
            <div className="w-full lg:rounded-[32px] lg:border lg:border-[var(--st-hairline)] lg:bg-[var(--st-surface)] lg:p-10 lg:shadow-[var(--st-shadow-hero)]">
              <AnimatePresence
                mode="popLayout"
                initial={false}
                custom={stepDirection}
              >
                <motion.div
                  key={showOnboardingWizard ? sceneKey : 'sign-in'}
                  initial={
                    prefersReducedMotion
                      ? false
                      : { opacity: 0, x: stepDirection * 36 }
                  }
                  animate={{ opacity: 1, x: 0 }}
                  exit={{
                    opacity: 0,
                    x: prefersReducedMotion ? 0 : stepDirection * -24,
                  }}
                  transition={
                    prefersReducedMotion ? { duration: 0 } : SPRING.soft
                  }
                  className="space-y-7"
                >
                  <div className={showOnboardingWizard ? '' : 'lg:hidden'}>
                    {heading}
                  </div>

                  {!showOnboardingWizard ? (
                    <SignInPanel
                      mode={authMode}
                      onModeChange={(next) => {
                        setAuthMode(next);
                        stringsRef.current?.strum();
                      }}
                      onSignedIn={enterApp}
                      onJoinParty={handleJoinParty}
                      onRejected={() => {
                        stringsRef.current?.buzz();
                      }}
                    />
                  ) : wizardStep === 1 ? (
                    <WelcomeStep
                      onStart={() => {
                        goToStep(2);
                      }}
                    />
                  ) : wizardStep === 2 ? (
                    <AccountStep
                      username={username}
                      password={password}
                      setupToken={setupToken}
                      setupTokenRequired={setupTokenRequired}
                      revealed={showPassword}
                      createdUsername={createdAdmin?.username ?? null}
                      isSubmitting={isSubmitting}
                      error={formError}
                      onChangeUsername={(value) => {
                        setUsername(value);
                        setFormError(null);
                      }}
                      onChangePassword={(value) => {
                        setPassword(value);
                        setFormError(null);
                      }}
                      onChangeSetupToken={setSetupToken}
                      onRevealedChange={setShowPassword}
                      onSuggestPassword={handleSuggestPassword}
                      onBack={() => {
                        goToStep(1);
                      }}
                      onSubmit={(event) => {
                        void handleSetupSubmit(event);
                      }}
                    />
                  ) : wizardStep === 3 ? (
                    <MountDiscoveryStep
                      fsRoots={fsRoots}
                      selectedRootId={selectedRootId}
                      browseData={browseData}
                      isBrowsing={isBrowsing}
                      connectingRootPath={connectingRootPath}
                      libraries={libraries}
                      newLibName={newLibName}
                      newLibPath={newLibPath}
                      stepError={step3Error}
                      onChangeLibName={setNewLibName}
                      onChangeLibPath={setNewLibPath}
                      onReloadBrowser={loadFolderBrowser}
                      onConnectCandidateMount={handleConnectCandidateMount}
                      onAddLibrary={handleAddLibraryInWizard}
                      onBack={() => {
                        goToStep(2);
                      }}
                      onContinue={() => {
                        void refreshWizardScans();
                        goToStep(4);
                      }}
                    />
                  ) : wizardStep === 4 ? (
                    <ScanProgressStep
                      libraries={libraries}
                      scanRuns={scanRuns}
                      activeProgress={activeProgress}
                      isScanning={isScanning}
                      scanError={scanError}
                      watcherEnabled={watcherEnabled}
                      scheduleIntervalMinutes={scheduleIntervalMinutes}
                      isSavingSync={isSavingSync}
                      onToggleWatcher={() => {
                        setWatcherEnabled((prev) => !prev);
                      }}
                      onChangeScheduleInterval={setScheduleIntervalMinutes}
                      onStartScan={handleStartWizardScan}
                      onBack={() => {
                        goToStep(3);
                      }}
                      onContinue={handleContinueFromStep4}
                    />
                  ) : wizardStep === 5 ? (
                    <QualityProfileStep
                      defaultTranscodeFormat={defaultTranscodeFormat}
                      defaultTranscodeBitrate={defaultTranscodeBitrate}
                      metadataLookupEnabled={metadataLookupEnabled}
                      preferEmbeddedArt={preferEmbeddedArt}
                      isSavingSettings={isSavingSettings}
                      onSelectProfile={(fmt, kbps) => {
                        setDefaultTranscodeFormat(fmt);
                        setDefaultTranscodeBitrate(kbps);
                        stringsRef.current?.strum();
                      }}
                      onTogglePreferEmbeddedArt={() => {
                        setPreferEmbeddedArt((prev) => !prev);
                      }}
                      onToggleMetadataLookup={() => {
                        setMetadataLookupEnabled((prev) => !prev);
                      }}
                      onBack={() => {
                        goToStep(4);
                      }}
                      onSkip={() => {
                        goToStep(6);
                      }}
                      onSubmit={handleSaveOptionalSettings}
                    />
                  ) : (
                    <SetupSummaryStep
                      brandName={brandName}
                      adminUsername={
                        createdAdmin?.username ?? (username.trim() || null)
                      }
                      libraries={libraries}
                      defaultTranscodeFormat={defaultTranscodeFormat}
                      defaultTranscodeBitrate={defaultTranscodeBitrate}
                      canInstallPwa={Boolean(deferredPrompt && !pwaInstalled)}
                      isFinishing={isFinishingWizard || isLeaving}
                      onInstallPwa={handleInstallPwaClick}
                      onBack={() => {
                        goToStep(5);
                      }}
                      onFinish={handleFinishWizard}
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </main>
        </div>
      </motion.div>
    </div>
  );
}

const HEADER_BUTTON =
  'st-focus h-11 cursor-pointer rounded-full px-3 text-[14px] font-medium text-[var(--st-text-2)] transition-colors hover:text-[var(--st-text)]';

function WelcomeStep({ onStart }: { onStart: () => void }) {
  return (
    <div className="space-y-6">
      <ul className="space-y-1">
        {WIZARD_STEPS.slice(1, 5).map((entry, index) => (
          <li key={entry.step}>
            <RisingItem
              index={index + 1}
              className="flex items-center gap-4 border-b border-[var(--st-hairline)] py-3.5"
            >
              <span
                aria-hidden="true"
                className="st-display st-tabular w-7 text-[22px] font-bold text-[var(--st-accent)]"
              >
                {String(index + 1)}
              </span>
              <span className="text-[17px] font-semibold">
                {WELCOME_LINES[index]}
              </span>
            </RisingItem>
          </li>
        ))}
      </ul>
      <Button fullWidth onClick={onStart}>
        Los geht’s
      </Button>
    </div>
  );
}

const WELCOME_LINES = [
  'Konto anlegen',
  'Musikordner auswählen',
  'Musik einlesen lassen',
  'Klangqualität wählen',
] as const;
