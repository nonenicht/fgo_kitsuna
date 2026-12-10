import {selectNomination} from '../src/solver/depth.js';
import {it,expect} from 'vitest';
import {scheduler} from '../src/solver/practicalSchedule.js';
import {chooseAction,localChoice,observations} from '../src/solver/dispatch.js';
import {hitDelta,recastValue,replacedCharge} from '../src/solver/marginal.js';
import {orderCodes} from '../src/solver/resourceOrder.js';
const code=(id,key,value)=>({id,effects:[{slot:0,skill:321,key,value,turn:1}]});
const cast=(type,v)=>({wave:1,target:0,effects:[{type,v,target:'ptOne'}]});
const hit={actor:0,enemy:0,np:true,damage:150,atk:1500,card:1000,power:1000};
const row={wave:1,actor:0,reason:'attack',remainingHp:[55],hits:[hit,{...hit,np:false}],masters:[{mc:0,target:0,wave:1}]};
it('换衣扣旧攻击，宝威只乘宝具，目标与持续时间有效',()=>{
 const old=code(9,'upAtk|ptOne',500);
 expect(hitDelta(row,old,[cast('upAtk',500)])[0]).toBeCloseTo(0);
 expect(hitDelta(row,old,[cast('upNpdamage',500)])[0]).toBeCloseTo(-50);
 expect(hitDelta(row,old,[{...cast('upAtk',500),target:1}])[0]).toBeCloseTo(-100);
 expect(replacedCharge(row,code(4,'gainNp|ptOne',2000),0)).toBe(20);
 expect(replacedCharge(row,code(4,'gainNp|ptOne',2000),1)).toBe(0);
});
it('同样两件衣服在实际乘区改变后反向排序，保留所有候选',()=>{
 const atk=code(743,'upAtk|ptOne',500),np=code(917,'upNpdamage|ptOne',500);
 const pick=(a,p)=>orderCodes([atk,np],[{damage:[[100]]},{},{}],[[175]],[0],
   {...row,masters:[],hits:[{...hit,atk:a,power:p}]});
 expect(pick(2000,1000)).toEqual([np,atk]);
 expect(pick(1000,2000)).toEqual([atk,np]);
});
it('队友减一加衣服减二刚好重开群充；无缺口的自充不抢目标',()=>{
 const p={timing:[{cd:5}],effects:[{skill:1,type:'gainNp',target:'ptAll',v:3000}]};
 const other={effects:[{skill:1,type:'shortenSkill',target:'ptAll',v:1}]};
 const team=[{},p,other],order=[2,1,0];
 expect(recastValue(team,order,2,1,null,30).value).toBe(0);
 const best=recastValue(team,order,2,2,null,30);
 expect(best.recipient).toBe(1);expect(best.value).toBeGreaterThan(1);
 expect(recastValue([{},p,{}],order,2,2,null,30).value).toBe(0);
 expect(recastValue(team,order,2,2,{cooldowns:[[],[3],[]]},30).value).toBe(0);
});
it('pending 不记反例，明确反例和短试未找到分开，耗时影响下一次选择',()=>{
 const o=observations();
 o.record(1,'review',{status:'pending'},8000);
 o.record(2,'review',{status:'pending'},1000);
 expect(o.get(1,'review')).toMatchObject({failed:0,miss:0,pending:1});
 expect(o.rate(1,'review')).toBeLessThan(o.rate(2,'review'));
 o.record(1,'plan',{status:'notFound'},500);
 o.record(1,'review',{candidateFailed:true},300);
 expect(o.get(1,'plan')).toMatchObject({failed:0,miss:1});
 expect(o.get(1,'review').failed).toBe(1);
});
it('分位数保留评分差异，等候专轮仍可优先',()=>{
 const a=[{key:'low',value:100,wait:3000},{key:'high',value:10000,wait:0}];
 expect(selectNomination(a).key).toBe('high');
 expect(selectNomination(a,true).key).toBe('low');
});
it('存在其他组时不立即回访，只有暂缓任务时仍能工作',()=>{
 let t=10;const s=scheduler(()=>t),jobs=[{family:'a'},{family:'b'}],phase=()=> 'review';
 s.learn('a',1);s.start('a','certifyHands')(180000);
 t+=8000;expect(s.pool(jobs,phase)[0].family).toBe('b');expect(s.paused('a')).toBe(true);
 expect(s.pool(jobs.slice(0,1),phase)[0].family).toBe('a');
});
it('持续有工作时，四类时长按近期服务归一，首解后调整份额',()=>{
 let t=0;const s=scheduler(()=>t),phase=()=> 'review';
 s.learn('b',0);s.get('c').round=1;s.learn('c',0);
 s.learn('d',0);const jobs=[{family:'b'},{family:'c'},{family:'d',local:{variants:[],plans:[]}}];
 function run(){
   const start=s.stats().spent;
   for(let i=0;i<600;i++){
     const k=s.wantsNew(true,true,true)?'new'+t:s.pool(jobs,phase)[0].family;
     const end=s.start(k,k.startsWith('new')||k==='d'?'suggestWaves':'certifyHands');
     t+=250;end(250);
   }
   s.stats().spent.forEach((n,i)=>expect(Math.abs((n-start[i])/150000-s.stats().weights[i])).toBeLessThan(.06));
 }
 run();s.win('winner');run();
});
it('组内同时有大量重排和手牌积压时仍能选择新衣服；独立重放优先',()=>{
 const g=scheduler().get('x');g.tried.add(1);
 const f={variants:[{job:{combo:{mc:{id:2}}}}],plans:[{combo:{mc:{id:1}}}]};
 const local={local:f},phase=j=>j.phase??'review';
 const jobs=[local,...Array.from({length:40},()=>({s1Ms:18000}))];
 expect(chooseAction(jobs,phase,g,100)).toBe(local);
 expect(localChoice(g,f,local.breadth).type).toBe('gear');
 const audit={phase:'audit'};expect(chooseAction([...jobs,audit],phase,g,200)).toBe(audit);
});
it('同阶段半数优先，剩余保留游标，空闲时可补算',()=>{
 const g=scheduler().get('x'),phase=()=> 'review';
 const a=[0,1,2,3].map(i=>({progress:i/3,s1Ms:5500,cursor:{i}}));
 const later={s1Ms:0,progress:0};
 const first=chooseAction(a,phase,g,0);expect(first).toBe(a[3]);
 const second=chooseAction(a.slice(0,3),phase,g,0);expect(second).toBe(a[2]);
 expect(chooseAction([...a.slice(0,2),later],phase,g,0)).toBe(later);
 expect(chooseAction(a.slice(0,2),phase,g,0).cursor.i).toBe(1);
});


