// 真 HTTP + 假引擎。只用回环地址，不读用户账号，不启动 Laplace。
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { linkedEngine } from '../scripts/client/linked-engine.mjs';
import { createService } from '../scripts/client/service.mjs';
import { linkedBorrower } from '../scripts/linked-borrow.mjs';
import { EnginePool } from '../src/solver/engine.js';

const check = {
  op: 'check', runToken: 'activity',
  request: {
    mode: 'planCheck', quest: { id: 1, phase: 1 }, team: [{ svtId: 1 }, { svtId: 2 }, { svtId: 3 }, null, null, null],
    mysticCode: { id: 7, level: 10 }, plan: { waves: [{ np: [0] }, { np: [] }, { np: [1, 0] }] },
  },
};
const reply = { ok: true, plan: { ok: true, level: 'np' } };
const stop = { op: 'stop', runToken: check.runToken };
const ready = [{ proveHands: 1, extraBuffs: 1 }];
function fixture(overrides = {}) {
  let done;
  const identity = { exe: 'desktop-engine', dataDir: 'current', cacheDir: 'cache' };
  const pool = {
    start: vi.fn(async () => ready),
    workers: [{ proc: { pid: 123 } }],
    request: vi.fn(async () => reply),
    cancel: vi.fn(() => done?.({ ok: false, cancelled: true })),
  };
  const delay = () => new Promise(resolve => { done = resolve; });
  const makePool = vi.fn(() => pool), prioritize = vi.fn();
  const linked = linkedEngine({ options: () => identity, makePool, prioritize, free: () => 8 * 2 ** 30, ...overrides });
  const send = (body = check, res = new EventEmitter()) => linked.handle(body, res);
  return { pool, delay, finish: r => done(r), makePool, prioritize, linked, send, identity };
}

let service;
afterEach(async () => {
  vi.useRealTimers();
  await service?.close();
  service = undefined;
  vi.unstubAllEnvs();
});

