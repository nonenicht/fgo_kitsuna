import { TIERS } from './tierNames.js';
import { ceLimits, codeNames } from './trainingCatalog.js';

// 培养上限（SPEC 第 10 节 2026-12-07）：己方每骑的每一项可以“不培养”，或给一个上限。
// 实际值 = max(账号现有值, 上限)，绝不降级。只有两档：current（不培养）和 custom（按上限培养）。
// 预设只是一键填好上限的快捷方式，填完还能改。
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

export const FOU_MAX = 3000;
// 芙芙的格子和 Laplace 一样：1000 以下每格 10，1000–2000 每格 20，2000 以上每格 100
export function fouStep(x){ return x>=2000?100:x>=1000?20:10; }
export function snapFou(v){
  const x=Math.max(0,Math.min(FOU_MAX,Math.round(v)));
  const step=x>2000?100:x>1000?20:10;
  return Math.max(0,Math.min(FOU_MAX,Math.round(x/step)*step));
}
function series(start,end,k){
  const out=[start];
  for(let x=start;x<end;){
    const fou=k.endsWith('Fou');
    let next=x+(k==='cardStrengthens'?20:fou?fouStep(x):1);
    if(fou) for(const edge of [1000,2000]) if(x<edge && next>edge) next=edge;
    if(next>end) break;
    out.push(next);
    x=next;
  }
  return out;
}

// 预设：none 全部不培养；t1 / t1x / high 对应原来的三档；max 全部拉满。
export const LIMIT_PRESETS = {
  none: {},
  t1: { lv:90, skillLvs:[10,10,10], appendLvs:[10,10,10,null,null], atkFou:1000, hpFou:1000 },
  t1x: { lv:100, skillLvs:[10,10,10], appendLvs:[10,10,10,10,10], atkFou:1000, hpFou:1000 },
  high: { lv:120, skillLvs:[10,10,10], appendLvs:[10,10,10,10,10], atkFou:2000, hpFou:2000, cardStrengthens:500 },
  max: { lv:120, skillLvs:[10,10,10], appendLvs:[10,10,10,10,10], atkFou:FOU_MAX, hpFou:FOU_MAX, cardStrengthens:500, ce:true },
};
// 没传上限时（旧设置、脚本和测试）按原来最高的“综合”档，但单卡强化默认不培养
// （用户 2026-12-10：“把单卡强化都归到零……作为 default……后面我可能会自己调”）
export const DEFAULT_LIMITS = { ...LIMIT_PRESETS.high, cardStrengthens: null };

/** 检查并整理上限。null / 缺省 = 这一项不培养。 */
export function normalizeLimits(raw){
  if(raw==null) return clone(DEFAULT_LIMITS);
  if(typeof raw!=='object' || Array.isArray(raw)) throw Error('培养上限格式不对');
  const int=(v,min,max,name)=>{
    if(v==null) return null;
    if(!Number.isSafeInteger(v) || v<min || v>max) throw Error(name+'上限须为 '+min+' 到 '+max+' 的整数');
    return v;
  };
  const slots=(v,n,min,max,name)=>{
    if(v==null) return Array(n).fill(null);
    if(!Array.isArray(v) || v.length!==n) throw Error(name+'上限需要 '+n+' 项');
    return v.map((x,i)=>int(x,min,max,name+' '+(i+1)));
  };
  const out={
    lv:int(raw.lv,1,120,'等级'),
    skillLvs:slots(raw.skillLvs,3,1,10,'技能'),
    appendLvs:slots(raw.appendLvs,5,0,10,'Append'),
    atkFou:int(raw.atkFou,0,FOU_MAX,'ATK 芙芙'),
    hpFou:int(raw.hpFou,0,FOU_MAX,'HP 芙芙'),
    cardStrengthens:int(raw.cardStrengthens,0,500,'指令卡 ATK'),
    ce:raw.ce===true,
  };
  for(const k of ['atkFou','hpFou']) if(out[k]!=null && snapFou(out[k])!==out[k]) throw Error(names[k]+'上限不在可选的格子上');
  if(out.cardStrengthens!=null && out.cardStrengthens%20) throw Error('指令卡 ATK 上限以 20 为单位');
  return out;
}
/** 这套上限是否允许任何培养（全部不培养时只有 current 一档） */
export function limitsAllowTraining(limits){
  const L=normalizeLimits(limits);
  return L.lv!=null || L.atkFou!=null || L.hpFou!=null || L.cardStrengthens!=null || L.ce ||
    L.skillLvs.some(x=>x!=null) || L.appendLvs.some(x=>x!=null&&x>0);
}

