// “己方从者由程序选、礼装指定”的格子（SPEC 第 10 节 2026-12-07）在联合搜索里的对拍。
// 前排：这一格由前排里的哪一位站，搜索要逐一试；后排（按六人出击）：只有某些人站这一格才能通关，
// 搜索要在最优补全失败后去试别的人。羁绊排名必须和独立的暴力穷举完全一致，每条结果这一格都要满足条件。
// 需要本机生成的 public/data/data.json（没有就跳过）。
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, buildInput, activeGrand } from '../src/core/input.js';
import { optimize } from '../src/core/optimizer.js';
import { applyAccount } from '../src/account/toplogin.js';
import { jointSearch } from '../src/solver/search.js';
import { ceLevelCap } from '../src/solver/ceStats.js';

const DATA = new URL('../public/data/data.json', import.meta.url);
const hasData = existsSync(DATA);
const data = hasData ? JSON.parse(readFileSync(DATA, 'utf8')) : null;
const QUEST = 94145407; // 冠位研鑽戦〔セイバー〕Ⅶ
const GRAND = 105600;
const MCS = [{ id: 210, level: 10, name: 'A' }];

function rng(seed) {
  let x = seed * 2654435761 % 4294967296;
  return () => ((x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296);
}
const pick = (r, arr, n) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
};

function makeCase(seed) {
  const r = rng(seed + 100);
  const sabers = data.servants.filter((sv) => sv.traits.includes(100) && sv.id !== GRAND).map((sv) => sv.id);
  const own = [GRAND, ...pick(r, sabers, 6)];
  const bondCes = pick(r, data.ces.filter((c) => c.bond).map((c) => c.id), 5);
  const plain = data.ces.find((c) => !c.bond && c.r === 5).id; // 一张非羁绊礼装（例如万华镜这类）
  const sv = (id) => ({ svtId: id, userSvtId: id, lv: 90, limitCount: 4, tdLv: 1, skillLvs: [10, 10, 10],
    appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, grails: 0, cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null],
    inStorage: false, copies: 1, grand: id === GRAND ? '100' : null });
  const account = {
    v: 1, kind: 'kitsuna-account', region: 'JP', servants: Object.fromEntries(own.map((id) => [id, sv(id)])),
    ces: Object.fromEntries([...bondCes, plain].map((id, i) => [id, { count: 1, lv: 100, limitCount: i % 2 ? 4 : 0 }])),
    mysticCodes: { 210: 10 }, bond: {}, classBoards: {}, classStats: {}, classStatsEstimated: false, warnings: [],
    grands: [{ graph: 10001, key: '100', slot: 0, board: 10001, svtId: GRAND, userSvtId: GRAND, bondCeNp50: false }],
  };
  const X = r() < 0.5 ? plain : bondCes[0];
  // 前排规则：前排里有这几骑之一就能过；后排规则：站那一格的人在这个名单里才能过
  const frontNeed = pick(r, own, 3);
  const rearOk = new Set(pick(r, own, 3));
  return { account, X, frontNeed, rearOk };
}

const verified = { ok: true, status: 'pass', kind: 'npOnly', waves: 1, replayVerified: true, plan: [{ wave: 1, skills: [], nps: [0] }] };
function engine({ frontNeed, rearOk }, anyIndex, six) {
  const passes = (team) => team.slice(0, 3).some((x) => x && !x.support && frontNeed.includes(x.svtId)) &&
    (!six || anyIndex < 3 || rearOk.has(team[anyIndex]?.svtId));
  // 和实际使用一样按逐手证明：proveHands 给出“能过”或“穷尽也过不了”
  const handPass = { ok: true, status: 'pass', proofModel: 'hands-v1', strategy: { branches: [] }, replayVerified: true, coveragePercent: 100 };
  // 假引擎立刻回答，长时间的搜索会一直占着事件循环；隔一阵让出一次，测试框架的消息才不会超时
  let n = 0;
  return { workers: [{}], ...(six && { rearTeam: true }), async request(req) {
    if (++n % 200 === 0) await new Promise((r) => setImmediate(r));
    if (req.mode === 'rearCatalog') return { ok: true, allRear: true, questReadsRear: true, servants: [], ces: [], frontReaders: [], frontCeReaders: [],
      fieldReleases: [], questMechanics: {}, questDigest: 'q', fieldDigest: 'f' };
    if (req.mode === 'probe') return { ok: true, damage: req.team[0].svtId % 997 };
    if (req.mode === 'proveHands' || req.mode === 'certifyHands')
      return passes(req.team) ? handPass : { ok: true, status: 'exhausted', proofModel: 'hands-v1' };
    return passes(req.team) ? verified : { ok: true, status: 'notFound', kind: 'screenOnly' };
  } };
}

