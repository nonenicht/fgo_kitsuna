// 羁绊优化器的后台线程（见 bondPool.js）：收到 { id, settings, restr }，回 { id, r }。
import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { bondNow } from './bondPool.js';

const data = JSON.parse(readFileSync(new URL(workerData.dataUrl), 'utf8'));
parentPort.on('message', ({ id, settings, restr }) => {
  try {
    parentPort.postMessage({ id, r: bondNow(data, settings, restr) });
  } catch (e) {
    parentPort.postMessage({ id, error: String(e) });
  }
});
