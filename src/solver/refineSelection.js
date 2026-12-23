// 自选名单按用户保存的值直接使用。只有自动模式与恢复默认使用这份名单。
export const defaultCodeIds=[110,120,190,170,330,40,410,100,240,260,340];

export function selectedCodeIds(catalog, choice) {
  const ids=choice?.mode==='custom' ? choice.ids ?? [] : defaultCodeIds;
  return [...new Set(ids.map(Number))].filter(id=>Object.hasOwn(catalog ?? {},id));
}

export function codeLevels(catalog, choice) {
  return Object.fromEntries(selectedCodeIds(catalog,choice).map(id=>[id,10]));
}

export function pinMatches(row,pins,except=-1){
  return pins.every((value,i)=>i===except || value==null || value===row.atk[i]);
}

// 同一账号下总 ATK 的差等于额外培养量的差。平局先保持用户正在看的其余配置，再按位置确定顺序。
export function cheapest(rows,pins,previous=[]){
  let best=null, least=Infinity, movement=Infinity;
  for(const row of rows){
    if(!pinMatches(row,pins))continue;
    const sum=row.atk.reduce((a,b)=>a+(b??0),0);
    const diff=row.atk.reduce((n,b,i)=>n+Math.abs((b??0)-(previous[i]??b??0)),0);
    if(sum<least || sum===least && (diff<movement || diff===movement && String(row.atk)<String(best.atk))){
      best=row;least=sum;movement=diff;
    }
  }
  return best;
}
