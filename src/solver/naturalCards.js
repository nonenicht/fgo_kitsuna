// 自然发牌不能指定手里一定有哪张。普通卡分居宝具两侧时，默认允许
// 看手牌决定顺序。其他位置和手动要求“随便出”的面保持原有标准。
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
  return { pickRule: { at: rule.at, except: rule.except.map(card),
    ...(rule.also?.length && { also: rule.also.map(pair => pair.map(card)) }) } };
}

export function pickText(rule, who = i => '前排 ' + (i + 1) + ' 号') {
  const face = c => who(c.svt) + '的' + ['','蓝','红','绿'][c.color] + '卡';
  const main = '第 ' + (rule.at + 1) + ' 张避开' + rule.except.map(face).join('、') + '，另一张普通卡任选。';
  const extra = rule.also?.map(pair => pair.map(face).join(' → ')).join(' 或 ');
  return main + (extra ? '也可按顺序选' + extra + '，宝具位置不变。' : '');
}