it('短试优先补尚未采样的资源方向，编号置换不改变选择',()=>{
 for(const ids of [[23,800,19],[602,51,2]]){
   const g=scheduler().get('t');g.tried.add(ids[0]);g.directions.add(ids[2]);
   const f={variants:ids.map(id=>({job:{combo:{mc:{id}}}}))};
   expect(localChoice(g,f,true).i).toBe(2);
   g.tried.add(ids[2]);expect(localChoice(g,f,true).i).toBe(1);
 }
});
it('实际补刀者与宝具手不同时，单体增伤可以改给补刀者',async()=>{
 const {equipment}=await import('../src/solver/resourceOrder.js');
 const x={...row,masters:[],hits:[{...hit,damage:10},{...hit,actor:2,np:false,damage:400}]};
 const f=equipment(code(900,'upAtk|ptOne',500),[{damage:[[10]]},{},{}],[[465]],[0],x);
 expect(f.at[0].recipient).toBe(2);
});
it('已开旧减冷却时不能把相同减冷却再算一次',()=>{
 const team=[{effects:[{skill:1,type:'gainNp',target:'self',v:5000}]},{},{}];
 const x={...row,cooldowns:[[1],[],[]]};
 expect(recastValue(team,[0],0,2,x,40,code(6,'shortenSkill|ptOne',2)).value).toBe(0);
});
