// 简易计算器的临时编成。复用普通羁绊求解器，只覆盖本条记录中确实差异的条件。
import {supportOf,supportMoves} from '../core/support.js';
import {svtAllowed} from '../core/input.js';
import {lockedFront,locksForParty,SUPPORT_BASE} from './lockedFront.js';
import {ceLevelCap,ceUseLevel,lockedCeBuild} from './ceStats.js';
import {combatForms} from './combatForms.js';
import {manualSkills} from './manualSkills.js';
import {manualBuildDifferences,manualSkillRules,memberLabel,editManualBuild} from './manualBuild.js';
import {engineServant} from '../account/toplogin.js';
import {copiesOf} from '../account/profile.js';

const positions = ['前排 1','前排 2','前排 3','后排 1','后排 2','后排 3'];
const plain = {ces:['auto',null]};
const tagOf = m => (m.support?'s':'o') + m.id;
const fromGuest = c => c?.kind==='support';
const rowOf = i => i<3?'前排':'后排';
const titleOf = (list,id) => memberLabel(list.find(v=>v.id===id),id);
const describe = (data,ce) => ce==null?'不带礼装':'「'+titleOf(data.ces,ce.id)+'」Lv.'+ce.lv+(ce.limitBreak?' 满破':' 未满破');
const same = (ce,a) => (ce?.id??null)===(a?.id??null) && ce?.lv===a?.lv && !!ce?.limitBreak===!!a?.limitBreak;