export function dominates(a,b){
  return Object.keys(a).every(k=>a[k]<=(b[k]??0));
}
// 精细降配比较“谁更省”用的代价：每骑每一项提高了多少。
// 纹章不计：随时可以装卸，没有代价，不算培养（用户 2026-12-07：“基本上你可以认为没有任何代价的，它甚至都不能算是培养”）。
// 所以只差纹章摆法的几套练法代价相同，只留一套。
export function trainingCost(base,team){
  const cost={};
  for(let p=0;p<base.length;p++) if(own(base[p])){
    for(const path of paths){
      const [k,i]=path.split('.');
      if(k==='commandCodes') continue;
      const a=val(base[p],k,i), b=val(team[p],k,i);
      if(a===b) continue;
      cost[p+'/'+path]=b-a;
    }
  }
  return cost;
}
/** 只调整了纹章、别的都没动（纹章不算培养，界面写“无需培养，只需调整纹章”） */
export function onlyCodes(base,team){
  const items=trainingItems(base,team);
  return items.length>0 && items.every(x=>x.key.includes('/commandCodes.'));
}
/**
 * 每骑的培养改动，给培养清单显示用：[{ svtId, changes: ['等级 90→100', …] }]。
 * opts.ceName(id)：给了就把礼装等级写成“礼装 名字 Lv60→100”（新实战计算用）；不给照旧写“礼装等级 60→100”。
 */
