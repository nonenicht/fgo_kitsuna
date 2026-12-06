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
import { jointSearch } from '../src/solver/search.js';
import { TIERS } from '../src/solver/tiers.js';

const DATA = new URL('../public/data/data.json', import.meta.url);
const hasData = existsSync(DATA);
const data = hasData ? JSON.parse(readFileSync(DATA, 'utf8')) : null;
const QUEST = 94145407; // 冠位研鑽戦〔セイバー〕Ⅶ
const GRAND = 105600;
const MCS = [{ id: 210, level: 10, name: 'A' }, { id: 20, level: 10, name: 'B' }, { id: 1, level: 10, name: 'C' }];
const TIER_LV = { current: null, t1: 90, t1x: 100, high: 120 };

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
function bruteForce(account, rules, topN) {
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
      const team = f.P.map((id) => ({ svtId: id, lv: Math.max(TIER_LV[t] ?? 0, account.servants[id].lv) }));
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
      const res = await jointSearch({
        data, account, questId: QUEST, engine: fakeEngine(rules), mysticCodes: MCS, topN, budgetMs: 10 * 60 * 1000,
        round1: { supports: 2, mcs: 1 },
      });
      const bf = bruteForce(account, rules, topN);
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
      expect(cursors).toEqual([undefined,{step:2}]);
      const bound=r.tiers.current.rankBounds[0];
      if(outcome==='pass'){
        expect(r.stats.stopReason).toBe('proven');
        expect(r.tiers.current.results[0].supFront).toBe(true);
      }else{
        expect(bound.gap).toBeGreaterThan(0);
        expect(r.stats.goalProven).toBe(false);
        expect(bound.npGap).toBe(outcome==='exhausted'?0:bound.gap);
        expect(r.stats.stopReason).toBe(outcome==='exhausted'?'npProven':'exhausted');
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
      const entry = result.tiers.high.results[0];
      expect(entry.lowestTier).toBe('high');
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

  it('逐面队列先尝试评分最高的礼装和当前培养档',async()=>{
    const {input,seen}=waveFixture(()=>handPass);
    const mysticCodes=[{id:91,level:1,effects:[]},{id:92,level:1,effects:[{key:'upAtk:',value:500,offense:true}]}];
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
    const r=await jointSearch({...o,tiers:['current','t1'],engine});
    for(const tier of ['current','t1']){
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
    const engine = engineFor(async (req) => {
      const id = ++dispatched;
      if (id === 1) {
        await yieldToLoop();
        firstReturned = true;
      } else if (!firstReturned) beforeFirst++;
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
});
