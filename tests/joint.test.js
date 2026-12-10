// 联合搜索（src/solver/search.js）和暴力穷举对拍。战斗验证换成规则已知的假引擎，
// 检查分支定界、懒计算的上界、剪枝、培养档和停止条件不会漏掉羁绊更高的能过的队伍。
// 每个随机用例：随机挑几骑 Saber 和几种羁绊礼装（羁绊有高有低），随机生成“能过”的规则。
// 需要本机生成的 public/data/data.json（没有就跳过）。
import { setImmediate as yieldToLoop } from 'node:timers/promises';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, buildInput, activeGrand } from '../src/core/input.js';
import { optimize } from '../src/core/optimizer.js';
import { applyAccount } from '../src/account/toplogin.js';
import { replayRequest } from '../src/solver/substitutes.js';
import { jointSearch, diverseCodes } from '../src/solver/search.js';
import { TIERS } from '../src/solver/tiers.js';
import { createTraining } from '../src/solver/training.js';

it('短试分散礼装效果并保留其余候选',()=>{
  const codes=['','', 'gainNp|self','upAtk','gainStar','upCriticaldamage'].map((key,id)=>({id,effects:[{key,value:10}]}));
  expect(diverseCodes(codes).map(x=>x.id)).toEqual([0,3,2,4,5,1]);
  expect(diverseCodes([])).toEqual([null]);
});

const DATA = new URL('../public/data/data.json', import.meta.url);
const hasData = existsSync(DATA);
const data = hasData ? JSON.parse(readFileSync(DATA, 'utf8')) : null;
const QUEST = 94145407; // 冠位研鑽戦〔セイバー〕Ⅶ
const GRAND = 105600;
const MCS = [{ id: 210, level: 10, name: 'A' }, { id: 20, level: 10, name: 'B' }, { id: 1, level: 10, name: 'C' }];
// 两档（SPEC 第 10 节 2026-12-07）：不培养，和按上限培养。没传上限时按原来的“综合”档，等级上限 120。
const TIER_LV = { current: null, custom: 120 };

function rng(seed) {
  let x = seed * 2654435761 % 4294967296;
  return () => ((x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296);
}
const pick = (r, arr, n) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
};

function makeCase(seed) {
  const r = rng(seed);
  const sabers = data.servants.filter((sv) => sv.traits.includes(100) && sv.id !== GRAND).map((sv) => sv.id);
  const own = [GRAND, ...pick(r, sabers, 6)];
  const ces = pick(r, data.ces.filter((c) => c.bond).map((c) => c.id), 6);
  const sv = (id) => ({ svtId: id, userSvtId: id, lv: 70 + Math.floor(r() * 4) * 10, limitCount: 4, tdLv: 1, skillLvs: [10, 10, 10],
    appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, grails: 0, cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null],
    inStorage: false, copies: 1, grand: id === GRAND ? '100' : null });
  const account = {
    v: 1, kind: 'kitsuna-account', region: 'JP', servants: Object.fromEntries(own.map((id) => [id, sv(id)])),
    ces: Object.fromEntries(ces.map((id) => [id, { count: 1, lv: 100, limitCount: r() < 0.5 ? 4 : 0 }])),
    mysticCodes: { 210: 10, 20: 10, 1: 10 }, bond: {}, classBoards: {}, classStats: {}, classStatsEstimated: false, warnings: [],
    grands: [{ graph: 10001, key: '100', slot: 0, board: 10001, svtId: GRAND, userSvtId: GRAND, bondCeNp50: false }],
  };
  // 规则：几条“前排含某些从者 + 等级下限 + 可能要求某助战/魔术礼装/开局 NP 50%”，满足任一条就算能过
  const supsAll = data.servants.filter((x) => x.traits.includes(100)).map((x) => x.id);
  const rules = Array.from({ length: 3 }, () => ({
    need: pick(r, own.slice(1), 1 + Math.floor(r() * 2)),
    minLv: [0, 90, 100, 120][Math.floor(r() * 4)],
    sup: r() < 0.4 ? pick(r, supsAll, 1)[0] : null,
    mc: r() < 0.3 ? pick(r, MCS, 1)[0].id : null,
    np50: r() < 0.2,
  }));
  return { account, rules };
}

function passes(rules, req) {
  const own = req.team.filter((x) => x && !x.support);
  const sup = req.team.find((x) => x?.support);
  return rules.some((ru) =>
    ru.need.every((id) => own.some((x) => x.svtId === id && x.lv >= ru.minLv)) &&
    (ru.sup == null || sup?.svtId === ru.sup) &&
    (ru.mc == null || req.mysticCode?.id === ru.mc) &&
    (!ru.np50 || sup?.bondCeNp50));
}

const fakeEngine = (rules) => ({
  async request(req) {
    if (req.mode === 'probe') return { ok: true, damage: req.team[0].svtId % 997 };
    return passes(rules, req) ? { ok: true, status: 'pass', kind: 'npOnly', waves: 1, replayVerified: true, plan: [{ wave: 1, skills: [], nps: [0] }] } : { ok: true, status: 'notFound', kind: 'screenOnly' };
  },
});

// 暴力穷举：所有合法的前排（助战在前排时两骑己方；不在前排时三骑且含冠位），所有助战、魔术礼装、羁绊礼装格选项、培养档
function bruteForce(account, rules, topN, tierLv = TIER_LV) {
  const s0 = applyAccount({ ...structuredClone(DEFAULT_SETTINGS) }, account, data).settings;
  const s = { ...s0, questId: QUEST, mode: 'team', topN: 1 };
  const quest = data.quests.find((q) => q.id === QUEST);
  const grandId = activeGrand(s, quest);
  const own = Object.keys(account.servants).map(Number);
  const supports = data.servants.filter((sv) => quest.allow.some((t) => sv.traits.includes(t))).map((sv) => sv.id);
  const fronts = [];
  for (let i = 0; i < own.length; i++) for (let j = i + 1; j < own.length; j++) {
    fronts.push({ P: [own[i], own[j]], supFront: true });
    for (let k = j + 1; k < own.length; k++) if ([own[i], own[j], own[k]].includes(grandId)) fronts.push({ P: [own[i], own[j], own[k]], supFront: false });
  }
  const lists = Object.fromEntries(TIERS.map((t) => [t, []]));
  for (const f of fronts) {
    const cells = [null, null, null, null, null, null];
    f.P.forEach((id, i) => (cells[i] = { id, ces: ['auto', 'auto'] }));
    cells[f.supFront ? 2 : 5] = { kind: 'support', ces: ['auto', 'auto'] };
    const b = buildInput(data, { ...s, cells }, null);
    if (b.error) continue;
    const res = optimize(b.inp).results[0];
    if (!res) continue;
    let low = null;
    for (const t of TIERS) {
      const team = f.P.map((id) => ({ svtId: id, lv: Math.max(tierLv[t] ?? 0, account.servants[id].lv) }));
      const ok = (f.supFront ? supports : [null]).some((sup) => MCS.some((mc) => [false, true].some((np) =>
        passes(rules, { team: [...team, sup == null ? null : { svtId: sup, support: true, bondCeNp50: np }], mysticCode: mc }))));
      if (ok) {
        low = t;
        break;
      }
    }
    if (low == null) continue;
    for (const t of TIERS.slice(TIERS.indexOf(low))) lists[t].push({ bond: res.score, low, key: `${f.supFront ? 'F' : 'B'}:${[...f.P].sort((a, b) => a - b).join(',')}` });
  }
  for (const t of TIERS) lists[t] = lists[t].sort((a, b) => b.bond - a.bond).slice(0, topN);
  return { lists, all: fronts.length };
}

describe.skipIf(!hasData)('联合搜索与暴力穷举对拍', () => {
  for (let seed = 1; seed <= Number(process.env.JOINT_SEEDS ?? 8); seed++) {
    it(`随机用例 #${seed}`, async () => {
      // 假引擎只产生微任务。让测试进程在各轮之间处理进度消息。
      await yieldToLoop();
      const { account, rules } = makeCase(seed);
      const topN = 4;
      // 偶数号用例另设等级上限（SPEC 第 10 节 2026-12-07：按单项上限培养），检查上限真的生效
      const cap = seed % 2 ? null : [90, 100, 110][seed / 2 % 3];
      const res = await jointSearch({
        data, account, questId: QUEST, engine: fakeEngine(rules), mysticCodes: MCS, topN, budgetMs: 10 * 60 * 1000,
        round1: { supports: 2, mcs: 1 },
        ...(cap && { trainer: createTraining({ account, data, options: { limits: { lv: cap } } }) }),
      });
      const bf = bruteForce(account, rules, topN, cap ? { current: null, custom: cap } : TIER_LV);
      if (process.env.SHOW && seed <= 4) console.log(`#${seed}`, TIERS.map((t) => `${t}:${bf.lists[t].map((e) => e.bond + e.low[0]).join(",")}`).join(" | "), `fronts=${bf.all}`);
      for (const t of TIERS) {
        expect(res.tiers[t].results.map((e) => e.bond), `${t} 的羁绊`).toEqual(bf.lists[t].map((e) => e.bond));
        // 最低档：对同一个前排，搜索记录的最低档要和穷举一致
        for (const e of res.tiers[t].results) {
          const b = bf.lists[t].find((x) => x.key === e.key);
          if (b) expect(e.lowestTier, `${t} ${e.key} 的最低档`).toBe(b.low);
        }
      }
    }, 120000);
  }
});

