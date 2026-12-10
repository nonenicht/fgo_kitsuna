import {it,expect} from 'vitest';
import {combinePlans} from '../src/solver/teamPlans.js';
import {frontier} from '../src/solver/relay.js';
import {model,cast,start,footprint,commute,resourceKey} from '../src/solver/temporal.js';
it('第一面见绿卡才决定第二面是否交御主技能',()=>{
 const a=[1,2,3].map(wave=>({wave,nps:[0],skills:[]}));
 const b=structuredClone(a);b[1].skills=[{mc:1}];
 const p=[...combinePlans(a,b)].find(p=>p['1:0']?.test?.[0]?.color===3&&p['1:0y'].cards[1].color===3&&p['2:1'].skill);
 expect(p['1:0y'].lane).toBe(0);expect(p['1:0n'].lane).toBe(1);
 expect(p['2:0'].skill).toBeUndefined();expect(p['2:1'].skill).toEqual({mc:1});
});
it('独立增伤可交换，减冷却、共享追加次数和未知联动保序',()=>{
 const team=[{effects:['upAtk','upCommandall','shortenSkill'].map((type,j)=>({type,skill:j+1,target:'self',v:1}))},{},{}];
 const c=model(team,null),f=i=>footprint(c,i,0);
 expect(commute(f(0),f(1))).toBe(true);expect(commute(f(0),f(2))).toBe(false);
 const order=(i,j)=>resourceKey(cast(c,cast(c,start(c),i,0,0),j,0,0));
 expect(order(0,1)).toBe(order(1,0));expect(order(0,2)).not.toBe(order(2,0));
 team[0].reload=[{left:1,value:1}];expect(commute(f(0),f(1))).toBe(false);
 team[0].reload=[];team[0].effects[0].conditional=true;expect(commute(f(0),f(1))).toBe(false);
});
it('支配前沿同时保留充能和增伤极值',()=>{
 expect(frontier([[1,1],[3,1],[2,2],[1,4]],x=>x)).toEqual([[3,1],[2,2],[1,4]]);
});