function manualSeats(st,party,labels,review,restr,data){
  const s=st.bondSettings;
  const original=Array.from({length:6},(_,i)=>s.cells?.[i]??null);
  const svName=id=>memberLabel(st.svt.get(id),id);
  const sup=party.findIndex(m=>m.support);
  const fixed=original.findIndex(fromGuest);
  const friend={kind:'support',...plain,...supportOf(s),row:sup<0?'back':'front'};
  if(restr?.supportRow && restr.supportRow!==friend.row)
    throw Error('关卡要求助战在'+(restr.supportRow==='front'?'前排':'后排')+'，不能按这套站位入榜。');
  if(fixed>=0&&(sup>=0?fixed!==sup:fixed<3))
    review.push('助战锁在'+positions[fixed]+'，本次改为'+(sup>=0?positions[sup]:'后排')+'。');
  else if(fixed<0&&st.scope!=='global'&&st.scope!==friend.row)
    review.push('本轮只允许助战在'+(st.scope==='front'?'前排':'后排')+'，本次在'+(sup<0?'后排':positions[sup])+'。');
  if(sup>=0&&friend.id!=null&&friend.id!==party[sup].id)
    review.push(labels[sup]+' · 原指定助战是'+svName(friend.id)+'。');
  if(sup>=0)friend.id=party[sup].id;
  let cells=original.slice();
  if(fixed>=0)cells[fixed]=null;
  else {
    const moves=supportMoves(cells,friend,friend.row);
    const move=moves.find(v=>sup>=0?v.at===sup:v.at>=3&&v.to<3&&
      (!party[v.to]?.ce||same(party[v.to].ce,lockedCeBuild(cells[v.at],0))));
    if(move&&(sup>=0||cells.slice(3).every(Boolean)))cells=move.cells;
  }
  // 前排三人都锁了，借助战时让位者连同礼装一起退后。编辑时助战在第几格无关。
  if(sup>=0&&lockedFront(cells)) {
    const moved=locksForParty(cells,party,friend);
    if(moved!==cells) {
      // 填技能时三人的顺序可以不同。只用身份找到让位者，留下的两份装备始终跟人走。
      const front=party.map(m=>m.support?friend:moved.slice(0,3).find(c=>c.kind==='own'&&c.id===m.id));
      cells=[...front,...moved.slice(3)];
    }
  }
  const own=new Set(party.filter(m=>!m.support).map(m=>m.id));
  if(sup<0){
    let j=fixed>=3?fixed:cells.findIndex((c,k)=>k>=3&&fromGuest(c));
    if(j<0)j=cells.findIndex((c,k)=>k>=3&&!c);
    if(j<0){
      // 原助战在前排，后排全锁。先用本次主动提到前排的己方成员腾位，其次才考虑替换锁格。
      j=cells.findIndex((c,k)=>k>=3&&c?.kind==='own'&&own.has(c.id));
      if(j<0)j=cells.findIndex((c,k)=>k>=3&&c?.kind==='ownAny');
      if(j<0)j=cells.findLastIndex((c,k)=>k>=3&&c?.kind==='own');
      if(j<0)throw Error('关卡限制下没有可用的后排助战位置。');
      const c=cells[j],ce=lockedCeBuild(c,0);
      const person=c.kind==='own'?svName(c.id):'己方从者';
      review.push(positions[j]+'原锁定'+person+(ce?'和'+describe(data,ce):'')+'，本次让位给助战。');
      if(c.kind==='own'&&own.has(c.id)){
        const at=party.findIndex(m=>m.id===c.id);
        if(!cells[at])cells[at]=c;
      }
    }
    cells[j]=friend;
  }
  for(let i=3;i<6;i++){
    const c=cells[i];
    if(c?.kind!=='own')continue;
    if(own.has(c.id)){
      review.push(positions[i]+'原锁定'+svName(c.id)+'，本次改在前排，后排重新选人。');
      cells[i]={...c,kind:'ownAny',id:undefined,form:undefined};
    }else if(sup>=0&&restr?.uniqueSvtOnly&&c.id===party[sup].id){
      throw Error('关卡禁止重复编入'+svName(c.id)+'。'+positions[i]+'已有同名己方从者。');
    }
  }
  for(const [i,m] of party.entries()){
    const c=cells[i];
    if(c?.kind==='own'&&(m.support||c.id!==m.id))
      review.push(labels[i]+' · 此格原锁定己方'+svName(c.id)+'。');
    if(m.support&&c?.kind==='ownAny')review.push(labels[i]+' · 此格原指定己方从者。');
    if(m.support){
      if(c&&!fromGuest(c)&&c.ces?.[0]!=='auto'&&c.ces?.[0]!==undefined) {
        const old=lockedCeBuild(c,0);
        if(!same(old,m.ce===undefined?lockedCeBuild(friend,0):m.ce))
          review.push(labels[i]+' · 此格原锁定己方'+describe(data,old)+'，本次改用助战的礼装设置。');
      }
      cells[i]=friend;
    }
    else {
      const keep=c&&!fromGuest(c);
      cells[i]={...(keep?c:plain),kind:'own',id:m.id,form:keep&&c.id===m.id?c.form:undefined};
    }
  }
  return cells;
}

