import { it, expect } from 'vitest';
import { readQuest } from '../src/solver/questRead.js';
import { teamStream } from '../src/solver/questTeams.js';
const svt=(id,aoe,dmg,adv=false)=>({
 id, rarity:5, tdLv:5,aoe,initial:20,self:110,
 effects: id===3?[{type:'upAtk',v:600,turn:3,count:-1,target:'ptAll',skill:1}]:[],
 damage:Array.from({length:3},()=>Array(6).fill(dmg)),
 matchup:Array.from({length:3},()=>Array(6).fill({relation:adv?2000:1000,special:1000,color:2})),
 faces:Array.from({length:3},()=>[{color:2,count:5,critical:true,damage:40000,extra:20000},{color:2,count:5,critical:false,damage:10000}])
});
const roster=[svt(1,true,80000),svt(2,true,128000,true),svt(3,true,83000),svt(4,false,100000),svt(5,false,135000,true),svt(6,true,105000),svt(101,true,125000),svt(1000000003,true,129000)];
const owner=k=>k===101?1:k;
const allowTrio=ids=>new Set(ids.map(owner)).size===3;
const permutations=[[6,4,2],[6,4,2],[2,4,6],[5,3,1],[101,2,3],[1,2,101],[2,3,1000000003],[4,3,999],[0,2,3],[1,1,4],[1,2],[6,5,4]];
const waves=[[70000,70000],[98000,128000],[146000]];
function inspect(r){
 const main=[],keys=[],more=[],late=[];
 for(const rows of r.groups){
   if(!rows.length)continue;
   const {ids,tier}=rows[0]; keys.push(ids.join('/'));
   main.push(...rows.map(x=>JSON.stringify(x)));
   if(r.more){r.remember(ids);more.push(...r.more(ids,tier).map(x=>JSON.stringify(x)))}
 }
 if(r.later)for(const rows of r.later)late.push(...rows.map(x=>JSON.stringify(x)));
 return {main:main.sort(),more:more.sort(),late:late.sort(),keys};
}
it.each([0,1,2,3,4,5,6,7,8,9])('提名只调整顺序，保留形态、分工、原有排序分和延后任务 %s',i=>{
 const tierOf=x=>i===0?0:x%3;
 const rules={tierOf,owner,allowTrio,maxTier:i===3?1:2,...(i>=7?{pins:[1,2,3],scope:['front','back','global'][i-7]}:{}),...(i===6?{planAllowed:k=>k%2===0}:{})};
 const args={roster,reading:readQuest({roster,waves,rules:{staged:i%2===0}}),viableOnly:i!==4};
 const base=inspect(teamStream({...args,rules})),next=inspect(teamStream({...args,rules:{...rules,prefer:permutations}}));
 expect(base.main.length).toBeGreaterThan(0);
 expect(next.main).toEqual(base.main);
 expect(next.more).toEqual(base.more);
 expect(next.late).toEqual(base.late);
 expect(new Set(next.keys).size).toBe(next.keys.length);
 if(i>=7)expect(next.keys).toEqual(base.keys);
 if(!i){
   const expected=permutations.filter(xs=>xs.length===3&&allowTrio(xs)).map(xs=>xs.toSorted((a,b)=>owner(a)-owner(b)).join('/')).filter(k=>base.keys.includes(k));
   expect(expected.length).toBeGreaterThan(0);
   expect(next.keys.slice(0,new Set(expected).size)).toEqual([...new Set(expected)]);
 }
});
