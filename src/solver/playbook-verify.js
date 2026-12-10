// 打法的第二层（SPEC 第 10 节 2026-12-07）：请引擎的“审核打法”模式（auditPolicy）做两件事。
//   1. 把完整打法原样审核一遍：引擎对每手牌把“宝具位置不变、普通卡任意选任意排”的所有出法各模拟一回合，
//      报出和完整打法的出法效果相同的那一组（末面同样通关，中间面后继状态完全相同）。
//   2. 第一层据此把每手牌概括成约束（“必须出哪些卡，其余任意”）并归纳出规则；把规则转成一份策略再审核：
//      打不过的发牌、以及“其余任意”对某手牌不成立的，加大分量重新归纳，再审，几轮收敛（反例引导的细化）。
// 界面只显示审核过的规则。只在已经过关的结果上、用户点开打法时才做（由本机服务调用）。
// 审核结论只影响打法栏的写法，不参与搜索和证明，不改变这套配置过不过关。
//
// 转成策略的依据：牌库怎么发只取决于抽到了哪些牌（打出去的和没打的都会弃掉），和出了哪几张无关，
// 所以可以沿用完整打法的发牌结构，只把每一步的出法换成规则给出的出法。暴击和卡色由引擎按当时状态判断。
import { followingStep } from '../ui/hand-strategy.js';
import { conSound, decisionId, holdsCon, MAX_FILL_RULES, MAX_RULES, outline, summarize } from './playbook.js';
import { meetsCoverage } from './battleOptions.js';

/** 这条结果是否已经验证过关（完整打法独立重放通过、覆盖率达到所选门槛）。只有过关的结果才允许审核打法；
 *  界面发请求前和本机服务收到请求后都用它检查。 */
export function canAuditPlaybook(verification, coverage = 100) {
  return verification?.kind === 'byHand' && !!verification.strategy && verification.replayVerified === true &&
    meetsCoverage(verification, coverage);
}

const META = ['cardClasses', 'cardTypes', 'cardCodes', 'cardStrengthens'];
const shell = (node) => ({ wave: node.wave, totalWays: node.totalWays, coveragePercent: 100,
  ...(node.resetDeck && { resetDeck: true }), ...(node.forced && { forced: true }), ...(node.universal && { universal: true }),
  branches: [] });
/** 组装成引擎要的策略。引擎只在“整副牌”的策略里接受按编号引用下一面，其余情况把下一面直接嵌进分支 */
function assemble(root, refs, rootId) {
  const top = refs[rootId];
  delete refs[rootId];
  if (!root.universal) {
    for (const node of [top, ...Object.values(refs)]) for (const b of node.branches) {
      if (b.nextId != null) { b.next = refs[b.nextId]; delete b.nextId; }
    }
  }
  const meta = Object.fromEntries(META.filter((k) => root[k] !== undefined).map((k) => [k, root[k]]));
  return { ...meta, ...top, nodes: refs };
}

/** 完整打法原样转成待审核的策略：每个节点一份，分支 tag = 'n节点号:分支号' */
export function literalPolicy(root, sum) {
  const refs = {};
  const idOf = (node) => 'n' + sum.nodeIndex(node);
  for (const node of sum.nodes) {
    const out = shell(node);
    (node.branches ?? []).forEach((b, bi) => {
      const v = followingStep(root, b);
      const branch = { hand: b.hand, ways: b.ways, skills: (b.skills ?? []).map((x) => ({ ...x })), tag: idOf(node) + ':' + bi };
      if (v.redraw) { if (v.next) branch.redrawId = idOf(v.next); }
      else {
        branch.cards = (b.cards ?? []).map((c) => (c.np != null ? { np: c.np } : { svt: c.svt, card: c.card }));
        if (b.enemyTarget != null) branch.enemyTarget = b.enemyTarget;
        if (v.next) branch.nextId = idOf(v.next);
      }
      out.branches.push(branch);
    });
    refs[idOf(node)] = out;
  }
  return assemble(root, refs, idOf(root));
}

/** 引擎报的效果相同的出法 → 第一层用的格式 { '节点号:分支号': ['等价卡,等价卡', …] } */
export function allowedFrom(branchInfo, cls) {
  const allowed = {};
  for (const [tag, x] of Object.entries(branchInfo ?? {})) {
    if (tag[0] === 'n' && x?.cleared && Array.isArray(x.ok)) allowed[tag.slice(1)] = x.ok.map((ids) => ids.map(cls).join(','));
  }
  return allowed;
}

