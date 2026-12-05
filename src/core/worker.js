// 在 Web Worker 里跑优化，界面不卡。
import { optimize } from './optimizer.js';

self.onmessage = (ev) => {
  const { id, inp } = ev.data;
  try {
    const res = optimize(inp);
    self.postMessage({ id, ok: true, res });
  } catch (e) {
    self.postMessage({ id, ok: false, error: String(e?.stack || e) });
  }
};
