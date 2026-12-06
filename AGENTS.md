# 给 AI（和新加入的人）的工作守则

## 先读什么

1. [SPEC.md](SPEC.md)：需求和用户做过的**全部决定**。第 0 节是开发规则，第 4 节是结算规则，第 10 节是用户的回答和补充（按日期），第 11 节是还没实测的规则。
2. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)：程序结构、数据格式、算法、怎么扩展。
3. [CHANGELOG.md](CHANGELOG.md)：每个版本改了什么。

## 必须遵守

- **有任何不确定的地方先问用户，不要自己拿主意**（SPEC 0.1）。规则、游戏机制、界面行为都算。用户的回答记进 SPEC 第 10 节（写明日期，尽量保留原话）。
- SPEC 里“已确认”的需求不要擅自改。
- 改了 `src/core/`（尤其 `optimizer.js`、`bond.js`、`input.js`）之后：`npm test` 必须通过，改优化器后跑 `SEEDS=3000 npm test`（PowerShell：`$env:SEEDS=3000; npm test`）。新约束要同时加进求值器 `evaluateLayout`、暴力穷举 `tests/brute.js` 和随机用例 `tests/gen.js`。
- 优化器求的是**精确最优**：上界必须真的是上界，剪枝和去重不能丢掉最优解。
- 用户实测数据（结算截图）和程序不一致时，先用实测数据反推（逐骑反算百分比和固定值），找到数据或规则上的原因再改，并把依据写进 SPEC。
- 界面、注释、文档都用简体中文，句子要短、直白。
- 不要提交 `.claude/`、`public/data/`、`.cache/`（`.gitignore` 已经排除）。提交、推送、发版要用户同意。

## 常用命令

```
npm install
npm run data -- --cache     生成数据（--cache 用 .cache/ 里下载过的原始文件）
npm run dev                 本地开发（http://localhost:5173）
npm test                    测试
node scripts/bench.mjs      真实数据测速度
npx vite build              构建网页版
```

发版：见 docs/ARCHITECTURE.md 第 12 节（改 package.json / Cargo.toml 版本 → 更新 CHANGELOG → 推送 → 打 `v` 标签）。

## 容易踩的坑

- 在 Git Bash 里用 heredoc 生成 JS 代码时，`\\n`、`\\t` 之类会被吃掉一层反斜杠，生成的文件出现真正的换行导致语法错误。含反斜杠的代码用编辑工具或写进文件再运行。
- `src/ui/results.jsx` 的 `Plan` 里定义的小组件每次渲染都会重建，自己的 state 会丢；需要保留的状态放到 `Plan` 里。
- Preact 不会给后来插入的元素执行 `autoFocus`，要用 ref + `useEffect` 手动 `focus()`。
- Atlas 的特性列表不反映按再临改变的天地人属性（`ascensionAdd.attribute`），也不包含活动期间的特性（`traitAdd` 带 `eventId`）；两者在生成数据时分别处理（见 ARCHITECTURE 4.3）。
- 编成限制简表格式改了，要换 `src/data.js` 里的 `RESTR_KEY`，否则用户本机缓存的旧简表会被当成新的用。
