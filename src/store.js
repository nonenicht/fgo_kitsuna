// 仅访客和旧版配置使用 localStorage。登录账号由 account/storage.js 统一保存。
import { useEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_SETTINGS } from './core/input.js';

const KEY = 'fgo-kitsuna:settings';

export function loadSettings() {
  try {
    const t = localStorage.getItem(KEY);
    if (!t) return structuredClone(DEFAULT_SETTINGS);
    return { ...structuredClone(DEFAULT_SETTINGS), ...JSON.parse(t) };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function useSettings() {
  const [s, setS] = useState(loadSettings);
  const initial = useRef(s);
  useEffect(() => {
    if (s === initial.current) return; // avoid rewriting legacy data during migration
    const t = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ } }, 200);
    return () => clearTimeout(t);
  }, [s]);
  const update = (patch) => setS((old) => ({ ...old, ...(typeof patch === 'function' ? patch(old) : patch) }));
  return [s, update];
}

export function exportSettings(s) { return JSON.stringify(s, null, 1); }
export function importSettings(text) { return { ...structuredClone(DEFAULT_SETTINGS), ...JSON.parse(text) }; }
