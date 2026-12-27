'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from './api';

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  updatedAt: string | null;
  reload: () => void;
}

// Loads once and then every `intervalMs` (0 for once), keeping the last good answer on screen when a read fails. The loader is read through a ref, so a new function
// each render does not restart the timer.
export function useLoad<T>(load: () => Promise<T>, intervalMs: number, deps: readonly unknown[] = []): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const loader = useRef(load);
  loader.current = load;
  const [tick, setTick] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: deps is the caller's list of inputs
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      try {
        const value = await loader.current();
        if (!live) return;
        setData(value);
        setError(null);
        setUpdatedAt(new Date().toISOString());
      } catch (failure) {
        if (live) setError(messageOf(failure));
      } finally {
        if (live) {
          setLoading(false);
          if (intervalMs > 0) timer = setTimeout(run, intervalMs);
        }
      }
    };
    setLoading(true);
    void run();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [intervalMs, tick, ...deps]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, loading, updatedAt, reload };
}

// A value that follows `value` after it has stopped changing for `ms`.
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

// State kept in sessionStorage, so a reload does not lose a half written registration. It starts from `initial` on the server and on the first client render, then reads the stored value.
export function useStored<T>(key: string, initial: T): [T, (next: T | ((current: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  const first = useRef(initial);
  useEffect(() => {
    let next = first.current;
    try {
      const stored = window.sessionStorage.getItem(key);
      if (stored) next = JSON.parse(stored) as T;
    } catch {
      // A blocked or full storage is not an error: the value then lives in memory only.
    }
    setValue(next);
    setReady(true);
  }, [key]);
  const update = useCallback(
    (next: T | ((current: T) => T)) => {
      setValue((current) => {
        const resolved = typeof next === 'function' ? (next as (current: T) => T)(current) : next;
        try {
          window.sessionStorage.setItem(key, JSON.stringify(resolved));
        } catch {
          // See above.
        }
        return resolved;
      });
    },
    [key],
  );
  return [value, update, ready];
}
