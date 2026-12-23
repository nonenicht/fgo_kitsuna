import { it, expect } from 'vitest';
import { rearAlternatives } from '../src/solver/rearSwaps.js';
import { questCategory } from '../src/core/input.js';
import { bondRace } from '../src/solver/verifiedBond.js';
const ids=[1,2,3],quest={id:91,phase:1};
const build=svtId=>({svtId,limitCount:4,tdLv:1,lv:90});
const route={proof:'cards-v2',ok:true,level:'np',turns:[{skills:[],attack:{target:0,cards:[{svt:2,np:true}]}}],waves:[{level:'np',cards:[]}]};
const roster=[[7,1,0],[7,1,500],[16,1,300],[7,3,200],[7,2,0],[3,1,500],[16,2,300],[7,1,200]];
const gear=[[12,1000,200,3],[12,1000,200,1],[9,1000,200,3],[9,1000,200,3],[12,0,100,null],[9,0,100,null],[12,2000,100,null]];
const data={quests:[{id:91,bond:1098,w:1}],wars:{1:{ev:2}},
  eventBond:{2:Object.fromEntries(roster.map((r,i)=>[i+1,{self:r[2],party:0}]))},
  servants:roster.map(([cost,t],i)=>({id:i+1,cost,r:5,traits:[t],forms:[{t:[t],appearances:[{lc:4}]}]})),
  ces:gear.map(([cost,,v,t],i)=>{
    const pt={kind:'pct',to:'pt',v,cond:t?[[t]]:null};
    return {id:i+11,r:5,cost,bond:{base:pt,mlb:pt}};
  })};
const account={bond:{},grands:[],classBoards:{},servants:Object.fromEntries(data.servants.map(({id})=>[id,build(id)])),
  ces:Object.fromEntries(data.ces.map(({id})=>[id,{count:1,lv:100,limitCount:4,copies:[{lv:100,limitCount:4}]}]))};
const atk=id=>gear[id-11]?.[1]??0;
const baseline=ids.map(id=>({...build(id),ce:{id:id+10,lv:100,limitBreak:true}}));
const race=(slots={},more={})=>bondRace({data,account,quest,options:{},scope:'back',build,atk,
  settings:{cells:Array.from({length:6},(_,i)=>slots[i]??null),costLimit:84},...more});
const ask=async req=>({ok:true,plan:{...route,ok:atk(req.team[2].ce?.id)>=2000,fixedWeakHand:true}});

const pin=(id,ce)=>({kind:'own',id,ces:[ce,null]});
const checkWinner=w=>{
  expect(w.score).toBe(11655);
  expect(w.bond).toBe(w.score);
  expect(w.scoreDetails.value).toBe(w.score);
  expect(w.team.map(t=>t.ce.id)).toEqual([12,15,17]);
  expect(w.layout.map(c=>c.ces[0])).toEqual([12,15,17,12,null,null]);
  expect(w.layout.slice(3).map(c=>c.id).filter(Boolean).sort()).toEqual([6,8]);
  expect(w.placement.map(c=>c.id)).toEqual(w.layout.map(c=>c.id));
};
it('次选前排能过时只换后排从者提分，先算后排再比较参考线，战斗只核一次',async()=>{
  // 旧版选 6 和 4 得 11216，锁住前排不改六格礼装，仅替换 4 即可达 11655。
  const b=race({},{floor:11400});
  let calls=0;
  await b.accept(ids,route,null,req=>{calls++;return ask(req)},()=>false,baseline);
  checkWinner(b.report().board[0]);
  expect(calls).toBe(1);
  expect(b.completedRoute(ids).ok).toBe(true);
  expect(b.report().best.score).toBe(11655);
});
it('手动核验和手填校验用同一个最终前排，同分替换按新编成核对',async()=>{
  const b=race();
  const r=await b.recheck(ids,route,null,ask,()=>false,baseline,{position:'back',varyNp:false});
  checkWinner(r.win);
  const party=[12,15,17].map((id,i)=>({id:i+1,ce:{id,lv:100,limitBreak:true}}));
  const manual=b.layoutJobs(ids,route,null,baseline,party).jobs[0].result;
  checkWinner(manual);
  const alternatives=rearAlternatives({entry:r.win,quest,account,data,settings:{costLimit:84}});
  expect(alternatives.bond).toBe(11655);
  expect(alternatives.slots.find(s=>s.svt===8).svtAlts).not.toContain(4);
});
it('重新求后排保留后排锁人、锁空礼装、候选范围及指定从者目标',()=>{
  const f={0:pin(1,12),1:pin(2,15),2:pin(3,17)};
  const s={5:pin(4,null)};
  const w=race(s).bestFront(ids);
  expect(w.layout[5].id).toBe(4);
  const scenarios=[
    {cells:Array.from({length:6},(_,i)=>s[i]??null)},
    {candidates:{[questCategory(data.quests[0])]:[4,5,6,7]}},
    {mode:'target',targetId:4},
  ];
  for(const settings of scenarios){
    const opts={costLimit:84,...settings};
    const {jobs}=race({},{settings:opts}).layoutJobs(ids,route,null,baseline);
    expect(jobs.length).toBeGreaterThan(0);
    for(const j of jobs){
      const r=j.result;
      const cells=Array.from({length:6},(_,i)=>i<3?pin(i+1,r.layout[i].ces[0]):opts.cells?.[i]??null);
      const ref=race({},{settings:{...opts,cells}}).bestFront(ids);
      expect(r.score).toBe(ref.score);
      if(settings.cells)expect(r.layout[5]).toMatchObject({id:4,ces:[null,null]});
      if(settings.candidates)expect(r.layout.map(c=>c.id)).not.toContain(8);
      if(settings.mode)expect(r.layout.map(c=>c.id)).toContain(4);
    }
  }
  expect(race({...f,...s}).bestFront(ids).score).toBe(11216);
});

