import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { shareBondBounds } from '../src/solver/bondSymmetry.js';
import { jointSearch } from '../src/solver/search.js';
import { bondRace, bondUpper, referenceBond, SUPPORT_BASE } from '../src/solver/verifiedBond.js';
import { practicalEntry } from '../src/solver/practicalEntries.js';
import { rearAlternatives } from '../src/solver/rearSwaps.js';

const quest = { id: 91, phase: 1 };
const own = [1, 2, 3, 4, 5, 6];
const build = svtId => ({
  svtId, lv: 90, limitCount: 4, tdLv: 1, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0],
  atkFou: 1000, hpFou: 1000, cardStrengthens: [0, 0, 0, 0, 0], commandCodes: Array(5).fill(null),
});
const account = {
  servants: Object.fromEntries(own.map(id => [id, build(id)])),
  ces: {}, bond: { 5: { rank: 15, max: 15 } }, grands: [], classBoards: {}, mysticCodes: {},
};
const data = {
  servants: [...own, 7].map(id => ({ id, cost: 2, r: 5, traits: [], forms: [{ t: [], appearances: [{ lc: 4 }] }] })),
  ces: [], wars: { 8: { ev: 42 }, 9: {} }, quests: [{ id: 91, w: 8, bond: 1000 }, { id: 92, w: 9, bond: 1000 }],
  eventBond: { 42: {
    1: { self: 500, party: 0 }, 4: { self: 300, party: 0 },
    5: { self: 500, party: 250 }, 7: { self: 1000, party: 1000 },
  } },
};
const args = { data, account, quest, options: {}, build };
const route = {
  ok: true, level: 'np', candidate: true,
  turns: [{ skills: [], attack: { target: 0, cards: [{ svt: 0, np: true }] } }],
  waves: [{ level: 'np', cards: [] }],
};
const pass = async () => ({ ok: true, plan: { ...route, proof: 'cards-v2', fixedWeakHand: true } });
const active = () => false;
const singleWaveEngine = { async request(req) {
  if (req.mode === 'probe') return { ok: true, damage: 1 };
  return { ok: true, status: 'pass', kind: 'npOnly', waves: 1, replayVerified: true,
    plan: [{ wave: 1, skills: [], nps: [0] }] };
} };

async function workerUpper({ data, account, quest, settings, supports, frontForms }, ids) {
  const dataFile = join(tmpdir(), 'kitsuna-' + randomUUID() + '.json');
  await writeFile(dataFile, JSON.stringify(data), { flag: 'wx' });
  let worker;
  try {
    worker = new Worker(new URL('../src/solver/practicalBondWorker.js', import.meta.url),
      { workerData: { dataFile, quest, settings, account, supports, frontForms } });
    await once(worker, 'message');
    worker.postMessage({ id: 1, ids });
    const [reply] = await once(worker, 'message');
    return reply.upper;
  } finally {
    await worker?.terminate();
    await unlink(dataFile);
  }
}

function byAscension() {
  const d = structuredClone(data);
  d.eventBond[42][1].limits = [0, 1, 2];
  d.servants[0].forms = [[0, 1, 2], [3, 4]].map(group => ({ t: [], appearances: group.map(lc => ({ lc })) }));
  return d;
}

