import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// 只为本次备选的三个实际站位提取排序信息。分支、变身、条件是否真的生效仍由引擎判断。
export function readTeamEffects(dir, {BS, BF}, team) {
  const load=name=>JSON.parse(readFileSync(join(dir,name),'utf8'));
  const need=new Set(team.map(m=>m.svtId)), refs=new Map();
  for(const file of readdirSync(dir).filter(f=>/^servants(?:\.\d+)?\.json$/.test(f))){
    for(const s of load(file))if(need.has(s.id))refs.set(s.id,s);
    if(refs.size===need.size)break;
  }
  if(!refs.size)return [];
  const hides=readdirSync(dir).includes('constData.json')?load('constData.json').svtLimitHides??{}:{};
  const tds=new Map(load('baseTds.json').map(x=>[x.id,x]));
  function effects(base,level){
    if(!level)return [];
    return (base?.functions??[]).flatMap(x=>{
      const fn={...BF.get(x.funcId),...x};
      const sv={...x.svals?.[0],...x.svals?.[Math.min(level,x.svals.length)-1]};
      return (fn.buffs?.length?fn.buffs:[{type:fn.funcType}]).map(b=>({
        type:b.type,range:fn.funcTargetType,turn:sv.Turn,value:sv.Value??0,
        colors:(b.ckSelfIndv??[]).filter(t=>t.id>=4001&&t.id<=4004).map(t=>t.id-4000),
      }));
    });
  }
  return team.map(t=>{
    const s=refs.get(t.svtId);
    const look=t.battleForm??t.limitCount??4;
    const rules=[...(hides[-1]??[]),...(hides[t.svtId]??[])].filter(h=>h.limits?.includes(look)||h.limits?.includes(-1));
    const eligible=k=>(k.condLimitCount??0)<=(t.limitCount??4);
    const skills=[0,1,2].map(i=>{
      const choice=(s?.skills??[]).filter(k=>k.num===i+1&&eligible(k)&&!rules.some(r=>r.activeSkills?.[k.num]?.includes(k.id)))
        .sort((a,b)=>(b.priority??0)-(a.priority??0)||b.id-a.id)[0];
      return choice?effects(BS.get(choice.id)??choice,t.skillLvs?.[i]??10):[];
    });
    const options=(s?.noblePhantasms??[]).filter(n=>eligible(n)&&!rules.some(r=>r.tds?.includes(n.id)));
    const chosen=options.sort((a,b)=>(b.priority??0)-(a.priority??0)||b.id-a.id)[0];
    const np=tds.get(chosen?.id)??chosen;
    const blocks=options.some(n=>effects(tds.get(n.id)??n,t.tdLv??1)
      .some(e=>/^enemy/.test(e.range)&&['invincible','avoidance','specialInvincible'].includes(e.type)));
    return {skills,blocks,color:Number(np?.card)||0,area:np?.effectFlags?.includes('attackEnemyAll')};
  });
}
