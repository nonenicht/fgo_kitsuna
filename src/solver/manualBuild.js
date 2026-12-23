// 手填的「养成再临」决定技能是否解锁。「开战形态」只决定当前能显示的版本。
export function manualSkillRules(table, id, raised, look) {
  const entry = table?.[id], gates = entry?.forms?.[look] ?? entry?.common;
  return [0,1,2].map(i => {
    if (!gates || !Number.isInteger(raised)) return '';
    const n = gates[i];
    // 能在战斗中更换技能组时，开战时看不见的技能仍可能在换形态后使用。
    if (n == null) return entry.change ? '' : '开战形态没有此技能';
    return n > raised ? '再临 '+n+' 解锁（当前 '+raised+'）' : '';
  });
}

export const memberLabel = (sv,id) => sv?.cn || sv?.mc || sv?.jp || '#'+id;
export const manualFields = {
  lv:[1,120,'等级'],limitCount:[0,4,'养成再临'],atkFou:[0,3500,'ATK 芙芙'],tdLv:[1,5,'宝具等级'],
  skillLvs:[1,10,'技能',3],appendLvs:[0,10,'追加',5],cardStrengthens:[0,500,'单卡强化',5],
};
export function editManualBuild(base, edit, disabled, label) {
  const copy = {...base};
  for (const [key,[lo,hi,name,count]] of Object.entries(manualFields)) {
    const v = edit[key];
    if (v == null && !(key==='skillLvs' && disabled.some(Boolean))) continue;
    if (count && v != null && (!Array.isArray(v) || v.length !== count))
      throw Error(label+'的'+name+'数量不对');
    const read = i => {
      if (key==='skillLvs' && disabled[i]) return 0;
      const n = count ? v?.[i] ?? base[key]?.[i] ?? lo : v;
      if (!Number.isInteger(n) || n<lo || n>hi || key==='cardStrengthens'&&n%20)
        throw Error(label+'的'+name+(count?' '+(i+1):'')+'请填 '+lo+' 到 '+hi+(key==='cardStrengthens'?'，每档 20':''));
      return n;
    };
    copy[key] = count ? Array.from({length:count},(_,i)=>read(i)) : read(0);
  }
  return copy;
}

// 培养上限是闭区间的上端。账号原有值、上限以及两者之间的宝具等级一视同仁。
export function manualBuildDifferences(team,caps,owned,labels,disabled) {
  const notes = [];
  team.forEach((m,i)=>{
    const cap=caps[i], have=owned[i];
    for(const [k,[minimum,,title,n]] of Object.entries(manualFields)) {
      for(let j=0;j<(n??1);j++) {
        if(k==='skillLvs'&&disabled[i][j])continue;
        const value=b=>n?b?.[k]?.[j]:b?.[k];
        const a=value(m), upper=value(cap)??(k==='limitCount'?4:minimum);
        if(a==null || a===upper)continue;
        const lower=have?(value(have)??(k==='limitCount'?4:minimum)):upper;
        if(a>=lower&&a<=upper)continue;
        const what=title+(n?' '+(j+1):'');
        const rule=have?(a<lower?'账号现有 '+lower:'本轮上限 '+upper):'本轮'+(m.support?'助战':'设定')+' '+upper;
        notes.push(labels[i]+' · '+what+'填了 '+a+'，'+rule+'。');
      }
    }
  });
  return notes;
}
