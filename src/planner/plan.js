// 数量只记实际库存。奖励、即时兑换和自动满破全部在本轮的独立副本上推演。
const count = n => Math.max(0, Math.floor(Number(n) || 0));
const sum = a => a.reduce((s,v) => s+v,0);
const pairs = o => Object.entries(o || {});
export const isPointCE = (event,id) => {
  const ce = event.ces.find(c => c.id === +id);
  return !!ce && event.points.some(p => [ce.normal,ce.mlb].some(e => e?.pct?.[p.id] || e?.add?.[p.id]));
};
export function accountStock(event,account) {
  return Object.fromEntries(event.ces.map(({id}) => {
    const c = account?.ces?.[id], copies = c?.copies || [];
    const mlb = copies.filter(x => x.limitCount >= 4).length;
    return [id,{normal:Math.max(copies.length,count(c?.count))-mlb,mlb}];
  }));
}
export function gainFor(q, option, resources) {
  const drops = new Map(q.items.map(i => [i.id,i]));
  return Object.fromEntries(resources.map(({id}) => {
    const item = drops.get(id);
    return [id,item ? item.amount*(1+(option.pct?.[id]||0)) + item.stacks*(option.add?.[id]||0) : 0];
  }));
}

function stack(s,plus,merge) {
  const n=count(s?.normal)+plus;
  return {normal:merge?n%5:n,mlb:count(s?.mlb)+(merge?Math.floor(n/5):0)};
}
export function eligibleTrades(event,known=new Set(event.currencies.map(r=>r.id))) {
  // 自动兑换只走单向、有损的材料链。闭环与非材料兑换不参与规划。
  const trades=[], done=new Set(), pending=(event.trades||[]).filter(t=>known.has(t.from)&&known.has(t.to)&&t.pay>=t.get&&t.get>0);
  while(pending.length){
    const j=pending.findIndex(t=>!pending.some(v=>v.to===t.from));
    if(j<0)break;
    const t=pending.splice(j,1)[0], key=JSON.stringify([t.from,t.to,t.pay,t.get]);
    if(!done.has(key))trades.push(t);
    done.add(key);
  }
  return trades;
}
export function preparePlan(event,p) {
  const resources=[...event.currencies,...event.points], known=new Set(resources.map(x=>x.id));
  const balances={},need={},inventory={},maxInventory={},merge={},first=p.buy!=='all';
  const actions=[], rewards=[],shopping=[], initial=[];
  for(const r of resources) {
    balances[r.id]=count(p.balances?.[r.id]);
    need[r.id]=count(r.target);
  }
  for(const {id} of event.ces) {
    merge[id]=p.merge!==false && isPointCE(event,id);
    inventory[id]=stack(p.inventory?.[id],0,merge[id]);
    const n=inventory[id].mlb-count(p.inventory?.[id]?.mlb);
    if(n)initial.push({type:'merge',id,qty:n});
  }
  for(const row of event.shop) {
    const sel=p.shop?.[row.id];
    const left=Math.min(row.limit,count(sel?.target??row.limit))-count(sel?.paid);
    if(left<=0)continue;
    if(row.ceId && isPointCE(event,row.ceId)){
      if(p.buy==='none'||(first&&inventory[row.ceId].mlb))continue;
      actions.push({type:'buy',id:row.ceId,shopId:row.id,qty:row.unit||1,cost:row.cost,limit:left});
    }else{
      shopping.push({id:row.id,n:left});
      for(const [id,c] of pairs(row.cost)){
        if(!known.has(+id))throw Error('缺少商品的兑换货币数据，请取消勾选「'+row.name+'」');
        need[id]+=c*left;
      }
    }
  }
  for(const r of event.rewards||[]){
    if(!(r.at>balances[r.pointId] && r.at<=need[r.pointId]))continue;
    if(r.ceId && inventory[r.ceId]) actions.push({...r,type:'reward',id:r.ceId,limit:1,qty:r.qty||1});
    if(r.itemId && known.has(r.itemId))rewards.push(r);
  }
  const buyCap={};
  for(const [id,s] of pairs(inventory)){
    const shop=sum(actions.filter(a=>a.id===+id&&a.type==='buy').map(a=>a.limit));
    const bonus=actions.filter(a=>a.id===+id&&a.type==='reward');
    buyCap[id]=first&&merge[id]?Math.min(shop,s.mlb?0:Math.max(0,5-s.normal)):shop;
    const max=sum(bonus.map(a=>a.qty))+buyCap[id]*Math.max(1,...actions.filter(a=>a.id===+id).map(a=>a.qty));
    maxInventory[id]={normal:Math.min(merge[id]?4:6,s.normal+max),mlb:stack(s,max,merge[id]).mlb};
  }
  const trades=eligibleTrades(event);
  const levels=sum(Object.values(buyCap))+actions.filter(a=>a.type==='reward').length;
  return {resources,balances,need,inventory,maxInventory,merge,first,actions,rewards,shopping,initial,trades,levels};
}

