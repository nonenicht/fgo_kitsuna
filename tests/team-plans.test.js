import {it,expect} from 'vitest';
import {model,cast,start,footprint,commute,resourceKey} from '../src/solver/temporal.js';
it('独立增伤可交换，减冷却、共享追加次数和未知联动保序',()=>{
 const team=[{effects:['upAtk','upCommandall','shortenSkill'].map((type,j)=>({type,skill:j+1,target:'self',v:1}))},{},{}];
 const c=model(team,null),f=i=>footprint(c,i,0);
 expect(commute(f(0),f(1))).toBe(true);expect(commute(f(0),f(2))).toBe(false);
 const order=(i,j)=>resourceKey(cast(c,cast(c,start(c),i,0,0),j,0,0));
 expect(order(0,1)).toBe(order(1,0));expect(order(0,2)).not.toBe(order(2,0));
 team[0].reload=[{left:1,value:1}];expect(commute(f(0),f(1))).toBe(false);
 team[0].reload=[];team[0].effects[0].conditional=true;expect(commute(f(0),f(1))).toBe(false);
});