// 暴力穷举：所有合法前排；这一格由谁站（前排：前排里的每一位；后排：每一位可能的己方从者）逐一锁定后用羁绊优化器算，
// 能过关的取羁绊最高的一种，按前排身份排名
function brute(c, cells, anyIndex, six, topN) {
  const { account } = c;
  const s = { ...applyAccount({ ...structuredClone(DEFAULT_SETTINGS) }, account, data).settings, questId: QUEST, mode: 'team', topN: 1 };
  const quest = data.quests.find((q) => q.id === QUEST);
  const grandId = activeGrand(s, quest);
  const own = Object.keys(account.servants).map(Number);
  const X = cells[anyIndex].ces[0];
  const list = [];
  const fronts = [];
  for (let i = 0; i < own.length; i++) for (let j = i + 1; j < own.length; j++) {
    fronts.push({ P: [own[i], own[j]], supFront: true });
    for (let k = j + 1; k < own.length; k++) if ([own[i], own[j], own[k]].includes(grandId)) fronts.push({ P: [own[i], own[j], own[k]], supFront: false });
  }
  for (const f of fronts) {
    const base = [null, null, null, null, null, null];
    const supAt = (f.supFront ? [2, 1, 0] : [5, 4, 3]).find((i) => i !== anyIndex);
    base[supAt] = { kind: 'support', ces: ['auto', 'auto'] };
    const options = [];
    const put = (cells, ids) => {
      const out = cells.slice();
      for (const id of ids) { const i = [0, 1, 2].find((x) => !out[x]); if (i == null) return null; out[i] = { kind: 'own', id, ces: ['auto', 'auto'] }; }
      return out;
    };
    if (anyIndex < 3) {
      for (const w of f.P) {
        const cells2 = base.slice();
        cells2[anyIndex] = { kind: 'own', id: w, ces: [X, 'auto'] };
        const out = put(cells2, f.P.filter((x) => x !== w));
        if (out) options.push({ cells: out, wearer: w });
      }
    } else {
      for (const w of own.filter((x) => !f.P.includes(x))) {
        const cells2 = base.slice();
        cells2[anyIndex] = { kind: 'own', id: w, ces: [X, 'auto'] };
        const out = put(cells2, f.P);
        if (out) options.push({ cells: out, wearer: w });
      }
    }
    let best = null;
    for (const o of options) {
      if (!f.P.some((id) => c.frontNeed.includes(id))) continue;
      if (six && anyIndex >= 3 && !c.rearOk.has(o.wearer)) continue;
      const b = buildInput(data, { ...s, cells: o.cells }, null);
      if (b.error) continue;
      const res = optimize(b.inp).results[0];
      if (res && (!best || res.score > best)) best = res.score;
    }
    if (best != null) list.push({ bond: best, key: `${f.supFront ? 'F' : 'B'}:${[...f.P].sort((a, b) => a - b).join(',')}` });
  }
  return list.sort((a, b) => b.bond - a.bond).slice(0, topN);
}

