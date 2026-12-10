// 打法：把验证过的手牌策略化简成每种情况下的几条规则，全部用图标显示（SPEC 第 10 节 2026-12-07）。
// 算法见 src/solver/playbook.js（归纳）和 playbook-verify.js（引擎审核）。这里只管显示：
// 每种情况一段；规则写成“如果手里……否则……”；每条规则分“选敌人 / 开技能 / 出卡 / 要求 / 接下来”几行。
// “要求”来自引擎核对过的约束：必须出哪些卡，其余任意（约束为空就是随便出）。没有约束时按挑卡顺序写。
import { useMemo } from 'preact/hooks';
import { describeCon, describeLiteral, summarize } from '../solver/playbook.js';
import { Help } from './help.jsx';
import { CARD_TYPES, CardIcon, ChainView, NpIcon, PhysicalCard, SkillActions, SvtIcon } from './icons.jsx';

import { coverageLabel } from '../solver/playbook-verify.js';
// 占比四舍五入到整数，只是让人知道哪条常见
const share = (v) => (v >= 0.995 ? '几乎全部' : v < 0.005 ? '不到 1%' : '约 ' + Math.round(v * 100) + '%') + '的发牌';
const STEP = ['①', '②', '③', '④', '⑤'];
const CON_HELP = '宝具位置固定。允许的补卡在末面同样通关，在中间面产生相同的后续战斗状态，因此可以连续按各面的要求选卡。';

export function Playbook({ strategy, team, mc, data, audit, fullFraction, auditing, bare = false }) {
  // 有审核结果时直接显示审核过的规则；没有时显示未验证的归纳（只模仿完整打法的选法）
  const s = useMemo(() => {
    if (audit?.waves) return { waves: audit.waves, full: audit.full };
    try { return summarize(strategy); } catch (e) { return { error: String(e.message ?? e) }; }
  }, [strategy, audit]);
  if (!s) return null;
  if (s.error) return <p class="warn">打法归纳失败：{s.error}。请用下面的完整查表。</p>;
  const byGid = new Map(s.waves.map((w) => [w.gid, w]));
  const steps = (u) => [...u.rules.map((r) => [r.when, r.key]), [u.rules.length ? 'else' : null, u.fallback]];
  // 同一段的几种情况，按上游规则提到它们的先后排字母（规则从上往下读，情况 A、B、C 也按这个顺序出现）
  const letters = new Map(), used = new Map();
  const name = (gid) => { if (letters.has(gid)) return; const seg = gid.split(':')[0]; letters.set(gid, used.get(seg) ?? 0); used.set(seg, (used.get(seg) ?? 0) + 1); };
  const waves = [];
  for (const si of [...new Set(s.waves.map((w) => w.si))].sort((a, b) => a - b)) {
    const here = s.waves.filter((w) => w.si === si);
    here.forEach((w) => { if (waves.length === 0) name(w.gid); });
    here.sort((a, b) => (letters.get(a.gid) ?? 99) - (letters.get(b.gid) ?? 99));
    for (const w of here) { name(w.gid); waves.push(w); for (const [, key] of steps(w)) { const a = w.actions[key]; if (a?.nextGid) name(a.nextGid); } }
  }
  for (const w of waves) w.letter = letters.get(w.gid);
  // 每种情况是从哪些规则走过来的（给情况配一句看得懂的说明）
  const origin = new Map();
  for (const u of waves) for (const [when, key] of steps(u)) {
    const a = u.actions[key];
    if (!a?.nextGid || a.redraw) continue;
    if (!origin.has(a.nextGid)) origin.set(a.nextGid, []);
    origin.get(a.nextGid).push({ from: u, when, action: a });
  }
  const props = { root: strategy, team, mc, data, byGid };
  const split = s.waves.some((w) => w.cases > 1);
  return <div class="playbook">
    <div class="pb-title">{!bare && <b>打法</b>}
      {audit ? <span class="small">照着打：引擎已验证 <b>{coverageLabel(audit.coverageFraction)}</b>{fullFraction && '（完整打法 ' + coverageLabel(fullFraction) + '）'}</span>
        : auditing ? <span class="small muted">正在请引擎验证这份打法……</span>
        : <span class="small muted">尚未验证</span>}
      <Help>每一段从上往下对：先看“如果”的条件，第一条对上的就照着打，都对不上就按“否则”。
        {split && '有的面分成几种情况：前面的规则会写明“接下来按哪种情况打”，照着找对应的那一段。'}
        覆盖率按发牌概率计算，显示值向下取到一位小数。需要逐手操作时可从第一面开始使用完整查表。</Help>
    </div>
    {waves.map((w) => <div class="pb-wave">
      <div class="pb-head"><b>{title(w)}</b>
        {w.cases > 1 && <span class="pb-share">{share(w.weight).replace('的发牌', '的对局会走到这里')}</span>}
        {w.fixed && <span class="chip info">每次都一样</span>}</div>
      {w.cases > 1 && origin.has(w.gid) && <div class="pb-line sub"><span class="pb-tag">什么时候</span>
        <span>{origin.get(w.gid).slice(0, 3).map((o, i) => <>{i > 0 && <span class="when">或</span>}<Origin o={o} root={strategy} team={team} /></>)}</span></div>}
      {w.hand && <div class="pb-line"><span class="pb-tag">手牌固定</span>
        <span class="cards">{w.hand.map((id) => <PhysicalCard root={strategy} id={id} team={team} />)}</span></div>}
      {w.rules.map((r) => <Rule when={r.when} share={r.share} action={w.actions[r.key]} fill={w.fills[r.key]} wave={w} {...props} />)}
      <Rule when={w.rules.length ? 'else' : null} share={w.fallbackShare} action={w.actions[w.fallback]} fill={w.fills[w.fallback]} wave={w} {...props} />
    </div>)}
  </div>;
}

