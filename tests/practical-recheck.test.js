// 备选榜的手动核验（SPEC 第 10 节 2026-12-11）：
// ① 找到打法、实际编成没过的那条，备选榜记下 kind、几种实际编成、路线、已有确定结论的实际编成（指纹）；
// ② 手动核验分批照搬并轮换重排，跳过有结论的原装，实际编成完整通过才入榜。
// ③ 可随时停；本机服务里和精细降配共用一个位子。
// 合成数据，引擎用假的应答。最后几项要本机的 Chaldea 数据和网页数据，没有就跳过。
import fs from 'node:fs';
import { fork } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { bondRace, rankBoard, RECHECK_SIMS, RECHECK_SEARCH } from '../src/solver/verifiedBond.js';
import { backupRow, practicalEntry } from '../src/solver/practicalEntries.js';
import {manualBattle} from '../src/solver/manualBattle.js';
import { practicalSetup, recheckBackup } from '../src/solver/practicalRun.js';
import { localSolver } from '../scripts/local-solver.mjs';

const pt = (v) => ({ kind: 'pct', v, to: 'pt', cond: [[7]] });
const data = {
  servants: [1, 2, 3, 4, 5, 6].map((id) => ({ id, cost: 2, r: 5, traits: [7], forms: [{ t: [7], appearances: [{ lc: 0 }] }] })),
  ces: [{ id: 41, cn: '甲', cost: 1, r: 5, bond: { base: pt(50), mlb: pt(100) } }, { id: 42, cn: '乙', cost: 1, r: 5, bond: { base: pt(10), mlb: pt(60) } }],
  quests: [{ id: 91, bond: 1000 }],
};
const svt = (svtId) => ({ svtId, limitCount: 4, lv: 90, tdLv: 1, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000,
  cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null] });
// 账号：从者 1～5；礼装 41 一张（Lv60，比找打法时的 Lv100 弱）、42 两张。实际编成去重后有好几种
const account = { kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {},
  servants: Object.fromEntries([1, 2, 3, 4, 5].map((id) => [id, svt(id)])),
  ces: { 41: { count: 1, lv: 60, limitCount: 4, copies: [{ lv: 60, limitCount: 4 }] },
    42: { count: 2, lv: 100, limitCount: 4, copies: [{ lv: 100, limitCount: 4 }, { lv: 100, limitCount: 4 }] } } };
const quest = { id: 91, phase: 1 };
const ids = [1, 2, 3];
// 两面：第 1 面 2 号放宝具，第 2 面 3 号放宝具
const route = { proof: 'cards-v2', ok: true, level: 'np',
  turns: [{ skills: [], attack: { target: 0, cards: [{ svt: 1, np: true }] } }, { skills: [], attack: { target: 0, cards: [{ svt: 2, np: true }] } }],
  waves: [{ level: 'np', cards: [] }, { level: 'np', cards: [] }] };
// 用实际礼装重新找到的打法：站位 0 先开 1 技能，再放宝具
const found = { proof: 'cards-v2', ok: true, level: 'np', fixedWeakHand: true,
  turns: [{ skills: [{ svt: 0, skill: 1, target: 0 }], proofSkills: [{ svt: 0, skill: 1 }], attack: { target: 0, cards: [{ svt: 0, np: true }] } },
    { skills: [], attack: { target: 0, cards: [{ svt: 1, np: true }] } }],
  waves: [{ level: 'np', cards: [] }, { level: 'np', cards: [] }] };
const baseline = ids.map((id) => ({ ...svt(id), ce: { id: 41, lv: 100, limitBreak: true } }));
const plain = Array.from({ length: 6 }, () => null);
// 前排第 1 格“程序选人”：前排三人的 6 种站法都会排出
const anyFront = [{ kind: 'ownAny', ces: ['auto', null] }, null, null, null, null, null];
const race = (cells = plain) => bondRace({ data, account, quest, options: {}, settings: { cells }, build: () => null });
const fail = { ok: false, kind: 'damage', failAt: 0, reason: '差一点', fixedWeakHand: true };
// 假引擎：照搬核对（planCheck）按 check 判，重新找打法（planSearch）按 search 给
function engine({ check = () => fail, search = () => ({ ok: false, kind: 'damage', failAt: 0, reason: '找不到' }) } = {}) {
  const asks = [];
  const ask = async (req) => {
    asks.push(req);
    if (req.mode === 'planCheck') return { ok: true, plan: check(req, asks.length) };
    if (req.mode === 'planSearch') { const p = search(req, asks.filter((a) => a.mode === 'planSearch').length); return p.error ? { ok: false, error: p.error } : { ok: true, plan: p }; }
    return { ok: false, error: '假引擎' };
  };
  return { asks, ask };
}
// 先像正式计算那样跑一次 accept（实际编成都没过），拿到备选榜的那一条
async function failedEntry({ cells = plain, expired = () => false } = {}) {
  const e = engine();
  const bond = race(cells);
  await bond.accept(ids, route, null, e.ask, () => expired(e.asks.length), baseline);
  const row = bond.report().backup[0];
  return { row, page: JSON.parse(JSON.stringify(backupRow(row))), asks: e.asks };
}
const teamKey = (t) => t.map((x) => x.svtId + ':' + (x.ce ? x.ce.id + '/' + x.ce.lv : '-')).join(',');

