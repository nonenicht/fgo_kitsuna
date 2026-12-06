// 羁绊优化器的线程池（Node 的 worker_threads）：固定前排一部分后求最高羁绊（buildInput + optimize），
// 放到后台线程算，主线程和引擎不用等。每个线程自己载入一份 data.json。
// workers 为 0 时在主线程里直接算（测试用）。后台线程的代码在 bondWorker.js。
import { checkTargetScore } from './bondObjective.js';
import { Worker } from 'node:worker_threads';
import { buildInput } from '../core/input.js';
import { prepareSupport } from './supportLayouts.js';
import { optimize } from '../core/optimizer.js';

/** 在当前线程里算（workers = 0，或者测试） */
export function bondNow(data, settings, restr) {
  if(settings.extraCE?.length && data.ces.at(-1)?.id!==settings.extraCE.at(-1).id)
    data={...data,ces:[...data.ces,...settings.extraCE]};
  const prepared = prepareSupport(data, settings);
  const b = buildInput(prepared.data, prepared.settings, restr);
  if (b.error) return null;
  if(settings.rearExcluded?.length){
    const skip=new Set(settings.rearExcluded);
    if(b.inp.forced.some(id=>skip.has(id))||b.inp.cells.some(c=>c?.kind==='own'&&skip.has(c.id)))return null;
    b.inp.pool=b.inp.pool.filter(id=>!skip.has(id));
  }
  if(settings.rearClosed)b.inp.pool=[];
  if (b.inp.maxOwn != null && b.inp.cells.filter(c => c?.kind === 'own').length > b.inp.maxOwn) return null;
  // 在缩减后的局部形态上求上界，返回时恢复原局部下标。
  const indices=settings.allowedGroups??{};
  for(const [id,allowed] of Object.entries(indices)){
    const sv=b.inp.servants[id];
    if(!sv)continue;
    const c=b.inp.cells.find(c=>c?.kind==='own'&&c.id===+id);
    if(!allowed.length){
      if(c||b.inp.forced.includes(+id))return null;
      b.inp.pool=b.inp.pool.filter(x=>x!==+id);
      continue;
    }
    if(c?.form!=null){
      c.form=allowed.indexOf(c.form);
      if(c.form<0)return null;
    }
    sv.forms=allowed.map(i=>sv.forms[i]);
    sv.formIdxMap=allowed.map(i=>sv.formIdxMap[i]);
  }
  const res = optimize(b.inp);
  for(const c of res.results?.[0]?.layout.cells??[])
    if(c?.kind==='own'&&indices[c.id])c.form=indices[c.id][c.form??0];
  // 求解器内部限制不能当作无合法补全，否则会错误关闭分差。
  if (res.error) throw Error(res.error);
  if (settings.mode === 'target' && res.results[0]) checkTargetScore(res.results[0]);
  return res.results[0] ? { score: res.results[0].score, layout: prepared.restore(res.results[0].layout.cells) } : null;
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