it('同分替换保留已指定的助战和明确不带礼装的格子，只列符合范围的自有后排',()=>{
  const conditional={kind:'pct',v:100,cond:[[999]],to:'pt'};
  const d={...data,ces:[...data.ces,{id:18,r:5,cost:1,bond:{base:conditional,mlb:conditional}}]};
  const acc={...account,ces:{...account.ces,18:account.ces[11]}};
  const cells=[null,null,null,{kind:'support',id:5,ces:[null,null]},pin(6,null),null];
  const settings={costLimit:114,cells,candidates:{general:[4,7,8]}};
  const b=race({},{data:d,account:acc,settings});
  const entry=b.bestFront(ids);
  const {slots}=rearAlternatives({entry,quest,account:acc,data:d,settings});
  for(const i of [3,4]){
    const slot=slots.find(s=>s.index===i);
    expect(slot.svtAlts).toEqual([]);
    expect(slot.ces[0].alts).toEqual([]);
  }
  expect(slots.find(s=>s.index===5).svtAlts.every(x=>[4,7,8].includes(x))).toBe(true);
});

it('后排可换人也可换礼装时，每一种实际前排的得分都等于重新锁前三位求出的结果',()=>{
  const costs=[4,16,12,2,2,16,4,12],rates=[200,250,500,100,250,0,0,500];
  const cards=[[9,70,2000],[5,100,0],[12,50,0],[12,100,2000],[12,50,2000],[9,70,1000],[3,150,2000]];
  const d={...data,quests:[{id:91,bond:1000,w:1}],
    servants:data.servants.map((s,i)=>({...s,cost:costs[i]})),
    eventBond:{2:Object.fromEntries(rates.map((self,i)=>[i+1,{self,party:0}]))},
    ces:cards.map(([cost,v],i)=>{
      const pt={kind:'pct',to:'pt',v};
      return {id:i+11,r:5,cost,bond:{base:pt,mlb:pt}};
    })};
  const o={data:d,atk:id=>cards[id-11][2],settings:{costLimit:75}};
  const b=race({},o);
  const {jobs}=b.layoutJobs(ids,route,null,baseline.map(t=>({...t,ce:{...t.ce,lv:99}})));
  const selected=jobs.find(j=>j.req.team.map(t=>t.ce?.id).join('/')==='17/16/11');
  expect(selected.result.score).toBe(10674);
  for(const {result:r} of jobs){
    const cells=r.layout.map((c,i)=>i<3?pin(c.id,c.ces[0]):null);
    const ref=race({},{...o,settings:{...o.settings,cells}}).bestFront(ids);
    expect(r.score).toBe(ref.score);
    expect(r.scoreDetails.value).toBe(r.score);
  }
});
