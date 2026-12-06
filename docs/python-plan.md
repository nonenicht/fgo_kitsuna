# Python 版规划（只是规划，还没开始写）

用户 2026-12-06 的要求：先把 Python 版的全部规划写成文档，Python 本身之后再看情况做。

## 1. 目标

- 用 Python 实现和网页版**完全相同**的计算：同样的数据、同样的规则、同样的最优结果（包括并列方案的合并方式和等价从者列表）。
- 和现有的网页版、Windows 客户端放在同一个仓库里，三者共用一份数据（GitHub Pages 上的 `data/data.json`），各自都能独立使用。
- 不改动现有的 JavaScript 代码。两边的结果用自动测试对拍，保证一致。

## 2. 形式（需要用户最后确认）

建议做成 **命令行 + 库**：

- 安装：`pip install "git+https://github.com/nonenicht/fgo_kitsuna#subdirectory=python"`。
- 命令行：读网页版“备份”页导出的设置（JSON），算出前 N 套方案，在终端里显示：

  ```
  fgo-kitsuna calc --settings my-settings.json --quest 93040101 --top 5
  fgo-kitsuna search 凍土の試練            # 按日文/中文关键词找关卡
  fgo-kitsuna data update                  # 下载最新数据到本机缓存
  ```

- 库：`from fgo_kitsuna import load_data, build_input, optimize`，方便在别的 Python 程序里调用，返回值和网页版的 JSON 结构一样。

另外两个选项（用户已经看到）：带图形界面的桌面程序（工作量大很多，界面要重新做一遍）；只做库。

## 3. 目录结构

```
python/
  pyproject.toml            包信息；命令行入口 fgo-kitsuna
  README.md
  src/fgo_kitsuna/
    __init__.py
    data.py                 下载/缓存 data.json（GitHub Pages），版本比较
    bond.py                 结算公式、礼装效果、独立求值器    ← src/core/bond.js
    quest.py                编成限制简表、阶段                 ← src/core/quest.js
    search.py               关卡关键词搜索（日简归一）         ← src/core/search.js
    inputs.py               设置 + 数据 → 计算输入              ← src/core/input.js
    optimizer.py            分支定界优化器                     ← src/core/optimizer.js
    cli.py                  命令行
  tests/
    brute.py                暴力穷举                           ← tests/brute.js
    gen.py                  随机用例（和 JS 版同一个随机数算法，同一个种子生成同一个用例）
    test_optimizer.py       与暴力穷举对拍
    test_cross_js.py        与 JS 版结果对拍（读取 JS 生成的标准答案）
    fixtures/               JS 版跑出来的标准答案（真实数据 + 随机用例）
```

数据生成脚本 `scripts/build-data.mjs` 不移植：数据由 GitHub Actions 每天生成一份，Python 版直接下载用。

## 4. 移植要点

现有 JavaScript 核心代码约 1300 行（`src/core/`），逐个函数对应移植，保持函数名和结构一致，方便以后两边一起改。

| 部分 | 注意事项 |
| --- | --- |
| 整数与取整 | 公式全是整数运算（千分之一），用 Python 的 `int` 和 `//`；JS 里的 `Math.floor` 对负数不会出现，行为一致 |
| 位掩码 | 条件命中用整数位掩码（最多 30 个条件），Python 直接用 `int` |
| 排序稳定性 | 并列方案的先后顺序要和 JS 一样：两边都用稳定排序、同样的比较键 |
| 浮点数 | 上界估计里用到浮点（拉格朗日松弛）。只影响剪枝，不影响结果；但为了和 JS 搜索路径一致，写法保持相同 |
| 随机用例 | 测试用的伪随机数生成器照抄 JS 版（同一种子 → 同一用例），这样两边可以直接对比 |
| 关卡搜索 | 用 `unicodedata.normalize('NFKC')` 对应 JS 的 `normalize('NFKC')`，日简对照表来自数据 |
| 编成限制 | 预先取到的在数据里；没有的由 Python 版向 Atlas API 现取（`/nice/JP/quest/{id}/{phase}`），本机缓存 |

## 5. 速度

同样的算法，纯 Python 估计比浏览器里的 JavaScript 慢 20–50 倍：网页版 1 秒左右的计算，Python 可能要半分钟到一分钟；最难的情况（cost 很低、绊15从者很多）网页版要几秒，Python 可能要几分钟。可选的提速办法，按需要逐步做：

1. 先做纯 Python，保证正确，测量真实耗时。
2. 热点（上界计算、叶子精确计算）用 `numba` 或 Cython 加速（可选依赖，没装就用纯 Python）。
3. 推荐用 PyPy 运行（不用改代码，通常快 3–5 倍）。
4. 加时间上限参数，超时返回当前最好结果并标明“可能不是最优”（网页版已有这个机制）。

## 6. 测试和保证一致

- **对拍暴力穷举**：移植 `tests/brute.js`，随机小用例上最优值必须和穷举一致，每套结果必须能被独立求值器复算出同样分数，等价从者换上去分数不变（和 JS 版同样的三条检查）。
- **对拍 JS 版**：用 Node 脚本对一批真实设置（白纸化地球、冠位战、带各种编成限制的关卡、特定从者模式、绊15）跑 JS 版，把结果存成标准答案；Python 版必须逐项一致（分数、方案数、每格的从者和礼装、等价列表）。
- GitHub Actions 加一个工作流：每次推送时跑 Python 测试（Python 3.10–3.13）。

## 7. 发布

- 先只支持从 GitHub 安装（不需要 PyPI 账号）。
- 如果以后要 `pip install fgo-kitsuna` 直接装，需要用户注册 PyPI 账号并在 GitHub 里配置发布凭据，再加一个发布工作流。
- 版本号和网页版 `package.json` 保持一致。

## 8. 工作量估计和顺序

1. `bond.py`、`quest.py`、`search.py`、`inputs.py`（简单，直接对应）。
2. `optimizer.py`（最主要的部分，约 860 行 JS）。
3. 测试：暴力穷举对拍 + JS 标准答案对拍。
4. `data.py`、`cli.py`、打包、README。
5. 测速，按需要加速。

## 9. 动手前要用户确认的事

1. 形式：命令行 + 库（建议），还是图形界面，还是只要库。
2. 最低支持的 Python 版本（建议 3.10）。
3. 是否要发布到 PyPI。
4. 命令行输出是否需要中文以外的语言。
5. 速度上能接受多久（决定是否一开始就做 numba 加速）。
