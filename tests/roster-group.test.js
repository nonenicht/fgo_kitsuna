import {it,expect} from 'vitest';
import {rosterKey,combinePlans} from '../src/solver/teamPlans.js';
import {placeArchive} from '../src/ui/archive-place.js';
it('站位和助战互换不拆分，保留同名人数',()=>{
 expect(rosterKey([1,2,3])).toBe(rosterKey([3,1,2]));
 expect(rosterKey([1,1,2])).not.toBe(rosterKey([1,2,2]));
});
it('归档同组三人保留高分，低分作为配置',()=>{
 const e=(key,bond)=>({key,bond,archiveId:key+bond,lowestTier:'custom',scopes:['global']});
 const q=placeArchive([e('a',99)],[e('b',80),e('a',77),e('b',91)],'global','custom',true);
 expect(q.below).toHaveLength(1);expect(q.below[0].bond).toBe(91);
 expect(q.below[0].alternatives[0].bond).toBe(80);
});
it('组合策略保留补刀在宝具之前的站位',()=>{
 const x={skills:[],nps:[0],cardPattern:[-1,0,-1]};
 const p=combinePlans([x],[{...x,nps:[1]}]).next().value;
 expect(p['1:0y'].cards).toEqual([{}, {np:0}, {}]);
});

import {transferPrograms} from '../src/solver/teamPlans.js';
it('调位后移植己方技能、目标、判断和卡，保留敌方编号，双同名允许两种对应',()=>{
 const s={model:'simple-1',program:{a:{skill:{svt:0,target:1,enemyTarget:2}},b:{test:[{svt:2,n:1}]},c:{cards:[{np:1},{svt:0},{}]}}};
 const a=[...transferPrograms(s,[1,2,3],[3,1,2])][0].program;
 expect(a.a.skill).toEqual({svt:1,target:2,enemyTarget:2});
 expect(a.b.test[0].svt).toBe(0);expect(a.c.cards[0].np).toBe(2);
 expect([...transferPrograms(s,[1,1,2],[1,2,1])]).toHaveLength(2);
 expect([...transferPrograms(s,[1,1,2],[1,2,2])]).toHaveLength(0);
 expect(s.program.a.skill.svt).toBe(0);
});
