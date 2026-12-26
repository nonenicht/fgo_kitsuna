import {allocate, sOf, ceAdjustable, fouUp} from './refineAtk.js';
import {teamOf} from './practicalRefine.js';
import {verified, hintPlanOf} from './verifiedBond.js';

// 原来的连续 ATK 搜索保留到最后。误差即使小于一个芙芙档，取整也可能
// 跨档。先按已通过的实装逐人向下试，上一位实际多出的 ATK 也算进去。
// 只生成先礼装、再等级、最后芙芙这条培养路径可达的整数点，不调用引擎。
function lowerTiers(m, x) {
  const current=sOf(m,x), levels=new Set();
  const add=need=>{
    if(!Number.isFinite(need)||need>=current||need<m.sMin)return;
    const tier=sOf(m,allocate(m,need));
    if(tier<current)levels.add(tier);
  };
  if(ceAdjustable(m)){
    const rest=m.atk[m.lvMin-1]+m.fouMin;
    for(let c=m.ceLvMin;c<=m.ceLvMax;c++)add(rest+m.ceAtk[c-1]);
  }
  const ce=ceAdjustable(m)?m.ceAtk[m.ceLvMax-1]:0;
  for(let lv=m.lvMin;lv<=m.lvMax;lv++)add(ce+m.atk[lv-1]+m.fouMin);
  for(let fou=fouUp(m.fouMin+1,m.fouMin);fou<m.fouMax;fou=fouUp(fou+1,m.fouMin)){
    add(ce+m.atk[m.lvMax-1]+fou);
  }
  return [...levels].sort((a,b)=>a-b);
}

// 只补充实际通过的候选。低档未过不能否定别的配置，原来的完整表仍按原中心生成。
// 单人尝试最多一次相邻档加对数次细分，主搜索、手动核验、拖动都不调用它。
export async function checkRealTiers(ctx, anchor, signal) {
  const {model}=ctx;
  const actual=anchor.slice(),extra=[null,null,null];
  const check=async trial=>{
    if(signal?.aborted)throw Error('已停止');
    const r=await ctx.check.detail(teamOf(ctx,trial));
    if(signal?.aborted)throw Error('已停止');
    return r;
  };
  const first=await check(anchor);
  let proof=first;
  if(!verified(proof)||proof.budget)return {actual:anchor,proof};
  try{
    for(let i=0;i<model.length;i++){
      if(!model[i].own||sOf(model[i],actual[i])<=model[i].sMin)continue;
      const tiers=lowerTiers(model[i],actual[i]);
      if(!tiers.length)continue;
      async function probe(k){
        const trial=actual.slice();
        trial[i]={...allocate(model[i],tiers[k]),app:actual[i].app};
        const r=await check(trial);
        if(!verified(r)||r.budget)return false;
        actual[i]=trial[i]; proof=r;
        extra[i]=[tiers[k],tiers.at(-1)];
        return true;
      }
      let a=-1,b=tiers.length-1;
      if(!await probe(b))continue;
      while(b-a>1){
        const k=Math.floor((a+b)/2);
        if(await probe(k))b=k;else a=k;
      }
    }
  }catch(e){
    if(signal?.aborted)throw e;
    // 额外探测失败不能撤销已经完成的核验。
    return {actual:anchor,proof:first};
  }
  return {actual,proof,...(extra.some(Boolean)&&{extra})};
}

