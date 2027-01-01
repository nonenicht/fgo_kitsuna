import {schedule} from './boardSchedule.js';
// 各组独享去重和上界记录。一次派发只跑一个分工和一件御主礼装。
// 已验证榜与满配试伤名单分开。失败、超时和未尝试均不等于不可行。
import {setImmediate as yieldLoop} from 'node:timers/promises';
import {teamStream,planScript} from './questTeams.js';
import {verified, isCandidate} from './verifiedBond.js';
import {conditionalRoutes} from './conditionalRoutes.js';
import {chargeHint} from './chargeHint.js';
import {lockRoutes} from './lockRoutes.js';
import {firstRelay,supportOpening} from './supportOpenings.js';

// 候选分工用生成时的编号，实际出击按六格编号。敌方目标、技能编号和面数不变。
export function matchOrder(job,ids,order) {
  const positions=ids.map(id=>order.indexOf(id));
  if(positions.every((j,i)=>i===j))return job;
  const pos=i=>i==null||i<0?i:positions[i];
  const p={...job.p,waves:job.p.waves.map(w=>({...w,np:w.np.map(pos)}))};
  if(p.spend)p.spend=order.map(id=>p.spend[ids.indexOf(id)]);
  if(!job.fixedTurns)return {...job,p};
  const moved=new Map();
  function move(m){
    if(!moved.has(m))moved.set(m,{...m,...(m.svt!=null&&{svt:pos(m.svt)}),...(m.target!=null&&{target:pos(m.target)})});
    return moved.get(m);
  }
  const fixedTurns=job.fixedTurns.map(t=>({...t,skills:t.skills.map(move),
    pattern:t.pattern.map(n=>n<0?-1-pos(-1-n):n)}));
  return {...job,p,fixedTurns,reserve:job.reserve?.map(list=>list?.map(move))};
}

// 辅助宝具能改变后续宝具时，在前一面留出一格先放变身宝具。
// 不假定上一面一定有余量或充能；完整的动作序列仍由引擎逐面执行。
export function openingScripts(script, party) {
  let rows=[script];
  for (let i=0;i<party.length;i++) {
    const actor=party[i];
    if (!actor?.npForms?.some(v=>v.change?.np && v.damage?.some(h=>h.some(d=>d>0)))) continue;
    const first=script.waves.findIndex(w=>w.np.includes(i));
    if (first<0) continue;
    const primary=actor.damage?.some(h=>h.some(d=>d>0)) ||
      actor.npForms.some(v=>!v.change?.np && v.damage?.some(h=>h.some(d=>d>0)));
    const options=primary ? rows.slice() : [];
    for(const row of rows) for(let w=0;w<first;w++){
      const np=row.waves[w].np;
      if(np.length && np.length<3)
        options.push({...row,waves:row.waves.map((turn,j)=>j===w?{...turn,np:[i,...np]}:turn)});
    }
    rows=options;
  }
  const extra = supportOpening(script,party);
  return extra ? [...rows,extra] : rows;
}

// 队首可能仅在引擎忙碌的几个批次里领先。只记被严格超过的队首引用，不复制任务、不改变分层。
export function dispatchOrder(fresh,compare,bond,stats){
  const history=new Set();
  const head=g=>g.entries[0];
  const upper=g=>bond.cachedUpper?.(g.ids,g.shape);
  let turns=0;
  function remember(prev){
    const top=fresh.at(-1);
    if(!prev||prev.seed||!top||top.seed||top===prev||compare(head(top),head(prev))>=0)return;
    history.add(prev);
    if(history.size>6)history.delete(history.values().next().value);
  }
  function take(){
    const top=fresh.at(-1);
    if(!top||top.seed)return fresh.pop();
    let pick=top;
    // 保持首发，之后至多每四次给历史队首一次机会。同档内有完整上界时优先更高者。
    if(++turns>=4&&history.size){
      let saved;
      for(const h of history){
        if(h===top||head(h).tier!==head(top).tier)continue;
        if(!saved||Number.isFinite(upper(h))&&Number.isFinite(upper(saved))&&upper(h)>upper(saved))saved=h;
      }
      if(saved){pick=saved;turns=0;stats.returnedLeaders++}
    }
    if(pick===top&&Number.isFinite(upper(top))){
      // 不触发新的羁绊求值。没有完整上界的首位不会被挤掉。
      for(let i=fresh.length-2;i>=Math.max(0,fresh.length-6);i--){
        const c=fresh[i];
        if(c.seed||head(c).tier!==head(top).tier)break;
        if(Number.isFinite(upper(c))&&upper(c)>upper(pick))pick=c;
      }
      if(pick!==top)stats.upperPromotions++;
    }
    history.delete(pick);
    return pick===top?fresh.pop():fresh.splice(fresh.lastIndexOf(pick),1)[0];
  }
  return {remember,take,forget:g=>history.delete(g)};
}

