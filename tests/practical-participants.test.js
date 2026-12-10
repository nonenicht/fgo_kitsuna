// 新实战计算的人数检查（2026-12-11 修）：
// ① 己方只选两位、再借一位单独编号的助战放前排，也能组成一队，不能在助战名单出来前就报“不到 3 位”；
// ② 面数不知道、默认的第一层一个能上场的都没有、助战又限后排时，先读关卡有几面：单面本就退回原来的搜索。
// 要本机的 Chaldea 数据（读礼装攻击力、御主礼装）和网页数据，没有就跳过。引擎用假的应答。
import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { runPractical } from '../src/solver/practicalRun.js';

const dataDir = process.env.KITSUNA_DATA || 'D:/dev/chaldea-data/dist';
const ready = fs.existsSync(dataDir + '/version.json') && fs.existsSync('public/data/data.json');
const data = ready ? JSON.parse(fs.readFileSync('public/data/data.json', 'utf8')) : null;
const QUEST = 94161108; // 南瓜本（不限职阶）
const own = (svtId) => ({ svtId, limitCount: 4, lv: 90, tdLv: 1, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000,
  cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null] });
const account = { kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {}, ces: {},
  servants: { 605300: own(605300), 106500: own(106500), 100100: own(100100) } };
function engine(waves) {
  const seen = [];
  return { seen, ask: async (req) => { seen.push(req.mode); return req.mode === 'rearCatalog' ? { ok: true, questMechanics: { waves } } : { ok: false, error: '假引擎' }; } };
}
const go = (s, e, waves, signal = null) => runPractical({ data, account, s, quest: { id: QUEST, phase: 1 }, engines: [e], dataDir, seconds: 5, waves, signal, bondSettings: {}, worker: {} });
const two = { questCandidates: { [QUEST]: { mode: 'custom', ids: [605300, 106500] } } };
const supportAt = (i) => Array.from({ length: 6 }, (_, j) => (j === i ? { kind: 'support', ces: ['auto', 'auto'] } : null));

describe.skipIf(!ready)('新实战计算的人数检查', () => {
  it('己方两位 + 只借一位放前排的助战：不报人不够，走到试伤', async () => {
    const e = engine(3);
    const s = { questCandidates: { [QUEST]: { mode: 'custom', ids: [605300, 106500] } }, borrowRosters: { ordinary: { base: 'custom', ids: [2800100], row: 'front' } } };
    await expect(go(s, e, 3)).rejects.toThrow('试伤没有成功');
    expect(e.seen).toContain('probe');
  });
  it('己方两位、助战限后排：组不成队，报人不够', async () => {
    const s = { questCandidates: { [QUEST]: { mode: 'custom', ids: [605300, 106500] } }, borrowRosters: { ordinary: { base: 'custom', ids: [2800100], row: 'back' } } };
    await expect(go(s, engine(3), 3)).rejects.toThrow('参与的从者不到 3 位');
  });
  const empty1 = { tierRules: { tiers: [{ rarities: [], np: [1, 5] }, { rarities: [0, 1, 2, 3, 4, 5], np: [1, 5] }], pure: [] }, borrowRosters: { ordinary: { base: 'all', row: 'back' } } };
  it('面数不知道、第一层没人、助战限后排：读出是单面本就退回原来的搜索', async () => {
    const e = engine(1);
    await expect(go(empty1, e, null)).resolves.toEqual({ singleWave: true });
    expect(e.seen).toEqual(['rearCatalog']);
  });
  it('同样的情况读出是多面本：报人不够；面数已知时不读', async () => {
    await expect(go(empty1, engine(3), null)).rejects.toThrow('参与的从者不到 3 位');
    const e = engine(1);
    await expect(go(empty1, e, 3)).rejects.toThrow('参与的从者不到 3 位');
    expect(e.seen).toEqual([]);
  });
  // 审查补的（2026-12-11）
  it('编队里把助战锁在后排：助战位置以锁的格子为准，己方两位组不成队', async () => {
    const e = engine(3);
    await expect(go({ ...two, cells: supportAt(4), borrowRosters: { ordinary: { base: 'all' } } }, e, 3)).rejects.toThrow('参与的从者不到 3 位');
    expect(e.seen).toEqual([]);
  });
  it('编队里把助战锁在前排、可借助战里存的位置是旧的“后排”：照样能借奥伯龙组队', async () => {
    const e = engine(3);
    await expect(go({ ...two, cells: supportAt(2), borrowRosters: { ordinary: { base: 'custom', ids: [2800100], row: 'back' } } }, e, 3)).rejects.toThrow('试伤没有成功');
    expect(e.seen).toContain('probe');
  });
  it('助战限前排但一位能借的都没有：直接说缺助战，不白跑', async () => {
    const s = { questCandidates: { [QUEST]: { mode: 'custom', ids: [605300, 106500, 100100] } }, borrowRosters: { ordinary: { base: 'custom', ids: [], row: 'front' } } };
    await expect(go(s, engine(3), 3)).rejects.toThrow('没有能借的助战');
  });
  it('面数不知道、己方不到 2 位但有很多可借助战：不逐个试伤，只读面数', async () => {
    const e = engine(1);
    await expect(go({ ...empty1, borrowRosters: { ordinary: { base: 'all' } } }, e, null)).resolves.toEqual({ singleWave: true });
    expect(e.seen).toEqual(['rearCatalog']);
  });
  it('点了停止：不再读面数', async () => {
    const e = engine(1), c = new AbortController();
    c.abort();
    await expect(go(empty1, e, null, c.signal)).rejects.toThrow('参与的从者不到 3 位');
    expect(e.seen).toEqual([]);
  });
});
