import {it,expect} from 'vitest';
import {jointNpScale,npMultiplier} from '../src/solver/gearRules.js';
import {withRoster,applyTraining,rosterModel} from '../src/solver/refineRoster.js';
import {refineModel,teamOf} from '../src/solver/practicalRefine.js';
import {fouUp} from '../src/solver/refineAtk.js';
import {exchangePlans,retimed,targetsFor,freeCeOrders} from '../src/solver/refineRoutes.js';
import {shortCompare} from '../src/solver/refineShort.js';
import {compareCodes} from '../src/solver/refineCodes.js';
import {alignedCode} from '../src/solver/alignedCode.js';
import {accountRoutes} from '../src/solver/accountRoutes.js';
import {moveEquipment} from '../src/solver/cePlacement.js';
import {bondRace} from '../src/solver/verifiedBond.js';

const dmg=(color,to='ptOne')=>({id:color,name:'礼装'+color,level:10,effects:[
  {key:'addState|'+to+'|upCommandall:[{"id":400'+color+'}]:[]|[]',slot:0,skill:41,value:300,turn:1,offense:true},
  {key:'addState|'+to+'|upNpdamage:[]:[]|[]',slot:0,skill:41,value:200,turn:1,offense:true},
  {key:'gainNp|ptOne||[]',slot:1,skill:77,value:1000,offense:true}
]});
const arts=dmg(1),quick=dmg(3),party=dmg(3,'ptAll');
it('异色魔放不高估。等充能的同色礼装可以提名，技能前后顺序和施放对象都不变',()=>{
 const charge={mc:1,target:1},burst={mc:0,target:2},before={svt:0,skill:2,target:1},after={svt:1,skill:2,target:2};
 const plan={fixedTurns:[{skills:[before,charge,after],cards:[{svt:1,np:true,color:1}]},
   {skills:[burst,after],cards:[{svt:1,np:true,color:1},{svt:2,np:true,color:3}]}]};
 const orig=structuredClone(plan);
 const enough={...quick,effects:quick.effects.map(e=>e.slot?{...e,slot:2}:e)};
 const less={...quick,effects:quick.effects.map(e=>e.slot?{...e,value:500}:e)};
 expect(alignedCode([arts],arts,plan)).toBeUndefined();
 expect(alignedCode([arts,less],arts,plan)).toBeUndefined();
 const better=alignedCode([arts,less,enough],arts,plan);
 expect(better.code).toBe(enough);
 expect(better.plan.fixedTurns[0].skills).toEqual([before,{mc:2,target:1},after]);
 expect(better.plan.fixedTurns[1].skills).toEqual([burst,after]);
 expect(plan).toEqual(orig);
 for(const color of [1,undefined]){
   const p=structuredClone(plan);p.fixedTurns[1].cards[1].color=color;
   expect(alignedCode([arts,quick],arts,p)).toBeUndefined();
 }
});
it('双宝具分别使用卡色与伤害占比，同一单体技能不能同时加给两人',()=>{
 const hit=npMultiplier(quick,3),miss=npMultiplier(arts,3);
 expect(jointNpScale(quick,[1,3],[1,3])).toBeCloseTo((1+3*hit)/4);
 expect(jointNpScale(arts,[1,3],[1,3])).toBeCloseTo((1+3*miss)/4);
 expect(jointNpScale(quick,[3,1],[3,1])).toBeCloseTo(jointNpScale(quick,[1,3],[1,3]));
 expect(jointNpScale(party,[3,1],[3,1])).toBeCloseTo((miss+3*hit)/4);
 expect(jointNpScale(quick,[3],[1])).toBeCloseTo(hit);
});
const a0=[0,0,0,0,0],ids=[23,47,49],unit=(i,high)=>({svtId:ids[i],lv:high?2:1,tdLv:high?5:2,atkFou:high?1200:0,appendLvs:[...a0],skillLvs:[10,10,10]});
const waves=[[1],[0],[2,1]].map(np=>({np}));
const move=(svt,skill,target=svt)=>({svt,skill,target});
const turns=[[move(1,0),{mc:1,target:1}],[move(0,0),move(1,1)],[move(0,1),move(1,2),move(2,0),move(2,1),move(2,2),move(0,2,2),{mc:0,target:2}]];
const base={waves,critAll:50,fixedTurns:turns.map((skills,i)=>({skills,target:1,anyOnly:true,pattern:[...waves[i].np.map(x=>-1-x),...Array(3-waves[i].np.length).fill(0)]}))};
const fx=(type,range='self',turn=1,colors=[])=>({type,range,turn,value:200,colors});
const meta=[{color:2,skills:[[fx('gainNp','ptAll'),fx('upAtk','ptAll',3)],[fx('upCommandall','self',3,[2])],[fx('gainStar'),fx('upAtk','ptAll',3)]]},
 {color:1,skills:[[fx('gainNp','ptAll')],[fx('upNpdamage','ptAll',3),fx('gainStar')],[fx('gainNp')]]},
 {color:3,skills:[[fx('gainStar')],[fx('upCommandall','ptAll',1,[3])],[fx('upAtk','self',3),fx('gainNp')]]}];