function setEquipment(o,st,party,cells,labels,review,caps){
  const {data,account}=o,s=st.bondSettings;
  const available=new Map();
  const level=b=>ceUseLevel(data,b,{raise:!!s.training?.limits?.ce,training:account.training});
  const copies=id=>{
    if(!available.has(id)){
      const record=account.ces?.[id];
      const all=copiesOf(record);
      available.set(id,all.map(c=>({id,lv:c.lv??1,limitCount:c.limitCount??4,limitBreak:(c.limitCount??4)===4})));
    }
    return available.get(id);
  };
  // 先占用原编队未改的锁定副本。每件己方礼装只用一次，助战不消耗己方库存。
  const take=(ce,reserved=false)=>{
    const list=copies(ce.id);
    let j=list.findIndex(b=>same(b,ce)&&(ce.limitCount==null||ce.limitCount===b.limitCount));
    if(j<0)j=list.findIndex(b=>b.limitBreak===ce.limitBreak&&b.lv<=ce.lv&&ce.lv<=level(b)&&
        (ce.limitCount==null||ce.limitCount===b.limitCount));
    if(j<0&&reserved&&list.length)j=0;
    return j>=0?list.splice(j,1)[0]:null;
  };
  for(const [i,c] of cells.entries()){
    if(!c||fromGuest(c))continue;
    const b=lockedCeBuild(c,0);
    if(b&&(i>=3||party[i].ce===undefined||same(b,party[i].ce))&&!take(b,true)) {
      const who=labels[i]??(positions[i]+(c.id?' '+memberLabel(st.svt.get(c.id),c.id):''));
      review.push(who+' · 原锁定的'+describe(data,b)+'超出库存，'+
        (account.ces?.[b.id]?.count?'同名副本已被其他位置占用':'账号未持有')+'。');
    }
  }
  for(const [i,m] of party.entries()){
    if(m.ce===undefined)continue;
    const c=cells[i],ce=m.ce,lock=c.ces?.[0],old=lockedCeBuild(c,0);
    if(lock!==undefined&&lock!=='auto'){
      if(same(ce,old)&&(old||lock==null))continue;
      review.push(labels[i]+' · 原锁定'+describe(data,old)+'，本次'+describe(data,ce)+'。');
    }
    const next={...c,ces:[ce?.id??null,null],ceStats:[null,null]};
    delete next.copyIndex;
    cells[i]=next;
    if(!ce)continue;
    const card=data.ces.find(v=>v.id===ce.id);
    let copy=null;
    if(m.support){
      const wanted=caps[i].ceLv??100, mlb=caps[i].ceMlb??true;
      const allowed=s.supportMode==='list'?s.friendCEs?.includes(ce.id):!!card?.bond;
      if(!allowed)review.push(labels[i]+' · '+describe(data,ce)+'不在本轮助战礼装候选内。');
      if(ce.limitBreak!==mlb||ce.lv!==wanted)review.push(labels[i]+' · '+describe(data,ce)+'，本轮助战礼装按'+(mlb?'满破':'未满破')+' Lv.'+wanted+'。');
    }else{
      copy=take(ce);
      if(!copy){
        const all=copies(ce.id);
        const summary=all.length?('可用副本为'+all.map(b=>'Lv.'+b.lv+(b.limitBreak?' 满破':' 未满破')).join('、')):
          account.ces?.[ce.id]?.count?'同名副本已被其他位置占用':'账号未持有';
        review.push(labels[i]+' · '+describe(data,ce)+'与库存不符，'+summary+'。');
      }
      if(!card?.bond&&!s.battleCEs?.includes(ce.id))
        review.push(labels[i]+' · '+describe(data,ce)+'不在本轮自动选择的礼装范围内。');
    }
    // 旧记录只保存是否满破。优先匹配账号副本，查不到时用能达到所填等级的最小突破。
    const limitCount=ce.limitBreak?4:copy?.limitCount??[0,1,2,3].find(n=>ce.lv<=ceLevelCap(data,ce.id,n));
    if(limitCount==null||ce.lv>ceLevelCap(data,ce.id,limitCount))
      throw Error(labels[i]+' · '+describe(data,ce)+'超出该礼装的等级上限。');
    next.ceStats[0]={lv:ce.lv,limitCount};
  }
}

