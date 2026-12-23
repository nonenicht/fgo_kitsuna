// 点停止（SPEC 第 10 节 2026-12-11，用户：“可以等五秒再放弃，但是列名单也要停止”）：
// ① 列名单立刻停，时限从开算就计时；② 引擎手上的请求宽限期过了就取消，按“没证明完”算，不算打不过；
// ③ 组队之前停了，安静地返回空榜，不报“试伤没有成功”。
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { EnginePool, cancelAfterStop } from '../src/solver/engine.js';

// 假的三人组名单：rows 带 fake 的走假的，其余照原样
vi.mock('../src/solver/questTeams.js', async (orig) => {
  const real = await orig();
  return { ...real,
    teamStream: (o) => (o.reading?.fake ? { groups: o.reading.groups(), compare: () => 0, ...o.reading.extra } : real.teamStream(o)),
    planScript: (x, ...a) => (x.fake ? { waves: [[0], [0], [0]], spend: 0, mcSpend: 0 } : real.planScript(x, ...a)) };
});
vi.mock('../src/solver/chargeHint.js', () => ({ chargeHint: () => null }));
const { race } = await import('../src/solver/practicalRace.js');
const { runPractical } = await import('../src/solver/practicalRun.js');

const bondStub = () => ({ stats: { skipped: 0 }, background: 0, known: () => true, won: () => false, hasLine: () => false,
  beaten: () => false, ensure: async () => {}, count: () => 0 });
const row = (i) => ({ fake: true, ok: true, ids: [i, i + 1, i + 2], plan: 0 });
function* endless(count) { for (let i = 0; ; i++) { count.n++; yield [row(i)]; } }
const go = (o) => race({ roster: [], pairs: {}, codes: [], rules: {}, quest: { id: 1, phase: 1 }, options: {}, build: (id) => ({ svtId: id }),
  bond: bondStub(), onReady: () => { throw Error('没列完不该报列完'); }, warn: () => {}, ...o });

describe('固定三人后的羁绊剪枝', () => {
  it.each([false,true])('有榜线 %s：有榜线才求整组三人的上限，确定追不上就不派发战斗',async hasLine=>{
    let done=false;
    const ensure=vi.fn(async ids=>{expect(ids).toEqual([1,2,3]);done=true});
    const bond={...bondStub(),background:1,known:()=>done,hasLine:()=>hasLine,beaten:()=>done,ensure};
    const ask=vi.fn(async()=>({ok:true,plan:{kind:'none'}}));
    await go({reading:{fake:true,groups:()=>[[row(1)]]},roster:[1,2,3].map(id=>({id,effects:[]})),engines:[{ask}],seconds:5,bond,onReady:()=>{}});
    expect(ensure).toHaveBeenCalledTimes(hasLine?1:0);
    expect(ask.mock.calls.length>0).toBe(!hasLine);
    expect(bond.stats.skipped).toBe(hasLine?1:0);
  });
});

describe('分批补充三人组',()=>{
  it('补充生成在引擎消费后继续，已有组合延后取剩余分工，每种都派发一次',async()=>{
    const trace=[],saved=[],extended=[];
    function* list(start,end){for(let i=start;i<end;i++)yield [row(i)]}
    const extra={later:list(100,220),remember:ids=>saved.push(ids[0]),more:ids=>{
      extended.push(ids[0]);return [];
    }};
    const ask=async req=>{
      trace.push(req.team[0].svtId);return {ok:true,plan:{kind:'none'}};
    };
    const ready=vi.fn();
    const r=await go({reading:{fake:true,groups:()=>list(10,100),extra},engines:[{ask},{ask}],seconds:10,onReady:ready});
    expect(ready).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(90);
    expect(extended.sort((a,b)=>a-b)).toEqual(saved);
    expect(trace.sort((a,b)=>a-b)).toEqual(Array.from({length:210},(_,i)=>i+10));
    expect(r.groupCount).toBe(210);
  });
  it('补充队列已满时按停止能唤醒生成器，停止后不继续枚举',async()=>{
    const controller=new AbortController(),count={n:0};
    const extra={later:endless(count),remember(){},more:()=>[]};
    const ask=async()=>{controller.abort();return {ok:false,cancelled:true}};
    const r=await go({reading:{fake:true,groups:()=>[],extra},engines:[{ask}],seconds:15,signal:controller.signal});
    expect(r.stats.stoppedBy).toBe('user');
    expect(count.n).toBeGreaterThan(0);
    expect(count.n).toBeLessThanOrEqual(49);
    const seen=count.n;
    await new Promise(resolve=>setTimeout(resolve,20));
    expect(count.n).toBe(seen);
  });
});

