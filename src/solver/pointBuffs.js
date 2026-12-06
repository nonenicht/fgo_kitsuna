import { pointCatalog } from './pointCatalog.js';

const byQuest=new Map(pointCatalog.flatMap(event=>event.quests.map(id=>[id,event])));
export const pointEvent=questId=>byQuest.get(questId)??null;
export const tierLabel=t=>[t.points.toLocaleString('zh-CN')+' 点',t.level?'Lv.'+t.level:'',t.name].filter(Boolean).join(' · ');

// The event may have several independent groups. Group zero is genuine,
// and the zero-point tier is distinct from deliberately selecting no buff.
export function normalizePointBuffs(value,questId){
  if(value===undefined)return {};
  if(!value||Array.isArray(value)||typeof value!=='object'||
    ![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw Error('活动点数应按组选择档次');
  const result={},event=pointEvent(questId);
  for(const [key,id] of Object.entries(value)){
    if(!event) throw Error('此关卡不属于可选点数加成的活动');
    const group=event.groups.find(g=>String(g.id)===key);
    if(!group) throw Error('该活动没有点数组 '+key);
    if(!Number.isSafeInteger(id)||!group.tiers.some(t=>t.id===id))
      throw Error('点数档次与当前活动或组别不符 · '+key);
    result[key]=id;
  }
  return result;
}

export function updateQuestPoints(saved,questId,group,tier){
  const all={...saved},next={...all[questId]};
  if(tier==null)delete next[group];else next[group]=tier;
  normalizePointBuffs(next,questId);
  if(Object.keys(next).length)all[questId]=next;
  else delete all[questId];
  return all;
}

export function describePoints(questId,selected={}){
  const event=pointEvent(questId);
  if(!event)return '';
  const rows=event.groups.flatMap(g=>{
    const t=g.tiers.find(x=>x.id===selected[g.id]);
    return t?[g.name+' · '+tierLabel(t)]:[];
  });
  return rows.length?rows.join('，'):'未选择点数加成';
}
