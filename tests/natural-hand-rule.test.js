// 与解题引擎独立。给九个标记各一张，再令任意一个标记至少有两张。
// 若六条「选前两张」规则能覆盖所有手牌，也必须覆盖这些子集。
import {it,expect} from 'vitest';
it('九种标记的自然牌库，六条至少两张的挑卡规则不能覆盖每一手',()=>{
  const edges=[],choices=[];
  const pop=n=>{let c=0;for(;n;n&=n-1)c++;return c};
  for(let i=0;i<512;i++)if(pop(i)===5)choices.push(i);
  for(let i=0;i<9;i++)for(let j=i+1;j<9;j++){
    const e=(1<<i)|(1<<j),mask=[0,0,0,0];
    for(let z=0;z<choices.length;z++)if((choices[z]&e)===e)mask[z>>>5]|=1<<(z&31);
    edges.push({mask,e});
  }
  let total=0,covered=0;
  const used=[];
  function check(start,depth,a,b,c,d){
    if(a===-1 && b===-1 && c===-1 && d===(1<<30)-1){
      // 若少于六条，就可能另有同标记、重复边规则。必须证明少于六条绝无可能。
      if(depth!==6)throw Error('少于六对已有覆盖');
      for(let i=0;i<9;i++){
        let found=false;
        for(let v=1;v<512;v++)if((v&(1<<i))!==0 && pop(v)===4 && used.every(e=>(e&v)!==e)){
          found=true;break;
        }
        if(!found)throw Error('未找到含重复实体的反例手牌');
      }
      covered++;
    }
    if(depth===6){total++;return}
    for(let p=start;p<=edges.length-(6-depth);p++){
      const {mask,e}=edges[p];used[depth]=e;
      check(p+1,depth+1,a|mask[0],b|mask[1],c|mask[2],d|mask[3]);
    }
  }
  check(0,0,0,0,0,0);
  expect(total).toBe(1947792);
  expect(covered).toBe(1260);
});

import {canSelectPair,selectPair,readPickRule,pickText} from '../src/solver/naturalCards.js';
import {matchOrder} from '../src/solver/practicalRace.js';
import {allowedSeats} from '../src/solver/practicalRun.js';

it('三种单宝具位置都能按五张牌选择，强制选色和随便出不混用',()=>{
  for(const pattern of [[-1,0,0],[0,-1,0],[0,0,-1]]){
    expect(selectPair({pattern,selectPair:true})).toBe(true);
    expect(selectPair({pattern,selectPair:false})).toBe(false);
    expect(canSelectPair({pattern,lockedColors:[1,3]})).toBe(false);
    expect(canSelectPair({pattern,autoLocked:true})).toBe(false);
  }
  const {pickRule}=readPickRule({pickRule:{pairs:[['0/3','0/3'],['1/1','2/3']]}},i=>[2,0,1][i]);
  expect(pickRule.pairs).toEqual([[{svt:2,color:3},{svt:2,color:3}],[{svt:0,color:1},{svt:1,color:3}]]);
  expect(pickText(pickRule)).toContain('前排 1 号的蓝卡 → 前排 2 号的绿卡');
  expect(pickText(pickRule)).not.toContain('前排 2 号的绿卡 → 前排 1 号的蓝卡');
});
it('变更礼装归属后，按人还原技能、宝具、充能预留，敌方目标不动',()=>{
  const action={svt:1,skill:2,target:0};
  const job={p:{waves:[{np:[2,0]}],spend:[3,5,7]},fixedTurns:[
    {skills:[action,{mc:1,target:2}],target:2,skillTarget:1,pattern:[-3,0,-1]}],reserve:[[action]]};
  const moved=matchOrder(job,[101,102,103],[103,101,102]);
  expect(moved.p).toEqual({waves:[{np:[0,1]}],spend:[7,3,5]});
  expect(moved.fixedTurns[0]).toEqual({skills:[{svt:2,skill:2,target:1},{mc:1,target:0}],
    target:2,skillTarget:1,pattern:[-1,0,-2]});
  expect(moved.reserve[0][0]).toBe(moved.fixedTurns[0].skills[0]);
  expect(job.fixedTurns[0].skills[0].svt).toBe(1);
});
it('己方礼装占满前排时，助战可上前，只可借到实际允许的人',()=>{
  const ce={kind:'ownAny',ces:[38,null]};
  const settings={cells:[ce,ce,ce,{kind:'own',id:7},ce,null],supportLock:{kind:'support',row:''}};
  const shapes={identity:id=>id,get:id=>({mine:id<=3||id===7,friend:id===5})};
  const allow=allowedSeats(settings,'global',shapes);
  expect(allow([1,2,5])).toBe(true);
  expect(allow([1,2,3])).toBe(true);
  expect(allow([1,2,6])).toBe(false);
  expect(allow([1,2,7])).toBe(false);
  expect(allowedSeats(settings,'back',shapes)([1,2,5])).toBe(false);
  expect(allowedSeats(settings,'front',shapes)([1,2,3])).toBe(false);
});
