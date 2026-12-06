// 引擎进程池（只在 Node / 客户端后台用）：开 K 个常驻的引擎（kitsuna-engine --serve），每个只载入一次数据，
// 请求排队，谁空闲谁算。一个引擎约占 700 MB 内存，K 默认 2。
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export class EnginePool {
  /**
   * @param {object} o { exe, dataDir, cacheDir, workers }
   */
  constructor(o) {
    this.o = { workers: 2, ...o };
    this.workers = [];
    this.queue = [];
    this.nextId = 1;
    this.stats = { requests: 0, ms: 0 };
  }

  async start() {
    const ready = [];
    for (let k = 0; k < this.o.workers; k++) {
      const proc = spawn(this.o.exe, ['--serve', this.o.dataDir, this.o.cacheDir], { stdio: ['pipe', 'pipe', 'pipe'] });
      const w = { proc, busy: null, pending: new Map() };
      const lines = createInterface({ input: proc.stdout });
      let resolveReady;
      ready.push(new Promise((r, reject) => {
        resolveReady = r;
        proc.on('exit', (code) => reject(new Error(`引擎进程退出（${code}）`)));
      }));
      lines.on('line', (line) => {
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.ready) {
          resolveReady(msg);
          return;
        }
        const p = w.pending.get(msg.id);
        if (!p) return;
        w.pending.delete(msg.id);
        w.busy = null;
        this.stats.requests++;
        this.stats.ms += Date.now() - p.t0;
        p.resolve(msg);
        this.#pump();
      });
      proc.stderr.on('data', () => {}); // 引擎的调试输出不要
      this.workers.push(w);
    }
    await Promise.all(ready);
  }

  /** 发一个请求（verify / probe），返回结果 */
  request(req) {
    return new Promise((resolve, reject) => {
      this.queue.push({ req: { ...req, id: this.nextId++ }, resolve, reject });
      this.#pump();
    });
  }

  #pump() {
    for (const w of this.workers) {
      if (w.busy || !this.queue.length) continue;
      const job = this.queue.shift();
      w.busy = job;
      w.pending.set(job.req.id, { resolve: job.resolve, t0: Date.now() });
      w.proc.stdin.write(JSON.stringify(job.req) + '\n');
    }
  }

  get idle() {
    return this.workers.filter((w) => !w.busy).length;
  }

  stop() {
    for (const w of this.workers) {
      w.proc.stdin.end();
      w.proc.kill();
    }
  }
}