const entry={currentTeam:ids.map((_,i)=>unit(i,true)),battleTeam:ids.map((_,i)=>unit(i,true)),layout:ids.map(id=>({id,kind:'own'})),verification:{fixedPlan:base,request:{mysticCode:{id:1,level:10}}}};
entry.currentTeam=entry.currentTeam.map(t=>({...t,lv:1,atkFou:0}));
const account={servants:Object.fromEntries(ids.map(id=>[id,{tdLv:2}]))};
const curves=Object.fromEntries(ids.map(id=>[id,[1000,1100]]));
const build=e=>refineModel({entry:e,curves});
it('只从本人账号恢复现有宝具和芙芙。保留助战、手填低宝和原榜单',()=>{
 const e=structuredClone(entry);e.layout[2].kind='support';e.battleTeam[1].tdLv=1;
 const current=withRoster(e,account);const model=rosterModel(build(current));
 expect(model[0]).toMatchObject({fouMin:0,sMin:1000,tdLv:2});
 expect(fouUp(301,0)).toBe(310);
 const next=applyTraining(current,{model});
 expect(next.battleTeam.map(m=>m.tdLv)).toEqual([2,1,5]);
 expect(next.verification.request.team.map(m=>m.tdLv)).toEqual([2,1,5]);
 expect(e.battleTeam[0].tdLv).toBe(5);
 expect(teamOf({entry:current,model},model.map(m=>m.own?{lv:1,fou:0,app:a0}:null))[0].tdLv).toBe(2);
});
const sig=p=>p.waves.map(w=>w.np.join('')).join('/');
it('只换两次出手和同面先后，不丢手动锁色和卡位，不允许同人同面双发',()=>{
 const src=structuredClone(base);src.fixedTurns[2].pinLockedColors=true;src.fixedTurns[2].lockedColors=[2];
 src.fixedTurns[2].pattern=[-3,0,-2];
 const all=exchangePlans(src);
 expect(all.map(sig)).toEqual(expect.arrayContaining(['1/2/01','1/2/10','1/0/12']));
 expect(new Set(all.map(sig)).size).toBe(all.length);
 for(const p of all){
   expect(p.fixedTurns[2]).toMatchObject({lockedColors:[2],pinLockedColors:true});
   expect(p.fixedTurns[2].pattern[1]).toBe(0);
   for(const w of p.waves)expect(w.np.length).toBe(new Set(w.np).size);
 }
 expect(sig(src)).toBe('1/0/21');
});
it('跨面换人时提前群充、挪动匹配色增益、保留末面集星与第二发自充',()=>{
 const proposal=exchangePlans(base).find(p=>sig(p)==='1/2/01');
 const a=retimed(proposal,base,meta);
 const skills=a.fixedTurns.map(t=>t.skills);
 expect(skills[0]).toContainEqual(move(0,0));
 expect(skills[1]).toEqual(expect.arrayContaining([move(2,1),move(2,2),move(1,1)]));
 expect(skills[2]).toEqual(expect.arrayContaining([move(2,0),move(1,2)]));
 expect(skills.flat().some(m=>m.mc!=null)).toBe(false);
 expect(targetsFor(arts,0,[2,1],meta)[0]).toBe(1);
 expect(targetsFor(quick,0,[1,2],meta)[0]).toBe(2);
 expect(targetsFor(party,0,[2,1],meta).length).toBe(1);
 const reserved=retimed(proposal,base,meta,{saveBurst:true});
 expect(reserved.fixedTurns[2].skills).toContainEqual(move(2,1));
 expect(reserved.fixedTurns[1].skills).not.toContainEqual(move(2,1));
});
it('只有允许移动的己方活动礼装才可换位，相同副本不重复',()=>{
 const placement=[1,1,2,3,4,5].map((id,i)=>({kind:i===5?'support':'own',free:i<=2,ce:{id:91,lv:10*id,limitBreak:id===1},atk:id*10}));
 const e={...entry,placement,ceLocked:[false,false,false]};
 const options=freeCeOrders(e);
 expect(options).toHaveLength(2);
 for(const order of options){expect(order.slice(3)).toEqual([3,4,5]);expect(new Set(order).size).toBe(6);}
 expect(freeCeOrders({...e,manualPlacement:true})).toEqual([]);
 expect(freeCeOrders({...e,ceLocked:[false,false,true]})).toEqual([]);
 const a=structuredClone(e);a.placement[1].ce.id=127;a.placement[1].eventCe=true;
 const swap=freeCeOrders(a).find(o=>o[0]===1);
 expect(swap).toEqual([1,0,2,3,4,5]);
 const moved=moveEquipment(a.placement,swap);
 expect(moved[0].eventCe).toBe(true);expect(moved[1].eventCe).toBeFalsy();
});
it('只有后置群充、没有任何能移动的技能或可换的礼装时不重复调用原搜索',async()=>{
 const p=structuredClone(entry);
 p.verification.fixedPlan.waves[2].np=[1];
 p.verification.fixedPlan.fixedTurns.forEach((t,w)=>{t.skills=w===1?[]:[move(1,0)]});
 const calls=[];
 await accountRoutes({entry:p,model:build(p),meta,codes:[arts],ask:async q=>{calls.push(q);return {ok:true,plan:{}}}});
 expect(calls).toEqual([]);
});
it('从原方案点击比较可找出跨面换人、账号宝具与零芙芙的解，不向普通回放偷加选卡权限',async()=>{
 const e=withRoster(entry,account),model=build(e);let checks=0;
 const ask=async({team,plan,mysticCode})=>{
  checks++;expect(mysticCode.id).toBe(2);
  const s=plan.fixedTurns.map(t=>t.skills);
  if(!s[0].some(a=>a.svt===0&&a.skill===0))return {ok:true,plan:{kind:'np',failAt:0,actor:1,reason:'差 10 NP'}};
  if(sig(plan)!=='1/2/01'||!s[1].some(a=>a.svt===2&&a.skill===1))return {ok:true,plan:{kind:'damage',failAt:1}};
  if(!s[2].some(a=>a.mc===0&&a.target===0))return {ok:true,plan:{kind:'damage',failAt:2}};
  expect(team.map(m=>m.tdLv)).toEqual([2,2,2]);
  expect(plan.fixedTurns.every(t=>t.anyOnly)).toBe(true);
  return {ok:true,plan:{ok:true,proof:'cards-v2',level:'np',waves:plan.waves.map(()=>({level:'np'})),
    turns:plan.waves.map((w,i)=>({skills:s[i],attack:{target:0,cards:w.np.map(svt=>({svt,np:true}))}}))}};
 };
 const res=await shortCompare({entry:e,model,codes:[dmg(2)],ask,meta});
 expect(res.errors).toEqual([]);
 expect(res.rows[0]).toMatchObject({attack:0,extra:0,model:[{tdLv:2},{tdLv:2},{tdLv:2}]});
 expect(checks).toBeLessThan(22);
});

