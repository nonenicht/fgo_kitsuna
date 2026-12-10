import {it,expect} from 'vitest';
import * as experience from '../src/solver/experience.js';
const {experienceSeeds,priority,aidValue}=experience;
import {prefixPlan} from '../src/solver/reference.js';

const p=(rarity,relation=1000,special=1000,damage=100)=>({rarity,damage:[[50],[0,damage]],matchup:[[],[{}, {relation,special,color:1}]]});
const waves=[[50],[10,100]];
// 辅助按技能数据识别（SPEC 第 10 节 2026-12-08）：给全队加攻击、充能的 77 号会被挑上，编号无关
const aide=(id)=>({...p(5,1000,1000,0),effects:[{type:'upAtk',v:500,target:'ptAll'}],party:30});
it('关底按最大 HP，克制与生效特攻交错，辅助按技能数据识别',()=>{
  expect('helpers' in experience).toBe(false);
  const own=new Map([[1,p(4,2000)],[2,p(5,2000)],[3,p(5,1000,1500)],[77,aide(77)],[4,p(3)]]);
  const a=experienceSeeds({waves,own,support:new Map(),allowFront:false});
  expect(a[0].group).toBe('advantage');expect(a[0].driver).toBe(2);
  expect(a[0].P).toContain(77);
  expect(a[0].actors.at(-1)).toBe(2);
  expect(a[1].group).toBe('special');
  expect(a.some(x=>x.driver===1)).toBe(true);
});
it('第三人同条件优先五星，再四星，低星锁位仍生效，同名助战独立',()=>{
  const own=new Map([[1,p(5,2000)],[504500,p(5,1000,1000,0)],[3,p(3)],[4,p(4)],[5,p(5)]]);
  const args={waves,own,support:new Map([[1,p(5,2000)]])};
  const a=experienceSeeds({...args,allowFront:false}).filter(x=>x.driver===1&&x.P.includes(504500));
  expect(a.slice(0,3).map(x=>x.P.find(id=>[3,4,5].includes(id)))).toEqual([5,4,3]);
  const b=experienceSeeds({...args,fixed:[1,3],back:[5],allowBack:false});
  expect(b.length).toBeGreaterThan(0);expect(b.every(x=>x.sup===1&&x.P.join(',')==='1,3')).toBe(true);
});
it('同档多怪按有效伤害分段，允许前两面出手，保留单项与普通候选',()=>{
  const both=p(5,2000,1500,80);both.damage[0]=[500];
  const own=new Map([[1,both],[2,p(5,2000,1000,500)],[3,p(5,1000,1800,300)],[4,p(5)]]);
  const a=experienceSeeds({waves,own,support:new Map(),allowFront:false});
  expect(a[0].group).toBe('advantage');
  expect(new Set(a.map(x=>x.group))).toEqual(new Set(['both','advantage','special','other']));
  expect(a.some(x=>x.driver===1&&x.actors[0]===1&&x.actors[1]!==1)).toBe(true);
  expect(a.some(x=>x.driver===1&&x.actors[1]===1)).toBe(true);
});
it('队友帮助只看技能数据：旧名单里的编号没有技能也不加分',()=>{
  const d=p(5,2000);
  expect(aidValue(aide(77),d,waves)).toBeGreaterThan(0.5);
  expect(aidValue({...p(5),id:1002200},d,waves)).toBe(0);
  expect(aidValue({...p(5),effects:[{type:'shortenSkill',v:1,target:'ptAll'}]},d,waves)).toBeCloseTo(0.35);
  expect(aidValue({...p(5),effects:[{type:'upAtk',v:500,target:'self'}]},d,waves)).toBe(0);
  expect(aidValue(d,d,waves)).toBe(0);
  // 同样条件下，带团队增益的人排在旧名单编号前面
  const own=new Map([[2,p(5,2000)],[1002200,p(5,1000,1000,0)],[99,aide(99)],[4,p(3)]]);
  const a=experienceSeeds({waves,own,support:new Map(),allowFront:false}).filter(x=>x.driver===2);
  expect(a[0].P).toContain(99);
});
it('未知试伤不排除普通搜索；经验排序响应耗时和下界',()=>{
  expect(experienceSeeds({})).toEqual([]);
  const j={quality:3,group:'other',penalty:0,f:{score:100}};
  const slow=new Map([['other',{tries:3,wins:0,ms:30000}]]);
  expect(priority(j,slow,50,100)).toBeLessThan(priority(j,new Map(),50,100));
  expect(priority(j,slow,50,100)).toBeGreaterThan(priority(j,slow,95,100));
});
it('宝具前缀捷径不得忽略指定卡色、出卡者或位置',()=>{
  const plan=cards=>prefixPlan([{skills:[],cards}]);
  expect(plan([{np:0},{any:true},{}])[0].nps).toEqual([0]);
  for(const c of [{color:1},{svt:0},{np:2}])expect(plan([{np:0},{},c])).toBeNull();
});