describe('桌面联动核验', () => {
  const serve = async linked => {
    vi.stubEnv('KITSUNA_HOME', process.cwd());
    service = createService({ linked, webRoot: process.cwd(), spawnWorker: () => { throw Error('不得占用求解器'); } });
    const self = 'http://127.0.0.1:' + await service.listen(0);
    return (body, headers, signal) => fetch(self + '/__client/linked', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: self, ...headers },
      body: JSON.stringify(body), signal,
    });
  };

  it('沿用同源限制，拒绝非法引擎操作、路径、参数与过大输入', async () => {
    const { linked, makePool } = fixture();
    const post = await serve(linked);
    expect((await post(check, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(check, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post('x'.repeat(1 << 20))).status).toBe(413);
    for (const patch of [{ mode: 'script' }, { exe: 'other' }, { quest: { id: 1, enemyHash: '../' } },
      { team: [] }, { plan: { waves: [{ np: [3] }] } }]) {
      expect((await post({ ...check, request: { ...check.request, ...patch } })).status).toBe(400);
    }
    expect((await post({ ...check, runToken: '' })).status).toBe(400);
    expect(makePool).not.toHaveBeenCalled();
  });

  it('换御主礼装和宝具安排时沿用单个低优先级进程，结束时回收', async () => {
    const { linked, pool, identity, makePool, prioritize } = fixture();
    const post = await serve(linked);
    expect(await (await post(check)).json()).toEqual(reply);
    const request = { ...check.request, mode: 'planSearch', mysticCode: { id: 5 }, plan: { waves: [{ np: [2] }] } };
    expect(await (await post({ ...check, request })).json()).toEqual(reply);
    expect(makePool).toHaveBeenCalledWith({ ...identity, workers: 1 });
    expect(pool.start).toHaveBeenCalledTimes(1);
    expect(prioritize).toHaveBeenCalledWith(123);
    expect(pool.request.mock.calls).toEqual([[check.request], [request]]);
    await service.close();
    service = undefined;
    expect(pool.cancel).toHaveBeenCalledOnce();
  });

  it('活动优先的独立核验保留正常进程优先级', async () => {
    const { linked, send, prioritize } = fixture();
    linked.main({settings:{},practical:{activityOnly:true,waves:3}}, null);
    expect((await send()).body).toEqual(reply);
    expect(prioritize).not.toHaveBeenCalled();
    linked.close();
  });
  it('断开页面立即回收进行中的核验，不动主搜索', async () => {
    const { linked, pool, delay } = fixture();
    const post = await serve(linked);
    pool.request.mockImplementationOnce(delay);
    const ctl = new AbortController();
    const req = post(check, {}, ctl.signal);
    await vi.waitFor(() => expect(pool.request).toHaveBeenCalled());
    ctl.abort();
    await expect(req).rejects.toThrow();
    await vi.waitFor(() => expect(pool.cancel).toHaveBeenCalledOnce());
  });

  it('39 秒后仍等待真实结果，不让另一个任务插队或误停。只回收空闲进程', async () => {
    vi.useFakeTimers();
    const { send, pool, delay } = fixture();
    pool.request.mockImplementationOnce(delay);
    const req = send();
    await vi.advanceTimersByTimeAsync(45000);
    expect(pool.cancel).not.toHaveBeenCalled();
    expect(await send()).toMatchObject({ status: 409, body: { retry: true } });
    expect(await send({ ...stop, runToken: 'other' })).toMatchObject({ status: 409 });
    expect(await send(stop)).toMatchObject({ status: 200 });
    expect(await req).toMatchObject({ body: { cancelled: true } });
    expect((await send()).body).toEqual(reply);
    await vi.advanceTimersByTimeAsync(31000);
    expect(pool.cancel).toHaveBeenCalledTimes(2);
  });

  it('主搜索明确只开一台时，仍保留内存下限，无需为第二台主引擎预留空间', async () => {
    const {linked,send}=fixture({free:()=>3*2**30});
    linked.main({settings:{keepFreeGB:2,practicalEngines:1}});
    expect((await send()).body).toEqual(reply);
    linked.close();
  });

  it('不可借用时不突破内存预留。核验中途压力增大，先完成本次再释放', async () => {
    vi.useFakeTimers();
    let gb = 3;
    const { linked, makePool, send, pool, delay, finish } = fixture({ free: () => gb * 2 ** 30 });
    linked.main({ settings: { keepFreeGB: 2 } });
    expect(await send()).toMatchObject({ status: 503, body: { retry: true, error:expect.stringContaining('3.37 GB') } });
    expect(makePool).not.toHaveBeenCalled();
    linked.main(null);
    expect((await send()).body).toEqual(reply);
    linked.main({ practical: { s: { keepFreeGB: 4 } } });
    expect(pool.cancel).toHaveBeenCalledOnce();
    gb = 6;
    pool.request.mockImplementationOnce(delay);
    const req = send();
    await vi.advanceTimersByTimeAsync(100);
    gb = 4.5;
    await vi.advanceTimersByTimeAsync(1000);
    expect(pool.cancel).toHaveBeenCalledOnce();
    finish(reply);
    expect(await req).toMatchObject({ status: 200, body: reply });
    expect(pool.cancel).toHaveBeenCalledTimes(2);
    expect(await send()).toMatchObject({ status: 503, body: { retry:true } });
  });

  it('引擎出错不回传本机路径，下次可以重新核验', async () => {
    const { linked, send, pool } = fixture();
    pool.start.mockRejectedValueOnce(Error('secret'));
    const failure = await send();
    expect(failure.status).toBe(502);
    expect(failure.body.error).not.toContain('secret');
    expect(pool.cancel).toHaveBeenCalledOnce();
    expect((await send()).body).toEqual(reply);
    linked.close();
    expect((await send()).body.cancelled).toBe(true);
  });
  it('主搜索已结束仍遵守内存预留，说明实际差额与恢复方法，可用时自动接受新请求',async()=>{
    let gb=1.5;
    const {linked,send,makePool}=fixture({free:()=>gb*2**30});
    linked.main(null);
    const {status,body}=await send();
    expect(status).toBe(503);
    expect(body.retry).toBe(true);
    expect(body.error).toMatch(/1\.50 GB.*2\.68 GB.*自动继续/);
    expect(makePool).not.toHaveBeenCalled();
    gb=3;
    expect((await send()).body).toEqual(reply);
    linked.close();
  });
});