describe('备选榜记下手动核验要用的东西', () => {
  it('实际编成都没过：kind、几种、核对了几种、路线、已有确定结论的指纹', async () => {
    const { row, page, asks } = await failedEntry();
    expect(row.kind).toBe('layoutsFailed');
    expect(row.jobs).toBeGreaterThan(3);
    expect(row.tried).toBe(row.jobs);
    expect(row.left).toBe(0);
    expect(asks).toHaveLength(row.jobs);
    expect(row.done).toHaveLength(row.jobs);
    expect(new Set(row.done).size).toBe(row.jobs);
    expect(row.route).toEqual({ proof: 'cards-v2', ok: true, level: 'np', turns: route.turns, waves: route.waves });
    expect(page).toMatchObject({ ids, kind: 'layoutsFailed', jobs: row.jobs, left: 0, tried: row.jobs, mysticCode: null, scope: 'global', position:'back', bond: row.bond, rank: null });
    expect(page.route).toEqual(row.route);
    expect(page.done).toEqual(row.done);
  });
  it('到时间没核完：没核的不记指纹，left 记下几种', async () => {
    const { row } = await failedEntry({ expired: (n) => n >= 3 });
    expect(row.tried).toBe(3);
    expect(row.done).toHaveLength(3);
    expect(row.left).toBe(row.jobs - 3);
    expect(row.reason).toContain(`还有 ${row.jobs - 3} 种未取得确定结论`);
  });
  it('排不进榜的标 below、带分数，不带路线；路线只给 layoutsFailed', () => {
    const win = (id, score) => ({ ids: [id], score, bond: score, scope: 'global', mysticCode: { id: 20, level: 10 }, turns: route.turns });
    const failed = { ids: [9], kind: 'unsupported', score: null, bond: null, reason: '战斗打法已复核，此模式仅记录打法', route };
    const { board, backup } = rankBoard([win(1, 300), win(2, 200)], [failed], 1);
    expect(board.map((x) => x.score)).toEqual([300]);
    expect(backup.map((x) => x.kind)).toEqual(['below', 'unsupported']);
    const rows = backup.map(backupRow);
    expect(rows[0]).toMatchObject({ ids: [2], kind: 'below', rank: 2, score: 200, bond: 200, mysticCode: { id: 20, level: 10 } });
    expect('route' in rows[0] || 'route' in rows[1] || 'done' in rows[1]).toBe(false);
  });
});

