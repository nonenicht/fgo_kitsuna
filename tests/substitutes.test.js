import { describe, expect, it, vi } from 'vitest';
import { replayRequest, verifySubstitutes } from '../src/solver/substitutes.js';

function fixture() {
  const servants = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, r: 5, traits: [i === 11 ? 200 : 100] }));
  const data = { servants, ces:[7,8,9,10].map(id=>({id})), quests: [{ id: 55, r: { 2: { deny: [200] } } }] };
  const account = {
    servants: { 1: { lv: 70 }, 2: { lv: 80 } }, ces: { 7: { lv: 88, limitCount: 4 } },
    grands: [{ svtId: 1, board: 9 }], classBoards: {},
  };
  const plan = [{ wave: 1, skills: [{ svt: 1, skill: 0, target: 0 }], nps: [0, 1], after: { stars: 5 } }];
  const entry = {
    layout: [{ kind: 'own', id: 1, ces: [7] }, { kind: 'support', ces: [8] }, { kind: 'own', id: 2, ces: [] }],
    supFront: true, support: 3, lowestTier: 'current', verification: { plan }, mysticCode: { id: 4, level: 8 },
  };
  const tiers = { current: { results: [entry] } };
  const result = { quest: { id: 55, phase: 2 }, tiers, preferred: {
    supportFront: { tiers }, supportBack: { tiers: { current: { results: [{ supFront: false }] } } },
  } };
  const pass = { ok: true, status: 'pass', waves: 1, hintHit: true, replayVerified: true, plan };
  return { result, data, account, entry, pass, engine: { request: vi.fn(async () => pass) } };
}

describe('助战替代复核', () => {
  it('按关卡与锁定名单取交集，保持传入顺序、站位、礼装和原操作，跨榜去重', async () => {
    const o = fixture();
    o.result.locks = { supportSlot: 2, supportIds: [3, 4, 5, 6, 12] };
    const before = structuredClone(o.result);
    const rows = await verifySubstitutes({ ...o, supportIds: [12, 7, 6, 6, 5, 4], limit: 2 });
    expect(rows.map(r => r.scope)).toEqual(['global', 'supportFront']);
    for (const row of rows) expect(row).toMatchObject({ original: 3, attempted: 2, confirmed: [3, 6, 5] });
    expect(o.engine.request).toHaveBeenCalledTimes(3);
    const req = o.engine.request.mock.calls[1][0];
    expect(req.team.map(s => s?.svtId ?? null)).toEqual([1, 6, 2, null, null, null]);
    expect(req.team[0].ce).toEqual({ id: 7, lv: 88, limitBreak: true });
    expect(req.team[1]).toMatchObject({ lv: 90, tdLv: 1, ce: { id: 8, limitBreak: true } });
    expect(req.mysticCode).toEqual({ id: 4, level: 8 });
    expect(req.hintPlan).toEqual(o.entry.verification.plan);
    expect(o.result).toEqual(before);
  });

  it('允许战后资源不同，拒绝另找打法、改目标、改顺序、部分重放或超时', async () => {
    const o = fixture();
    const w = o.pass.plan[0];
    const responses = [
      {}, { plan: [{ ...w, after: { stars: 15 } }] }, { hintHit: false }, { replayVerified: false },
      { plan: [{ ...w, skills: [{ ...w.skills[0], target: 2 }] }] },
      { plan: [{ ...w, nps: [1, 0] }] }, { waves: 2 }, { status: 'timeout' }, { ok: false },
    ];
    o.engine.request = async req => ({ ...o.pass, ...responses[req.team[1].svtId - 3] });
    const [r] = await verifySubstitutes({ ...o, supportIds: responses.map((_, i) => i + 3) });
    expect(r.confirmed).toEqual([3, 4]);
    expect(r.attempted).toBe(8);
  });

  it('冠位战保留双方报酬位和羁绊礼装开局选项，按冠位预设重建助战', async () => {
    const o = fixture();
    Object.assign(o.data.quests[0], { kind: 'grand', allow: [100] });
    o.entry.layout[0].ces.push(9);
    o.entry.layout[1].ces.push(10);
    o.entry.ownBondCeNp50 = true;
    const rows = await verifySubstitutes({ ...o, supportIds: [12, 4] });
    expect(rows[0].confirmed).toEqual([3, 4]);
    const req = o.engine.request.mock.calls[1][0];
    expect(req.team[0]).toMatchObject({ grand: true, bondCeNp50: true, equip3: { id: 9, limitBreak: false } });
    expect(req.team[1]).toMatchObject({ grand: true, lv: 120, tdLv: 5, bondCe: true, equip3: { id: 10, limitBreak: true } });
  });

  it('原助战未通过原打法或不合法时停止，不能直接把它算入确认名单', async () => {
    const o = fixture();
    o.engine.request.mockResolvedValue({ ...o.pass, hintHit: false });
    await expect(verifySubstitutes(o)).rejects.toThrow('原助战未通过');
    o.result.locks = { supportIds: [4] };
    await expect(verifySubstitutes(o)).rejects.toThrow('不符合');
  });

  it('编队锁定的礼装（SPEC 第 10 节 2026-12-11）：己方按保存的锁定副本，账号里没有也行；助战按填的突破和等级', () => {
    const o = fixture();
    const locked = { id: 9, lv: 40, limitCount: 1, limitBreak: false, locked: true };
    const entry = { ...o.entry, layout: [{ kind: 'own', id: 1, ces: [9], ceBuilds: [locked] }, o.entry.layout[1], o.entry.layout[2]] };
    const locks = { supportCeStats: [{ id: 8, limitCount: 2, lv: 30 }] };
    const req = replayRequest({ ...o, quest: o.result.quest, entry, locks });
    expect(req.team[0].ce).toEqual(locked);
    expect(req.team[1].ce).toEqual({ id: 8, lv: 30, limitBreak: false });
    // 没标锁定的副本照旧要在账号里找得到
    const plain = { ...entry, layout: [{ ...entry.layout[0], ceBuilds: [{ ...locked, locked: undefined }] }, ...entry.layout.slice(1)] };
    expect(() => replayRequest({ ...o, quest: o.result.quest, entry: plain, locks })).toThrow(/礼装副本/);
    // 保存的助战配置要和按锁定值重建的一样
    const saved = { ...entry, supportBuild: structuredClone(req.team[1]) };
    expect(replayRequest({ ...o, quest: o.result.quest, entry: saved, locks }).team[1]).toEqual(req.team[1]);
    expect(() => replayRequest({ ...o, quest: o.result.quest, entry: saved, locks: {} })).toThrow(/助战配置/);
  });

  it('仅检查各榜当前档第一名，后排助战不进入战斗重放', async () => {
    const o = fixture();
    o.account.servants[4] = { lv: 80 };
    const rear = { ...o.entry, supFront: false, layout: [...o.entry.layout, o.entry.layout[1]] };
    rear.layout[1] = { kind: 'own', id: 4, ces: [] };
    o.result.tiers.current.results.unshift(rear);
    expect(await verifySubstitutes(o)).toEqual([]);
    expect(o.engine.request).not.toHaveBeenCalled();
    const req = replayRequest({ ...o, quest: o.result.quest, entry: rear });
    expect(req.team.map(s => s?.svtId ?? null)).toEqual([1, 4, 2, null, null, null]);
  });
});
