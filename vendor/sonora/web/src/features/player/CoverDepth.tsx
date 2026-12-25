import { useReducedMotion } from 'motion/react';
import { type ReactNode, useRef } from 'react';
import { useUiPrefs } from '../../studio/ui-prefs.js';
import { needsTiltPermission, useCoverDepth } from './cover-depth.js';

/** Das Cover kippt zum Zeiger oder mit dem Handy, das Bild liegt etwas tiefer. */
export function CoverDepth({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion() ?? false;
  const { coverDepth, coverMotion } = useUiPrefs();
  const isEnabled = active && coverDepth && !reduceMotion;
  useCoverDepth(ref, {
    isEnabled,
    useMotion: coverMotion || !needsTiltPermission(),
  });
  return (
    <div ref={ref} data-depth={isEnabled} className="cover-depth h-full w-full">
      {children}
    </div>
  );
}
