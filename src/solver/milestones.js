// 所有名次共用本榜初始第一名羁绊上界作为提示基准。精确证明仍比较各名次自己的上下界。
export function rankGap(lower, upper, reference) {
  const gap = upper - lower;
  return { upper, gap, proven: gap === 0, gapPercent: reference ? 100 * gap / reference : 0 };
}
