// 队伍内仍使用原来的从者编号。临时编号只存在于试伤、读本和分工排序中，绝不交给战斗或羁绊引擎。
import { combatForms } from './combatForms.js';
import { realOf, isSupportEntity } from './lockedFront.js';

function dressed(b, look) {
  if (!b || look == null) return null;
  return look === (b.battleForm ?? b.limitCount ?? 4) ? b : {...b, battleForm:look};
}
const equal = (a,b) => a?.own === b?.own && a?.support === b?.support;
export const shapeKey = choices => choices?.map(c => (c.own ?? '-')+':'+(c.support ?? '-')).join(',') ?? '';

export function formRoster({dataDir,data,s,ids,own,supports,splitGuests=false}) {
  const options = combatForms(dataDir,data);
  // supports 会被填入自动选择的代表外观。手动选另一合法外观时需要查填入前的上限与锁定。
  const originalSupport = {...supports};
  const byToken = new Map(), byId = new Map();
  const scope = new Map((s.cells ?? []).slice(0,3).filter(c=>c?.kind==='own' && c.form!=null).map(c=>[c.id,c.form]));
  let extra=2000000000;
  for(const id of new Set([...ids,...Object.keys(supports).map(Number)])){
    const real=realOf(id);
    const ours=own.get(id), friend=supports[id];
    const mine=ours?options(real,ours,s,false).filter(c=>!scope.has(id)||scope.get(id)===c.form):[];
    const theirs=friend?options(real,friend,s,true):[];
    // 同样的战斗外观无需再按己方、助战试伤两遍。借用的实际练度和礼装仍需单独核对。
    const matching=new Map();
    for(const f of theirs) if(!matching.has(f.key))matching.set(f.key,f);
    const seen=new Set(), rows=[];
    const put=(a,b)=>{
      const shape={own:a?.battleForm??null,support:b?.battleForm??null};
      const token=rows.length?extra++:id;
      const row={id,token,shape,mine:dressed(ours,shape.own),friend:dressed(friend,shape.support)};
      rows.push(row);byToken.set(token,row);
    };
    const identical=new Set();
    for(const f of mine){
      const info=data.servants.find(v=>v.id===real);
      const group=info?.forms?.[f.form];
      // 只差显示名称的灵衣在同一养成和装备下完全等价。显式锁定在合并之前已生效。
      const same=JSON.stringify([f.key,group?.cost??info?.cost,group?.t,group?.evTraits,group?.eventSelf,group?.appearances?.map(a=>a.lc??null)]);
      if(identical.has(same))continue;
      identical.add(same);
      const other=matching.get(f.key);
      put(f,other);
      seen.add(f.key);
    }
    for(const [key,f] of matching)if(!seen.has(key))put(null,f);
    if(friend){
      if(theirs.length)supports[id]=dressed(friend,theirs[0].battleForm);
      else delete supports[id];
    }
    if(rows.length)byId.set(id,rows);
    if(ours&&!mine.length && (scope.has(id)||s.battleForms?.['o'+id]!=null || s.forms?.[id]!=null))
      throw Error('从者 '+(data.servants.find(v=>v.id===real)?.cn??real)+' 的战斗外观与再临阶段、已允许灵衣或羁绊形态不符，请检查外观设置。');
    if(friend&&!theirs.length && s.battleForms?.['s'+real]!=null)
      throw Error('助战 '+(data.servants.find(v=>v.id===real)?.cn??real)+' 的指定战斗外观未开放，请检查助战再临或允许的灵衣。');
  }

  const get=t=>byToken.get(t);
  const owner=t=>get(t)?.id??t;
  const identity=t=>realOf(owner(t));
  function choice(tokens) {
    return tokens.some(t=>get(t)?.manual||(byId.get(owner(t))?.length??0)>1||(!get(t)?.mine&&!isSupportEntity(owner(t))))
      ? tokens.map(t=>get(t).shape) : undefined;
  }
  function allowed(tokens,scope) {
    const people=tokens.map(get);
    const forced=people.filter(p=>!p.mine);
    if(forced.length>1 || (forced.length && scope==='back'))return false;
    if(scope==='front'&&!people.some(p=>p.friend))return false;
    return new Set(people.map(p=>splitGuests?p.id:realOf(p.id))).size===tokens.length;
  }
  // 旧备选兼容默认外观；带外观的记录必须逐人匹配本轮允许的分支。
  function restore(group,choices) {
    if(choices!=null&&(!Array.isArray(choices)||choices.length!==group.length))throw Error('这条记录的出击形态不完整，请重新计算。');
    return group.map((id,i)=>{
      const list=byId.get(id);
      const r=choices==null?list?.[0]:list?.find(x=>equal(x.shape,choices[i]));
      if(!r)throw Error('这条记录的出击形态与本轮设置不符，请重新计算。');
      return r.token;
    });
  }
  function manualForm(id,m,fallback) {
    const support=m.kind==='support'||m.support, real=realOf(id);
    const build=(support?originalSupport[id]:own.get(id))??fallback;
    if(!build)return null;
    const tag=(support?'s':'o')+real;
    const pin=s.battleForms?.[tag]??(s.actualAppearance?build.limitCount??4:build.battleForm);
    if(m.battleForm!=null&&pin!=null&&m.battleForm!==pin)return null;
    const opt=m.battleForm==null?s:{...s,battleForms:{...s.battleForms,[tag]:m.battleForm}};
    return options(real,build,opt,support).find(x=>support||!scope.has(id)||x.form===scope.get(id))??null;
  }
  // 仅在显式手选了与代表外观等价的另一件外观时，保留真实编号。不要把它加入主搜索名单。
  const aliases=new Map();
  function combinations(group,party) {
    let rows=[[]];
    for(const [i,id] of group.entries()){
      const m=party[i], support=m.kind==='support'||m.support;
      let list=(byId.get(id)??[]).filter(r=>{
        const look=support?r.shape.support:r.shape.own;
        return look!=null&&(m.battleForm==null||m.battleForm===look);
      });
      if(m.battleForm!=null&&!list.length){
        const exact=manualForm(id,m);
        if(!exact)return [];
        const look=exact.battleForm,key=id+'/'+(support?'s':'o')+'/'+look;
        if(!aliases.has(key)){
          const token=extra++, shape={own:support?null:look,support:support?look:null};
          const row={id,token,shape,manual:true,mine:dressed(own.get(id),shape.own),friend:dressed(originalSupport[id],shape.support)};
          byToken.set(token,row);aliases.set(key,row);
        }
        list=[aliases.get(key)];
      }
      rows=rows.flatMap(row=>list.map(r=>[...row,r.token]));
    }
    return rows;
  }
  return {get,owner,identity,choice,allowed,restore,combinations,manualForm,tokens:[...byToken.keys()]};
}
