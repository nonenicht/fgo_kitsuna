// 读本这条线的基准配置（SPEC 第 10 节 2026-12-09、12-10）：账号里的五星按顶配算，并且带礼装。
//   宝具主力：120 级、宝具 5、技能和追加技能满、芙芙 2000、指令卡强化满；
//   暴击主力：100 级、宝具 2、技能满、芙芙 1000、没有追加技能和指令卡强化（只取普通卡样本）。
//   礼装：账号里攻击力最高的羁绊礼装，满级（用户 2026-12-10：“benchmark 他们本身就带着礼装，空着礼装没有什么意义”
//   “基准礼装按最高两千来算没问题”）。用户在编队里锁定了礼装时用锁定的，这里只管没锁定的默认值。
// 御主礼装不放进单人试伤，由选人按缺口挑（都按 10 级）。
import fs from 'node:fs';
import { engineServant } from '../../src/account/toplogin.js';
import { mysticCodeOptions } from '../../src/solver/mystic.js';
import { keyCodes } from '../../src/solver/planVerify.js';

export const DATA_DIR = 'D:/dev/chaldea-data/dist';
export const ENGINE_CACHE = 'D:/dev/engine-cache';

/** 基准礼装：账号持有的羁绊礼装里满级攻击力最高的一张（并列取编号小的）。返回 { ce: 引擎用的礼装, atk, name }。 */
export function benchCe(acc, data, dir = DATA_DIR) {
  const atk = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => /^craftEssences/.test(x))) {
    const j = JSON.parse(fs.readFileSync(dir + '/' + f, 'utf8'));
    for (const c of Array.isArray(j) ? j : Object.values(j)) atk.set(c.id, c.atkMax ?? 0);
  }
  const own = data.ces.filter((c) => c.bond && acc.ces[c.id]?.count > 0).sort((a, b) => (atk.get(b.id) ?? 0) - (atk.get(a.id) ?? 0) || a.id - b.id);
  if (!own.length) return { ce: undefined, atk: 0, name: '无' };
  return { ce: { id: own[0].id, lv: 100, limitBreak: true }, atk: atk.get(own[0].id) ?? 0, name: own[0].cn || own[0].jp };
}

/** 一位从者的基准配置。crit 为真时是暴击主力那一档。 */
export function benchServant(acc, id, data, ce, crit = false) {
  const base = { ...engineServant(acc, id, data, { grandQuest: false }), ce };
  if (!ce) delete base.ce;
  return crit
    ? { ...base, lv: 100, tdLv: 2, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, cardStrengthens: [0, 0, 0, 0, 0] }
    : { ...base, lv: 120, tdLv: 5, skillLvs: [10, 10, 10], appendLvs: [10, 10, 10, 10, 10], atkFou: 2000, hpFou: 2000, cardStrengthens: [500, 500, 500, 500, 500] };
}

/** 全部御主礼装按 10 级，去掉被完全盖过的。 */
export function benchAllCodes(dir = DATA_DIR) {
  const all = JSON.parse(fs.readFileSync(dir + '/mysticCodes.json', 'utf8'));
  return mysticCodeOptions(dir, Object.fromEntries((Array.isArray(all) ? all : Object.values(all)).map((m) => [m.id, 10]))).kept;
}
/** 账面和引擎用的御主礼装：按能力分层后每层最好的几件（planVerify.js 的 keyCodes）。 */
export function benchCodes(dir = DATA_DIR) {
  return keyCodes(benchAllCodes(dir));
}
