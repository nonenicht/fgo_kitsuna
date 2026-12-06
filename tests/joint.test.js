// 联合搜索（src/solver/search.js）和暴力穷举对拍。战斗验证换成规则已知的假引擎，
// 检查分支定界、懒计算的上界、剪枝、培养档和停止条件不会漏掉羁绊更高的能过的队伍。
// 每个随机用例：随机挑几骑 Saber 和几种羁绊礼装（羁绊有高有低），随机生成“能过”的规则。
// 需要本机生成的 public/data/data.json（没有就跳过）。
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, buildInput, activeGrand } from '../src/core/input.js';
import { optimize } from '../src/core/optimizer.js';
import { applyAccount } from '../src/account/toplogin.js';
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
    return passes(rules, req) ? { ok: true, status: 'pass', kind: 'npOnly', plan: [] } : { ok: true, status: 'notFound', kind: 'screenOnly' };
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