function win(p){
 return {ok:true,plan:{ok:true,proof:'cards-v2',fixedWeakHand:true,level:'np',waves:p.waves.map(()=>({level:'np'})),
   turns:p.waves.map((w,i)=>({skills:p.fixedTurns[i].skills,attack:{target:0,cards:w.np.map(svt=>({svt,np:true}))}}))}};
}
it.each([shortCompare,compareCodes])('短试和深算都保留补刀所需的一回合增益，低宝并列礼装分别重放',async compare=>{
 const e=withRoster(entry,account),model=build(e),tested=new Set();
 const ask=async({plan,team,mysticCode})=>{
  const skills=plan.fixedTurns[2].skills;
  if(sig(plan)!=='1/2/01'||!skills.some(a=>a.svt===2&&a.skill===1))return {ok:true,plan:{kind:'damage',failAt:1}};
  if(!skills.some(a=>a.mc===0))return {ok:true,plan:{kind:'damage',failAt:2}};
  expect(team.map(m=>m.tdLv)).toEqual([2,2,2]);tested.add(mysticCode.id);
  return win(plan);
 };
 const res=await compare({entry:e,model,codes:[dmg(2),arts],ask,meta,width:2});
 expect(res.errors).toEqual([]);
 expect([...tested].sort()).toEqual([1,2]);
 expect(res.done).toBe(2);
 expect(res.rows).toHaveLength(2);
 for(const r of res.rows)expect(r).toMatchObject({attack:0,extra:0,npExtra:0});
});
it('可选换人提案出错时仍按原打法重放，低宝没过不伪报低宝',async()=>{
 const e=withRoster(entry,account),model=build(e);
 const ask=async({plan,team})=>{
   if(sig(plan)!==sig(base))throw Error('当前形态不能换人');
   return team[2].tdLv<5?{ok:true,plan:{kind:'damage',failAt:2}}:win(plan);
 };
 const res=await shortCompare({entry:e,model,codes:[arts],ask,meta});
 expect(res.errors).toEqual([]);
 expect(res.rows[0]).toMatchObject({attack:0,extra:0,npExtra:9});
 expect(res.rows[0].model[2].tdLv).toBe(5);
});

