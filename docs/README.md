# Kitsuna 文档

**当前版本 v2.1.2**（2026-12-25）。各版本的更新见[项目首页的更新记录](../README.md#更新记录)。本次调整见[三面战斗榜的排序与剪枝](mathematics.md)。另见[活动周回规划](activity-planner.md)、[数据更新与旧版补丁](data-updates.md)和[备选榜分批核验](manual-effects.md)。

普通多面本先读[为什么换算法：首解、搜索顺序与最优性](math-multi-wave-history.md)，再看[实战计算流程（架构第 22 节）](ARCHITECTURE.md)和[指令卡覆盖、减冷却与降配](coverage-cards-v2.md)。完整数学目录见[配队搜索的数学原理与实现](mathematics.md)。

### 多面本历史资料

以下按旧方案的演变顺序列出，供查阅当时的推导和实验。

1. [三人分批、简化证明与手动复核](math-batch.md)、[简明打法的复核与最优性](math-simple.md)
2. [review.7 之后的多面搜索](math-review7-update.md)、[review.8 后的多面实战调度](math-review8-update.md)、[跨回合规划](math-temporal.md)
3. [分层试跑、集中复核和三人组诊断](adaptive-depth.md)
4. [单怪普通卡清面、主力提名和覆盖证明](math-card-waves.md)、[次数效果表](card-count-table.md)
5. [榜首剪枝、复核奖励、续算与普通卡预筛](math-search-feedback.md)（2026-12-09）
6. 其他：[桌面版资源估计与最优性边界](math-search-resources.md)、[精确搜索的未决分支](math-proof-recovery.md)、[review.6 数学说明](math-review6.md)

第 2、3 篇讲的旧搜索多面调度在 2026-12-11 删掉了（旧搜索现在只管冠位战和单面本），只供追溯。

[design-card-waves.md](design-card-waves.md) 是只出卡面的早期草案，已由第 4、5 篇取代，只供追溯。

[返回项目](../README.md) · [下载最新版](https://github.com/nonenicht/fgo_kitsuna/releases/latest) · [旧版本归档](archive/README.md)

## 使用与验收

- [桌面版实战计算和结果解读](solver-hands.md)
- [培养、纹章和最低配置](training.md)
- [活动点数](event-points.md)和[关卡数据范围](../engine/tool/coverage.md)
- [V7 需求](FGO_Kitsuna_Solver_Spec_v7.md)、[实现对照](V7-implementation.md)和[人工验收](V7-acceptance.md)。后续确认的规则见[项目规范](../SPEC.md)。

## 数学与实现

- [联合搜索、名次、差距和最优性](mathematics.md)
- [羁绊计分、上界和剪枝反例](math-bond.md)
- [手牌概率、动态策略和伤害上界](math-hands.md)
- [程序结构](ARCHITECTURE.md)和[更新记录](../README.md#更新记录)

## 旧版本

[按发布版本查看历史文档、当时的源码和安装包](archive/README.md)。旧测速与旧需求仅供追溯。