describe('手动核验（bondRace.recheck）', () => {
  it('照搬积压时优先重排最高分编成，不等所有实际编成逐一核完',async()=>{
    const {page,asks}=await failedEntry({expired:n=>n>=3});
    const steps=[],e=engine({search:()=>found});
    const r=await race().recheck(ids,page.route,null,e.ask,()=>false,baseline,
      {position:'back',done:page.done,onProgress:p=>steps.push(p)});
    expect(r.ok).toBe(true);
    expect(steps.filter(p=>p.stage==='finish').map(p=>p.layout)).toEqual([4,5]);
    expect(steps.filter(p=>p.stage==='deep').map(p=>p.layout)).toEqual([1]);
    expect(teamKey(r.win.team)).toBe(teamKey(asks[0].team));
  });
  it('前四次深搜已覆盖第二件礼装和第二种编成，停止时如实区分已启动和未完成',async()=>{
    const old={id:11,level:10},next={id:22,level:10},deep=[];
    let stopped=false;
    const e=engine({search:q=>{
      deep.push([q.mysticCode.id,teamKey(q.team)]);
      if(deep.length===4)stopped=true;
      return fail;
    }});
    const r=await race().recheck(ids,route,old,e.ask,()=>stopped,baseline,
      {position:'back',alternatives:[next]});
    expect(deep.map(x=>x[0])).toEqual([11,22,11,11]);
    expect(deep[1][1]).toBe(deep[0][1]);
    expect(deep[3][1]).not.toBe(deep[0][1]);
    expect(r).toMatchObject({ok:false,stopped:true,started:2,deep:4,tried:e.asks.length,left:r.jobs});
    expect(r.reason).toContain('发起深搜 4 次');
  });
  it('所有衣服和编成最终均完整走过所有宝具分工，每个只深搜一次',async()=>{
    const mc=[11,22,33].map(id=>({id,level:10}));
    const e=engine();
    const r=await race().recheck(ids,route,mc[0],e.ask,()=>false,baseline,
      {position:'back',alternatives:mc});
    const deep=e.asks.filter(q=>q.mode==='planSearch');
    // 两面各有八个新分工，另加原分工。
    expect(deep.length).toBe(r.jobs*mc.length*17);
    expect(new Set(deep.map(q=>JSON.stringify(q))).size).toBe(deep.length);
    expect(deep.every(q=>q.plan.maxSims===RECHECK_SEARCH.maxSims)).toBe(true);
    expect(r).toMatchObject({left:0,started:r.jobs,deep:deep.length,tried:e.asks.length});
  });
  it('首轮深搜只给候选时，同装证明紧接试算，证明未过后继续搜索',async()=>{
    const mc=[11,22].map(id=>({id,level:10}));
    const e=engine({search:(_q,n)=>n===1?{...found,proof:null,candidate:true}:found});
    const r=await race().recheck(ids,route,mc[0],e.ask,()=>false,baseline,
      {position:'back',alternatives:mc});
    const i=e.asks.findIndex(q=>q.mode==='planSearch');
    expect(e.asks[i+1]).toMatchObject({mode:'planCheck',team:e.asks[i].team,mysticCode:mc[0]});
    expect(r.ok).toBe(true);
    expect(r.win.mysticCode).toEqual(mc[1]);
  });
  it('前置修补出错后仍能找到仅最后一件礼装、最后一种编成和最后一个分工才有的解', async () => {
    const old={id:101,level:10},last={id:405,level:10};
    const config={position:'back',alternatives:[{id:303,level:10},last]};
    const collect=async(goal)=>{
      let phase,broken=false;
      const deep=[];
      const ask=async req=>{
        if(phase==='repair'&&!broken){
          broken=true;
          throw new Error('只让前置建议中断');
        }
        if(req.mode==='planSearch'){
          deep.push(JSON.stringify(req));
          if(deep.length===goal)return {ok:true,plan:found};
        }
        return {ok:true,plan:fail};
      };
      const result=await race().recheck(ids,route,old,ask,()=>false,baseline,
        {...config,onProgress:p=>{phase=p.stage}});
      expect(broken).toBe(true);
      return {deep,result};
    };
    const full=await collect(Infinity);
    expect(full.result.ok).toBe(false);
    expect(full.result.left).toBe(0);
    expect(full.deep.length).toBeGreaterThan(3);
    const late=await collect(full.deep.length);
    expect(late.deep).toEqual(full.deep);
    expect(late.result.ok).toBe(true);
    expect(late.result.win.mysticCode).toEqual(last);
    expect(late.result.win.team).toEqual(JSON.parse(full.deep.at(-1)).team);
  });
  it('第一步：跳过有结论的，照搬原打法核完剩下的（试算上限放宽）；第一份通过的就是结果', async () => {
    const before = await failedEntry({ expired: (n) => n >= 3 });
    // 那次没核的第一份（按羁绊排第 4）在这里通过
    const e = engine({ check: (req, n) => (n === 1 ? { ...route, fixedWeakHand: true } : fail) });
    const all = await failedEntry(); // 全部 18 种的顺序
    const bond = race();
    const steps = [];
    const r = await bond.recheck(ids, before.row.route, null, e.ask, () => false, baseline, { done: before.page.done, onProgress: (p) => steps.push(p) });
    expect(r.ok).toBe(true);
    expect(e.asks).toHaveLength(1);
    expect(e.asks[0].mode).toBe('planCheck');
    expect(e.asks[0].plan.maxSims).toBe(RECHECK_SIMS);
    expect(teamKey(e.asks[0].team)).toBe(teamKey(all.asks[3].team));
    expect(steps).toEqual([{ stage: 'finish', checks: 0, layout: 4, of: before.row.jobs }]);
    expect(r.win.ids).toEqual(ids);
    expect(teamKey(r.win.team)).toBe(teamKey(all.asks[3].team));
    expect(bond.report().wins).toHaveLength(1);
    expect(bond.report().backup).toEqual([]);
  });
  it('第二步：照搬都不过时，按羁绊从高到低用实际礼装重新找打法；每面宝具位置换成这份的站位；第一份证明通过的进榜', async () => {
    const e = engine({ search: (req, n) => (n === 3 ? found : { ok: false, kind: 'damage', failAt: 1, reason: '找不到' }) });
    const bond = race(anyFront);
    const r = await bond.recheck(ids, route, null, e.ask, () => false, baseline);
    const checks = e.asks.filter((a) => a.mode === 'planCheck'), searches = e.asks.filter((a) => a.mode === 'planSearch');
    expect(checks.length).toBeGreaterThan(6);
    expect(searches).toHaveLength(3);
    // 顺序和照搬时一样（羁绊从高到低），队伍就是那份实际编成的队伍
    searches.forEach((q, i) => {
      expect(q.team).toEqual(checks[i].team);
      const order = q.team.map((t) => t.svtId);
      expect(q.plan).toEqual({ critFocus: 25, critAll: 42, proposalOnly: true, ...RECHECK_SEARCH, waves: [{ np: [order.indexOf(2)] }, { np: [order.indexOf(3)] }] });
      expect(q.mysticCode).toBeNull();
    });
    // 换了站位的也在里面
    expect(checks.some((q) => q.team[0].svtId !== 1)).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.win.team).toEqual(searches[2].team);
    // 打法栏、精细降配用的是新找到的打法
    expect(r.win.hintPlan[0]).toMatchObject({ wave: 1, skills: [{ svt: 0, skill: 1 }], nps: [0] });
    expect(r.win.fixedPlan.fixedTurns[0].skills).toEqual([{ svt: 0, skill: 1, target: 0 }]);
    expect(r.win.turns).toBe(found.turns);
    const entry = practicalEntry({ win: r.win, data, account, quest });
    expect(entry.score).toBe(r.win.score);
    expect(entry.verification.fixedPlan).toEqual(r.win.fixedPlan);
  });
  it('原衣服不通过后换装，清除旧衣服操作，允许更换出手者和双宝具',async()=>{
    const old={id:11,level:4},next={id:22,level:7};
    const source=structuredClone(route);source.turns[0].skills.push({mc:2,target:0});
    const e=engine({check:q=>q.mysticCode?.id===22 && q.plan.waves[1].np.join()==='0,1' ? found : fail});
    const r=await race().recheck(ids,source,old,e.ask,()=>false,baseline,{alternatives:[old,next],varyNp:true});
    expect(r.ok).toBe(true);expect(r.win.mysticCode).toEqual(next);
    const at=e.asks.findIndex(q=>q.mysticCode.id===22);
    expect(at).toBeGreaterThan(0);
    // 换装短试可以先于原装深搜。换装后旧礼装的 2 号槽在固定和引导试打中都不能沿用。
    expect(e.asks[0].mysticCode.id).toBe(11);
    expect(e.asks.at(-1).mysticCode.id).toBe(22);
    const switched=e.asks.filter(q=>q.mysticCode.id===22);
    expect(switched.some(q=>q.plan.fixedTurns?.[0].skills.length===0)).toBe(true);
    expect(switched.every(({plan})=>![...(plan.fixedTurns??[]).flatMap(t=>t.skills),...(plan.invest??[]).flat()].some(a=>a.mc===2))).toBe(true);
    expect(e.asks.filter(q=>q.mode==='planSearch').every(q=>q.mysticCode.id===11)).toBe(true);
  });
  it('移除纯减 CD 后在同一实际编成重放，通过才省去该操作',async()=>{
    const original={id:11,level:4}, move={mc:2,target:0};
    const withCut=structuredClone(found);withCut.turns[0].skills.push(move);
    for(const needed of [true,false]){
      const bond=bondRace({data,account,quest,options:{},settings:{cells:plain},build:()=>null,
        codeProfiles:[{...original,effects:[{slot:2,key:'shortenSkill|ptOne||[]'}]}]});
      const e=engine({check:(req,n)=>n===1?withCut:needed?fail:found});
      const r=await bond.recheck(ids,route,original,e.ask,()=>false,baseline);
      expect(e.asks).toHaveLength(2);
      expect(e.asks[1].team).toEqual(e.asks[0].team);
      expect(e.asks[1].plan.fixedTurns[0].skills.some(a=>a.mc===2)).toBe(false);
      expect(r.win.turns[0].skills.some(a=>a.mc===2)).toBe(needed);
    }
  });
  it('只勾新衣服时必须用新衣服真验，不能借用原路线的已验证状态',async()=>{
    const old={id:11,level:4},next={id:22,level:7},e=engine({check:()=>found});
    const r=await race().recheck(ids,route,old,e.ask,()=>false,baseline,{alternatives:[next],includeOriginal:false});
    expect(e.asks).toHaveLength(1);expect(e.asks[0].mysticCode).toEqual(next);
    expect(r.win.mysticCode).toEqual(next);
  });
  it('都不过：说明照搬和重新找都没过，没有剩下的', async () => {
    const { row, page } = await failedEntry();
    const e = engine();
    const r = await race().recheck(ids, page.route, null, e.ask, () => false, baseline, { done: page.done });
    expect(e.asks.every((a) => a.mode === 'planSearch')).toBe(true);
    expect(r).toMatchObject({ ok: false, stopped: false, jobs: row.jobs, left: 0, tried: row.jobs });
    expect(r.reason).toContain('手动核验没有通过');
  });
  it('照搬时试算次数又用完、重新找时引擎出错：写进原因', async () => {
    const e = engine({ check: () => ({ ...fail, budget: true }), search: (req, n) => (n === 1 ? { error: '引擎坏了' } : { ok: false, reason: '找不到' }) });
    const r = await race().recheck(ids, route, null, e.ask, () => false, baseline);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain(`照搬原打法仍有 ${r.jobs} 种没有确定结论`);
    expect(r.reason).toContain('引擎出错 1 次');
  });
  it('点了停止：停在手上这一步，没重新找过的都算剩下的', async () => {
    let stop = false;
    const e = engine({ check: (req, n) => { if (n === 2) stop = true; return fail; } });
    const r = await race().recheck(ids, route, null, e.ask, () => stop, baseline);
    expect(e.asks).toHaveLength(2);
    expect(r).toMatchObject({ ok: false, stopped: true, tried: 2, left: r.jobs });
    expect(r.reason).toContain('已停止');
    expect(r.reason).toContain('照搬原打法核对了 1 种');
  });
  it('基准队伍没通过的打法不核验', async () => {
    await expect(race().recheck(ids, { ...route, proof: null }, null, engine().ask, () => false, baseline)).rejects.toThrow('没有在基准队伍上通过');
  });
});

