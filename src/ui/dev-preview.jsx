// 仅开发模式（npm run dev 后打开 #preview-playbook）：用真实策略样例预览实战结果的六格头像、
// 打法简表和按手牌查表的图标显示，不跑计算。正式构建时 main.jsx 里的 import.meta.env.DEV 为假，这个文件不会打包进去。
// 样例：引擎回归用例“剑冠美杜莎”（tests/fixtures/strategy-grand-saber-medusa.json）。
import { render } from 'preact';
import strategy from '../../tests/fixtures/strategy-grand-saber-medusa.json';
import threeWave from '../../tests/fixtures/strategy-3wave-94139009.json';
import threeAudit from '../../tests/fixtures/strategy-3wave-94139009.audit.json';
import medusaAudit from '../../tests/fixtures/strategy-grand-saber-medusa.audit.json';
import { HandView } from './hand-view.jsx';
import { BattleTeam } from './joint.jsx';
import { fieldTeam } from './icons.jsx';
import { Playbook } from './playbook-view.jsx';
import { verifyPlaybook } from '../solver/playbook-verify.js';
import { oralEngine, oralTree } from '../../tests/fixtures/oral-example.js';
import { Boards } from './joint.jsx';
import { RearSwaps } from './rear-swaps.jsx';
import { setRefineState } from './refine-store.js';
import { trainingChanges, trainingCost } from '../solver/training.js';

