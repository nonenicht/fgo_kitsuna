// 独立验证双宝具的组合规则，不调用 Dart 引擎。
// -1 表示清场失败，0 和 1 表示不同的后续状态。
import { test } from 'vitest';
import assert from 'node:assert/strict';

function hands(n){
  const out=[];
  function walk(mask,lower,k){
    if(k===5){out.push(mask);return}
    for(let j=lower;j<=n-(5-k);j++)walk(mask|(1<<j),j+1,k+1);
  }
  walk(0,0,0);
  return out;
}
const labels=[0,0,1,1,2,3,3,4,4,5];
const physicalHands=hands(labels.length);
// 枚举所有五张手牌。每个可用的从者和卡色组合都必须保证同类的每张牌进入同一状态。
function oracle(outcome,anyOnly){
  if(outcome[0]!==-1&&outcome.every(s=>s===outcome[0]))return true;
  if(anyOnly)return false;
  for(const state of [0,1]){
    let win=0;
    for(let i=0;i<outcome.length;i++){
      if(outcome.every((s,j)=>labels[j]!==labels[i]||s===state))win|=1<<i;
    }
    if(physicalHands.every(mask=>mask&win))return true;
  }
  return false;
}
function early(outcome,{anyOnly=false,forced=false,details=false,cards=labels,budget=Infinity,np=2}={}){
  const dead=new Set();
  for(let i=0;i<outcome.length;i++){
    const j=i+1,hit=outcome[i];
    if(j>budget)return 'unknown';
    if(anyOnly&&(hit<0||(!forced&&!details&&outcome[0]!==hit)))return j;
    if(!anyOnly&&!forced&&!details&&np===2&&hit===-1){
      cards.forEach((v,k)=>{if(v===cards[i])dead.add(k)});
      if(dead.size>=5)return j;
    }
  }
  return null;
}
test('枚举十张牌的三种状态和所有五张手牌，提前排除的双宝具卡位均不满足要求',()=>{
  const status=Array(10).fill(0);
  let pair=0,any=0;
  for(let m=0;m<3**10;m++){
    let digits=m;
    for(let i=0;i<status.length;i++){status[i]=digits%3-1;digits=Math.floor(digits/3)}
    const reject=early(status);
    if(reject!==null){
      assert.equal(oracle(status,false),false);
      pair++;
    }
    const stop=early(status,{anyOnly:true});
    assert.equal(stop!==null,!oracle(status,true));
    if(stop!==null)any++;
  }
  assert.equal(physicalHands.length,252);
  assert.equal(any,3**10-2);
  assert.ok(pair>0&&pair<any);
});
test('同一张牌只计一次，五张不同的失败牌只排除当前卡位与目标',()=>{
  const states=Array(10).fill(0);
  for(const i of [0,1,5])states[i]=-1; // 两类牌合计四张，只计不同实体。
  assert.equal(early(states),null);assert.equal(oracle(states,false),true);
  states[9]=-1;
  assert.equal(early(states),10);assert.equal(oracle(states,false),false);
  const changedTarget=[0,0,0,0,0,0,0,0,0,-1];
  assert.equal(early(changedTarget),null);assert.equal(oracle(changedTarget,false),true);
});
test('强制出卡、详细诊断、预算不足和不同普通卡位数分开判断',()=>{
  const states=[-1,0,-1,0,-1,0,0,0,0,0];
  assert.equal(early(states),5);
  for(const opts of [{np:0},{np:1},{details:true},{forced:true}])assert.equal(early(states,opts),null);
  assert.equal(early(states,{budget:4}),'unknown');
  assert.equal(early([0,1],{anyOnly:true}),2);
  assert.equal(early([0,1],{anyOnly:true,forced:true}),null);
  assert.equal(early([0,1],{anyOnly:true,details:true}),null);
  assert.equal(early([0,1],{anyOnly:false}),null);
});
test('十五张牌的 3003 种手牌中，双宝具剩一个卡位时四张与五张失败牌的分界正确',()=>{
  const deck=Array.from({length:15},(_,i)=>i);
  const h=hands(15);
  assert.equal(h.length,3003);
  for(let k=0;k<=15;k++){
    const xs=deck.map(j=>j<k?-1:0);
    const bad=(1<<k)-1;
    assert.equal(early(xs,{cards:deck})!==null,h.some(m=>(m&bad)===m));
  }
});
