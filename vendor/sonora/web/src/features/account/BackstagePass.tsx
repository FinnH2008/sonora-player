import './account.css';
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from 'motion/react';
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
} from 'react';
import type { PublicUserDto } from '../../client.js';
import { BrandLogo } from '../../components/BrandLogo.js';
import type { LogoVariant } from '../../prefs.js';
import { translateUserRole } from '../../utils/i18n.js';

const MAX_SWING_DEG = 26;

/**
 * Der eigene Backstage-Pass. Er hängt an einem Band, lässt sich anstoßen und
 * pendelt aus. Farbe und Logo wechseln live mit der Auswahl daneben.
 */
export function BackstagePass({
  user,
  accentHex,
  logo,
}: {
  user: PublicUserDto;
  accentHex: string;
  logo: LogoVariant;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const target = useMotionValue(reduceMotion ? 0 : -9);
  const swing = useSpring(target, { stiffness: 34, damping: 2.6, mass: 1.1 });
  const shine = useTransform(swing, [-20, 20], ['-60%', '160%']);
  const turn = useTransform(swing, [-20, 20], [16, -16]);
  const dragRef = useRef<number | null>(null);
  const isFirstRef = useRef(true);

  useEffect(() => {
    target.set(0);
  }, [target]);

  // Neue Farbe oder neues Logo: Der Pass bekommt einen kleinen Schubs.
  useEffect(() => {
    if (isFirstRef.current) {
      isFirstRef.current = false;
      return;
    }
    if (reduceMotion) return;
    target.set(7);
    const timer = window.setTimeout(() => {
      target.set(0);
    }, 160);
    return () => {
      window.clearTimeout(timer);
    };
  }, [accentHex, logo, reduceMotion, target]);

  const release = (event: ReactPointerEvent) => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    target.set(0);
  };

  return (
    <div className="pass-hang">
      <motion.div
        className="pass-swing"
        style={{ rotate: swing }}
        onPointerDown={(event) => {
          if (reduceMotion) return;
          dragRef.current = event.clientX;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (dragRef.current === null) return;
          const offset = (dragRef.current - event.clientX) / 6;
          target.set(Math.max(-MAX_SWING_DEG, Math.min(MAX_SWING_DEG, offset)));
        }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <span aria-hidden="true" className="pass-band" />
        <span aria-hidden="true" className="pass-clip" />
        <motion.div className="pass-card" style={{ rotateY: turn }}>
          <div className="pass-card__top" style={{ background: accentHex }}>
            <motion.span
              key={logo}
              initial={{ scale: 0.4, rotate: -90 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 16 }}
              className="block"
            >
              <BrandLogo variant={logo} className="h-16 w-16" />
            </motion.span>
            <span aria-hidden="true" className="pass-bars">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((bar) => (
                <span
                  key={bar}
                  style={{ animationDelay: `${String(bar * -0.23)}s` }}
                />
              ))}
            </span>
          </div>
          <div className="pass-card__body">
            <p className="st-display break-words text-[34px] font-extrabold leading-none">
              {user.username}
            </p>
            <p className="mt-2 text-[15px] font-semibold">
              {translateUserRole(user.roleName)}
            </p>
            <p className="text-[13px] opacity-70">
              {`Dabei seit ${new Date(user.createdAt).toLocaleDateString(
                'de-DE',
                { month: 'long', year: 'numeric' },
              )}`}
            </p>
          </div>
          <motion.span
            aria-hidden="true"
            className="pass-shine"
            style={{ left: shine }}
          />
        </motion.div>
      </motion.div>
    </div>
  );
}
