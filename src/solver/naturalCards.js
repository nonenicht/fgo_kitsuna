// 自然发牌不能指定手里一定有哪张。普通卡分居宝具两侧时，默认允许
// 看手牌决定顺序。手动核验的其余宝具位置可勾选看牌，未勾选时仍须任意出都过。
export function canSelectPair(t) {
  return !t.autoLocked && !t.lockedColors?.length && t.pattern?.length === 3 &&
    t.pattern.filter(n => n === 0).length === 2;
}
export const selectPair = t => canSelectPair(t) && (t.selectPair ?? t.pattern[1] < 0);

// 战斗证明按原站位编码。输出给玩家的条件要和编队里的实际站位一致。
export function readPickRule(wave, pos = i => i) {
  const rule = wave?.pickRule;
  if (!rule) return {};
  const card = x => {
    const [i,c] = x.split('/');
    return { svt: pos(+i), color: +c };
  };
  if (rule.pairs?.length) return { pickRule: { pairs: rule.pairs.map(pair=>pair.map(card)) } };
  return { pickRule: { at: rule.at, except: rule.except.map(card),
    ...(rule.also?.length && { also: rule.also.map(pair => pair.map(card)) }) } };
}

export function pickText(rule, who = i => '前排 ' + (i + 1) + ' 号') {
  const face = c => who(c.svt) + '的' + ['','蓝','红','绿'][c.color] + '卡';
  if(rule.pairs?.length){
    // 前后两张普通卡仍要按方向取，不能交换强度或用同一张牌两次。
    const lines=new Map();
    for(const [a,b] of rule.pairs){
      const f=face(a);
      if(!lines.has(f))lines.set(f,new Set());
      lines.get(f).add(face(b));
    }
    const grouped=new Map();
    for(const [a,bs] of lines){
      const names=[...bs].sort().join('、');
      if(!grouped.has(names))grouped.set(names,[]);
      grouped.get(names).push(a);
    }
    return '宝具位置不变，按顺序选两张不同的普通卡。'+[...grouped].map(([to,from])=>from.join('、')+' → '+to).join('。')+'。';
  }
  const main = '第 ' + (rule.at + 1) + ' 张避开' + rule.except.map(face).join('、') + '，另一张普通卡任选。';
  const extra = rule.also?.map(pair => pair.map(face).join(' → ')).join(' 或 ');
  return main + (extra ? '也可按顺序选' + extra + '，宝具位置不变。' : '');
}