// 同一库存下比较实际总羁绊，只有不多占任何一种礼装且收益逐项不差时才可以删掉。
export function available(option,stock){
  return pairs(option.uses).every(([id,n])=>['normal','mlb'].every(k=>(n[k]||0)<=(stock[id]?.[k]||0)));
}
export function optionsFor(plan, groups) {
  const result=[];
  for(const {quest,options} of groups){
    if(!quest?.runs||!quest.items?.length)throw Error('所选关卡没有平均掉落样本，不能按零掉落估算。');
    const m=new Map();
    for(const opt of options){
      if(!available(opt,plan.maxInventory))continue;
      const gain=gainFor(quest,opt,plan.resources);
      const key=JSON.stringify([gain,Object.keys(plan.inventory).filter(id=>plan.actions.some(a=>a.id===+id)).map(id=>[opt.uses?.[id]?.normal||0,opt.uses?.[id]?.mlb||0])]);
      if(!m.has(key)||m.get(key).bond<opt.bond)m.set(key,{...opt,questId:quest.id,ap:quest.ap,gain});
    }
    result.push(...m.values());
  }
  return result;
}

// 生成稀疏约束。变量默认非负，礼装和周回次数都是整数，材料余额保留小数。
const expr=(...xs)=>xs.flat(1).filter(x=>x!=null);
const mul=(a,n)=>a.map(t=>typeof t==='number'?t*n:typeof t==='string'?{name:t,k:n}:{name:t.name,k:t.k*n});
const sub=a=>mul(a,-1);
function format(x){
  const terms=new Map();
  let c=0;
  for(const v of x){
    if(typeof v==='number'){c+=v;continue;}
    const name=v.name??v;
    terms.set(name,(terms.get(name)||0)+(v.k??1));
  }
  const out=[];
  for(const [name,k] of terms){
    if(!Number.isFinite(k))throw Error('掉落数据中存在未知数值。');
    if(k)out.push((k>0?' + ':' - ')+Math.abs(k)+' '+name);
  }
  return [out.join(''),c];
}
function linear(){
  const rows=[],ints=[],bits=[];
  let i=0;
  const variable=(kind='count')=>{
    const v='x'+(++i);
    if(kind==='flag')bits.push(v);
    if(kind==='count')ints.push(v);
    return v;
  };
  const add=(a,op,b)=>{
    const [s,c]=format(a);
    if(!Number.isFinite(b-c))throw Error('资源数量有误。');
    if(!s){
      if(op==='='?c!==b:op==='>='?c<b:c>b)throw Error('当前设置不能满足全部目标，请检查礼装、材料和关卡。');
    }else rows.push(s+' '+op+' '+(b-c));
  };
  const flag=()=>variable('flag');
  const print=(sense,obj)=>[sense,format(obj)[0],'Subject To',...rows,'General',ints.join(' '),
    ...(bits.length?['Binary',bits.join(' ')]:[]),'End'].join('\n');
  return {variable,flag,add,print};
}
const dot=(vars,fn)=>vars.flatMap((v,i)=>mul([v],fn(i)));
const selected=(vars,fn)=>vars.filter((_,i)=>fn(i));
const ceilRuns=(plan,options)=>{
  // 用每项最小正收益给有效周回总数设宽松界，含兑换消耗。
  const needs={...plan.need};
  for(const a of plan.actions)for(const [id,n] of pairs(a.cost))needs[id]+=n*a.limit;
  // 每种出法都有基础掉落时，最差出法满足全部目标之后就无需多刷。
  const rates=plan.resources.map(({id})=>Math.min(...options.map(o=>o.gain[id])));
  if(rates.every((x,i)=>x>0||!needs[plan.resources[i].id]))
    return Math.max(1,...rates.map((x,i)=>x>0?Math.ceil(needs[plan.resources[i].id]/x):0))+plan.levels;
  for(const t of [...plan.trades].reverse())needs[t.from]+=Math.ceil(needs[t.to]/t.get)*t.pay;
  const cap=sum(plan.resources.map(({id})=>{
    const v=options.map(o=>o.gain[id]).filter(x=>x>0);
    return v.length?Math.ceil(needs[id]/Math.min(...v)):0;
  }));
  return Math.max(1,cap+plan.levels+2);
};