describe('活动羁绊与实战搜索', () => {
  it('单面本只有每个形态的自身和全队加成都一样时才共用前排上界', async () => {
    const servants = Object.fromEntries(own.map(id => [id, { id, cost: 2, b15: 0, forms: [{ t: [] }, { t: [] }] }]));
    servants[1].eventSelf = 500;
    servants[2].eventParty = 500;
    servants[3].forms[0].eventSelf = 500;
    servants[4].forms[1].eventSelf = 500;
    const calls = [];
    const solve = shareBondBounds({ mode: 'team', servants, forced: [], ownAuto: [], supAuto: [] },
      async ([id]) => { calls.push(id); return null; });
    for (const id of own) await solve([id], true);
    expect(calls).toEqual([1, 2, 3, 4, 5]);
  });

  it('单面本独立计算两关的初始上界、实战榜首和证明分数', async () => {
    for (const [questId, score] of [[91, 7860], [92, 5750]]) {
      const r = await jointSearch({ data, account, questId, engine: singleWaveEngine, tiers: ['current'], topN: 1, mysticCodes: [] });
      expect(r.initialUpper).toBe(score);
      expect(r.tiers.current.results[0]).toMatchObject({ bond: score, scoreDetails: { total: score } });
      expect(r.tiers.current.rankBounds[0]).toMatchObject({ upper: score, proven: true });
    }
  });

  it('后排绊 15 满绊从者仍提供全队加成，借来的助战不提供', () => {
    const guest = SUPPORT_BASE + 7;
    const ids = [1, 4, guest];
    const opts = { ...args, supports: { [guest]: { ...build(7), ce: 'auto' } } };
    const race = bondRace(opts);
    const top = race.bestFront(ids, guest);
    // 前排 1240 × (2 + 1.8)，后排 1040 × 1.5 × 2，5 号自身得 0。
    expect(top.score).toBe(7832);
    expect(top.scoreDetails.rows).toHaveLength(5);
    expect(top.scoreDetails.rows.find(x => x.id === 5)).toMatchObject({ row: 'back', bond: 0 });
    expect(bondUpper(opts).upper(ids)).toBe(top.score);
    expect(race.layoutJobs(ids, route, null, ids.map(build)).jobs[0].result.score).toBe(top.score);
  });

  it('前排锁实际出击形态，后排可换成能按原下标复算，借同名助战不锁己方后排', async () => {
    const d = byAscension();
    const ids = [1, 2, 4];
    for (const [battleForm, form, score] of [[2, 0, 7860], [4, 1, 7260]]) {
      const opts = { ...args, data: d, build: id => ({ ...build(id), ...(id === 1 && { battleForm }) }) };
      const race = bondRace(opts);
      expect(bondUpper(opts).upper(ids)).toBe(score);
      expect(referenceBond({ ...opts, ids, variants: [Array(6).fill(null)] }).score).toBe(score);
      await race.accept(ids, route, null, pass, active, ids.map(opts.build));
      const entry = race.report().board[0];
      expect(entry.score).toBe(score);
      expect(entry.layout.find(c => c?.id === 1).form).toBe(form);
      expect(rearAlternatives({ ...opts, entry }).bond).toBe(score);
    }
    const borrowed = bondRace({ ...args, data: d, supports: { 1: build(1) } }).bestFront(ids, 1);
    expect(borrowed.score).toBe(7732);
    expect(borrowed.layout.slice(3).find(c => c?.id === 1).form).toBe(0);
  });

  it('后台上界和指定从者榜都按实际再临、商店解锁与其余从者分数计算', async () => {
    const d = byAscension();
    d.eventBond[42][1].shop = 200;
    d.eventBond[42][1].shopSlots = [1];
    const ids = [1, 2, 4], settings = { mode: 'target', targetId: 1, eventBondChoices: { 42: [1] } };
    const frontForms = { 1: { battleForm: 2, limitCount: 4 } };
    const opts = { ...args, data: d, settings, build: id => ({ ...build(id), ...frontForms[id] }) };
    const race = bondRace(opts);
    await race.accept(ids, route, null, pass, active, ids.map(opts.build));
    const score = 2640 * 1e7 + 5460;
    expect(race.report().best).toMatchObject({ score, bond: 2640, scoreDetails: { total: 8100 } });
    expect(await workerUpper({ ...opts, frontForms }, ids)).toBe(score);
  });

  it('参考分、剪枝、实际编成和手动核验按同一分数排榜', async () => {
    const ids = [1, 2, 3], better = [1, 2, 4];
    const floor = referenceBond({ ...args, ids, variants: [Array(6).fill(null)] }).score;
    expect(floor).toBe(7800);
    const race = bondRace({ ...args, floor, boardSize: 1 });
    expect(race.beaten(ids)).toBe(true);
    expect(race.beaten(better)).toBe(false);
    const fail = async () => ({ ok: true, plan: { ok: false, fixedWeakHand: true, kind: 'damage' } });
    await race.accept(better, route, null, fail, active, better.map(build));
    expect(race.report().backup[0]).toMatchObject({ kind: 'layoutsFailed', score: 7860 });
    const res = await race.recheck(better, route, null, pass, active, better.map(build));
    expect(res.ok).toBe(true);
    expect(race.report().board[0]).toMatchObject({ rank: 1, score: 7860, upper: 7860, scoreDetails: { total: 7860 } });
    expect(practicalEntry({ ...args, win: res.win })).toMatchObject({ score: 7860, bond: 7860 });
    expect(race.beaten([1, 2, 4])).toBe(false);
    expect(race.beaten([1, 3, 6])).toBe(true);
  });
});