/** 段落名：第 2 面 / 第 2 面 · 换牌后 / 第 2 面 · 第 1 次换牌后 */
function segment(wave, phase, redraws) {
  if (!phase) return '第 ' + wave + ' 面';
  return '第 ' + wave + ' 面 · ' + (redraws > 1 ? '第 ' + phase + ' 次换牌后' : '换牌后');
}
const letter = (k) => String.fromCharCode(65 + k);
/** 一种情况的标题：这一段只有一种情况时不写“情况” */
const title = (w) => segment(w.wave, w.phase, w.redraws) + (w.cases > 1 ? ' · 情况 ' + letter(w.letter ?? w.case) : '');

function Conditions({ when, root, team }) {
  return <>{when.map((l, i) => <>{i > 0 && <b>并且</b>}<Literal lit={describeLiteral(l, root)} root={root} team={team} /></>)}</>;
}

/** 约束里的一张卡：某骑的某色卡，或某一张具体的卡 */
function ConCard({ f, root, team }) {
  return f.card != null ? <PhysicalCard root={root} id={f.card} team={team} /> : <CardIcon sv={team[f.pos]} type={f.type} />;
}
/** 普通卡的要求：“随便出” / “必须有 X，其余任意” / “第 2 张必须是 X，其余任意”。slots：这条打法的三张（宝具或普通卡） */
function Con({ con, slots, root, team }) {
  const feats = describeCon(con);
  // 第 j 张普通卡是出卡顺序里的第几张
  const order = slots.map((x, i) => (x.fill ? i + 1 : 0)).filter(Boolean);
  if (!feats.length) return <span><b>随便出</b>，{order.length > 1 ? '哪几张、什么顺序都行' : '哪一张都行'}。</span>;
  const has = feats.filter((f) => f.kind === 'has'), at = feats.filter((f) => f.kind === 'slot');
  return <span class="con">
    {has.length > 0 && <><span class="when">必须有</span>{has.map((f) => <ConCard f={f} root={root} team={team} />)}</>}
    {at.map((f) => <><span class="when">{has.length ? '，' : ''}第 {order[f.slot]} 张必须是</span><ConCard f={f} root={root} team={team} /></>)}
    {feats.length < order.length ? <span class="when">，其余任意。</span> : <span class="when">。</span>}
  </span>;
}
/** 一种情况是从哪条规则走过来的 */
function Origin({ o, root, team }) {
  const feats = o.action.con ? describeCon(o.action.con) : [];
  return <span class="lit"><span class="when">{title(o.from)}</span>
    {feats.length ? <><span class="when">出了</span>{feats.map((f) => <ConCard f={f} root={root} team={team} />)}</>
      : Array.isArray(o.when) ? <Conditions when={o.when} root={root} team={team} />
      : <span class="when">{o.when === 'else' ? '走了“否则”那条' : '之后'}</span>}
  </span>;
}