describe('主搜索运行中按需借引擎', () => {
  const main = {settings:{keepFreeGB:2,questId:1},practical:{s:{practicalEngines:'auto'},waves:3}};
  function channel(pool) {
    const child = Object.assign(new EventEmitter(), {connected:true});
    const worker = linkedBorrower({pool, ready, quest:check.request.quest,
      send:m=>child.emit('message',m), signal:new AbortController().signal});
    child.send = vi.fn((msg,cb) => {
      if (msg.type) void worker(msg);
      cb?.();
    });
    child.disconnect = () => { child.connected=false; child.emit('disconnect'); };
    return child;
  }

  it('活动优先在内存临界值附近连续借用，稳定后再开。主搜索结束后立即独立核验',async()=>{
    vi.useFakeTimers();
    let gb=2.4;
    const {linked,send,makePool,pool}=fixture({free:()=>gb*2**30});
    const borrow=vi.fn(async()=>reply);
    linked.main({...main,practical:{activityOnly:true,s:{practicalEngines:1},waves:3}},channel({borrow}));
    try{
      expect((await send()).body.sharedEngine).toBe(true);
      gb=2.9;
      expect((await send()).body.sharedEngine).toBe(true);
      await vi.advanceTimersByTimeAsync(800);
      gb=2.5;
      expect((await send()).body.sharedEngine).toBe(true);
      gb=2.9;
      expect((await send()).body.sharedEngine).toBe(true);
      await vi.advanceTimersByTimeAsync(500);
      expect((await send()).body.sharedEngine).toBe(true);
      expect(makePool).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(501);
      expect((await send()).body).toEqual(reply);
      expect(makePool).toHaveBeenCalledOnce();
      gb=1.8;
      await vi.advanceTimersByTimeAsync(1001);
      expect(pool.cancel).toHaveBeenCalledOnce();
      gb=2.9;
      expect((await send()).body.sharedEngine).toBe(true);
      linked.main(null);
      expect((await send()).body).toEqual(reply);
      expect(makePool).toHaveBeenCalledTimes(2);
    }finally{linked.close();vi.useRealTimers()}
  });
  it('可用空间充裕或使用普通联动时不延后启动独立核验',async()=>{
    for(const [activityOnly,restored] of [[true,4],[false,2.9]]){
      let gb=2.4;
      const {linked,send,makePool}=fixture({free:()=>gb*2**30});
      linked.main({...main,practical:{activityOnly,s:{practicalEngines:1},waves:3}},channel({borrow:async()=>reply}));
      try{
        expect((await send()).body.sharedEngine).toBe(true);
        gb=restored;
        expect((await send()).body).toEqual(reply);
        expect(makePool).toHaveBeenCalledOnce();
      }finally{linked.close()}
    }
  });
  it('主引擎满载时活动让出时间，主请求无需等待。活动可在等待时取消，空闲时可直接继续', async () => {
    const fake = fileURLToPath(new URL('./fixtures/fake-engine.mjs', import.meta.url));
    const pool = new EnginePool({exe:process.execPath,prefix:[fake],workers:1,dataDir:'x',cacheDir:'y'});
    const controller = new AbortController();
    try {
      await pool.start();
      await pool.borrow({delay:50},controller.signal);
      expect(pool.nextBorrowAt).toBeGreaterThan(performance.now());
      const main = pool.request({delay:20});
      const extra = pool.borrow({},controller.signal);
      expect(pool.queue).toHaveLength(0);
      controller.abort();
      expect((await extra).cancelled).toBe(true);
      await main;
      pool.nextBorrowAt=performance.now()+10000;
      const available=pool.borrow({},new AbortController().signal);
      expect(pool.idle).toBe(0);
      await available;
      expect(pool.stats.requests).toBe(3);
    } finally { pool.cancel(); }
  });
  it('活动优先与找打法共用主引擎时，实际核验按顺序排队，不额外限成五分之一',async()=>{
    const fake=fileURLToPath(new URL('./fixtures/fake-engine.mjs',import.meta.url));
    const pool=new EnginePool({exe:process.execPath,prefix:[fake],workers:1,dataDir:'x',cacheDir:'y'});
    try {
      await pool.start();
      pool.nextBorrowAt=performance.now()+10000;
      const main=pool.request({delay:10});
      const check=pool.borrow({},new AbortController().signal,{activityOnly:true});
      expect(pool.queue).toHaveLength(1);
      await Promise.all([main,check]);
      expect(pool.stats.requests).toBe(2);
      expect(pool.nextBorrowAt).toBe(0);
    } finally { pool.cancel() }
  });
  it('最后一段未过时仅活动优先可接续重放，成功后立即交还。普通联动和深搜不预留',async()=>{
    const fake=fileURLToPath(new URL('./fixtures/fake-engine.mjs',import.meta.url));
    const pool=new EnginePool({exe:process.execPath,prefix:[fake],workers:1,dataDir:'x',cacheDir:'y'});
    const signal=new AbortController().signal;
    const check=(ok,activityOnly=true,mode='planCheck')=>
      pool.borrow({mode,testPlan:{ok}},signal,{activityOnly,more:false});
    try {
      await pool.start();
      const order=[], first=check(false);
      const normal=pool.request({}).then(()=>order.push('新打法'));
      await first;
      await check(true).then(()=>order.push('末段重放'));
      expect(pool.handoff).toBeFalsy();
      await normal;
      expect(order).toEqual(['末段重放','新打法']);
      await check(false,true,'planSearch');
      expect(pool.handoff).toBeFalsy();
      await check(false,false);
      expect(pool.handoff).toBeFalsy();
      await check(false);
      await pool.request({}); // 没有新的重放时也能恢复。
      expect(pool.handoff).toBeFalsy();
    } finally { pool.cancel() }
  });
  it('单引擎接续活动核验，一批六份后让出给新打法。没有后续时主队列也会自行恢复',async()=>{
    const fake=fileURLToPath(new URL('./fixtures/fake-engine.mjs',import.meta.url));
    const pool=new EnginePool({exe:process.execPath,prefix:[fake],workers:1,dataDir:'x',cacheDir:'y'});
    const signal=new AbortController().signal, next=()=>pool.borrow({},signal,{activityOnly:true,more:true});
    try {
      await pool.start();
      const order=[], first=next();
      const normal=pool.request({}).then(()=>order.push('normal'));
      await first;
      for(let i=2;i<=7;i++)await next().then(()=>order.push(i));
      await normal;
      expect(order).toEqual([2,3,4,5,6,'normal',7]);
      await pool.request({});
      expect(pool.stats.requests).toBe(9);
    } finally { pool.cancel() }
  });
  it('真实引擎池按已有队列顺序借一份，撤回第二份不影响主搜索', async () => {
    const fake = fileURLToPath(new URL('./fixtures/fake-engine.mjs', import.meta.url));
    const pool = new EnginePool({exe:process.execPath,prefix:[fake],workers:1,dataDir:'x',cacheDir:'y'});
    const {linked,makePool,send} = fixture({free:()=>1.38*2**30});
    try {
      await pool.start();
      const child = channel(pool);
      linked.main(main,child);
      const order=[];
      const first=pool.request({delay:30}).then(x=>{order.push('主1');return x;});
      const next=send().then(x=>{order.push('活动');return x;});
      const third=pool.request({delay:30}).then(x=>{order.push('主2');return x;});
      const [a,b,c]=await Promise.all([first,next,third]);
      expect(order).toEqual(['主1','活动','主2']);
      expect(b).toMatchObject({status:200,body:{ok:true,sharedEngine:true,pid:a.pid}});
      expect(c.pid).toBe(a.pid);
      pool.nextBorrowAt=0; // 单测队列中取消，节流中取消另测
      const normal=pool.request({delay:30});
      const pending=send();
      expect(pool.queue).toHaveLength(1);
      expect((await send()).status).toBe(409);
      expect((await send({...stop,runToken:'other'})).status).toBe(409);
      expect((await send(stop)).status).toBe(200);
      expect((await pending).body.cancelled).toBe(true);
      expect(pool.queue).toHaveLength(0);
      expect((await normal).pid).toBe(a.pid);
      expect(pool.stats.requests).toBe(4);
      expect(makePool).not.toHaveBeenCalled();
    } finally { linked.close(); pool.cancel(); }
  });

  it('普通多面本接口借用同一求解子进程。暂停主搜索仍能核验，主结果流不混入活动回复',async()=>{
    const {linked,makePool}=fixture({free:()=>1.5*2**30});
    const pool={borrow:vi.fn(async()=>reply)};
    const child=channel(pool);
    vi.stubEnv('KITSUNA_HOME',process.cwd());
    service=createService({linked,webRoot:process.cwd(),spawnWorker:()=>child});
    const origin='http://127.0.0.1:'+await service.listen(0);
    const post=(path,body)=>fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
    const battle=await post('/__kitsuna/solve',{...main,runToken:'main'});
    try {
      child.emit('message',{type:'practicalPause',paused:true});
      for(const mode of ['planCheck','planSearch']){
        const response=await post('/__client/linked',{...check,request:{...check.request,mode}});
        expect(await response.json()).toEqual({...reply,sharedEngine:true});
      }
      expect(makePool).not.toHaveBeenCalled();
      expect(pool.borrow).toHaveBeenCalledTimes(2);
    } finally { child.emit('message',{type:'done',result:{}}); }
    expect(await battle.text()).not.toContain('linkedReply');
  });

  it('主搜索退出或页面取消后，旧的引擎结果不能污染下次核验', async()=>{
    let gb=1.8;
    const {linked,send,makePool}=fixture({free:()=>gb*2**30});
    const wait=[],pool={borrow:vi.fn(()=>new Promise(r=>wait.push(r)))};
    const child=channel(pool);
    linked.main(main,child);
    const page=new EventEmitter();
    const old=send(check,page);
    page.emit('close');
    expect((await old).body.cancelled).toBe(true);
    expect(pool.borrow.mock.calls[0][1].aborted).toBe(true);
    expect((await send()).body.retry).toBe(true);
    wait[0]({ok:false});
    await Promise.resolve();
    const next=send();
    expect(pool.borrow).toHaveBeenCalledTimes(2);
    child.disconnect();
    linked.main(null);
    expect((await next).body.retry).toBe(true);
    gb=3;
    wait[1]({ok:false});
    expect((await send()).body).toEqual(reply);
    expect(makePool).toHaveBeenCalledOnce();
    linked.close();
  });

  it('同一轮只共享相同关卡和敌人版本，不将不同轮的失败当成战斗失败',async()=>{
    const {linked,send}=fixture({free:()=>1.5*2**30});
    const pool={borrow:vi.fn(async()=>reply)};
    linked.main(main,channel(pool));
    for(const v of [{id:2},{phase:2},{enemyHash:'other'}]){
      const request={...check.request,quest:{...check.request.quest,...v}};
      expect((await send({...check,request})).body.retry).toBe(true);
    }
    expect(pool.borrow).not.toHaveBeenCalled();
    linked.close();
  });
});