/** 按归纳的规则出牌的策略。发牌结构沿用完整打法；每个节点按“玩家以为自己所在的情况”用那种情况的规则出牌
 *  （玩家是照规则里写的“接下来进入哪种情况”走的，规则预测错了，后面就会按错的情况打，审核会照实模拟出来）。
 *  返回 { strategy, tags: 分支 tag → { id: 完整打法里对应的决定, g: 用的是哪种情况的规则, key, con, handClasses, copy },
 *         omitted: 没法转成策略的分支（算打不过）, mis: 副本号 → 把玩家带到错误情况的上游决定 } */
export function buildPolicy(root, sum) {
  const cls = sum.cls;
  const refs = {}, tags = new Map(), omitted = [], mis = new Map();
  const memo = new Map(), nodeIds = new Map();
  let n = 0;
  const idOf = (node) => { if (!nodeIds.has(node)) nodeIds.set(node, nodeIds.size); return nodeIds.get(node); };
  function copy(node, gid) {
    const key = idOf(node) + '|' + gid;
    if (memo.has(key)) return memo.get(key);
    const id = 'p' + n++;
    memo.set(key, id);
    const out = shell(node);
    refs[id] = out;
    const actual = sum.gidOf(node);
    (node.branches ?? []).forEach((b, bi) => {
      const tag = id + ':' + bi;
      const dec = sum.decide(gid, b.hand) ?? sum.decide(actual, b.hand);
      const handClasses = b.hand.map(cls);
      const me = decisionId(actual, handClasses);
      tags.set(tag, { id: me, ways: b.ways, g: gid, key: dec.key, con: dec.action.con, handClasses, redraw: !!dec.action.redraw, copy: id });
      const verified = followingStep(root, b);
      const skills = dec.action.skills.map((x) => ({ ...x }));
      const skip = (reason) => omitted.push({ tag, hand: b.hand, ways: b.ways, reason });
      // 下一个节点按规则预测的情况打；预测和完整打法不一致时记下来，下游打不过就回头加大这个决定的分量
      const child = (next) => {
        const real = sum.gidOf(next), pred = dec.action.nextGid;
        const use = pred != null && pred.split(':')[0] === real.split(':')[0] ? pred : real;
        const cid = copy(next, use);
        if (use !== real) { if (!mis.has(cid)) mis.set(cid, new Set()); mis.get(cid).add(me); }
        return cid;
      };
      if (dec.action.redraw) {
        // 换牌后的出法只有完整打法里有：技能必须和完整打法一样才能接着用它的换牌结构
        if (!verified.redraw || !verified.next || JSON.stringify(b.skills ?? []) !== JSON.stringify(dec.action.skills)) return skip('redraw');
        out.branches.push({ hand: b.hand, ways: b.ways, skills, redrawId: child(verified.next), tag });
        return;
      }
      if (verified.redraw || dec.fill == null) return skip(verified.redraw ? 'redraw' : 'fill');
      // 约束放过的出法都一样时，优先用完整打法自己的那一种（引擎重放时能共用的路径最多，审核更快）
      let fill = dec.fill;
      if (dec.action.con !== undefined) {
        const own = (b.cards ?? []).filter((c) => c.np == null).map((c) => cls(c.svt * 5 + c.card));
        if (own.length === fill.length && holdsCon(dec.action.con, own, root)) fill = own;
      }
      const left = [...b.hand];
      const fillIds = fill.map((c) => left.splice(left.findIndex((x) => cls(x) === c), 1)[0]);
      const cards = dec.action.slots.map((s) => {
        if (s.np != null) return { np: s.np };
        const id = fillIds.shift();
        return { svt: Math.floor(id / 5), card: id % 5 };
      });
      const branch = { hand: b.hand, ways: b.ways, skills, cards, tag,
        ...(dec.action.enemyTarget != null && { enemyTarget: dec.action.enemyTarget }) };
      if (verified.next) branch.nextId = child(verified.next);
      out.branches.push(branch);
    });
    return id;
  }
  const rootId = copy(root, sum.gidOf(root));
  return { strategy: assemble(root, refs, rootId), tags, omitted, mis };
}

/** “其余任意”逐手核对：规则的约束放过的每一种出法，都要在引擎这次报的效果相同的出法里。返回不成立的分支 */
export function looseBranches(tags, branchInfo, failures, root, cls) {
  const failed = new Set(failures.map((f) => f.tag));
  const out = [];
  for (const [tag, t] of tags) {
    if (t.redraw || t.con === undefined || failed.has(tag)) continue;
    const x = branchInfo?.[tag];
    const ok = x?.cleared && Array.isArray(x.ok) ? x.ok.map((ids) => ids.map(cls).join(',')) : null;
    if (!ok || !conSound(t.con, t.handClasses, x.k, ok, root)) out.push({ tag, ways: t.ways, reason: 'loose' });
  }
  return out;
}

