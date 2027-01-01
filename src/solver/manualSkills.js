// 只在打开简易计算器和核验指定打法时读取。跟着本机引擎的数据更新，旧网页数据也可用。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { openingNp } from './openingNp.js';

let last;
export function manualSkills(dir) {
  if (!dir) return {};
  const files = readdirSync(dir).filter(n => /^servants(?:\.\d+)?\.json$/.test(n)).sort();
  if (!files.length) return {};
  const branches = ['baseSkills.json','baseFunctions.json','baseTds.json'].filter(f=>existsSync(join(dir,f)));
  files.push('constData.json');
  const stamp = JSON.stringify([...files,...branches].map(n => {
    const path = join(dir,n), st = statSync(path);
    return [path,st.size,st.mtimeMs];
  }));
  if (last?.stamp === stamp) return last.table;
  const load = name => JSON.parse(readFileSync(join(dir,name),'utf8'));
  const hides = load(files.pop()).svtLimitHides ?? {};
  // 从同一包里的分支和效果读取。旧包缺少技能图时仍能读解锁再临。
  const mechanics = new Map();
  const tds = new Map(),skillsById = new Map();
  if (branches.includes('baseSkills.json')&&branches.includes('baseFunctions.json')) {
    const functions = new Map(Object.values(load('baseFunctions.json')).map(f=>[f.funcId,f]));
    // 真实按钮顺序由 tdTypeChangeIDs 指定。单体和全体也可能是同一种卡色。
    if(branches.includes('baseTds.json'))for (const t of Object.values(load('baseTds.json'))) {
      const hit=t.functions?.map(f=>functions.get(f.funcId)).find(f=>f?.funcType?.startsWith('damageNp'));
      const range=hit?['enemyAll','enemyFull','enemyRange'].includes(hit.funcTargetType)?'全体':'单体':'辅助';
      tds.set(t.id,{card:+t.card,range,ids:t.script?.tdTypeChangeIDs,exclude:t.script?.excludeTdChangeTypes});
    }
    for (const s of Object.values(load('baseSkills.json'))) {
      skillsById.set(s.id,s);
      const fx=s.functions??[],changes=fx.flatMap(f=>(functions.get(f.funcId)?.buffs??[])
        .filter(b=>b.type.startsWith('tdTypeChange')).map(b=>({type:b.type,turn:f.svals?.[0]?.Turn??1,button:f.svals?.[0]?.ActSelectIndex})));
      const direct=changes.find(x=>x.type==='tdTypeChange');
      const btn=s.script?.SelectAddInfo?.[0]?.btn;
      if(direct)mechanics.set(s.id,{tdSelect:true,turn:direct.turn});
      else if(btn?.length)mechanics.set(s.id,{buttons:btn.map((v,i)=>{
        const change=changes.find(x=>x.button===i);
        return {name:v.name,idx:['','tdTypeChangeArts','tdTypeChangeBuster','tdTypeChangeQuick'].indexOf(change?.type),turn:change?.turn};
      })});
      if (s.script?.condBranchSkillInfo?.some(b=>b.condType==='condType3')) {
        mechanics.set(s.id,{targetNp:true});
      }
      // 仅预览技能中明确指定的直接变身。条件、概率与战斗点数变化仍由战斗引擎核验。
      const change=fx.find(f=>functions.get(f.funcId)?.funcType==='transformServant'&&
        functions.get(f.funcId)?.funcTargetType==='self')?.svals?.[0];
      if(change?.Value&&change.SetLimitCount!=null&&change.UseUserSpecifiedLimitCount!==1&&
          change.ActSelectIndex==null&&!mechanics.has(s.id))
        mechanics.set(s.id,{transform:{id:change.Value,form:change.SetLimitCount}});
      const fs=s.functions??[];
      if (fs.some(f=>functions.get(f.funcId)?.buffs?.some(b=>b.type==='bufftype252'))) {
        const loss=fs.find(f=>functions.get(f.funcId)?.funcType==='lossNp'&&functions.get(f.funcId)?.funcTargetType==='self');
        const cost=loss?.svals?.[0]?.Value;
        const lock=fs.some(f=>functions.get(f.funcId)?.buffs?.some(b=>b.type==='limitMaxNp')&&f.svals?.[0]?.Value===0);
        const share=fs.find(f=>functions.get(f.funcId)?.funcType==='gainNp'&&functions.get(f.funcId)?.funcTargetType==='ptOther');
        mechanics.set(s.id,{zeroNp:true,lock,...(Number.isFinite(cost)&&loss.svals.every(v=>(v.Value??cost)===cost)&&{cost:cost/100}),
          ...(share?.svals?.length&&{share:share.svals.map(v=>(v.Value??share.svals[0].Value)/100)})});
      }
    }
  }
  const table = {};
  for (const file of files) for (const sv of Object.values(load(file))) {
    if (!sv.skills?.length) continue;
    const seen = new Set();
    const skills = sv.skills.filter(s => {
      const key = s.num + '/' + s.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const hidden=[...hides[-1]??[],...hides[sv.id]??[]];
    const rules = hidden.filter(h => h.activeSkills);
    // 与 Laplace 先取当前外观显示的技能、再按实际再临筛选的顺序一致。
    const needs = look => [1,2,3].map(slot => {
      const list = skills.filter(s => s.num === slot && !rules.some(h =>
        (h.limits?.includes(-1) || h.limits?.includes(look)) && h.activeSkills[slot]?.includes(s.id)));
      return list.length ? Math.min(...list.map(s => s.condLimitCount ?? 0)) : null;
    });
    const common = needs(null), forms = {};
    for (const look of new Set(rules.flatMap(r => r.limits ?? []))) if (look >= 0) {
      const v = needs(look);
      if (v.some((n,i) => n !== common[i])) forms[look] = v;
    }
    const view=look=>{
      const current=hidden.filter(h=>h.limits?.includes(-1)||h.limits?.includes(look));
      const base=tds.get(openingNp(sv,current)?.id);
      const options=base?.ids?.map((id,i)=>({idx:i+1,card:tds.get(id)?.card,range:tds.get(id)?.range}));
      const special={};
      for(const slot of [1,2,3]){
        const s=skills.filter(x=>x.num===slot&&!current.some(h=>h.activeSkills?.[slot]?.includes(x.id)))
          .sort((a,b)=>(a.priority??0)-(b.priority??0)).at(-1);
        const effect=mechanics.get(s?.id);
        if(!effect)continue;
        if(effect.targetNp){
          const copy=skillsById.get(s.id)?.script?.condBranchSkillInfo?.map(b=>mechanics.get(b.skillId)).find(e=>e?.tdSelect);
          if(copy)special[slot-1]={...effect,turn:copy.turn};
        }else if(effect.tdSelect){
          special[slot-1]={...effect,options:options?.filter(o=>o.card&&!base.exclude?.includes(o.idx))};
        }else if(effect.buttons){
          special[slot-1]={buttons:effect.buttons.map(b=>({...b,...options?.[b.idx-1]}))};
        }else special[slot-1]=effect;
      }
      return {...(base?.card&&{np:{card:base.card,range:base.range}}),
        ...(Object.keys(special).length&&{special})};
    };
    const standard=view(4),views={};
    for(const look of new Set(hidden.flatMap(h=>h.limits??[])))if(look>=0&&look!==4){
      const other=view(look);
      if(JSON.stringify(other)!==JSON.stringify(standard))views[look]=other;
    }
    table[sv.id]={common,forms,change:!!sv.svtChange?.length,...standard,...(Object.keys(views).length&&{views})};
  }
  last = { stamp, table };
  return table;
}
