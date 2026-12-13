import { test } from 'vitest';
import assert from 'node:assert/strict'
import {bondRace,matchPrimaryHint,verified} from '../src/solver/verifiedBond.js'
import {backupRow} from '../src/solver/practicalEntries.js'

const clone=v=>JSON.parse(JSON.stringify(v))
const pct=v=>({kind:'pct',v,to:'pt',cond:[[7]]})
const ids=[1,2,3]
const quest={id:91,phase:1}
const svt=svtId=>({svtId,limitCount:4,lv:90,tdLv:1,skillLvs:[10,10,10],appendLvs:[0,0,0,0,0],
  atkFou:1000,hpFou:1000,cardStrengthens:Array(5).fill(0),commandCodes:Array(5).fill(null)})
const data={
  servants:[1,2,3,4,5,6].map(id=>({id,cost:2,r:5,traits:[7],forms:[{t:[7],appearances:[{lc:0}]}]})),
  ces:[41,42].map(id=>({id,cn:String(id),cost:1,r:5,bond:{base:pct(10),mlb:pct(id===41?100:60)}})),
  quests:[{id:quest.id,bond:1000}]
}
const account={kind:'kitsuna-account',region:'JP',bond:{},classBoards:{},grands:[],mysticCodes:{},
  servants:Object.fromEntries([1,2,3,4,5].map(id=>[id,svt(id)])),
  ces:{41:{count:1,lv:60,limitCount:4,copies:[{lv:60,limitCount:4}]},
    42:{count:2,lv:100,limitCount:4,copies:[{lv:100,limitCount:4},{lv:100,limitCount:4}]}}}
const baseline=ids.map(id=>({...svt(id),ce:{id:41,lv:100,limitBreak:true}}))
const route={proof:'cards-v2',ok:true,level:'np',turns:[0,1].map(svt=>({skills:[],
  attack:{target:0,cards:[{svt,np:true}]}})),waves:[0,1].map(()=>({level:'np',cards:[]}))}
const mc={id:40,level:10}
const make=()=>bondRace({data,account,quest,options:{probability:100},settings:{cells:Array(6).fill(null)},
  supports:{3:{...svt(3),ce:'auto'}},scope:'global',build:()=>null})
const fail={fixedWeakHand:true,ok:false,kind:'damage',failAt:1,gap:100,actor:2,reason:'第二面伤害不足',sims:17}

async function rows(modify=()=>({}),r=route){
  const b=make(),n={front:0,back:0}
  const ask=async req=>{
    const pos=req.team.some(t=>t.support)?'front':'back'
    const i=n[pos]++
    return {ok:true,plan:{...fail,gap:i+100,...modify(pos,i)}}
  }
  await b.accept(ids,r,mc,ask,()=>false,baseline)
  assert.equal(b.report().board.length,0)
  const result=b.report().backup.map(x=>clone(backupRow(x)))
  assert(result.length>0)
  return result
}

test('各助战分区只沿用最高羁绊失败提示，JSON 往返后仍能匹配',async()=>{
  const entries=await rows()
  assert.deepEqual(entries.map(x=>x.position).sort(),['back','front'])
  for(const entry of entries){
    const {route:r,position}=entry, hint=r.failHint
    const jobs=make().layoutJobs(ids,r,mc,baseline).jobs.filter(j=>j.req.team.some(t=>t.support)===(position==='front'))
    assert(hint)
    assert.equal(hint.gap,100)
    assert.equal(hint.sims,17)
    assert.equal(hint.maxSims,1500)
    assert(!verified(hint))
    assert.deepEqual(matchPrimaryHint(jobs[0],position,hint),hint)
    assert.equal(matchPrimaryHint(jobs[0],position==='front'?'back':'front',hint),null)
    assert.equal(matchPrimaryHint(jobs[0],position,{...hint,budget:true}),null)
    assert.equal(matchPrimaryHint(jobs[0],position,undefined),null)
    if(jobs.length>1)assert.equal(matchPrimaryHint(jobs[1],position,hint),null)
    for(const tweak of [
      req=>req.team[0].tdLv++,req=>req.options.probability--,req=>req.quest.phase++,
      req=>req.mysticCode.id++,req=>req.plan.fixedTurns[0].target++,req=>req.plan.maxSims=1600
    ]){
      const req=clone(jobs[0].req)
      tweak(req)
      assert.equal(matchPrimaryHint({...jobs[0],req},position,hint),null)
    }
  }
})

test('无结论、强制、未知或预算用完，不能借低分编成的结果填充提示',async()=>{
  for(const flags of [{budget:true},{forced:true},{kind:'unsupported'},{fixedWeakHand:false},{failAt:99}]){
    const entries=await rows((pos,i)=>i===0?flags:{})
    for(const entry of entries)assert.equal(entry.route.failHint,undefined)
  }
})

test('调整减冷却操作顺序后失败，不把它当原始输入的失败',async()=>{
  const r=clone(route)
  r.candidate=true
  delete r.proof
  r.turns[0].skills=[{mc:2,target:0},{svt:0,skill:1,target:0}]
  r.turns[0].cuts=[0]
  r.turns[1].skills=[{svt:0,skill:1,target:0}]
  const entries=await rows(()=>({kind:'state'}),r)
  for(const entry of entries)assert.equal(entry.route.failHint,undefined)
})

test('附加试算出错或只是预算中断，仍回到原装原顺序，不以附加建议直接入榜',async()=>{
 const alt={id:980,level:10}
 const more=clone(route);more.turns.push(clone(route.turns[0]));more.waves.push(clone(route.waves[0]))
 const charge={ok:false,fixedWeakHand:true,kind:'np',failAt:0,actor:0,sims:0,reason:'距满槽还差 15 个百分点'}
 for(const kind of ['throw','cancel','prefix','budget','ok']){
   const b=bondRace({data,account,quest,options:{probability:100},settings:{cells:Array(6).fill(null)},
     supports:{3:{...svt(3),ce:'auto'}},scope:'global',build:()=>null,
     codeProfiles:[{...alt,effects:[{key:'gainNp|ptOne',value:2000,slot:1}]}]})
   const calls=[]
   const ask=async q=>{
     calls.push(q.mysticCode.id)
     if(calls.length===1)return {ok:true,plan:charge}
     if(q.mysticCode.id===alt.id){
       if(kind==='throw')throw Error('simulated')
       const r=clone(more)
       r.turns[0].skills=[{mc:1,target:0}]
       return {ok:true,plan:{...r,fixedWeakHand:true,prefixOnly:kind==='prefix',budget:kind==='budget',cancelled:kind==='cancel'}}
     }
     return {ok:true,plan:{...clone(more),fixedWeakHand:true}}
   }
   const res=await b.recheck(ids,more,mc,ask,()=>false,baseline,{position:'front',alternatives:[alt]})
   assert.equal(res.ok,true)
   assert.equal(res.win.mysticCode.id,kind==='ok'?alt.id:mc.id)
   assert.deepEqual(calls,kind==='ok'?[mc.id,alt.id]:[mc.id,alt.id,mc.id])
   if(kind==='ok')assert.equal(res.win.fixedPlan.fixedTurns[0].skills[0].mc,1)
 }
})
