import { useState } from 'preact/hooks';
import { cardLabel, coverageLabel, followingStep, matchHand, skillLabel } from './hand-strategy.js';

export function HandView({ verification, onTrace }) {
  const strategy = verification.strategy;
  if (!strategy) return <p class="warn">缺少可查询的手牌策略。</p>;
  return <div class="card">
    <b>已验证整场发牌覆盖 {coverageLabel(verification)}</b>
    <p class="small">按每面实际看到的五张牌查询操作。卡号按该从者的五张指令卡顺序排列。同色卡若强化或纹章不同，请按编号区分。</p>
    {!!verification.plan?.length && <details>
      <summary>已验证策略中的固定宝具顺序</summary>
      {verification.plan.map(w=><div>第 {w.wave} 面 · {w.nps.map(i=>(i+1)+' 号').join(' → ')}</div>)}
      <p class="small">实际技能、目标和三张出牌请按下方手牌查询。</p>
    </details>}
    <Step root={strategy} node={strategy} used={[]} path={[]} onTrace={onTrace} />
  </div>;
}

function Step({ root, node, used, path, onTrace }) {
  const [hand,setHand]=useState([]);
  const blocked = node.resetDeck || node.forced || used.length===15 ? [] : used;
  const match = matchHand(root,node,hand);
  const b = match?.branch;
  const {redraw,next,referenced} = followingStep(root,b);
  return <section>
    <b>第 {node.wave} 面 · {node.forced ? '固定手牌' : '选择手牌'}（{hand.length}/5）</b>
    {[0,1,2].map(i=><div class="row gap wrap">
      {Array.from({length:5},(_,j)=>{
        const id=i*5+j, on=hand.includes(id);
        return <label class={on?'chip on':'chip'}><input type="checkbox" checked={on}
          disabled={blocked.includes(id)||(!on&&hand.length===5)}
          onChange={()=>setHand(on?hand.filter(x=>x!==id):[...hand,id])} />{cardLabel(root,id)}</label>;
      })}
    </div>)}
    <button class="ghost" onClick={()=>setHand([])}>重选这一手</button>
    {hand.length===5&&!b&&<p class="warn">这手未找到已验证的操作。请核对卡号和前面的选择。部分覆盖方案可能未覆盖这一手。</p>}
    {b&&<div>
      <p>{b.skills?.map(skillLabel).join('，') || '不开技能'}</p>
      {redraw ? <p>按上述顺序使用技能后，按重新发出的五张牌继续。</p> : <p>
        {b.enemyTarget!=null && '选敌方 '+(b.enemyTarget+1)+' 号。'}
        {b.cards?.map(c=>c.np!=null?(c.np+1)+'号宝具':
          cardLabel(root,match.cardId(c.svt*5+c.card),c.type)+(c.critical?'（按暴击）':'')).join(' → ')}
      </p>}
      {!next&&!referenced&&onTrace&&<button onClick={()=>onTrace([...path,node.branches.indexOf(b)])}>重放所选路径并查看结算</button>}
      {next && <Step onTrace={onTrace} path={[...path,node.branches.indexOf(b)]} key={hand.join(',')} root={root} node={next} used={redraw?[]:[...blocked,...hand]} />}
      {referenced&&!next&&<p class="warn">缺少后续发牌策略。</p>}
    </div>}
  </section>;
}

