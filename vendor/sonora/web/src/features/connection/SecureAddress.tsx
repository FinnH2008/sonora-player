import './connection.css';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import { serverOrigin } from '../../utils/server-origin.js';
import {
  Disclosure,
  FormAlert,
  Switch,
} from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import {
  CERTIFICATE_STEPS,
  currentConnection,
  secureOrigin,
  serverAddress,
} from './connection-model.js';

const ADMIN_KEY = ['admin', 'lan-https'];
const PUBLIC_KEY = ['lan-https'];

/** Schloss, das beim Einschalten zuschnappt. */
function Padlock({ closed }: { closed: boolean }) {
  return (
    <svg
      viewBox="0 0 48 56"
      aria-hidden="true"
      className="secure-lock"
      data-closed={closed}
    >
      <motion.path
        d="M14 26 V16 a10 10 0 0 1 20 0 V26"
        fill="none"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
        initial={false}
        animate={{ y: closed ? 0 : -6, rotate: closed ? 0 : -16 }}
        style={{ transformBox: 'fill-box', transformOrigin: '0% 100%' }}
        transition={SPRING.bouncy}
      />
      <rect x="7" y="25" width="34" height="26" rx="8" fill="currentColor" />
      <circle cx="24" cy="38" r="3.6" className="secure-lock__hole" />
    </svg>
  );
}

/**
 * Eigenes Zertifikat fürs Heimnetz: erklärt, warum es sich lohnt, schaltet es
 * ein und führt zur verschlüsselten Adresse.
 */
export function SecureAddress({ onLeave }: { onLeave?: () => void }) {
  const queryClient = useQueryClient();
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ADMIN_KEY,
    queryFn: () => sonoraApi.adminGetLanHttps(),
  });
  const status = query.data;
  const address = serverAddress();
  if (!status?.available || !address) return null;
  const isOn = status.port !== null;
  const kind = currentConnection();

  const toggle = async (enabled: boolean) => {
    setIsBusy(true);
    setError(null);
    try {
      queryClient.setQueryData(
        ADMIN_KEY,
        await sonoraApi.adminSetLanHttps(enabled),
      );
      void queryClient.invalidateQueries({ queryKey: PUBLIC_KEY });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Die sichere Adresse ließ sich nicht umschalten.',
      );
    } finally {
      setIsBusy(false);
    }
  };
  // Wer schon über unser Zertifikat hier ist, würde sich sonst aussperren.
  const isOwnPage = kind === 'secure' && String(status.port) === address.port;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <Padlock closed={isOn} />
        <Switch
          className="flex-1"
          checked={isOn}
          disabled={isBusy || isOwnPage}
          label="Verschlüsselte Adresse"
          description={
            isOwnPage
              ? 'Du nutzt sie gerade. Ausschalten geht nur über die normale Adresse.'
              : 'Niemand im WLAN liest mit, und du bleibst angemeldet'
          }
          onChange={(next) => {
            void toggle(next);
          }}
        />
      </div>
      {error ? <FormAlert message={error} /> : null}
      <AnimatePresence initial={false}>
        {status.port !== null ? (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={SPRING.soft}
            className="overflow-hidden"
          >
            {isOwnPage ? null : (
              <div className="secure-card">
                <p className="text-[15px] leading-relaxed">
                  Beim ersten Öffnen warnt der Browser, weil er das Zertifikat
                  deines Servers noch nicht kennt. Wähle „Erweitert“ und dann
                  „Weiter“. Danach meldest du dich dort einmal neu an.
                </p>
                <a
                  href={secureOrigin(address, status.port)}
                  onClick={onLeave}
                  className="sn-btn sn-btn-secondary mt-4 [overflow-wrap:anywhere]"
                >
                  {secureOrigin(address, status.port)} öffnen
                </a>
              </div>
            )}
            <Disclosure
              title="Ganz ohne Warnung"
              summary="Zertifikat einmal auf dem Gerät installieren"
              className="mt-3"
            >
              <p className="text-[15px] leading-relaxed text-[var(--st-text-2)]">
                Nötig für die installierte App und auf dem iPhone, dort spielt
                Safari sonst vielleicht nichts ab. Das Zertifikat gilt nur für
                Adressen in Heimnetzen, nie für Seiten im Internet.
              </p>
              <a
                href={`${serverOrigin()}/api/v1/lan-https/certificate`}
                download="sonora.crt"
                className="sn-btn sn-btn-secondary"
              >
                Zertifikat laden
              </a>
              <dl className="grid gap-5 pt-2 sm:grid-cols-2">
                {CERTIFICATE_STEPS.map((entry) => (
                  <div key={entry.device}>
                    <dt className="text-[15px] font-semibold">
                      {entry.device}
                    </dt>
                    <dd>
                      <ol className="mt-1 list-decimal space-y-1 pl-5 text-[14px] text-[var(--st-text-2)]">
                        {entry.steps.map((step) => (
                          <li key={step}>{step}</li>
                        ))}
                      </ol>
                    </dd>
                  </div>
                ))}
              </dl>
            </Disclosure>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** Auf der Anmeldeseite: der Weg zur verschlüsselten Adresse, falls es sie gibt. */
export function SecureAddressHint() {
  return currentConnection() === 'open' ? <SecureLink /> : null;
}

function SecureLink() {
  const query = useQuery({
    queryKey: PUBLIC_KEY,
    queryFn: () => sonoraApi.getLanHttps(),
    retry: false,
  });
  const port = query.data?.port;
  const address = serverAddress();
  if (!port || !address) return null;
  return (
    <a
      href={secureOrigin(address, port)}
      className="st-focus flex min-h-[44px] items-center justify-center gap-2 rounded-xl text-[15px] font-medium text-[var(--st-text-2)] hover:text-[var(--st-text)]"
    >
      <span className="secure-hint__lock">
        <Padlock closed />
      </span>
      Verschlüsselt anmelden
    </a>
  );
}
