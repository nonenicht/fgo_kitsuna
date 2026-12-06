// 表单允许暂时不完整的文本。开始计算前才转成引擎参数。
// 空白字段不传，单骑未改的字段沿用统一设置，统一设置留空则沿用预设。
const present = v => v != null && String(v).trim() !== '';
function integer(v, min, max, label) {
  if (!/^\d+$/.test(String(v).trim()) || !Number.isSafeInteger(+v) || +v < min || +v > max)
    throw Error(label + '须为 ' + min + ' 到 ' + max + ' 的整数');
  return +v;
}
function list(text, count, min, max, label) {
  const values = text.trim().split(/[\s,，/、]+/);
  if (count && values.length !== count) throw Error(label + '需填写 ' + count + ' 个数，用斜线分隔');
  return values.map(v => integer(v, min, max, label));
}
export function parseBuild(draft, grand) {
  const b = {};
  for (const [key, min, max, label] of [
    ['lv', 1, 120, '等级'], ['limitCount', 0, 4, '再临'], ['tdLv', 1, 5, '宝具'], ['atkFou', 0, 2000, '攻击芙芙'], ['hpFou', 0, 2000, '生命芙芙'],
  ]) if (present(draft[key])) b[key] = integer(draft[key], min, max, label);
  if (present(draft.skillLvs)) b.skillLvs = list(draft.skillLvs, 3, 1, 10, '技能');
  if (present(draft.appendLvs)) b.appendLvs = list(draft.appendLvs, 5, 0, 10, '附加技能');
  if(present(draft.cardStrengthens)){
    b.cardStrengthens=list(draft.cardStrengthens,5,0,500,'单卡 ATK');
    if(b.cardStrengthens.some(x=>x%20))throw Error('单卡 ATK 以 20 为单位');
  }
  if(present(draft.commandCodes))b.commandCodes=list(draft.commandCodes,5,0,Number.MAX_SAFE_INTEGER,'纹章 ID').map(x=>x||null);
  if (present(draft.ceLevels)) b.ceLevels = list(draft.ceLevels, grand ? 2 : 1, 1, 100, '助战礼装等级');
  if (draft.ceMlb) {
    if (!(grand ? /^[01]{2}$/ : /^[01]$/).test(draft.ceMlb)) throw Error('请检查助战礼装满破状态');
    b.ceMlb = [...draft.ceMlb].map(v => v === '1');
  }
  if (grand && draft.bondMode) b.bondMode = draft.bondMode;
  return b;
}

export function supportOptions(profile, grand, eligible, fixedCEs) {
  const locks = {};
  const pools = Array.from({ length: grand ? 2 : 1 }, (_, i) => {
    const ids = profile.ces?.[i];
    if (!ids?.length) return null;
    const fixed = fixedCEs?.[i];
    if (fixed !== undefined && fixed !== 'auto' && !ids.includes(fixed))
      throw Error('助战礼装第 ' + (i + 1) + ' 格的候选与六格编队锁定冲突');
    return [...ids];
  });
  if (pools.some(Boolean)) locks.supportCEs = pools;
  const common = parseBuild(profile.defaults ?? {}, grand);
  if (Object.keys(common).length) locks.supportDefaults = common;
  const overrides = {};
  for (const sv of eligible) {
    const draft = profile.overrides?.[sv.id];
    if (!draft) continue;
    try {
      const b = parseBuild(draft, grand);
      if (Object.keys(b).length) overrides[sv.id] = b;
    } catch (error) {
      throw Error((sv.mc ?? sv.cn ?? sv.jp ?? sv.id) + ' · ' + error.message);
    }
  }
  if (Object.keys(overrides).length) locks.supportOverrides = overrides;
  return locks;
}