// 每获得一张新礼装才分段。段内同一套配队只建一个整数变量，避免逐局展开。
// 每段单独标出最后一局；在它之前可负担的点数礼装必须已经兑换。
function makeModel(plan,opts){
  const {resources,actions,balances,need,inventory,merge,first,levels,rewards,trades}=plan;
  const m=linear(), {add,variable,flag}=m;
  const cap=ceilRuns(plan,opts), stages=[],runs=[],bond=[],swaps=[],exchange=[];
  let money={...balances}, prior=[], take=actions.map(()=>[]), priorPrizes=rewards.map(()=>0);
  const maxima={};
  const peak=Object.fromEntries(resources.map(({id})=>[id,Math.max(0,...opts.map(o=>o.gain[id]))]));
  for(const {id} of resources)maxima[id]=balances[id]+cap*peak[id]+sum(rewards.filter(r=>r.itemId===id).map(r=>r.qty))+1;
  for(const t of trades)maxima[t.to]+=Math.floor(maxima[t.from]/t.pay)*t.get;
  const addCe=(id)=>take.flatMap((ts,j)=>actions[j].id===+id?mul(ts,actions[j].qty):[]);
  const variableCE=Array.from(new Set(actions.map(a=>a.id)));
  const deterministic=variableCE.length===1&&actions.every(a=>a.qty===1);
  // 单种、每次一张时，第 s 次取得后库存完全确定。停止购买之前至少要走 required 步。
  const only=variableCE[0];
  const required=deterministic && first && merge[only] ? Math.min(levels, Math.max(0,5-inventory[only].normal)) : levels;
  // 当商店必定先于点数里程碑时，去掉不可能发生的兑换次序。
  const shops=sum(actions.map(a=>a.type==='buy'?a.limit:0));
  const prices=actions.filter(a=>a.type==='buy');
  const gifts=actions.filter(a=>a.type==='reward');
  const minRate=id=>Math.min(...opts.map(o=>o.gain[id]));
  const span=Math.max(0,...prices.flatMap(a=>pairs(a.cost).map(([id,v])=>minRate(id)>0?Math.ceil(v/minRate(id)):Infinity)));
  // 每段最多 span 局就能直接支付尚未买完的任意一件。若即便如此也拿不到奖励，
  // 则前 shops 次一定都是商店兑换。未满足充分条件时，保留原来的自由次序。
  const before=deterministic && shops>0 && shops<=required && Number.isFinite(span) &&
    gifts.every(a=>!trades.some(t=>t.to===a.pointId||t.from===a.pointId)&&!rewards.some(r=>r.itemId===a.pointId)&&
      balances[a.pointId]+shops*span*peak[a.pointId]+1e-5<a.at);
  const split=before?shops:-1;
  for(let s=0;s<=levels;s++){
    const chosen=s<levels?actions.map(a=>before&&(s<split)!==(a.type==='buy')?0:flag()):[];
    if(chosen.length){
      if(deterministic && s<required)add(chosen,'=',1);
      else add(expr(chosen,s?sub(prior):0),'<=',s?0:1);
    }
    const canUse=deterministic && stack(inventory[only],s,merge[only]);
    const active=flag(), x=opts.map(o=>canUse&&((o.uses?.[only]?.normal||0)>canUse.normal||
      (o.uses?.[only]?.mlb||0)>canUse.mlb)?0:variable());
    if(s)add(expr(active,sub(prior)),'<=',0);
    add(expr(x,mul([active],s<split?-span:-cap)),'<=',0);
    add(expr(x,sub([active])),'>=',0);
    const stock={},full={};
    for(const id of variableCE){
      const init=inventory[id];
      if(deterministic){
        full[id]=Number(init.normal+s>=5);
        continue;
      }
      const n=expr(init.normal,addCe(id));
      const topped=flag(), upper=init.normal+sum(actions.filter(a=>a.id===id).map(a=>a.qty*a.limit))+5;
      add(expr(n,mul([topped],-5)),'>=',0);
      add(expr(n,mul([topped],-upper)),'<=',4);
      full[id]=topped;
      const copies=merge[id]?[variable()]:[];
      const rem=expr(n,mul(copies,-5));
      add(rem,'>=',0);
      if(merge[id])add(rem,'<=',4);
      stock[id]={normal:rem,mlb:expr(init.mlb,copies)};
    }
    if(!deterministic)for(const id of variableCE)for(const k of ['normal','mlb']){
      const req=opts.map(o=>o.uses?.[id]?.[k]||0);
      for(const c of new Set(req.filter(Boolean))){
        const uses=selected(x,i=>req[i]===c),have=stock[id][k];
        const enough=flag();
        add(expr(uses,mul([enough],-cap)),'<=',0);
        add(expr(have,mul([enough],-c)),'>=',0);
      }
    }
    // 一次只能取一项。奖励随点数解锁，商店的多次同价兑换共用库存上限。
    const prev={},post={},last={},toCheck=new Set();
    const guard=actions.map((a,j)=>{
      if(before&&(s<split)!==(a.type==='buy'))return {skip:[1],price:{}};
      const sold=!s?0:a.limit===1&&s===1?take[j][0]:flag();
      add(expr(take[j],mul([sold],-1)),'<=',a.limit-1);
      add(expr(take[j],mul([sold],-a.limit)),'>=',0);
      if(chosen.length){
        add(expr(take[j],chosen[j]),'<=',a.limit);
        if(a.type==='buy'&&first&&merge[a.id])add([chosen[j],full[a.id]],'<=',1);
      }
      const skip=expr(sold,a.type==='buy'&&first&&merge[a.id]?full[a.id]:0);
      if(!chosen.length)add(skip,'>=',1);
      const price=a.type==='reward'?{[a.pointId]:a.at}:a.cost;
      for(const id of Object.keys(price))toCheck.add(+id);
      return {skip,price};
    });
    const tails=[];
    if(s<levels&&toCheck.size){
      const buckets=new Map();
      opts.forEach((o,i)=>{
        if(!x[i])return;
        const key=Array.from(toCheck,id=>o.gain[id]).join('/');
        if(!buckets.has(key))buckets.set(key,{ids:[],i,y:flag()});
        buckets.get(key).ids.push(x[i]);
      });
      for(const b of buckets.values()){
        add(expr(b.ids,sub([b.y])),'>=',0);
        tails.push(b);
      }
      add(expr(tails.map(b=>b.y),sub([active])),'=',0);
    }
    for(const {id} of resources){
      prev[id]=[money[id]];
      const bank=variable('real');
      add(expr(prev[id],dot(x,i=>opts[i].gain[id]),sub([bank])),'=',0);
      post[id]=bank;
      last[id]=tails.flatMap(b=>mul([b.y],opts[b.i].gain[id]));
    }
    // 若库存可直接支付某件优先礼装，就不能为囤材料再刷一局。
    if(s<levels)guard.forEach(({skip,price})=>{
      const keys=Object.keys(price);
      const which=keys.length>1?keys.map(()=>flag()):[active];
      if(keys.length>1)add(expr(which,sub([active])),'=',0);
      keys.forEach((id,i)=>{
        const M=s<split&&!trades.some(t=>t.to===+id)
          ? balances[id]+(s+1)*span*peak[id]+sum(rewards.filter(r=>r.itemId===+id).map(r=>r.qty))+1
          : maxima[id];
        add(expr(post[id],sub(last[id]),mul([which[i]],M),mul(skip,-M)),'<=',price[id]+M-1e-5);
      });
    });
    const prizes=rewards.map((r,i)=>{
      if(s===levels)return 1;
      const y=flag();
      add(expr(post[r.pointId],mul([y],-r.at)),'>=',0);
      add(expr(y,sub([priorPrizes[i]])),'>=',0);
      return y;
    });
    const transfer=trades.map(()=>before&&s>=split&&s<levels?0:variable());
    exchange.push(...transfer);
    for(const {id} of resources){
      const bank=variable('real');
      const earned=rewards.flatMap((r,i)=>r.itemId===id?mul(expr(prizes[i],sub([priorPrizes[i]])),r.qty):[]);
      const net=dot(transfer,i=>trades[i].to===id?trades[i].get:trades[i].from===id?-trades[i].pay:0);
      const spend=dot(chosen,j=>actions[j].cost?.[id]||0);
      add(expr(post[id],earned,net,sub(spend),sub([bank])),'=',0);
      money[id]=bank;
      if(s===levels)add([bank],'>=',need[id]);
    }
    chosen.forEach((y,j)=>{
      const a=actions[j];
      if(y&&a.type==='reward')add(expr(post[a.pointId],mul([y],-a.at)),'>=',0);
      take[j].push(y);
    });
    priorPrizes=prizes;
    prior=chosen;
    stages.push({x,tails,prizes,transfer,chosen});
    runs.push(...x.filter(Boolean));
    bond.push(...dot(x,i=>opts[i].bond));
  }
  // 只有一个奖励节点时，跨线前未达标，跨线最多多拿一局的点数。
  if(before&&gifts.length===1){
    const {pointId:id,at}=gifts[0];
    const finish=stages.at(-1).x;
    const gMax=Math.max(0,...opts.map((o,i)=>finish[i]?o.gain[id]:0));
    const remaining=need[id]-at-peak[id]-1e-5;
    if(remaining>0&&gMax>0)add(finish,'>=',Math.ceil(remaining/gMax));
    const firstRuns=stages.slice(0,-1).flatMap(({x})=>x);
    const early=Math.ceil((at-balances[id]-1e-5)/peak[id]);
    if(early>0&&Number.isFinite(early))add(firstRuns,'>=',early);
  }
  add(runs,'<=',cap);
  // 末级目标仅作同分优化，绝不为减少换装牺牲羁绊。
  function preferSimple(n){
    for(const {x} of stages)for(const v of x){
      if(!v)continue;
      const y=flag();
      add(expr(v,mul([y],-n)),'<=',0);
      swaps.push(y);
    }
    return expr(mul(exchange,n+1),swaps);
  }
  // 固定总局数后，所有编成共有的掉落可以先扣掉。加成按整数档记，强化线性松弛。
  function tighten(n) {
    if(!n)return;
    const allRequired=before || !first || prices.every(a=>!merge[a.id]);
    for(const {id} of resources){
      const gains=opts.map(o=>o.gain[id]);
      const base=Math.min(...gains);
      const unit=Math.min(...gains.filter(g=>g>base).map(g=>g-base));
      if(!(unit>0.001&&Number.isFinite(unit)))continue;
      const steps=gains.map(g=>Math.round((g-base)/unit));
      if(steps.some((v,i)=>v>1000||Math.abs(base+unit*v-gains[i])>1e-7))continue;
      const top=Math.max(...gains.map((g,i)=>g-steps[i]*unit))+1e-9;
      let required=need[id]-balances[id]-sum(rewards.filter(a=>a.itemId===id).map(a=>a.qty));
      if(allRequired)required+=sum(actions.map(a=>(a.cost?.[id]||0)*a.limit));
      const short=required-n*top-1e-5;
      const vars=stages.flatMap(s=>dot(s.x,i=>steps[i]));
      const net=trades.map(t=>t.to===id?t.get:t.from===id?-t.pay:0);
      const type=variable();
      add(expr(vars,sub([type])),'=',0);
      if(!net.some(Boolean)){
        add([type],'>=',Math.ceil(short/unit));
        if(before&&gifts.length===1&&gifts[0].pointId===id){
          const finish=stages.at(-1).x, top=Math.max(...steps.map((v,i)=>finish[i]?v:0));
          const rest=Math.ceil((need[id]-gifts[0].at-peak[id]-1e-5)/Math.max(...gains.map((v,i)=>finish[i]?v:0)));
          const maxStep=Math.max(...steps);
          const bottom=Math.ceil(short/unit)-maxStep*(n-rest)-top*rest;
          if(Number.isFinite(bottom)){
            const loose=stages.slice(0,-1).flatMap(s=>dot(s.x,i=>maxStep-steps[i]));
            add(expr(loose,dot(finish,i=>top-steps[i])),'<=',-bottom);
          }
        }
      }
      else{
        // 累计互换量也是整数。对不等式左侧的互换系数向上取整，保证只放宽。
        for(const scale of [1,2,Math.max(3,Math.floor(unit))]){
          const up=stages.flatMap(s=>dot(s.transfer,i=>Math.ceil(scale*net[i]/unit)));
          add(expr(mul([type],scale),up),'>=',Math.ceil(scale*short/unit));
        }
      }
    }
  }
  return {m,runs,bond,preferSimple,stages,tighten};
}

