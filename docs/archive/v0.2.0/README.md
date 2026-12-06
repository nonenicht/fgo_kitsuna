# v0.2.0（旧版本）

> [!WARNING]
> 此版本已被后续版本替代。请从[最新版下载](https://github.com/nonenicht/fgo_kitsuna/releases/latest)获取修复。涉及多名同 Cost 绊 15 封顶从者的旧结果建议[重新计算](../../math-bond.md#真实关卡反例)。

首个集成战斗计算的 Windows 桌面版。

[当时的完整源码](https://github.com/nonenicht/fgo_kitsuna/tree/v0.2.0) · [原始发布和下载](https://github.com/nonenicht/fgo_kitsuna/releases/tag/v0.2.0) · [所有旧版本](../README.md) · [当前项目](../../../README.md)

## 本版收录的历史文档

- [V5 需求原文](FGO_Kitsuna_Solver_Spec_v5.md)
- [V5 可行性评估](solver-v5-assessment.md)
- [第一版联合搜索](solver-algorithm.md)
- [第二版联合搜索](solver-joint-v2.md)
- [早期手牌测速和计分更正](solver-hands-benchmark.md)
- [早期多面测速](wave-results.md)
- [早期架构第 17 至 19 节](architecture-history.md)

## 旧版开发记录（2026-12-06，早于桌面版发布）

2026-12-06，网页数据版本 `1c5b680d52df`，Windows 引擎 SHA256 为 `C5785C3ABD08C06BA2E4230193A957A486DBF61524920DAC0E1DA18230E91340`。已有页面请重启本机服务后刷新。

- 扩展随机对照运行设置 `SEEDS=3000`，当时 3156 项通过。后续默认套件 459 项通过，最后的场地提示调整后又单跑了 8 项相关用例。各次运行有重叠。构建、浏览器启动和本地账号操作检查通过。
- 剑冠 94145407 第 1 阶段，固定六槽、装备、外观、助战和魔术礼装，限当前配置全局第一名，得到 54610 并达到这个范围的上界。跨进程续算恢复 1 条结果、复用 40 条记录，路径重放成功。不能用这个数字推断解除锁定后的排名或用时。
- 默认敌方版本的 188 个有数据阶段均能离线加载。9 个阶段涉及需指定的场地进度。已知动态脚本、强制编成和缺失数据见[机制说明](../../../engine/tool/coverage.md)及[清单](../../V7-acceptance.md)。对于时点或特殊胜负仍不明确的脚本，需要可靠的逐步触发记录才能继续补齐，不能按普通清面规则推定结果。

正式验收由使用者按清单自行进行。