describe('列名单也要停', () => {
  it('点了停止：列名单马上停，不会一直列下去', async () => {
    const count = { n: 0 }, c = new AbortController();
    setTimeout(() => c.abort(), 60);
    const t0 = performance.now();
    const out = await go({ reading: { fake: true, groups: () => endless(count) }, engines: [], seconds: 3600, signal: c.signal });
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(out.stats.stoppedBy).toBe('user');
    const seen = count.n;
    await new Promise((r) => setTimeout(r, 30));
    expect(count.n).toBe(seen); // 停了以后不再列
  });
  it('时限从开算就计时：时间到了列名单同样停', async () => {
    const count = { n: 0 }, t0 = performance.now();
    const out = await go({ reading: { fake: true, groups: () => endless(count) }, engines: [], seconds: 0.08 });
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(out.stats.stoppedBy).toBeUndefined();
    expect(count.n).toBeGreaterThan(0);
  });
  it('引擎请求被取消：按没试完算（不算打不过），不写警告', async () => {
    const c = new AbortController(), warns = [];
    let asked = 0;
    const e = { ask: () => { asked++; c.abort(); return Promise.resolve({ ok: false, cancelled: true, error: '已停止' }); } };
    function* one() { yield [row(1)]; }
    const out = await go({ reading: { fake: true, groups: one }, engines: [e], seconds: 3600, signal: c.signal, warn: (m) => warns.push(m),
      onReady: () => {} });
    expect(asked).toBe(1);
    expect(warns).toEqual([]);
    expect(out.stats.none).toBe(0); // 不算“试完了、打不过”
    expect(out.stats.cut).toBe(1); // 算“试了一半被停”
    expect(out.stats.found).toBe(0);
  });
});

const fake = fileURLToPath(new URL('./fixtures/fake-engine.mjs', import.meta.url));
const pools = [];
afterEach(() => { for (const p of pools.splice(0)) p.stop(); });
describe('停止后的宽限（EnginePool.cancel）', () => {
  it('在算的请求宽限期过了就兑现成已取消；以后的请求直接已取消；进程被杀掉', async () => {
    const pool = new EnginePool({ exe: process.execPath, prefix: [fake], dataDir: 'x', cacheDir: 'y', workers: 1 });
    pools.push(pool);
    await pool.start();
    const proc = pool.workers[0].proc;
    const exited = new Promise((r) => proc.once('exit', r));
    const c = new AbortController(), said = [];
    cancelAfterStop(pool, c.signal, { ms: 100, onWait: () => said.push('wait'), onCancel: (n) => said.push(n) });
    // 只有 1 个引擎：第一个在算，第二个排队
    const busy = pool.request({ delay: 60000 }), queued = pool.request({ delay: 60000 });
    c.abort();
    const t0 = Date.now();
    expect(await busy).toMatchObject({ ok: false, cancelled: true });
    expect(await queued).toMatchObject({ ok: false, cancelled: true });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(said[0]).toBe('wait');
    await expect(pool.request({ delay: 0 })).resolves.toMatchObject({ ok: false, cancelled: true });
    await exited;
  }, 15000);
  it('宽限期内做完了就不取消', async () => {
    const pool = new EnginePool({ exe: process.execPath, prefix: [fake], dataDir: 'x', cacheDir: 'y', workers: 1 });
    pools.push(pool);
    await pool.start();
    const c = new AbortController();
    const release = cancelAfterStop(pool, c.signal, { ms: 2000 });
    const r = pool.request({ delay: 50 });
    c.abort();
    expect(await r).toMatchObject({ ok: true });
    release();
    await new Promise((x) => setTimeout(x, 50));
    expect(pool.cancelled).toBeFalsy();
  });
  it('引擎还没就绪就取消：开引擎这一步按“已停止”结束，不会一直等', async () => {
    // 不报 ready 的“引擎”。'--' 让 node 把后面的 --serve 当成脚本参数，否则 node 当场退出（bad option）
    const pool = new EnginePool({ exe: process.execPath, prefix: ['-e', 'setInterval(() => {}, 1000)', '--'], dataDir: 'x', cacheDir: 'y', workers: 1 });
    pools.push(pool);
    const started = pool.start();
    await new Promise((r) => setTimeout(r, 50));
    pool.cancel();
    await expect(started).rejects.toMatchObject({ cancelled: true });
    await expect(pool.start()).rejects.toMatchObject({ cancelled: true });
  });
});

