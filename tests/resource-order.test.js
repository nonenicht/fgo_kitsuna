import {it,expect} from 'vitest';
import {equipment,orderCodes,rearProofKey} from '../src/solver/resourceOrder.js';
import {experiencePages} from '../src/solver/experience.js';
const mc=(id,key,value)=>({id,effects:[{key,value,offense:true}]});
const arts=mc(1,'upCommandall:{"id":4001}',500),buster=mc(2,'upCommandall:{"id":4002}',500),battery=mc(3,'gainNp|ptOne',3000);
const p=(color,initial=100)=>({initial,damage:[[60]],matchup:[[{color}]]});
it('同一组衣服会随打手卡色和充能缺口换序，保留全部候选',()=>{
  const rank=x=>orderCodes([arts,buster,battery],[x],[[100]],[0]).map(m=>m.id);
  expect(rank(p(1))[0]).toBe(1);expect(rank(p(2))[0]).toBe(2);
  expect(rank(p(1,70))[0]).toBe(3);expect(rank(p(1,70))).toHaveLength(3);
});
it('多面重新使用同一人时奖励回收及冷却，单面不虚构第二次使用',()=>{
  const cd=mc(4,'shortenSkill',2),refund=mc(5,'upDropnp',500),noop=mc(6,'none',0);
  const a=orderCodes([noop,cd,refund],[p(1)],[[100],[100]],[0,0]);
  expect(a.at(-1)).toBe(noop);
  expect(orderCodes([noop,cd,refund],[p(1)],[[100]],[0])[0]).toBe(noop);
});
it('经验候选分批继续，突破原先总量且不越过锁位',()=>{
  const own=new Map(Array.from({length:20},(_,i)=>[i+1,p(1)]));
  const pages=experiencePages({own,support:new Map(),waves:[[100]],fixed:[1],back:[2],pageSize:17});
  const seen=new Set();
  for(const page of pages){for(const x of page){expect(x.P).toContain(1);expect(x.P).not.toContain(2);seen.add(x.P.join());}if(seen.size>96)break;}
  expect(seen.size).toBeGreaterThan(96);
});
it('未声明固定前排不复用，御主礼装和前排变化必须区分',()=>{
  const req={team:[{svtId:1},null,null,{svtId:2}],mysticCode:{id:1}};
  const rear={...req,team:[...req.team.slice(0,3),{svtId:88,ce:{id:123},grand:true,equip3:{id:99}}]};
  expect(rearProofKey(req,true)).toBe(rearProofKey(rear,true));
  expect(rearProofKey(req,true)).not.toBe(rearProofKey({...req,team:[{svtId:9},null,null]},true));
  expect(rearProofKey(req,false)).toBeNull();
  expect(rearProofKey(req,true)).not.toEqual(rearProofKey({...req,mysticCode:{id:2}},true));
});

it('同一队按实测 NP、敌方余血和星数门槛改变礼装顺序，不奖励已清目标',()=>{
 const star=mc(8,'gainStar',20),team=[p(1),{},{}],codes=[arts,star,battery];
 const rank=x=>orderCodes(codes,team,[[100]],[0],{wave:1,actor:0,...x})[0];
 expect(rank({reason:'np',gap:2500})).toBe(battery);
 expect(rank({reason:'attack',remainingHp:[20],np:[100],stars:0,critAll:42})).toBe(arts);
 expect(rank({reason:'attack',remainingHp:[60],np:[100],stars:24,critAll:42})).toBe(star);
 expect(equipment(arts,team,[[100]],[0],{wave:1,remainingHp:[0]}).values[0]).toBe(0);
});
it('减冷却按非出手者能否重开有效技能评分，不用固定辅助名单',()=>{
 const team=[p(1),{effects:[{skill:1,type:'gainNp',target:'ptOne',v:3000}]},{}];
 const f={wave:1,reason:'np',gap:3000,cooldowns:[[0],[2],[0]]};
 const fit=n=>equipment(mc(n,'shortenSkill|ptOne',n),team,[[100]],[0],f);
 expect(fit(2).at[0].recipient).toBe(1);
 expect(fit(2).values[5]).toBeGreaterThan(fit(1).values[5]);
});
it('普通卡面还没有实测反馈时，给星礼装照样排序，不读空反馈（2026-12-09 测速时崩过）',()=>{
 const face={color:2,count:5,critical:true,damage:30000,extra:3000};
 const p={rarity:5,initial:0,damage:[[100],[100]],faces:[[face],[face]],effects:[],timing:[]};
 const team=[p,{...p},{...p}],waves=[[1000],[100000]];
 const mc={id:9,effects:[{key:'gainStar|self',value:50,slot:0,skill:91,turn:1}]};
 expect(()=>equipment(mc,team,waves,[0,0],-1,[2])).not.toThrow();
 expect(()=>orderCodes([mc,null],team,waves,[0,0],-1,null,null,[2])).not.toThrow();
});
