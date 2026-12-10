import { isDeepStrictEqual } from 'node:util';
import { engineServant } from '../account/toplogin.js';
import { svtAllowed } from '../core/input.js';
import { createSupportConfig } from './supportConfig.js';
import { normalizeBattleOptions, applyBattleBoards, meetsCoverage } from './battleOptions.js';
import { inventory } from './inventory.js';
import { auditInventoryLayout } from './auditInventory.js';
import { applyTier } from './tiers.js';

// 复核与替代人选测试共用。按榜单实际通过档组队，保留锁定站位和魔术礼装。
// fresh：后排“可换成”核对时换过的格子（rearSwaps.js）。这些格按账号现有练度重新组队，不和保存的出击配置比对。
export function replayRequest({ entry, quest, data, account, support = entry.support, locks = {}, baseOnly = false, fresh = [] }) {
  // 新实战计算的结果（SPEC 第 10 节 2026-12-10）：用照搬核对时存下的出击配置，不按账号重建
  // （计算基准可能比账号高，例如宝具等级、冠位加成，按账号重建会对不上）。只模拟前排三人。
  const stored = entry.verification?.request;
  if (stored) {
    const base = { quest: { ...stored.quest }, team: structuredClone(stored.team), mysticCode: stored.mysticCode ?? null,
      options: { ...stored.options, hands: true } };
    if (baseOnly) return base;
    throw Error('新实战计算的结果按最弱牌规则核对，没有按全部发牌的手牌打法，不能这样重放');
  }
  const q = data.quests.find(x => x.id === quest.id);
  if (!q) throw Error('复核关卡不在当前数据中');
  const grandQuest = q.kind === 'grand';
  const activeGrandIds = quest.activeGrandIds;
  if (activeGrandIds != null && (!Array.isArray(activeGrandIds) || (grandQuest && activeGrandIds.length !== 1) ||
      activeGrandIds.some(id => !account.grands.some(g => g.svtId === id && (!grandQuest || g.key === q.grand?.key)))))
    throw Error('榜单中的生效冠位与账号不符');
  if (grandQuest && activeGrandIds == null && account.grands.filter(g=>g.key===q.grand?.key).length > 1)
    throw Error('旧榜单未记录双冠位中本次使用哪一骑，请重新计算');
  function ownCE(id, saved) {
    if(saved && saved.id!==id) throw Error("保存的礼装副本与站位不符");
    if(saved) return {...saved};
    if (id == null) return undefined;
    const ce = account.ces[id];
    return { id, lv: ce?.lv ?? 1, limitBreak: (ce?.limitCount ?? 0) >= 4 };
  }
  if(entry.layout.some(c=>c?.ceBuilds))
    auditInventoryLayout(inventory(data,account,{}),entry.layout,locks.cells);
  const front = entry.layout.slice(0, 3);
  if (front.length !== 3 || front.some(c => !['own', 'support'].includes(c?.kind)) ||
      front.filter(c => c.kind === 'support').length !== Number(entry.supFront)) {
    throw Error('复核需要与榜单一致的三人首发');
  }
  const same=(a,b)=>isDeepStrictEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)));
  const slots=entry.currentTeam?.slice(3).some(Boolean)?entry.layout:front;
  const team = slots.map((c,index) => {
    if(c==null) {
      if(entry.currentTeam?.[index]) throw Error('保存的队伍与空位不一致');
      return null;
    }
    const [a, b] = c.ces;
    if (c.kind === 'support') {
      const sv = data.servants.find(x => x.id === support);
      if (!sv) throw Error(`找不到助战 ${support}`);
      const cfg = createSupportConfig(locks, {
        grandQuest, supports:data.servants.filter(x => !locks.supportIds || locks.supportIds.includes(x.id)),
        data, supportSlots:grandQuest ? 2 : 1,
      });
      const s = applyBattleBoards(cfg.build(support, c, !!entry.supportBondCeNp50), grandQuest, quest.battleOptions);
      const form=support===entry.support?c.battleForm:quest.battleForms?.['s'+support];
      if(form!=null)s.battleForm=form;
      if (support === entry.support && entry.supportBuild && !fresh.includes(index) &&
          !isDeepStrictEqual(JSON.parse(JSON.stringify(s)), JSON.parse(JSON.stringify(entry.supportBuild))))
        throw Error('保存的助战配置与重建结果不一致');
      return s;
    }
    const s = engineServant(account, c.id, data, { grandQuest, activeGrandIds, ce: ownCE(a,c.ceBuilds?.[0]) });
    if (!s) throw Error(`账号缺少首发从者 ${c.id}`);
    if(c.battleForm!=null)s.battleForm=c.battleForm;
    if (grandQuest && s.grand) {
      if (b != null) s.equip3 = ownCE(b,c.ceBuilds?.[1]);
      delete s.bondCe;
      delete s.bondCeNp50;
      s[entry.ownBondCeNp50 ? 'bondCeNp50' : 'bondCe'] = true;
    }
    if((entry.currentTeam || entry.battleTeam) && !fresh.includes(index)){
      const original=applyBattleBoards(s,grandQuest,quest.battleOptions);
      const saved=entry.battleTeam?.[index];
      if(!saved || !entry.currentTeam?.[index] || !same(original,entry.currentTeam[index]))
        throw Error('账号、礼装副本或站位与保存的出击配置不同，请重新搜索');
      const identity=x=>{
        const copy=structuredClone(x);
        for(const k of ['lv','skillLvs','appendLvs','hpFou','atkFou','cardStrengthens','commandCodes']) delete copy[k];
        for(const k of ['ce','equip3']) if(copy[k]) delete copy[k].lv;
        return copy;
      };
      if(!same(identity(saved),identity(original))) throw Error('保存的培养改变了固定出击条件');
      return structuredClone(saved);
    }
    return applyBattleBoards(applyTier(s, fresh.includes(index) ? 'current' : entry.lowestTier).sv, grandQuest, quest.battleOptions);
  });
  while(team.length<6) team.push(null);
  const keep=t=>t.map((x,i)=>fresh.includes(i)?null:x);
  if(entry.battleTeam && support===entry.support && !same(keep(entry.battleTeam),keep(team)))
    throw Error('保存的战斗队伍与站位不一致');
  const mc = entry.mysticCode;
  const byHand = entry.verification.kind === 'byHand';
  const base = {
    quest: { id: quest.id, phase: quest.phase,...(quest.enemyHash?{enemyHash:quest.enemyHash}:{}) }, team,
    mysticCode: mc ? { id: mc.id, level: mc.level } : null,
    ...((quest.battleOptions || quest.proveHands || byHand) && {
      options: { ...normalizeBattleOptions(quest.battleOptions,quest.id),
        fullBoards:quest.battleOptions?.fullBoards===true, manualEvent:quest.battleOptions?.manualEvent===true, hands: byHand || !!quest.proveHands,...(entry.verification.strategy?.model==="simple-1"&&{simpleRules:true}) },
    }),
  };
  if (baseOnly) return base;
  if (byHand) {
    if (!entry.verification.strategy) throw Error('缺少需要重放的手牌策略');
    return { ...base, mode:'replayHands', strategy:entry.verification.strategy };
  }
  return { ...base, mode:'verify', hintOnly:true, quick:true, screen:true, budgetSeconds:20, hintPlan:entry.verification.plan };
}

