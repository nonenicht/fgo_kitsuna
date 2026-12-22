import { expect, it } from 'vitest';
import { readQuest } from '../src/solver/questRead.js';
import { openingScripts } from '../src/solver/practicalRace.js';
import { formRoster } from '../src/solver/formRoster.js';

const waves=[[300],[100,100,100],[250]];
const actor=(id,aoe,dmg)=>({
  id,aoe,initial:100,tdLv:5,rarity:5,effects:[],td:100+id,
  damage:waves.map(row=>row.map((_,i)=>i===0||aoe?dmg:0)),
  matchup:waves.map(row=>row.map(()=>({color:1,relation:2000}))),
});
const switcher={...actor(1,false,400),npForms:[{...actor(1,true,110),change:{skill:1,choice:0}}]};
it('同一位的单体、全体可分别担任不同面的主力，读本人数不重复',()=>{
  const q=readQuest({waves,roster:[switcher,{...switcher,id:900,person:1},actor(2,false,5),actor(3,false,0)]});
  expect(q.waves.map(x=>x.clear)).toEqual([1,1,1]);
  expect(q.waves[1].attackers.find(x=>x.id===1)).toMatchObject({singleForm:true,areaForm:true,smalls:true});
  expect(q.waves[1].cheapAoe).toBe(1);
  expect(q.waves[0].attackers.find(x=>x.id===1).frac).toBeCloseTo(400/300);
});
it('需要先放宝具变身的输出只允许从次面起提名，在先前有出手位的面安排准备宝具',()=>{
  const primary={...actor(1,false,0),npForms:[{...actor(1,true,400),change:{np:true}}]};
  const roster=[primary,actor(2,true,500),actor(3,false,0)];
  const q=readQuest({waves,roster});
  expect(q.waves.map(x=>x.attackers.some(a=>a.id===1))).toEqual([false,true,true]);
  const script={waves:[{np:[1]},{np:[1]},{np:[0]}]};
  expect(openingScripts(script,roster).map(x=>x.waves.map(w=>w.np))).toEqual([
    [[0,1],[1],[0]],[[1],[0,1],[0]]]);
  expect(script.waves[0].np).toEqual([1]);
  expect(openingScripts(script,[switcher,...roster.slice(1)])).toEqual([script]);
});
it('自己锁卡时不需要额外锁卡者，同一人的另一形态也不能成为搭档',()=>{
  const row={...actor(1,true,400),person:1,effects:[{type:'forceSelf',skill:1,target:'self'}],
    faces:waves.map(()=>[{color:1,count:5,critical:true,damage:120,extra:30}])};
  const reading=readQuest({waves,roster:[row,{...row,id:901},actor(2,false,1),actor(3,false,1)]});
  expect(reading.support.lockSelf).toBe(1);
  expect(reading.waves[0].lock).toMatchObject({by:null});
  expect(reading.waves[0].lock.with).not.toBe(901);
});
it('独立外观不增加可组队人数，分支和上场身份可原样恢复',()=>{
  const ids=[10,20,30],own=new Map(ids.map(id=>[id,{svtId:id,limitCount:4}]));
  const data={servants:ids.map(id=>({id,forms:id===10?[{appearances:[{lc:1},{lc:4}]}]:[{}]}))};
  const s={battleForms:{s10:1}};
  const r=formRoster({data,ids,s,own,supports:{10:{...own.get(10)}}});
  const second=r.tokens.find(t=>t!==10&&r.owner(t)===10);
  expect(r.allowed([10,second,30],'global')).toBe(false);
  expect(r.allowed([10,20,30],'front')).toBe(false);
  expect(r.allowed([second,20,30],'front')).toBe(true);
  const selection=r.choice([second,20,30]);
  expect(selection[0]).toEqual({own:1,support:1});
  expect(r.restore(ids,selection)).toEqual([second,20,30]);
});