describe('recheckBackup：先查这条能不能核验', () => {
  it('不是“找到打法、实际编成没过”的条目：不核验', async () => {
    const o = { data, account, s: {}, quest, ask: engine().ask };
    await expect(recheckBackup({ ...o, entry: { ids, kind: 'below', jobs: 3 } })).rejects.toThrow('这一条不用手动核验');
    await expect(recheckBackup({ ...o, entry: { ids, kind: 'layoutsFailed', jobs: 0, route } })).rejects.toThrow('这一条不用手动核验');
    await expect(recheckBackup({ ...o, entry: { ids, kind: 'layoutsFailed', jobs: 3 } })).rejects.toThrow('没有带上找到的打法');
  });
});

// ---- 下面要本机的 Chaldea 数据和网页数据 ----
const dataDir = process.env.KITSUNA_DATA || 'D:/dev/chaldea-data/dist';
const ready = fs.existsSync(dataDir + '/version.json') && fs.existsSync('public/data/data.json');
const real = ready ? JSON.parse(fs.readFileSync('public/data/data.json', 'utf8')) : null;
const QUEST = 94161108; // 南瓜本（不限职阶）
const people = [605300, 106500, 100100];
const realAccount = { kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {}, ces: {},
  servants: Object.fromEntries(people.map((id) => [id, svt(id)])) };
const s = { questCandidates: { [QUEST]: { mode: 'custom', ids: people } }, borrowRosters: { ordinary: { base: 'custom', ids: [], row: 'back' } } };
const three = { proof: 'cards-v2', ok: true, level: 'np', turns: [0, 1, 2].map((k) => ({ skills: [], attack: { target: 0, cards: [{ svt: k, np: true }] } })),
  waves: [0, 1, 2].map(() => ({ level: 'np', cards: [] })) };
const base = { data: real, account: realAccount, s, quest: { id: QUEST, phase: 1 }, dataDir, options: { probability: 80 }, bondSettings: s, waves: 3 };
// 正式计算里那一条：和 runPractical 一样准备（practicalSetup），accept 一遍（实际编成都没过），经页面原样送回
async function realEntry() {
  const st = practicalSetup(base);
  const bond = bondRace({ data: real, account: realAccount, quest: base.quest, options: st.opts, settings: s, scope: st.scope, boardSize: st.boardSize,
    supports: st.supports, refineCodes: st.refineCodes, build: (id) => st.searchBuild(id), atk: st.atk });
  const e = engine();
  await bond.accept(people, three, null, e.ask, () => false, people.map((id) => st.searchBuild(id)));
  return { st, asks: e.asks, entry: JSON.parse(JSON.stringify(backupRow(bond.report().backup[0]))) };
}

