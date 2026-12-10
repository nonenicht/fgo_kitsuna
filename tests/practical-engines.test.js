// 按“给电脑留的空闲内存”增减引擎（SPEC 第 10 节 2026-12-10）
import { describe, it, expect, afterEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { EnginePool } from '../src/solver/engine.js';
import { watchMemory, startEngines } from '../src/solver/practicalRun.js';

const GB = 2 ** 30;
const fake = fileURLToPath(new URL('./fixtures/fake-engine.mjs', import.meta.url));
const pools = [];
const openPool = () => { const p = new EnginePool({ exe: process.execPath, prefix: [fake], dataDir: 'x', cacheDir: 'y', workers: 1 }); pools.push(p); return p; };
afterEach(() => { for (const p of pools.splice(0)) p.stop(); });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('算的过程中增减引擎（watchMemory）', () => {
  function setup(n, { max = 8 } = {}) {
    const exits = [];
    const engines = Array.from({ length: n }, () => ({ retire: () => new Promise((r) => exits.push(r)) }));
    let free = 2.3 * GB, clock = 0, made = 0;
    const said = [], added = [];
    const w = watchMemory({ engines, free: () => free, max, everyMs: 60000, now: () => clock,
      grow: async () => ({ id: ++made, retire: () => new Promise((r) => exits.push(r)) }),
      onAdded: (e) => added.push(e.id), onChange: (step, left) => said.push([step, left]) });
    return { engines, exits, w, said, added, setFree: (x) => { free = x; }, pass: (ms) => { clock += ms; } };
  }
  const live = (t) => t.engines.filter((e) => !e.retired).length;
  it('空闲内存在“留的”和“留的 + 一个引擎”之间：不增不减', () => {
    const t = setup(3);
    t.pass(30000);
    t.w.tick();
    expect(live(t)).toBe(3);
    expect(t.said).toEqual([]);
    t.w.stop();
  });
  it('少于留的（2 GB）关最后一个；上一个还没退出、退出后不到 30 秒都不做下一次；至少留 1 个', async () => {
    const t = setup(2);
    t.setFree(1.5 * GB);
    t.pass(30000);
    t.w.tick();
    expect(t.engines.map((e) => !!e.retired)).toEqual([false, true]);
    t.pass(60000);
    t.w.tick(); // 还没退出
    t.exits[0](true);
    await flush();
    t.pass(10000);
    t.w.tick(); // 退出后不到 30 秒
    t.pass(30000);
    t.w.tick(); // 只剩 1 个，不关
    expect(live(t)).toBe(1);
    expect(t.said).toEqual([[-1, 1]]);
    t.w.stop();
  });
  it('多出一个引擎（2 GB + 0.7 GB）就再开一个，新开的交给找打法的循环；开到上限为止', async () => {
    const t = setup(1, { max: 2 });
    t.setFree(3 * GB);
    t.w.tick(); // 刚开始不到 30 秒
    expect(live(t)).toBe(1);
    t.pass(30000);
    t.w.tick();
    await flush();
    expect(live(t)).toBe(2);
    expect(t.added).toEqual([1]);
    t.pass(30000);
    t.w.tick(); // 到上限 2 个
    await flush();
    expect(live(t)).toBe(2);
    expect(t.said).toEqual([[1, 2]]);
    t.w.stop();
  });
  it('一边开程序一边关程序：先关后开', async () => {
    const t = setup(3);
    t.setFree(1 * GB);
    t.pass(30000);
    t.w.tick();
    t.exits[0](true);
    await flush();
    t.setFree(4 * GB);
    t.pass(30000);
    t.w.tick();
    await flush();
    expect(live(t)).toBe(3);
    expect(t.said).toEqual([[-1, 2], [1, 3]]);
    t.w.stop();
  });
});

describe('引擎池关掉一个引擎（EnginePool.retire）', () => {
  it('有空闲的马上关；剩下的照常算；退出不算出错', async () => {
    const pool = openPool();
    await pool.start(3);
    expect(pool.workers.length).toBe(3);
    expect(await pool.retire()).toBe(true);
    expect(pool.workers.length).toBe(2);
    const r = await Promise.all([1, 2, 3, 4].map(() => pool.request({ delay: 10 })));
    expect(r.every((x) => x.ok)).toBe(true);
    expect(pool.failure).toBeUndefined();
  });
  it('都在忙时等手上的请求做完再关，请求照样有结果；只剩 1 个时不关', async () => {
    const pool = openPool();
    await pool.start(2);
    const jobs = [pool.request({ delay: 200 }), pool.request({ delay: 200 })];
    await new Promise((r) => setTimeout(r, 50));
    const gone = pool.retire();
    expect(pool.workers.length).toBe(2); // 还在算，没关
    const r = await Promise.all(jobs);
    expect(r.every((x) => x.ok)).toBe(true);
    expect(await gone).toBe(true);
    expect(pool.workers.length).toBe(1);
    expect(await pool.retire()).toBe(false);
    expect((await pool.request({})).ok).toBe(true);
    expect(pool.failure).toBeUndefined();
  });
});

describe('开引擎（startEngines）', () => {
  it('自动：按留的空闲内存定个数；开了第一个以后按空闲内存再开其余的；能再开', async () => {
    const pool = openPool();
    const out = await startEngines(pool, { want: 'auto', bondThreads: 6, free: () => 5 * GB, cpus: 16 });
    expect(out.engines.length).toBe(3);
    expect(out.note).toBe('引擎 3 个（自动，CPU 允许 8 个；给电脑留 2 GB 空闲内存时内存允许 3 个）');
    expect(out.ready.length).toBe(3);
    expect(out.max).toBe(8);
    const e = await out.grow();
    expect(pool.workers.length).toBe(4);
    expect((await e.ask({})).ok).toBe(true);
  });
  it('开了第一个以后空闲内存变少，少开几个并写明', async () => {
    const pool = openPool();
    let free = 5 * GB;
    const out = await startEngines(pool, { want: 'auto', bondThreads: 6, free: () => { const f = free; free = 4 * GB; return f; }, cpus: 16 });
    expect(out.engines.length).toBe(2);
    expect(out.note).toBe('引擎 2 个（自动，CPU 允许 8 个；给电脑留 2 GB 空闲内存时内存允许 3 个；开了第一个以后空闲内存只够再开 1 个）');
  });
  it('填了数字：最多开到这个数，也按留的空闲内存', async () => {
    const pool = openPool();
    const out = await startEngines(pool, { want: 3, bondThreads: 6, free: () => 12 * GB, cpus: 16 });
    expect(out.engines.length).toBe(3);
    expect(out.max).toBe(3);
    expect(out.note).toBe('引擎 3 个（最多 3 个；给电脑留 2 GB 空闲内存时内存允许 13 个）');
  });
});
