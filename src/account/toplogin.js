// 账号导入：把游戏登录时服务器返回的数据（toplogin）整理成 Kitsuna 的账号快照。
// 浏览器和 Node 都能用（纯函数，不读文件）。字段含义参照 Chaldea 的导入代码（lib/models/gamedata/mst_data.dart、
// mst_tables.dart、app/modules/import_data/import_https_page.dart）。
//
// 能读的文件：
//   1. 抓取工具（tools/capture）保存的文件：{ kitsunaCapture: 1, capturedAt, region, serverTime, tables: {...}, tableNames: [...] }
//      （只保留配队要用的表，不含登录凭据）
//   2. 游戏原始的登录响应正文（JSON；国服那种以 "ey" 开头的 base64 也能读）
//
// 快照（ACCOUNT_VERSION）：
//   { v, kind: 'kitsuna-account', region, capturedAt, importedAt, user: { name, friendCode },
//     servants: { 从者id: { svtId, userSvtId, lv, limitCount, tdLv, skillLvs[3], appendLvs[5], atkFou, hpFou, grails,
//                           cardStrengthens[5]（ATK 值）, commandCodes[5]（纹章 id 或 null）, inStorage, copies, grand } },
//     bond: { 从者id: { rank, max } },   // max = 当前羁绊上限（10 + 用过的夢火）
//     ces: { 礼装id: { count, lv, limitCount } },   // limitCount 4 = 满破
//     mysticCodes: { 魔术礼装id: 等级 },
//     classBoards: { 技能盘id: { enhanced: [格子], unlocked: [格子] } },
//     grands: [ { graph, key, slot, svtId, userSvtId, bondCeNp50 } ],   // key 是 Kitsuna 的冠位职阶键，slot 0/1（EX 有两骑）
//     classStats: { 职阶id: { 1..5: 数值 } },   // 冠位统计值（userClassStatistics；旧的抓取文件里没有时按账号估算，classStatsEstimated 为 true）
//     unknown: { servants: [id] }, tableNames: [...], warnings: [...] }

import {readRank} from './bondRanks.js';
export const ACCOUNT_VERSION = 1;
export const MASH_ID = 800100;

const num = (x) => (x == null || x === '' ? 0 : Number(x) || 0);
const nums = (xs) => (Array.isArray(xs) ? xs.map(num) : []);

// 每张表的主键：同一条记录在 replaced 和 updated 里都出现时，后者覆盖前者
const PK = {
  userSvt: (e) => e.id,
  userSvtStorage: (e) => e.id,
  userSvtCollection: (e) => e.svtId,
  userSvtAppendPassiveSkill: (e) => e.svtId,
  userSvtAppendPassiveSkillLv: (e) => e.userSvtId,
  userSvtCommandCard: (e) => e.svtId,
  userSvtCommandCode: (e) => e.svtId,
  userCommandCode: (e) => e.id,
  userEquip: (e) => e.id,
  userClassBoardSquare: (e) => e.classBoardBaseId,
  userSvtGrand: (e) => e.grandGraphId,
  userGame: (e) => e.userId,
  // 冠位统计值（Grand Score 的累计数）。字段还没核实，先整条比较去重
  userClassStatistics: (e) => JSON.stringify(e),
};

/** 抓取文件和账号快照里要保留的表（其余的表与配队无关，不保存） */
export const KEEP_TABLES = Object.keys(PK);

