import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { useEffect } from 'react';

/** Zahl, die zum neuen Wert hochläuft. Vorlesen muss der umgebende Text. */
export function CountUp({
  value,
  format = (current) => String(Math.round(current)),
  duration = 0.7,
  className,
}: {
  value: number;
  format?: (current: number) => string;
  duration?: number;
  className?: string | undefined;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const current = useMotionValue(reduceMotion ? value : 0);
  const text = useTransform(current, format);
  useEffect(() => {
    const run = animate(
      current,
      value,
      reduceMotion ? { duration: 0 } : { duration, ease: 'easeOut' },
    );
    return () => {
      run.stop();
    };
  }, [current, value, duration, reduceMotion]);
  return (
    <motion.span aria-hidden="true" className={`st-tabular ${className ?? ''}`}>
      {text}
    </motion.span>
  );
}
