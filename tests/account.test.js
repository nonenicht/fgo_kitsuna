// 账号导入（src/account/toplogin.js）的测试。用自己拼的小数据，不依赖 public/data。
import { describe, expect, it } from 'vitest';
import { applyAccount, bond15Of, buildAccount, engineServant, readLoginFile, toCaptureFile } from '../src/account/toplogin.js';

// 只有测试要用到的字段
const data = {
  servants: [
    { id: 105600, cls: 1, traits: [100], jp: 'メドゥーサ' },
    { id: 105500, cls: 1, traits: [100], jp: '山南敬助' },
    { id: 704700, cls: 7, traits: [106], jp: 'アルトリア・キャスター' },
    { id: 800100, cls: 8, traits: [107], jp: 'マシュ' },
    { id: 702500, cls: 7, traits: [106], jp: '土方歳三' },
    { id: 2800900, cls: 28, traits: [120], jp: 'ファンタズムーン' },
    { id: 2301100, cls: 23, traits: [115], jp: '玉兎' },
  ],
  ces: [{ id: 9400340 }, { id: 9307310 }, { id: 9402750 }],
  quests: [
    { kind: 'grand', grand: { key: '100', label: 'セイバー' } },
    { kind: 'grand', grand: { key: '106', label: 'バーサーカー' } },
    { kind: 'grand', grand: { key: '107,108,110,115', label: 'エクストラⅠ' } },
    { kind: 'grand', grand: { key: '109,117,120,124,129,132', label: 'エクストラⅡ' } },
  ],
  classBoards: { 1: [1], 7: [7], 8: [8, 9, 11, 23], 9: [10, 25, 28, 33], 10001: [10001], 10007: [10007], 10008: [10008, 10009, 10011, 10023], 10009: [10010, 10025, 10028, 10033] },
};