// 同一缩放表只属于一套礼装、打法和追加等级。每个点都是实际可培养数值的整队重放。
export async function linkedTable(ctx, state, {signal, onProgress=()=>{}, exchangeSlot=null, exchangePart='all', prioritize=false, bestOnly=false, extraTiers=null}={}) {
  const {model}=ctx;
  let deferred=0;
  const choices=model.map((m,i)=>{
    if (!m.own) return [null];
    const x=state[i], goal=sOf(m,x);
    const bySum=new Map();
    const add=y=>bySum.set(sOf(m,y),{...y,app:x.app});
    if (exchangeSlot==null) {
      for (const n of [m.sMin,(m.sMin+goal)/2,goal,(goal+m.sMax)/2,m.sMax]) add(allocate(m,n));
    } else if (exchangeSlot===i) {
      // 固定参考 ATK。预先检验芙芙向上取档产生的实际总和；同总和的分解只需核对一次。
      for(let lv=m.lvMin;lv<=m.lvMax;lv++) add(allocate(m,goal,{lv,ceLv:x.ceLv}));
      for(let fou=m.fouMin;fou<=m.fouMax;fou=fouUp(fou+1,m.fouMin)) add(allocate(m,goal,{fou,ceLv:x.ceLv}));
      if(ceAdjustable(m)) for(let ceLv=m.ceLvMin;ceLv<=m.ceLvMax;ceLv++) add(allocate(m,goal,{ceLv}));
    }
    // 新增的点只补充原集合。外来数据只可指定试验的数值，不能提供通过证明。
    const extra=extraTiers?.[i];
    if(exchangeSlot==null&&Array.isArray(extra)){
      for(const n of extra.slice(0,2)){
        if(!Number.isSafeInteger(n)||n<m.sMin||n>=goal||bySum.has(n))continue;
        const y=allocate(m,n);
        if(sOf(m,y)===n)add(y);
      }
    }
    add(x);
    if(exchangeSlot===i&&exchangePart!=='all'){
      // 锁定时滑杆不允许低于目标。解锁后以同一份三人配置补齐这些档位。
      // 只切分原来的有限集合，不用某一档的胜负推断另一档。
      const active=[];
      for(const [atk,v] of bySum){
        if((atk>=goal)===(exchangePart==='locked'))active.push(v);
        else if(atk<goal)deferred++;
      }
      return active;
    }
    return [...bySum.values()];
  });
  const candidates=choices[0].flatMap(a=>choices[1].flatMap(b=>choices[2].map(c=>[a,b,c])));
  // 仅在比较礼装的最后一步只求最低 ATK。所有点的追加技能相同。
  // 不靠伤害的单调性：按真实总和排序，查完同分项才可停。普通联动仍算完整张表。
  const sum=xs=>xs.reduce((n,x,i)=>x?n+sOf(model[i],x):n,0);
  if(bestOnly)candidates.sort((a,b)=>sum(a)-sum(b));
  else if(prioritize){
    // 先显示原来就通过的起点，再试培养消耗低的档位。没有设置候选上限。
    const goal=state.map((x,i)=>{
      if(!x)return null;
      const current=sOf(model[i],x),lower=extraTiers?.[i]?.[0];
      return Number.isSafeInteger(lower)&&lower>=model[i].sMin&&lower<current?lower:current;
    });
    const cost=xs=>{
      let sum=0, same=true;
      for(const [i,x] of xs.entries())if(x){
        const atk=sOf(model[i],x);
        sum+=atk;
        if(atk!==goal[i])same=false;
      }
      return same?-1:sum;
    };
    candidates.sort((a,b)=>cost(a)-cost(b));
  }
  const rows=[], hints=[], hintIndex=new Map();
  let cursor=0, completed=0, bound=Infinity;
  async function worker(){
    while(cursor<candidates.length){
      if(signal?.aborted)throw Error('已停止');
      if(bestOnly&&sum(candidates[cursor])>bound)return;
      const actual=candidates[cursor++];
      const proof=await ctx.check.detail(teamOf(ctx,actual));
      if(verified(proof)&&!proof.budget){
        if(bestOnly)bound=Math.min(bound,sum(actual));
        const hint=ctx.hintOf?ctx.hintOf(proof):hintPlanOf(proof,[0,1,2],[0,1,2]);
        const key=JSON.stringify(hint);
        if(!hintIndex.has(key)){hintIndex.set(key,hints.length);hints.push(hint);}
        rows.push({actual,atk:actual.map((x,i)=>x?sOf(model[i],x):null),hint:hintIndex.get(key)});
      }
      onProgress(++completed,candidates.length,rows,hints);
    }
  }
  await Promise.all(Array.from({length:Math.min(ctx.width||1,candidates.length)},worker));
  return {rows,hints,checked:completed,...(deferred&&{deferred}),...(bestOnly&&completed<candidates.length&&{bestOnly:true})};
}