it('全队减冷却辅助仍能承担前一面输出，己方与助战均可，锁在后排时不调到前排',()=>{
  const helper={...p(5),damage:[[160],[0,0]],initial:100,effects:[{type:'shortenSkill',v:1,target:'ptAll'}]};
  const own=new Map([[1,{...p(5,2000,1500,300),damage:[[0],[10,300]],initial:100}],[2,{...p(4),damage:[[0],[0,0]]}],[106500,helper]]);
  expect(aidValue(helper,own.get(1),waves)).toBeGreaterThan(0);
  const seeds=experienceSeeds({waves,own,support:new Map([[106500,helper]])});
  expect(seeds.some(x=>x.driver===1 && x.actors[0]===106500 && x.actors[1]===1)).toBe(true);
  expect(seeds.some(x=>x.driver===1 && x.sup===106500 && x.actors[0]==='support' && x.actors[1]===1)).toBe(true);
  const locked=experienceSeeds({waves,own,support:new Map(),back:[106500]});
  expect(locked.some(x=>x.P.includes(106500))).toBe(false);
});it('两名队友的增益合起来算：宝具威力 + 威力增幅不能分开相加（SPEC 第 10 节 2026-12-08）',()=>{
  const d={...p(5),damage:[[50],[0,100]],matchup:[[],[{}, {relation:1000,special:1000,color:1,npUp:0,power:1000}]]};
  const A={...p(5,1000,1000,0),effects:[{type:'upNpdamage',v:500,target:'ptAll'}]};
  const B={...p(5,1000,1000,0),effects:[{type:'npScale',v:1000,target:'ptAll'}]};
  expect(experience.aidTeam([A],d,waves)).toBeCloseTo(0.5);
  expect(experience.aidTeam([B],d,waves)).toBeCloseTo(0);
  expect(experience.aidTeam([A,B],d,waves)).toBeCloseTo(1.0);
  expect(aidValue(A,d,waves)).toBeCloseTo(0.5);
});
it('三名以上队友的增益也全部算上',()=>{
  const d={...p(5),damage:[[50],[0,100]],matchup:[[],[{}, {relation:1000,special:1000,color:1,npUp:0,power:1000}]]};
  const A={...p(5,1000,1000,0),effects:[{type:'upNpdamage',v:500,target:'ptAll'}]};
  expect(experience.aidTeam([A,{...A},{...A},{...A}],d,waves)).toBeCloseTo(2.0);
});
it('换队友时新队友和留下的队友合起来算：只有威力增幅的人在有宝具威力的队里也有贡献',()=>{
  const d={...p(5),damage:[[50],[0,100]],matchup:[[],[{}, {relation:1000,special:1000,color:1,npUp:0,power:1000}]]};
  const A={...p(5,1000,1000,0),effects:[{type:'upNpdamage',v:500,target:'ptAll'}]};
  const B={...p(5,1000,1000,0),effects:[{type:'npScale',v:1000,target:'ptAll'}]};
  expect(experience.aidAdded(B,[B],d,waves)).toBeCloseTo(0);
  expect(experience.aidAdded(B,[A,B],d,waves)).toBeCloseTo(0.5);
  expect(experience.aidAdded(A,[A,B],d,waves)).toBeCloseTo(1.0);
});
