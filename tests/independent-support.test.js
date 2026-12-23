import {describe, it, expect} from 'vitest';
import {DEFAULT_SETTINGS,buildInput} from '../src/core/input.js';
import {supportSettings, supportFields, setDraftCell, setSupportCE, editSupport, supportOf} from '../src/core/support.js';
import {pureBondInput} from '../src/solver/pureBond.js';
import {optimize} from '../src/core/optimizer.js';
import {evaluateLayout} from '../src/core/bond.js';
import {bruteForce} from './brute.js';
import {frontArrangements, bondRace} from '../src/solver/verifiedBond.js';
import {referenceCells} from '../src/solver/referenceFront.js';
import {rearAlternatives} from '../src/solver/rearSwaps.js';
import {cellsCEProblems} from '../src/solver/ceStats.js';
import {supportCeLocks} from '../src/solver/supportConfig.js';
import {supportLayouts} from '../src/solver/supportLayouts.js';
const quest={id:2,w:1,bond:1000,phase:1};
const build=svtId=>({svtId,limitCount:4,tdLv:1,lv:90});
const pt=v=>({kind:'pct',v,to:'pt'});
const ce=(id,base,mlb)=>({id,r:5,cost:12,bond:{base:pt(base),mlb:pt(mlb)}});
const data={quests:[quest],wars:{1:{}},ces:[ce(11,50,100),ce(12,100,300),{id:13,r:5,cost:9}],
  servants:[1,2,3,4,5,6].map(id=>({id,cost:4,r:5,traits:[id],forms:[{t:[id],appearances:[{lc:4}]}]}))};
const stock={bond:{},grands:[],classBoards:{},servants:Object.fromEntries(data.servants.map(({id})=>[id,build(id)])),ces:{}};
const empty=()=>Array(6).fill(null);
const own=id=>({kind:'own',id,ces:[null,null]});
const copy=(limitCount,lv)=>({limitCount,lv});
const helper={kind:'support',ces:[11,null],ceStats:[copy(0,20),null]};
const draft=(i,position='',friend=helper)=>{
  const cells=empty();
  cells[i]=friend;
  return {...structuredClone(DEFAULT_SETTINGS),questId:quest.id,cells,supportPosition:position,
    supportMode:'list',friendCEs:[12],ownedCE:{11:false,12:false}};
};
const calc=(s,restr)=>buildInput(data,s,restr).inp;
const layout=inp=>optimize(inp).results[0];
const route={proof:'cards-v2',ok:true,level:'np',turns:[{skills:[],attack:{target:0,cards:[{svt:2,np:true}]}}],waves:[{level:'np',cards:[]}]};
const friend=c=>c?.kind==='support';
const side=cells=>cells.findIndex(friend)<3?'front':'back';

