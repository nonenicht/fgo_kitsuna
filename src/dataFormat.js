// 长期兼容协议。应用发版、加可选字段或新增关卡都不改格式号；字段含义、必需字段和索引语义不得原地更改。
// 桌面版只接受和自己格式相同的新数据（SPEC 第 10 节 2026-12-07），避免旧程序读到新格式。
// 3：魔术礼装加了中文名 cn 和立绘 figure；礼装加了活动编号 ev、章节加了活动编号 ev（2026-12-07，都还没发布过，所以没再加 1）
// 4：关卡编成限制简表 r 加了面数 waves，用来定候选从者的默认（2026-12-11）
// 5：活动羁绊表及受活动限定再临影响的形态分组
// 6：同期羁绊活动的关卡范围、起止时间及同组取高信息
// 7：活动周回规划（兑换表、奖励档位、掉落统计和礼装/从者加成），再临与灵衣的独立 Cost
export const DATA_FORMAT = 7;
// 最早的 0.1 和 1.3.1 固定访问 data/。其他版本用与应用版本无关的稳定地址。
export const ROOT_FORMAT = 6;
export const PUBLISHED_FORMATS = Object.freeze([2, 3, 4, 5, ROOT_FORMAT, DATA_FORMAT]);
export function channel(format) {
  if (!PUBLISHED_FORMATS.includes(format)) throw Error('未知数据格式 ' + format);
  return format === ROOT_FORMAT ? '' : 'compat/' + format + '/';
}