// 日服的登录响应里，很多数字是字符串
const login = {
  response: [{ nid: 'login', resCode: '00', success: {} }],
  cache: {
    serverTime: 1765000000,
    replaced: {
      userGame: [{ userId: '1', name: 'テスト', friendCode: '123456789', rkchannel: '1', stone: '30' }],
      userSvt: [
        // 美杜莎两份：第二份等级高，应当选它
        { id: '11', svtId: '105600', lv: '90', limitCount: '4', treasureDeviceLv1: '2', skillLv1: '10', skillLv2: '10', skillLv3: '10', adjustAtk: '100', adjustHp: '100', exceedCount: '0', createdAt: '100' },
        { id: '12', svtId: '105600', lv: '120', limitCount: '4', treasureDeviceLv1: '5', skillLv1: '10', skillLv2: '10', skillLv3: '10', adjustAtk: '200', adjustHp: '200', exceedCount: '10', createdAt: '200' },
        { id: '13', svtId: '105500', lv: 80, limitCount: 4, treasureDeviceLv1: 1, skillLv1: 10, skillLv2: 9, skillLv3: 8, adjustAtk: 50, adjustHp: 0, exceedCount: 0, createdAt: 300 },
        { id: '15', svtId: '2800900', lv: 90, limitCount: 4, treasureDeviceLv1: 1, skillLv1: 10, skillLv2: 10, skillLv3: 10, adjustAtk: 0, adjustHp: 0, exceedCount: 0, createdAt: 2 },
        { id: '16', svtId: '2301100', lv: 90, limitCount: 4, treasureDeviceLv1: 1, skillLv1: 10, skillLv2: 10, skillLv3: 10, adjustAtk: 0, adjustHp: 0, exceedCount: 0, createdAt: 3 },
        { id: '14', svtId: '800100', lv: 80, limitCount: 4, treasureDeviceLv1: 5, skillLv1: 10, skillLv2: 10, skillLv3: 10, adjustAtk: 0, adjustHp: 0, exceedCount: 0, createdAt: 1 },
        // 礼装：万华镜两张（一张满破）、羁绊礼装一张
        { id: '21', svtId: '9400340', lv: '100', limitCount: '4' },
        { id: '22', svtId: '9400340', lv: '1', limitCount: '0' },
        { id: '23', svtId: '9307310', lv: '1', limitCount: '0' },
        // 素材（种火）和不认识的从者
        { id: '31', svtId: '9770400', lv: '1', limitCount: '0' },
        { id: '32', svtId: '9999900', lv: '1' },
        { id: '33', svtId: '1234500', lv: '1', limitCount: '0', skillLv1: 1, skillLv2: 1, skillLv3: 1 },
      ],
      userSvtStorage: [
        { id: '41', svtId: '704700', lv: '100', limitCount: '4', treasureDeviceLv1: '1', skillLv1: '10', skillLv2: '10', skillLv3: '10', adjustAtk: '100', adjustHp: '100', exceedCount: '6', createdAt: '50' },
      ],
      userSvtCollection: [
        { svtId: '105600', friendshipRank: '15', friendshipExceedCount: '5' }, // 绊 15，到上限
        { svtId: '105500', friendshipRank: '15', friendshipExceedCount: '6' }, // 绊 15，上限 16
        { svtId: '704700', friendshipRank: '10', friendshipExceedCount: '0' }, // 绊 10，到上限（没用夢火）
        { svtId: '800100', friendshipRank: '9', friendshipExceedCount: '5' }, // 玛修：上限 5 + 5 = 10
        { svtId: '702500', friendshipRank: '15', friendshipExceedCount: '5' }, // 没持有
        { svtId: '9400340', friendshipRank: '0', friendshipExceedCount: '0' }, // 礼装的图鉴记录，忽略
      ],
      userSvtAppendPassiveSkill: [{ svtId: '105600', unlockNums: ['100', '101', '102'] }],
      userSvtAppendPassiveSkillLv: [{ userSvtId: '12', appendPassiveSkillNums: ['100', '102'], appendPassiveSkillLvs: ['10', '9'] }],
      userSvtCommandCard: [{ svtId: '105600', commandCardParam: ['500', '0', '200', '0', '100'] }],
      userSvtCommandCode: [{ svtId: '105600', userCommandCodeIds: ['901', '-1', '1', '0', '0'] }],
      userCommandCode: [{ id: '901', commandCodeId: '8400110' }],
      userEquip: [
        { id: '1', equipId: '210', lv: '10' },
        { id: '2', equipId: '20', lv: '7' },
      ],
      userClassBoardSquare: [
        { classBoardBaseId: '1', classBoardSquareIds: ['101', '102', '103'], classBoardUnlockSquareIds: ['110'] },
        { classBoardBaseId: '10001', classBoardSquareIds: ['5001', '5002'], classBoardUnlockSquareIds: [] },
      ],
      userSvtGrand: [
        { grandGraphId: '10001', userSvtId: '12', svtId: '105600', script: { equipTarget2SkillChange: 1 } },
        { grandGraphId: '10007', userSvtId: '41', svtId: '704700', script: {} },
        // EX 的四个位子哪个都能放任何 EX 职阶（用户实际数据：Pretender 在 10008，月癌在 10010）
        { grandGraphId: '10008', userSvtId: '15', svtId: '2800900' },
        { grandGraphId: '10009', userSvtId: '14', svtId: '800100' },
        { grandGraphId: '10010', userSvtId: '16', svtId: '2301100' },
        { grandGraphId: '10011', userSvtId: '0', svtId: '0' }, // 空位
      ],
    },
  },
};

