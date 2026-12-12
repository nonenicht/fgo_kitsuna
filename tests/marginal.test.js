import {it,expect} from 'vitest';
import {hitDelta,recastValue,replacedCharge} from '../src/solver/marginal.js';
import {orderCodes,equipment} from '../src/solver/resourceOrder.js';
// 原来在 dispatch.test.js。dispatch.js 删掉后（2026-12-11），留下仍在用的边际估算测试。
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
it('实际补刀者与宝具手不同时，单体增伤可以改给补刀者',()=>{
 const x={...row,masters:[],hits:[{...hit,damage:10},{...hit,actor:2,np:false,damage:400}]};
 const f=equipment(code(900,'upAtk|ptOne',500),[{damage:[[10]]},{},{}],[[465]],[0],x);
 expect(f.at[0].recipient).toBe(2);
});
it('已开旧减冷却时不能把相同减冷却再算一次',()=>{
 const team=[{effects:[{skill:1,type:'gainNp',target:'self',v:5000}]},{},{}];
 const x={...row,cooldowns:[[1],[],[]]};
 expect(recastValue(team,[0],0,2,x,40,code(6,'shortenSkill|ptOne',2)).value).toBe(0);
});