it.each(['通过','未过','超时','未勾选'])('实际编成的替代御主礼装须有本身的完整证明，否则保留原解 · %s',async mode=>{
 const people=[...ids,51,52,53],quest={id:51,phase:1};
 const svt=svtId=>({...unit(0,true),svtId,limitCount:4,lv:90,atkFou:1000,hpFou:1000,
   cardStrengthens:[0,0,0,0,0],commandCodes:[null,null,null,null,null]});
 const members=Object.fromEntries(people.map(id=>[id,svt(id)]));
 const account={kind:'kitsuna-account',region:'JP',bond:{},classBoards:{},grands:[],mysticCodes:{},
   servants:members,ces:{}};
 const data={servants:people.map(id=>({id,cost:2,r:5,traits:[7],forms:[{t:[7],appearances:[{lc:0}]}]})),ces:[],quests:[{id:51,bond:1000}]};
 const b=bondRace({account,data,quest,options:{},build:svt,boardSize:2,balance:{stats:{}},
   codeProfiles:mode==='未勾选'?[arts]:[arts,quick]});
 const initial={ok:true,proof:'cards-v2',fixedWeakHand:true,level:'np',waves:[{level:'np'}],
   turns:[{skills:[{mc:0,target:0}],attack:{target:0,cards:[{svt:0,np:true,color:3}]}}]};
 let attempts=0;
 const ask=async q=>{
   const alt=q.mysticCode.id===quick.id;
   if(alt)attempts++;
   return {ok:true,plan:alt?{...initial,ok:mode!=='未过',budget:mode==='超时'}:initial};
 };
 await b.accept(ids,initial,{id:arts.id,level:10},ask,()=>false,ids.map(svt));
 const result=b.report().board;
 expect(attempts).toBe(mode==='未勾选'?0:1);
 expect(result).toHaveLength(1);
 expect(result[0].mysticCode.id).toBe(mode==='通过'?quick.id:arts.id);
 expect(result[0].coverage).toBe(100);
});