describe('读登录数据', () => {
  it('原始登录响应：合并表、判断区服', () => {
    const raw = readLoginFile(JSON.stringify(login));
    expect(raw.region).toBe('JP');
    expect(raw.tables.userSvt).toHaveLength(12);
    expect(raw.tableNames).toContain('userSvtGrand');
  });

  it('base64 编码和开头的 BOM 也能读', () => {
    const b64 = Buffer.from(JSON.stringify(login)).toString('base64');
    expect(readLoginFile(b64).tables.userSvt).toHaveLength(12);
    expect(readLoginFile('﻿' + JSON.stringify(login)).region).toBe('JP');
  });

  it('不是登录数据时报错', () => {
    expect(() => readLoginFile('{"response":[{"nid":"battleresult","resCode":"00"}]}')).toThrow(/不是登录数据/);
    expect(() => readLoginFile('<html>')).toThrow(/不是 JSON/);
  });

  it('updated 覆盖 replaced，deleted 删除', () => {
    const x = structuredClone(login);
    x.cache.updated = { userEquip: [{ id: '2', equipId: '20', lv: '9' }] };
    x.cache.deleted = { userSvt: [{ id: '22' }] };
    const raw = readLoginFile(JSON.stringify(x));
    expect(raw.tables.userEquip.find((e) => e.id === '2').lv).toBe('9');
    expect(raw.tables.userSvt.some((e) => e.id === '22')).toBe(false);
  });

  it('精简后的抓取文件和原始数据导入结果一样，且不含登录凭据', () => {
    const raw = readLoginFile(JSON.stringify(login));
    const cap = toCaptureFile(raw, '2026-12-06T00:00:00Z');
    expect(cap.tables.userGame[0]).toEqual({ userId: '1', name: 'テスト', friendCode: '123456789' });
    const a = buildAccount(raw, data, 't');
    const b = buildAccount(readLoginFile(JSON.stringify(cap)), data, 't');
    expect(b.servants).toEqual(a.servants);
    expect(b.grands).toEqual(a.grands);
    expect(b.capturedAt).toBe('2026-12-06T00:00:00Z');
  });
});

