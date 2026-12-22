# 三个羁绊计算器的代码核对

2026-12-14。仅比较公开源码与本地实现，未对另外两个程序做同机同输入的耗时实验。

- [FGOBondApp 结算](https://github.com/NOBU1999/FGOBondApp/blob/d8ee981c38e3b8f284757a1e38e5aa2ca1246091/engine-ts/src/evaluate.ts#L42-L46)也分两次向下取整。它支持多种目标，值得参考。其[筛选评分](https://github.com/NOBU1999/FGOBondApp/blob/d8ee981c38e3b8f284757a1e38e5aa2ca1246091/engine-ts/src/search.ts#L1592-L1626)和[先截取前 N](https://github.com/NOBU1999/FGOBondApp/blob/d8ee981c38e3b8f284757a1e38e5aa2ca1246091/engine-ts/src/search.ts#L2807-L2811)存在取整前后次序不同的风险。例如两个后排的基础羁绊均为 1318，25% 与 65% 组合取整后共 3821，45% 与 45% 共 3822，取整前相同。这是数学上的边界例子，未在它的真实账号上复现。
- [fgo-calc 的费用动态规划](https://github.com/pikaball/fgo-calc/blob/f7fe30ef9dbd537056ed2d4af6b0d87bf8f3fabe/backend/internal/service/calculator.go#L944-L1079)适合费用受限的后排选人。其[说明](https://github.com/pikaball/fgo-calc/blob/f7fe30ef9dbd537056ed2d4af6b0d87bf8f3fabe/README.md#L46)明确暂不考虑前排额外加成。不能直接替代同时比较助战站位、活动加成与锁定形态的目标。值得借鉴的是[读取形态费用](https://github.com/pikaball/fgo-calc/blob/f7fe30ef9dbd537056ed2d4af6b0d87bf8f3fabe/data.py#L248-L260)。
- Kitsuna 原来沿用从者基础费用，导致高费灵衣可能被算成零。现按数据中的外观覆盖值计算，不用从者编号分支。玛修普通为 0，圣骑士系指定形态为 16。羁绊计算器将费用不同的形态作为互斥候选，保留原从者身份，用同一份额度和名次表。关卡限制、锁定条件、队伍求值和替代项都需使用对应形态。
- 保留现有求值器与分组剪枝。纯羁绊优化按所建模型及去重规则排序。超时、缺数据、礼装条件种类超过掩码上限等均不构成全局最优证明。战斗搜索也有独立的启发式限制。周回规划先最少次数，再提高同局数的整队累计羁绊。
