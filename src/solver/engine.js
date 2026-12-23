// 引擎进程池（只在 Node / 客户端后台用）：开 K 个常驻的引擎（kitsuna-engine --serve），每个只载入一次数据，
// 请求排队，谁空闲谁算。一个引擎实测占 270–310 MB 内存（SPEC 第 10 节 2026-12-09），K 默认 2。
import { workerClock } from './requestTiming.js';
import { spawn } from 'node:child_process';
import { setPriority, constants as osConstants } from 'node:os';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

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
      if(this.o.background&&proc.pid){
        try{setPriority(proc.pid,osConstants.priority.PRIORITY_BELOW_NORMAL)}catch{} // 不支持时仍照原队列计算
      }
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
  request(req) { return this.#submit(req, false); }

  #submit(req, first) {
    if (this.cancelled) return Promise.resolve(cancelledReply());
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const entry = { req: { ...req, id: this.nextId++ }, resolve, reject };
      if (first) this.queue.unshift(entry);
      else this.queue.push(entry);
      this.#pump();
    });
  }

  // 活动核验一次只在同一队尾放一份。取消排队时不影响普通请求。
  // 已发给引擎的则让它完成，避免为了一份核验杀掉主搜索的进程。
  async borrow(req, signal, {activityOnly=false, more=false}={}) {
    // 活动优先本身以实际核验为目标。普通联动不占用这个通道。
    // 主搜索满载时，按上一次实际占用（不含排队）让出时间，连续借用目标不超过整个池的 1/5。
    // 主搜索暂停或已有空闲进程时立即复用，不空等。没有联动请求时不启动计时器。
    while (!activityOnly && !this.idle && this.nextBorrowAt > performance.now() && !this.stopping && !this.failure) {
      if (signal.aborted) return cancelledReply();
      try { await delay(Math.min(100, this.nextBorrowAt - performance.now()), null, { signal }); }
      catch (e) { if (signal.aborted) return cancelledReply(); throw e; }
    }
    if (signal.aborted || this.stopping) return cancelledReply();
    const id = this.nextId;
    // 单引擎且页面还有待核验项时，接续一小批短重放。否则每两次重放之间会插进
    // 一份耗时数秒的试跑。只给下一次往返留一个很短的窗口，页面断开也能自动让回去。
    const first = activityOnly && !!this.handoff;
    if (first) {
      clearTimeout(this.handoff);
      this.handoff = null;
    } else this.series = 0;
    const task = this.#submit({ ...req, [workerClock]: () => {
      const start = performance.now();
      return reply => {
        const end = performance.now();
        const n = Math.max(1, this.workers.filter(w => !w.retiring).length);
        this.nextBorrowAt = activityOnly ? 0 : end + (end - start) * Math.max(0, 5 / n - 1);
        // 即使只剩一个阶段，原打法未过时同一阶段也可能紧跟换卡或调技能的重放。
        // 成功的末段、普通联动、深搜和传输错误均不因此多等待一轮。
        const retry = req.mode === 'planCheck' && reply?.ok === true && reply.plan?.ok === false;
        if (activityOnly && (more || retry) && n===1 && !this.stopping && !signal.aborted && ++this.series < 6) {
          this.handoff = setTimeout(() => {
            this.handoff = null;
            this.#pump();
          }, 120);
        }
      };
    } }, first);
    const drop = () => {
      const index = this.queue.findIndex(job => job.req.id === id);
      if (index >= 0) this.queue.splice(index, 1)[0].resolve(cancelledReply());
    };
    signal.addEventListener('abort', drop, { once: true });
    try { return await task; }
    finally { signal.removeEventListener('abort', drop); }
  }

  /**
   * 关掉一个引擎（空闲内存不够时用，SPEC 第 10 节 2026-12-10）：有空闲的马上关；都在忙就挑一个，
   * 等它手上这个请求做完再关。要关的不再接新请求，它退出也不算引擎出错。至少留 1 个。
   * 返回它真正退出时兑现的 Promise（true）；只剩 1 个时不关，返回 false。
   */
  retire({newest=false}={}) {
    const live = this.workers.filter((w) => !w.retiring);
    if (live.length <= 1) return Promise.resolve(false);
    if(newest)live.reverse();
    const w = live.find((x) => !x.busy) ?? live.at(-1);
    w.retiring = true;
    if(newest&&!w.ready)w.endReady?.(Object.assign(new Error('已释放待机引擎'),{cancelled:true}));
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
    if (this.cancelled || this.handoff) return;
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
    clearTimeout(this.handoff);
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
    clearTimeout(this.handoff);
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
