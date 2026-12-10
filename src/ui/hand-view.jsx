import {SimplePlan} from './simple-plan.jsx';
import { useState } from 'preact/hooks';
import { followingStep, matchHand } from './hand-strategy.js';
import { ChainView, PhysicalCard, SkillActions, fieldTeam } from './icons.jsx';
import { AUDIT_MODEL, safeSummary } from '../solver/playbook-verify.js';
import { Playbook } from './playbook-view.jsx';

// 按手牌查看已验证的打法。图标显示（SPEC 第 10 节 2026-12-07）：
//   指令卡 = 从者头像 + 彩色 B/Q/A，强化（例如 +500）和纹章另标；技能 = 头像 + 技能图标 → 目标头像。
// 卡号 0–14：前排第 ⌊id/5⌋ 格从者的第 id%5+1 张卡。
// 打法栏显示第二层（引擎审核过的打法，SPEC 第 10 节 2026-12-07）：审核结果存在 verification.playbook 里。
// 只有用户点开“打法”时才请引擎审核（onOpenPlaybook）；完整查表不用等审核。
// 只提取所有已覆盖分支一致的操作。不会把需要看牌的选择扩大成“任意”。
const commonCache=new WeakMap();
function commonSteps(root){
  if(commonCache.has(root))return commonCache.get(root);
  const seen=new Set(),rows=new Map(),stack=[root];
  while(stack.length){
    const n=stack.pop();if(!n||seen.has(n))continue;seen.add(n);
    const k=String(n.wave)+(n.forced?'（固定牌）':'');
    for(const b of n.branches??[]){
      const f=followingStep(root,b);if(f.next)stack.push(f.next);
      const skills=b.skills??[],cards=f.redraw?'按换牌后的手牌继续':(b.cards??[]).map(c=>c.np!=null?(c.np+1)+' 号宝具':'普通卡').join(' → ');
      if(!rows.has(k))rows.set(k,{skills:[...skills],cards,diff:false});
      const r=rows.get(k);let i=0;
      while(i<r.skills.length&&JSON.stringify(r.skills[i])===JSON.stringify(skills[i]))i++;
      if(i<r.skills.length||i<skills.length)r.diff=true;
      r.skills.length=i;if(r.cards!==cards)r.cards='出卡顺序随手牌变化';
    }
  }
  const result=[...rows].sort((a,b)=>parseInt(a[0])-parseInt(b[0]));
  commonCache.set(root,result);return result;
}
function Common({root,team,mc,data}){
  return <details><summary>直接查看已验证分支的共同操作</summary>
    <p class="small">只列相同的技能前缀和宝具位置。目标、普通卡和有分歧的步骤请按完整表选择。</p>
    {commonSteps(root).map(([w,r])=><div><b>第 {w} 面</b>
      <SkillActions list={r.skills} team={team} mc={mc} data={data}/>
      {r.diff&&<span>后续技能需查表。 </span>}{r.cards}</div>)}
  </details>;
}
export function HandView({ verification, onTrace, data, entry, onOpenPlaybook, auditing = false, auditError = '', coverage = 100 }) {
  const strategy = verification.strategy;
  if(strategy?.model==='simple-1')return <SimplePlan {...{verification,data,entry}}/>;
  if (!strategy) return <p class="warn">缺少可查询的手牌策略。</p>;
  const team = fieldTeam(data, entry);
  const mc = entry.mysticCode;
  const audit = verification.playbook?.auditModel === AUDIT_MODEL ? verification.playbook : null;
  const safe = safeSummary(audit, coverage);
  return <div class="hand-view">
    <Common root={strategy} team={team} mc={mc} data={data}/>
    <details class="pb-details" open={!!audit} onToggle={(e) => { if (e.currentTarget.open && !audit) onOpenPlaybook?.(); }}>
      <summary>{audit ? (safe ? '按规则打（引擎已验证）' : '请使用完整查表') : auditing ? '按规则打 · 正在请引擎验证…' : '按规则打 · 点开后请引擎验证（约一两分钟）'}</summary>
      {audit && !safe ? <p class="warn">完整手牌表已收到。归纳后允许的选卡范围未通过独立审核，请使用共同操作和下方完整查表。</p>
        : audit ? <Playbook fullFraction={verification.coverageFraction} strategy={strategy} team={team} mc={mc} data={data} audit={audit} bare />
        : <p class="small muted">{auditing ? '正在请引擎按全部发牌验证归纳出的打法，多面的关卡可能要一两分钟；主搜索还在跑的话两边都会慢一些。下面的完整查表可以先用。'
          : auditError ? <>完整手牌表已收到。简表审核提示 {auditError} <button onClick={onOpenPlaybook}>重新审核</button></>
          : onOpenPlaybook ? '正在准备……' : '这里没有连接本机引擎，无法验证打法。下面的完整查表照常可用。'}</p>}
    </details>
    <details open={audit && !safe ? true : undefined}>
      <summary>按实际发到的手牌查打法（完整查表）</summary>
      <p class="small">按每面实际看到的五张牌点选。每行是一骑从者的五张指令卡，右下角数字是第几张。同色卡若强化或纹章不同，请按编号区分。</p>
      <Step root={strategy} node={strategy} used={[]} path={[]} onTrace={onTrace} team={team} mc={mc} data={data} />
    </details>
  </div>;
}

