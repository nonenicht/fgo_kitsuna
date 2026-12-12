import catalog from './catalog.js';
import { DEFAULT_SETTINGS } from '../core/input.js';
import { applyAccount, grandBoardOf } from './toplogin.js';
import { migrateCopyIndex } from '../solver/ceStats.js';

export const emptyAccount=()=>({kind:'kitsuna-account',v:1,region:'JP',servants:{},ces:{},grands:[],bond:{},mysticCodes:{},classBoards:{},warnings:[]});
export const newProfile=()=>({version:1,base:emptyAccount(),settings:structuredClone(DEFAULT_SETTINGS),edits:{},allEdits:{},training:{},allTraining:{},favorites:[],presets:[]});
export const normalLevel=r=>[65,60,65,70,80,90][r]??80;
export function blankServant(s,all=false){
  return {svtId:s.id,lv:all?normalLevel(s.r):1,limitCount:all?4:0,tdLv:all&&(s.r<=3||catalog.welfare.includes(s.no))?5:1,
    skillLvs:Array(3).fill(all?10:1),appendLvs:Array(5).fill(0),atkFou:all?1000:0,hpFou:all?1000:0,
    grails:0,cardStrengthens:Array(5).fill(0),commandCodes:Array(5).fill(null)};
}
export function copiesOf(c){
  return c?.copies??(c?Array.from({length:c.count},(_,i)=>i?{lv:1,limitCount:0}:{lv:c.lv,limitCount:c.limitCount}):[]);
}
export function ceStack(copies){
  const best=[...copies].sort((a,b)=>b.limitCount-a.limitCount||b.lv-a.lv)[0];
  return {...best,count:copies.length,copies};
}
export const get=(obj,path)=>path.split('.').reduce((v,key)=>v?.[key],obj);
export function put(obj,path,value){
  const keys=path.split('.'),last=keys.pop();
  if([...keys,last].some(k=>!k||Object.hasOwn(Object.prototype,k)||k==='prototype')) throw Error('字段无效');
  for(const k of keys)obj=obj[k]??={};
  obj[last]=value;
}
export function edit(p,all,changes){
  const key=all?'allEdits':'edits',edits={...p[key]};
  for(const [k,v] of Object.entries(changes))if(v===undefined)delete edits[k];else edits[k]=v;
  return {...p,[key]:edits};
}
function project(p,data,all){
  const b=structuredClone(p.base), roster={}, ce={},grand={grands:{},grands2:{}};
  for(const g of b.grands)grand[g.slot?'grands2':'grands'][g.key]=g.svtId;
  for(const s of data.servants){
    const orig=b.servants[s.id];
    roster[s.id]={...blankServant(s,all),...(all?{}:orig),owned:all||!!orig};
  }
  for(const c of data.ces)ce[c.id]={copies:copiesOf(b.ces[c.id]),owned:!!b.ces[c.id]?.count};
  const working={roster,ce,grand,bond:b.bond,mysticCodes:b.mysticCodes,commandCodes:b.commandCodes,grandNp:{}};
  for(const g of b.grands)working.grandNp[g.svtId]=!!g.bondCeNp50;
  const entries={...p.edits};
  if(all){
    for(const k of Object.keys(entries))if(k.startsWith('roster.'))delete entries[k];
    Object.assign(entries,p.allEdits);
  }
  for(const [k,v] of Object.entries(entries))put(working,k,structuredClone(v));
  return working;
}
export function effective(p,data,all=false){
  const w=project(p,data,all),b=p.base;
  const a={...b,servants:{},ces:{},grands:[],bond:w.bond,mysticCodes:w.mysticCodes,commandCodes:w.commandCodes,
    rosterMode:all?'all':'owned',training:{locks:{},caps:{},ceLocks:{},ceCaps:{},...(all?p.allTraining:p.training)}};
  for(const sv of data.servants){
    const {owned,...v}=w.roster[sv.id];
    if(owned)a.servants[sv.id]={...v,grand:null};
  }
  for(const c of data.ces){
    const v=w.ce[c.id];
    if(v.owned)a.ces[c.id]=ceStack(v.copies.length?v.copies:[{lv:1,limitCount:0}]);
  }
  for(const [slot,map] of [w.grand.grands,w.grand.grands2].entries())for(const [key,id] of Object.entries(map)){
    const sv=data.servants.find(x=>x.id===id);
    if(!a.servants[id]||!key.split(',').some(t=>sv.traits.includes(+t)))continue;
    a.servants[id].grand=key;
    a.grands.push({key,slot,svtId:id,board:grandBoardOf(sv.cls,data),bondCeNp50:!!w.grandNp[id]});
  }
  for(const [id,level] of Object.entries(a.mysticCodes))if(!level)delete a.mysticCodes[id];
  const s=applyAccount({...DEFAULT_SETTINGS,...p.settings},a,data).settings;
  for(const c of data.ces)if(!a.ces[c.id])s.ceMlb[c.id]=w.ce[c.id].copies.some(x=>x.limitCount>=4);
  // 旧设置里选过的“实战副本”（copyIndex）换成那张的突破和等级（SPEC 第 10 节 2026-12-11）。
  // 读的时候换，不改资料版本；下次改编队时存成新格式。副本已不在、或没选过副本的旧锁定留空，要用户自己填
  s.cells=migrateCopyIndex(s.cells,a);
  return {a,s};
}
// Convert legacy calculator controls into sparse overrides. No second copy of
// inventory is saved, so both calculators always project the same facts.
export function settingsPatch(p,data,all,patch){
  const {s}=effective(p,data,all),delta=typeof patch==='function'?patch(s):patch;
  const settings={...p.settings},changes={};
  const raw=Object.hasOwn(delta,'ceMlb')?project(p,data,all):null;
  for(const [k,v] of Object.entries(delta)){
    if(['grands','grands2'].includes(k)){
      for(const id of new Set([...Object.keys(s[k]),...Object.keys(v)]))if(v[id]!==s[k][id])changes['grand.'+k+'.'+id]=v[id]??null;
    }else if(['ownedSvt','ownedCE','ceMlb','bond15'].includes(k)){
      for(const {id} of (k==='ownedCE'||k==='ceMlb'?data.ces:data.servants)){
        if(k==='bond15'){
          if(v[id]!==s[k][id])changes['bond.'+id]=v[id]?{rank:15,max:v[id]===1?15:16}:{rank:0,max:10};
        }else if((s[k][id]!==false)!==(v[id]!==false)){
          if(k==='ceMlb'){
            const copies=structuredClone(raw.ce[id].copies);
            if(!copies.length)copies.push({lv:1,limitCount:0});
            if(v[id]!==false)copies[0].limitCount=4;
            else for(const c of copies)if(c.limitCount===4)c.limitCount=0;
            changes['ce.'+id+'.copies']=copies;
          }else changes[(k==='ownedSvt'?'roster.':'ce.')+id+'.owned']=v[id]!==false;
        }
      }
    }else settings[k]=v;
  }
  return edit({...p,settings},all,changes);
}
export function previewRefresh(p,data,base){
  const before=project({...p,edits:{}},data,false),after=project({...p,base,edits:{}},data,false);
  const conflicts=Object.keys(p.edits).map(path=>({path,old:get(before,path),next:get(after,path),manual:p.edits[path]}));
  const changes=[];
  for(const key of ['servants','ces','bond','grands','mysticCodes','commandCodes']){
    const old=p.base[key]??{},next=base[key]??{};
    for(const id of new Set([...Object.keys(old),...Object.keys(next)])){
      if(JSON.stringify(old[id])!==JSON.stringify(next[id]))changes.push({key,id,old:old[id],next:next[id]});
    }
  }
  return {changes,conflicts};
}

