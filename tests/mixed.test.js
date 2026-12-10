import {it,expect} from 'vitest';
import {follow,focused,sketch,mixedPairs,starSupply} from '../src/solver/mixed.js';
import {blank} from '../src/solver/margins.js';
import {driverSeeds,experiencePages,legal,roster} from '../src/solver/experience.js';

const fx=(type,v,target='self',skill=1)=>({type,v,target,skill,turn:3});
const cards=d=>[false,true].flatMap(critical=>[1,2].map(color=>({
  color,critical,count:color===1?2:3,damage:d*color*(critical?2:1),extra:7
})));
const actor=(id,d,es=[],extra={})=>({id,rarity:5,tdLv:5,initial:100,damage:d.map(x=>[x]),
  faces:d.map(()=>cards(10)),effects:es,timing:[{cd:6}],...extra});
const gear={id:990,effects:[{key:'shortenSkill|ptOne||',skill:8,slot:1,value:2}]};
const waves=[[135],[100],[140]];
function fixture(){
  return [actor(71,[100,0,140],[fx('gainNp',10000)],{initial:0}),
    actor(83,[0,100,0],[fx('gainStar',42),fx('shortenSkill',2,'ptAll',2)],{timing:[{cd:7},{cd:7}]}),
    actor(95,[0,0,0])];
}
it('自然补刀按剩余卡位取最低值，宝具增益不抬高卡伤，未达到全暴门槛不全暴',()=>{
  const t=fixture(),b=()=>({...blank(),n:900,g:900});
  expect(follow(t,0,0,[0],41,{},b)).toBe(20);
  expect(follow(t,0,0,[0],42,{},b)).toBe(40);
  expect(follow(t,0,0,[0,1],42,{critAll:45},b)).toBe(10);
  expect(follow(t,0,0,[0,1,2],50,{},b)).toBe(0);
  expect(follow(t,0,0,[0],42,{},()=>({...blank(),critDamage:500}))).toBe(60);
  t[2].faces=[];expect(follow(t,0,0,[0],50,{},b)).toBe(0);
});
it('强制五张只给同人整链一次 EX，跨面估算按实际目标职阶倍率缩放',()=>{
  const t=fixture();
  expect(follow(t,0,0,[0],42,{},blank,0)).toBe(87);
  expect(follow(t,0,0,[1],42,{},blank,0)).toBe(80);
  for(const p of t){p.faces=[cards(10)];p.faceTarget=[1];p.matchup=[[{}, {relation:2000}],[{relation:1000}]]}
  expect(follow(t,1,0,[0],42,{},blank)).toBe(20);
});
it('有效集星整档计入，共同增益或并列超额不计',()=>{
  const s={stars:25,active:[{owner:0,target:0,from:0,end:1,left:-1,e:fx('upStarweight',500)}]};
  expect([...focused(cards(10),s,0,0)]).toEqual([]);
  s.active[0].e.colors=[1];expect([...focused(cards(10),s,0,0)]).toEqual([1]);
  s.active[0].e.colors=[2];expect([...focused(cards(10),s,0,0)]).toEqual([]);
});
it('给星补第一面，队友和衣服一起缩短冷却才能在末面再次充能',()=>{
  const t=fixture(),run=(m,repeat)=>sketch(t,waves,[0,1,0],m,{},repeat);
  expect(run(null).rows[2].gap).toBe(1);
  const q=run(gear);
  expect(q.rows[0].finish).toBe(true);
  expect(q.rows[2].gap).toBe(0);
  expect(q.steps.filter(x=>x.owner===0).map(x=>x.wave)).toEqual([1,3]);
  expect(run(gear,false).score).toBeLessThan(q.score);
  t[0].timing[0].cd=7;expect(run(gear).rows[2].gap).toBe(1);
  t[0].reload=[{left:1,value:1,slots:[1]}];expect(run(gear).rows[2].gap).toBe(0);
});
it('双宝具只剩一张补刀，单体溢伤不能补另一只',()=>{
  const t=fixture();t[0].damage=[[300,0]];t[1].damage=[[0,30]];
  const q=sketch(t,[[200,80]],[0],null).rows[0];
  expect(q.actors).toHaveLength(2);
  expect(q.left.some(x=>x>0)).toBe(true);
});
it('不依赖编号，锁位有效，御主只在许可列表内选，提名不改原输入',()=>{
  const own=new Map(fixture().map(x=>[x.id+7000,x])),o={own,waves,codes:[gear],fixed:[7095]};
  const copy=structuredClone(o),all=roster(o);
  const q=mixedPairs(o,all[0],all.slice(1),legal)[0].q;
  expect(q.mc).toBe(gear.id);expect(q.lift).toBeGreaterThan(0);
  expect(mixedPairs({...o,fixed:[99]},all[0],all.slice(1),legal)).toEqual([]);
  expect(driverSeeds(o,7071).some(x=>x.partnerHint&&x.preferredCode===gear.id)).toBe(true);
  expect(driverSeeds({...o,codes:[]},7071).some(x=>x.preferredCode===gear.id)).toBe(false);
  expect(o).toEqual(copy);
});
it('实用搜索延后展开，保持原首选，额外候选能进入实际分页',()=>{
  const own=new Map([...fixture(),...Array.from({length:9},(_,i)=>actor(101+i,[1,1,1]))].map(x=>[x.id,x]));
  let warm=true;
  const pages=experiencePages({own,waves,codes:[gear],lazyMixed:true,warming:()=>warm,pageSize:1});
  expect(pages.next().value[0]?.partnerHint).toBeFalsy();
  warm=false;
  let found=false;
  for(let i=0;i<200&&!found;i++){const r=pages.next();if(r.done)break;found=r.value.some(x=>x.partnerHint)}
  expect(found).toBe(true);
});

it('软参数只改变顺序，不丢失原候选，不借用上一轮的结果',()=>{
  const own=new Map([...fixture(),actor(101,[20,20,20])].map(x=>[x.id,x]));
  const o={own,waves,codes:[gear],lazyMixed:true};
  const collect=partnerWeights=>{
    const all=[...experiencePages({...o,partnerWeights})].flat();
    expect(all.length).toBeGreaterThan(0);
    return new Set(all.filter(x=>!x.partnerHint).map(x=>JSON.stringify([x.P,x.actors,x.cardWaves])));
  };
  expect(collect({interval:3,recast:.8,finish:.05})).toEqual(collect({interval:6,recast:.1,finish:.8}));
});

it('首面已够时留星到缺口面，不能把同一份星用两遍',()=>{
  const t=fixture();
  t[0].effects=[];t[0].initial=100;
  t[1].effects=[fx('gainStar',42),fx('upAtk',1,'ptAll')];
  const q=sketch(t,[[80],[135]],[0,1],null);
  expect(q.rows.map(x=>x.stars)).toEqual([0,42]);
  expect(q.rows[1].finish).toBe(true);
  expect(q.steps.find(x=>x.owner===1).wave).toBe(2);
  const both=sketch(t,[[135],[135]],[0,1],null);
  expect(both.rows.filter(x=>x.finish)).toHaveLength(1);
});
it('互斥目标不叠星，宝具和延迟给星不能冒充当面主动供星',()=>{
  const variants=['self','other'].map((branch,i)=>({...fx('gainStar',50-i*20),branch}));
  expect(starSupply({effects:[variants[1],{...fx('gainStar',50),np:true},
    {...fx('gainStar',50),delay:1}],variants})).toBe(50);
});
