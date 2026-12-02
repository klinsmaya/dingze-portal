import { copyText } from '@nocobase/app-client';
import { useEffect, useRef, useState } from 'react';

/**
 * Returns whether the user prefers reduced motion. Safe during SSR/tests where matchMedia may be absent.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Smoothly scrolls an element into view, automatically falling back to instant scroll
 * when the system requests reduced motion (`prefers-reduced-motion: reduce`).
 */
export function scrollIntoViewSmooth(
  el: Element | null | undefined,
  options: Omit<ScrollIntoViewOptions, 'behavior'> = {},
): void {
  if (!el || typeof el.scrollIntoView !== 'function') return;
  el.scrollIntoView({
    ...options,
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  });
}

/**
 * Retains the last value while a Dialog/Sheet is closing so its exit animation does not
 * blank out or flash a skeleton.
 *
 * - When `open` is omitted (value itself controls open/close, e.g. `issued !== null`), retains
 *   the last non-nullish value whenever `value` becomes nullish.
 * - When `open` is provided (async query data for a separate `open` flag), always returns the
 *   live `value ?? null` while `open === true` (so reopening for a different entity shows its
 *   skeleton instead of leaking stale entity controls), and falls back to the last retained
 *   value only while `open === false` (exit animation).
 */
export function useRetainedValue<T>(
  value: T | null | undefined,
  open?: boolean,
): T | null {
  const [retained, setRetained] = useState<T | null>(() => value ?? null);
  if (open === true) {
    const next = value ?? null;
    if (!Object.is(next, retained)) setRetained(next);
    return next;
  }
  if (open === false) {
    return retained;
  }
  if (value !== null && value !== undefined && !Object.is(value, retained)) {
    setRetained(value);
  }
  return value ?? retained;
}

/**
 * Copies text to clipboard and provides an ephemeral `copied` flag that automatically
 * resets after `durationMs` so copy buttons give crisp visual confirmation and return to rest.
 */
export function useCopyFeedback(durationMs = 1800) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = async (text: string, key = 'default'): Promise<boolean> => {
    try {
      const ok = await copyText(text);
      if (!ok) return false;
      setCopiedKey(key);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
        timerRef.current = null;
      }, durationMs);
      return true;
    } catch {
      return false;
    }
  };

  return {
    copiedKey,
    isCopied: (key = 'default') => copiedKey === key,
    copy,
  };
}
