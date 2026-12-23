// UI 侧仅保存榜单与未完成的请求。引擎逐条取件，每支队同一时间最多有一个请求。
const idle={status:'idle',board:[],pending:[],total:0,processed:0,busy:false,paused:false,floor:null,label:''};
export const emptyLinked=()=>({...idle});
const working=x=>x.status==='queued'||x.status==='working'||x.updating;
const sortRows=(a,b)=>b.bond-a.bond||a.switches-b.switches||(a.rank??Infinity)-(b.rank??Infinity);
async function transport(body,signal){
  const req=await fetch('/__client/linked',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
  if(!req.ok&&req.status!==409&&req.status!==503){
    const result=await req.json().catch(()=>null);
    throw Error(result?.error||'活动核验服务返回 '+req.status);
  }
  return req.json();
}
export function linkedSession({worker,input,send,post=transport,token=crypto.randomUUID(),keepFreeGB}){
  let floor=null,paused=false,dead=false,active=null,wait=null,count=0,label='正在读取活动周回设置';
  const rows=new Map(),queue=[],ids=new Map(),misses=new Map();
  let ready,ordinary=false,served=0;
  const whenReady=new Promise(resolve=>{ready=resolve});
  function render(message){
    if(dead)return;
    const all=[...rows.values()],verified=all.filter(r=>r.status==='verified').sort(sortRows);
    const pending=all.filter(r=>r.status!=='verified');
    // 活动优先的名次与停止条件一致。相同三人组的不同形态和打法仍可展开、手动调整。
    const others=[],fronts=new Map();
    const board=input.priority&&!ordinary?verified.filter(row=>{
      const trio=row.entry.battleTeam.slice(0,3).map(m=>m.svtId).sort().join('/');
      if(!fronts.has(trio)){fronts.set(trio,fronts.size+1);return true}
      others.push({...row,otherOf:fronts.get(trio)});
      return false;
    }):verified;
    const teams=board.length;
    const processed=all.filter(r=>!working(r)).length,busy=floor==null||all.length>processed;
    const status=paused?'paused':floor==null?'preparing':busy?'working':'done';
    if(message)label=message;
    send({floor,status,teams,priority:!!input.priority&&!ordinary,ordinary,busy:busy&&!paused,paused,board,others,pending,total:all.length,processed,
      label:paused?'活动计算已暂停，进度已保留':busy?label:
        floor===0?'目前已满足活动目标，无需再刷':!all.length?(input.priority&&!ordinary?'局数已确定，等待活动候选打法':'最少局数下界已算出，等待战斗榜导入'):
          '本批核验结束，已通过 '+board.length+' 队，待核验 '+pending.length+' 队'});
  }
  function cancel(){
    clearTimeout(wait);wait=null;
    const controller=active;active=null;
    controller?.abort();
    void post({op:'stop',runToken:token}).catch(()=>{});
  }
  function close(){
    if(dead)return;
    dead=true;ready({cancelled:true});worker.terminate();cancel();
  }
  function fail(error){
    if(dead)return;
    ready({error});close();send({...idle,status:'error',error});
  }
  async function pump(){
    if(dead||paused||active||wait||!queue.length)return;
    // 活动优先先把已通过部分阶段的队伍核完。每四次按到达顺序取一次，
    // 避免从头核验的编成一直等不到。只在引擎空闲时换队，不打断在途请求。
    if(input.priority&&!ordinary&&queue.length>1&&served%4!==3){
      const priority=m=>{
        const row=rows.get(m.key);
        if(row?.manual)return Infinity;
        // 曾经通过一段，不代表余下的阶段也会很快通过。两次未过就按到达顺序等候。
        return (misses.get(m.key)??0)>=2?0:row?.covered??0;
      };
      let i=0;
      for(let j=1;j<queue.length;j++)if(priority(queue[j])>priority(queue[i]))i=j;
      if(i)queue.unshift(queue.splice(i,1)[0]);
    }
    const {key,id,request}=queue[0],controller=new AbortController();
    active=controller;
    const row=rows.get(key);
    render('正在核验实际前排'+(row?.rank?' · 战斗榜第 '+row.rank+' 名':'')+
      ' · 已覆盖 '+(row?.covered??0)+' / '+floor+' 局 · 内存不足时共用战斗引擎');
    try{
      // 即使只来了一支队，若还有多段实际前排待验证，也可以接着做下一次核验。
      const more=input.priority&&!ordinary&&(queue.length>1||
        row?.steps?.filter(s=>s.type==='run'&&!s.o?.cert).length>1);
      const result=await post({op:'check',runToken:token,request,keepFreeGB,...(more&&{more:true})},controller.signal);
      if(active!==controller||dead)return;
      if(result.retry||result.cancelled){
        render(result.error||'优先保障普通战斗，等待空闲资源后自动续算');
        wait=setTimeout(()=>{wait=null;pump()},2500);
        return;
      }
      if(input.priority&&!ordinary){
        // 只数实际核验的未通过。重连、暂停、内存等待、单次未过都不改变调度。
        if(row?.covered>0&&result.ok===true&&result.plan?.ok===false)
          misses.set(key,(misses.get(key)??0)+1);
        else misses.delete(key);
      }
      queue.shift();served++;
      worker.postMessage({id,reply:result});
    }catch(e){
      if(active!==controller||dead)return;
      queue.shift();worker.postMessage({id,error:e.message});
    }finally{
      if(active===controller){active=null;void pump()}
    }
  }
  function enqueue(key,entry,manual){
    misses.delete(key);
    const orig=rows.get(key);
    rows.set(key,orig.status==='verified'?{...orig,manual:!!manual,updating:true,reason:'正在尝试改进，已保留原方案'}:
      {...orig,manual:!!manual,status:'queued',reason:'等待核验'});
    if(floor>0)worker.postMessage({key,entry,manual});
  }
  worker.onmessage=({data:m})=>{
    if(dead)return;
    if(m.error){fail(m.error);return}
    if(m.ready){
      floor=m.floor;
      ordinary=!!m.plain;
      ready({floor,ordinary,cells:m.cells,...(m.supportLock&&{supportLock:m.supportLock})});
      if(floor===0)rows.clear();
      else for(const [key,x] of rows){
        rows.set(key,{...x,runs:floor});
        worker.postMessage({key,entry:x.draft?{draft:x.draft}:x.entry});
      }
      render('正在按最少局数安排编成');
    }else if(m.request){
      queue.push(m);void pump();
    }else if(m.row){
      const old=rows.get(m.key);
      if(!old)return;
      if(m.row.covered!==old.covered||m.row.status!=='working')misses.delete(m.key);
      if(old.status==='verified'&&m.row.status!=='verified'){
        rows.set(m.key,{...old,updating:m.row.status==='working',checks:m.row.checks,reason:m.row.reason});
      }else rows.set(m.key,{...old,...m.row,updating:!!m.row.updating});
      const running=m.row.status==='working';
      render(running?'正在核验实际前排 · 已覆盖 '+m.row.covered+' / '+floor+' 局':'正在处理其余队伍');
    }else if(m.label)render(m.label);
  };
  worker.onerror=e=>fail(e.message||'活动计算线程启动失败');
  const api={close,whenReady,
    draft(candidates){
      if(dead||floor===0||!candidates?.length||!input.priority||ordinary)return;
      const w=candidates[0],key='proposal'+(++count);
      const entry={battleTeam:w.team,layout:w.team.map(m=>({id:m.svtId,kind:m.support?'support':'own'}))};
      rows.set(key,{key,entry,draft:candidates,checks:0,runs:floor,covered:0});
      enqueue(key,{draft:candidates},false);
      render('已收到候选打法，正在按周回库存安排前后排');
    },
    add(board){
      if(dead||floor===0)return;
      // 收到时立即留存，避免同一轮榜单挤出旧队、手动核验补榜或同分换位时丢失。
      const rank=new Map();
      for(const [i,e] of (board??[]).entries()){
        const v=e.verification;
        const signature=JSON.stringify([e.key,e.bond,v?.request,v?.fixedPlan,e.refineCodes]);
        if(!ids.has(signature)){
          const key='team'+(++count);
          ids.set(signature,key);
          rows.set(key,{entry:e,key,combat:e.bond,rank:i+1,checks:0,covered:0,runs:floor});
          enqueue(key,e,false);
        }
        rank.set(ids.get(signature),i+1);
      }
      for(const [k,x] of rows)if(x.rank!==rank.get(k))rows.set(k,{...x,rank:rank.get(k)});
      render();
    },
    retry(key,manual){
      const x=rows.get(key);
      if(!x||dead||paused||working(x))return;
      enqueue(key,x.reset?(x.draft?{draft:x.draft}:x.entry):null,manual);
      render('继续核验这支队伍');
    },
    stop(){
      if(dead||paused)return;
      paused=true;worker.postMessage({pause:true});cancel();render();
    },
    resume(){
      if(dead||!paused)return;
      paused=false;worker.postMessage({pause:false});render('正在继续活动计算');void pump();
    },
  };
  render();
  try{worker.postMessage({init:input})}catch(e){fail(e.message)}
  return api;
}