describe('助战条件的保存、计算和重放',()=>{
  it('禁同名时指定助战从己方可选池排除，不允许已占用的己方前后排和助战冲突',()=>{
    const s=supportSettings(draft(5,'',{...helper,id:3}));
    const restr={uniqueSvtOnly:1};
    expect(calc(s).servants[3]).toBeDefined();
    const inp=calc(s,restr);
    expect(inp.servants[3]).toBeUndefined();
    const r=layout(inp);
    expect(r.score).toBe(bruteForce(inp).best);
    expect(evaluateLayout(inp,r.layout).problems).toEqual([]);
    for(const i of [0,4]){
      const fixed=structuredClone(s);
      fixed.cells[i]=own(3);
      expect(buildInput(data,fixed,restr).error).toMatch(/重复/);
      expect(buildInput(data,fixed).error).toBeFalsy();
    }
  });
  it('前后六个编辑入口不改变计算，只有显式固定才占用格子',()=>{
    for(let i=0;i<6;i++){
      const s=supportSettings(draft(i),'back');
      expect(s).toEqual(supportSettings(draft(0)));
      expect(s.cells).toEqual(empty());
      expect(s.supportLock).toMatchObject({...helper,row:''});
      expect(supportFields(s)).toHaveLength(7);
      expect(cellsCEProblems(data,supportFields(s))).toEqual([]);
      expect(supportCeLocks(supportFields(s))).toEqual({supportCeStats:[{id:11,lv:20,limitCount:0}]});
      const fixed=supportSettings(draft(i,'fixed'));
      expect(fixed.cells[i]).toEqual(helper);
      expect(fixed.supportLock).toBeNull();
      expect(layout(calc(fixed)).layout.cells[i].ces).toEqual([11]);
    }
    const stale=draft(3);delete stale.supportPosition;
    expect(supportSettings(stale).supportLock.row).toBe('');
    expect(supportSettings(stale,'back').supportLock.row).toBe('back');
    const missing=supportSettings(draft(1,'',{kind:'support',ces:[11]}));
    expect(cellsCEProblems(data,supportFields(missing))[0]).toMatch(/助战锁定.*突破/);
  });
  it('独立取消从者、移动编辑入口、取消锁位或改不带都不清掉其他条件',()=>{
    let s=draft(3,'fixed',{...helper,id:2});
    s={...s,...setDraftCell(s,3,null)};
    expect(s.supportPosition).toBe('');
    expect(supportOf(s)).toMatchObject({...helper,id:2});
    s={...s,...setDraftCell(s,0,{kind:'support'})};
    expect(supportOf(s)).toMatchObject({...helper,id:2});
    s={...s,...editSupport(s,{id:null})};
    expect(supportSettings(s).supportLock).toMatchObject(helper);
    s={...s,...editSupport(s,setSupportCE(supportOf(s),0,null))};
    expect(supportOf(s).ceStats[0]).toBeNull();
    expect(layout(calc(supportSettings(s))).layout.cells.find(friend).ces[0]).toBeNull();
  });
  it('指定从者、只锁礼装、只限制一排和显式不带均能独立复算',()=>{
    for(const id of [null,2])for(const card of [null,11,13,'auto'])for(const row of ['front','back','']){
      const s=supportSettings(draft(3,row,{kind:'support',id,ces:[card]}));
      const inp=calc(s),res=layout(inp);
      expect(res.score).toBe(bruteForce(inp).best);
      expect(res.score).toBe(Math.max(...(row?[row]:['front','back']).map(pos=>
        layout(calc({...s,supportLock:{...s.supportLock,row:pos}})).score)));
      if(row)expect(side(res.layout.cells)).toBe(row);
      const actual=res.layout.cells.find(friend);
      if(id)expect(actual.id).toBe(id);
      expect(actual.ces[0]).toBe(card==='auto'?12:card);
      expect(evaluateLayout(inp,res.layout).problems).toEqual([]);
      if(card!=='auto'){
        actual.ces[0]=12;
        expect(evaluateLayout(inp,res.layout).problems.join('')).toMatch(/助战礼装/);
      }
    }
  },30000);
  it('编成限制与玩家选择取交集，锁定的己方位置不得被覆盖',()=>{
    const s=supportSettings(draft(4));
    const a={...s,cells:[own(1),own(2),own(3),null,null,null]};
    expect(side(layout(calc(a)).layout.cells)).toBe('back');
    expect(optimize(calc(a,{supportRow:'front'})).results).toHaveLength(0);
    expect(buildInput(data,supportSettings(draft(0,'back')),{supportRow:'front'}).error).toMatch(/冲突/);
    expect(side(layout(calc(s,{supportRow:'front'})).layout.cells)).toBe('front');
  });
  it('同名自有礼装、助战礼装按各自突破结算，助战不消耗库存和 Cost',()=>{
    const s=supportSettings(draft(3,'back'));
    const locked=(id,st)=>({kind:id?'own':'ownAny',id,ces:[11,null],ceStats:[st,null]});
    s.cells=[locked(1,copy(4,100)),locked(null,copy(0,18)),locked(3,copy(3,69)),null,own(4),own(5)];
    s.costLimit=56;
    for (const account of [null,stock,{...stock,ces:{11:{count:1,copies:[copy(4,100)]}}}]){
      const {inp}=pureBondInput(data,s,quest,null,account);
      const best=layout(inp),res=evaluateLayout(inp,best.layout);
      expect(res.problems).toEqual([]);
      expect(res.cost).toBe(56);
      expect(res.rows.map(r=>r.pct)).toEqual(Array(5).fill(250));
      expect(res.total).toBe(7000);
      const aliases=best.layout.cells.slice(0,3).map(c=>c.ces[0]);
      expect(new Set(aliases).size).toBe(3);
      expect(aliases.map(id=>inp.ceCopies[id].id)).toEqual([11,11,11]);
      expect(aliases.map(id=>inp.ceCopies[id].lv)).toEqual([100,18,69]);
      expect(best.layout.cells[3].ces[0]).toBe(11);
      expect(best.score).toBe(bruteForce(inp).best);
    }
    expect(optimize(pureBondInput(data,{...s,costLimit:55},quest,null,stock).inp).results).toHaveLength(0);
  });
  it('冠位助战两格可携同名礼装、满破各算且不占己方库存',()=>{
    const q={...quest,kind:'grand',grand:{key:'Saber',label:'セイバー'}};
    const s=supportSettings(draft(3,'',{...helper,ces:[11,11],ceStats:[copy(4,100),copy(0,10)]}));
    s.grands={Saber:1};
    const {inp}=buildInput({...data,quests:[q]},s);
    const best=layout(inp);
    expect(best.score).toBe(bruteForce(inp).best);
    expect(best.layout.cells.find(friend).ces).toEqual([11,11]);
    expect(evaluateLayout(inp,best.layout).rows.every(r=>r.pct===150)).toBe(true);
  });
  it('参考前排优先沿用锁定的助战礼装和练度，不匹配的参考不能用于剪枝',()=>{
    const ref={cells:[own(1),own(2),{kind:'support',id:3,ces:['auto']}]};
    expect(referenceCells(ref,empty(),undefined,helper).variants[0].find(friend)).toMatchObject(helper);
    expect(referenceCells(ref,empty(),undefined,{...helper,id:5}).problem).toMatch(/助战/);
    ref.cells[2].ces=[12];
    expect(referenceCells(ref,empty(),undefined,helper).problem).toMatch(/礼装/);
  });
  it('实战上界、最终编成、后排可替换和手动核验沿用相同条件',async()=>{
    const s=supportSettings(draft(3,'',{...helper,id:2}));
    const supports=Object.fromEntries([1,2,3].map(id=>[id,{...build(id),support:true,ce:'auto',ceLv:100}]));
    const ids=[1,2,3],baseline=ids.map(build);
    expect(frontArrangements(ids,s.cells,'global',supports,s.supportLock).map(a=>a.borrow)).toEqual([null,2]);
    expect(supportLayouts({profile:()=>({})},[2],s,calc(s),{}).map(x=>x.ces)).toEqual([[11]]);
    const b=bondRace({data,account:stock,quest,options:{},settings:s,supports,build});
    const front=b.bestFront(ids,2),back=b.bestFront(ids,null);
    expect(b.bestFront(ids,1)).toBeNull();
    expect(front.support).toBe(2);
    expect(back.support).toBe(2);
    expect(b.upperNow(ids)).toBe(Math.max(front.bond,back.bond));
    const {jobs}=b.layoutJobs(ids,route,null,baseline);
    expect(new Set(jobs.map(j=>side(j.result.layout)))).toEqual(new Set(['front','back']));
    for(const j of jobs){
      expect(j.result.layout.find(friend).ces[0]).toBe(11);
      if(side(j.result.layout)==='front')expect(j.req.team.find(t=>t.support).ce).toEqual({id:11,lv:20,limitBreak:false});
    }
    const ask=async()=>({ok:true,plan:{...route,fixedWeakHand:true}});
    const r=await b.recheck(ids,route,null,ask,()=>false,baseline,{position:'back',varyNp:false});
    const swaps=rearAlternatives({entry:r.win,quest,account:stock,settings:s,data});
    const alt=swaps.slots.find(x=>x.kind==='support');
    expect(alt.svtAlts).toEqual([]);
    expect(alt.ces[0].alts).toEqual([]);
  });
});