describe.skipIf(!ready)('recheckBackup（真实数据）', () => {
  it('手填账号未持有且不在名单内的御主礼装：前排助战核实后可以排名，只给原搜索范围内的结果同步剪枝',async()=>{
    const settings={...s,borrowRosters:{ordinary:{base:'custom',ids:[people[1]],row:'front'}},
      practicalCodes:{mode:'custom',ids:[40]}};
    const o={...base,s:settings,bondSettings:settings,account:{...realAccount,mysticCodes:{40:1}}};
    const draft={party:people.map((id,i)=>({id,support:i===1})),code:110,
      steps:people.map((_,i)=>({pattern:[-1-i,0,0],skills:[],target:0,skillTarget:0}))};
    const ask=async()=>({ok:true,plan:{...three,fixedWeakHand:true}});
    const manual=await manualBattle({...o,draft,ask});
    expect(manual.win?.layout[1].kind).toBe('support');
    expect(manual.win.mysticCode).toEqual({id:110,level:10});
    expect(manual.win.bond).toBeGreaterThan(0);
    expect(manual.allowMainBest).toBe(false);
    const inside=await manualBattle({...o,draft:{...draft,code:40},ask});
    expect(inside.win.mysticCode.level).toBe(10);
    expect(inside.win.bond).toBe(manual.win.bond);
    expect(inside.allowMainBest).toBe(true);
    const changedSupport=draft.party.map((m,i)=>i===1?{...m,tdLv:2}:m);
    const simulation=await manualBattle({...o,draft:{...draft,party:changedSupport},ask});
    expect(simulation).toMatchObject({ok:true,allowMainBest:false});
    expect(simulation.review.join(' ')).toMatch(/助战.*宝具等级填了 2/);
    expect(simulation.review.join(' ')).toContain('御主礼装');
    expect(simulation.win.team[1].tdLv).toBe(2);
  });
  it('自填打法关闭看牌选择时，挑卡与预算耗尽不能计为任意卡通过',async()=>{
    const draft={party:people.map(id=>({id,support:false})),code:0,
      steps:people.map((_,i)=>({pattern:[0,-1-i,0],selectPair:false,skills:[],target:0,skillTarget:0}))};
    const requests=[];
    const ask=async req=>{requests.push(req);return {ok:true,plan:{...three,fixedWeakHand:true}}};
    const result=await manualBattle({...base,draft,ask});
    expect(result.win.bond).toBeGreaterThan(0);
    expect(requests[0].team.every(m=>!m.ce)).toBe(true);
    expect(requests[0].plan.fixedTurns.every(t=>t.anyOnly)).toBe(true);
    expect(requests[0].plan.repairMulti).toBe(false);
    for(const bad of [{...three,budget:true},{...three,waves:three.waves.map(()=>({level:'pick'}))}]){
      expect((await manualBattle({...base,draft,ask:async()=>({ok:true,plan:bad})})).ok).toBe(false);
    }
  });
  it('和正式计算同样的准备：重新找打法通过，转成和羁绊榜一样的一条', async () => {
    const { st, asks, entry } = await realEntry();
    expect(entry).toMatchObject({ kind: 'layoutsFailed', scope: 'back', left: 0 });
    expect(entry.jobs).toBeGreaterThan(0);
    // 找打法时的队伍带基准礼装；实际编成没有礼装（账号里没有）
    expect(st.searchBuild(people[0]).ce).toBeTruthy();
    expect(asks[0].team.every((t) => !t.ce)).toBe(true);
    const e = engine({ search: () => ({ ...three, fixedWeakHand: true }) });
    const steps = [];
    const r = await recheckBackup({ ...base, entry, ask: e.ask, onProgress: (p) => steps.push(p.stage) });
    expect(r.ok).toBe(true);
    expect(e.asks.at(-1).mode).toBe('planSearch');
    expect(e.asks.some(a=>a.plan.waves.some(w=>w.np.length===2))).toBe(true);
    expect(steps.filter((s,i)=>steps[i-1]!==s)).toEqual(['search','repair','search','deep']);
    expect(e.asks[0].team).toEqual(asks[0].team);
    const out = practicalEntry({ win: r.win, data: real, account: realAccount, quest: base.quest });
    expect(out.score).toBe(r.win.score);
    expect(out.verification.request.team.slice(0, 3)).toEqual(asks[0].team);
  });
  it('设置和那次不一样（助战位置、御主礼装）：不核验', async () => {
    const { entry } = await realEntry();
    const ask = engine().ask;
    await expect(recheckBackup({ ...base, entry: { ...entry, scope: 'front' }, ask })).rejects.toThrow('助战位置和这次计算不同');
    await expect(recheckBackup({ ...base, entry: { ...entry, mysticCode: { id: 999999, level: 10 } }, ask })).rejects.toThrow('御主礼装和这次计算不同');
    await expect(recheckBackup({ ...base, entry: { ...entry, ids: [people[0], people[1], 2800100] }, ask })).rejects.toThrow('对不上');
  });
  it('点了停止：不等引擎做完手上这一步，马上返回', async () => {
    const { entry } = await realEntry();
    const c = new AbortController();
    let asked = 0;
    const ask = () => { asked++; setTimeout(() => c.abort(), 10); return new Promise(() => {}); }; // 引擎一直不回
    const r = await recheckBackup({ ...base, entry: { ...entry, done: [] }, ask, signal: c.signal });
    expect(asked).toBe(1);
    expect(r).toMatchObject({ ok: false, stopped: true, left: entry.jobs });
  });
});