// 组队之前停了：要本机的 Chaldea 数据和网页数据，没有就跳过
const dataDir = process.env.KITSUNA_DATA || 'D:/dev/chaldea-data/dist';
const ready = fs.existsSync(dataDir + '/version.json') && fs.existsSync('public/data/data.json');
const data = ready ? JSON.parse(fs.readFileSync('public/data/data.json', 'utf8')) : null;
const QUEST = 94161108;
const own = (svtId) => ({ svtId, limitCount: 4, lv: 90, tdLv: 1, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000,
  cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null] });
const account = { kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {}, ces: {},
  servants: { 605300: own(605300), 106500: own(106500), 100100: own(100100) } };
const three = { questCandidates: { [QUEST]: { mode: 'custom', ids: [605300, 106500, 100100] } } };
describe.skipIf(!ready)('组队之前点了停止', () => {
  it('试伤时停了：返回空榜，不报“试伤没有成功”，不再实测', async () => {
    const c = new AbortController(), seen = [];
    const e = { ask: async (req) => { seen.push(req.mode); c.abort(); return { ok: false, cancelled: true, error: '已停止' }; } };
    const r = await runPractical({ data, account, s: three, quest: { id: QUEST, phase: 1 }, engines: [e], dataDir, seconds: 5, waves: 3,
      signal: c.signal, bondSettings: {}, worker: {} });
    expect(r.report.board).toEqual([]);
    expect(r.report.backup).toEqual([]);
    expect(r.stats.stoppedBy).toBe('user');
    expect(seen).toEqual(['probe']);
  });
  it('开算前就停了：一个请求都不发', async () => {
    const c = new AbortController(), seen = [];
    c.abort();
    const r = await runPractical({ data, account, s: three, quest: { id: QUEST, phase: 1 }, engines: [{ ask: async (q) => { seen.push(q.mode); return { ok: false }; } }],
      dataDir, seconds: 5, waves: 3, signal: c.signal, bondSettings: {}, worker: {} });
    expect(r.report.board).toEqual([]);
    expect(seen).toEqual([]);
  });
});

it('先派发所有新组，上界补搜随后进行；有待手动核验路线的组停止自动重找',async()=>{
  const trace=[],bond={...bondStub(),accept:async()=>false,manualPending:ids=>ids[0]===1};
  const groups=[0,1,2].map(i=>[row(i)]);
  const probe={ok:true,candidate:true,turns:[{}],waves:[{}]};
  const ask=async req=>{
    const id=req.team[0].svtId;
    trace.push({id,deep:req.plan.bounds===false});
    return {ok:true,plan:id===1?probe:{kind:req.plan.bounds?'bound':'none'}};
  };
  const r=await go({reading:{fake:true,groups:()=>groups},engines:[{ask}],seconds:5,bond,onReady:()=>{}});
  expect(new Set(trace.slice(0,3).map(x=>x.id)).size).toBe(3);
  expect(trace.slice(0,3).every(x=>!x.deep)).toBe(true);
  expect(trace.filter(x=>x.id===1)).toHaveLength(1);
  expect(r.stats.manual).toBe(1);
  expect(trace.some(x=>x.deep)).toBe(true);
});
