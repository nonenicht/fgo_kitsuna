// 只在打开简易计算器和核验指定打法时读取。跟着本机引擎的数据更新，旧网页数据也可用。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

let last;
export function manualSkills(dir) {
  if (!dir) return {};
  const files = readdirSync(dir).filter(n => /^servants(?:\.\d+)?\.json$/.test(n)).sort();
  if (!files.length) return {};
  files.push('constData.json');
  const stamp = JSON.stringify(files.map(n => {
    const path = join(dir,n), st = statSync(path);
    return [path,st.size,st.mtimeMs];
  }));
  if (last?.stamp === stamp) return last.table;
  const load = name => JSON.parse(readFileSync(join(dir,name),'utf8'));
  const hides = load(files.pop()).svtLimitHides ?? {};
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
    const rules = [...hides[-1] ?? [], ...hides[sv.id] ?? []].filter(h => h.activeSkills);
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
    table[sv.id] = { common, forms, change: !!sv.svtChange?.length };
  }
  last = { stamp, table };
  return table;
}
