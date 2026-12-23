import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supportSettings } from '../core/support.js';
import { phaseOf } from '../core/quest.js';
import { emptyLinked, linkedSession } from './linked-session.js';

// 与主搜索单向连接。活动的局数、羁绊和待核验项绝不回写战斗剪枝条件。
export function useLinked({data,quest,account,s,update,practicalRun,board,restr,busy}){
  const enabled=!!s.linkActivity;
  const goal=!enabled?'ordinary':s.activityFirst?'activity':'both';
  const [state,setState]=useState(emptyLinked);
  const live=useRef(null),mode=useRef('auto'),last=useRef('');
  const selected=useRef('');
  const phase=quest&&phaseOf(quest,s.questPhase)?.[0];
  const event=useMemo(()=>data.farming?.find(e=>e.quests.some(q=>q.id===quest?.id&&q.phase===phase)),[data,quest?.id,phase]);
  const q=event?.quests.find(q=>q.id===quest.id&&q.phase===phase);
  const contextKey=JSON.stringify([q?.id,phase,account?.profileId,account?.importedAt,data.generatedAt]);
  const ctx=practicalRun?.ctx;
  const source=s.planner?.events?.[event?.id];
  const desktop=globalThis.window?.__KITSUNA_CLIENT__?.linkedEngine===true;
  const available=!!q&&desktop;
  const old=practicalRun?.quest;
  const stale=old&&board?.length&&(old.id!==q?.id||old.phase!==phase);
  const unavailable=!desktop?'请在支持活动联动的本地桌面版中使用。':!q?'本关卡或阶段没有对应的活动周回数据。':
    !q.runs||!q.items?.length?'本关还没有可用的掉落样本。':'';
  const priority=goal==='activity'&&available;
  const issue=unavailable||(stale?'战斗榜属于其他关卡或阶段，请先切回原关卡或重新计算。':'');
  // 战斗中的连续进度通知大多没有新队。未启用时连榜单指纹都不用计算。
  const observe=enabled||!!live.current;
  const getVersion=()=>JSON.stringify([q?.id,phase,account?.profileId,account?.importedAt,data.generatedAt,source,
    s.eventBondChoices,s.forms,s.rearRange,s.allowB15,s.costLimit,s.cells,s.supportLock,s.friendCEs,s.ownedCE,s.ownedSvt,s.bond15,s.ceMlb]);
  const version=observe?getVersion():'';
  const signature=enabled&&(!priority||state.ordinary)?JSON.stringify(board?.map(e=>[e.key,e.bond,e.score,e.verification?.request,e.verification?.fixedPlan])):'';
  function clear(){
    live.current?.close();live.current=null;
    mode.current='auto';last.current='';selected.current='';setState(emptyLinked());
  }
  function load({floorOnly=false,deep=false,auto=false,start=null}={}){
    if((start?unavailable:issue)||!available)return;
    live.current?.close();
    mode.current=start?'priority':floorOnly?'floor':auto||enabled?'auto':'once';
    const {planner,...root}=s;
    const settings={...root,...(start?.settings??ctx?.request?.settings)};
    const saved=start?.account??ctx?.account??account;
    selected.current=contextKey;
    const input={data,event,q,p:supportSettings(source??{}),settings,restr:start?restr:ctx?.restr??restr,deep,priority:!!start,
      account:saved&&{profileId:saved.profileId,ces:saved.ces,servants:saved.servants,rosterMode:saved.rosterMode,
        ...(start&&{classBoards:saved.classBoards??{},grands:saved.grands??[]})}};
    const keep=Number(s.keepFreeGB);
    const worker=new Worker(new URL('./linked-worker.js',import.meta.url),{type:'module'});
    live.current=linkedSession({worker,input,send:setState,keepFreeGB:keep>=0.5&&keep<=64?keep:undefined});
    last.current=getVersion();
    if(!start&&!floorOnly)live.current.add(board);
    return live.current;
  }
  useEffect(()=>()=>live.current?.close(),[]);
  useEffect(()=>{
    if(!observe)return;
    // 活动优先持有开算时的快照。编辑下一轮的库存不应让在途的候选串到新设置。
    if(live.current&&selected.current!==contextKey){clear();return}
    if(mode.current==='priority'&&live.current&&priority){
      if(state.ordinary&&board?.length&&!issue)live.current.add(board);
      return;
    }
    if(issue||!available){
      if(live.current)clear();
      return;
    }
    const changed=live.current&&version!==last.current;
    if(changed)clear();
    // 在战斗首解前不启动规划线程，避免数据复制和整数规划与试伤竞争。
    if(!enabled||priority||mode.current==='once'||!board?.length)return;
    if(mode.current==='floor')mode.current='auto';
    if(!live.current){
      // 编辑库存时允许连续输入，最后一次修改才重新规划。
      const timer=setTimeout(()=>load({auto:true}),changed?650:75);
      return ()=>clearTimeout(timer);
    }
    live.current.add(board);
  },[contextKey,version,signature,issue,available,enabled,busy,priority,state.ordinary]);
  const dirty=mode.current==='priority'&&last.current!==version;
  return {enabled,available,goal,priority,unavailable,issue,event,q,state,load,dirty,
    startPriority:(settings,account)=>load({start:{settings,account},deep:state.status==='error'}),
    setGoal(next){
      if(next===goal)return;
      if(mode.current==='priority'||next==='activity'||state.paused||next==='ordinary')clear();
      update({linkActivity:next!=='ordinary',activityFirst:next==='activity'});
    },
    newBattle:clear,
    stop:()=>live.current?.stop(),resume:()=>live.current?.resume(),retry:(key,manual=false)=>live.current?.retry(key,manual)};
}
