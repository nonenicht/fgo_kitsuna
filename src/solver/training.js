import { TIERS } from './tierNames.js';
import { ceLimits, codeNames } from './trainingCatalog.js';

// All decisions below are made before any hand is dealt. A domain is attached
// to a physical team slot (and, for codes, a physical card), never to a hand.
const clone = x => structuredClone(x);
const own = s => s && !s.support;
const list = n => Array.from({length:n}, (_,i)=>i);
const names = {lv:'等级',atkFou:'ATK 芙芙',hpFou:'HP 芙芙',skillLvs:'技能',
  appendLvs:'Append',cardStrengthens:'卡 ATK',commandCodes:'纹章',ce:'礼装等级',equip3:'报酬礼装等级'};
const paths = ['lv','atkFou','hpFou',...['skillLvs','appendLvs','cardStrengthens','commandCodes']
  .flatMap(k=>list(k==='skillLvs'?3:5).map(i=>k+'.'+i)),'ce.lv','equip3.lv'];
const locked = (locks,key) => locks?.includes('*') || locks?.includes(key) || locks?.includes(key.split('.')[0]);
const ix = t => { const i=TIERS.indexOf(t); if(i<0) throw Error('未知培养档 '+t); return i; };
const val = (s,k,i) => i==null ? s[k] : s[k]?.[i] ?? (k==='commandCodes'?null:k==='skillLvs'?1:0);
function write(s,k,i,v) {
  if(i==null) s[k]=v;
  else {
    s[k] ??= Array(k==='skillLvs'?3:5).fill(k==='commandCodes'?null:0);
    s[k][i]=v;
  }
}
const label = v => v==null?'空':(codeNames[v] ?? '#'+v);
function ceMax(ce,record) {
  let n=ce.limitCount;
  if(n==null && ce.limitBreak) n=4;
  if(n==null){
    const matches=(record?.copies??[record]).filter(x=>x?.lv===ce.lv && (x.limitCount>=4)===!!ce.limitBreak);
    if(matches.length) n=Math.min(...matches.map(x=>x.limitCount));
  }
  return ceLimits[ce.id]?.[n] ?? ce.lv;
}
function series(start,end,k){
  const out=[start];
  for(let x=start;x<end;){
    const step=k==='cardStrengthens'?20:k.endsWith('Fou')?(x>=1000?20:10):1;
    x=k.endsWith('Fou') && x<1000?Math.min(1000,x+step):x+step;
    if(x<=end) out.push(x);
  }
  return out;
}
export function dominates(a,b){
  return Object.keys(a).every(k=>a[k]<=(b[k]??0));
}
export function trainingCost(base,team){
  const cost={};
  for(let p=0;p<base.length;p++) if(own(base[p])){
    for(const path of paths){
      const [k,i]=path.split('.');
      const a=val(base[p],k,i), b=val(team[p],k,i);
      if(a===b) continue;
      if(k==='commandCodes'){
        cost.moves=(cost.moves??0)+1;
        if(b!=null) cost['code/'+b]=(cost['code/'+b]??0)+1;
      }else cost[p+'/'+path]=b-a;
    }
  }
  return cost;
}
export function trainingChanges(base,team){
  const result=[];
  base.forEach((s,p)=>{
    if(!own(s)) return;
    const changes=[];
    for(const path of paths){
      const [k,i]=path.split('.'), a=val(s,k,i), b=val(team[p],k,i);
      if(a===b) continue;
      const fmt=k==='commandCodes'?label:String;
      changes.push(names[k]+(i!=null&&i!=='lv'?' '+(+i+1):'')+' '+fmt(a)+'→'+fmt(b));
    }
    if(changes.length) result.push({svtId:s.svtId,changes});
  });
  return result;
}
export function createTraining({account={},options={}}={}){
  const cfg=account.training??{}, expanded=options.expanded===true;
  const source=options.codeSource??cfg.codeSource??(account.commandCodes?'account':'fixed');
  if(!['fixed','custom','account'].includes(source)) throw Error('未知纹章来源');
  function inventory(base){
    const counts=new Map();
    if(source==='fixed') return counts;
    const raw=source==='account'?account.commandCodes:(options.codes??cfg.codes);
    if(!raw) throw Error('缺少纹章库存，请核对账号或选择保留原配置');
    for(const [id,n] of Object.entries(raw)){
      if(!Number.isSafeInteger(+id)||+id<=0||!Number.isSafeInteger(n)||n<0) throw Error('纹章 ID 或数量无效');
      if(n) counts.set(+id,n);
    }
    const inTeam=new Set(base.filter(own).map(s=>s.svtId));
    const reserve=s=>(s.commandCodes??[]).forEach((id,i)=>{
      if(id!=null && locked(cfg.locks?.[s.svtId],'commandCodes.'+i)){
        if(!counts.get(id)) throw Error('纹章库存不足以保留锁定的 '+label(id));
        counts.set(id,counts.get(id)-1);
      }
    });
    base.filter(own).forEach(reserve);
    for(const [id,s] of Object.entries(account.servants??{}))
      if(!inTeam.has(+id)) reserve({...s,svtId:+id});
    return counts;
  }
  function dimensions(base,t,includeCodes=true){
    const dims=[];
    if(!t) return dims;
    for(const [p,s] of base.entries()) if(own(s)) for(const path of paths){
      const [k,i]=path.split('.'), equip=i==='lv', code=k==='commandCodes';
      if(equip && (!expanded || !s[k])) continue;
      const id=s.svtId;
      if(locked(cfg.locks?.[id],path) || (equip && locked(cfg.ceLocks?.[s[k].id],'lv'))) continue;
      const a=val(s,k,i)??(code?null:0);
      if(code){
        if(expanded && includeCodes && source!=='fixed') dims.push({p,path,k,i,a,code});
        continue;
      }
      const cap=equip?cfg.ceCaps?.[s[k].id]?.lv:cfg.caps?.[id]?.[path];
      if(cap!=null && (!Number.isInteger(cap)||cap<a)) throw Error('培养上限低于已有值或无效 '+id+' '+path);
      const limit=equip?ceMax(s[k],account.ces?.[s[k].id]):
        k==='lv'?[0,90,100,120][t]:k.endsWith('Fou')?(t===3?2000:1000):
        k==='cardStrengthens'?(t===3?500:0):10;
      const values=series(a,Math.min(cap??Infinity,limit),k);
      if(values.length>1) dims.push({p,path,k,i,a,values});
    }
    return dims;
  }
  function preset(s,tier){
    if(!own(s)||tier==='current') return {sv:s,changes:[]};
    const sv=clone(s), t=ix(tier);
    let raised=0;
    for(const d of dimensions([s],t,false)){
      if(d.k==='appendLvs' && t===1 && (expanded?raised++>=3:+d.i>=3)) continue;
      write(sv,d.k,d.i,d.values.at(-1));
    }
    return {sv,changes:trainingChanges([s],[sv])[0]?.changes??[]};
  }
  // Enumerate each tier's set difference. The tuple of changed Append slots
  // is counted per servant, including upgrades to an already unlocked slot.
  // No failing configuration excludes a different level or allocation.
  function* variants(base,tier,previous,skip=null,heartbeat=false){
    let visits=0;
    const max=ix(tier), min=previous==null?-1:ix(previous);
    if(!expanded){
      const team=base.map(s=>preset(s,tier).sv);
      yield {team,changes:trainingChanges(base,team)};
      return;
    }
    if(min<0 && !skip?.({})) yield {team:base,changes:[],tier:'current'};
    if(!max) return;
    const stock=inventory(base);
    for(let t=Math.max(1,min+1);t<=max;t++){
      const dims=dimensions(base,t);
      // First try changes to one item, then pairs, etc. This supports
      // pruning whole subtrees dominated by a verified cheaper investment.
      const work=clone(base), counts=base.map(()=>0);
      const anyStock=[...stock.values()].some(n=>n>0);
      const codes=dims.filter(d=>d.code && (anyStock||d.a!=null)), numeric=dims.filter(d=>!d.code);
      const codeLimit=Math.min(codes.length,codes.filter(d=>d.a!=null).length+[...stock.values()].reduce((a,b)=>a+b,0));
      const seenCode=new Map();
      const promotes=d=>t===2 ? (d.k==='lv'&&d.values.at(-1)>90)||d.k==='appendLvs'
        : t===3 && (d.k==='cardStrengthens'||d.k==='lv'&&d.values.at(-1)>100||d.k.endsWith('Fou')&&d.values.at(-1)>1000);
      const priority=d=>t===2?(d.k==='appendLvs'?0:1):
        t===3?(d.k.endsWith('Fou')?0:d.k==='lv'?1:2):0;
      numeric.sort((a,b)=>Number(promotes(b))-Number(promotes(a))||priority(a)-priority(b));
      const finalPromotion=numeric.findLastIndex(promotes);
      const cost=()=>trainingCost(base,work);
      function* assignCodes(j,left,stage){
        if(heartbeat && ++visits%256===0) yield null;
        if(left<0 || left>codes.length-j || skip?.(cost())) return;
        if(j===codes.length){
          if(stage===t && !left){
            const team=clone(base);
            for(const d of dims){
              const v=val(work[d.p],d.k,d.i);
              if(v!==d.a) write(team[d.p],d.k,d.i,v);
            }
            yield {team,tier:TIERS[t],changes:trainingChanges(base,team)};
          }
          return;
        }
        const d=codes[j];
        const choices=left?[d.a,...new Set([null,...stock.keys()].filter(x=>x!==d.a))]:[d.a];
        for(const id of choices){
          const n=seenCode.get(id)??0;
          if(id!=null && n>=(stock.get(id)??0)) continue;
          seenCode.set(id,n+1);
          write(work[d.p],d.k,d.i,id);
          yield* assignCodes(j+1,left-Number(id!==d.a),Math.max(stage,Number(id!==d.a)));
          seenCode.set(id,n);
        }
        write(work[d.p],d.k,d.i,d.a);
      }
      function* assign(start,left,stage){
        if(heartbeat && ++visits%256===0) yield null;
        if(left>numeric.length-start+codeLimit || skip?.(cost())) return;
        if(t>1 && stage<t && (start>finalPromotion || !left)) return;
        // At T1 extra a suffix must still be able to cross level 90 or
        // change four Append slots on the same servant. Counting them
        // jointly across multiple servants would waste an exponential scan.
        if(t===2 && stage<t){
          const remaining=counts.map(()=>0);
          let reachable=false;
          for(let k=start;k<=finalPromotion;k++){
            const d=numeric[k];
            if(d.k==='lv' || counts[d.p]+Math.min(left,++remaining[d.p])>=4){
              reachable=true;break;
            }
          }
          if(!reachable) return;
        }
        if(!left && stage===t){
          const team=clone(base);
          for(const d of numeric){const v=val(work[d.p],d.k,d.i); if(v!==d.a) write(team[d.p],d.k,d.i,v);}
          yield {team,tier:TIERS[t],changes:trainingChanges(base,team)};
          return;
        }
        if(left>0 && left<=codeLimit && Math.max(stage,Number(left>0))===t)
          yield* assignCodes(0,left,stage);
        if(!left) return;
        for(let j=start;j<numeric.length;j++){
          if(t>1 && stage<t && j>finalPromotion) break;
          const d=numeric[j], app=d.k==='appendLvs';
          if(app && ++counts[d.p]>3 && t===1){counts[d.p]--;continue;}
          const values=d.values;
          for(let n=1;n<values.length;n++){
            const v=values[n===1?values.length-1:n-1];
            const needed=d.k==='lv'?(v>100?3:v>90?2:1):
              d.k==='cardStrengthens'||(d.k.endsWith('Fou')&&v>1000)?3:
              app && counts[d.p]>3?2:1;
            write(work[d.p],d.k,d.i,v);
            yield* assign(j+1,left-1,Math.max(stage,needed));
          }
          write(work[d.p],d.k,d.i,d.a);
          if(app) counts[d.p]--;
        }
      }
      // If no dimension can introduce this tier, don't scan the lower cube.
      if(t>1 && !numeric.some(d=>t===2?
        (d.k==='lv'&&d.values.at(-1)>90) || (d.k==='appendLvs'&&numeric.filter(e=>e.p===d.p&&e.k===d.k).length>3):
        d.k==='cardStrengthens'||(d.k==='lv'&&d.values.at(-1)>100)||(d.k.endsWith('Fou')&&d.values.at(-1)>1000))) continue;
      for(let count=1;count<=numeric.length+codeLimit;count++) yield* assign(0,count,0);
    }
  }
  function identify(base,team){
    if(team.length!==base.length) return null;
    const keys=x=>x===undefined?undefined:x==null?null:Array.isArray(x)?x.map(keys):
      typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,keys(x[k])])):x;
    const equal=(a,b)=>JSON.stringify(keys(a))===JSON.stringify(keys(b));
    const diff=trainingChanges(base,team);
    if(!diff.length) return equal(base,team)?'current':null;
    const stock=inventory(base), allocations=new Map();
    const mutable=clone(base);
    const dims=dimensions(base,3);
    let stage=1, moved=false;
    const changed=base.map(()=>0);
    for(const d of dims){
      const v=val(team[d.p],d.k,d.i);
      if(d.code && v!=null) allocations.set(v,(allocations.get(v)??0)+1);
      if(v===d.a) continue;
      if(d.code) moved=true;
      else if(!d.values.includes(v)) return null;
      if(d.k==='appendLvs' && ++changed[d.p]>3 || d.k==='lv'&&v>90) stage=Math.max(stage,2);
      if(d.k==='cardStrengthens'||d.k==='lv'&&v>100||d.k.endsWith('Fou')&&v>1000) stage=3;
      write(mutable[d.p],d.k,d.i,v);
    }
    if(moved && [...allocations].some(([id,n])=>n>(stock.get(id)??0))) return null;
    return equal(mutable,team)?TIERS[stage]:null;
  }
  return {expanded,preset,variants,source,identify};
}