describe('同期羁绊与实战搜索', () => {
  const campaign = { id: 61, name: '纪念活动', from: 1000, to: 1100, rate: 500, group: 4, quests: [{ questId: 0 }] };

  it('无主活动时按同期加成优化指定从者，助战前排的后台上界能越过参考分', async () => {
    const ids = [1, 2, 6];
    const d = { ...data, bondCampaigns: [{ ...campaign, ids: [6] }] };
    const settings = { mode: 'target', targetId: 6, bondAsOf: 1000 };
    const opts = { ...args, data: d, quest: { id: 92, phase: 1 }, settings, supports: { 2: { ...build(2), ce: 'auto' } } };
    // 5 号在后排提供绊 15 的 25%。6 号另有 50%，助战前排时本人 1240 × 1.75，
    // 高于助战后排的 1200 × 1.75，即使全队总分从 6350 降到 6320 也应排在前面。
    const front = 2170 * 1e7 + 4150, back = 2100 * 1e7 + 4250;
    const ref = referenceBond({ ...opts, ids, variants: [Array(6).fill(null)] });
    expect(ref).toMatchObject({ score: back, scoreDetails: { total: 6350 } });
    const bounds = [];
    const race = bondRace({ ...opts, floor: ref.score, upperAsync: async team => {
      const score = await workerUpper(opts, team);
      bounds.push(score);
      return score;
    } });
    await race.ensure(ids);
    expect(bounds).toEqual([front]);
    expect(race.beaten(ids)).toBe(false);
    expect(race.upperNow(ids)).toBe(front);
    expect(bondUpper({ ...opts, scope: 'back' }).upper(ids)).toBe(back);
    expect(bondUpper({ ...opts, settings: { ...settings, bondAsOf: 999 } }).upper(ids)).toBe(1550 * 1e7 + 4150);
    await race.accept(ids, route, null, pass, active, ids.map(build));
    const top = race.report().best;
    expect(top).toMatchObject({ support: 2, score: front, bond: 2170, scoreDetails: { total: 6320 } });
    expect(top.scoreDetails.rows.find(r => r.id === 6)).toMatchObject({ row: 'front', eventSelf: 500, bond: 2170 });
    // 同一份同期加成给后排的目标也生效，但不够超过参考分。
    const rear = [1, 2, 3];
    expect(race.bestFront(rear, 2).scoreDetails.rows.find(r => r.id === 6)).toMatchObject({ row: 'back', bond: 1820 });
    await race.ensure(rear);
    expect(race.beaten(rear)).toBe(true);
  });

  it('单面本主活动与同期加成同组取高、不同组叠加，关卡结束后只用主活动', async () => {
    const d = structuredClone(data);
    d.quests[0].c = 1000;
    d.eventBond[42][1].maxGroups = { 4: { '*': 500 } };
    d.bondCampaigns = [
      { ...campaign, ids: [1], rate: 700 },
      { ...campaign, ids: [1], id: 62, group: 5, rate: 100 },
    ];
    // 1 号在前排。自身从 50% 提高到 max(50%,70%)+10%，全队增加 1200 × 30%。
    for (const [bondAsOf, eventSelf, score] of [[1000, 800, 8220], [1001, 500, 7860]]) {
      const settings = { bondAsOf };
      const r = await jointSearch({ data: d, account, questId: quest.id, settings,
        engine: singleWaveEngine, tiers: ['current'], topN: 1, mysticCodes: [] });
      expect(r.initialUpper).toBe(score);
      expect(r.tiers.current.rankBounds[0]).toMatchObject({ upper: score, proven: true });
      const winner = r.tiers.current.results[0];
      expect(winner).toMatchObject({ bond: score, scoreDetails: { total: score } });
      expect(winner.scoreDetails.rows.find(x => x.id === 1)).toMatchObject({ eventSelf, row: 'front' });
      expect(bondUpper({ ...args, data: d, settings }).upper([1, 2, 4])).toBe(score);
    }
  });
});
