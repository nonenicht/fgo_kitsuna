// 引擎进程池（只在 Node / 客户端后台用）：开 K 个常驻的引擎（kitsuna-engine --serve），每个只载入一次数据，
// 请求排队，谁空闲谁算。一个引擎实测占 270–310 MB 内存（SPEC 第 10 节 2026-12-09），K 默认 2。
import { workerClock } from './requestTiming.js';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export class EnginePool {
  /**
   * @param {object} o { exe, dataDir, cacheDir, workers }
   */
  constructor(o) {
    this[workerClock] = true;
    this.o = { workers: 2, ...o };
    this.workers = [];
    this.queue = [];
    this.nextId = 1;
    this.stats = { requests: 0, ms: 0 };
  }

  async start(count=this.o.workers) {
    if (this.cancelled) throw Object.assign(new Error('已停止'), { cancelled: true });
    const ready = [];
    for (let k = 0; k < count; k++) {
      // prefix：放在 --serve 前面的参数（测试用 node 跑假引擎时给脚本路径）
      const proc = spawn(this.o.exe, [...(this.o.prefix ?? []), '--serve', this.o.dataDir, this.o.cacheDir], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      const w = { proc, ready:false, busy: null, pending: new Map() };
      const lines = createInterface({ input: proc.stdout });
      let resolveReady;
      ready.push(new Promise((r, reject) => {
        resolveReady = r;
        w.endReady = reject; // cancel() 用：还没就绪就停了，就绪这一步按“已停止”结束
        const fail = (error) => {
          if (this.stopping || w.retiring) return; // 主动关掉的引擎退出不算出错
          this.failure ??= error;
          reject(error);
          // 进程异常退出时唤醒等待中的请求，避免搜索永远等不到这一批结果。
          for (const worker of this.workers) worker.busy?.reject(error);
          for (const job of this.queue.splice(0)) job.reject(error);
        };
        proc.on('error', fail);
        proc.stdin.on('error', fail);
        proc.on('exit', (code) => fail(new Error(`引擎进程退出（${code}）`)));
      }));
      lines.on('line', (line) => {
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.ready) {
          w.ready=true;resolveReady(msg);this.#pump();
          return;
        }
        const p = w.pending.get(msg.id);
        if (!p) return;
        w.pending.delete(msg.id);
        w.busy = null;
        this.stats.requests++;
        this.stats.ms += Date.now() - p.t0;
        p.finish?.(msg);
        p.resolve(msg);
        if (w.retiring) this.#close(w);
        this.#pump();
      });
      proc.stderr.on('data', () => {}); // 引擎的调试输出不要
      this.workers.push(w);
    }
    const info = await Promise.all(ready);
    this.battleForms=info.every(r=>r.battleForms===1);
    this.rearTeam = info.every(r=>r.rearTeam===1);
    this.suggestWaves = info.every(r => r.suggestWaves === 1);
    this.boundNp = info.every(r => r.boundNp === 1);
    return info;
  }

  /** 发一个请求（verify / probe），返回结果 */
  request(req) {
    if (this.cancelled) return Promise.resolve(cancelledReply());
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.queue.push({ req: { ...req, id: this.nextId++ }, resolve, reject });
      this.#pump();
    });
  }

  /**
   * 关掉一个引擎（空闲内存不够时用，SPEC 第 10 节 2026-12-10）：有空闲的马上关；都在忙就挑一个，
   * 等它手上这个请求做完再关。要关的不再接新请求，它退出也不算引擎出错。至少留 1 个。
   * 返回它真正退出时兑现的 Promise（true）；只剩 1 个时不关，返回 false。
   */
  retire() {
    const live = this.workers.filter((w) => !w.retiring);
    if (live.length <= 1) return Promise.resolve(false);
    const w = live.find((x) => !x.busy) ?? live.at(-1);
    w.retiring = true;
    const gone = new Promise((resolve) => w.proc.once('exit', () => resolve(true)));
    if (!w.busy) this.#close(w);
    return gone;
  }

  #close(w) {
    this.workers = this.workers.filter((x) => x !== w);
    w.proc.stdin.end();
    w.proc.kill();
  }

  #pump() {
    if (this.cancelled) return;
    for (const w of this.workers) {
      if (!w.ready || w.busy || w.retiring || !this.queue.length) continue;
      const job = this.queue.shift();
      w.busy = job;
      w.pending.set(job.req.id, { resolve: job.resolve, t0: Date.now(), finish: job.req[workerClock]?.() });
      w.proc.stdin.write(JSON.stringify(job.req) + '\n');
    }
  }

  get idle() {
    return this.workers.filter((w) => !w.busy).length;
  }

  stop() {
    this.stopping = true;
    for (const w of this.workers) {
      w.proc.stdin.end();
      w.proc.kill();
    }
  }

  /**
   * 取消（用户点停止后宽限期到了，SPEC 第 10 节 2026-12-11）：不等引擎做完。
   * 在算的、排队的请求一律兑现成 { ok: false, cancelled: true }，绝不拒绝（拒绝会让整次计算变成出错）。
   * 以后再发请求直接返回已取消；还没就绪的引擎，就绪这一步按“已停止”结束；然后杀掉引擎进程。
   * 返回被取消的请求个数。stop() 不兑现悬着的请求，停止时直接调它会让等结果的一方永远等下去，所以另写这一个。
   */
  cancel() {
    if (this.cancelled) return 0;
    this.cancelled = this.stopping = true;
    let n = 0;
    for (const w of this.workers) {
      for (const p of w.pending.values()) {
        const msg = cancelledReply();
        p.finish?.(msg);
        p.resolve(msg);
        n++;
      }
      w.pending.clear();
      w.busy = null;
      if (!w.ready) w.endReady?.(Object.assign(new Error('已停止'), { cancelled: true }));
    }
    for (const job of this.queue.splice(0)) {
      job.resolve(cancelledReply());
      n++;
    }
    for (const w of this.workers) {
      w.proc.stdin.end();
      w.proc.kill();
    }
    this.workers = [];
    return n;
  }
}

const cancelledReply = () => ({ ok: false, cancelled: true, error: '已停止' });

/**
 * 点停止后给引擎的宽限（用户 2026-12-11：“可以等五秒再放弃”）：signal 中止后等 ms 毫秒，
 * 还没结束就 pool.cancel()。onWait()：开始等时调一次；onCancel(n)：真的取消了 n 个请求时调。
 * 返回撤销函数：计算结束时调，免得结束后再去取消。
 */
export function cancelAfterStop(pool, signal, { ms = 5000, onWait = () => {}, onCancel = () => {} } = {}) {
  if (!signal) return () => {};
  let timer = null, done = false;
  const go = () => {
    if (done) return;
    onWait();
    timer = setTimeout(() => { timer = null; if (done) return; const n = pool.cancel(); if (n) onCancel(n); }, ms);
  };
  if (signal.aborted) go();
  else signal.addEventListener('abort', go, { once: true });
  return () => { done = true; if (timer) clearTimeout(timer); signal.removeEventListener?.('abort', go); };
}