// stopAfter：确认打得过的结果（实际编成照搬通过）凑够这么多个就立刻停（用户 2026-12-10，验证别的关卡时用）。
// onProgress：每隔 progressSeconds 秒报一次进度（生成了多少组、试了多少、剪了多少、还剩多少）。
// signal：页面上点“停止”时中止（APP 里用）
export async function race({reading,roster,pairs,codes,rules,engines,quest,options,build,bond,seconds,signal=null,pause=null,onReady,onRoute=()=>{},onActivity=null,retryBounds=true,onBound=()=>{},stopAfter=0,onProgress=null,progressSeconds=60,warn,hooks=null}){
  const {groups,compare,count,later,remember,more,assessAll}=teamStream({reading,roster,pairs,codes,rules:bond.balance?.prefer?{...rules,prefer:bond.balance.prefer}:rules,viableOnly:true});
  const profiles=new Map(roster.map(x=>[x.id,x])),codeBy=new Map(codes.map(x=>[x.id,x]));
  const stats={tried:0,found:0,none:0,cut:0,calls:0,runs:0,sims:0,bounded:0,capped:0,same:0,arrangements:0,quick:0,reused:0,savedSims:0,unconfirmed:0};
  // 只留得到结果要用的东西（用户 2026-12-10）：账面不通过的安排一概不留，也不为报告做统计。
  // teams 只放找到打法的那几条。以前把每一条安排都留着，群马本列到一万多组时主进程超过 4 GB 崩溃。
  const teams=[],slow=[],fresh=[],again=[],rescue=[],waiting=new Set();
  Object.assign(stats,{returnedLeaders:0,upperPromotions:0,layoutSlices:0});
  const order=dispatchOrder(fresh,compare,bond,stats),pending=[];
  // 内存不足时引擎会退役，不能把队列容量绑定在累计启动过的进程数上。
  const pendingLimit=()=>Math.min(24,Math.max(8,2*engines.filter(e=>!e.retired).length));
  let sinceCheck=0;
  let rowCount=0, supplementing=false, mixing=false, share=0;
  // 时限从开算就计时（seconds 是剩下的秒数），列名单也算在内，到了列名单同样停下（SPEC 第 10 节 2026-12-11）
  const now=()=>performance.now()-(pause?.elapsedMs()??0);
  let busy=0,end=now()+seconds*1000,complete=false,groupCount=0,aborted=false;
  const paused=()=>pause?.paused&&!signal?.aborted&&!aborted;
  const expired=()=>aborted||signal?.aborted===true||now()>=end;
  function wake(){for(const f of waiting)f();waiting.clear()}
  signal?.addEventListener?.('abort',()=>wake(),{once:true});
  function* jobs(entries){
    for(const x of entries){
      for (const p of openingScripts(planScript(x),x.ids.map(id=>profiles.get(id)))) {
        stats.arrangements++;
        for(const id of x.mcTry??[x.mc?.id??null,...codes.map(c=>c.id)]){
          const m=codeBy.get(id)??null;
          yield {x,p,m};
        }
      }
    }
  }
  const enabled=x=>x.ok && !planScript(x).unsupported && (rules.planAllowed?.(x.plan)??true);
  const special=roster.some(p=>p.conditionalNp)?new Map():null;
  function* attempts(entries,extend){
    if(special&&entries[0]?.ids.some(i=>profiles.get(i)?.conditionalNp)){
      // 到轮到这组且仍可入榜才做时间线估算。仅提早试打，不能占掉后续完整分工。
      const tokens=entries[0].ids,team=tokens.map(i=>profiles.get(i));
      // 仅试伤、回充和可用技能一致的形态轮换礼装。形态不同但身份相同也要保留首选。
      const key=JSON.stringify([rules.owner?tokens.map(rules.owner):tokens,team.map(p=>[p.td,p.skillIds,p.damage,p.refund,p.initial])]);
      const offset=special.get(key)??0;
      if(offset<3){
        if(special.size>=1024&&!offset)special.delete(special.keys().next().value);
        special.set(key,offset+1);
        try{yield* conditionalRoutes(entries,team,reading.waves,codeBy,planScript,{offset});}
        catch(e){warn?.('条件宝具预估未完成，保留普通搜索。'+e.message)}
      }
    }
    yield* jobs(entries);
    if(extend){
      const extra=more(entries[0].ids,entries[0].tier).filter(enabled);
      for(const x of extra)entries.push(x);
      yield* jobs(extra);
    }
  }
  async function produce(){
    let tick=now(),batch=[];
    while(paused())await pause.wait();
    if(expired()){wake();return}
    let seeds=[];
    try{seeds=lockRoutes(reading,roster,codes,rules,{pairsTried:Object.keys(pairs??{}).length})}
    catch(err){warn?.('锁卡预估未完成，保留普通搜索。'+err.message)}
    stats.forecasts=seeds.length;
    const relay=firstRelay(reading,roster,rules,assessAll,compare,planScript);
    if(relay){
      seeds.push({...relay,m:codeBy.get(relay.code)??null,score:0});
      stats.relays=1;
    }
    for(const j of seeds.reverse()){
      const tokens=j.x.ids;
      fresh.push({seed:j,entries:[j.x],ids:rules.owner?tokens.map(rules.owner):tokens,shape:rules.formChoice?.(tokens),
        iter:[j].values(),known:new Map(),seen:new Set(),ms:0,started:false,rescues:[]});
    }
    if(sched){sched.register(fresh);feed()}
    function publish(){
      const prev=fresh.at(-1);
      sched?.register(batch);fresh.push(...batch);batch=[];
      fresh.sort((a,b)=>a.seed||b.seed?(a.seed?.score??0)-(b.seed?.score??0):
        ((a.priority??0)-(b.priority??0))||compare(b.entries[0],a.entries[0]));
      order.remember(prev);feed();wake();
    }
    while(paused())await pause.wait();
    for(const stream of later?[groups,later]:[groups]){
      if(stream===later){
        publish();
        supplementing=true;
      }
      for(const rows of stream){
        // 原有队列完整保留。新增分工按引擎消费速度生成，避免一次构建几十万条备选。
        if(supplementing){
          // 首轮的大队列先按原顺序消化，再把补充名单与原队的后续尝试穿插。
          while(!expired()&&fresh.length>=Math.max(48,engines.length*6)){
            if(engines.every(e=>e.retired))return;
            await new Promise(resolve=>waiting.add(resolve));
          }
          mixing=true;
        }
        while(paused())await pause.wait();
        if(expired()){wake();return}
        rowCount+=rows.length;
        const entries=rows.filter(enabled);
        if(entries.length){
          const tokens=entries[0].ids,ids=rules.owner?tokens.map(rules.owner):tokens,shape=rules.formChoice?.(tokens);
          const priority=rules.pins&&!onActivity?bond.fixedUpper?.(ids,shape):undefined;
          if(priority!==-Infinity){
            const extend=!!more&&!supplementing;
            if(extend)remember(tokens);
            groupCount++;
            batch.push({entries,ids,shape,priority,iter:attempts(entries,extend),known:new Map(),seen:new Set(),ms:0,started:false,rescues:[]});
          }
        }
        if(batch.length>=24)publish();
        if(now()-tick>12){
          if(supplementing&&batch.length&&!fresh.length)publish();
          await yieldLoop();
          while(paused())await pause.wait();
          if(expired()){wake();return}
          tick=now();
        }
      }
    }
    publish();complete=true;
    onReady(count?.rows??rowCount,groupCount);wake();
  }
  const sched=bond.balance&&!onActivity?schedule({fresh,compare,order,bond,stats,now,policy:bond.balance}):null;
  function finish(g,why){
    if(g.done)return;
    if(g.pending){
      const task=g.pending;
      g.pending=null;
      task.close();
      g.since=now();
      task.after(!!bond.completedRoute?.(g.ids,g.shape));
      if(g.done)return;
    }
    g.done=true;
    if(g.started)slow.push([g.ms/1000,g.ids,g.entries.length,!!g.hit]);
    if(why==='bound')bond.stats.skipped++;
    if(why==='time'){if(g.started)stats.cut++;else stats.untouched=(stats.untouched??0)+1}
    if(!g.hit&&why==='exhausted')stats.none++;
    if(g.hit&&!g.realWin&&why!=='verified')stats.unconfirmed++;
  }
  // 有榜线后先给将派发的三人组算羁绊，同时预取排在前面的组。首解前不占用算力。
  const feeding=new Set(),running=new Set(),FEED=bond.background??0;
  let referenceChanged=false,feedWaiting=false;
  function feed(current){
    if(!FEED||expired())return;
    const ahead=sched?.enabled();
    if(!ahead&&!bond.hasLine())return;
    if(paused()){
      if(!feedWaiting){
        feedWaiting=true;
        pause.wait().then(()=>{feedWaiting=false;feed()});
      }
      return;
    }
    if(ahead&&!referenceChanged){
      const free=()=>feeding.size<FEED;
      sched.preload(free,g=>{
        if(g.out||g.done||g.enqueued)return;
        g.enqueued=true;feeding.add(g);
        bond.ensure(g.ids,g.shape).finally(()=>{feeding.delete(g);if(!expired()){sched.priced(g);feed()}});
      });
      return;
    }
    const take=g=>{
      const ids=g.ids,key=g.entries[0].ids.join('/');
      if(g.done||feeding.has(key)||bond.known(ids,g.shape))return;
      feeding.add(key);
      bond.ensure(ids,g.shape).finally(()=>{feeding.delete(key);feed()});
    };
    if(current && feeding.size<FEED)take(current);
    if(referenceChanged&&!current)for(const g of running){if(feeding.size>=FEED)break;take(g)}
    for(let i=fresh.length-1;i>=0&&feeding.size<FEED;i--)take(fresh[i]);
    if(complete&&!fresh.length)for(let i=0;i<again.length&&feeding.size<FEED;i++)take(again[i]);
    if(referenceChanged&&complete&&!fresh.length&&!again.length)for(let i=0;i<rescue.length&&feeding.size<FEED;i++)take(rescue[i]);
  }
  async function step(ask,g){
    const ids=g.ids,tokens=g.entries[0].ids;
    if(expired())return finish(g,'time');
    // 首份已过也不能用 won 跳过尚可提分的实装。恢复时改用本次空闲的引擎。
    if(g.pending){
      const task=g.pending;
      stats.layoutSlices++;
      try{
        if(!await task.resume(ask,2))return;
      }catch(err){task.close();warn?.(err.message)}
      g.pending=null;
      task.after(!!bond.completedRoute?.(ids,g.shape));
      return;
    }
    if(bond.won(ids,g.shape))return finish(g,'verified');
    feed(g);
    // 后台计算固定三人的真实上界。未完成时继续试打，已知追不上时才剪。
    if(bond.hasLine()&&!bond.known(ids,g.shape)&&!FEED){
      await bond.ensure(ids,g.shape);
      while(paused())await pause.wait();
      if(expired())return finish(g,'time');
    }
    if(bond.beaten(ids,g.shape))return finish(g,'bound');
    if(sched?.postpone(g))return;
    let job;
    if(g.retry){job=g.retry;g.retry=null}
    else if(g.nextReal){job=g.nextReal;g.nextReal=null}
    else if(g.deep)job=g.rescues.shift();
    else job=g.iter.next().value;
    if(!job){
      if(g.rescues.length){g.deep=true;return}
      return finish(g,'exhausted');
    }
    if(!g.started){stats.tried++;g.started=true;sched?.start()}
    const baseline=tokens.map(id=>build(id));
    let entry=null;
    if(rules.directEquipment&&bond.searchTeams){
      const variants=bond.searchTeams(ids,g.shape,baseline,job.p,job.extra);
      if(variants){
        if((!job.extra&&!variants.length)||bond.beaten(ids,g.shape))return finish(g,g.hit?'verified':'bound');
        if(job.equipment){
          entry=variants.find(row=>row.key===job.equipment);
          if(!entry)return;
        }else{
          entry=variants.find(row=>!job.attempted?.includes(row.key));
          // 每次派发只算一个有区别的穿法。额外候选等常规实装试过后再按需取一份。
          const attempted=entry?[...(job.attempted??[]),entry.key]:job.attempted;
          if(entry&&variants.some(v=>!attempted.includes(v.key)))g.nextReal={...job,attempted};
          else if(bond.extraEquipment){
            const choices=job.choices??bond.extraEquipment(ids,g.shape);
            const extra=choices?.next().value;
            if(extra)g.nextReal={...job,extra,choices,attempted:null};
          }
          if(!entry)return;
          job={...job,equipment:entry.key};
        }
      }
    }
    const original=job,actual=entry?.order??ids;
    const activeTokens=entry?actual.map(id=>tokens[ids.indexOf(id)]):tokens;
    const activeShape=entry&&g.shape?actual.map(id=>g.shape[ids.indexOf(id)]):g.shape;
    job=matchOrder(job,ids,actual);
    const {x,p,m}=job,mc=m?{id:m.id,level:m.level??10}:null,team=entry?.team??baseline;
    const key=waves=>JSON.stringify([mc,waves,entry?.key]);
    const keys=p.waves.map((_,i)=>key(p.waves.slice(0,i+1)));
    const sig=key(p.waves);
    if(!job.original&&!g.deep&&g.seen.has(sig)){stats.same++;return}
    if(!job.conditional)g.seen.add(sig);
    const base={quest,options,team,mysticCode:mc};
    const common={critFocus:options.critFocus??25,critAll:options.critAll??42,waves:p.waves,spend:p.spend,mcSpend:p.mcSpend};
    async function found(r){
      if(!verified(r) && !isCandidate(r))return false;
      if(onActivity){
        // 同一条试算路线生成可用的己方、助战和外观。实际礼装由活动排程给出，
        // 此处不跑普通榜核验，不把试算命中当作实战通过，也不参与普通榜剪枝。
        const candidates=bond.activityCandidates(actual,r,mc,team,activeShape);
        if(candidates.length&&!expired()){
          await onActivity(candidates);
          stats.proposed=(stats.proposed??0)+1;
        }
        finish(g,candidates.length?'activity':'unavailable');
        return true;
      }
      if(entry){
        const proof=await bond.acceptReal(ids,g.shape,entry,mc,r,ask,expired);
        if(!proof)return false;
        // 同一组若仍可提分，结束时也不能把已经入榜的打法计作未核验。
        g.realWin=true;
        record(proof);
        if(bond.won(ids,g.shape))finish(g,'verified');
        return true;
      }
      function defer(task){
        if(stopAfter||pending.length>=pendingLimit())return false;
        g.pending={...task,after};
        return true;
      }
      let ranked=false;
      try { ranked=await bond.accept(ids,r,mc,ask,expired,team,g.shape,defer,record); }
      catch(err){ warn?.(err.message); }
      if(g.pending)return true;
      return after(ranked);
      // 只有本任务的实际证明才能与这里的礼装、技能分工配对。后续提分由 onWin 更新榜单。
      function record(route){
        if(g.hit)return;
        const confirmed=route.mysticCode??mc;
        g.hit=true;sched?.win(tokens,original.p.waves);
        stats.found++;
        x.run={ok:true,level:route.level,mc:confirmed,invest:r.invest,at:g.entries.indexOf(x)+1,
          of:g.entries.length,sec:(g.ms+now()-g.since)/1000,turns:route.turns};
        teams.push(g.shape?{...x,ids,formChoice:g.shape}:x);
        onRoute({ids:actual,...(activeShape&&{formChoice:activeShape}),mc:confirmed,turns:route.turns,waves:route.waves,level:route.level,coverageModel:'cards-v2'});
        if(stopAfter&&bond.count()>=stopAfter&&!aborted){stats.stoppedBy='count';aborted=true;wake();}
      }
      function after(ranked){
        const route=bond.completedRoute?.(ids,g.shape);
        // 仅返回布尔确认的核验器没有共享的分支记录，沿用它确认的原证明。
        if(!bond.completedRoute&&ranked&&verified(r))record(r);
        if(g.hit||route){
          finish(g,ranked||bond.won(ids,g.shape)?'verified':'found');
          return true;
        }
        if(referenceChanged&&bond.beaten(ids,g.shape)){finish(g,'bound');return true}
        if(bond.manualPending?.(ids,g.shape)){
          stats.manual=(stats.manual??0)+1;
          finish(g,'manual');
          return true;
        }
        return false;
      }
    }
    if(job.conditional){
      // 固定技能只核一次，失败再试少量自由时序。两次均失败也不产生伤害上界或去重标记。
      for(const fixed of job.fixedTurns?[true,false]:[false]){
        const req=fixed?{mode:'planCheck',plan:{...common,fixedTurns:job.fixedTurns,flexTarget:true}}:
          {mode:'planSearch',plan:{...common,proposalOnly:true,scout:false,bounds:false,maxSims:90,runSims:90,maxRuns:1}};
        const q=await ask({...base,...req});
        stats.calls++;stats.sims+=q.plan?.sims??0;
        if(!q.ok){if(!q.cancelled)warn?.(q.error);return}
        if(expired()||bond.beaten(ids,g.shape))return;
        if(q.plan?.ok&&await found(q.plan))return;
      }
      return;
    }
    if(job.fixedTurns){
      let turns=job.fixedTurns;
      let restore=null;
      for(let i=0;i<3;i++){
        const flexTarget=turns.some((t,w)=>t.pattern[1]<0&&reading.waves[w].n===3);
        const q=await ask({...base,mode:'planCheck',plan:{...common,fixedTurns:turns,flexTarget}});
        stats.calls++;stats.sims+=q.plan?.sims??0;
        if(!q.ok&&!q.cancelled)warn(q.error);
        if(!q.ok||expired()||bond.beaten(ids,g.shape))break;
        if(q.plan?.ok){
          if(p.waves.some((wave,w)=>!wave.np.length&&!q.plan.turns?.[w]?.lockedColors?.length))break;
          if(await found(q.plan))return;
          break;
        }
        if(i&&restore){turns=restore;restore=null;continue}
        const prior=q.plan?.failAt-1;
        if(i||q.plan.kind!=='np'||!job.active.includes(prior)||turns[prior].pattern[0]>=0)break;
        // 上一面若在消费 NP 以前已经满槽，还可把整槽自充留给下一面。
        const saved=job.reserve?.[prior];
        if(saved&&saved.every(m=>turns[prior].skills.includes(m))&&!turns[prior+1].skills.some(m=>saved.includes(m))){
          restore=turns.map((t,k)=>k===prior?{...t,skills:t.skills.filter(m=>!saved.includes(m))}:
            k===prior+1?{...t,skills:[...t.skills,saved[1]]}:t);
        }
        turns=turns.map((t,k)=>k===prior?{...t,pattern:[0,t.pattern[0],0]}:t);
      }
      return g.nextReal?undefined:finish(g,'forecast');
    }
    const scout=!job.original&&!g.deep&&!g.quick;
    let hint=null;
    if(scout){g.quick=true;stats.quick++}
    if(!job.original&&!g.deep){
      try{hint=chargeHint(activeTokens.map(id=>profiles.get(id)),p.waves,m)}catch(err){warn(err.message)}
    }
    if(bond.beaten(ids,g.shape))return finish(g,'bound');
    // 估算遗漏多开等联动时仍能补搜。关闭补搜时保留被延后的安排。
    function deferBound(){
      if(retryBounds)g.rescues.push(original);
      else stats.deferredBounds=(stats.deferredBounds??0)+1;
    }
    if(!g.deep&&keys.some(k=>g.known.get(k)===false)){stats.capped++;deferBound();return}
    const q=await ask({...base,mode:'planSearch',plan:{...common,scout,chargeHint:hint,proposalOnly:true,bounds:!g.deep,
      ...(g.deep&&{extended:true,maxSims:2400,runSims:600,maxRuns:128,maxInvest:3}),boundKnown:keys.map(k=>g.known.get(k)===true?true:null)}});
    stats.calls++;
    // 运行中的参考打法可以在本次请求返回前使这组出局，不再把过线前的请求转交实际编成核验。
    if(referenceChanged&&bond.beaten(ids,g.shape))return finish(g,'bound');
    // cancelled：停止后宽限期到了被取消（engine.js 的 cancel），按“没试完”算，不算打不过，也不写警告
    if(!q.ok){if(!q.cancelled)warn(q.error);if(scout||hint)g.retry={...original,original:true};return}
    const r=q.plan;
    stats.reused+=r.reused??0;stats.savedSims+=(r.savedSims??0)+(r.sharedSims??0);
    stats.runs+=r.runs??0;stats.sims+=(r.sims??0)+(r.scoutSims??0)-(r.savedSims??0)-(r.sharedSims??0);
    r.bounds?.forEach((b,i)=>{if(typeof b==='boolean')g.known.set(keys[i],b)});
    if(r.kind==='bound'){stats.bounded++;if(!g.deep)deferBound();return}
    if(await found(r))return;
    // 探路那次已经证明过的打法，重跑原顺序只会找回同一条（同样的开法、同样的证明），不再重跑
    if(r.scouted&&!(scout&&verified(r))){g.retry={...original,original:true};return}
    if(!g.deep&&(r.budget||r.kind==='np'))g.rescues.push(original);
  }
  async function consume(e){
    // 复核和补搜也走同一个入口。在途请求照常完成，暂停期间保留返回值，恢复后才提交下一步。
    const ask=pause?async req=>{
      while(paused())await pause.wait();
      if(expired())return {ok:false,cancelled:true};
      const result=await e.ask(req);
      while(paused())await pause.wait();
      return result;
    }:req=>e.ask(req);
    // e.retired：空闲内存不够时 practicalRun 关掉这个引擎；手上这一步做完就不再接（SPEC 第 10 节 2026-12-10）
    while(true){
      while(paused())await pause.wait();
      if(expired()||e.retired)return;
      // 每组先获得一次派发；名单生成期间也不插入旧组的重试或深搜。
      // 已有打法的实装每两支新队续两份。队列已满时先给最早等待的分支让路。
      const resume=pending.length&&(!fresh.length||sinceCheck>=2||pending.length>=pendingLimit());
      // 补充候选开始后，老队的未试打法也继续推进。
      const revisit=mixing&&again.length&&(!fresh.length||++share%2===0);
      const extra=(!resume&&sched&&!fresh.length&&(again.length||rescue.length))?sched.betweenRetries():null;
      const g=extra||(resume?pending.shift():revisit?again.shift():(sched?sched.take():order.take())||(complete&&(again.shift()||rescue.shift()||sched?.drain())));
      if(!g){
        if(complete&&!busy)return;
        await new Promise(resolve=>waiting.add(resolve));continue;
      }
      if(resume)sinceCheck=0;else if(!g.started)sinceCheck++;
      const start=now();g.since=start;
      busy++;running.add(g);try{await step(ask,g)}finally{running.delete(g);busy--;wake()}
      g.ms+=now()-start;
      sched?.done(g,now()-start);
      if(!g.done&&!g.parked)(g.pending?pending:g.deep?rescue:again).push(g);
      wake();await yieldLoop();
    }
  }
  const progress=()=>!paused()&&onProgress?.({generated:groupCount,complete,...(supplementing&&!complete&&{supplementing:true}),tried:stats.tried,found:stats.found,none:stats.none,...(onActivity&&{proposed:stats.proposed??0}),
    pruned:bond.stats.skipped,waiting:fresh.length+pending.length+again.length+rescue.length+(sched?.parked.length??0),running:busy});
  const timer=onProgress?setInterval(progress,progressSeconds*1000):null;
  // hooks.add(e)：算的过程中空闲内存多了，practicalRun 加开的引擎从这里接进来（用户 2026-12-10）。结束后再加不管用。
  // 和 Promise.all 一样：全部做完才算完，任何一个出错立刻结束；只是中途还能再加
  let left=0,over=false,allDone,anyFail;
  const finished=new Promise((r,j)=>{allDone=r;anyFail=j});
  const track=p=>{left++;p.then(()=>{if(--left===0)allDone()},anyFail)};
  // 参考线一变就让后台补算在途组、候选队列和补搜队列的上界。未完成的上界仍不剪。
  if(hooks)hooks.referenceUpdated=()=>{referenceChanged=true;feed();wake()};
  track(produce());engines.forEach(e=>track(consume(e)));
  if(hooks)hooks.add=e=>{if(over||expired())return false;track(consume(e));wake();return true};
  try{await finished;while(paused())await pause.wait()}
  finally{over=true;aborted=true;wake();if(timer)clearInterval(timer)}
  for(const g of [...fresh,...pending,...again,...rescue,...(sched?.parked??[])])finish(g,'time');
  if(signal?.aborted&&!stats.stoppedBy)stats.stoppedBy='user';
  return {teams,stats,slow,groupCount};
}