describe.skipIf(!hasData)('未决分支和非单调培养', () => {
  // 缩小可选助战，以便真正耗尽搜索。保留足够多的前排，检查展示截断。
  function fixture(seed = 5) {
    const { account } = makeCase(seed);
    const subset = { ...data, servants: data.servants.filter((s) => account.servants[s.id]) };
    return { data: subset, account, questId: QUEST, mysticCodes: MCS.slice(0, 1), topN: 3,
      round1: { supports: 1, mcs: 1 }, budgetMs: 60000 };
  }
  const verified = { ok: true, status: 'pass', kind: 'npOnly', waves: 1,
    replayVerified: true, plan: [{ wave: 1, skills: [], nps: [0] }] };
  function engineFor(fn) {
    return { workers: [{}, {}, {}], async request(req) {
      if (req.mode === 'probe') return { ok: true, damage: 1 };
      return fn(req);
    } };
  }

  it('全局榜已满时仍保留己方冠位前排和助战后排的独立榜单', async () => {
    const o = fixture();
    const result = await jointSearch({ ...o, engine: engineFor(() => verified),
      tiers: ['current'], preferOwnGrand: true, topN: 3 });
    const saved=result.verifiedArchive;
    expect(saved.length).toBeGreaterThan(3);
    expect(saved.some(e=>!result.tiers.current.results.some(x=>x.archiveId===e.archiveId))).toBe(true);
    expect(saved.every(e=>e.verification.replayVerified && e.scopes.includes('global'))).toBe(true);
    expect(new Set(saved.map(e=>e.archiveId)).size).toBe(saved.length);
    expect(saved.map(e=>e.bond)).toEqual(saved.map(e=>e.bond).sort((a,b)=>b-a));
    // 独立枚举全部前排，按实际站位过滤后再截取前三，避免从全局前三中二次筛选。
    const all = bruteForce(o.account, [{ need: [], minLv: 0 }], 100).lists.current;
    const withGrand = all.filter(e => e.key.slice(2).split(',').includes(String(GRAND)));
    const delta = withGrand.find(e => e.key.startsWith('F:')).bond - withGrand.find(e => e.key.startsWith('B:')).bond;
    expect(result.frontMinusBack.current).toEqual({ observed: delta, lower: delta, upper: delta });
    for (const [board, exact] of [[result, all], [result.preferred.ownGrand, withGrand],
      [result.preferred.supportFront, withGrand.filter(e => e.key.startsWith('F:'))],
      [result.preferred.supportBack, withGrand.filter(e => e.key.startsWith('B:'))]]) {
      const t = board.tiers.current;
      expect(t.results.map(e => e.bond)).toEqual(exact.slice(0, 3).map(e => e.bond));
      expect(t.rankBounds.every(b => b.gap === 0 && b.proven)).toBe(true);
      expect(t.proven).toBe(true);
    }
  }, 90000);

  it('用同一次分支定界锁助战、己方前后排、报酬位和空礼装，按实际位置送入战斗', async () => {
    const o = fixture();
    const [a,b] = Object.keys(o.account.servants).map(Number).filter(id => id !== GRAND);
    const [ce, reward] = Object.keys(o.account.ces).map(Number);
    const cells = [{kind:'support',ces:[null,ce]}, {id:GRAND,ces:[ce,reward]}, null, null, {id:b,ces:[null,null]}, null];
    const seen = [];
    const engine = engineFor(req => { seen.push(req.team); return verified; });
    const r = await jointSearch({ ...o, settings:{cells}, locks:{supportIds:[a]}, engine,
      preferOwnGrand:true, tiers:['current'], topN:1, targetRank:1 });
    expect(seen.length).toBeGreaterThan(0);
    for (const team of seen) {
      expect(team[0]).toMatchObject({support:true,svtId:a,equip3:{id:ce}});
      expect(team[0].ce).toBeUndefined();
      expect(team[1]).toMatchObject({svtId:GRAND,ce:{id:ce},equip3:{id:reward}});
      expect(team[2].svtId).not.toBe(b);
    }
    const t = r.tiers.current;
    expect(t.results[0].layout[4]).toMatchObject({id:b,ces:[null,null]});
    expect(t.results[0].layout[0].ces).toEqual([null,ce]);
    expect(t.rankBounds[0].gap).toBe(0);
    expect(r.preferred.supportBack.tiers.current.results).toEqual([]);
    // 独立调用原羁绊优化器，固定同样格子后所得上界应一致。
    const s = applyAccount(structuredClone(DEFAULT_SETTINGS), o.account, o.data).settings;
    const input = buildInput(o.data,{...s,questId:QUEST,cells,topN:1});
    expect(t.results[0].bond).toBe(optimize(input.inp).results[0].score);
  });

  it('六格全锁仍走同一搜索，助战后排保留身份但不插入前排', async () => {
    const o = fixture();
    const [a,b,c,d] = Object.keys(o.account.servants).map(Number).filter(id => id !== GRAND);
    const seen = [];
    const r = await jointSearch({ ...o, tiers:['current'], topN:1, targetRank:1, preferOwnGrand:true,
      locks:{ownSlots:{1:b,2:a,3:GRAND,4:d,6:c},supportSlot:5,supportIds:[a]},
      engine:engineFor(req => {seen.push(req.team.filter(Boolean).map(x=>x.svtId));return verified;}) });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(ids => ids.join() === [b,a,GRAND].join())).toBe(true);
    expect(r.tiers.current.results[0]).toMatchObject({support:a,supFront:false,supportRole:'rearEquipmentOnly'});
    expect(r.tiers.current.rankBounds[0].gap).toBe(0);
  });

  it('只追第一名（目标名次 1、榜单 5 个）：第一名不变，试的不比追前五名多（用户 2026-12-09）', async () => {
    const run=async rank=>{
      let n=0;
      const r=await jointSearch({...fixture(),tiers:['current'],topN:5,targetRank:rank,preferOwnGrand:true,
        engine:engineFor(()=>{n++;return verified;})});
      return {r,n};
    };
    const one=await run(1),five=await run(5);
    expect(one.r.tiers.current.results[0].bond).toBe(five.r.tiers.current.results[0].bond);
    expect(one.n).toBeLessThanOrEqual(five.n);
  });

  it('锁己方冠位后排时只允许助战首发，矛盾条件不能偷偷放宽', async () => {
    const o={...fixture(), tiers:['current'],topN:1,targetRank:1,preferOwnGrand:true,engine:engineFor(()=>verified)};
    const r=await jointSearch({...o,locks:{ownSlots:{6:GRAND}}});
    expect(r.tiers.current.results[0].supFront).toBe(true);
    expect(r.preferred.ownGrand.tiers.current.results).toEqual([]);
    await expect(jointSearch({...o,locks:{ownSlots:{6:GRAND},supportRow:'back'}})).rejects.toThrow();
  });


  it('助战名单和候选礼装同时用于两排，前排通关按逐人配置验证，后排可赢全局', async () => {
    const o=ordinary();
    const [a,b]=Object.keys(o.account.servants).map(Number);
    const [x,y]=Object.keys(o.account.ces).map(Number);
    const seen=[];
    const engine=engineFor(req=>{
      const sup=req.team.find(s=>s?.support);
      if (!sup) return verified;
      seen.push(sup);
      return sup.svtId===b && sup.ce?.id===y ? verified : {ok:true,status:'notFound'};
    });
    const locks={supportIds:[a,b],supportCEs:[[x,y]],supportDefaults:{tdLv:2},
      supportOverrides:{[b]:{tdLv:3,lv:88,skillLvs:[8,9,10],ceLevels:[32],ceMlb:[false]}}};
    const r=await jointSearch({...o,engine,locks,topN:100,targetRank:100});
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect([a,b]).toContain(s.svtId);
      expect([x,y]).toContain(s.ce.id);
      if (s.svtId===a) expect(s.tdLv).toBe(2);
      else expect(s).toMatchObject({tdLv:3,lv:88,skillLvs:[8,9,10],ce:{lv:32,limitBreak:false}});
    }
    const front=r.preferred.supportFront.tiers.current.results[0];
    expect(front.support).toBe(b);
    expect(front.supportBuild.ce).toMatchObject({id:y,limitBreak:false});
    const back=r.preferred.supportBack.tiers.current.results[0];
    expect(back.supFront).toBe(false);
    expect([x,y]).toContain(back.layout.find(c=>c.kind==='support').ces[0]);
    expect(r.tiers.current.results[0].bond).toBe(Math.max(back.bond,front.bond));
    expect(r.locks.supportOverrides[b].tdLv).toBe(3);
    // 同一关同一批可借角色，只有后排能通过时依然要返回后排。
    const rear=await jointSearch({...o,locks,engine:engineFor(req=>req.team.some(s=>s?.support)?{ok:true,status:'notFound'}:verified)});
    expect(rear.tiers.current.results[0].supFront).toBe(false);
  });

  it('只指定统一练度与两格礼装时不限制角色和站位，固定羁绊礼装效果不会被快筛改写', async () => {
    const o=fixture();
    const [x,y]=Object.keys(o.account.ces).map(Number);
    const seen=[];
    const r=await jointSearch({...o,preferOwnGrand:true,tiers:['current'],topN:1,targetRank:1,
      locks:{supportDefaults:{tdLv:2,bondMode:'bond'},supportCEs:[[x],[y]]},
      engine:engineFor(req=>{const sup=req.team.find(s=>s?.support);if(sup)seen.push(sup);return verified;})});
    expect(r.stats.supports).toBe(o.data.servants.length);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(s=>s.tdLv===2 && s.bondCe && !s.bondCeNp50 && s.ce.id===x && s.equip3.id===y)).toBe(true);
    for (const k of ['supportFront','supportBack']) {
      const e=r.preferred[k].tiers.current.results[0];
      expect(e.layout.find(c=>c.kind==='support').ces).toEqual([x,y]);
      expect(e.supportBondCeNp50).toBe(false);
    }
  });


  it('相同五人、相同可借名单且两边都能通关时，封顶者的位置可使任一排严格胜出', async () => {
    const o = ordinary();
    const ids = Object.keys(o.account.servants).map(Number).slice(0,5);
    const [a,b,c,d,e] = ids;
    const servants = Object.fromEntries(ids.map(id => [id,o.account.servants[id]]));
    for (const capped of [d,c]) {
      const account = {...o.account, servants, ces:{}, bond:{[capped]:{rank:15,max:15}}};
      const r = await jointSearch({...o,account,engine:engineFor(()=>verified),
        settings:{supportMode:'list',friendCEs:[]},
        locks:{ownSlots:{1:a,2:b,4:d,5:e},supportIds:[a,b]}});
      const f=r.preferred.supportFront.tiers.current.results[0];
      const back=r.preferred.supportBack.tiers.current.results[0];
      expect(f.bond>back.bond).toBe(capped===c);
      expect(f.bond).not.toBe(back.bond);
      expect(r.tiers.current.results[0].supFront).toBe(capped===c);
      expect(r.frontMinusBack.current).toEqual({observed:f.bond-back.bond,lower:f.bond-back.bond,upper:f.bond-back.bond});
    }
  });


  it('榜首目标与展示长度分离，仍分别追两种助战位置的榜首',async()=>{
    const run=topN=>jointSearch({...ordinary(),budgetMs:Infinity,topN,targetRank:1,targetScope:'all',engine:engineFor(()=>verified)});
    const one=await run(1),five=await run(5);
    for(const board of [x=>x,x=>x.preferred.supportFront,x=>x.preferred.supportBack]){
      const a=board(one).tiers.current,b=board(five).tiers.current;
      expect(b.results[0].bond).toBe(a.results[0].bond);
      expect(b.rankBounds[0].gap).toBe(0);
    }
    expect(five.stats.optimizerCalls).toBeLessThanOrEqual(one.stats.optimizerCalls+2);
  });

  it('无限时按指定站位证明前两名；用尽试探仍不能把失败当作无解证明', async () => {
    const o={...ordinary(),budgetMs:Infinity,topN:2,targetRank:2,targetScope:'supportBack'};
    const ok=await jointSearch({...o,engine:engineFor(req=>req.team.some(s=>s?.support)?{ok:true,status:'notFound'}:verified)});
    expect(ok.stats).toMatchObject({goalProven:true,allTargetsProven:false,stopReason:'proven'});
    expect(ok.preferred.supportBack.tiers.current.rankBounds.map(x=>x.gap)).toEqual([0,0]);
    const miss=await jointSearch({...o,engine:engineFor(()=>({ok:true,status:'notFound'}))});
    expect(miss.stats).toMatchObject({goalProven:false,stopReason:'exhausted'});
    expect(miss.preferred.supportBack.tiers.current.remainingUpper).toBeGreaterThan(0);
  });

  it('跨过多个提示线只通知一次，手动停止保留最新榜单和未决上界', async () => {
    const controller = new AbortController();
    const updates=[];
    const r=await jointSearch({...ordinary(),topN:10,targetRank:10,budgetMs:Infinity,
      signal:controller.signal,engine:engineFor(()=>verified),onProgress:x=>{
        updates.push(x);
        if(x.milestones.some(m=>m.scope==='global' && m.percent===1))controller.abort();
      }});
    expect(r.stats.stopReason).toBe('cancelled');
    expect(r.tiers.current.results.length).toBeGreaterThan(0);
    expect(r.milestones.filter(m=>m.scope==='global' && m.kind==='first').map(m=>m.percent)).toEqual([10,5,1]);
    expect(updates.at(-1).tiers.current.results).toEqual(r.tiers.current.results);
    expect(r.tiers.current.rankBounds[0].upper).toBeGreaterThanOrEqual(r.tiers.current.results[0].bond);
  });

  it('准备阶段或估伤阶段停止时不会伪造证明', async () => {
    for(const early of [true,false]){
      const c=new AbortController();
      if(early)c.abort();
      const r=await jointSearch({...ordinary(),signal:c.signal,budgetMs:Infinity,
        engine:{request:()=>{c.abort();return new Promise(()=>{});}}});
      expect(r.stats).toMatchObject({stopReason:'cancelled',goalProven:false});
      expect(r.tiers.current.results).toEqual([]);
    }
  });

  it('第二阶段续接游标，仅完整排除才能收紧受限上界，未知仍保留', async () => {
    for (const outcome of ['exhausted','unknown','pass']) {
      const o=ordinary();
      const ids=Object.keys(o.account.servants).map(Number).slice(0,5);
      const [a,b,c,d,e]=ids;
      const account={...o.account,servants:Object.fromEntries(ids.map(id=>[id,o.account.servants[id]])),
        ces:{},bond:{[c]:{rank:15,max:15}}};
      const cursors=[];
      const engine=engineFor(req=>{
        const front=req.team.some(s=>s?.support);
        if(req.mode!=='proveNp')return front?{ok:true,status:'notFound'}:verified;
        const common={ok:true,proofModel:'np-dfs-v1',nodes:1};
        if(!front)return {...common,...verified};
        cursors.push(req.cursor);
        if(!req.cursor)return {...common,status:'pending',cursor:{step:2}};
        return {...common,...(outcome==='pass'?verified:{status:outcome})};
      });
      const r=await jointSearch({...o,account,engine,proveNp:true,proofAfterMs:0,targetScope:'global',
        settings:{supportMode:'list',friendCEs:[]},locks:{ownSlots:{1:a,2:b,4:d,5:e},supportIds:[a]}});
      expect(cursors).toEqual(outcome==='unknown'?[undefined,{step:2},undefined,{step:2},undefined]:[undefined,{step:2}]);
      const bound=r.tiers.current.rankBounds[0];
      if(outcome==='pass'){
        expect(r.stats.stopReason).toBe('proven');
        expect(r.tiers.current.results[0].supFront).toBe(true);
      }else{
        expect(bound.gap).toBeGreaterThan(0);
        expect(r.stats.goalProven).toBe(false);
        expect(bound.npGap).toBe(outcome==='exhausted'?0:bound.gap);
        expect(r.stats.stopReason).toBe(outcome==='exhausted'?'npProven':'blocked');
      }
    }
  });


  it('EX 两骑同时首发时，切换指定冠位只给其中一骑冠位效果，培养和重放保持一致', async () => {
    const { account } = makeCase(3);
    const quest = data.quests.find(q => q.id === 94148901);
    const own = [900100, 1100200, 900200, 900400, 1100300];
    const subset = { ...data, servants: data.servants.filter(s => own.includes(s.id)) };
    const sample = account.servants[GRAND];
    account.servants = Object.fromEntries(own.map(id => [id, { ...sample, svtId:id, userSvtId:id, lv:70 }]));
    account.grands = own.slice(0,2).map((svtId,slot) => ({ key:quest.grand.key, slot, svtId, board:10001+slot }));
    for (const id of own.slice(0,2)) {
      const requests = [];
      const result = await jointSearch({ data:subset, account, questId:quest.id, mysticCodes:MCS.slice(0,1),
        topN:1, targetRank:1, settings:{ grandUse:{ [quest.grand.key]:id } },
        locks:{ ownSlots:{ 1:own[0], 2:own[1] }, supportSlot:3, supportIds:[own[2]] },
        engine:engineFor(req => {
          requests.push(req);
          return req.team[0].lv === 120 ? verified : { ok:true, status:'notFound' };
        }) });
      const entry = result.tiers.custom.results[0];
      expect(entry.lowestTier).toBe('custom');
      expect(result.quest.activeGrandIds).toEqual([id]);
      const replay = replayRequest({ entry, quest:result.quest, data:subset, account, locks:result.locks });
      expect(requests.some(req => JSON.stringify(req.team) === JSON.stringify(replay.team))).toBe(true);
      for (const { team } of [...requests, replay]) {
        const active = team.find(s => s?.svtId === id);
        const other = team.find(s => s && !s.support && s.svtId !== id);
        expect(active.grand).toBe(true);
        expect(active.grandBoard).toBe('full');
        expect(active.grandStats).toBe('max');
        expect(team.every(s=>!s || s.classBoard==='full')).toBe(true);
        expect(active.bondCe || active.bondCeNp50).toBe(true);
        for (const k of ['grand','grandBoard','grandStats','bondCe','bondCeNp50','equip3']) expect(other[k]).toBeUndefined();
        expect(team[2].grand).toBe(true);
      }
      expect(() => replayRequest({ entry, quest:{id:quest.id,phase:1}, data:subset, account })).toThrow(/旧榜单/);
    }
  });

  it('普通本只给仍指定的账号冠位基础加成，不带专用盘和额外礼装', async () => {
    const o = ordinary();
    for (const enabled of [true,false]) {
      const result = await jointSearch({ ...o, settings:enabled ? {} : {grands:{}},
        locks:{ownSlots:{1:GRAND}}, engine:engineFor(() => verified) });
      const entry = result.tiers.current.results[0];
      const { team } = replayRequest({ ...o, entry, quest:result.quest, locks:result.locks });
      expect(!!team[0].grand).toBe(enabled);
      for (const k of ['grandBoard','grandStats','bondCe','bondCeNp50','equip3']) expect(team[0][k]).toBeUndefined();
    }
  });


  function handFixture(){
    const o=ordinary();
    const ids=Object.keys(o.account.servants).map(Number).slice(0,5);
    const [a,b,c,d,e]=ids;
    const account={...o.account,servants:Object.fromEntries(ids.map(id=>[id,o.account.servants[id]])),ces:{}};
    return {...o,account,proveHands:true,targetScope:'global',budgetMs:10000,
      settings:{supportMode:'list',friendCEs:[]},
      locks:{ownSlots:{1:a,2:b,3:c,4:d,5:e},supportSlot:6,supportIds:[a]}};
  }
  const handPass={ok:true,status:'pass',proofModel:'hands-v1',strategy:{branches:[]},
    replayVerified:true,coveragePercent:100};
  it('补刀建议经复核后立刻显示，停止仍保留操作，未复核建议不会阻止完整证明',async()=>{
    for(const valid of [true,false]){
      const ctrl=new AbortController(),seen=[];
      const engine={workers:[{}],async request(q){
        if(q.mode==='probe')return {ok:true,damage:1,waves:[[100]]};
        if(q.mode==='verify')return {ok:true,status:'notFound',waves:1,closest:{wave:1,enemyHpLeft:10,finishHint:verified.plan}};
        if(q.mode==='certifyHands' && q.finishCards)return {...handPass,replayVerified:valid,strategy:{via:'finish'}};
        if(q.mode==='proveHands')return {...handPass,strategy:{via:'proof'}};
        return {ok:true,status:'unknown'};
      }};
      const r=await jointSearch({...handFixture(),engine,signal:ctrl.signal,liveProgressMs:60000,proofAfterMs:60000,
        onProgress:s=>{if(s.stats.stopReason==='running'&&s.tiers.current.results.length){seen.push(s);ctrl.abort();}}});
      expect(seen.length).toBeGreaterThan(0);
      expect(r.verifiedArchive[0].verification.strategy.via).toBe(valid?'finish':'proof');
      expect(r.stats.stopReason).toBe('cancelled');
    }
  });
  it('单次仅传固定乱数和指定覆盖率，宝具建议必须通过手牌复核',async()=>{
    for(const coverage of [95,100]){
      const o=handFixture(),seen=[];
      const engine={workers:[{}],async request(q){
        seen.push(q);
        if(q.mode==='probe')return {ok:true,damage:1};
        if(q.mode==='verify')return verified;
        if(q.mode==='certifyHands')return {...handPass,coveragePercent:coverage};
        return {ok:true,status:'unknown'};
      }};
      const r=await jointSearch({...o,engine,battleOptions:{random:937,coverage}});
      expect(seen.every(q=>q.options.random===937 && q.options.coverage===coverage && q.options.hands)).toBe(true);
      expect(seen.some(q=>q.mode==='certifyHands')).toBe(true);
      expect(r.tiers.current.results[0].verification).toMatchObject({kind:'byHand',coveragePercent:coverage});
    }
  });
  it('最高羁绊礼装不可行时继续展开较低分礼装，证明同一前排的最佳可行分',async()=>{
    const o=handFixture();
    const ids=[9401970,9403520,9404180];
    o.account.ces=Object.fromEntries(ids.map(id=>[id,{count:1,lv:100,limitCount:4}]));
    const engine=engineFor(q=>{
      if(q.mode!=='proveHands')return {ok:true,status:'notFound'};
      return q.team.some(s=>s?.ce)?{ok:true,status:'exhausted',proofModel:'hands-v1'}:handPass;
    });
    const r=await jointSearch({...o,engine});
    const t=r.tiers.current;
    expect(t.results).toHaveLength(1);
    expect(t.results[0].bond).toBeLessThan(r.initialUpper);
    expect(t.rankBounds[0].npProven).toBe(true);
    expect(r.stats.proof.layouts).toBeGreaterThan(0);
  });
  it('纯宝具否定不可用于排除手牌，未通过独立重放的提示不得入榜',async()=>{
    const o=handFixture(),modes=[];
    const engine=engineFor(q=>{
      modes.push(q.mode);
      if(q.mode==='verify')return verified;
      if(q.mode==='certifyHands')return {...handPass,replayVerified:false};
      if(q.mode==='boundNp')return {ok:true,status:'impossible',proofModel:'np-bound-v1'};
      return {ok:true,status:'unknown',proofModel:'hands-v1'};
    });
    engine.boundNp=true;
    const r=await jointSearch({...o,engine});
    expect(modes).toContain('proveHands');
    expect(r.stats.proof.boundRejected).toBe(0);
    expect(r.tiers.current.results).toHaveLength(0);
    expect(r.tiers.current.npRemainingUpper).toBeGreaterThan(0);
    expect(r.stats.stopReason).toBe('blocked');
    expect(r.stats.proof.blockers.length).toBeGreaterThan(0);
  });
  it('单面本在桌面版设置下不封组，仍能完成名次证明（SPEC 第 10 节 2026-12-08）',async()=>{
    const pass={...handPass,coverageFraction:['1','1'],strategy:{model:'simple-1',program:{}}};
    for(const practical of [false,true]){
      const engine=engineFor(q=>q.mode==='proveHands'||q.mode==='certifyHands'||q.mode==='replayHands'?pass:q.mode==='verify'?verified:{ok:true,status:'notFound'});
      engine.suggestWaves=true;
      const r=await jointSearch({...handFixture(),engine,practical,simpleRules:practical,battleOptions:{coverage:100},budgetMs:3000});
      expect(r.tiers.current.results.length).toBeGreaterThan(0);
      expect(r.stats.proof.practical).toBe(false);
      expect(r.stats.waveSearch?.solvedFamilies??0).toBe(0);
      expect(r.stats.stopReason).toBe('proven');
      expect(r.stats.targetProven).toBe(true);
    }
  });
  it('损坏游标从头重建，不能把异常算作排除',async()=>{
    let n=0;
    const engine=engineFor(q=>{
      if(q.mode!=='proveHands')return {ok:true,status:'notFound'};
      n++;
      if(n===1)return {ok:true,proofModel:'hands-v1',status:'pending',cursor:{step:1}};
      if(n===2)return {ok:true,proofModel:'hands-v1',status:'unknown',error:'手牌游标损坏'};
      expect(q.cursor).toBeUndefined();
      return handPass;
    });
    const r=await jointSearch({...handFixture(),engine});
    expect(r.stats.proof.restarts).toBe(1);
    expect(r.tiers.current.rankBounds[0].npProven).toBe(true);
  });
  it('只有同模型完整排除才可证明不足 N 名',async()=>{
    const o=handFixture();
    const engine=engineFor(q=>q.mode==='boundNp'?{ok:true,status:'impossible',proofModel:'hands-bound-v1'}:{ok:true,status:'notFound'});
    engine.boundNp=true;
    const r=await jointSearch({...o,engine});
    expect(r.stats.proof.boundRejected).toBe(1);
    expect(r.stats.stopReason).toBe('npProven');
    expect(r.tiers.current.npRemainingUpper).toBeNull();
    expect(r.tiers.current.remainingUpper).toBeGreaterThan(0);
  });
  it('先选出的顺序失败后还能发现不同顺序的可行策略并续算游标',async()=>{
    const o=handFixture();
    const a=o.locks.ownSlots[1],b=o.locks.ownSlots[2];
    delete o.locks.ownSlots[1];delete o.locks.ownSlots[2];
    const engine=engineFor(q=>{
      if(q.mode!=='proveHands')return {ok:true,status:'notFound'};
      if(!q.cursor)return {ok:true,status:'pending',proofModel:'hands-v1',cursor:{next:2}};
      expect(q.cursor.next).toBe(2);
      return q.team[0].svtId===b && q.team[1].svtId===a?handPass:
        {ok:true,status:'exhausted',proofModel:'hands-v1'};
    });
    const r=await jointSearch({...o,engine});
    expect(r.tiers.current.results[0].layout[0].id).toBe(b);
    expect(r.stats.proof.slices).toBeGreaterThanOrEqual(2);
    expect(r.tiers.current.rankBounds[0].npProven).toBe(true);
  });


  // 单一合法前排，三个不同的逐面主攻。提示与完整证明走独立队列。
  // 让完整证明返回 unknown，避免测试因另一路偶然找到解而通过。
  it('积压期间仍实际派发不同三人组，未核实路线不能入榜',async()=>{
    const ctl=new AbortController(),teams=new Set();
    const {input}=waveFixture(q=>({ok:true,status:'pending',proofModel:'hands-v1',cursor:{frame:{npMiss:true},n:(q.cursor?.n??0)+1},ms:1000}));
    input.locks.ownSlots={3:input.locks.ownSlots[3]};
    const send=input.engine.request;
    input.engine.request=async q=>{
      if(q.mode==='suggestWaves'){
        teams.add(JSON.stringify(q.team.slice(0,3).map(x=>x.svtId).sort()));
        if(teams.size>=4)ctl.abort();
      }
      return send(q);
    };
    const r=await jointSearch({...input,signal:ctl.signal,budgetMs:4000,practical:true,simpleRules:true,battleOptions:{coverage:100}});
    expect(teams.size).toBeGreaterThanOrEqual(4);
    expect(r.tiers.current.results).toHaveLength(0);
  },15000);
  function waveFixture(certify) {
    const o=handFixture(),seen=[];
    const waves=[[10,10],[20,20],[30]];
    const actors=[1,2,3].map(i=>o.locks.ownSlots[i]);
    const plan=actors.map((_,i)=>({wave:i+1,skills:[],nps:[i]}));
    const engine={workers:[{}],suggestWaves:true,async request(q){
      seen.push(q);
      if(q.mode==='probe'){
        const slot=actors.indexOf(q.team[0].svtId);
        const damage=waves.map((row,i)=>row.map(h=>slot===i?h*2:0));
        return {ok:true,damage:damage[0][0],waves,profile:{initial:100,aoe:slot!==2,damage}};
      }
      if(q.mode==='suggestWaves')return {ok:true,status:'hint',plan,clearedWaves:3,simulations:4};
      if(q.mode==='certifyHands')return certify(q);
      if(q.mode==='proveHands')return {ok:true,status:'unknown',proofModel:'hands-v1',reason:'未支持的效果'};
      return {ok:true,status:'notFound'};
    }};
    return {input:{...o,engine,proofAfterMs:60000},seen,plan};
  }

  it('普通卡分面从派发到独立复核再入榜，同组三人通过一次即停止',async()=>{
    const ctl=new AbortController();
    const cards=[0,1,2].map(lockedSlot=>({svt:0,color:2,lockedSlot}));
    const {input,seen}=waveFixture(q=>{
      if(!q.hintPlan?.some(w=>w.fixedCards))return {ok:true,status:'unknown'};
      return {...handPass,coverageFraction:['1','1'],strategy:{model:'simple-1',program:{'3:0':{cards,enemy:0,lane:0}}}};
    });
    const send=input.engine.request;
    input.engine.request=async q=>{
      const r=await send(q);
      if(q.mode==='probe')r.profile.effects=[{type:'forceSelf',target:'self',skill:1}];
      if(q.mode==='suggestWaves'){
        if(!q.cardWaves?.includes(3))return {ok:true,status:'notFound'};
        r.plan=[...r.plan.slice(0,2),{wave:3,skills:[],actor:0,nps:[],fixedCards:cards}];
      }
      return r;
    };
    const r=await jointSearch({...input,signal:ctl.signal,budgetMs:4000,practical:true,simpleRules:true,
      battleOptions:{coverage:100},onProgress:x=>{if(x.tiers.current.results.length)ctl.abort()}});
    expect(seen.some(q=>q.mode==='certifyHands'&&q.hintPlan?.[2]?.fixedCards)).toBe(true);
    expect(r.stats.waveSearch.solvedFamilies).toBe(1);
    expect(r.tiers.current.results[0].verification.strategy.program['3:0'].cards).toEqual(cards);
    const scores=r.stats.waveSearch.laneScores;
    expect(scores.暴击.总分).toBeCloseTo(scores.暴击.次数+.2);
    expect(scores.宝具.总分).toBe(0);
  },12000);

  it('28 件可选时让推进中的同一路线累计到模拟 58 秒，避免每件只试几秒',async()=>{
    const used=new Set(),ctl=new AbortController();
    const {input}=waveFixture(q=>{
      const i=(q.cursor?.frame.wide['1'].i??0)+1;
      if(i===58)return {...handPass,coverageFraction:['1','1'],strategy:{model:'simple-1',program:{}}};
      return {ok:true,status:'pending',proofModel:'hands-v1',npState:'needsReview',ms:1000,
        cursor:{frame:{npMiss:true,wide:{'1':{id:'same',i,count:58}}}}};
    });
    input.mysticCodes=Array.from({length:28},(_,i)=>({id:2000+i,level:10,effects:[]}));
    const send=input.engine.request;
    input.engine.request=async q=>{if(q.mode==='suggestWaves')used.add(q.mysticCode.id);return send(q)};
    const r=await jointSearch({...input,signal:ctl.signal,budgetMs:4500,practical:true,simpleRules:true,
      battleOptions:{coverage:100},onProgress:x=>{if(x.tiers.current.results.length)ctl.abort()}});
    expect(r.stats.waveSearch.solvedFamilies).toBe(1);
    expect(used.size).toBeLessThanOrEqual(5);
    expect(r.stats.waveSearch.bondChanges.current['新三人组'].count).toBe(1);
    expect(r.stats.waveSearch.service.weights).toEqual([.30,.45,.15,.10]);
  },15000);

  it('同组三人前几件礼装一直 pending，积压时仍切换到未试礼装，通过即停止找打法',async()=>{
    const used=new Set(),trials=[],ctl=new AbortController();
    let success=false,late=0;
    const {input,plan}=waveFixture(q=>{
      if(used.size>=5&&q.mysticCode.id===trials[4]){
        success=true;
        return {...handPass,coverageFraction:['1','1'],strategy:{model:'simple-1',program:{}}};
      }
      return {ok:true,status:'pending',proofModel:'hands-v1',npState:'needsReview',ms:500,
        cursor:{frame:{npMiss:true},n:(q.cursor?.n??0)+1}};
    });
    input.mysticCodes=Array.from({length:7},(_,i)=>({id:700+i,level:10,effects:[]}));
    const send=input.engine.request;
    input.engine.request=async q=>{
      const r=await send(q);
      if(q.mode!=='suggestWaves')return r;
      if(success)late++;
      if(!used.has(q.mysticCode.id)){used.add(q.mysticCode.id);trials.push(q.mysticCode.id)}
      return {...r,alternatives:Array.from({length:9},(_,i)=>plan.map(w=>({...w,skills:[{svt:0,skill:i}]})))};
    };
    const r=await jointSearch({...input,signal:ctl.signal,budgetMs:3500,practical:true,simpleRules:true,
      battleOptions:{coverage:100},onProgress:x=>{if(x.tiers.current.results.length)ctl.abort()}});
    expect(used.size).toBeGreaterThanOrEqual(5);
    expect(r.stats.waveSearch.gearTrials).toBeGreaterThan(0);
    expect(r.tiers.current.results[0].verification.coverageFraction).toEqual(['1','1']);
    expect(r.stats.waveSearch.solvedFamilies).toBe(1);expect(late).toBe(0);
  },15000);

  it('百分之百模式拒绝四舍五入到一百的不足覆盖，继续同组直到独立验证通过',async()=>{
    const pass={...handPass,strategy:{model:'simple-1',program:{}}};
    let calls=0;
    const {input,plan}=waveFixture(()=>++calls===1?{...pass,coverageFraction:['9999','10000']}:
      calls===2?{...pass,replayVerified:false}:{...pass,coverageFraction:['1','1']});
    const send=input.engine.request;
    input.engine.request=async q=>{
      const r=await send(q);
      if(q.mode==='suggestWaves')return {...r,alternatives:[0,1].map(mc=>plan.map(w=>({...w,skills:[{mc}]})))};
      return r;
    };
    const result=await jointSearch({...input,budgetMs:2000,practical:true,simpleRules:true,battleOptions:{coverage:100}});
    expect(calls).toBe(3);
    expect(result.tiers.current.results[0].verification.coverageFraction).toEqual(['1','1']);
    expect(result.stats.waveSearch.solvedFamilies).toBe(1);
  },15000);
  it('多面实战只追第一名，单面本照旧证明前 N 名（practicalTargetRank，用户 2026-12-09）',async()=>{
    const pass={...handPass,coverageFraction:['1','1'],strategy:{model:'simple-1',program:{}}};
    const {input}=waveFixture(()=>pass);
    const multi=await jointSearch({...input,budgetMs:1500,practical:true,simpleRules:true,battleOptions:{coverage:100},
      topN:3,targetRank:3,practicalTargetRank:1,targetScope:'all',practicalScope:'global'});
    expect(multi.stats.targetRank).toBe(1);
    // 多面本选“全部适用榜单”时只追全局榜（用户 2026-12-09）
    expect(multi.stats.targetScope).toBe('global');
    const single=await jointSearch({...ordinary(),budgetMs:Infinity,topN:2,targetRank:2,practicalTargetRank:1,practicalScope:'global',targetScope:'supportBack',
      engine:engineFor(req=>req.team.some(s=>s?.support)?{ok:true,status:'notFound'}:verified)});
    expect(single.stats.targetRank).toBe(2);
    expect(single.stats).toMatchObject({goalProven:true,stopReason:'proven'});
    expect(single.preferred.supportBack.tiers.current.rankBounds.map(x=>x.gap)).toEqual([0,0]);
    // 单面本选“全部适用榜单”照旧三个榜都证明
    const all=await jointSearch({...ordinary(),budgetMs:Infinity,topN:1,targetRank:1,practicalTargetRank:1,practicalScope:'global',targetScope:'all',engine:engineFor(()=>verified)});
    expect(all.stats.targetScope).toBe('all');
  },15000);
  it('首解入榜后继续运行，不再向同组三人派发新打法，迟到任务不重开队列',async()=>{
    const pass={...handPass,coverageFraction:['1','1'],strategy:{model:'simple-1',program:{}}};
    const {input,seen,plan}=waveFixture(()=>pass);
    const send=input.engine.request;
    input.engine.workers=[{},{}];
    input.engine.request=async q=>{
      const r=await send(q);
      if(q.mode==='suggestWaves')return {...r,alternatives:[plan.map(w=>({...w,skills:[{mc:1}]}))]};
      return r;
    };
    let at=-1;
    const result=await jointSearch({...input,budgetMs:1800,practical:true,simpleRules:true,battleOptions:{coverage:100},
      onProgress:r=>{if(at<0&&r.tiers.current.results.length)at=seen.length}});
    expect(at).toBeGreaterThan(0);
    expect(seen.slice(at).filter(q=>['verify','suggestWaves','certifyHands','proveHands'].includes(q.mode))).toEqual([]);
    expect(result.stats.waveSearch.solvedFamilies).toBe(1);
    expect(result.tiers.current.results).toHaveLength(1);
  },15000);
  it('多面续算先恢复榜单，识别面数后恢复封组，即便恢复结果已达到第一名',async()=>{
    const saved=[];let feedback,before;
    const pass={...handPass,coverageFraction:['1','1'],strategy:{model:'simple-1',program:{'3:0':{cards:[{np:0},{},{}]}}}};
    const checkpoint=()=>({feedback,saveFeedback:x=>{feedback=structuredClone(x)},wrap(){},wins:()=>saved.slice(),win:w=>saved.push(structuredClone(w))});
    for(const resume of [false,true]){
      const {input,seen}=waveFixture(()=>pass);
      const result=await jointSearch({...input,checkpoint,budgetMs:3000,practical:true,simpleRules:true,battleOptions:{coverage:100}});
      expect(result.tiers.current.results).toHaveLength(1);
      expect(result.stats.waveSearch.solvedFamilies).toBe(1);
      expect(result.stats.proof.practical).toBe(true);
      expect(saved).toHaveLength(1);
      expect(feedback.rewarded).toHaveLength(1);
      expect(feedback.lanes.np.sum).toBeCloseTo(feedback.lanes.np.n+.2);
      if(resume){
        expect(result.stats.waveSearch.laneScores).toEqual(before);
      }else before=result.stats.waveSearch.laneScores;
      if(resume)expect(seen.filter(q=>['suggestWaves','certifyHands','proveHands'].includes(q.mode))).toEqual([]);
    }
  },15000);
  it('默认卡位和显式卡位共用复核，反例提示不能充当通过证明',async()=>{
    const fail=[{hand:[0,1,2,3,4],shortfall:{wave:1,actor:0,reason:'attack',remainingHp:[2,0],stars:40}}];
    const {input,seen,plan}=waveFixture(()=>({ok:true,status:'unknown',candidateFailed:true,failedExample:fail}));
    const send=input.engine.request;
    input.engine.request=async q=>{
      const r=await send(q);
      if(q.mode==='suggestWaves')return {...r,alternatives:[plan.map(w=>({...w,enemyTarget:0,cardPattern:[...w.nps,-1,-1]}))]};
      return r;
    };
    const result=await jointSearch({...input,budgetMs:1200,practical:true,simpleRules:true,battleOptions:{coverage:100}});
    expect(result.tiers.current.results).toHaveLength(0);
    expect(result.stats.waveSearch.mergedReviews).toBeGreaterThan(0);
    expect(result.stats.waveSearch.repairs).toBeGreaterThan(0);
    expect(seen.some(q=>q.examplesToChallenge?.length)).toBe(true);
  },15000);
  it('实用搜索按组三人重排并立即入榜，不启动全局证明',async()=>{
    const ctrl=new AbortController();
    const pass={...handPass,coverageFraction:['1','1'],strategy:{model:'simple-1',program:{}}};
    const {input,seen}=waveFixture(q=>q.cursor?pass:{ok:true,status:'pending',cursor:{frame:{retry:0}}});
    let first=false;
    const result=await jointSearch({...input,liveProgressMs:500,practical:true,simpleRules:true,signal:ctrl.signal,battleOptions:{coverage:100},
      onProgress:r=>{if(r.tiers.current.results.length){first=true;ctrl.abort()}}});
    expect(first).toBe(true);expect(result.tiers.current.results.length).toBe(1);
    expect(seen.some(x=>x.mode==='proveHands')).toBe(false);
    expect(result.stats.proof.practical).toBe(true);
  },20000);
  it('同配置两条单独不合格的样例可联合通过且只占一个名次',async()=>{
    const pass={...handPass,strategy:{model:'simple-1',program:{}}};
    const {input,seen,plan}=waveFixture(q=>q.jointProgram?pass:{ok:true,status:'unknown'});
    const send=input.engine.request;
    input.engine.request=async q=>{
      const r=await send(q);
      return q.mode==='suggestWaves'?{...r,alternatives:[plan.map((w,i)=>i===1?{...w,skills:[{mc:0}]}:w)]}:r;
    };
    const r=await jointSearch({...input,simpleRules:true,battleOptions:{coverage:100}});
    expect(seen.some(x=>x.jointProgram)).toBe(true);
    expect(r.tiers.current.results).toHaveLength(1);
  });
  it('长复核跨过旧重试上限后仍自动续算',async()=>{
    const {input,seen}=waveFixture(q=>(q.cursor?.frame.retry??0)>=5?{...handPass,strategy:{model:'simple-1',program:{}}}:
      {ok:true,status:'pending',cursor:{frame:{retry:(q.cursor?.frame.retry??0)+1}}});
    const r=await jointSearch({...input,simpleRules:true,battleOptions:{coverage:100}});
    expect(seen.some(x=>x.npProbe)).toBe(true);expect(r.tiers.current.results).toHaveLength(1);
  });
  it('暂缓自动复核仍保存，独立手动通过可并入活动榜单',async()=>{
    const {input,seen}=waveFixture(()=>{throw Error('暂缓时不应自动复核')});
    let saved=0;
    const store={add(){saved++;return 'k'},policy:()=>({auto:false,choices:{}}),pass:()=>handPass};
    const r=await jointSearch({...input,source:{engine:{}},routeStore:()=>store,battleOptions:{coverage:100}});
    expect(saved).toBeGreaterThan(0);
    expect(seen.some(q=>q.mode==='certifyHands')).toBe(false);
    expect(r.tiers.current.results[0].verification.replayVerified).toBe(true);
  });

  it('多面复核积压时继续推进已有路线，独立重放后入榜',async()=>{
    const {input,seen,plan}=waveFixture(q=>q.hintPlan===plan
      ?q.cursor?handPass:{ok:true,status:'pending',cursor:{frame:{final:{}}}}
      :{ok:true,status:'unknown'});
    const ask=input.engine.request;
    input.engine.request=async q=>{
      const r=await ask(q);
      return q.mode==='suggestWaves'?{...r,alternatives:Array.from({length:12},(_,i)=>
        plan.map((w,k)=>k===2?{...w,enemyTarget:i}:w))}:r;
    };
    const r=await jointSearch({...input,battleOptions:{coverage:100}});
    expect(seen.filter(q=>q.mode==='certifyHands'&&q.hintPlan===plan)).toHaveLength(2);
    expect(r.tiers.current.results[0].verification.replayVerified).toBe(true);
    expect(r.stats.waveSearch.lastCheck.serviceMs).toBeGreaterThanOrEqual(0);
  });

  it('逐面清场的补刀备选也须送验，主建议失败后只有覆盖达标的备选可以入榜',async()=>{
    const {input,seen,plan}=waveFixture(q=>q.hintPlan[2].enemyTarget===0
      ? handPass : {ok:true,status:'unknown',proofModel:'hands-v1'});
    const alt=plan.map((w,i)=>i===2?{...w,enemyTarget:0}:w);
    const ask=input.engine.request;
    input.engine.request=async q=>{
      const r=await ask(q);
      return q.mode==='suggestWaves'?{...r,alternatives:[alt,alt,plan]}:r;
    };
    const r=await jointSearch({...input,battleOptions:{coverage:100}});
    const checks=seen.filter(q=>q.mode==='certifyHands');
    expect(checks.some(q=>q.hintPlan===plan)).toBe(true);
    expect(checks.some(q=>q.hintPlan===alt)).toBe(true);
    expect(r.tiers.current.results[0].verification).toMatchObject({plan:alt,replayVerified:true});
  });

  it('证明优先仍调度快搜，完整搜索识别双重命中并可独立找到解',async()=>{
    const {input,seen}=waveFixture(()=>({ok:true,status:'unknown',proofModel:'hands-v1'}));
    const driver=input.locks.ownSlots[3],ask=input.engine.request;
    input.engine.request=async q=>{
      const r=await ask(q);
      if(q.mode==='probe'&&q.team[0].svtId===driver)
        r.profile.matchup=[[],[],[{relation:2000,special:1500}]];
      if(q.mode==='proveHands'){
        await new Promise(resolve=>setTimeout(resolve,8));
        return seen.filter(x=>x.mode==='proveHands').length===1
          ? {ok:true,status:'pending',proofModel:'hands-v1',cursor:{step:1},nodes:1}:handPass;
      }
      return r;
    };
    const checkpoint=()=>({priority:true,wrap(){},wins:()=>[],win(){}});
    const r=await jointSearch({...input,checkpoint,proofAfterMs:0});
    expect(r.stats.proof.doubleTurns).toBeGreaterThan(0);
    expect(seen.some(q=>q.mode==='suggestWaves')).toBe(true);
    expect(r.tiers.current.results.length).toBeGreaterThan(0);
  });

  it('目标为培养上限时，己方试伤、逐面快搜与完整证明均先用上限，仍保留现状解',async()=>{
    const {input,seen}=waveFixture(()=>({ok:true,status:'unknown',proofModel:'hands-v1'}));
    input.settings.training={limits:{lv:120,atkFou:2000}};
    const ask=input.engine.request;
    input.engine.request=async q=>{
      const r=await ask(q);
      if(q.mode==='proveHands')return q.team[0].lv===120
        ? {ok:true,status:'exhausted',proofModel:'hands-v1'}:handPass;
      return r;
    };
    const r=await jointSearch({...input,tiers:['current','custom'],targetTier:'custom',proofAfterMs:0});
    const own=q=>q.team.filter(s=>s&&!s.support);
    const probes=seen.filter(q=>q.mode==='probe').flatMap(own);
    expect(probes.length).toBeGreaterThan(0);
    expect(probes.every(s=>s.lv===120&&s.atkFou===2000)).toBe(true);
    for(const mode of ['suggestWaves','proveHands'])
      expect(own(seen.find(q=>q.mode===mode)).every(s=>s.lv===120)).toBe(true);
    expect(r.tiers.current.results.length).toBeGreaterThan(0);
    expect(r.tiers.custom.results.length).toBeGreaterThan(0);
  });

  it('逐面队列优先能补上实际伤害缺口的礼装和当前培养档',async()=>{
    const {input,seen}=waveFixture(()=>handPass);
    // 原样本每面已打出两倍血量，两件衣服对过线贡献同为零。改为攻击提升后才能过线。
    const ask=input.engine.request;
    input.engine.request=async q=>{
      const r=await ask(q);
      if(q.mode==='probe')r.profile.damage=r.profile.damage.map(row=>row.map(v=>v*0.4));
      return r;
    };
    const mysticCodes=[{id:91,level:1,effects:[]},{id:92,level:1,effects:[{key:'upAtk|ptAll|',value:500,offense:true}]}];
    await jointSearch({...input,mysticCodes,tiers:['current','high'],targetTier:'current'});
    const first=seen.find(q=>q.mode==='suggestWaves');
    expect(first.mysticCode.id).toBe(92);
    expect(first.team.filter(Boolean).every(x=>x.lv!==120)).toBe(true);
  });

  it('逐面分工提示跨片完成三卡复核，沿用同一队、操作和覆盖要求入榜',async()=>{
    const cursor={frame:{wave:2}};
    const {input,seen,plan}=waveFixture(q=>q.cursor
      ? {...handPass,coveragePercent:95,coverageFraction:['19','20']}
      : {ok:true,proofModel:'hands-v1',status:'pending',cursor});
    const r=await jointSearch({...input,battleOptions:{coverage:95,random:955}});
    const hint=seen.find(q=>q.mode==='suggestWaves');
    expect(hint).toBeDefined();
    const checks=seen.filter(q=>q.mode==='certifyHands');
    expect(checks.map(q=>q.cursor)).toEqual([undefined,cursor]);
    for(const q of checks){
      expect(q.hintPlan).toEqual(plan);
      expect(q.team).toEqual(hint.team);
      expect(q.mysticCode).toEqual(hint.mysticCode);
      expect(q.options).toMatchObject({hands:true,coverage:95,random:955});
    }
    expect(r.stats.waveSearch).toMatchObject({certified:1,cleared:3});
    expect(r.tiers.current.results[0].verification).toMatchObject({
      kind:'byHand',plan,replayVerified:true,coverageFraction:['19','20'],
    });
  });

  it('多面提示已清面但复核未完成、重放失败或覆盖不足，均不能入榜或证明无解',async()=>{
    for(const end of [
      {ok:true,status:'unknown',proofModel:'hands-v1'},
      {...handPass,replayVerified:false},
      {...handPass,coveragePercent:100,coverageFraction:['999999999','1000000000']},
    ]){
      const {input,seen}=waveFixture(q=>q.cursor?end:
        {ok:true,proofModel:'hands-v1',status:'pending',cursor:{step:1}});
      const r=await jointSearch(input);
      expect(seen.some(q=>q.mode==='certifyHands'&&q.cursor?.step===1)).toBe(true);
      expect(r.stats.waveSearch.hints).toBeGreaterThan(0);
      expect(r.stats.waveSearch.certified).toBe(0);
      expect(r.tiers.current.results).toEqual([]);
      expect(r.tiers.current.npRemainingUpper).toBe(r.initialUpper);
      expect(r.stats.stopReason).toBe('blocked');
      expect(r.stats.goalProven).toBe(false);
    }
  });

  it('复核分片期间手动停止，保留尚未证明的上界',async()=>{
    const abort=new AbortController();
    const {input,seen}=waveFixture(q=>{
      if(q.cursor)abort.abort();
      return {ok:true,proofModel:'hands-v1',status:'pending',cursor:{step:1}};
    });
    const r=await jointSearch({...input,signal:abort.signal});
    expect(seen.some(q=>q.mode==='certifyHands'&&q.cursor)).toBe(true);
    expect(r.stats.stopReason).toBe('cancelled');
    expect(r.tiers.current.results).toEqual([]);
    expect(r.tiers.current.npRemainingUpper).toBe(r.initialUpper);
    expect(r.stats.goalProven).toBe(false);
  });


  it('已有较低分见证时，高分未知输入仍约束本档及可沿用它的更高档',async()=>{
    const o=handFixture();
    // 足够多的礼装，前排全部空着时一定会损失一部分羁绊。
    o.account.ces=Object.fromEntries([9401970,9403520,9404180].map(id=>[
      id,{count:1,lv:100,limitCount:4},
    ]));
    const engine=engineFor(q=>{
      if(q.mode!=='proveHands')return {ok:true,status:'notFound'};
      if(!q.team.some(s=>s?.ce))return handPass;
      // 低档未知，高档自身的失败不能排除它沿用低档配置。
      const upgraded=q.team.some(s=>s?.appendLvs?.[0]===10);
      return {ok:true,proofModel:'hands-v1',status:upgraded?'exhausted':'unknown'};
    });
    const r=await jointSearch({...o,tiers:['current','custom'],engine});
    for(const tier of ['current','custom']){
      const t=r.tiers[tier];
      expect(t.results[0].bond).toBeLessThan(r.initialUpper);
      expect(t.rankBounds[0].npUpper).toBe(r.initialUpper);
      expect(t.rankBounds[0].npProven).toBe(false);
      expect(t.npRemainingUpper).toBe(r.initialUpper);
    }
    expect(r.stats.stopReason).toBe('blocked');
    expect(r.stats.proof.unknown).toBeGreaterThan(0);
    expect(r.stats.proof.exhausted).toBeGreaterThan(0);
  });


  it('普通验证全部结束后才复查，跨片恢复并独立确认首解',async()=>{
    const {input}=waveFixture(()=>({ok:true,status:'unknown'}));
    const original=input.engine.request,order=[];
    input.engine.request=async q=>{
      if(q.mode!=='proveHands')return original(q);
      order.push(q.exactRecovery?'复查':'普通');
      if(!q.exactRecovery)return {ok:true,proofModel:'hands-v1',status:'unknown'};
      return q.cursor?handPass:{ok:true,proofModel:'hands-v1',status:'pending',cursor:{step:1}};
    };
    const r=await jointSearch(input);
    expect(order.indexOf('复查')).toBeGreaterThan(order.lastIndexOf('普通'));
    expect(r.stats.proof.recovered).toBeGreaterThan(0);
    expect(r.tiers.current.results[0].bond).toBe(r.initialUpper);
    expect(r.tiers.current.rankBounds[0].npGap).toBe(0);
  });
  it('普通队列已有足够高分时跳过未决复查',async()=>{
    const {input}=waveFixture(()=>handPass);
    const original=input.engine.request;
    let retries=0;
    input.engine.request=async q=>{if(q.exactRecovery)retries++;return original(q)};
    const r=await jointSearch(input);
    expect(r.tiers.current.results[0].bond).toBe(r.initialUpper);
    expect(retries).toBe(0);
  });
  it('游标循环后从根完整重算，可证明无解',async()=>{
    const {input}=waveFixture(()=>({ok:true,status:'unknown'}));
    const original=input.engine.request;let direct=0;
    input.engine.request=async q=>{
      if(q.mode!=='proveHands')return original(q);
      if(q.uninterrupted){direct++;expect(q.cursor).toBeUndefined();return {ok:true,proofModel:'hands-v1',status:'exhausted'}}
      return {ok:true,proofModel:'hands-v1',status:'pending',cursor:{frame:{i:0}}};
    };
    const r=await jointSearch(input);
    expect(direct).toBeGreaterThan(0);
    expect(r.stats.stopReason).toBe('npProven');
    expect(r.tiers.current.npRemainingUpper).toBeNull();
  });
  it('停止能打断尚未返回的复查并保留上界',async()=>{
    const {input}=waveFixture(()=>({ok:true,status:'unknown'}));
    const original=input.engine.request,abort=new AbortController();
    input.engine.request=async q=>{
      if(!q.exactRecovery)return original(q);
      abort.abort();return new Promise(()=>{});
    };
    const r=await jointSearch({...input,signal:abort.signal});
    expect(r.stats.stopReason).toBe('cancelled');
    expect(r.tiers.current.npRemainingUpper).toBe(r.initialUpper);
  });
  it('引擎重复返回同一游标时放宽片长，仍无进展则保留上界',async()=>{
    const {input}=waveFixture(()=>({ok:true,status:'unknown'}));
    const orig=input.engine.request,seconds=[];
    input.engine.request=async q=>{
      if(q.mode!=='proveHands')return orig(q);
      seconds.push(q.budgetSeconds);
      return {ok:true,proofModel:'hands-v1',status:'pending',cursor:{step:1}};
    };
    const r=await jointSearch(input);
    expect(seconds.length).toBeGreaterThanOrEqual(4);
    expect(seconds[3]).toBeGreaterThan(seconds[0]);
    expect(r.stats.stopReason).toBe('blocked');
    expect(r.tiers.current.npRemainingUpper).toBe(r.initialUpper);
  });

  it('累计节点递增但实际游标循环时仍保留未决',async()=>{
    const {input}=waveFixture(()=>({ok:true,status:'unknown'}));
    const orig=input.engine.request;
    input.engine.request=async q=>{
      if(q.mode!=='proveHands')return orig(q);
      const n=(q.cursor?.totalNodes??0)+1;
      if(n>10)throw Error('未识别游标循环');
      return {ok:true,proofModel:'hands-v1',status:'pending',cursor:{frame:{step:n%2},check:String(n),totalNodes:n}};
    };
    const r=await jointSearch(input);
    expect(r.stats.stopReason).toBe('blocked');
    expect(r.tiers.current.npRemainingUpper).toBe(r.initialUpper);
  });

  it('前五名已达上界，早期未决项不占复查算力',async()=>{
    const o=handFixture();o.locks.ownSlots={};
    let n=0;
    const engine={workers:[{}],rearTeam:true,async request(q){
      if(q.mode==='rearCatalog')return {ok:true,frontOnly:true};
      if(q.mode==='probe')return {ok:true,damage:1};
      if(q.mode==='proveHands'){
        expect(q.exactRecovery).not.toBe(true);
        if(++n===1)return {ok:true,status:'unknown',proofModel:'hands-v1'};
        return handPass;
      }
      return {ok:true,status:'notFound'};
    }};
    const r=await jointSearch({...o,engine,settings:{...o.settings,rankMode:'six'},topN:5,targetRank:5});
    expect(r.tiers.current.results).toHaveLength(5);
    expect(r.tiers.current.rankBounds.every(b=>b.npGap===0)).toBe(true);
    expect(r.stats.proof.lastDeferred).toBeDefined();
    expect(r.stats.proof.rechecks).toBe(0);
    expect(['proven','npProven']).toContain(r.stats.stopReason);
  });

  it('六人模式按真实后排验证并允许不同后排占两个名次',async()=>{
    const o=handFixture(),seen=[];
    delete o.locks.ownSlots[4];delete o.locks.ownSlots[5];
    const engine={workers:[{}],rearTeam:true,async request(q){
      if(q.mode==='rearCatalog')return {ok:true,allRear:true};
      if(q.mode==='probe')return {ok:true,damage:1};
      if(q.mode==='proveHands'){seen.push(q.team);return handPass;}
      return {ok:true,status:'notFound'};
    }};
    const r=await jointSearch({...o,engine,settings:{...o.settings,rankMode:'six'},topN:2,targetRank:2});
    expect(r.tiers.current.results).toHaveLength(2);
    expect(new Set(r.tiers.current.results.map(x=>x.key)).size).toBe(2);
    expect(seen.every(t=>t[5]?.svtId===o.locks.supportIds[0])).toBe(true);
    expect(r.tiers.current.rankBounds.every(x=>x.npProven)).toBe(true);
  });

  it('榜首优先仍补齐低分名次，同布局两档一起验证，换后排重新核对',async()=>{
    const o=handFixture(),id=o.locks.ownSlots[4],seen=[];
    delete o.locks.ownSlots[4];
    const engine={workers:[{}],rearTeam:true,async request(q){
      if(q.mode==='rearCatalog')return {ok:true,allRear:true};
      if(q.mode==='probe')return {ok:true,damage:1};
      if(q.mode!=='proveHands')return {ok:true,status:'notFound'};
      const high=q.team[0].lv===120,full=q.team.some(x=>x?.svtId===id);
      seen.push([high,full]);
      return high===full?handPass:{ok:true,status:'exhausted',proofModel:'hands-v1'};
    }};
    const r=await jointSearch({...o,engine,tiers:['current','custom'],targetTier:'custom',
      settings:{...o.settings,rankMode:'six',training:{limits:{lv:120}}},topN:2,targetRank:2});
    expect(seen[0]).toEqual([true,true]);
    expect(seen).toContainEqual([false,false]);
    const t=r.tiers.custom;
    expect(t.results).toHaveLength(2);
    expect(t.results[0].bond).toBeGreaterThan(t.results[1].bond);
    expect(t.rankBounds.every(x=>x.npProven)).toBe(true);
  });
  it('同布局上限档未知时不能因现状档已排除而把低羁绊解误报为最优',async()=>{
    const o=handFixture(),id=o.locks.ownSlots[4];delete o.locks.ownSlots[4];
    const engine={workers:[{}],rearTeam:true,async request(q){
      if(q.mode==='rearCatalog')return {ok:true,allRear:true};
      if(q.mode==='probe')return {ok:true,damage:1};
      if(q.mode!=='proveHands')return {ok:true,status:'notFound'};
      if(!q.team.some(x=>x?.svtId===id))return handPass;
      return {ok:true,status:q.team[0].lv===120?'unknown':'exhausted',proofModel:'hands-v1'};
    }};
    const r=await jointSearch({...o,engine,tiers:['current','custom'],targetTier:'custom',
      settings:{...o.settings,rankMode:'party',training:{limits:{lv:120}}}});
    const t=r.tiers.custom;
    expect(t.results[0].bond).toBeLessThan(r.initialUpper);
    expect(t.rankBounds[0].npUpper).toBe(r.initialUpper);
    expect(t.rankBounds[0].npProven).toBe(false);
  });

  it('羁绊最高的后排无法通过时仍找得到另一套后排',async()=>{
    const o=handFixture(),forbidden=o.locks.ownSlots[4];
    delete o.locks.ownSlots[4];
    const engine={workers:[{}],rearTeam:true,async request(q){
      if(q.mode==='rearCatalog')return {ok:true,allRear:true};
      if(q.mode==='probe')return {ok:true,damage:1};
      if(q.mode==='proveHands')return q.team.some(x=>x?.svtId===forbidden)?
        {ok:true,status:'exhausted',proofModel:'hands-v1'}:handPass;
      return {ok:true,status:'notFound'};
    }};
    const r=await jointSearch({...o,engine,settings:{...o.settings,rankMode:'party'}});
    expect(r.tiers.current.results[0].layout[3]).toBeNull();
    expect(r.tiers.current.results[0].bond).toBeLessThan(r.initialUpper);
    expect(r.tiers.current.rankBounds[0].npProven).toBe(true);
  });

  it('零羁绊战斗礼装可自动选取，保留等级并按实际副本扣库存',async()=>{
    const o=handFixture(),id=777777;
    o.data={...o.data,ces:[...o.data.ces,{id,cost:0}]};
    o.account.ces[id]={count:2,lv:50,limitCount:4,copies:[{lv:50,limitCount:4},{lv:10,limitCount:0}]};
    const engine={workers:[{}],rearTeam:true,async request(q){
      if(q.mode==='rearCatalog')return {ok:true,allRear:true};
      if(q.mode==='probe')return {ok:true,damage:1};
      if(q.mode==='proveHands')return q.team[0]?.ce?.lv===50&&q.team[1]?.ce?.lv===10?
        handPass:{ok:true,status:'exhausted',proofModel:'hands-v1'};
      return {ok:true,status:'notFound'};
    }};
    const r=await jointSearch({...o,engine,settings:{...o.settings,battleCEs:[id],rankMode:'six'}});
    const e=r.tiers.current.results[0];
    expect(e.layout.slice(0,2).map(x=>x.ces[0])).toEqual([id,id]);
    expect(e.layout.slice(0,2).map(x=>x.ceBuilds[0].lv)).toEqual([50,10]);
    expect(r.tiers.current.rankBounds[0].npProven).toBe(true);
  });


  function ordinary(restr = {}) {
    const o = fixture();
    const quest = { id: 101, jp: '普通关卡', bond: 993, r: { 1: restr } };
    return { ...o, data: { ...o.data, quests: [quest] }, questId: quest.id,
      tiers: ['current'], splitSupport: true, topN: 1, targetRank: 1 };
  }

  it('参考只建立下界，差距超过 10% 立即入榜，三名前排、礼装、操作都能更换',async()=>{
    const o=ordinary({supportRow:'back'});
    const ids=Object.keys(o.account.servants).map(Number),sup=ids[0];
    const pass=(manual)=>({ok:true,status:'pass',proofModel:'hands-v1',replayVerified:true,
      coveragePercent:100,coverageFraction:['1','1'],strategy:{branches:[],manual},referenceMatched:manual});
    const settings={costLimit:200,rankMode:'party',supportMode:'list',friendCEs:[]};
    let weak=[],events=[],calls=[],permitAll=true;
    const engine={workers:[{}],rearTeam:true,async request(q){
      calls.push(q.mode);
      if(q.mode==='rearCatalog')return {ok:true,allRear:true,fieldReleases:[],questMechanics:{}};
      if(q.mode==='probe')return {ok:true,damage:1};
      const manual=!!q.referencePlan,better=q.team.slice(0,3).every(x=>!weak.includes(x.svtId));
      const allowed=permitAll||manual||better;
      if(q.mode==='verify')return allowed?verified:{ok:true,status:'notFound'};
      if(q.mode==='replayHands')return {ok:true,status:'unknown'};
      return allowed?pass(manual):{ok:true,status:'exhausted',proofModel:'hands-v1'};
    }};
    const run={...o,settings,locks:{supportIds:[sup],supportRow:'back'},engine,proveHands:true,targetScope:'global',splitSupport:false};
    const best=await jointSearch(run);
    const winner=best.tiers.current.results[0];
    weak=ids.filter(id=>!winner.layout.slice(0,3).some(c=>c.id===id)).slice(0,3);
    permitAll=false;
    const cells=[...weak.map(id=>({kind:'own',id,ces:[null,null]})),null,null,{kind:'support',id:sup,ces:[null,null]}];
    // Pin the remaining reference slots to empty equipment for this witness only.
    ids.filter(id=>!weak.includes(id)).slice(0,2).forEach((id,k)=>cells[3+k]={kind:'own',id,ces:[null,null]});
    const reference={enabled:true,cells,mc:210,waves:[{skills:[],cards:[{any:true},{any:true},{any:true}]}]};
    const runRef={...run,settings:{...settings,reference},onProgress:r=>{
      const t=r.tiers.current;if(t.results.length)events.push([t.results[0].bond,t.rankBounds[0].gapPercent,r.stats.stopReason,calls.includes('probe')]);
    }};
    calls=[];
    const done=await jointSearch(runRef);
    expect(done.stats.proof.reference.state,done.stats.proof.reference.message).toBe('pass');
    expect(events[0][1]).toBeGreaterThan(10);
    expect(events[0].slice(2)).toEqual(['running',false]);
    expect(done.tiers.current.results[0].bond).toBe(winner.bond);
    expect(done.tiers.current.rankBounds[0].npGap).toBe(0);
    expect(done.tiers.current.results[0].layout.slice(0,3).every(c=>!weak.includes(c.id))).toBe(true);
    expect(done.tiers.current.results[0].verification.strategy.manual).toBe(false);
    expect(done.verifiedArchive.some(x=>x.fromReference&&x.bond===events[0][0])).toBe(true);
    console.log('参考首解与最终结果',events[0],winner.bond);
    const two=await jointSearch({...runRef,targetTier:'current',topN:2,targetRank:2,onProgress:undefined});
    expect(two.stats.proof.leaderTurns).toBeGreaterThan(0);
    expect(two.tiers.current.results[0].bond).toBe(winner.bond);
    expect(two.tiers.current.results).toHaveLength(2);
    expect(two.tiers.current.rankBounds.every(x=>x.npGap===0)).toBe(true);
    const ctl=new AbortController();
    const stopped=await jointSearch({...runRef,signal:ctl.signal,onProgress:r=>{
      if(r.tiers.current.results.length)ctl.abort();
    }});
    expect(stopped.stats.stopReason).toBe('cancelled');
    expect(stopped.verifiedArchive[0].fromReference).toBe(true);
    expect(stopped.tiers.current.results[0].bond).toBe(events[0][0]);
  });


  it('普通关卡分别求两种站位的榜首，不要求己方冠位；差值与完整前排榜一致', async () => {
    const o = ordinary();
    const engine = engineFor(() => verified);
    const all = await jointSearch({ ...o, engine, splitSupport: false, topN: 100, targetRank: 100 });
    expect(all.preferred).toBeUndefined();
    expect(all.frontMinusBack).toBeUndefined();
    const rows = all.tiers.current.results;
    expect(rows).toHaveLength(56); // 七选二加七选三
    const f = rows.find(e => e.supFront).bond, b = rows.find(e => !e.supFront).bond;
    const r = await jointSearch({ ...o, engine });
    expect(r.preferred.ownGrand).toBeUndefined();
    expect(r.preferred.supportFront.tiers.current.results[0].bond).toBe(f);
    expect(r.preferred.supportBack.tiers.current.results[0].bond).toBe(b);
    expect(r.tiers.current.results[0].bond).toBe(Math.max(f, b));
    expect(r.frontMinusBack.current).toEqual({ observed: f - b, lower: f - b, upper: f - b });
    expect(r.stats.allTargetsProven).toBe(true);
  });

  it('普通关卡某侧高分尝试超时，最优差值仍覆盖该侧上界', async () => {
    const o = ordinary();
    const all = await jointSearch({ ...o, engine: engineFor(() => verified), topN: 100, targetRank: 100 });
    const rows = all.preferred.supportBack.tiers.current.results;
    const low = rows.find(e => e.bond < rows[0].bond);
    expect(low).toBeDefined();
    const engine = engineFor(req => {
      if (req.team.some(s => s?.support)) return verified;
      const ids = req.team.filter(Boolean).map(s => s.svtId).sort((a, b) => a - b);
      return 'B:' + ids.join(',') === low.key ? verified : { ok: true, status: 'timeout' };
    });
    const r = await jointSearch({ ...o, engine });
    const f = all.preferred.supportFront.tiers.current.results[0].bond;
    expect(r.frontMinusBack.current).toEqual({ observed: f - low.bond, lower: f - rows[0].bond, upper: f - low.bond });
    expect(r.stats.allTargetsProven).toBe(false);
  });

  it('普通关卡指定助战后排时不虚构前排分数，也不阻止合法站位完成证明', async () => {
    const r = await jointSearch({ ...ordinary({ supportRow: 'back' }), engine: engineFor(() => verified) });
    expect(r.preferred.supportFront.initialUpper).toBeNull();
    expect(r.preferred.supportFront.tiers.current.results).toEqual([]);
    expect(r.preferred.supportBack.tiers.current.rankBounds[0].proven).toBe(true);
    expect(r.frontMinusBack.current).toBeNull();
    expect(r.stats.allTargetsProven).toBe(true);
  });

  it('普通关卡某侧快筛未通过时不虚构差值，未决上界保留', async () => {
    const engine = engineFor(req => req.team.some(s => s?.support) ? verified : { ok: true, status: 'notFound' });
    const r = await jointSearch({ ...ordinary(), engine });
    expect(r.preferred.supportBack.tiers.current.remainingUpper).toBeGreaterThan(0);
    expect(r.frontMinusBack.current).toBeNull();
    expect(r.stats.allTargetsProven).toBe(false);
  });

  it('晚到的成功不能进入检查点或最终榜单，在途上界仍保留', async () => {
    let now = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    let checkpoint;
    try {
      const engine = engineFor(() => {
        now = 61000; // 模拟定时器来不及执行，结果先到达回调
        return verified;
      });
      const final = await jointSearch({ ...fixture(), engine, checkpointMs: 30000,
        onProgress: (snapshot, atCheckpoint) => { if (atCheckpoint) checkpoint = snapshot; } });
      for (const result of [checkpoint, final]) {
        expect(result.tiers.current.results).toEqual([]);
        expect(result.tiers.current.proven).toBe(false);
        expect(result.tiers.current.remainingUpper).toBeGreaterThan(0);
        expect(result.stats.completedVerifies).toBe(0);
      }
    } finally {
      clock.mockRestore();
    }
  });

  it('慢请求未返回时其他进程继续领任务，乱序完成仍与穷举一致', async () => {
    const { account, rules } = makeCase(7);
    const oracle = fakeEngine(rules);
    let dispatched = 0, beforeFirst = 0, firstReturned = false;
    // 三个工作进程。挂起第一项，只有空闲进程继续领取第四项才放行。
    // 一次事件循环不能稳定模拟慢请求。若调度必须等整批结束，超时放行后原断言仍会失败。
    let release;
    const fourth = new Promise(resolve => { release = resolve; });
    const engine = engineFor(async (req) => {
      const id = ++dispatched;
      if (id === 1) {
        const guard = setTimeout(release, 3000);
        try { await fourth; } finally { clearTimeout(guard); }
        firstReturned = true;
      } else if (!firstReturned) {
        beforeFirst++;
        if (id === 4) release();
      }
      if (id % 512 === 0) await yieldToLoop();
      return oracle.request(req);
    });
    const res = await jointSearch({ data, account, engine, questId: QUEST, mysticCodes: MCS, topN: 4 });
    expect(beforeFirst).toBeGreaterThan(2);
    const expected = bruteForce(account, rules, 4);
    for (const t of TIERS) {
      expect(res.tiers[t].results.map((e) => e.bond)).toEqual(expected.lists[t].map((e) => e.bond));
    }
  }, 120000);

  it('只有低档可过时仍能找到，并原样保留到较高预算档', async () => {
    const o = fixture();
    // 不允许用高档失败排除较低档。只在实际配置且助战使用开局 NP 时通过。
    const engine = engineFor((req) => {
      const own = req.team.filter((s) => s && !s.support);
      const ok = own.every((s) => s.appendLvs[0] === 0) && req.team.some((s) => s?.support && s.bondCeNp50);
      return ok ? verified : { ok: true, status: 'notFound', kind: 'screenOnly' };
    });
    const res = await jointSearch({ ...o, engine });
    expect(res.tiers.current.results).toHaveLength(3);
    for (const t of TIERS) {
      expect(res.tiers[t].results.map((e) => e.bond)).toEqual(res.tiers.current.results.map((e) => e.bond));
      expect(res.tiers[t].results.every((e) => e.lowestTier === 'current' && !e.training.length)).toBe(true);
    }
  }, 90000);

  it('不把重放失败、部分计划或超时计入榜单，未决总数独立于十项展示限制', async () => {
    let n = 0;
    const engine = engineFor(() => [
      { ...verified, replayVerified: false },
      { ...verified, waves: 2 },
      { ok: true, status: 'timeout' },
      { ok: true, status: 'notFound', kind: 'screenOnly' },
    ][n++ % 4]);
    const res = await jointSearch({ ...fixture(), engine, tiers: ['current'] });
    const t = res.tiers.current;
    expect(t.results).toEqual([]);
    expect(t.proven).toBe(false);
    expect(t.unverifiedCount).toBeGreaterThan(10);
    expect(t.unverifiedAbove).toHaveLength(10);
    expect(t.remainingUpper).toBeGreaterThanOrEqual(t.unverifiedAbove[0].bond);
  }, 90000);

  it('已展开但超时的高分前排仍限制榜首证明', async () => {
    const o = fixture();
    const all = await jointSearch({ ...o, tiers: ['current'], engine: engineFor(() => verified) });
    const best = all.tiers.current.results[0].bond;
    // 只允许一个与最高分不同的较低分前排通过，其他结果一律超时。
    const candidates = await jointSearch({ ...o, tiers: ['current'], topN: 100, engine: engineFor(() => verified) });
    const low = candidates.tiers.current.results.find((e) => e.bond < best);
    expect(low).toBeDefined();
    const engine = engineFor((req) => {
      const ids = req.team.filter((s) => s && !s.support).map((s) => s.svtId).sort((a, b) => a - b);
      const key = (req.team.some((s) => s?.support) ? 'F:' : 'B:') + ids.join(',');
      return key === low.key ? verified : { ok: true, status: 'timeout' };
    });
    const res = await jointSearch({ ...o, engine, tiers: ['current'], topN: 1 });
    const t = res.tiers.current;
    expect(t.results[0].bond).toBe(low.bond);
    expect(t.rankBounds[0].upper).toBeGreaterThanOrEqual(best);
    expect(t.rankBounds[0].gap).toBe(t.rankBounds[0].upper - low.bond);
    expect(t.rankBounds[0].proven).toBe(false);
    expect(t.proven).toBe(false);
  }, 90000);

  // 2026-12-07：前排锁满时只给前排试伤；同前排的不同后排先重放已证明的打法。
  it('前排锁满时只探测锁定的前排，不探测上不了前排的助战',async()=>{
    const o=handFixture(),probes=[];
    const front=[1,2,3].map(i=>o.locks.ownSlots[i]);
    const engine=engineFor(q=>q.mode==='proveHands'?handPass:{ok:true,status:'notFound'});
    const request=engine.request;
    engine.request=async q=>{if(q.mode==='probe')probes.push(q.team);return request(q);};
    const r=await jointSearch({...o,engine});
    const single=probes.filter(t=>t.length===1);
    expect(single.map(t=>t[0].svtId).sort()).toEqual([...front].sort());
    expect(single.some(t=>t[0].support)).toBe(false);
    expect(r.stats.proof.probes).toEqual({supports:0,own:3,skippedOwn:2});
    expect(r.tiers.current.results).toHaveLength(1);
    // 前排有空位时照旧探测全部己方从者
    const open=handFixture();delete open.locks.ownSlots[1];
    const all=await jointSearch({...open,engine:engineFor(q=>q.mode==='proveHands'?handPass:{ok:true,status:'notFound'})});
    expect(all.stats.proof.probes.own).toBe(5);
    expect(all.stats.proof.probes.skippedOwn).toBe(0);
  });
  function rearVariants(replay){
    const o=handFixture(),modes=[],replayed=[];
    delete o.locks.ownSlots[4];delete o.locks.ownSlots[5];
    let n=0;
    const engine={workers:[{}],rearTeam:true,async request(q){
      modes.push(q.mode);
      if(q.mode==='rearCatalog')return {ok:true,allRear:true};
      if(q.mode==='probe')return {ok:true,damage:1};
      if(q.mode==='proveHands')return {...handPass,strategy:{branches:[],proof:++n}};
      if(q.mode==='replayHands'){replayed.push(q);return replay(q);}
      return {ok:true,status:'notFound'};
    }};
    return {o,engine,modes,replayed,input:{...o,engine,settings:{...o.settings,rankMode:'six'},topN:2,targetRank:2}};
  }
  it('固定前排模型合并所有后排，完整六人榜仍分别保留',async()=>{
    const run=async rankMode=>{
      const {input,engine}=rearVariants(q=>({...handPass,strategy:q.strategy}));
      const original=engine.request;
      engine.request=q=>q.mode==='rearCatalog'?{ok:true,frontOnly:true,questMechanics:{fieldAi:true}}:original(q);
      return jointSearch({...input,settings:{...input.settings,rankMode}});
    };
    const party=await run('party'),six=await run('six');
    expect(party.stats.proof.collapseRear).toBe(true);
    expect(six.stats.proof.collapseRear).toBe(false);
    expect(six.tiers.current.results).toHaveLength(2);
    expect(party.tiers.current.results[0].bond).toBe(six.tiers.current.results[0].bond);
  });
  it('同前排的其他后排先重放已证明的打法，重放通过就不再从头证明',async()=>{
    const {input,modes,replayed}=rearVariants(q=>({...handPass,strategy:q.strategy}));
    const r=await jointSearch(input);
    const t=r.tiers.current;
    expect(t.results).toHaveLength(2);
    expect(r.verifiedArchive.map(e=>e.archiveId)).toEqual(expect.arrayContaining(t.results.map(e=>e.archiveId)));
    expect(new Set(t.results.map(x=>x.key)).size).toBe(2);
    expect(t.rankBounds.every(x=>x.npProven)).toBe(true);
    expect(modes.filter(m=>m==='proveHands')).toHaveLength(1);
    expect(replayed.length).toBeGreaterThan(0);
    // 重放用的是第一次证明出的那套打法，并带着新后排的完整输入
    expect(replayed.every(q=>q.strategy.proof===1)).toBe(true);
    expect(new Set(replayed.map(q=>JSON.stringify(q.team.slice(3)))).size).toBe(replayed.length);
    expect(r.stats.proof.replayPasses).toBe(replayed.length);
    expect(t.results.every(x=>x.verification.kind==='byHand')).toBe(true);
  });
  it('引擎传回打法副本时仍共用同一份：不重复重放，结果和存档只存一份打法',async()=>{
    const {input,modes,replayed}=rearVariants(q=>({...handPass,strategy:structuredClone(q.strategy)}));
    const r=await jointSearch(input);
    const t=r.tiers.current;
    expect(t.results).toHaveLength(2);
    expect(modes.filter(m=>m==='proveHands')).toHaveLength(1);
    // 每个后排组合最多重放一次同一套打法
    const perTeam=new Map();
    for(const q of replayed){const k=JSON.stringify(q.team);perTeam.set(k,(perTeam.get(k)??0)+1);}
    expect([...perTeam.values()].every(n=>n===1)).toBe(true);
    const shared=new Set([...t.results,...(r.verifiedArchive??[])].map(e=>e.verification.strategy));
    expect(shared.size).toBe(1);
  });
  it('重放失败（牌库不符、覆盖率不足或未复核）时照常从头证明',async()=>{
    for(const fail of [
      {ok:false,status:'unknown',error:'FormatException: 牌库与策略不符'},
      {...handPass,coveragePercent:50,coverageFraction:['1','2']},
      {...handPass,replayVerified:false},
    ]){
      const {input,modes,replayed}=rearVariants(()=>fail);
      const r=await jointSearch(input);
      const t=r.tiers.current;
      expect(t.results).toHaveLength(2);
      expect(t.rankBounds.every(x=>x.npProven)).toBe(true);
      expect(replayed.length).toBeGreaterThan(0);
      expect(modes.filter(m=>m==='proveHands').length).toBe(replayed.length+1);
      expect(r.stats.proof.replayPasses??0).toBe(0);
    }
  });
  it('只锁一个前排时，同一前排三骑的其他后排也先重放',async()=>{
    const o=handFixture(),modes=[],front=[];
    const [a,b,c]=[1,2,3].map(i=>o.locks.ownSlots[i]);
    for(const i of [2,3,4,5])delete o.locks.ownSlots[i];
    const winner=JSON.stringify([a,b,c].sort());
    const frontOf=q=>JSON.stringify(q.team.slice(0,3).map(s=>s?.svtId).sort());
    const engine={workers:[{}],rearTeam:true,async request(q){
      modes.push(q.mode);
      if(q.mode==='rearCatalog')return {ok:true,allRear:true};
      if(q.mode==='probe')return {ok:true,damage:1};
      if(q.mode==='proveHands'){
        if(frontOf(q)!==winner)return {ok:true,status:'exhausted',proofModel:'hands-v1'};
        front.push(q.team.slice(0,3).map(s=>s.svtId));
        return {...handPass,strategy:{branches:[]}};
      }
      if(q.mode==='replayHands')return {...handPass,strategy:q.strategy};
      return {ok:true,status:'notFound'};
    }};
    const r=await jointSearch({...o,engine,settings:{...o.settings,rankMode:'six'},topN:2,targetRank:2});
    const t=r.tiers.current;
    expect(t.results).toHaveLength(2);
    // 前排 a、b、c 只完整证明一次，第二名靠重放
    expect(front).toHaveLength(1);
    expect(r.stats.proof.replayPasses).toBeGreaterThan(0);
    expect(t.rankBounds.every(x=>x.npProven)).toBe(true);
  });
});
