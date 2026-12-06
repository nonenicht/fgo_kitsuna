// 导入账号以后，仅羁绊计算只用账号里持有的从者（SPEC 第 10 节 2026-12-07）。
// 用一份编出来的小快照走一遍：导入 → 账号投影 → 仅羁绊计算；再在“从者 · 绊15”页改持有，确认账号和计算一起变。
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newProfile, effective, settingsPatch } from '../src/account/profile.js';
import { candidates } from '../src/account/import.js';
import { buildInput } from '../src/core/input.js';
import { optimize } from '../src/core/optimizer.js';
import { createKey, encryptProfile, unlock } from '../src/account/vault.js';

const file = new URL('../public/data/data.json', import.meta.url);

describe.skipIf(!existsSync(file))('导入账号后仅羁绊计算只用账号持有的从者', () => {
  const data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const ids = [800100, 100100, 301300, 400100, 200100, 700100, 500100, 600100];
  const bondCEs = data?.ces.filter((c) => c.bond).slice(0, 2).map((c) => c.id) ?? [];
  const sv = { lv: 90, limitCount: 4, tdLv: 1, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000 };
  const snap = {
    kind: 'kitsuna-account', v: 1, region: 'JP', capturedAt: '2026-12-07T00:00:00Z', user: { name: '测试' },
    servants: Object.fromEntries(ids.map((id) => [id, sv])),
    bond: Object.fromEntries(ids.map((id) => [id, id === 301300 ? { rank: 15, max: 15 } : { rank: 10, max: 15 }])),
    ces: { [bondCEs[0]]: { count: 1, lv: 1, limitCount: 4 }, [bondCEs[1]]: { count: 1, lv: 1, limitCount: 0 } },
    grands: [], mysticCodes: { 1: 10 }, commandCodes: {},
  };
  const quest = data?.quests.find((q) => q.kind === 'ordeal');

  function run(p) {
    const { a, s } = effective(p, data, false);
    const b = buildInput(data, { ...s, questId: quest.id, allowB15: true }, null);
    expect(b.error).toBeUndefined();
    const res = optimize(b.inp);
    const used = new Set(res.results.flatMap((r) => r.layout.cells.filter((c) => c?.kind === 'own').map((c) => c.id)));
    const ces = new Set(res.results.flatMap((r) => r.layout.cells.filter((c) => c?.kind === 'own').map((c) => c.ces?.[0]).filter((x) => x != null)));
    return { a, s, pool: b.inp.pool, used, ces, res };
  }

  it('持有、绊15、礼装都来自账号；计算只用账号里的从者和礼装', () => {
    const [acc] = candidates(data, JSON.stringify(snap));
    delete acc.confirmJP;
    const p = { ...newProfile(), base: acc };
    const { a, s, pool, used, ces, res } = run(p);
    expect(Object.keys(a.servants).map(Number).sort()).toEqual([...ids].sort());
    expect(data.servants.filter((x) => s.ownedSvt[x.id] !== false).map((x) => x.id).sort()).toEqual([...ids].sort());
    expect(s.bond15[301300]).toBe(1);
    expect(data.ces.filter((c) => c.bond && s.ownedCE[c.id] !== false).map((c) => c.id).sort()).toEqual([...bondCEs].sort());
    expect(res.results.length).toBeGreaterThan(0);
    for (const id of pool) expect(ids).toContain(id);
    for (const id of used) expect(ids).toContain(id);
    for (const id of ces) expect(bondCEs).toContain(id);
  });

  it('在从者页把一骑改成没有：账号里也去掉，计算不再用它', () => {
    const [acc] = candidates(data, JSON.stringify(snap));
    const p = { ...newProfile(), base: acc };
    const p2 = settingsPatch(p, data, false, (o) => ({ ownedSvt: { ...o.ownedSvt, 400100: false } }));
    const { a, pool, used } = run(p2);
    expect(a.servants[400100]).toBeUndefined();
    expect(pool).not.toContain(400100);
    expect(used.has(400100)).toBe(false);
    // 改回来，账号里恢复（练度沿用快照）
    const p3 = settingsPatch(p2, data, false, (o) => ({ ownedSvt: { ...o.ownedSvt, 400100: true } }));
    expect(effective(p3, data, false).a.servants[400100]?.lv).toBe(90);
  });

  it('可以改选全部从者（全图鉴）；全图鉴下的改动另存，不改账号本身的持有', () => {
    const [acc] = candidates(data, JSON.stringify(snap));
    const p = { ...newProfile(), base: acc };
    const all = effective(p, data, true);
    expect(Object.keys(all.a.servants).length).toBe(data.servants.length);
    expect(data.servants.every((x) => all.s.ownedSvt[x.id] !== false)).toBe(true);
    expect(all.s.bond15[301300]).toBe(1); // 绊15 仍按账号
    const b = buildInput(data, { ...all.s, questId: quest.id }, null);
    expect(b.inp.pool.some((id) => !ids.includes(id))).toBe(true);
    // 全图鉴下把一骑改成绊15：存进全图鉴的覆盖，账号模式不变
    const extra = data.servants.find((x) => !ids.includes(x.id)).id;
    const p2 = settingsPatch(p, data, true, (o) => ({ bond15: { ...o.bond15, [extra]: 1 } }));
    expect(effective(p2, data, true).s.bond15[extra]).toBe(1);
    expect(Object.keys(p2.allEdits).length).toBeGreaterThan(0);
    expect(p2.edits).toEqual(p.edits);
    expect(Object.keys(effective(p2, data, false).a.servants).map(Number).sort()).toEqual([...ids].sort());
  });

  it('桌面版和网页版之间迁移：一边“安全导出”，另一边“选择加密备份”恢复，两种模式的改动都带过去', async () => {
    const [acc] = candidates(data, JSON.stringify(snap));
    let p = { ...newProfile(), base: acc };
    p = settingsPatch(p, data, false, (o) => ({ ownedSvt: { ...o.ownedSvt, 400100: false }, bond15: { ...o.bond15, 100100: 2 } }));
    const extra = data.servants.find((x) => !ids.includes(x.id)).id;
    p = settingsPatch(p, data, true, (o) => ({ bond15: { ...o.bond15, [extra]: 1 } }));
    // 导出成文件（两个版本的导出格式相同，和存在哪里无关）
    const file = JSON.stringify(await encryptProfile(await createKey('迁移测试', 'kt-local-only-1207'), p));
    // 另一个版本：读文件，用原用户名和密码解开
    await expect(unlock(JSON.parse(file), '迁移测试', 'wrong-password')).rejects.toThrow();
    const { value } = await unlock(JSON.parse(file), '迁移测试', 'kt-local-only-1207');
    const before = effective(p, data, false), after = effective(value, data, false);
    expect(after.s.ownedSvt).toEqual(before.s.ownedSvt);
    expect(after.s.bond15).toEqual(before.s.bond15);
    expect(after.a.servants).toEqual(before.a.servants);
    expect(effective(value, data, true).s.bond15[extra]).toBe(1);
  });
});
