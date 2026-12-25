// 只管理派发顺序，所有队使用相同的搜索、实装验证与计分。
// 背景分数来不及时不等。上界不完整时只保留原顺序。
export function schedule({fresh,compare,bond,order,stats,now,policy}){
  const width=policy.width??32, every=policy.every??2, share=policy.share??0.10;
  const debug=policy.stats??{}, parked=[], early=[], ready=new Set(),recent=[];
  let started=0, samples=0, seen=0, normalMs=0, extraMs=0, charged=0, last=-3;
  let size=0, lastGrowth=now(), slow, fill=false, drained=false, highTurns=0;
  const epoch=now();
  const tips=new Set(), ranked=policy.hints;
  function register(batch){
    for(const g of batch){
      if(++seen<=width&&g.seed)early.push(g);
      if(!ranked||tips.size>=512&&!ranked.bands)continue;
      const value=ranked.find(g.ids);
      if(value){
        g.hint=value;
        // 只限制提前比较的窗口。新出现的最高分仍可进入，常规队列保留每一队。
        if(tips.size<512 || value===ranked.top && tips.size<640)tips.add(g);
        debug.covered=(debug.covered??0)+1;
      }
    }
  }
  function enabled(){
    if(slow===undefined&&(bond.count()||started>=6)){
      slow=debug.slow=samples<2;
      debug.firstBatch=samples;
      if(slow){ready.clear();early.length=0;}
    }
    return !slow;
  }
  function preload(free,take){
    for(const x of early){if(!free())return;take(x)}
    for(let i=fresh.length-1;i>=Math.max(0,fresh.length-width)&&free();i--)take(fresh[i]);
  }
  function priced(g){
    if(slow||g.out||g.done||g.started)return;
    const v=bond.cachedUpper(g.ids,g.shape);
    if(Number.isFinite(v)){
      g.weight=v;ready.add(g);debug.ready=++samples;
      debug.firstMs??=Math.round(now()-epoch);
    }
  }
  // 纯榜前列只决定什么时候多给补位队一次机会，不改变任何队伍的可行性。
  function noFreshImprover(){
    if(!policy.switch||!ranked||!Number.isFinite(ranked.mark)||bond.leadScore()<ranked.mark)return false;
    const lead=bond.leadScore();
    for(const pool of [tips,ready])for(const g of pool){
      if(g.started||g.out||g.done)continue;
      if((bond.cachedUpper(g.ids,g.shape)??g.hint)>lead&& !bond.won(g.ids,g.shape)&&!bond.beaten(g.ids,g.shape))return false;
    }
    return true;
  }
  function release(){
    // 已核验的手动分数也可提示补榜，但不代替自动榜的名额或硬剪枝线。
    const lead=bond.leadScore?.()??-Infinity;
    if(fill||!(bond.filled?.()||bond.atCeiling()||(ranked&&lead>=ranked.top)||
      (Number.isSafeInteger(policy.ceiling)&&lead>=policy.ceiling)))return;
    fill=true;debug.fillStart=Math.round(now()-epoch);
    // 同一批里同分或尚无上界仍按原顺序。重用原任务，保留其迭代器和试过的配置。
    for(const g of parked){g.parked=false;g.out=false;fresh.push(g);}
    debug.restored=parked.length;parked.length=0;
  }
  function postpone(g){
    release();
    if(fill||drained||g.extra||g.pending||g.hit||g.done||!bond.lags(g.ids,g.shape))return false;
    if(!g.parked){g.parked=true;parked.push(g);debug.held=(debug.held??0)+1;}
    return true;
  }
  function start(){debug.issued=++started;}
  function win(tokens,waves){
    if(policy.neighbors===false)return;
    recent.push(new Map(tokens.map((id,i)=>[id,waves.flatMap((w,k)=>w.np?.includes(i)?[k]:[]).join('/')])));
    if(recent.length>10)recent.shift();
  }
  function remove(g){
    if(!g)return;
    const j=fresh.lastIndexOf(g);if(j<0){ready.delete(g);return}
    fresh.splice(j,1);order.forget(g);ready.delete(g);g.out=true;return g;
  }
  function fitNeighbor(){
    if(!recent.length)return;
    let best,quality=-Infinity;
    for(let i=fresh.length-1;i>=Math.max(0,fresh.length-384);i--){
      const g=fresh[i],x=g.entries[0];
      if(g.seed||g.started||!Array.isArray(x.members)||bond.beaten(g.ids,g.shape)||bond.won(g.ids,g.shape))continue;
      for(const r of recent){
        let shared=0,same=0,n=0;
        for(const m of x.members){
          if(!r.has(m.id))continue;
          shared++;
          if(Array.isArray(m.np)&&r.get(m.id)===m.np.join('/')){same++;n+=m.np.length}
        }
        if(shared!==2||!same||!n)continue;
        const v=same*8+n;
        if(v>quality||v===quality&&(g.weight??-Infinity)>(best?.weight??-Infinity)){quality=v;best=g}
      }
    }
    if(best){debug.alternate=(debug.alternate??0)+1;return remove(best);}
  }
  function bestParked(){
    let at=-1,score=-Infinity;
    for(let i=parked.length-1;i>=Math.max(0,parked.length-512);i--){
      const g=parked[i],v=bond.cachedUpper(g.ids,g.shape);
      if(!Number.isFinite(v)||bond.beaten(g.ids,g.shape)||bond.won(g.ids,g.shape))continue;
      if(v>score||v===score&&compare(g.entries[0],parked[at].entries[0])<0){at=i;score=v;}
    }
    if(at<0)return;
    const g=parked.splice(at,1)[0];g.parked=false;return g;
  }
  // 两类提名都存在时，在最初几次试打中保留简单的三人分工。
  // 可重复放宝具、锁卡、助战在前的候选均留在原队列。
  let simpleOpened=false;
  function simpleOpening(top){
    if(!ranked?.separate||simpleOpened||top.seed||started>3)return;
    let best,value=-Infinity;
    for(let i=fresh.length-1;i>=0;i--){
      const g=fresh[i],x=g.entries[0];
      if(g.done||g.started||g.out||!x.members?.every(m=>m.np?.length===1)||x.gap>0)continue;
      const score=ranked.cards.get(g.ids.join('/'))??ranked.cards.get([...g.ids].sort((a,b)=>a-b).join('/'));
      if(!score||score<=value||bond.beaten(g.ids,g.shape))continue;
      value=score;best=g;
    }
    if(best){simpleOpened=true;return remove(best);}
  }
  function byRank(h){
    if(!ranked||!tips.size||h.seed||started===0||bond.filled()&&!ranked.bands)return;
    let best,v=-Infinity;
    for(const pool of (policy.compareReady?[tips,ready]:[tips]))for(const g of pool){
      if(g.done||g.out||g.started||bond.beaten(g.ids,g.shape)||bond.won(g.ids,g.shape)){pool.delete(g);continue;}
      const x=g.entries[0],y=h.entries[0];
      const s=bond.cachedUpper(g.ids,g.shape)??g.hint;
      // 并列最高的不同前排各有自己的打法。优先给少量高分队一次独立机会，
      // 再交替按试伤和羁绊选，避免同分人数很多时迟迟找不到首队。
      const firstPass=ranked.bands && s===ranked.top && highTurns<2;
      if(!firstPass&&!g.seed&&((x.tier??0)>(y.tier??0)||x.score<y.score-(fill?(policy.tailGap??0.13):(policy.gap??0.55))))continue;
      if(!fill&&s<=bond.leadScore())continue;
      if(!firstPass&&fill&&policy.cost&&x.members&&x.members.some(m=>m.np?.some((w,j)=>j>0&&w-m.np[j-1]===1)))continue;
      if(Number.isFinite(s)&&(s>v||s===v&&(g.seed&&!best.seed||!!g.seed===!!best.seed&&compare(x,best.entries[0])<0))){v=s;best=g;}
    }
    if(!best||best===h)return;
    const removed=remove(best);
    if(removed){if(v===ranked.top)highTurns++;debug.ranked=(debug.ranked??0)+1;debug.reached??=v;return removed;}
  }
  function help(){
    // 引擎实际用时记账。单次调用不能中途打断，多用的时间扣到下一次。
    const canHelp=!fill&&!drained&&(size>0||Number.isFinite(bond.leadScore?.()))&&!bond.filled()&&!charged&&started>last+1&&share>0;
    const advance=canHelp&&now()-lastGrowth>=6000&&noFreshImprover();
    const portion=advance?Math.max(.25,share):share;
    if(canHelp&&now()-lastGrowth>=(advance?6000:policy.idle??18000)&&normalMs*portion/(1-portion)-extraMs>=1400){
      const extra=bestParked()??fitNeighbor();
      if(extra){
        charged++;extra.extra=true;last=started;
        if(advance)debug.earlyShift=(debug.earlyShift??0)+1;
        debug.excursions=(debug.excursions??0)+1;
        return extra;
      }
    }
  }
  // 已无新队时，若还有重试或补搜，仍按同一预算分配补位机会。
  function betweenRetries(){
    if(fresh.length||!parked.length)return;
    release();
    if(!fresh.length)return help();
  }
  function take(){
    release();
    const top=fresh.at(-1);
    if(!top)return;
    const extra=simpleOpening(top)??help();if(extra)return extra;
    let best;
    const completing=fill&&!bond.filled();
    if(ranked&&(started+1)%(completing?(policy.pace??3):2)===0){
      const best=byRank(top);if(best)return best;
    }
    const stride=completing?policy.stride??every:every;
    if(!slow&&samples>=2&&(started+1)%stride===0&&!top.seed){
      const h=top.entries[0];
      for(const g of ready){
        if(g.out||g.done||bond.beaten(g.ids,g.shape)||bond.won(g.ids,g.shape)){ready.delete(g);continue;}
        const x=g.entries[0];
        if(!g.seed&&!((x.tier??0)<=(h.tier??0)&&x.score>=h.score-(policy.margin??0.10)))continue;
        if(!best||g.weight>best.weight||g.weight===best.weight&&compare(x,best.entries[0])<0)best=g;
      }
      if(best===top||best&&Number.isFinite(top.weight)&&top.weight>=best.weight)best=undefined;
    }
    const chosen=remove(best);
    if(chosen){stats.upperPromotions++;debug.promote=(debug.promote??0)+1;return chosen;}
    const g=order.take();if(g){g.out=true;ready.delete(g);}return g;
  }
  function done(g,ms){
    if(g.extra){
      extraMs+=ms;debug.sideMs=Math.round(extraMs);
      if(!g.pending){
        charged--;g.extra=false;
        if(g.hit)debug.successful=(debug.successful??0)+1;
      }
    }else normalMs+=ms;
    const count=bond.count();if(count!==size){size=count;lastGrowth=now();}
  }
  function drain(){
    // 仅在主队列、重试、补搜和核验都清空时调用。即使一直未触顶，也必须交还所有暂存组。
    if(!parked.length)return;
    drained=true;
    const g=parked.pop();g.parked=false;debug.drained=(debug.drained??0)+1;return g;
  }
  return {register,enabled,preload,priced,postpone,start,win,take,betweenRetries,done,drain,parked};
}