const read=(sol,x)=>typeof x==='number'?x:Math.round(sol.Columns[x]?.Primal??0);
function unpack(plan,opts,stages,sol) {
  const val=x=>read(sol,x), {actions,trades,need,rewards}=plan;
  const balance={...plan.balances}, inv=structuredClone(plan.inventory);
  const steps=[...plan.initial],prizes=new Set(),counts={};
  let runs=0,ap=0,bond=0;
  const check=(ok)=>{if(!ok)throw Error('逐段复算与规划不符，未显示未通过的结果。请检查库存或兑换条件。');};
  function run(i,n){
    if(!n)return;
    const o=opts[i];
    check(n>0&&available(o,inv));
    for(const [id,amount] of pairs(o.gain))balance[id]+=amount*n;
    runs+=n;ap+=o.ap*n;bond+=o.bond*n;
    const previous=steps.at(-1);
    if(previous?.type==='run'&&previous.o===o)previous.n+=n;
    else steps.push({type:'run',n,o});
  }
  for(const stage of stages){
    const x=stage.x.map(val);
    const tail=stage.tails.find(b=>val(b.y));
    const i=tail?stage.x.findIndex((v,k)=>x[k]&&tail.ids.includes(v)):-1;
    x.forEach((n,j)=>{if(i!==j)run(j,n);});
    if(i>=0)run(i,x[i]);
    stage.prizes.forEach((v,k)=>{
      if(!val(v)||prizes.has(k))return;
      const r=rewards[k];check(balance[r.pointId]+1e-6>=r.at);
      balance[r.itemId]+=r.qty;prizes.add(k);
      steps.push({...r,type:'prize'});
    });
    stage.transfer.forEach((v,k)=>{
      const n=val(v);if(!n)return;
      const t=trades[k];
      balance[t.from]-=t.pay*n;balance[t.to]+=t.get*n;
      check(balance[t.from]>=-1e-6);
      steps.push({...t,n,type:'trade'});
    });
    stage.chosen.forEach((v,j)=>{
      if(!val(v))return;
      const a=actions[j];
      counts[j]=(counts[j]||0)+1;
      check(counts[j]<=a.limit);
      if(a.type==='reward')check(balance[a.pointId]+1e-6>=a.at);
      for(const [id,n] of pairs(a.cost)){
        balance[id]-=n;check(balance[id]>=-1e-6);
      }
      steps.push(a);
      const next=stack(inv[a.id],a.qty,plan.merge[a.id]);
      const qty=next.mlb-inv[a.id].mlb;
      if(qty)steps.push({type:'merge',id:a.id,qty});
      inv[a.id]=next;
    });
  }
  for(const [id,n] of pairs(need))check(balance[id]>=n-1e-6);
  for(const [j,a] of actions.entries())check(counts[j]===a.limit||(a.type==='buy'&&plan.first&&inv[a.id].mlb>0));
  return {runs,ap,bond,steps,balance,need,inventory:inv,shopping:plan.shopping};
}