export function manualScope(o,st,mc) {
  const {account,data,draft:{party},restr}=o;
  const s=st.bondSettings,review=[];
  const labels=party.map((m,i)=>positions[i]+' '+(m.support?'助战 ':'')+memberLabel(st.svt.get(m.id),m.id));
  const mine=party.filter(m=>!m.support).map(m=>m.id);
  if(new Set(mine).size!==mine.length)throw Error('同一名己方从者不能占两个位置。');
  if(restr?.uniqueSvtOnly&&party.some(m=>m.support&&mine.includes(m.id)))
    throw Error('关卡禁止重复编入同名己方和助战从者。');
  for(const [i,m] of party.entries()){
    const sv=st.svt.get(m.id);
    if(!sv||!svtAllowed(st.q,sv,restr))throw Error(labels[i]+'不能编入这个关卡。');
    if(m.support){
      if(!st.borrowable.includes(m.id))review.push(labels[i]+'不在本轮可借助战名单内。');
    }else{
      if(!st.ids.includes(m.id))review.push(labels[i]+'不在本轮参战候选内。');
      if(!account.servants?.[m.id])review.push(labels[i]+' · 账号未持有，按手填练度计算。');
    }
  }
  const cells=manualSeats(st,party,labels,review,restr,data);
  const ids=party.map(m=>m.support&&(st.pins||!st.ids.includes(m.id)||mine.includes(m.id))?SUPPORT_BASE+m.id:m.id);
  const caps=party.map(m=>m.support?st.supportBuild(m.id):st.ownBuild(m.id));
  const owned=party.map(m=>m.support?null:engineServant(account,m.id,data,{activeGrandIds:[]}));
  const skills=manualSkills(o.dataDir);
  const options=combatForms(o.dataDir,data);
  const forms={...s.forms},battleForms={...s.battleForms},disabled=[];
  const builds=party.map((m,i)=>{
    const cap=caps[i], raised=m.limitCount??cap.limitCount??4;
    const tag=tagOf(m),group=m.support?null:cells[i].form??forms[m.id];
    const pin=battleForms[tag]??(s.actualAppearance?raised:null);
    const bare={...cap,limitCount:raised};
    // 必须先指定手选外观，再合并同效果的形态，否则非代表再临会被吞掉。
    const find=look=>options(m.id,bare,{costumes:s.costumes,battleForms:{[tag]:look}},!!m.support);
    const choices=m.battleForm!=null?find(m.battleForm):[...(pin!=null?find(pin):[]),...find(null)];
    const match=x=>(pin==null||x.battleForm===pin)&&(group==null||x.form===group);
    const selected=m.battleForm!=null?choices.find(x=>x.battleForm===m.battleForm):choices.find(match)??choices[0];
    if(!selected)throw Error(labels[i]+'的出击外观不可用，请核对养成再临和允许的灵衣。');
    if(pin!=null&&pin!==selected.battleForm)
      review.push(labels[i]+' · 开战形态原锁定 '+pin+'，本次为 '+selected.battleForm+'。');
    if(group!=null&&selected.form!==group)
      review.push(labels[i]+' · 开战形态 '+selected.battleForm+' 与原锁定的羁绊形态不同。');
    if(!m.support&&group!=null) {
      cells[i]={...cells[i],form:selected.form};
      if(forms[m.id]!=null)forms[m.id]=selected.form;
    }
    battleForms[tag]=selected.battleForm;
    const why=manualSkillRules(skills,m.id,raised,selected.battleForm);
    disabled.push(why);
    return editManualBuild({...bare,battleForm:selected.battleForm},m,why,labels[i]);
  });
  for(const [t,step] of o.draft.steps.entries())for(const action of step.skills){
    if(action.mc!=null)continue;
    const msg=disabled[action.svt]?.[action.skill];
    if(msg)return {failure:{ok:false,failedWave:t+1,reason:'第 '+(t+1)+' 面，'+labels[action.svt]+' 技能 '+(action.skill+1)+' 未解锁。'+msg+'。'}};
  }
  review.push(...manualBuildDifferences(builds,caps,owned,labels,disabled));
  if(mc&&!st.codes.some(x=>x.id===mc.id)){
    const code=data.mysticCodes[mc.id];
    review.push('御主礼装「'+(code.cn||code.name||code.jp||mc.id)+'」不在本轮自动搜索范围内。');
  }
  setEquipment(o,st,party,cells,labels,review,caps);
  const supports={},base=builds.map((m,i)=>{
    if(m.support)supports[ids[i]]=m;
    const {ce,ceLv,ceMlb,...rest}=m;
    return rest;
  });
  const settings={...s,cells,supportLock:null,battleForms,forms,
    simulatedFront:mine.filter(id=>!account.servants?.[id])};
  const scope=party.some(m=>m.support)?'front':'back';
  const looks=base.map(m=>m.battleForm);
  const choice=looks.map((x,i)=>party[i].support?{own:null,support:x}:{own:x,support:null});
  return {review,ids,looks,settings,scope,supports,base,choice};
}
