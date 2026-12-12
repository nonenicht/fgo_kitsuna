// 各组独享去重和上界记录。一次派发只跑一个分工和一件御主礼装。
// 已验证榜与满配试伤名单分开。失败、超时和未尝试均不等于不可行。
import {setImmediate as yieldLoop} from 'node:timers/promises';
import {teamStream,planScript} from './questTeams.js';
import {verified, isCandidate} from './verifiedBond.js';
import {chargeHint} from './chargeHint.js';

// stopAfter：确认打得过的结果（实际编成照搬通过）凑够这么多个就立刻停（用户 2026-12-10，验证别的关卡时用）。
// onProgress：每隔 progressSeconds 秒报一次进度（生成了多少组、试了多少、剪了多少、还剩多少）。
// signal：页面上点“停止”时中止（APP 里用）
export async function race({reading,roster,pairs,codes,rules,engines,quest,options,build,bond,seconds,signal=null,onReady,onRoute=()=>{},retryBounds=true,onBound=()=>{},stopAfter=0,onProgress=null,progressSeconds=60,warn,hooks=null}){
  const {groups,compare}=teamStream({reading,roster,pairs,codes,rules});
  const profiles=new Map(roster.map(x=>[x.id,x])),codeBy=new Map(codes.map(x=>[x.id,x]));
  const stats={tried:0,found:0,none:0,cut:0,calls:0,runs:0,sims:0,bounded:0,capped:0,same:0,arrangements:0,quick:0,reused:0,savedSims:0,unconfirmed:0};
  // 只留得到结果要用的东西（用户 2026-12-10）：账面不通过的安排一概不留，也不为报告做统计。
  // teams 只放找到打法的那几条。以前把每一条安排都留着，群马本列到一万多组时主进程超过 4 GB 崩溃。
  const teams=[],slow=[],fresh=[],again=[],rescue=[],waiting=new Set();
  let rowCount=0;
  // 时限从开算就计时（seconds 是剩下的秒数），列名单也算在内，到了列名单同样停下（SPEC 第 10 节 2026-12-11）
  let busy=0,end=performance.now()+seconds*1000,complete=false,groupCount=0,aborted=false;
  const expired=()=>aborted||signal?.aborted===true||performance.now()>=end;
  function wake(){for(const f of waiting)f();waiting.clear()}
  signal?.addEventListener?.('abort',()=>wake(),{once:true});
  function* jobs(entries){
    for(const x of entries){
      const p=planScript(x);
      stats.arrangements++;
      for(const id of x.mcTry??[x.mc?.id??null,...codes.map(c=>c.id)]){
        const m=codeBy.get(id)??null;
        yield {x,p,m};
      }
    }
  }
  async function produce(){
    let tick=performance.now(),batch=[];
    function publish(){
      fresh.push(...batch);batch=[];
      fresh.sort((a,b)=>compare(b.entries[0],a.entries[0]));feed();wake();
    }
    for(const rows of groups){
      // 点了停止、时间到了或凑够了：列名单立刻停（用户 2026-12-11：“列名单也要停止”）。没列完不算列完，不调 onReady
      if(expired()){wake();return}
      rowCount+=rows.length;
      // planAllowed：用户在“打法方案”里勾掉的方案不试（SPEC 第 10 节 2026-12-10）
      const entries=rows.filter(x=>x.ok&&!planScript(x).unsupported&&(rules.planAllowed?.(x.plan)??true));
      if(entries.length){
        groupCount++;
        batch.push({entries,iter:jobs(entries),known:new Map(),seen:new Set(),ms:0,started:false,rescues:[]});
      }
      if(batch.length>=24)publish();
      if(performance.now()-tick>12){await yieldLoop();tick=performance.now()}
    }
    publish();complete=true;
    onReady(rowCount,groupCount);wake();
  }
  function finish(g,why){
    if(g.done)return;
    g.done=true;
    if(g.started)slow.push([g.ms/1000,g.entries[0].ids,g.entries.length,!!g.hit]);
    if(why==='bound')bond.stats.skipped++;
    if(why==='time'){if(g.started)stats.cut++;else stats.untouched=(stats.untouched??0)+1}
    if(!g.hit&&why==='exhausted')stats.none++;
    if(g.hit&&why!=='verified')stats.unconfirmed++;
  }
  // 有榜线后先给将派发的三人组算羁绊，同时预取排在前面的组。首解前不占用算力。
  const feeding=new Set(),FEED=bond.background??0;
  function feed(current){
    if(!FEED||expired()||!bond.hasLine())return;
    const take=g=>{
      const ids=g.entries[0].ids,key=ids.join('/');
      if(g.done||feeding.has(key)||bond.known(ids))return;
      feeding.add(key);
      bond.ensure(ids).finally(()=>{feeding.delete(key);feed()});
    };
    if(current && feeding.size<FEED)take(current);
    for(let i=fresh.length-1;i>=0&&feeding.size<FEED;i--)take(fresh[i]);
    if(complete&&!fresh.length)for(let i=0;i<again.length&&feeding.size<FEED;i++)take(again[i]);
  }
  async function step(e,g){
    const ids=g.entries[0].ids;
    if(expired())return finish(g,'time');
    if(bond.won(ids))return finish(g,'verified');
    feed(g);
    // 后台计算固定三人的真实上界。未完成时继续试打，已知追不上时才剪。
    if(bond.hasLine()&&!bond.known(ids)&&!FEED)await bond.ensure(ids);
    if(bond.beaten(ids))return finish(g,'bound');
    let job;
    if(g.retry){job=g.retry;g.retry=null}
    else if(g.deep)job=g.rescues.shift();
    else job=g.iter.next().value;
    if(!job){
      if(g.rescues.length){g.deep=true;return}
      return finish(g,'exhausted');
    }
    if(!g.started){stats.tried++;g.started=true}
    const {x,p,m}=job,mc=m?{id:m.id,level:m.level??10}:null,team=ids.map(build);
    const keys=p.waves.map((_,i)=>JSON.stringify([mc,p.waves.slice(0,i+1)]));
    const sig=JSON.stringify([mc,p.waves]); // hints 关闭，spend 与 mcSpend 不参与战斗
    if(!job.original&&!g.deep&&g.seen.has(sig)){stats.same++;return}
    g.seen.add(sig);
    const base={quest,options,team,mysticCode:mc};
    const common={critFocus:options.critFocus??25,critAll:options.critAll??42,waves:p.waves,spend:p.spend,mcSpend:p.mcSpend};
    async function found(r){
      if(!verified(r) && !isCandidate(r))return false;
      let ranked=false;
      try { ranked=await bond.accept(ids,r,mc,e.ask,expired,team); }
      catch(err){ warn(err.message); }
      const route=bond.completedRoute?.(ids) ?? (ranked && verified(r) ? r : null);
      if(!route){
        if(bond.manualPending?.(ids)){
          stats.manual=(stats.manual??0)+1;
          finish(g,'manual');
          return true;
        }
        return false;
      }
      g.hit=true;
      stats.found++;
      teams.push(x);
      x.run={ok:true,level:route.level,mc,invest:r.invest,at:g.entries.indexOf(x)+1,
        of:g.entries.length,sec:(g.ms+performance.now()-g.since)/1000,turns:route.turns};
      onRoute({ids,mc,turns:route.turns,waves:route.waves,level:route.level,coverageModel:'cards-v2'});
      if(stopAfter&&bond.count()>=stopAfter&&!aborted){stats.stoppedBy='count';aborted=true;wake();}
      finish(g,ranked?'verified':'found');
      return true;
    }
    const scout=!job.original&&!g.deep&&!g.quick;
    let hint=null;
    if(scout){g.quick=true;stats.quick++}
    if(!job.original&&!g.deep){
      try{hint=chargeHint(ids.map(id=>profiles.get(id)),p.waves,m)}catch(err){warn(err.message)}
    }
    if(bond.beaten(ids))return finish(g,'bound');
    // 估算遗漏多开等联动时仍能补搜。关闭补搜时保留被延后的安排。
    function deferBound(){
      if(retryBounds)g.rescues.push(job);
      else stats.deferredBounds=(stats.deferredBounds??0)+1;
    }
    if(!g.deep&&keys.some(k=>g.known.get(k)===false)){stats.capped++;deferBound();return}
    const q=await e.ask({...base,mode:'planSearch',plan:{...common,scout,chargeHint:hint,proposalOnly:true,bounds:!g.deep,
      ...(g.deep&&{extended:true,maxSims:2400,runSims:600,maxRuns:128,maxInvest:3}),boundKnown:keys.map(k=>g.known.get(k)===true?true:null)}});
    stats.calls++;
    // cancelled：停止后宽限期到了被取消（engine.js 的 cancel），按“没试完”算，不算打不过，也不写警告
    if(!q.ok){if(!q.cancelled)warn(q.error);if(scout||hint)g.retry={...job,original:true};return}
    const r=q.plan;
    stats.reused+=r.reused??0;stats.savedSims+=(r.savedSims??0)+(r.sharedSims??0);
    stats.runs+=r.runs??0;stats.sims+=(r.sims??0)+(r.scoutSims??0)-(r.savedSims??0)-(r.sharedSims??0);
    r.bounds?.forEach((b,i)=>{if(typeof b==='boolean')g.known.set(keys[i],b)});
    if(r.kind==='bound'){stats.bounded++;if(!g.deep)deferBound();return}
    if(await found(r))return;
    // 探路那次已经证明过的打法，重跑原顺序只会找回同一条（同样的开法、同样的证明），不再重跑
    if(r.scouted&&!(scout&&verified(r))){g.retry={...job,original:true};return}
    if(!g.deep&&(r.budget||r.kind==='np'))g.rescues.push(job);
  }
  async function consume(e){
    // e.retired：空闲内存不够时 practicalRun 关掉这个引擎；手上这一步做完就不再接（SPEC 第 10 节 2026-12-10）
    while(!expired()&&!e.retired){
      // 每组先获得一次派发；名单生成期间也不插入旧组的重试或深搜。
      const g=fresh.pop()||(complete&&(again.shift()||rescue.shift()));
      if(!g){
        if(complete&&!busy)return;
        await new Promise(resolve=>waiting.add(resolve));continue;
      }
      const start=performance.now();g.since=start;
      busy++;try{await step(e,g)}finally{busy--;wake()}
      g.ms+=performance.now()-start;
      if(!g.done)(g.deep?rescue:again).push(g);
      wake();await yieldLoop();
    }
  }
  const progress=()=>onProgress?.({generated:groupCount,complete,tried:stats.tried,found:stats.found,none:stats.none,
    pruned:bond.stats.skipped,waiting:fresh.length+again.length+rescue.length,running:busy});
  const timer=onProgress?setInterval(progress,progressSeconds*1000):null;
  // hooks.add(e)：算的过程中空闲内存多了，practicalRun 加开的引擎从这里接进来（用户 2026-12-10）。结束后再加不管用。
  // 和 Promise.all 一样：全部做完才算完，任何一个出错立刻结束；只是中途还能再加
  let left=0,over=false,allDone,anyFail;
  const finished=new Promise((r,j)=>{allDone=r;anyFail=j});
  const track=p=>{left++;p.then(()=>{if(--left===0)allDone()},anyFail)};
  track(produce());engines.forEach(e=>track(consume(e)));
  if(hooks)hooks.add=e=>{if(over||expired())return false;track(consume(e));wake();return true};
  try{await finished}
  finally{over=true;aborted=true;wake();if(timer)clearInterval(timer)}
  for(const g of [...fresh,...again,...rescue])finish(g,'time');
  if(signal?.aborted&&!stats.stoppedBy)stats.stoppedBy='user';
  return {teams,stats,slow,groupCount};
}