const frac = (f) => (Array.isArray(f) ? [BigInt(f[0]), BigInt(f[1])] : [0n, 1n]);
const better = (a, b) => { const [an, ad] = frac(a), [bn, bd] = frac(b); return an * bd > bn * ad; };

/**
 * 审核并归纳打法。request：这条结果的出击输入（关卡、队伍、魔术礼装、发牌设置）。
 * 返回最好的一轮：{ waves: 审核过的规则（界面直接显示）, full: 完整打法的覆盖率（0–1）,
 *   coveragePercent / coverageFraction: 照规则打，引擎实测能通关的发牌比例, failureCount: 打不过的发牌数,
 *   looseCount: “其余任意”没核对通过的手牌数（这些手牌只验证了规则挑的那一种出法）, rounds, audits }
 */
// 每个允许的替换必须保持后继状态相同，才能跨面任意组合。
export const AUDIT_MODEL = 'same-successor-v1';
export function safeSummary(a, required = 100) {
  return a?.auditModel === AUDIT_MODEL && a.looseCount === 0 &&
    Array.isArray(a.coverageFraction) && meetsCoverage(a, required);
}
export function coverageLabel(f) {
  if (!Array.isArray(f) || f.length !== 2 || !f.every(x => /^\d+$/.test(String(x)))) return '未知';
  const [n,d] = f.map(BigInt);
  if (!d || n > d) return '未知';
  return Number(n * 1000n / d) / 10 + '%';
}
export async function verifyPlaybook({ strategy, request, engine, rounds = 4, signal, onProgress = () => {} }) {
  let audits = 0;
  const required = request.options?.coverage ?? 100;
  const ask = async (policy) => {
    const res = await engine.request({ ...request, mode: 'auditPolicy', strategy: policy, equivSeconds: 0 });
    audits++;
    if (res?.ok !== true || res.status !== 'audit') throw Error(String(res?.error ?? res?.reason ?? '打法审核失败'));
    if (res.equivalence?.widenedBranches || Object.values(res.branchInfo ?? {}).some(x => x?.widened > 0))
      throw Error('审核包含后继状态不同的替换，请使用完整查表');
    return res;
  };
  if (signal?.aborted) return null;
  // 1. 完整打法原样审核：拿到每手牌效果相同的出法
  const plain = outline(strategy);
  const allowed = allowedFrom((await ask(literalPolicy(strategy, plain))).branchInfo, plain.cls);
  // 2. 归纳成规则，审核，细化
  const boost = new Set();
  const bad = (x) => x.failureCount + x.looseCount;
  let best = null;
  for (let r = 0; r < rounds && !signal?.aborted; r++) {
    const sum = summarize(strategy, { allowed, boost: [...boost], maxRules: MAX_RULES + 4 * r, maxFillRules: MAX_FILL_RULES + 2 * r });
    const { strategy: policy, tags, omitted, mis } = buildPolicy(strategy, sum);
    const res = await ask(policy);
    const failures = [...omitted, ...(res.failures ?? [])];
    const loose = looseBranches(tags, res.branchInfo, failures, strategy, sum.cls);
    const round = { auditModel: AUDIT_MODEL, waves: JSON.parse(JSON.stringify(sum.waves)), full: sum.full,
      coveragePercent: res.coveragePercent, coverageFraction: res.coverageFraction,
      failureCount: omitted.length + (res.failureCount ?? 0), looseCount: loose.length, rounds: r + 1, audits,
      uncheckedCount: res.equivalence?.uncheckedBranches ?? 0 };
    if (!best || (safeSummary(round, required) !== safeSummary(best, required)
      ? safeSummary(round, required)
      : better(round.coverageFraction, best.coverageFraction) ||
        (!better(best.coverageFraction, round.coverageFraction) && bad(round) < bad(best)))) best = round;
    onProgress({ ...best, round: r + 1, audits });
    if (!bad(round)) break;
    let added = 0;
    for (const f of [...failures, ...loose]) {
      const t = tags.get(f.tag);
      if (!t) continue;
      // 这手牌照完整打法出；如果玩家是被上游规则带到了错误的情况，上游那些决定也照完整打法出
      for (const id of [t.id, ...(mis.get(t.copy) ?? [])]) if (!boost.has(id)) { boost.add(id); added++; }
    }
    if (!added) break;
  }
  return best && { ...best, audits };
}