describe.skipIf(!hasData)('程序选从者、礼装指定的格子：联合搜索和暴力穷举对拍', () => {
  for (const [name, anyIndex, six] of [['前排第 2 格', 1, false], ['后排第 2 格（六人出击）', 4, true]]) {
    for (let seed = 1; seed <= Number(process.env.ANY_SEEDS ?? 5); seed++) {
      it(`${name} #${seed}`, async () => {
        const c = makeCase(seed);
        const cells = [null, null, null, null, null, null];
        cells[anyIndex] = { kind: 'ownAny', ces: [c.X, null] };
        const topN = 3;
        const res = await jointSearch({ data, account: c.account, questId: QUEST, engine: engine(c, anyIndex, six), mysticCodes: MCS,
          // 和实际使用一样开逐手证明：同一前排的其他补全（后排“谁站这一格”）只在证明模式下展开
          topN, tiers: ['current'], budgetMs: 5 * 60 * 1000, settings: { cells }, round1: { supports: 2, mcs: 1 }, proveHands: true, targetScope: 'global' });
        const bf = brute(c, cells, anyIndex, six, topN);
        expect(res.tiers.current.results.map((e) => e.bond)).toEqual(bf.map((e) => e.bond));
        for (const e of res.tiers.current.results) {
          expect(e.layout[anyIndex].kind).toBe('own');
          expect(e.layout[anyIndex].ces[0]).toBe(c.X);
          if (six && anyIndex >= 3) expect(c.rearOk.has(e.layout[anyIndex].id)).toBe(true);
        }
      }, 300000);
    }
  }
});

// 锁定礼装填了突破和等级（SPEC 第 10 节 2026-12-11）：这一格用锁定副本，占用账号里唯一的那张，羁绊按填的满不满破。
// 填的和账号那张一样时，排名和原来的暴力穷举一致。
describe.skipIf(!hasData)('程序选从者的格子：锁定礼装填了突破和等级', () => {
  it('前排第 2 格：和暴力穷举一致，这一格是锁定副本，别的格子不再戴这张', async () => {
    const c = makeCase(1), anyIndex = 1;
    const have = c.account.ces[c.X];
    const st = { limitCount: have.limitCount, lv: Math.min(have.lv, ceLevelCap(data, c.X, have.limitCount)) };
    const cells = [null, null, null, null, null, null];
    cells[anyIndex] = { kind: 'ownAny', ces: [c.X, null], ceStats: [st, null] };
    const res = await jointSearch({ data, account: c.account, questId: QUEST, engine: engine(c, anyIndex, false), mysticCodes: MCS,
      topN: 3, tiers: ['current'], budgetMs: 5 * 60 * 1000, settings: { cells }, round1: { supports: 2, mcs: 1 }, proveHands: true, targetScope: 'global' });
    const bf = brute(c, cells, anyIndex, false, 3);
    expect(res.tiers.current.results.map((e) => e.bond)).toEqual(bf.map((e) => e.bond));
    for (const e of res.tiers.current.results) {
      expect(e.layout[anyIndex].ces[0]).toBe(c.X);
      expect(e.layout[anyIndex].ceBuilds[0]).toEqual({ id: c.X, ...st, limitBreak: st.limitCount >= 4, locked: true });
      expect(e.layout.filter((x) => x?.kind === 'own' && x.ces.includes(c.X)).length).toBe(1);
    }
  }, 300000);
});

describe.skipIf(!hasData)('固定前排投影与完整六格枚举对照',()=>{
  for(const index of [1,4])it('锁定礼装但不锁从者，槽位 '+(index+1),async()=>{
    const c=makeCase(2),cells=Array(6).fill(null);
    cells[index]={kind:'ownAny',ces:[c.X,null]};
    async function run(frontOnly){
      const e=engine(c,index,false),send=e.request;
      e.rearTeam=true;
      e.request=q=>q.mode==='rearCatalog'?{ok:true,frontOnly,allRear:!frontOnly,questMechanics:{fieldAi:true}}:send(q);
      return jointSearch({data,account:c.account,questId:QUEST,engine:e,mysticCodes:MCS,
        topN:3,targetRank:3,tiers:['current'],budgetMs:180000,settings:{cells,rankMode:'party'},
        round1:{supports:2,mcs:1},proveHands:true,targetScope:'global'});
    }
    const full=await run(false),projected=await run(true);
    expect(projected.stats.proof.collapseRear).toBe(true);
    const scores=r=>r.tiers.current.results.map(x=>x.bond);
    expect(scores(projected)).toEqual(scores(full));
    expect(scores(projected).length).toBeGreaterThan(0);
    expect(projected.tiers.current.rankBounds.map(b=>b.npProven)).toEqual(full.tiers.current.rankBounds.map(b=>b.npProven));
    for(const row of projected.tiers.current.results)expect(row.layout[index].ces[0]).toBe(c.X);
  },400000);
});