// 更换助战后 NP 和星等观测可以不同。动作、目标、顺序和完整通关必须逐项一致。
const actions = plan => plan.map(({ after, ...action }) => action);
export function checkReplay(req, r) {
  if (req.mode === 'replayHands') {
    const sameActions = !!req.strategy && isDeepStrictEqual(r.strategy, req.strategy);
    const covered = meetsCoverage(r,req.options.coverage);
    return { sameActions, sameTrace:sameActions, coveragePercent:r.coveragePercent, coverageFraction:r.coverageFraction,
      replayOK:r.ok === true && r.status === 'pass' && r.kind === 'byHand' && r.proofModel === 'hands-v1' &&
        r.replayVerified === true && sameActions && covered };
  }
  const sameActions = Array.isArray(req.hintPlan) && req.hintPlan.length > 0 &&
    Array.isArray(r.plan) && r.plan.every((w, i) => w?.wave === i + 1 &&
      Array.isArray(w.skills) && Array.isArray(w.nps) && w.nps.length > 0) &&
    isDeepStrictEqual(actions(r.plan), actions(req.hintPlan));
  return {
    sameActions,
    sameTrace: sameActions && isDeepStrictEqual(r.plan, req.hintPlan),
    replayOK: r.ok === true && r.status === 'pass' && r.hintHit === true &&
      r.replayVerified === true && sameActions && r.waves === r.plan.length,
  };
}

