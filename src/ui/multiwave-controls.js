// 计算页在普通多面本（新实战计算）上的几处判断（SPEC 第 10 节 2026-12-11）。
// 用户：“只要你确定是完全在多面本上起不到作用的旧控件，在多面本上就都不需要它们的存在”。
// 这里只放纯函数，给 joint.jsx、training.jsx、borrow.jsx 用。

/**
 * 这关走新实战计算：普通本，面数不是 1。
 * 不知道几面的也算（和本机服务一样）；开算后发现是单面本会记下来，下次就按单面本显示。
 */
export const usesNewPractical = (quest, waves) => !!quest && quest.kind !== 'grand' && waves !== 1;

/**
 * 培养面板里新实战计算不读的上限：HP 芙芙。
 * 新算法每面一回合打完，HP 芙芙不培养，按账号现有（practicalSettings.js 的 benchBuild，用户 2026-12-10）。
 */
export const PRACTICAL_SKIP_LIMITS = Object.freeze(['hpFou']);
/** 这一行上限在这关显示不显示 */
export const limitShown = (key, multiWave) => !multiWave || !PRACTICAL_SKIP_LIMITS.includes(key);

/**
 * 开算时用的助战设置。新实战计算只读助战练度（defaults、overrides），不读助战礼装的候选名单（ces）：
 * 助战礼装由羁绊计算按“助战礼装”（A / B）挑。多面本上名单不显示，也不拿它查和编队锁定冲不冲突、不发给本机服务。
 */
export function supportProfileFor(profile, multiWave) {
  if (!multiWave || !profile?.ces) return profile ?? {};
  const { ces, ...rest } = profile;
  return rest;
}

/**
 * 点了停止以后的状态行（用户 2026-12-11：停止期间界面显示正在等什么）。
 * after：这条状态是点停止以后后台才发来的（例如在等引擎做完手上的请求）。
 */
export function stopStatus(message = '', after = false) {
  if (after && message) return '正在停止：' + message;
  return '正在停止并整理当前结果…' + (message ? '（停止前：' + message + '）' : '');
}

/**
 * 参考打法挡不挡开算：只在普通多面本、参考打法启用了时查（用户 2026-12-11：参考打法只填前排三人和礼装）。
 * check(reference)：referenceFront.js 的 referenceProblems，返回一条问题、问题列表或空。返回第一条问题，没有是 ''。
 */
export function referenceBlock({ multiWave, reference, check }) {
  if (!multiWave || !reference?.enabled) return '';
  let found;
  try { found = check(reference); } catch (e) { return '参考打法有问题：' + (e?.message ?? e); }
  const first = [found].flat().find(Boolean);
  if (!first) return '';
  return typeof first === 'string' ? first : String(first.message ?? first);
}
