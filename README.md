# FGO 羁绊配队计算器（日服）

给定关卡和 cost 上限，算出羁绊收益最高的编队：上哪几骑从者、各带什么羁绊礼装、谁站前排、助战带什么礼装。
需求和全部规则见 [SPEC.md](SPEC.md)；程序结构和算法见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；每个版本的改动见 [CHANGELOG.md](CHANGELOG.md)；接手开发（人或 AI）先看 [AGENTS.md](AGENTS.md)。

- **网页版**：GitHub Pages，打开就是最新数据（每天自动更新一次）。
- **Windows 客户端**：免安装的单个 exe，启动时自动到 GitHub Pages 检查并下载新数据；程序本身有新版本时只提示，不自动更新。

## 使用

第一次用先做这几步，设置会长期保存在本机（浏览器 / 客户端各自一份，可在“备份”页导出导入）：

1. **从者 · 绊15**：默认所有从者都持有。去掉没有的；标出绊15从者（“已到上限”不再获得羁绊，只提供夢火 +25%；“仍可获得”的照常计算）。有灵基/灵衣形态差别的从者可以指定形态。
2. **礼装**：默认所有羁绊礼装都持有且满破，按实际情况修改。助战礼装选 B 时，在这里勾选好友能借到的。
3. **冠位从者**：每个冠位职阶指定一次，之后一直沿用，随时可改。
4. **候选从者**（可选）：缩小程序可以选的从者范围。

然后在“配队计算”里选关卡（必选）、按需锁定格子（指定从者、礼装或助战位）、选模式。

**选关卡**：白纸化地球和冠位战在下拉框里；其他关卡（数据里的全部关卡，包括主线、Free、活动、幕间，一次性的和已经关闭的也在）点“🔍 搜索全部关卡”输入关键词（日文、中文都可以，关卡名、章节/活动名、地点名、编号都能搜），或者点“浏览全部关卡”按章节找。多阶段的关卡可以选阶段。

**编成限制**：关卡的规矩（只能编入某些职阶/特性、某骑必须首发、助战必须在前排或只能选 NPC、己方从者最多几骑、必须编入冠位从者等）会先满足，再在剩下的空间里算羁绊；程序替你做的安排显示在结果上方。没见过的规矩会原样显示游戏里的说明，请自己注意。

**模式**：

- **全队模式**：全队羁绊总和最大。
- **特定从者模式**：先让目标从者羁绊最多，再让其余从者的总和最多。

### 结果里的“等价”

- 只换了效果完全相同的礼装，不算另一套方案，列在“可换成”里。鼠标移到礼装名上（手机上点一下）会显示礼装卡面。
- 命中的羁绊礼装完全相同、绊15状态相同的从者，对羁绊来说完全等价（**不看 cost**）。每个格子下面的“等价从者”列出了全部可以换上的从者和 cost，点一下就换上，羁绊不变；换上后整队 cost 超出上限的、已经在队里的不能点。“还原”回到程序给的编队。

## 计算规则

按 SPEC 第 4 节：

```
羁绊 = floor( floor( 基础 × (1 + 位置加成) ) × (1 + 百分比加成) ) + 固定值
位置加成：自己在前排 +20%；助战在前排时己方全体 +4%
百分比加成：羁绊礼装（满破值，助战位的午茶 ×3）+ 每骑绊15从者 +25%
茶壶 ×2 只影响显示
```

两次取整的位置和顺序、肖像 +50 加在百分比之后，已经和实测截图对上（SPEC 第 11 节）。
以下几点还没有用实际截图核对过，如果发现和游戏不一致，请提供结算截图：
多骑绊15的 +25% 是否直接相加、助战前排 +4% 的算法、
午茶助战 ×3、冠位报酬位能否放所有羁绊礼装、大流士肖像是否只对自己生效、仍可获得羁绊的绊15从者是否也给自己 +25%。

### 算法

精确求解，不是近似：先把效果相同的礼装、对羁绊等价的从者合并成类，再用分支定界搜索（拉格朗日松弛估上界、按绊15人数分情况、去掉被严格支配的从者），叶子上精确枚举礼装分配和站位。
`tests/` 里用暴力穷举对拍：随机小规模用例上，最优值必须和穷举一致，每套结果都要能被独立的求值器复算出同样的分数，列出的每骑等价从者换上去分数也必须不变。

## 数据

- 游戏数据：[Atlas Academy](https://atlasacademy.io/)（日服 export + 关卡 API）。羁绊礼装从礼装效果自动识别，并和 SPEC 第 5 节的清单核对。礼装卡面图片也来自 Atlas Academy。
- 关卡：全部关卡的基础羁绊用 Atlas 的关卡阶段搜索接口一次取完；编成限制只预先取现在能反复打的关卡，其余在界面里选中时现场向 Atlas 取。
- 中文名：[Chaldea](https://github.com/chaldea-center/chaldea) 的数据（从者名优先用 Mooncell 的条目名）。
- 关卡搜索的日文汉字 → 简体字对照：[OpenCC](https://github.com/BYVoid/OpenCC)（Apache-2.0）的字表。
- 生成脚本：`scripts/build-data.mjs`，输出 `public/data/data.json` 和 `version.json`（不进仓库，CI 每次重新生成）。

## 本地开发

需要 Node.js 20 以上。

```powershell
npm install
```

```powershell
npm run data
```

```powershell
npm run dev
```

- `npm run data -- --cache`：下载的原始数据缓存在 `.cache/`，反复调试时不用重下。
- `npm test`：对拍测试（默认 300 个随机用例，`$env:SEEDS=3000; npm test` 可以跑更多）。
- `node scripts/bench.mjs`：用真实数据测速度。

Windows 客户端（`src-tauri/`，Tauri v2）只在 GitHub Actions 里构建，本地不需要装 Rust。

Python 版还没有做，规划见 [docs/python-plan.md](docs/python-plan.md)。

## 部署到 GitHub

1. 登录并建仓库（仓库名 `fgo_kitsuna`）：

   ```powershell
   gh auth login
   ```

   ```powershell
   git init -b main; git add -A; git commit -m "初版"; gh repo create fgo_kitsuna --public --source . --push
   ```

2. 打开 GitHub Pages，来源选 GitHub Actions（网页上：Settings → Pages → Source → GitHub Actions），或者：

   ```powershell
   gh api -X POST "repos/{owner}/fgo_kitsuna/pages" -f build_type=workflow
   ```

3. 工作流：
   - `.github/workflows/pages.yml`：推送到 main、每天北京时间 04:00、或手动运行时，重新生成数据、跑测试、发布网页版。网址是 `https://<用户名>.github.io/fgo_kitsuna/`。
   - `.github/workflows/release.yml`：推送 `v` 开头的标签时构建 Windows exe 并发布到 Releases。发版前先把 `package.json` 的 `version` 改成和标签一致（客户端靠它判断有没有新版本）：

     ```powershell
     git tag v0.1.0; git push origin v0.1.0
     ```

注意：
- 仓库 60 天没有任何提交时，GitHub 会自动停用定时任务，需要到 Actions 页面重新启用。
- exe 需要 WebView2（Windows 11 自带；Windows 10 一般也已装好）。