// 搜索结束后单独执行。每榜的 limit 和 attempted 只计替代人选，原助战也会重放。
export async function verifySubstitutes({ result, engine, data, account, supportIds, limit = 10 }) {
  if (!Number.isInteger(limit) || limit < 0) throw Error('替代助战数量必须是非负整数');
  if (supportIds != null && (!Array.isArray(supportIds) || !supportIds.every(Number.isInteger))) {
    throw Error('替代助战候选须为整数 ID 列表');
  }
  const quest = { ...result.quest, battleOptions:result.quest.battleOptions ?? result.battleOptions,
    proveHands:result.quest.proveHands ?? result.stats?.proof?.hands };
  const q = data.quests.find(x => x.id === quest.id);
  if (!q) throw Error('复核关卡不在当前数据中');
  const restr = q.kind ? null : q.r?.[quest.phase];
  const locks = result.locks ?? {};
  const allowed = new Set(data.servants.filter(s => svtAllowed(q, s, restr) &&
    (!locks.supportIds || locks.supportIds.includes(s.id))).map(s => s.id));
  const candidates = [...new Set(supportIds ?? locks.supportIds ?? allowed)].filter(id => allowed.has(id));
  const cache = new Map(), rows = [];
  for (const [scope, board] of Object.entries({ global: result, ...result.preferred })) {
    const entry = board.tiers.current?.results[0];
    if (!entry || (!entry.supFront && entry.supportRole!=='verifiedRear')) continue;
    const original = entry.support;
    const slot = entry.layout.findIndex(c => c?.kind === 'support') + 1;
    const wrong=row=>['front','back'].includes(row) && (row==='front')!==entry.supFront;
    if ((slot<=3)!==entry.supFront || !allowed.has(original) || restr?.npcSupport || wrong(restr?.supportRow) ||
        wrong(locks.supportRow) || (locks.supportSlot && slot !== locks.supportSlot)) {
      throw Error(`${scope} 原助战不符合候选范围或站位`);
    }
    const grandQuest = q.kind === 'grand';
    const cfg = createSupportConfig(locks, {grandQuest, supports:data.servants.filter(s => allowed.has(s.id)),
      data, supportSlots:grandQuest ? 2 : 1});
    // 换人后突破状态改变会影响羁绊，不能沿用该分数。
    const equipment = entry.layout[slot - 1].ces;
    const alternatives = candidates.filter(id => id !== original && equipment.every((ce,i) =>
      ce == null || cfg.profile(id).ceMlb[i] === cfg.profile(original).ceMlb[i])).slice(0, limit);
    const confirmed = [];
    for (const support of [original, ...alternatives]) {
      const req = replayRequest({ entry, quest, data, account, support, locks });
      const key = JSON.stringify(req);
      if (!cache.has(key)) cache.set(key, checkReplay(req, await engine.request(req)).replayOK);
      if (cache.get(key)) confirmed.push(support);
      else if (support === original) throw Error(`${scope} 原助战未通过原打法复核`);
    }
    rows.push({ scope, original, confirmed, attempted: alternatives.length,
      note: '仅复核当前档榜首。确认名单含原助战，按搜索预设练度、相同礼装和原操作重放。尝试数仅计替代人选。未确认者仍可能有其他打法。' });
  }
  return rows;
}
