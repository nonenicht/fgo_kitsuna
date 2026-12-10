import {it,expect} from 'vitest';
import {reviewKey,challengeBank,chooseFamily,replans} from '../src/solver/family.js';
it('先独立审核，再纯宝具，保留等待最久的队伍轮次',()=>{
 const a={family:'a',born:1},b={family:'b',born:2,cursor:{frame:{npDone:{}}}},c={family:'c',born:3,cursor:{frame:{final:true}}};
 const pick=(jobs,t)=>chooseFamily(jobs,new Map(),new Set(),t);
 expect(pick([a,b,c],1)).toBe(c);expect(pick([a,b],2)).toBe(b);expect(pick([a,b,c],8)).toBe(a);
});
it('不指定从者编号，跨回合重新分配御主减冷却和技能再次释放',()=>{
 const team=[0,1,2].map(()=>({effects:[{skill:1,type:'gainNp',target:'self',v:10000,turn:1}],timing:[{cd:4}],damage:[[100],[100],[100]]}));
 const mc={effects:[{slot:1,skill:99,key:'shortenSkill|ptOne||',value:2}]};
 const rows=[...replans(team,[[50],[70],[90]],[0,1,2],mc)].filter(Boolean);
 const first=rows.flatMap(x=>x.steps.filter(y=>y.owner==null&&y.wave===1));
 expect(new Set(first.map(x=>x.target))).toEqual(new Set([0,1,2]));
 expect(rows.some(x=>x.recipient!=null&&x.recipient!==x.focus)).toBe(true);
 expect(new Set(rows.map(x=>x.focus))).toEqual(new Set([0,1,2,undefined]));
 expect(rows.some(x=>x.steps.filter(y=>y.owner===2).length>1)).toBe(true);
 expect(rows.some(x=>x.actors&&String(x.actors)!=='0,1,2')).toBe(true);
 expect(rows.some(x=>x.actors&&String(x.actors)!=='0,1,2'&&x.steps.some(y=>y.owner==null&&y.skill===1))).toBe(true);
});

import {pressuredPool,reviewLoad,nextPosition} from '../src/solver/family.js';
it('积压暂停生成，低水位恢复，单个运行中的任务不锁住空闲槽',()=>{
 const a=Array.from({length:4},()=>({born:100}));
 expect(reviewLoad(a,2,false,120).hold).toBe(true);
 expect(reviewLoad(a.slice(0,2),2,true,120).hold).toBe(true);
 expect(reviewLoad(a.slice(0,1),2,true,120).hold).toBe(false);
 expect(reviewLoad([{local:{}}],2,true,90000).hold).toBe(false);
 expect(reviewLoad(a.slice(0,1),2,false,30100).hold).toBe(true);
});
it('未派发变体也算工作量，同一路线依次释放且不丢失',()=>{
 let j={nextPositions:[1,2,3,4].map(id=>({id}))};
 expect(reviewLoad([j],2).hold).toBe(true);
 const ids=[];while((j=nextPosition(j)))ids.push(j.id);
 expect(ids).toEqual([1,2,3,4]);
});

it('一般及严重积压均保留换技能的派发机会，不混入纯新增配置',()=>{
 const plan={local:{plans:[{}]}},extra={local:{variants:[{}]}},check={shifted:true};
 for(const [deferred,n] of [[5,2],[100,1]]){
   const picks=Array.from({length:12},(_,i)=>pressuredPool([plan,extra,check],i,{waiting:1,deferred,high:4})[0]);
   expect(picks.filter(x=>x===plan)).toHaveLength(n);
   expect(picks.filter(x=>x===check)).toHaveLength(12-n);
 }
});

it('复核键只归一默认位置和字段次序，按钮、目标、顺序和战斗输入均隔离',()=>{
 const a={svt:1,skill:2,target:0,choice:0,tdChoice:2},b={mc:0,target:2};
 const row={wave:1,skills:[a,b],nps:[1]},key=reviewKey('x',[row]);
 expect(reviewKey('x',[{...row,skills:[{...a,svt:1},b],cardPattern:[1,-1,-1],enemyTarget:0}])).toBe(key);
 for(const change of [{choice:1},{target:2},{tdChoice:1}]){
  expect(reviewKey('x',[{...row,skills:[{...a,...change},b]}])).not.toBe(key);
 }
 expect(reviewKey('x',[{...row,skills:[b,a]}])).not.toBe(key);
 expect(reviewKey('x',[{...row,cardPattern:[-1,1,-1]}])).not.toBe(key);
 expect(reviewKey('y',[row])).not.toBe(key);
});
it('反例库优先本配置，允许同站位借用，不能跨不同站位直接套用',()=>{
 const bank=challengeBank(),a=[{hand:[1,2,3,4,5]}],b=[{hand:[2,3,4,5,6]}];
 bank.add('x','123',a);bank.add('y','123',b);bank.add('y','123',b);
 expect(bank.get('x','123')).toEqual([a,b]);
 expect(bank.get('z','321')).toEqual([]);
});
