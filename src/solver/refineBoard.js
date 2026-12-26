import {weakHandProgram} from './practicalEntries.js';
import {ceAdjustable,ceAtkAt} from './refineAtk.js';

// 同一条原始记录会先后出现在进度、最终榜和备选核验结果中，按本轮和原始编成识别。
// 排名、分数和其他条目的同名从者不是这次核验的凭据。
export function boardIdentity(run,e){
  return JSON.stringify([run,e.key,e.score,e.bond,e.layout,e.battleTeam,e.currentTeam,e.verification?.request?.quest,
    e.verification?.request?.options,e.verification?.fixedPlan,e.manualPlacement,e.ceLocked]);
}

const fields=['lv','atkFou','hpFou','tdLv','limitCount','skillLvs','appendLvs','cardStrengthens','commandCodes'];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

// 单面等使用手牌证明的榜单与三面本有不同的回包格式。只接收明确通过的原队。
export function handRosterEntry(entry,result){
  if(entry?.verification?.kind!=='byHand'||!entry.currentTeam||!result?.rows?.length)return null;
  const r=result.rows.find(r=>r.verification?.kind==='byHand'&&r.verification.replayVerified===true&&
    r.cost&&Object.keys(r.cost).length===0&&r.changes?.length===0&&same(r.team,entry.currentTeam));
  return r?{...entry,battleTeam:r.team,verification:r.verification,lowestTier:'current',training:[]}:null;
}

// 只对确实已经降到账号门槛的记录检查剩余差别。锁定礼装、冠位、形态和助战沿用本轮编成。
// 原始 currentTeam 的宝具可能是按计算基准填的，不能只比较“额外 ATK”和“追加共升”。
export function rosterTarget(e,account,{model,actual}={}){
  if(!account?.servants||!e.currentTeam||!e.battleTeam||e.verification?.kind!=='practical'||
    e.activityStages||model?.length!==3||actual?.length!==3)return null;
  const team=e.battleTeam.slice(),placement=e.placement?.slice();
  let exact=true;
  for(let i=0;i<3;i++){
    const m=model[i],b=e.battleTeam[i],a=e.currentTeam[i],x=actual[i];
    if(!b||m?.svtId!=null&&m.svtId!==b.svtId)return null;
    if(e.layout[i]?.kind==='support'&&!m?.own)continue;
    const sv=account.servants[b.svtId];
    if(e.layout[i]?.kind!=='own'||e.layout[i].id!==b.svtId||!sv||!m?.own||!x||!a||a.svtId!==b.svtId||
      !Number.isInteger(sv.tdLv)||!Number.isInteger(sv.lv)||!Array.isArray(sv.skillLvs)||
      x.lv!==sv.lv||x.fou!==(sv.atkFou??0)||x.app?.length!==5||
      x.app.some((v,j)=>v!==(sv.appendLvs?.[j]??0)))return null;
    const ce=ceAdjustable(m)&&b.ce?{...b.ce,lv:x.ceLv??m.ceLvMin}:b.ce;
    if(ce?.id!==a.ce?.id||ce?.lv!==a.ce?.lv||!!ce?.limitBreak!==!!a.ce?.limitBreak)return null;
    const current={...b};
    for(const k of fields){
      if(sv[k]!==undefined)current[k]=sv[k];
      else if(a[k]!==undefined)current[k]=a[k];
      else delete current[k];
    }
    if(ce)current.ce=ce;
    const tested={...b,lv:x.lv,atkFou:x.fou,appendLvs:x.app,tdLv:m.tdLv??b.tdLv};
    if(fields.some(k=>!same(tested[k],current[k])))exact=false;
    // 防止从者缺少再临阶段时按满破的技能继续核验。
    if(current.limitCount!=null&&b.limitCount!=null&&current.limitCount<b.limitCount&&
      b.battleForm!=null&&b.battleForm<=4&&b.battleForm>current.limitCount)return null;
    team[i]=current;
    if(placement?.[i]&&ceAdjustable(m)&&ce){
      placement[i]={...placement[i],ce,atk:ceAtkAt(m,ce.lv)};
    }
  }
  const verification={...e.verification,request:{...e.verification.request,team}};
  return {exact,entry:{...e,placement,battleTeam:team,currentTeam:team,verification}};
}

export function rosterEntry(target,proof){
  if(!target||proof?.ok!==true||proof.budget||!proof.hint?.length||
    proof.plan?.fixedTurns?.length!==proof.hint.length||proof.plan?.waves?.length!==proof.hint.length||
    proof.hint.length!==target.entry.verification.fixedPlan?.waves?.length)return null;
  const e=target.entry,{trace,playbook,...v}=e.verification;
  const level=proof.level??(['pick','any','np'].find(k=>proof.hint.some(h=>h.level===k)));
  if(!['pick','any','np'].includes(level))return null;
  return {...e,training:[],lowestTier:'current',verification:{...v,level,coverageModel:'cards-v2',coveragePercent:100,
    fixedPlan:proof.plan,plan:proof.hint,strategy:weakHandProgram(proof.hint)}};
}