function Step({ root, node, used, path, onTrace, team, mc, data }) {
  const [hand, setHand] = useState(()=>node.forced&&node.branches?.length===1?[...node.branches[0].hand]:[]);
  const blocked = node.resetDeck || node.forced || used.length === 15 ? [] : used;
  const match = matchHand(root, node, hand);
  const b = match?.branch;
  const { redraw, next, referenced } = followingStep(root, b);
  return <section>
    <b>第 {node.wave} 面 · {node.forced ? '固定手牌' : '选择手牌'}（{hand.length}/5）</b>
    {[0, 1, 2].map((i) => <div class="hand-pick">
      {Array.from({ length: 5 }, (_, j) => {
        const id = i * 5 + j, on = hand.includes(id);
        return <button class={on ? 'on' : ''} disabled={blocked.includes(id) || (!on && hand.length === 5)}
          onClick={() => setHand(on ? hand.filter((x) => x !== id) : [...hand, id])}>
          <PhysicalCard root={root} id={id} team={team} />
        </button>;
      })}
    </div>)}
    <button class="ghost" onClick={() => setHand([])}>重选这一手</button>
    {hand.length === 5 && !b && <p class="warn">这手未找到已验证的操作。请核对卡号和前面的选择。部分覆盖方案可能未覆盖这一手。</p>}
    {b && <div>
      <div class="playbook-rule"><span class="when">技能</span><SkillActions list={b.skills} team={team} mc={mc} data={data} /></div>
      {redraw ? <p>按上述顺序使用技能后，按重新发出的五张牌继续。</p> : <div class="playbook-rule">
        <span class="when">出牌</span>
        {b.enemyTarget != null && <span class="enemy-target" title={'选敌方 ' + (b.enemyTarget + 1) + ' 号'}>敌{b.enemyTarget + 1}</span>}
        <ChainView cards={b.cards} root={root} team={team} cardId={match.cardId} />
      </div>}
      {!next && !referenced && onTrace && <button onClick={() => onTrace([...path, node.branches.indexOf(b)])}>重放所选路径并查看结算</button>}
      {next && <Step onTrace={onTrace} path={[...path, node.branches.indexOf(b)]} key={hand.join(',')} root={root} node={next}
        used={redraw ? [] : [...blocked, ...hand]} team={team} mc={mc} data={data} />}
      {referenced && !next && <p class="warn">缺少后续发牌策略。</p>}
    </div>}
  </section>;
}