describe.skipIf(!ready)('本机进程：手动核验的请求', () => {
  // 设置用那次计算发过来的原样（request），检查和主计算一样走一遍；普通多面本以外不核验（不启动引擎）
  const ask = (input) => new Promise((resolve, reject) => {
    const child = fork(join(process.cwd(), 'scripts/local-solver-worker.mjs'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    child.on('message', (m) => { if (m.type === 'done' || m.type === 'error') resolve(m); });
    child.on('error', reject);
    child.send(input);
  });
  const settings = { mode: 'team', topN: 5, questId: QUEST, questPhase: 1, cells: [] };
  const input = (practical) => ({ account: realAccount, version: real.generatedAt,
    practicalRecheck: { entry: { kind: 'layoutsFailed' }, request: { settings, practical, battleOptions: {}, restr: null } } });
  it('不是新实战计算的结果：报错', async () => {
    expect(await ask(input(null))).toMatchObject({ type: 'error', message: '手动核验只用于普通多面本的新实战计算' });
    expect(await ask(input({ s: {}, waves: 1 }))).toMatchObject({ type: 'error', message: '手动核验只用于普通多面本的新实战计算' });
  }, 60000);
});

// 本机服务：手动核验和精细降配共用一个位子，一次只跑一个

describe('三人组羁绊的提前放行与续算',()=>{
  it('已达到的分数只用于放行；榜首升高后继续剩余站位',async()=>{
    let line=100,calls=0;
    const b=bondRace({data,account,quest,options:{},settings:{cells:plain},supports:{1:svt(1)},build:()=>null,
      manualBest:()=>line,upperAsync:async(g,min,p)=>{
        calls++;
        expect(g).toEqual(ids);
        if(calls===1){expect(min).toBe(100);expect(p).toBeUndefined();return {best:105,next:1}}
        expect(p).toEqual({best:105,next:1});expect(min).toBe(120);return 117;
      }});
    await b.ensure(ids);expect(b.known(ids)).toBe(true);expect(b.beaten(ids)).toBe(false);
    line=105;await b.ensure(ids);expect(calls).toBe(1);
    line=120;expect(b.known(ids)).toBe(false);expect(b.beaten(ids)).toBe(false);
    await b.ensure(ids);expect(b.beaten(ids)).toBe(true);
    line=117;expect(b.beaten(ids)).toBe(false);
  });
  it('前排借任何允许的一人或助战后排，全部算完等于各固定站位的最大值',()=>{
    const b=bondRace({data,account,quest,options:{},settings:{cells:plain},supports:{1:svt(1),2:svt(2),3:svt(3)},build:()=>null});
    const scores=[null,...ids].map(id=>b.bestFront(ids,id)?.score);
    expect(scores.every(Number.isFinite)).toBe(true);
    const exact=Math.max(...scores),p=b.screenUpper(ids,scores[0]);
    expect(p).toEqual({best:scores[0],next:1});
    expect(b.screenUpper(ids,exact+1,p)).toBe(exact);
    expect(b.upperNow(ids)).toBe(exact);
  });
});

describe('锁位的上界与同轮手动榜线', () => {
  const guest=1e9+6;
  const make=(scope,cells,supports,extra={})=>bondRace({data,account,quest,scope,options:{},settings:{cells},supports,build:()=>null,...extra});
  const locks=[{kind:'ownAny',ces:[41,null]},null,null,null,null,null];
  it.each(['global','front','back'])('礼装锁和 %s 助战：上界等于允许坐法中的最高值',scope=>{
    const b=make(scope,locks,{1:svt(1),2:svt(2)});
    const scores=[null,1,2].map(v=>b.bestFront(ids,v)?.score).filter(Number.isFinite);
    expect(scores.length).toBeGreaterThan(0);
    expect(b.upperNow(ids)).toBe(Math.max(...scores));
  });
  it('独立助战只能坐允许的格子；只要有一个布局算不出上界就保留',()=>{
    const b=make('front',locks,{[guest]:svt(6)});
    const team=[1,2,guest],score=b.bestFront(team,guest)?.score;
    expect(Number.isSafeInteger(score)).toBe(true);
    expect(b.upperNow(team)).toBe(score);
    expect(make('back',locks,{[guest]:svt(6)}).upperNow(team)).toBe(-Infinity);
    const invalid=[{kind:'ownAny',ces:[41,null]},null,null,{kind:'own',id:4},{kind:'own',id:4},null];
    expect(make('front',invalid,{[guest]:svt(6)}).upperNow(team)).toBe(Infinity);
  });
  it('已缓存的上界也随手动榜首立即生效，等分保留，未知不剪',async()=>{
    let score=-Infinity;
    const b=make('front',locks,{1:svt(1)},{manualBest:()=>score,upperAsync:async()=>900});
    await b.ensure(ids);
    expect(b.hasLine()).toBe(false);
    score=900;
    expect(b.hasLine()).toBe(true);
    expect(b.beaten(ids)).toBe(false);
    score=901;
    expect(b.beaten(ids)).toBe(true);
    expect(b.beaten([1,2,4])).toBe(false);
  });
});

describe('主搜索接收手动榜首',()=>{
  it('仅转发同轮服务端核验成功的分数；过期核验不影响新一轮',async()=>{
    const children=[];
    const plugin=localSolver({spawnWorker(){
      const c=Object.assign(new EventEmitter(),{connected:true,inbox:[],disconnect(){this.connected=false},send(m){this.inbox.push(m)}});
      children.push(c);return c;
    }});
    const start=async input=>{
      let ready;
      const started=new Promise(r=>{ready=r});
      const result=request({plugin,root:'.',body:JSON.stringify(input),onWrite:()=>ready()});
      await started;
      return {c:children.at(-1),result};
    };
    const finish=(job,result)=>{job.c.emit('message',{type:'done',result});return job.result};
    const row={kind:'layoutsFailed',ids,jobs:2,route,mysticCode:null};
    const main=await start({runToken:'A',practical:{waves:2},account:{source:'A'},settings:{mode:'team'}});
    main.c.emit('message',{type:'progress',result:{practical:{backup:[row]}}});
    const side=()=>start({runToken:'R',practicalRecheck:{sourceRunToken:'A',entry:{...row,route:{}},request:{}},account:{}});
    const first=await side();
    expect(first.c.inbox[0].account).toEqual({source:'A'});
    expect(first.c.inbox[0].practicalRecheck.entry.route).toEqual(route);
    await finish(first,{practicalRecheck:{ok:true,score:901}});
    expect(main.c.inbox.slice(1)).toEqual([{type:'verifiedManualBest',score:901}]);
    await finish(await side(),{practicalRecheck:{ok:false,score:1200}});
    expect(main.c.inbox.length).toBe(2);
    const late=await side();
    await finish(main,{});
    const next=await start({runToken:'A',practical:{waves:2}});
    await finish(late,{practicalRecheck:{ok:true,score:1200}});
    expect(next.c.inbox.length).toBe(1);
    await finish(next,{});
  });
});

async function request({ plugin, root, url = '/solve', body, onWrite }) {
  let handle;
  plugin.configureServer({ config: { root }, middlewares: { use(path, fn) { handle = fn; } } });
  const req = Object.assign(Readable.from([Buffer.from(body)]), {
    url, socket: { remoteAddress: '127.0.0.1' }, method: 'POST', headers: { host: 'localhost:5173', origin: 'http://localhost:5173', 'content-type': 'application/json' },
  });
  return new Promise((resolve, reject) => {
    let text = '';
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200, setHeader() {},
      write(data) { text += data; onWrite?.(data); },
      end(data = '') { this.writableEnded = true; this.emit('close'); resolve({ status: this.statusCode, text: text + data }); },
    });
    handle(req, res).catch(reject);
  });
}
describe('本机服务的位子', () => {
  it('手动核验和精细降配互相排斥（409），停止凭据照常能停', async () => {
    const plugin = localSolver();
    const root = join(process.cwd(), 'tests/fixtures/local-solver');
    const start = (body) => {
      let ready;
      const running = new Promise((r) => { ready = r; });
      const pending = request({ plugin, root, body: JSON.stringify(body), onWrite(data) { if (JSON.parse(data).type === 'progress') ready(); } });
      return { running, pending };
    };
    const stop = (runToken) => request({ plugin, root, url: '/stop', body: JSON.stringify({ runToken }) });
    const busy = (body) => request({ plugin, root, body: JSON.stringify(body) });
    const recheck = start({ runToken: 'recheck', practicalRecheck: {} });
    await recheck.running;
    expect((await busy({ runToken: 'r2', practicalRefine: {} })).status).toBe(409);
    expect((await busy({ runToken: 'r3', practicalRecheck: {} })).status).toBe(409);
    expect((await stop('recheck')).status).toBe(202);
    await recheck.pending;
    const refine = start({ runToken: 'refine', practicalRefine: {} });
    await refine.running;
    expect((await busy({ runToken: 'r4', practicalRecheck: {} })).status).toBe(409);
    expect((await stop('refine')).status).toBe(202);
    await refine.pending;
  });
});