export function trainingChanges(base,team,opts={}){
  const result=[];
  base.forEach((s,p)=>{
    if(!own(s)) return;
    const changes=[];
    for(const path of paths){
      const [k,i]=path.split('.'), a=val(s,k,i), b=val(team[p],k,i);
      // 手动试打可以填低于账号的练度，降级不列为培养。纹章依旧只看更换。
      if(a===b || (opts.onlyUp && k!=='commandCodes' && b<a)) continue;
      if(k==='ce' && opts.ceName){
        changes.push('礼装 '+opts.ceName(team[p]?.ce?.id??s.ce?.id)+' Lv'+a+'→'+b);
        continue;
      }
      const fmt=k==='commandCodes'?label:String;
      changes.push(names[k]+(i!=null&&i!=='lv'?' '+(+i+1):'')+' '+fmt(a)+'→'+fmt(b));
    }
    if(changes.length) result.push({svtId:s.svtId,changes});
  });
  return result;
}
/** 逐项列出培养改动，只给精细降配的对比表显示用：[{ key: '位置/项目', svtId, item, from, to }] */
export function trainingItems(base,team){
  const out=[];
  base.forEach((s,p)=>{
    if(!own(s)) return;
    for(const path of paths){
      const [k,i]=path.split('.'), a=val(s,k,i), b=val(team[p],k,i);
      if(a===b) continue;
      const fmt=k==='commandCodes'?label:String;
      out.push({key:p+'/'+path,svtId:s.svtId,item:names[k]+(i!=null&&i!=='lv'?' '+(+i+1):''),from:fmt(a),to:fmt(b)});
    }
  });
  return out;
}
export function createTraining({account={},options={}}={}){
  const cfg=account.training??{}, expanded=options.expanded===true;
  const limits=normalizeLimits(options.limits);
  const source=options.codeSource??cfg.codeSource??(account.commandCodes?'account':'fixed');
  if(!['fixed','custom','account'].includes(source)) throw Error('未知纹章来源');
  // 全局上限：null 表示这一项不培养
  const limitOf=path=>{
    const [k,i]=path.split('.');
    if(k==='lv'||k==='atkFou'||k==='hpFou') return limits[k];
    if(k==='skillLvs'||k==='appendLvs') return limits[k][+i];
    if(k==='cardStrengthens') return limits.cardStrengthens;
    return null;
  };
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
  // 每骑每一项能取的值：从现有值起，到 min(全局上限, 单骑上限)。上限低于现有值时只有现有值（不降级）。
  function dimensions(base,includeCodes=true){
    const dims=[];
    for(const [p,s] of base.entries()) if(own(s)) for(const path of paths){
      const [k,i]=path.split('.'), equip=i==='lv', code=k==='commandCodes';
      // 编队里锁定的礼装按格子里填的等级，绝不升（用户 2026-12-11：“锁定礼装就是锁定礼装，它动不了”）
      if(equip && (!limits.ce || !s[k] || s[k].locked)) continue;
      const id=s.svtId;
      if(locked(cfg.locks?.[id],path) || (equip && locked(cfg.ceLocks?.[s[k].id],'lv'))) continue;
      const a=val(s,k,i)??(code?null:0);
      if(code){
        if(expanded && includeCodes && source!=='fixed') dims.push({p,path,k,i,a,code});
        continue;
      }
      const cap=equip?cfg.ceCaps?.[s[k].id]?.lv:cfg.caps?.[id]?.[path];
      if(cap!=null && (!Number.isInteger(cap)||cap<a)) throw Error('培养上限低于已有值或无效 '+id+' '+path);
      const limit=equip?ceMax(s[k],account.ces?.[s[k].id]):limitOf(path);
      if(limit==null) continue;
      const values=series(a,Math.min(cap??Infinity,limit),k);
      if(values.length>1) dims.push({p,path,k,i,a,values});
    }
    return dims;
  }
  function preset(s,tier){
    if(!own(s)||ix(tier)===0) return {sv:s,changes:[]};
    const sv=clone(s);
    for(const d of dimensions([s],false)) write(sv,d.k,d.i,d.values.at(-1));
    return {sv,changes:trainingChanges([s],[sv])[0]?.changes??[]};
  }
  // 常规模式：每项直接拉到上限。档内模式：枚举上限内的每一种组合，先试改动项目少的；
  // skip 只用已验证的更省方案剪掉被它逐项压过的组合。不会因为某个配置失败而排除别的配置。
  function* variants(base,tier,previous,skip=null,heartbeat=false){
    let visits=0;
    const max=ix(tier), min=previous==null?-1:ix(previous);
    if(!expanded){
      const team=base.map(s=>preset(s,tier).sv);
      yield {team,changes:trainingChanges(base,team)};
      return;
    }
    if(min<0 && !skip?.({})) yield {team:base,changes:[],tier:TIERS[0]};
    if(!max || min>=max) return;
    const stock=inventory(base);
    const dims=dimensions(base);
    const work=clone(base);
    const anyStock=[...stock.values()].some(n=>n>0);
    const codes=dims.filter(d=>d.code && (anyStock||d.a!=null)), numeric=dims.filter(d=>!d.code);
    const codeLimit=Math.min(codes.length,codes.filter(d=>d.a!=null).length+[...stock.values()].reduce((a,b)=>a+b,0));
    const seenCode=new Map();
    const cost=()=>trainingCost(base,work);
    const build=()=>{
      const team=clone(base);
      for(const d of dims){
        const v=val(work[d.p],d.k,d.i);
        if(v!==d.a) write(team[d.p],d.k,d.i,v);
      }
      return {team,tier:TIERS[max],changes:trainingChanges(base,team)};
    };
    function* assignCodes(j,left){
      if(heartbeat && ++visits%256===0) yield null;
      if(left<0 || left>codes.length-j || skip?.(cost())) return;
      if(j===codes.length){
        if(!left) yield build();
        return;
      }
      const d=codes[j];
      const choices=left?[d.a,...new Set([null,...stock.keys()].filter(x=>x!==d.a))]:[d.a];
      for(const id of choices){
        const n=seenCode.get(id)??0;
        if(id!=null && n>=(stock.get(id)??0)) continue;
        seenCode.set(id,n+1);
        write(work[d.p],d.k,d.i,id);
        yield* assignCodes(j+1,left-Number(id!==d.a));
        seenCode.set(id,n);
      }
      write(work[d.p],d.k,d.i,d.a);
    }
    // left = 还要改几项。numeric 全部定完后，剩下的改动交给纹章。
    function* assign(start,left){
      if(heartbeat && ++visits%256===0) yield null;
      if(left>numeric.length-start+codeLimit || skip?.(cost())) return;
      if(!left){ yield build(); return; }
      if(left<=codeLimit) yield* assignCodes(0,left);
      for(let j=start;j<numeric.length;j++){
        const d=numeric[j];
        for(let n=1;n<d.values.length;n++){
          // 先试这一项的上限，再从小到大
          const v=d.values[n===1?d.values.length-1:n-1];
          write(work[d.p],d.k,d.i,v);
          yield* assign(j+1,left-1);
        }
        write(work[d.p],d.k,d.i,d.a);
      }
    }
    for(let count=1;count<=numeric.length+codeLimit;count++) yield* assign(0,count);
  }
  // 这套队伍是不是当前上限允许的配置：无改动 = current；所有改动都在上限内 = custom；否则 null
  function identify(base,team){
    if(team.length!==base.length) return null;
    const keys=x=>x===undefined?undefined:x==null?null:Array.isArray(x)?x.map(keys):
      typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,keys(x[k])])):x;
    const equal=(a,b)=>JSON.stringify(keys(a))===JSON.stringify(keys(b));
    const diff=trainingChanges(base,team);
    if(!diff.length) return equal(base,team)?TIERS[0]:null;
    const stock=inventory(base), allocations=new Map();
    const mutable=clone(base);
    let moved=false;
    for(const d of dimensions(base)){
      const v=val(team[d.p],d.k,d.i);
      if(d.code && v!=null) allocations.set(v,(allocations.get(v)??0)+1);
      if(v===d.a) continue;
      if(d.code) moved=true;
      else if(!d.values.includes(v)) return null;
      write(mutable[d.p],d.k,d.i,v);
    }
    if(moved && [...allocations].some(([id,n])=>n>(stock.get(id)??0))) return null;
    return equal(mutable,team)?TIERS.at(-1):null;
  }
  return {expanded,limits,preset,variants,source,identify};
}