// #preview-result：结果卡片和精细降配对比表（SPEC 第 10 节 2026-12-07 的改版）。数值是造的，只看排版；打法用真实样例和审核结果。
export async function previewResult(el) {
  const data = await fetch('/.cache/client/site-data/data.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)
    ?? await fetch('./data/data.json').then((r) => r.json());
  const build = (svtId, lv, s3, atkFou) => ({ svtId, lv, skillLvs: [10, 10, s3], appendLvs: [0, 10, 0, 0, 0], atkFou, hpFou: 1000, cardStrengthens: [0, 0, 0, 0, 0] });
  const currentTeam = [build(105600, 90, 6, 1000), build(105500, 80, 10, 1000), { support: true }];
  const team = (f) => { const t = structuredClone(currentTeam); f(t); return t; };
  const raised = team((t) => { t[0].lv = 100; t[0].skillLvs[2] = 10; t[1].atkFou = 2000; });
  const verification = { kind: 'byHand', replayVerified: true, strategy, coverageFraction: ['1', '1'], coveragePercent: 100, playbook: medusaAudit };
  const base = {
    layout: [{ kind: 'own', id: 105600, ces: [9308100] }, { kind: 'own', id: 105500, ces: [9308120] }, { kind: 'support', ces: [9308100, null] }, null, null, null],
    support: 105600, supFront: true, mysticCode: { id: 210, level: 10, name: '決戦用カルデア制服' },
    currentTeam, battleTeam: raised, verification, bond: 16520, lowestTier: 'custom', key: 'a',
    training: trainingChanges(currentTeam, raised),
    supportBuild: { lv: 90, tdLv: 1, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, ce: { id: 9308100, limitBreak: true } },
    scoreDetails: { cost: 44, total: 33040, rows: [{ id: 105600, bond: 16520 }, { id: 105500, bond: 16520 }] },
  };
  const second = { ...base, key: 'b', bond: 16380, lowestTier: 'current', training: [], battleTeam: currentTeam, mysticCode: { id: 1, level: 10, name: '魔術礼装･カルデア' } };
  const rows = [
    team((t) => { t[0].lv = 100; }),
    team((t) => { t[0].skillLvs[2] = 10; t[1].atkFou = 2000; }),
    team((t) => { t[1].lv = 90; t[1].atkFou = 1100; }),
  ].map((t) => ({ team: t, tier: 'custom', cost: trainingCost(currentTeam, t), changes: trainingChanges(currentTeam, t), verification }));
  setRefineState(base, { result: { rows, complete: true, openUnknown: 0, pending: 0, stopped: null, reason: '', stats: { started: 57, excluded: 41 } } });
  const bound = (upper, bond) => ({ upper, gap: upper - bond, gapPercent: 100 * (upper - bond) / 17000, proven: upper === bond, npUpper: upper, npGap: upper - bond, npGapPercent: 0, npProven: upper === bond });
  const result = {
    quest: { id: 94139009, phase: 1, name: '样例关卡', battleOptions: { coverage: 100 } }, initialUpper: 17000,
    stats: { ms: 734000, fronts: 412, stopReason: 'complete', targetScope: 'global', targetRank: 2, pool: 87, supports: 120, goalProven: true,
      proof: { enabled: true, hands: true, active: true, slices: 3021, nodes: 88123, exhausted: 340, unknown: 0, closed: 412 } },
    tiers: { custom: { name: '按上限培养', results: [base, second], rankBounds: [bound(16520, 16520), bound(16380, 16380)], remainingUpper: 16380, npRemainingUpper: 16380 } },
    battleOptions: { coverage: 100, random: 900, probability: 100, critAll: 42, critFocus: 25, extraBuffs: {} }, milestones: [],
    // 已验证但没占名次的：一套在第 1、2 名之间，两套比第 2 名低
    verifiedArchive: [
      { ...base, key: 'x1', archiveId: 'x1', bond: 16450, scopes: ['global'], mysticCode: { id: 20, level: 10, name: '魔術礼装･カルデア戦闘服' } },
      { ...second, key: 'x2', archiveId: 'x2', bond: 16200, scopes: ['global'] },
      { ...second, key: 'x3', archiveId: 'x3', bond: 16100, scopes: ['global'] },
    ],
  };
  const run = { result, locks: {}, account: {}, profileName: '样例账号', unlimited: true, minutes: 15,
    settings: { cells: [null, null, null, null, null, null], training: {}, topN: 2, autoRefine: { on: true, count: 2, minutes: 5 } } };
  render(<div class="app"><h2>开发预览 · 实战结果卡片（数值是造的，只看排版）</h2>
    <section class="card joint"><Boards data={data} run={run} busy={false} stopping={false} stop={() => {}} onFavorite={() => {}} /></section>
    <h3>后排可换成（造的数据，只看排版）</h3>
    <section class="card joint"><div class="battle-output">
      <RearSwaps data={data} e={base} run={run} runLocal={async () => {}} blocked=""
        preview={{ slots: [
          { index: 3, kind: 'own', svt: 105500, svtAlts: data.servants.filter((x) => x.traits?.includes(100)).slice(0, 15).map((x) => x.id),
            ces: [{ k: 0, id: 9308120, alts: [{ id: 9308100 }, { id: null }] }] },
          { index: 5, kind: 'support', svt: 105600, svtAlts: data.servants.slice(0, 30).map((x) => x.id), ces: [{ k: 0, id: 9308100, alts: [] }] },
        ] }} />
    </div></section>
  </div>, el);
}

export async function previewPlaybook(el) {
  // 带技能图标的新数据（npm run data 生成到 .cache/client/site-data；没有就用 public/data，图标退回文字）
  const data = await fetch('/.cache/client/site-data/data.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)
    ?? await fetch('./data/data.json').then((r) => r.json());
  const entry = {
    layout: [
      { kind: 'own', id: 105600, ces: [9308100, 9308110] },
      { kind: 'own', id: 105500, ces: [9308120] },
      { kind: 'support', ces: [9308100, null] },
      null, null, null,
    ],
    support: 105600,
    mysticCode: { id: 210, level: 10, name: '決戦用カルデア制服' },
    verification: { kind: 'byHand', strategy, coverageFraction: ['1', '1'], playbook: medusaAudit },
  };
  const threeEntry = {
    layout: [{ kind: 'own', id: 2800100, ces: [] }, { kind: 'own', id: 2801100, ces: [] }, { kind: 'own', id: 2800900, ces: [] }, null, null, null],
    mysticCode: { id: 1, level: 10, name: '魔術礼装･カルデア' },
  };
  // 用户口述的例子：造完整的表（主手 = 1 号从者，卡色用真实样例的），再让算法推回规则。假引擎，不是真实战斗
  const oral = oralTree(strategy.cardTypes);
  const oralAudit = await verifyPlaybook({ strategy: oral, request: {}, engine: oralEngine(strategy.cardTypes) });
  render(<div class="app">
    <h2>开发预览 · 实战结果和打法（样例：剑冠美杜莎）</h2>
    <p class="small muted">数据 {data.generatedAt} · {data.servants[0]?.si ? '有技能图标' : '旧数据，没有技能图标'}</p>
    <BattleTeam data={data} e={entry} support={105600} params={null} />
    <HandView verification={entry.verification} data={data} entry={entry} />
    <h3>真实样例：三面本（关卡 94139009，引擎验证通过，整场发牌覆盖 100%）</h3>
    <p class="small muted">奥伯龙、堤丰·厄斐墨洛斯、Phantasmoon，魔术礼装·迦勒底。来自引擎逐面回归用例（带额外攻击加成）。</p>
    <Playbook strategy={threeWave} team={fieldTeam(data, threeEntry)} mc={threeEntry.mysticCode} data={data} audit={threeAudit} />
    <h3>用户口述的例子：从完整的表推回规则</h3>
    <p class="small muted">完整的表有 2751 + 3003 × 4 种发牌的具体出法，“任意”的卡是随机挑的；引擎是按口述规则运作的假引擎。主手是 1 号位的从者。</p>
    <Playbook strategy={oral} team={fieldTeam(data, entry)} mc={entry.mysticCode} data={data} audit={oralAudit} />
    <h3>手搭样例：第 1 面的手牌决定第 2 面按哪种情况打</h3>
    <p class="small muted">第 1 面手里有 1 号的 B 卡就开技能并出它，之后第 2 面要先开魔术礼装技能；没有就走另一种。不是真实计算结果，没有经过引擎验证。</p>
    <Playbook strategy={branching(strategy)} team={fieldTeam(data, entry)} mc={entry.mysticCode} data={data} />
    <h3>手搭样例：同一面换两次牌（2026-12-07 用户截图的结构）</h3>
    <p class="small muted">一技能后手牌锁成 1 号的五张；二技能给 2 号后手牌锁成 2 号的五张；再开技能、放宝具。不是真实计算结果。</p>
    <Playbook strategy={twoRedraws(strategy)} team={fieldTeam(data, entry)} mc={entry.mysticCode} data={data} />
  </div>, el);
}

// 有分歧的手搭策略：第 1 面有没有 4 号卡（1 号的 B 卡）决定第 2 面走哪个节点
function branching(real) {
  const meta = { cardClasses: real.cardClasses, cardTypes: real.cardTypes, cardCodes: real.cardCodes, cardStrengthens: real.cardStrengthens };
  const card = (id) => ({ svt: Math.floor(id / 5), card: id % 5, type: real.cardTypes[id] });
  const NP = { np: 0 };
  const w2 = (skills) => ({ wave: 2, totalWays: 100, resetDeck: true, branches: [
    { hand: [0, 3, 5, 7, 10], ways: 60, skills, cards: [NP, card(3), card(0)] },
    { hand: [1, 3, 8, 9, 12], ways: 40, skills, cards: [NP, card(3), card(9)] }] });
  const a = [{ svt: 0, skill: 0 }, { svt: 1, skill: 1, target: 0 }], b = [{ svt: 0, skill: 1 }];
  return { ...meta, wave: 1, totalWays: 100, branches: [
    { hand: [4, 0, 5, 7, 10], ways: 30, skills: a, cards: [NP, card(4), card(0)], nextId: 'crit' },
    { hand: [4, 3, 8, 9, 12], ways: 25, skills: a, cards: [NP, card(4), card(3)], nextId: 'crit' },
    { hand: [0, 3, 5, 7, 10], ways: 25, skills: b, cards: [NP, card(3), card(0)], nextId: 'plain' },
    { hand: [1, 3, 8, 9, 12], ways: 20, skills: b, cards: [NP, card(3), card(9)], nextId: 'plain' },
  ], nodes: { crit: w2([{ mc: 0 }]), plain: w2([]) } };
}

// 和用户截图结构相同的手搭策略：沿用真实样例的卡色、强化和等价卡
function twoRedraws(real) {
  const meta = { cardClasses: real.cardClasses, cardTypes: real.cardTypes, cardCodes: real.cardCodes, cardStrengthens: real.cardStrengthens };
  const card = (id) => ({ svt: Math.floor(id / 5), card: id % 5, type: real.cardTypes[id] });
  const s1 = [{ svt: 0, skill: 0 }];
  return { ...meta, wave: 1, totalWays: 100, branches: [
    { hand: [0, 5, 6, 10, 11], ways: 60, skills: s1, redrawId: 'self' },
    { hand: [1, 2, 7, 12, 13], ways: 40, skills: s1, redrawId: 'self' },
  ], nodes: {
    self: { wave: 1, totalWays: 1, resetDeck: true, forced: true, branches: [
      { hand: [0, 1, 2, 3, 4], ways: 1, skills: [{ svt: 0, skill: 1, target: 1 }], redrawId: 'grand' }] },
    grand: { wave: 1, totalWays: 1, resetDeck: true, forced: true, branches: [
      { hand: [5, 6, 7, 8, 9], ways: 1, skills: [{ svt: 1, skill: 0 }, { svt: 1, skill: 2 }, { mc: 0 }], enemyTarget: 1,
        cards: [{ np: 1 }, card(9), card(7)], nextId: 'w2' }] },
    w2: { wave: 2, totalWays: 10, resetDeck: true, branches: [
      { hand: [0, 5, 6, 7, 8], ways: 6, skills: [{ svt: 0, skill: 2 }], cards: [{ np: 1 }, card(5), card(6)] },
      { hand: [5, 6, 7, 8, 10], ways: 4, skills: [], cards: [{ np: 1 }, card(5), card(6)] }] },
  } };
}
