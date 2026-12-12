import {it,expect} from 'vitest';
import {benchBuild} from '../src/solver/practicalSettings.js';
import {verified,fixedPlan,hintPlanOf} from '../src/solver/verifiedBond.js';
import {weakHandProgram} from '../src/solver/practicalEntries.js';
import {makeCheck} from '../src/solver/practicalRefine.js';
import {reordered,frontier} from '../src/solver/refineCodes.js';

it('培养上限为零和空白都保留账号已经开启的追加',()=>{
 const have={lv:90,appendLvs:[10,10,10,10,10]};
 const s={training:{limits:{appendLvs:[null,1,10,null,0]}}};
 expect(benchBuild({s,id:1,have}).appendLvs).toEqual([10,10,10,10,10]);
 expect(have.appendLvs[4]).toBe(10);
});
const route={ok:true,proof:'cards-v2',level:'any',turns:[{skills:[],attack:{target:0,cards:[{svt:1,card:0},{svt:0,np:true},{svt:1,card:2}]}}],waves:[{level:'any',pattern:[0,-1,0]}]};
it('重新排列站位仍保留中置宝具，旧版成功记录不能当证明',()=>{
 expect(verified({...route,proof:undefined})).toBe(false);
 const ids=[10,20,30],order=[30,20,10];
 expect(fixedPlan(route,ids,order,42).fixedTurns[0].pattern).toEqual([0,-3,0]);
 expect(weakHandProgram(hintPlanOf(route,ids,order)).program['1:0'].cards).toEqual([{}, {np:2}, {}]);
});
it('降配按卡位证明，不依赖 fixedCards 或旧百分比',async()=>{
 const fixed=fixedPlan(route,[0,1,2],[0,1,2],42);
 const entry={verification:{fixedPlan:fixed,request:{}}};
 const check=makeCheck({entry,ask:async req=>({ok:true,plan:{...route,ok:req.plan.fixedTurns[0].pattern[1]===-1,fixedWeakHand:true}})});
 expect(await check([])).toBe(true);
});
it('重排可以把队友减冷却移至受益者开完技能之后，不修改原打法',()=>{
 const turns=[{skills:[{svt:2,skill:1,target:0},{svt:0,skill:2,target:0}]},{skills:[{svt:0,skill:2,target:0}]}];
 expect(reordered(turns)[0].skills[1].svt).toBe(2);
 expect(turns[0].skills[0].svt).toBe(2);
});
it('省追加与省攻击力的两种御主礼装都保留',()=>{
 const a={cost:[100,0]},b={cost:[0,10]};
 expect(new Set(frontier([a,b,{cost:[100,10]}]))).toEqual(new Set([a,b]));
});
