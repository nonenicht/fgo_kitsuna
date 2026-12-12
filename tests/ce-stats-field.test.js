// 编队里锁定礼装的“突破 / 等级”框（src/ui/team.jsx，SPEC 第 10 节 2026-12-11）
import { describe, it, expect } from 'vitest';
import { mergeCEStats } from '../src/ui/team.jsx';
import { cellsCEProblems, lockedCESlots } from '../src/solver/ceStats.js';

describe('锁定礼装的突破和等级', () => {
  it('只合并改了的项，清空的项去掉，两项都空记成 null', () => {
    expect(mergeCEStats(null, { limitCount: 4 })).toEqual({ limitCount: 4 });
    expect(mergeCEStats({ limitCount: 4 }, { lv: 100 })).toEqual({ limitCount: 4, lv: 100 });
    expect(mergeCEStats({ limitCount: 4, lv: 100 }, { lv: undefined })).toEqual({ limitCount: 4 });
    expect(mergeCEStats({ limitCount: 4 }, { limitCount: undefined })).toBe(null);
    // 照账号里的某张填：两项一起换
    expect(mergeCEStats({ limitCount: 4, lv: 100 }, { limitCount: 0, lv: 20 })).toEqual({ limitCount: 0, lv: 20 });
  });
  it('开算前按格子查：没填、填一半、超过上限都要提示', () => {
    const data = { ces: [{ id: 1, r: 5, cn: '五星' }, { id: 2, r: 3, cn: '三星' }] };
    const cells = [
      { kind: 'own', id: 10, ces: [1, 'auto'] },
      { kind: 'ownAny', ces: [2, null], ceStats: [{ limitCount: 0 }, null] },
      { kind: 'own', id: 11, ces: [2, 1], ceStats: [{ limitCount: 0, lv: 30 }, null] },
      null,
      { kind: 'support', ces: [1, 2], ceStats: [{ limitCount: 4, lv: 100 }, null] },
      { kind: 'own', id: 12, ces: ['auto'] },
    ];
    expect(cellsCEProblems(data, cells)).toEqual([
      '第 1 格锁定的礼装 五星：请填突破次数',
      '第 2 格锁定的礼装 三星：请填等级',
      '第 3 格锁定的礼装 三星：等级高于这个突破次数的上限（最高 Lv.20）',
    ]);
    // 冠位从者的报酬提升位、双礼装冠位助战的第 2 张也算锁定；NPC 助战不算
    const grand = { grandQuest: true, grandId: 11, supportSlots: 2 };
    expect(lockedCESlots(cells[2], grand)).toEqual([0, 1]);
    expect(lockedCESlots(cells[4], grand)).toEqual([0, 1]);
    expect(lockedCESlots(cells[4], { ...grand, npcSupport: true })).toEqual([]);
    expect(cellsCEProblems(data, cells, grand)).toHaveLength(5);
  });
});