// 联动只在已证实的局数内重新安排。局数由调用方给出，这一步不证明其最小，
// 也不把小池里最好的羁绊当成所有队伍、所有排程中的最优值。
export function solveFixed(highs,plan,groups,n,seconds){
  const opts=optionsFor(plan,groups);
  if(!opts.length||!Number.isSafeInteger(n)||n<1)throw Error('没有可重排的队伍或局数。');
  const {m,runs,bond,stages,tighten}=makeModel(plan,opts);
  m.add(runs,'=',n);
  tighten(n);
  const sol=highs.solve(m.print('Maximize',bond),{output_flag:false,threads:1,mip_rel_gap:0,
    mip_abs_gap:0,mip_feasibility_tolerance:1e-8,time_limit:seconds});
  if(!sol.Columns||!Number.isFinite(sol.ObjectiveValue)||sol.Status==='Infeasible')
    throw Error(sol.Status==='Infeasible'?'当前编成不能在指定局数内完成。':'重排暂未得到可复算的方案。');
  const result=unpack(plan,opts,stages,sol);
  if(result.runs!==n)throw Error('重排后局数不符。');
  return {...result,poolOptimal:sol.Status==='Optimal'};
}

// 同一计算进程中每批已核对的编成仅缓存最近一次规划。候选、库存或目标变化就重新计算。
const priorPlans=new WeakMap();
export function solvePlan(highs,plan,groups,{onProgress=()=>{},limit=12,simplify=2,extend=false}={}){
  const opts=optionsFor(plan,groups);
  if(!opts.length)throw Error('没有可用于所选关卡的合法队伍。请检查队伍、Cost 和助战礼装。');
  const {m,runs,bond,preferSimple,stages,tighten}=makeModel(plan,opts);
  const saved=extend?priorPlans.get(groups):null;
  const signature=JSON.stringify([plan,opts.map(o=>[o.questId,o.ap,o.gain,o.bond,o.uses])]);
  const prior=saved?.signature===signature?saved.result:null;
  const phases=[];
  let best=prior?{...prior,phases}:null;
  if(best?.minimal)phases.push({phase:'runs',status:'reused',seconds:0});
  if(best?.maxBond)phases.push({phase:'bond',status:'reused',seconds:0});
  function optimize(sense,obj,seconds){
    const model=m.print(sense,obj);
    return highs.solve(model,{output_flag:false,threads:1,mip_rel_gap:0,mip_abs_gap:0,
      mip_feasibility_tolerance:1e-8,time_limit:seconds});
  }
  function attempt(phase,label,sense,obj,seconds){
    onProgress(label,best,{phase,limit:seconds,phases});
    const started=performance.now();
    const sol=optimize(sense,obj,seconds);
    phases.push({phase,status:sol.Status,seconds:(performance.now()-started)/1000,limit:seconds});
    if(sol.Status==='Infeasible'&&!best)
      throw Error('当前关卡、库存与队伍限制无法同时满足所有目标。请检查缺少的掉落种类，或解除尚未持有的礼装锁定。');
    const exact=sol.Status==='Optimal';
    if(sol.Columns&&Number.isFinite(sol.ObjectiveValue)){
      try{
        const a=unpack(plan,opts,stages,sol);
        if(!best||a.runs<best.runs||(a.runs===best.runs&&a.bond>=best.bond))best={...best,...a};
      }catch(e){if(exact)throw e;}
    }
    if(!best)throw Error(sol.Status==='Time limit reached'
      ?'最少局数计算达到 '+seconds+' 秒上限，还没有可复算的方案。可延长计算时间或减少所选关卡。'
      :'暂未得到可复算的方案（'+sol.Status+'）。请检查库存和编成。');
    best.phases=phases;
    return exact;
  }
  bestStep: {
    if(!best?.minimal&&!attempt('runs','计算最少周回次数','Minimize',runs,limit))break bestStep;
    best.minimal=true;
    m.add(runs,'=',best.runs);tighten(best.runs);
    if(best.runs>0&&opts.some(o=>o.bond!==opts[0].bond)){
      if(!best.maxBond){
        // 同一输入的旧方案已通过逐段复算，固定最少局数后可直接作为累计羁绊下界。
        if(prior?.minimal)m.add(bond,'>=',prior.bond);
        if(!attempt('bond','在相同次数下提高累计羁绊','Maximize',bond,limit))break bestStep;
      }
      m.add(bond,'=',best.bond);
    }
    best.maxBond=true;
    if(simplify>0){
      const simple=attempt('simple','减少额外兑换与换装','Minimize',preferSimple(best.runs),simplify);
      best.simple=simple;
    }
  }
  priorPlans.set(groups,{signature,result:best});
  return best;
}