function decodeBase64(s) {
  const bin = globalThis.atob(decodeURIComponent(s).trim());
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function mergeTables(cache) {
  const tables = {};
  for (const act of ['replaced', 'updated']) {
    for (const [name, list] of Object.entries(cache?.[act] ?? {})) {
      if (!Array.isArray(list)) continue;
      const key = PK[name];
      if (!key) {
        (tables[name] ??= []).push(...list);
        continue;
      }
      const byKey = new Map((tables[name] ?? []).map((e) => [String(key(e)), e]));
      for (const e of list) byKey.set(String(key(e)), { ...(byKey.get(String(key(e))) ?? {}), ...e });
      tables[name] = [...byKey.values()];
    }
  }
  for (const [name, list] of Object.entries(cache?.deleted ?? {})) {
    const key = PK[name];
    if (!key || !Array.isArray(list) || !tables[name]) continue;
    const gone = new Set(list.map((e) => String(key(e))));
    tables[name] = tables[name].filter((e) => !gone.has(String(key(e))));
  }
  return tables;
}

/** 判断区服（同 Chaldea 的 guessRegion） */
export function guessRegion(tables) {
  if (tables.globalUser) return 'NA';
  const g = tables.userGame?.[0];
  if (!g) return null;
  if (String(g.rkchannel) === '1000') return 'TW';
  if (String(g.friendCode ?? '').length >= 12) return 'CN';
  return 'JP';
}

/**
 * 读文件内容（字符串）→ { tables, region, serverTime, capturedAt, tableNames }。不是登录数据时抛出错误。
 */
export function readLoginFile(text) {
  let s = String(text).replace(/^﻿/, '').trim();
  if (s.startsWith('ey')) s = decodeBase64(s);
  let obj;
  try {
    obj = JSON.parse(s);
  } catch {
    throw new Error('文件不是 JSON，也不是 base64 编码的 JSON');
  }
  if (obj?.kitsunaCapture) {
    const tables = obj.tables ?? {};
    return {
      tables,
      region: obj.region ?? guessRegion(tables),
      serverTime: obj.serverTime ?? null,
      capturedAt: obj.capturedAt ?? null,
      tableNames: obj.tableNames ?? Object.keys(tables),
    };
  }
  const responses = obj?.response ?? [];
  const ok = responses.some((r) => r?.nid === 'login' && (r.resCode === '00' || r.resCode === '0'));
  if (!ok) throw new Error('这不是登录数据（里面没有成功的 login 响应）。请确认抓到的是登录后的那条数据');
  const tables = mergeTables(obj.cache);
  const names = new Set([
    ...Object.keys(obj.cache?.replaced ?? {}),
    ...Object.keys(obj.cache?.updated ?? {}),
  ]);
  return {
    tables,
    region: guessRegion(tables),
    serverTime: obj.cache?.serverTime ?? null,
    capturedAt: null,
    tableNames: [...names].sort(),
  };
}

/** 把原始登录数据精简成抓取文件（只留 KEEP_TABLES，userGame 只留名字和好友码） */
export function toCaptureFile(raw, capturedAt = new Date().toISOString()) {
  const { tables, region, serverTime, tableNames } = raw;
  const kept = {};
  for (const name of KEEP_TABLES) if (tables[name]) kept[name] = tables[name];
  if (kept.userGame) kept.userGame = kept.userGame.map((g) => ({ userId: g.userId, name: g.name, friendCode: g.friendCode }));
  return { kitsunaCapture: 1, capturedAt, region, serverTime, tableNames, tables: kept };
}

// 冠位：游戏里冠位图 10001–10007 是七个基本职阶；10008–10011 是 EX 的四个位子，哪个位子都能放任何 EX 职阶
// （2026-12-06 用户的实际数据：Pretender 的 Phantasmoon 在 10008，月癌的玉兔在 10010）。
// 所以 Kitsuna 的冠位职阶键（关卡分组：EX Ⅰ / EX Ⅱ）和冠位技能盘都按从者的职阶定，不按冠位图编号：
//   键：关卡分组的允许特性里包含这骑从者的职阶特性；同一分组里按冠位图编号先后，第 1 骑放 grands、第 2 骑放 grands2
//   冠位技能盘：classBoards 里 id ≥ 10000、职阶列表里有“10000 + 职阶 id”的那个盘（与 Laplace 的 getGrandClassBoard 一致）

/** 冠位战的职阶分组：[{ key, allow: [职阶特性] }] */
function grandGroups(data) {
  const groups = new Map();
  for (const q of data.quests ?? []) if (q.kind === 'grand' && q.grand) groups.set(q.grand.key, q.grand.key.split(',').map(Number));
  return [...groups].map(([key, allow]) => ({ key, allow }));
}

/** 从者的冠位技能盘 id（没有就是 null） */
export function grandBoardOf(cls, data) {
  const id = Object.entries(data.classBoards ?? {}).find(([bid, classes]) => +bid >= 10000 && classes.includes(10000 + cls))?.[0];
  return id != null ? +id : null;
}

/** 从者的职阶技能盘 id */
export function classBoardOf(cls, data) {
  const id = Object.entries(data.classBoards ?? {}).find(([bid, classes]) => +bid < 10000 && classes.includes(cls))?.[0];
  return id != null ? +id : null;
}

/** 同一骑从者有多份时用哪份：等级高、技能总和高、先拿到的（同 Chaldea 的排序） */
function better(a, b) {
  const aa = [a.lv, a.skillLvs[0] + a.skillLvs[1] + a.skillLvs[2], -a.createdAt, a.userSvtId];
  const bb = [b.lv, b.skillLvs[0] + b.skillLvs[1] + b.skillLvs[2], -b.createdAt, b.userSvtId];
  for (let i = 0; i < aa.length; i++) if (aa[i] !== bb[i]) return aa[i] > bb[i];
  return false;
}

/**
 * 登录数据 → 账号快照。data 是 Kitsuna 的 data.json（servants、ces、quests、classBoards）。
 */
export function buildAccount(raw, data, importedAt = new Date().toISOString()) {
  const T = raw.tables;
  const warnings = [];
  const svtIds = new Set(data.servants.map((s) => s.id));
  const ceIds = new Set(data.ces.map((c) => c.id));
  if (raw.region && raw.region !== 'JP') warnings.push(`这份数据看起来是 ${raw.region} 服的，Kitsuna 只支持日服`);

  // 宝具/技能外的附加信息
  const appendUnlock = new Map((T.userSvtAppendPassiveSkill ?? []).map((e) => [num(e.svtId), nums(e.unlockNums)]));
  const appendLv = new Map((T.userSvtAppendPassiveSkillLv ?? []).map((e) => [num(e.userSvtId), e]));
  const cards = new Map((T.userSvtCommandCard ?? []).map((e) => [num(e.svtId), nums(e.commandCardParam)]));
  const ccById = new Map((T.userCommandCode ?? []).map((e) => [num(e.id), num(e.commandCodeId)]));
  const svtCC = new Map((T.userSvtCommandCode ?? []).map((e) => [num(e.svtId), nums(e.userCommandCodeIds)]));
  const grandUserSvt = new Set((T.userSvtGrand ?? []).map((e) => num(e.userSvtId)));

  const appendsOf = (userSvtId, svtId) => {
    const lvs = {};
    for (const n of appendUnlock.get(svtId) ?? []) lvs[n] = 1;
    const a = appendLv.get(userSvtId);
    if (a) nums(a.appendPassiveSkillNums).forEach((n, i) => (lvs[n] = num(a.appendPassiveSkillLvs?.[i])));
    return [0, 1, 2, 3, 4].map((i) => lvs[100 + i] ?? 0);
  };

  // 从者和礼装都在 userSvt / userSvtStorage 里
  const servants = {};
  const ces = {};
  const unknownSvt = new Set();
  const rows = [
    ...(T.userSvt ?? []).map((e) => [e, false]),
    ...(T.userSvtStorage ?? []).map((e) => [e, true]),
  ];
  for (const [e, inStorage] of rows) {
    const svtId = num(e.svtId);
    if (ceIds.has(svtId)) {
      const c = (ces[svtId] ??= { count: 0, lv: 0, limitCount: 0 });
      const copy = {lv:num(e.lv),limitCount:num(e.limitCount)};
      (c.copies ??= []).push(copy);
      c.count++;
      if(copy.limitCount>c.limitCount || (copy.limitCount===c.limitCount && copy.lv>c.lv)) Object.assign(c,copy);
      continue;
    }
    if (!svtIds.has(svtId)) {
      // 素材（种火、芙芙、圣杯转临用的素材等）也在这张表里，跳过。从者 id 都是 100 的倍数且小于 9000000，
      // 符合这个规律又不在数据里的，多半是新实装的从者（只用来提醒更新数据）
      if (svtId < 9000000 && svtId % 100 === 0) unknownSvt.add(svtId);
      continue;
    }
    const userSvtId = num(e.id);
    const copy = {
      svtId,
      userSvtId,
      lv: num(e.lv),
      limitCount: num(e.limitCount),
      tdLv: num(e.treasureDeviceLv1),
      skillLvs: [num(e.skillLv1), num(e.skillLv2), num(e.skillLv3)],
      appendLvs: appendsOf(userSvtId, svtId),
      atkFou: num(e.adjustAtk) * 10,
      hpFou: num(e.adjustHp) * 10,
      grails: num(e.exceedCount),
      cardStrengthens: [0, 1, 2, 3, 4].map((i) => cards.get(svtId)?.[i] ?? 0),
      commandCodes: [0, 1, 2, 3, 4].map((i) => {
        const id = svtCC.get(svtId)?.[i] ?? 0;
        return id > 0 ? (ccById.get(id) ?? null) : null;
      }),
      inStorage,
      createdAt: num(e.createdAt),
    };
    const prev = servants[svtId];
    if (!prev) {
      servants[svtId] = { ...copy, copies: 1 };
    } else {
      const copies = prev.copies + 1;
      // 冠位指定的那份优先，其次按 Chaldea 的排序
      const takeNew = grandUserSvt.has(userSvtId) || (!grandUserSvt.has(prev.userSvtId) && better(copy, prev));
      servants[svtId] = { ...(takeNew ? copy : prev), copies };
    }
  }
  if (unknownSvt.size) warnings.push(`有 ${unknownSvt.size} 个编号像从者、但不在 Kitsuna 数据里（可能是新实装的从者），请先更新数据：${[...unknownSvt].join('、')}`);
  for (const s of Object.values(servants)) delete s.createdAt;

  // 羁绊
  const bond = {};
  const capped = [];
  for (const e of T.userSvtCollection ?? []) {
    const svtId = num(e.svtId);
    if (!svtIds.has(svtId)) continue;
    const rank = readRank(e.friendshipRank);
    if(rank==null)continue;
    const max = (svtId === MASH_ID ? 5 : 10) + num(e.friendshipExceedCount);
    bond[svtId] = { rank, max };
    if (servants[svtId] && rank < 15 && rank >= max) capped.push(svtId);
  }
  if (capped.length) {
    warnings.push(`有 ${capped.length} 骑己方从者羁绊已到当前上限（不到 15，没用夢火），实际拿不到羁绊；Kitsuna 目前只能区分绊 15，这些从者按正常计算，请自己留意`);
  }

  // 魔术礼装
  const mysticCodes = {};
  for (const e of T.userEquip ?? []) mysticCodes[num(e.equipId)] = Math.max(mysticCodes[num(e.equipId)] ?? 0, num(e.lv));

  // 职阶技能盘、冠位技能盘
  const classBoards = {};
  for (const e of T.userClassBoardSquare ?? []) {
    classBoards[num(e.classBoardBaseId)] = { enhanced: nums(e.classBoardSquareIds), unlocked: nums(e.classBoardUnlockSquareIds) };
  }

  // 冠位从者（见 grandGroups 上面的说明）
  const groups = grandGroups(data);
  const grands = [];
  const rowsByGraph = [...(T.userSvtGrand ?? [])].sort((a, b) => num(a.grandGraphId) - num(b.grandGraphId));
  for (const e of rowsByGraph) {
    const graph = num(e.grandGraphId);
    const svtId = num(e.svtId);
    if (!svtId) continue; // 空着的冠位位子
    const sv = data.servants.find((s) => s.id === svtId);
    if (!sv) {
      warnings.push(`冠位从者 ${svtId} 不在 Kitsuna 的数据里（冠位图 ${graph}），没有导入这骑冠位`);
      continue;
    }
    const group = groups.find((gr) => gr.allow.some((t) => sv.traits.includes(t)));
    if (!group) {
      warnings.push(`冠位从者 ${sv.cn ?? sv.jp} 的职阶不属于任何冠位战分组（冠位图 ${graph}），没有导入这骑冠位`);
      continue;
    }
    const slot = grands.filter((g) => g.key === group.key).length;
    if (slot >= 2) {
      warnings.push(`${group.key} 分组的冠位从者超过两骑（${sv.cn ?? sv.jp}），多出来的没有导入`);
      continue;
    }
    const change = num(e.script?.equipTarget2SkillChange ?? e.equipTarget2SkillChange);
    grands.push({ graph, key: group.key, slot, board: grandBoardOf(sv.cls, data), svtId, userSvtId: num(e.userSvtId), bondCeNp50: change !== 0 });
    if (servants[svtId]) servants[svtId].grand = group.key;
  }
  for (const s of Object.values(servants)) s.grand ??= null;

  // 冠位统计值：登录数据里有 userClassStatistics 就直接用游戏的值；没有（旧的抓取文件）才估算
  const realStats = T.userClassStatistics?.length ? readClassStats(T.userClassStatistics) : null;
  const classStats = realStats ?? estimateClassStats(servants, bond, classBoards, data);

  const g = T.userGame?.[0];
  return {
    v: ACCOUNT_VERSION,
    kind: 'kitsuna-account',
    region: raw.region ?? null,
    capturedAt: raw.capturedAt ?? (raw.serverTime ? new Date(num(raw.serverTime) * 1000).toISOString() : null),
    importedAt,
    user: g ? { name: g.name ?? '', friendCode: String(g.friendCode ?? '') } : null,
    servants,
    bond,
    ces,
    mysticCodes,
    ...(T.userCommandCode ? { commandCodes: [...ccById.values()].reduce((m,id) => {
      if(id>0)m[id]=(m[id]??0)+1;
      return m;
    },{}) } : {}),
    classBoards,
    grands,
    classStats,
    classStatsEstimated: !realStats,
    unknown: { servants: [...unknownSvt] },
    tableNames: raw.tableNames ?? [],
    warnings,
  };
}

/** 游戏里的冠位统计值：userClassStatistics 每行 { classId, type, value } → { 职阶id: { 类型: 数值 } } */
export function readClassStats(rows) {
  const stats = {};
  for (const r of rows) (stats[num(r.classId)] ??= {})[num(r.type)] = num(r.value);
  return stats;
}

/**
 * 估算冠位统计值（Grand Score 里按职阶累计的数值，冠位技能盘的效果随它变大）。只在登录数据里没有 userClassStatistics 时用
 * （Chaldea 不读这张表，让用户手填）。2026-12-06 用户实际数据对照：17 个职阶里 16 个和游戏完全一样，
 * 只有 Beast 类的 40 号职阶游戏里没有类型 1。算法：
 *   1 技能盘强化格数：这个职阶的职阶技能盘上强化过的格子数
 *   2 羁绊等级合计、3 从者数、4 等级合计、5 主动技能等级合计：这个职阶的己方从者（每骑只算一份，含保管室）
 */
export function estimateClassStats(servants, bond, classBoards, data) {
  const byId = new Map(data.servants.map((s) => [s.id, s]));
  const stats = {};
  const add = (cls, type, v) => {
    stats[cls] ??= { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    stats[cls][type] += v;
  };
  for (const s of Object.values(servants)) {
    const sv = byId.get(s.svtId);
    if (!sv) continue;
    add(sv.cls, 2, bond[s.svtId]?.rank ?? 0);
    add(sv.cls, 3, 1);
    add(sv.cls, 4, s.lv);
    add(sv.cls, 5, s.skillLvs[0] + s.skillLvs[1] + s.skillLvs[2]);
  }
  for (const [boardId, classes] of Object.entries(data.classBoards ?? {})) {
    if (+boardId >= 10000) continue; // 冠位技能盘不算
    const n = classBoards[boardId]?.enhanced.length ?? 0;
    for (const cls of classes) {
      stats[cls] ??= { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      stats[cls][1] = n;
    }
  }
  return stats;
}

/** 绊15 状态（Kitsuna 的 bond15 设置）：1 已到上限，2 仍可获得羁绊，0 不是绊15 */
export function bond15Of(b) {
  if (!b || b.rank < 15) return 0;
  return b.rank >= b.max ? 1 : 2;
}

/**
 * 把快照应用到 Kitsuna 的设置。parts 里为 true 的部分才改：
 *   own（持有的从者和礼装）、mlb（礼装满破）、bond15、grands（冠位从者）
 * 返回 { settings, changes }，changes 是给用户看的变化摘要。
 */
export function applyAccount(settings, account, data, parts = { own: true, mlb: true, bond15: true, grands: true }) {
  const s = { ...settings };
  const changes = [];
  if (parts.own) {
    const ownedSvt = {};
    let n = 0;
    for (const sv of data.servants) {
      if (account.servants[sv.id]) n++;
      else ownedSvt[sv.id] = false;
    }
    const ownedCE = {};
    let m = 0;
    for (const ce of data.ces) {
      if (account.ces[ce.id]?.count > 0) m++;
      else ownedCE[ce.id] = false;
    }
    s.ownedSvt = ownedSvt;
    s.ownedCE = ownedCE;
    changes.push(`持有从者设为账号里的 ${n} 骑，持有礼装设为 ${m} 种`);
  }
  if (parts.mlb) {
    const ceMlb = {};
    let notMlb = 0;
    for (const [id, c] of Object.entries(account.ces)) {
      if (c.limitCount < 4) {
        ceMlb[id] = false;
        notMlb++;
      }
    }
    s.ceMlb = ceMlb;
    changes.push(`礼装满破按账号设置（${notMlb} 种没满破）`);
  }
  if (parts.bond15) {
    const bond15 = {};
    let a = 0;
    let b = 0;
    for (const [id, bd] of Object.entries(account.bond)) {
      if (!account.servants[id]) continue;
      const st = bond15Of(bd);
      if (st) bond15[id] = st;
      if (st === 1) a++;
      if (st === 2) b++;
    }
    s.bond15 = bond15;
    changes.push(`绊15 按账号设置：已到上限 ${a} 骑，仍可获得羁绊 ${b} 骑`);
  }
  if (parts.grands) {
    const grands = {};
    const grands2 = {};
    for (const g of account.grands) (g.slot === 0 ? grands : grands2)[g.key] = g.svtId;
    s.grands = grands;
    s.grands2 = grands2;
    changes.push(`冠位从者按账号设置（${account.grands.length} 骑）`);
  }
  return { settings: s, changes };
}

/**
 * 账号里的一骑从者 → 引擎（engine/lib/kitsuna/api.dart 的 svtFromJson）用的出击设定。
 * data 是 Kitsuna 的 data.json。opts：{ ce, activeGrandIds（本次生效的己方冠位 ID 数组）, grandQuest（冠位战：带上冠位技能盘、冠位统计值、羁绊礼装格） }
 */
export function engineServant(account, svtId, data, opts = {}) {
  const s = account.servants[svtId];
  if (!s) return null;
  const sv = { svtId, lv: s.lv, limitCount: s.limitCount, tdLv: s.tdLv, skillLvs: s.skillLvs, appendLvs: s.appendLvs,
    atkFou: s.atkFou, hpFou: s.hpFou, cardStrengthens: s.cardStrengthens, commandCodes: s.commandCodes };
  if (opts.ce) sv.ce = opts.ce;
  const cls = data.servants.find((x) => x.id === svtId)?.cls;
  const boardId = classBoardOf(cls, data);
  const board = boardId != null ? account.classBoards[boardId] : null;
  if (board) sv.classBoard = board.enhanced;
  const g = account.grands.find((x) => x.svtId === svtId);
  // 普通本也由 Laplace 按实际冠位身份计算基础加成。专用盘和礼装仅在冠位战启用。
  // 兼容旧调用和旧榜单。新搜索与重放一律显式传入本次生效的己方冠位。
  const enabled = opts.activeGrandIds == null ? opts.grandQuest : opts.activeGrandIds.includes(svtId);
  if (enabled && g) sv.grand = true;
  if (opts.grandQuest && sv.grand) {
    sv.grandBoard = account.classBoards[g.board]?.enhanced ?? [];
    // 冠位技能盘的条件可能按好几个职阶合计（Laplace 的 CondParamRangeTargetId 是职阶列表），所以把所有职阶的统计值都传过去
    if (Object.keys(account.classStats ?? {}).length) sv.grandStats = { byClass: account.classStats };
    if (g.bondCeNp50) sv.bondCeNp50 = true;
    else sv.bondCe = true;
  }
  return sv;
}
