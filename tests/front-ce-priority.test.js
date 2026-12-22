import {describe,it,expect} from 'vitest';
import {attackRoles,bestFrontOrder} from '../src/solver/frontCe.js';
import {createCheck} from '../src/planner/linked-check.js';
import {bondRace} from '../src/solver/verifiedBond.js';
const ids=[1,2,3],quest={id:91,phase:1};
const build=svtId=>({svtId,limitCount:4,tdLv:1,lv:90});
const pt={kind:'pct',v:100,to:'pt'};
const data={quests:[{id:91,bond:1000}],servants:[1,2,3,4,5].map(id=>({id,cost:2,r:5,traits:[],forms:[{t:[],appearances:[{lc:0}]}]})),
  ces:[11,12,13,14,15].map(id=>({id,r:5,cost:1,bond:{base:pt,mlb:pt}}))};
const account={bond:{},grands:[],classBoards:{},servants:Object.fromEntries(data.servants.map(({id})=>[id,build(id)])),
  ces:Object.fromEntries(data.ces.map(({id})=>[id,{count:1,lv:100,limitCount:4,copies:[{lv:100,limitCount:4}]}]))};
const atk=id=>({11:0,12:0,13:1000,14:1800,15:2000})[id];
const route={proof:'cards-v2',ok:true,level:'np',turns:[{skills:[],attack:{target:0,cards:[{svt:2,np:true}]}}],waves:[{level:'np',cards:[]}]};
const roles=attackRoles({fixedTurns:[{cards:[{svt:2,np:true}]}]});
describe('前排先分配礼装',()=>{
  it('实际复核失败只保留最强前排，手动交换后按所选位置入榜',async()=>{
    const {backupRow}=await import('../src/solver/practicalEntries.js');
    const {signature}=await import('../src/solver/cePlacement.js');
    const b=bondRace({data,account,quest,settings:{cells:Array(6).fill(null)},options:{},scope:'back',build,atk});
    const baseline=ids.map(build),failed=async()=>({ok:true,plan:{fixedWeakHand:true,kind:'damage',failAt:0,ok:false}});
    await b.accept(ids,route,null,failed,()=>false,baseline);
    const row=backupRow(b.report().backup.find(r=>r.position==='back'));
    expect(row.placement.slice(0,3).map(s=>s.atk).sort()).toEqual([1000,1800,2000]);
    const placementChange={key:signature(row.placement),order:[2,1,0,3,4,5]};
    const seen=[];
    const r=await b.recheck(ids,row.route,null,async req=>{
      seen.push(req.team.map(t=>t.ce.id));return {ok:true,plan:{...route,fixedWeakHand:true}};
    },()=>false,baseline,{position:'back',placementChange});
    expect(seen[0]).toEqual([2,1,0].map(i=>row.placement[i].ce.id));
    expect(r.win.manualPlacement).toBe(true);
    expect(r.win.bond).toBe(row.bond);
  });
  it('全部锁位组合都保留原副本，前排取可移动的最高攻击力',()=>{
    const a=[0,1,2,5,4,3];
    for(let mask=0;mask<64;mask++){
      const free=a.map((_,i)=>!!(mask&(1<<i))),p=bestFrontOrder(free,a,roles);
      expect([...p].sort()).toEqual([0,1,2,3,4,5]);
      for(const [i,movable] of free.entries())if(!movable)expect(p[i]).toBe(i);
      for(let i=0;i<3;i++)for(let j=3;j<6;j++)if(free[i]&&free[j])expect(a[p[i]]).toBeGreaterThanOrEqual(a[p[j]]);
    }
  });
  it('自动、手填自动和备选共用前排最强分配，明确指定的低 ATK 不移动',()=>{
    const b=bondRace({data,account,quest,settings:{cells:Array(6).fill(null)},options:{},scope:'back',build,atk});
    const jobs=edits=>b.layoutJobs(ids,route,null,ids.map(build),edits).jobs;
    for(const edits of [null,ids.map(id=>({id}))]){
      const list=jobs(edits);
      expect(list.length).toBeGreaterThan(0);
      expect(list[0].req.team.map(t=>atk(t.ce.id)).sort((a,b)=>a-b)).toEqual([1000,1800,2000]);
      expect(list[0].req.team[2].ce.id).toBe(15);
    }
    const pinned=jobs([{id:1,ce:{id:11,lv:100,limitBreak:true}},{id:2},{id:3}])[0];
    expect(pinned.req.team.map(t=>t.ce.id)).toEqual([11,14,15]);
  });
  it('活动保留锁位与助战，全队型羁绊礼装只给一套，技能随卡色排序',()=>{
    const cells=[11,12,13,14,15,11].map((id,i)=>({kind:i===1?'support':'own',ces:[id],ceBuilds:[{id,lv:100,limitBreak:true}]}));
    const ctx={data,items:new Set(),event:{ces:[]},cells:[],ceProfiles:Object.fromEntries(data.ces.map(({id})=>[id,{atk:Array(100).fill(atk(id)),mlb:{}}]))};
    const w={team:ids.map(build),fixedPlan:{fixedTurns:[{cards:[{svt:2,np:true,color:1}]}]}};
    const o={layout:{cells}},a=createCheck(ctx,w).list(o);
    expect(a.length).toBe(1);
    expect(a[0].ce.slice(0,3).map(c=>c.id)).toEqual([14,12,15]);
    ctx.cells[0]={ces:[11]};ctx.items.add(14);ctx.ceProfiles[14].mlb={card1:200,upNpdamage:100};
    const memo=createCheck(ctx,w),list=memo.list(o);
    expect(list.every(v=>v.ce[0].id===11&&v.ce[1].id===12)).toBe(true);
    expect(list.sort((x,y)=>memo.score(y)-memo.score(x))[0].ce[2].id).toBe(14);
  });
});
