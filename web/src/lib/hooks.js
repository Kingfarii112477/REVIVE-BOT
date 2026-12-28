import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

/** Fetch a resource, optionally polling every `interval` ms while the tab is visible. */
export function useApi(path, { interval = 0, deps = [] } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api.get(path);
      if (alive.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      if (alive.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);

  useEffect(() => {
    alive.current = true;
    setLoading(true);
    load();
    let t;
    if (interval) {
      t = setInterval(() => document.visibilityState === 'visible' && load(), interval);
    }
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [load, interval]);

  return { data, error, loading, reload: load, setData };
}
