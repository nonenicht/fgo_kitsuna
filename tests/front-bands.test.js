import {expect,it} from 'vitest';
import {frontBands} from '../src/solver/frontBands.js';
import {evaluateLayout} from '../src/core/bond.js';
import {schedule} from '../src/solver/boardSchedule.js';
import {dispatchOrder} from '../src/solver/practicalRace.js';
import {buildRankingPolicy} from '../src/solver/rankNominees.js';

// 独立枚举后排和具体名单。这里礼装都锁定且无佩戴者效果，同排内不用排顺序。
function enumerate(xs,k,f,path=[],at=0) {
  if(!k){f(path);return;}
  for(let i=at;i<xs.length;i++)enumerate(xs,k-1,f,[...path,xs[i]],i+1);
}
function sample(seed,front) {
  const pool=[1,2,3,4,5,6,7,8,9], selected=new Set(pool.slice(0,7));
  const slot=front?1:4, locks=pool.slice(0,6).map((_,i)=>i===slot?null:{kind:'ownAny',ces:[71+i]});
  const servants={};
  for(const id of pool) {
    const j=id>4?id:1;
    servants[id]={id,b15:(seed*j%4===0?1:j===5?2:0),cost:(j+seed)%3+1,
      eventParty:j===8?50:0,eventSelf:j===7?200:0,forms:[{t:[j%2],eventSelf:j===6?100:0}]};
  }
  const inp={base:1001,mode:'team',pool,servants,cells:locks,costLimit:12+seed%4,
    ceCost:{71:1,72:0,73:1,74:0,75:0,76:0},ceEff:{71:{to:'pt',kind:'pct',v:100,cond:[[1]]},73:{to:'pt',kind:'flat',v:50,cond:[[0]]}},
    supportPick:{kind:'support',ces:[90]},supEff:{90:{kind:'pct',v:150,to:'pt'}}};
  return {inp,selected};
}
it.each([true,false])('固定礼装分组保留所有具体前排，助战在前排 %s',front=>{
 for(let seed=1;seed<=6;seed++){
  const {inp,selected}=sample(seed,front),assist=999;
  // 优先窗口只有一个样本，窗口外成员仍要能查到分数。
  const bands=frontBands(inp,selected,{[assist]:{}},1);
  expect(bands).toBeDefined();
  let max=0;
  enumerate([...selected],front?2:3,group=>{
    let best=0;
    enumerate(inp.pool.filter(id=>!group.includes(id)),front?3:2,rear=>{
      const ids=[...group,...rear];
      const cells=inp.cells.map(c=>c?{...c,kind:'own',id:ids.shift(),form:0}:inp.supportPick);
      const check=evaluateLayout(inp,{cells});
      expect(Number.isFinite(check.cost)).toBe(true);
      if (!check.problems.length)best=Math.max(best,check.value);
    });
    const ids=front?[assist,...group]:group;
    expect(bands.find(ids)).toBe(best);
    expect(bands.find(ids.toReversed())).toBe(best);
    max=Math.max(best,max);
  });
  expect(bands.top).toBe(max);
  expect(bands.find([99,101,103])).toBe(0);
 }
});
it('未锁完、个人礼装、指定形态收益不同或前排不在后排范围时改用原上界',()=>{
 const {inp,selected}=sample(1,false);
 for(const x of [{...inp,cells:Array(6).fill(null)},{...inp,grandQuest:true},
  {...inp,ceEff:{71:{kind:'flat',to:'self',v:20}}},{...inp,forced:[3]},
  {...inp,supportPick:{ces:['auto']}},{...inp,supportRow:'front'}])
   expect(frontBands(x,selected)).toBeUndefined();
 expect(frontBands(inp,new Set([1,2,77]))).toBeUndefined();
 inp.servants[1].forms.push({t:[1],eventSelf:100});
 expect(frontBands(inp,selected)).toBeUndefined();
});
it('已到最高分，保留第二个同分前排的第一次试打',()=>{
 const a={ids:[2,3,4],entries:[{tier:0,score:1,members:[{np:[0,1]}]}]};
 const b={ids:[3,4,5],entries:[{tier:0,score:3}]};
 const first={ids:[1,2,3],entries:[{tier:0,score:3}]};
 const bond={cachedUpper:()=>null,atCeiling:()=>true,leadScore:()=>100,count:()=>1,
   won:()=>false,beaten:()=>false,filled:()=>false};
 const fresh=[first],stats={},compare=(x,y)=>y.score-x.score;
 const order=dispatchOrder(fresh,compare,bond,stats);
 const hints={bands:2,top:100,find:ids=>ids[0]===2?100:97};
 const s=schedule({fresh,bond,order,stats,compare,now:()=>0,policy:{stats:{},hints,cost:1,pace:1}});
 expect(s.take()).toBe(first);s.start();
 s.register([a,b]);fresh.push(a,b);
 expect(s.take()).toBe(a);s.start();
 expect(s.take()).toBe(b);
});
it('提名不可用时照常保留补榜逻辑',()=>{
 const r=buildRankingPolicy({waves:3,s:{}},{ids:[],q:{}});
 expect(r.prefer).toBeNull();
 expect(r.switch).toBe(true);
});
