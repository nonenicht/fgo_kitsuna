// 逐段复算联动排程。求解器只提供建议值，锁格、库存、提前兑换和收支均重新核对。
// 战斗是否通过由外层按实际前排逐一核验，此处不下战斗结论。
import {linkedLocks} from './linked-locks.js';
import {supportRow} from '../core/support.js';
import {available,gainFor} from './plan.js';
import {plus,dropsFor} from './bond.js';

const epsilon=1e-6;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const same=(a,b,keys)=>keys.every(k=>a[k]===b[k]);
const check=(value,message)=>{if(!value)throw Error('联动排程复算失败，'+message+'。')};

function verifyLayout(ctx,o){
  const cells=o.layout?.cells,event=ctx.e,builds=[],used={};
  check(cells?.length===6&&cells.filter(c=>c?.kind==='support').length===1,'助战数量不符');
  ctx=linkedLocks(ctx,cells);
  for(const [i,c] of cells.entries()){
    const lock=ctx.cells[i]??(c?.kind==='support'?ctx.settings?.supportLock:null),id=c?.ces?.[0]??null,build=c?.ceBuilds?.[0];
    const support=c?.kind==='support';
    if(support){
      const row=supportRow(ctx.settings)||ctx.restr?.supportRow;
      check(!row||(i<3)===(row==='front'),'助战位置与锁定冲突');
      if(ctx.supportStats)check(build?.lv===ctx.supportStats.lv&&build?.limitCount===ctx.supportStats.limitCount,'助战礼装练度与锁定冲突');
    }
    if(!support&&ctx.fixedStats?.[i]){
      const st=ctx.fixedStats[i];
      check(build?.lv===st.lv&&build?.limitCount===st.limitCount,'己方礼装练度与锁定冲突');
    }
    if(c?.id&&event.servantEffects?.length&&!(support&&ctx.restr?.npcSupport)){
      const f=ctx.servants.get(c.id)?.forms?.[c.form??0];
      builds.push(dropsFor(event,c.id,f,support));
    }
    const mlb=build?.limitBreak??(build?.limitCount>=4);
    if(lock){
      check((lock.kind==='support'?support:c?.kind==='own')&&(!lock.id||c.id===lock.id)&&
        (lock.form==null||c.form===lock.form),'从者或形态与锁定冲突');
      if(lock.ces?.[0]!==undefined&&lock.ces[0]!=='auto'){
        check(lock.ces[0]===id,'礼装与锁定冲突');
        const limit=lock.ceStats?.[0]?.limitCount;
        if(limit!=null)check(mlb===(limit>=4),'礼装突破与锁定冲突');
      }
    }
    if(!ctx.items.has(id))continue;
    check(build?.id===id,'缺少活动礼装副本');
    const key=mlb?'mlb':'normal';
    builds.push(event.ces.find(e=>e.id===id)[key]);
    if(!support){
      const u=used[id]??={normal:0,mlb:0};
      u[key]++;
    }
  }
  check(available({uses:used},o.uses)&&available(o,used),'己方活动礼装用量不符');
  const drops=plus(...builds);
  for(const key of ['add','pct'])for(const {id} of ctx.plan.resources)
    check((drops[key][id]??0)===(o[key]?.[id]??0),'活动加成不符');
}

export function validateLinked(ctx,steps){
  const {plan,q}=ctx,inventory=structuredClone(plan.inventory),balance={...plan.balances};
  const counts=plan.actions.map(()=>0),prizes=new Set(),merges=plan.initial.slice();
  let bond=0,runs=0;
  const done=(a,j)=>counts[j]>=a.limit||
    (a.type==='buy'&&plan.first&&plan.merge[a.id]&&inventory[a.id].mlb>0);
  for(const s of steps){
    if(merges.length){
      check(same(s,merges.shift(),['type','id','qty']),'缺少自动满破');
      continue;
    }
    if(s.type==='run'){
      const o=s.o;
      check(o.questId===q.id&&positive(s.n)&&available(o,inventory),'关卡、局数或当前库存不符');
      if(o.layout)verifyLayout(ctx,o);
      const gain=gainFor(q,o,plan.resources);
      // 段内收益非负。若最后一局开始前已经可以买礼装，就应该先买。
      for(const [j,a] of plan.actions.entries()){
        if(done(a,j))continue;
        const cost=a.type==='reward'?{[a.pointId]:a.at}:a.cost;
        check(Object.entries(cost).some(([id,n])=>balance[id]+gain[id]*(s.n-1)+epsilon<n),
          '第 '+(runs+s.n)+' 局之前漏了优先兑换或奖励');
      }
      for(const [id,value] of Object.entries(gain)){
        check(value>=0&&Math.abs(value-o.gain?.[id])<epsilon,'单局掉落不符');
        balance[id]+=value*s.n;
      }
      runs+=s.n;
      bond+=s.n*o.bond;
    }else if(s.type==='trade'){
      check(positive(s.n)&&plan.trades.some(a=>same(a,s,['from','to','pay','get'])),'材料互换无效');
      balance[s.from]-=s.pay*s.n;
      balance[s.to]+=s.get*s.n;
    }else if(s.type==='prize'){
      const j=plan.rewards.findIndex((a,i)=>!prizes.has(i)&&same(a,s,['pointId','itemId','at','qty']));
      check(j>=0&&balance[s.pointId]+epsilon>=s.at,'点数奖励不符');
      prizes.add(j);
      balance[s.itemId]+=s.qty;
    }else{
      const j=plan.actions.findIndex((a,i)=>!done(a,i)&&same(a,s,['type','id','shopId','pointId','at','qty']));
      const a=plan.actions[j];
      check(a&&JSON.stringify(a.cost)===JSON.stringify(s.cost),'兑换条件不符');
      if(a.type==='reward')check(balance[a.pointId]+epsilon>=a.at,'点数不足');
      for(const [id,n] of Object.entries(a.cost??{}))balance[id]-=n;
      counts[j]++;
      const v=inventory[a.id];
      v.normal+=a.qty;
      if(plan.merge[a.id]&&v.normal>=5){
        const qty=Math.floor(v.normal/5);
        v.normal%=5;
        v.mlb+=qty;
        merges.push({type:'merge',id:a.id,qty});
      }
    }
    check(Object.values(balance).every(x=>Number.isFinite(x)&&x>=-epsilon),'材料余额不足');
  }
  check(!merges.length&&plan.actions.every(done)&&prizes.size===plan.rewards.length,'礼装或奖励未领完');
  for(const [id,n] of Object.entries(plan.need))check(balance[id]+epsilon>=n,'材料或点数未达标');
  check(runs===ctx.N&&Number.isSafeInteger(bond),'局数或总羁绊不符');
  return {runs,bond,balance,inventory,need:plan.need,shopping:plan.shopping,ap:runs*q.ap};
}
