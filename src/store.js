// 设置长期保存在 localStorage（网页版存在浏览器里，Tauri 客户端存在 WebView 的本地存储里）。
import { useEffect, useState } from 'preact/hooks';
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
  useEffect(() => {
    const t = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ } }, 200);
    return () => clearTimeout(t);
  }, [s]);
  const update = (patch) => setS((old) => ({ ...old, ...(typeof patch === 'function' ? patch(old) : patch) }));
  return [s, update];
}

export function exportSettings(s) { return JSON.stringify(s, null, 1); }
export function importSettings(text) { return { ...structuredClone(DEFAULT_SETTINGS), ...JSON.parse(text) }; }
