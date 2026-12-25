// 锁定礼装（SPEC 第 10 节 2026-12-11）在新实战计算的一次运行里：
// ① 锁定的礼装没填突破次数和等级（或等级超过上限）就不开始；
// ② 找打法时，前排固定从者格锁的礼装、前排助战格锁的礼装照填的值用，锁了“不带”就不带。只有全自动时使用基准礼装。
import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { runPractical, ceForAtk, practicalSetup } from '../src/solver/practicalRun.js';
import { ceAtkTable } from '../src/solver/ceFloors.js';
import { combatForms } from '../src/solver/combatForms.js';

const tiny = { servants: [], quests: [{ id: 91, bond: 1000 }], ces: [{ id: 41, cn: '甲', cost: 1, r: 5 }] };
const nobody = { servants: {}, ces: {}, grands: [] };
const start = (cells) => runPractical({ data: tiny, account: nobody, s: { cells }, quest: { id: 91, phase: 1 }, engines: [] });

describe('开始前检查锁定礼装填好了没有', () => {
  it('己方格锁了礼装、没填突破次数：不开始，说明是哪一格', async () => {
    await expect(start([{ kind: 'own', id: 1, ces: [41, null] }])).rejects.toThrow('第 1 格锁定的礼装 甲：请填突破次数');
  });
  it('等级超过这个突破次数的上限：不开始', async () => {
    await expect(start([null, { kind: 'ownAny', ces: [41, null], ceStats: [{ limitCount: 2, lv: 70 }, null] }]))
      .rejects.toThrow('第 2 格锁定的礼装 甲：等级高于这个突破次数的上限（最高 Lv.60）');
  });
  it('助战格锁了礼装、没填等级：不开始', async () => {
    await expect(start([null, null, null, { kind: 'support', ces: [41, null], ceStats: [{ limitCount: 4 }, null] }])).rejects.toThrow('第 4 格锁定的礼装 甲：请填等级');
  });
});

const dataDir = process.env.KITSUNA_DATA || 'D:/dev/chaldea-data/dist';
const ready = fs.existsSync(dataDir + '/version.json') && fs.existsSync('public/data/data.json');
const data = ready ? JSON.parse(fs.readFileSync('public/data/data.json', 'utf8')) : null;
const QUEST = 94161108; // 南瓜本（不限职阶）
const own = (svtId) => ({ svtId, limitCount: 4, lv: 90, tdLv: 1, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000,
  cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null] });
const account = { kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {}, ces: {},
  servants: { 605300: own(605300), 106500: own(106500), 100100: own(100100) } };

describe.skipIf(!ready)('找打法时用锁定礼装', () => {
  it('程序选人时按真实单格采样，混合锁不退回基准，双人试伤不复用只有一份的礼装', () => {
    const ids=[605300,106500,100100];
    const item={kind:'ownAny',ces:[9308100,null],ceStats:[{limitCount:0,lv:20},null]};
    const equip={id:9308100,lv:20,limitBreak:false};
    const bench=ceForAtk(data,ceAtkTable(dataDir),2000).ce;
    const builds=(...cells)=>{
      const s={questCandidates:{[QUEST]:{mode:'custom',ids}},cells,
        borrowRosters:{ordinary:{base:'custom',ids:[],row:'back'}}};
      const st=practicalSetup({data,account,s,quest:{id:QUEST,phase:1},dataDir,waves:3,bondSettings:s});
      return ids.map(id=>st.searchBuild(id).ce);
    };
    expect(builds(item,item,item)).toEqual([equip,equip,equip]);
    expect(builds(null,null,null)).toEqual([bench,bench,bench]);
    // 三种单人读本样本可分别使用同一张；同时登场的搭档不能复制该副本。
    expect(builds(item,null,null)).toEqual([equip,equip,equip]);
    expect(builds(item,item,{...item,ceStats:[{limitCount:0,lv:1},null]})).toEqual([equip,equip,equip]);
    expect(builds({kind:'own',id:ids[0],ces:['auto',null]},item,item)).toEqual([undefined,equip,equip]);
    const s={questCandidates:{[QUEST]:{mode:'custom',ids}},cells:[item,null,null,null,null,null],
      borrowRosters:{ordinary:{base:'custom',ids:[],row:'back'}}};
    const st=practicalSetup({data,account,s,quest:{id:QUEST,phase:1},dataDir,waves:3,bondSettings:s});
    expect(st.samplePair(...ids).map(t=>t.ce)).toEqual([equip,undefined]);
    expect(builds(...ids.map(()=>({kind:'ownAny',ces:[null,null]})))).toEqual([undefined,undefined,undefined]);
  });
  it('前排固定从者格、前排助战格锁的礼装照填的值；锁了“不带”就不带；其他人不带虚拟礼装', async () => {
    const teams = new Map();
    // 假引擎：试伤一律给一面（读成单面本就停），记下每次交上来的队伍
    const e = { ask: async (req) => {
      if (req.mode !== 'probe') return { ok: false, error: '假引擎' };
      const t = req.team[0], k = t.svtId + (t.support ? '/借' : '');
      teams.set(k, [...(teams.get(k) ?? []), t]);
      return { ok: true, waves: [{}], profile: { faces: [] } };
    } };
    const s = {
      questCandidates: { [QUEST]: { mode: 'custom', ids: [605300, 106500, 100100] } },
      borrowRosters: { ordinary: { base: 'custom', ids: [2800100], row: 'front' } },
      cells: [
        { kind: 'own', id: 605300, ces: [9308100, null], ceStats: [{ limitCount: 2, lv: 50 }, null] },
        { kind: 'own', id: 106500, ces: [null, null] },
        { kind: 'support', ces: [9400340, null], ceStats: [{ limitCount: 4, lv: 100 }, null] },
        null, null, null,
      ],
    };
    const r = await runPractical({ data, account, s, quest: { id: QUEST, phase: 1 }, engines: [e], dataDir, seconds: 5, waves: 3, bondSettings: s, worker: {} });
    expect(r).toEqual({ singleWave: true });
    // 逐个确认每种形态的两档试伤。单独编号的助战只按不同战斗效果各试一档。
    const options = combatForms(dataDir, data);
    function check(id, expected, support = false) {
      const probes = teams.get(id + (support ? '/借' : ''));
      const seen = new Set();
      const looks = options(id, own(id), s, support).filter(row => !support || !seen.has(row.key) && seen.add(row.key));
      expect(looks.length).toBeGreaterThan(0);
      expect(probes.map(t => t.battleForm ?? t.limitCount ?? 4)).toEqual(
        looks.flatMap(row => Array(support ? 1 : 2).fill(row.battleForm)));
      for (const t of probes) {
        if (expected == null) expect(t).not.toHaveProperty('ce');
        else expect(t.ce).toEqual(expected);
      }
    }
    check(605300, { id: 9308100, lv: 50, limitBreak: false });
    check(106500, null);
    check(100100, null);
    check(2800100, { id: 9400340, lv: 100, limitBreak: true }, true);
  });
});
