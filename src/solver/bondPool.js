// 羁绊优化器的线程池（Node 的 worker_threads）：固定前排一部分后求最高羁绊（buildInput + optimize），
// 放到后台线程算，主线程和引擎不用等。每个线程自己载入一份 data.json。
// workers 为 0 时在主线程里直接算（测试用）。后台线程的代码在 bondWorker.js。
import { Worker } from 'node:worker_threads';
import { buildInput } from '../core/input.js';
import { optimize } from '../core/optimizer.js';

/** 在当前线程里算（workers = 0，或者测试） */
export function bondNow(data, settings, restr) {
  const b = buildInput(data, settings, restr);
  if (b.error) return null;
  const res = optimize(b.inp);
  return res.results[0] ? { score: res.results[0].score, layout: res.results[0].layout.cells } : null;
}

export class BondPool {
  /** @param {object} o { data, dataUrl（data.json 的 file URL）, workers } */
  constructor(o) {
    this.o = o;
    this.workers = [];
    this.queue = [];
    this.pending = new Map();
    this.nextId = 1;
    this.calls = 0;
  }

  start() {
    for (let k = 0; k < this.o.workers; k++) {
      const w = new Worker(new URL('./bondWorker.js', import.meta.url), { workerData: { dataUrl: this.o.dataUrl } });
      w.busy = false;
      w.on('message', (msg) => {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        w.busy = false;
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.r);
        this.#pump();
      });
      this.workers.push(w);
    }
  }

  /** 求最高羁绊；返回 { score, layout } 或 null（这样排不出合法的队伍） */
  bond(settings, restr) {
    this.calls++;
    if (!this.workers.length) return Promise.resolve(bondNow(this.o.data, settings, restr));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.queue.push({ id, settings, restr });
      this.#pump();
    });
  }

  #pump() {
    for (const w of this.workers) {
      if (w.busy || !this.queue.length) continue;
      w.busy = true;
      w.postMessage(this.queue.shift());
    }
  }

  stop() {
    for (const w of this.workers) w.terminate();
  }
}