describe('按借用身份首核、续核及同组提分', () => {
  // 固定后排，让借 1、2、3 分别失去不同的活动自身加成。每种身份都有多种同分前排礼装。
  const make = (extra = {}) => bondRace({
    data: { ...data, quests: [{ ...data.quests[0], w: 8 }], wars: { 8: { ev: 42 } },
      eventBond: { 42: { 2: { self: 300 }, 3: { self: 600 } } } },
    account: { ...account, servants: { ...account.servants, 6: svt(6) } },
    settings: { cells: [null, null, null, ...[4, 5, 6].map(id => ({ kind: 'own', id, ces: ['auto', null] }))] },
    quest, options: {}, scope: 'front', build: svt,
    supports: Object.fromEntries(ids.map(id => [id, { ...svt(id), ce: 'auto' }])),
    ...extra,
  });
  const who = req => req.team.find(t => t.support)?.svtId ?? null;
  const pass = { ...route, fixedWeakHand: true };
  const active = () => false;
  const prepare = bond => {
    const { jobs } = bond.layoutJobs(ids, route, null, baseline);
    const by = id => jobs.filter(j => who(j.req) === id);
    expect(ids.every(id => by(id).length >= 3)).toBe(true);
    const scores = ids.map(id => by(id)[0].result.score);
    expect(scores[0]).toBeGreaterThan(scores[1]);
    expect(scores[1]).toBeGreaterThan(scores[2]);
    return { jobs, by, scores };
  };

  it('先试每个助战一份，低分先入榜，后续切换引擎按原顺序续核并提分', async () => {
    const wins = [], b = make({ onWin: w => wins.push(w.score) });
    const { by, scores } = prepare(b);
    const first = engine({ check: req => who(req) === 3 ? pass : fail });
    let task;
    await b.accept(ids, route, null, first.ask, active, baseline, undefined, t => { task = t; return true; });
    expect(first.asks.map(who)).toEqual([1, 2, 3]);
    expect(wins).toEqual([scores[2]]);
    expect(b.won(ids)).toBe(true);
    const next = engine({ check: (_, n) => n === 2 ? found : fail });
    expect(await task.resume(next.ask, 1)).toBe(false);
    expect(next.asks).toHaveLength(1);
    expect(await task.resume(next.ask, 1)).toBe(true);
    expect(next.asks).toEqual(by(1).slice(1, 3).map(j => j.req));
    expect(first.asks).toHaveLength(3);
    expect(wins).toEqual([scores[2], scores[0]]);
    expect(b.report().board).toHaveLength(1);
    expect(b.report().best).toMatchObject({ score: scores[0], support: 1 });
    expect(b.completedRoute(ids)).toEqual(found);
    expect(b.report().backup).toEqual([]);
  });

  it('各身份首份和余下编成全部失败时，前后排不串组，每份恰好核一次', async () => {
    const b = make({ scope: 'global', settings: { cells: plain } });
    const { jobs } = b.layoutJobs(ids, route, null, baseline);
    const first = jobs.filter((j, i) => jobs.findIndex(k => who(k.req) === who(j.req)) === i);
    expect(new Set(first.map(j => who(j.req)))).toEqual(new Set([1, 2, 3, null]));
    const e = engine();
    let task;
    await b.accept(ids, route, null, e.ask, active, baseline, undefined, t => { task = t; return true; });
    expect(e.asks).toEqual(first.map(j => j.req));
    expect(await task.resume(e.ask, Infinity)).toBe(true);
    expect(e.asks).toEqual([...first, ...jobs.filter(j => !first.includes(j))].map(j => j.req));
    const { backup, board } = b.report();
    expect(board).toEqual([]);
    expect(backup).toHaveLength(2);
    for (const position of ['front', 'back']) {
      const n = jobs.filter(j => (who(j.req) != null) === (position === 'front')).length;
      const row = backup.find(x => x.position === position);
      expect(row).toMatchObject({ jobs: n, tried: n, left: 0 });
      expect(new Set(row.done).size).toBe(n);
    }
  });

  it('停止时只把可提分的编成转手动核验，未决和未尝试不记作已核完', async () => {
    let stopped = false, task, sent = 0;
    const b = make({ onBackup: () => sent++ });
    const { by, scores } = prepare(b);
    const e = engine({ check: req => who(req) === 2 ? pass : fail });
    await b.accept(ids, route, null, e.ask, () => stopped, baseline, undefined, t => { task = t; return true; });
    expect(e.asks.map(who)).toEqual([1, 2]);
    const pending = engine({ check: () => ({ ...fail, budget: true }) });
    expect(await task.resume(pending.ask, 1)).toBe(false);
    stopped = true;
    task.close();
    task.close();
    expect(sent).toBe(1);
    expect(b.report().best.score).toBe(scores[1]);
    const row = JSON.parse(JSON.stringify(backupRow(b.report().backup[0])));
    expect(row).toMatchObject({ kind: 'layoutsFailed', position: 'front', score: scores[0],
      jobs: by(1).length, tried: 2, left: by(1).length - 1, route: { improveOver: scores[1] } });
    expect(row.done).toHaveLength(1);
    expect(row.tried).toBeLessThanOrEqual(row.jobs);
    const manual = engine({ check: () => pass });
    const result = await make().recheck(ids, row.route, null, manual.ask, active, baseline,
      { position: row.position, done: row.done, varyNp: false });
    expect(manual.asks).toHaveLength(1);
    expect(manual.asks[0].team).toEqual(by(1)[1].req.team);
    expect(result.win.score).toBe(scores[0]);
  });

  it('另一个形态提分后旧备选也只追更高分，手动核验不会因已上榜的较低分而提前成功', async () => {
    const b = make(), { by, scores } = prepare(b);
    const first = engine({ check: req => who(req) === 3 ? pass : fail });
    await b.accept(ids, route, null, first.ask, active, baseline);
    expect(b.report().backup[0].route.improveOver).toBe(scores[2]);
    expect(b.report().backup[0].tried).toBeLessThanOrEqual(b.report().backup[0].jobs);
    const other = ids.map(() => ({ own: 3, support: 3 }));
    const improved = engine({ check: req => who(req) === 2 ? pass : fail });
    await b.accept(ids, route, null, improved.ask, active, baseline, other);
    expect(b.report().best.score).toBe(scores[1]);
    const old = b.report().backup.find(x => !x.formChoice);
    const page = JSON.parse(JSON.stringify(backupRow(old)));
    expect(page.route.improveOver).toBe(scores[1]);
    const manual = engine({ check: req => who(req) === 1 ? fail : pass,
      search: req => who(req) === 1 ? fail : found });
    const result = await make().recheck(ids, page.route, null, manual.ask, active, baseline,
      { position: page.position, done: page.done, varyNp: false });
    expect(result).toMatchObject({ ok: false, jobs: by(1).length, left: 0 });
    expect(manual.asks.length).toBeGreaterThan(0);
    expect(manual.asks.every(req => who(req) === 1)).toBe(true);
    const best = engine({ check: () => pass });
    await b.accept(ids, route, { id: 70, level: 10 }, best.ask, active, baseline);
    expect(b.report().best.score).toBe(scores[0]);
    expect(b.report().backup).toEqual([]);
  });

  it('调度只读缓存里的完整上界，部分站位已达标不等于整组上界', async () => {
    let line = 100, calls = 0;
    const b = make({ manualBest: () => line, upperAsync: async () => {
      calls++;
      return calls === 1 ? { best: 105, next: 1 } : 117;
    } });
    expect(b.cachedUpper(ids)).toBeNull();
    expect(calls).toBe(0);
    await b.ensure(ids);
    expect(b.known(ids)).toBe(true);
    expect(b.cachedUpper(ids)).toBeNull();
    line = 120;
    await b.ensure(ids);
    expect(b.cachedUpper(ids)).toBe(117);
    expect(b.cachedUpper(ids, ids.map(() => ({ own: 3, support: 3 })))).toBeNull();
    expect(calls).toBe(2);
  });

  it('暂停核验期间提高参考线，已过低分失效，仍保留更高分的原任务与回调', async () => {
    const b = make(), { scores } = prepare(b), delivered = [];
    const first = engine({ check: req => who(req) === 3 ? pass : fail });
    let task;
    await b.accept(ids, route, null, first.ask, active, baseline, undefined,
      t => { task = t; return true; }, (plan, ranked) => delivered.push([plan, ranked]));
    expect(delivered).toEqual([[pass, true]]);
    b.raiseFloor(scores[1]);
    expect(b.report().board).toEqual([]);
    expect(b.won(ids)).toBe(false);
    const next = engine({ check: () => found });
    expect(await task.resume(next.ask, 2)).toBe(true);
    expect(next.asks.map(who)).toEqual([1]);
    expect(delivered).toEqual([[pass, true], [found, true]]);
    expect(b.report().best.score).toBe(scores[0]);
    expect(b.report().backup).toEqual([]);
  });

  it('首轮刷新榜首后立即再核另一站位的最高分剩余编成', async () => {
    const wins = [];
    const b = make({ scope: 'global', settings: { cells: plain },
      supports: { 1: { ...svt(1), ce: 'auto' } }, onWin: w => wins.push(w.score) });
    const { jobs } = b.layoutJobs(ids, route, null, baseline);
    const front = jobs.filter(j => who(j.req) === 1);
    const back = jobs.find(j => who(j.req) === null);
    expect(front[1].result.score).toBeGreaterThan(back.result.score);
    // 前排首份失败，后排先过。前排第二份若进入延后队列，这次调用就只会留下较低分。
    const e = engine({ check: (req, n) => who(req) === null ? pass : n === 3 ? found : fail });
    let deferred = false;
    await b.accept(ids, route, null, e.ask, active, baseline, undefined, () => { deferred = true; return true; });
    expect(e.asks).toEqual([front[0].req, back.req, front[1].req]);
    expect(deferred).toBe(false);
    expect(wins).toEqual([back.result.score, front[1].result.score]);
    expect(b.report().best).toMatchObject({ score: front[1].result.score, support: 1 });
    expect(b.report().backup).toEqual([]);
  });
});