describe('账号快照', () => {
  const acc = buildAccount(readLoginFile(JSON.stringify(login)), data, 't');

  it('从者：取冠位指定的那份，数字都转成数，练度齐全', () => {
    const m = acc.servants[105600];
    expect(m.userSvtId).toBe(12);
    expect(m.copies).toBe(2);
    expect(m).toMatchObject({ lv: 120, tdLv: 5, skillLvs: [10, 10, 10], atkFou: 2000, hpFou: 2000, grails: 10, grand: '100' });
    expect(m.appendLvs).toEqual([10, 1, 9, 0, 0]);
    expect(m.cardStrengthens).toEqual([500, 0, 200, 0, 100]);
    expect(m.commandCodes).toEqual([8400110, null, null, null, null]);
  });

  it('保管室里的从者也算持有', () => {
    expect(acc.servants[704700]).toMatchObject({ inStorage: true, lv: 100, grand: '106' });
  });

  it('礼装：张数、最高等级、最高突破；素材不算', () => {
    expect(acc.ces[9400340]).toEqual({ count: 2, lv: 100, limitCount: 4, copies:[{lv:100,limitCount:4},{lv:1,limitCount:0}] });
    expect(acc.ces[9307310]).toEqual({ count: 1, lv: 1, limitCount: 0, copies:[{lv:1,limitCount:0}] });
    expect(acc.servants[9770400]).toBeUndefined();
  });

  it('不认识的从者编号会提醒更新数据', () => {
    expect(acc.unknown.servants).toEqual([1234500]);
    expect(acc.warnings.some((w) => w.includes('1234500'))).toBe(true);
  });

  it('羁绊和绊15状态；玛修的上限少 5', () => {
    expect(acc.bond[105600]).toEqual({ rank: 15, max: 15 });
    expect(bond15Of(acc.bond[105600])).toBe(1);
    expect(bond15Of(acc.bond[105500])).toBe(2);
    expect(bond15Of(acc.bond[704700])).toBe(0);
    expect(acc.bond[800100]).toEqual({ rank: 9, max: 10 });
    expect(acc.warnings.some((w) => w.includes('已到当前上限'))).toBe(true);
  });

  it('魔术礼装、技能盘', () => {
    expect(acc.mysticCodes).toEqual({ 210: 10, 20: 7 });
    expect(acc.classBoards[1]).toEqual({ enhanced: [101, 102, 103], unlocked: [110] });
  });

  it('冠位：普通职阶、开局 NP 50% 选项；EX 按职阶分组和选技能盘，同组按冠位图先后排第 1、2 骑，空位跳过', () => {
    expect(acc.grands).toEqual([
      { graph: 10001, key: '100', slot: 0, board: 10001, svtId: 105600, userSvtId: 12, bondCeNp50: true },
      { graph: 10007, key: '106', slot: 0, board: 10007, svtId: 704700, userSvtId: 41, bondCeNp50: false },
      { graph: 10008, key: '109,117,120,124,129,132', slot: 0, board: 10009, svtId: 2800900, userSvtId: 15, bondCeNp50: false },
      { graph: 10009, key: '107,108,110,115', slot: 0, board: 10008, svtId: 800100, userSvtId: 14, bondCeNp50: false },
      { graph: 10010, key: '107,108,110,115', slot: 1, board: 10008, svtId: 2301100, userSvtId: 16, bondCeNp50: false },
    ]);
  });

  it('登录数据里有 userClassStatistics 时直接用游戏的值', () => {
    const x = structuredClone(login);
    x.cache.replaced.userClassStatistics = [
      { userId: '1', classId: '1', type: '2', value: '999' },
      { userId: '1', classId: '7', type: '1', value: 62 },
    ];
    const a = buildAccount(readLoginFile(JSON.stringify(x)), data, 't');
    expect(a.classStatsEstimated).toBe(false);
    expect(a.classStats).toEqual({ 1: { 2: 999 }, 7: { 1: 62 } });
    // 精简文件里也保留这张表
    expect(toCaptureFile(readLoginFile(JSON.stringify(x))).tables.userClassStatistics).toHaveLength(2);
  });

  it('冠位统计值（没有游戏数据时估算）', () => {
    expect(acc.classStatsEstimated).toBe(true);
    expect(acc.classStats[1]).toEqual({ 1: 3, 2: 30, 3: 2, 4: 200, 5: 57 });
    expect(acc.classStats[7]).toEqual({ 1: 0, 2: 10, 3: 1, 4: 100, 5: 30 });
  });

  it('应用到 Kitsuna 设置', () => {
    const { settings, changes } = applyAccount({ ownedSvt: { 702500: true }, other: 1 }, acc, data);
    expect(settings.other).toBe(1);
    expect(settings.ownedSvt).toEqual({ 702500: false });
    expect(settings.ownedCE).toEqual({ 9402750: false });
    expect(settings.ceMlb).toEqual({ 9307310: false });
    expect(settings.bond15).toEqual({ 105600: 1, 105500: 2 });
    expect(settings.grands).toEqual({ 100: 105600, 106: 704700, '109,117,120,124,129,132': 2800900, '107,108,110,115': 800100 });
    expect(settings.grands2).toEqual({ '107,108,110,115': 2301100 });
    expect(changes).toHaveLength(4);
    expect(settings.ownedSvt).not.toHaveProperty('2800900');
    // 只改一部分
    const only = applyAccount({ ownedSvt: { 1: false } }, acc, data, { grands: true }).settings;
    expect(only.ownedSvt).toEqual({ 1: false });
  });

  it('转成引擎的出击设定（冠位战带技能盘和统计值）', () => {
    expect(engineServant(acc, 105600, data, { grandQuest: true, ce: { id: 9400340 } })).toEqual({
      svtId: 105600, lv: 120, limitCount: 4, tdLv: 5, skillLvs: [10, 10, 10], appendLvs: [10, 1, 9, 0, 0],
      atkFou: 2000, hpFou: 2000, cardStrengthens: [500, 0, 200, 0, 100], commandCodes: [8400110, null, null, null, null],
      ce: { id: 9400340 }, classBoard: [101, 102, 103], grand: true, grandBoard: [5001, 5002],
      grandStats: { byClass: acc.classStats }, bondCeNp50: true,
    });
    // 普通关卡不带冠位的东西
    expect(engineServant(acc, 105600, data).grand).toBeUndefined();
  });
});
