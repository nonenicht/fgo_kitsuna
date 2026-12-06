// Atlas basic 批量结果曾把 Master EXP 重复放在 bond。这里只接受两种阶段详情。
function key(id,phase) {
  if(!Number.isSafeInteger(id) || id<=0 || !Number.isSafeInteger(phase) || phase<=0)
    throw Error('无效的关卡或阶段编号 '+id+'/'+phase);
  return id+'/'+phase;
}
function set(map,k,value) {
  if(!Number.isSafeInteger(value) || value<0) throw Error('阶段羁绊无效 '+k);
  if(map.has(k) && map.get(k)!==value)
    throw Error('阶段羁绊冲突 '+k+'，已有 '+map.get(k)+'，详情 '+value);
  map.set(k,value);
}

export function phaseBonds(rows) {
  const map=new Map();
  if(!rows.length) throw Error('没有 Chaldea questPhaseDetails');
  for(const row of rows) {
    // 精简导出省略零值。缺整条记录时必须另取详情。
    set(map,key(row.questId,row.phase),Object.hasOwn(row,'bond')?row.bond:0);
  }
  return map;
}

export function mergeNice(map,k,row) {
  if(key(row.id,row.phase)!==k) throw Error('Atlas 阶段详情编号不匹配 '+k);
  if(!Array.isArray(row.restrictions) || !Array.isArray(row.stages))
    throw Error('需要 Atlas nice 阶段详情 '+k);
  set(map,k,row.bond);
}

// 不完整关卡不能让前一阶段冒充最终阶段。
export function checkedPhases(q,map,missing) {
  const phases=q.phases.map(p=>[p,map.get(key(q.id,p))]);
  const unknown=phases.filter(([,bond])=>bond===undefined);
  if(unknown.length) {
    for(const [p] of unknown) missing.add(key(q.id,p));
    return null;
  }
  return phases.filter(([,bond])=>bond>0);
}