function Rule({ when, share: part, action, fill, wave, root, team, mc, data, byGid }) {
  if (!action) return null;
  const next = action.nextGid ? byGid.get(action.nextGid) : null;
  let n = 0;
  const tag = (text) => <span class="pb-tag">{STEP[n++] ?? ''} {text}</span>;
  // 敌人不止一个时，引擎给每个技能都记了当时选中的敌人。都一样就在技能行前面只写一次。
  const first = action.skills[0]?.enemyTarget;
  const sameEnemy = first != null && action.skills.every((x) => x.enemyTarget === first);
  const skills = sameEnemy ? action.skills.map(({ enemyTarget, ...x }) => x) : action.skills;
  const npEnemy = action.redraw ? null : action.enemyTarget;
  // 有引擎核对过的约束时写“必须出……，其余任意”；没有时按挑卡顺序写
  const hasCon = action.con !== undefined && fill?.k > 0;
  const fillRules = hasCon ? [] : fill?.rules ?? [];
  return <div class={'pb-rule' + (when ? ' cond' : '')}>
    {when && <div class="pb-when">
      {when === 'else' ? <b>否则</b> : <><b>如果</b><Conditions when={when} root={root} team={team} /></>}
      <span class="pb-share">{share(part ?? 0)}</span>
    </div>}
    {sameEnemy && <div class="pb-line">{tag('选敌人')}
      <span><span class="enemy-target">敌{first + 1}</span><span class="small muted">
        {npEnemy === first ? '开技能和放宝具都对着敌方 ' + (first + 1) + ' 号' : '开技能前点选敌方 ' + (first + 1) + ' 号'}</span></span></div>}
    <div class="pb-line">{tag('开技能')}<SkillActions list={skills} team={team} mc={mc} data={data} numbered /></div>
    {action.redraw ? <div class="pb-line">{tag('换牌')}<span>技能用完后会重新发牌，接着看「{next ? title(next) : '换牌后'}」</span></div> : <>
      {npEnemy != null && !(sameEnemy && npEnemy === first) && <div class="pb-line">{tag('选敌人')}
        <span><span class="enemy-target">敌{npEnemy + 1}</span><span class="small muted">放宝具前点选敌方 {npEnemy + 1} 号</span></span></div>}
      <div class="pb-line">{tag('出卡')}
        {wave.cards ? <ChainView cards={wave.cards} root={root} team={team} /> :
          <span class="cards">{action.slots.map((x, k) => <>
            {k > 0 && <span class="sep">→</span>}
            {x.np != null ? <NpIcon sv={team[x.np]} /> : <span class="fill-slot" title="按下面的要求选">卡</span>}
          </>)}</span>}
      </div>
      {hasCon && !wave.cards && <div class="pb-line sub"><span class="pb-tag">要求<Help>{CON_HELP}</Help></span>
        <Con con={action.con} slots={action.slots} root={root} team={team} /></div>}
      {!hasCon && !wave.cards && fill?.k > 0 && (fillRules.length
        ? <div class="pb-fills">
            {fillRules.map((r) => <div class="pb-fill-rule">
              <div class="pb-when"><b>补卡：如果</b><Conditions when={r.when} root={root} team={team} />
                <span class="pb-share">{share(r.share ?? 0)}</span></div>
              <FillOrders orders={r.orders} k={fill.k} root={root} team={team} />
            </div>)}
            <div class="pb-fill-rule">
              <div class="pb-when"><b>补卡：否则</b><span class="pb-share">{share(fill.fallbackShare ?? 0)}</span></div>
              <FillOrders orders={fill.fallback} k={fill.k} root={root} team={team} />
            </div>
          </div>
        : <FillOrders orders={fill.fallback} k={fill.k} root={root} team={team} />)}
      {next && next.cases > 1 && <div class="pb-line"><span class="pb-tag">接下来</span>
        <span>按「<b>{title(next)}</b>」打</span></div>}
    </>}
  </div>;
}

/** 补卡顺序：第 j 张补卡用第 j 套顺序；各套一样时只写一行 */
function FillOrders({ orders, k, root, team }) {
  const same = orders.every((o) => JSON.stringify(o) === JSON.stringify(orders[0]));
  const rows = same ? [[null, orders[0]]] : orders.slice(0, k).map((o, j) => [j, o]);
  return <>{rows.map(([j, order]) => <div class="pb-line sub">
    <span class="pb-tag">{j == null ? '补卡顺序' : '第 ' + (j + 1) + ' 张补卡'}{j === 0 || j == null ? <Help>从左往右看，手里有哪张就先出哪张。{j == null ? '补满“卡”的空位为止。' : '第一张补卡按这一行挑，第二张按下一行挑（已经出掉的不算）。'}</Help> : null}</span>
    <span class="cards">{(order ?? []).slice(0, 9).map((id, x) => <>{x > 0 && <span class="sep">›</span>}<PhysicalCard root={root} id={id} team={team} /></>)}</span>
  </div>)}</>;
}

/** 条件：“手里有 X”“手里没有 X”“手里有 X ≥2 张” */
function Literal({ lit, root, team }) {
  const has = lit.op === '==' ? '手里没有' : '手里有';
  const count = lit.op !== '==' && lit.n > 1 ? '≥' + lit.n + '张' : '';
  let icon;
  if (lit.kind === 'card') icon = <PhysicalCard root={root} id={lit.id} team={team} />;
  else if (lit.kind === 'servantColor') icon = <CardIcon sv={team[lit.pos]} type={lit.type} />;
  else if (lit.kind === 'servant') icon = <><SvtIcon sv={team[lit.pos]} size={28} />的卡</>;
  else {
    const t = CARD_TYPES[lit.type];
    icon = <><span class={'cmd-letter inline ' + (t?.cls ?? '')}>{t ? t.name[0] : '?'}</span>卡</>;
  }
  return <span class="lit"><span class="when">{has}</span>{icon}{count}</span>;
}
