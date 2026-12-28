import { formatNumber } from '../../../lib/format.js';
import { useEffect, useState } from 'react';

function formatNumericEs(val: number, decimals: number): string {
  return formatNumber(val, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function useCountUp(
  target: number | string | null,
  decimals = 0,
  durationMs = 600
): string {
  const isNumber = typeof target === 'number' && Number.isFinite(target);
  const [displayNum, setDisplayNum] = useState<number>(() => (isNumber ? target : 0));

  useEffect(() => {
    if (!isNumber) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || durationMs <= 0) {
      setDisplayNum(target);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();
    const startVal = 0;

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = startVal + (target - startVal) * eased;
      setDisplayNum(current);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        setDisplayNum(target);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isNumber, target, durationMs]);

  if (target === null) return '—';
  if (typeof target === 'string') return target;
  return formatNumericEs(displayNum, decimals);
}
