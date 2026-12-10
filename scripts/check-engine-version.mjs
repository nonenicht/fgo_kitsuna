// 每天生成数据时检查：Chaldea 数据要求的程序版本（version.json 的 minimalApp）是否超过本引擎
// （engine/lib/packages/app_info.dart，和打包脚本读法一样）。超过时桌面版会暂停切换数据、提示要新版客户端，
// 需要按 engine/UPSTREAM.md 升级引擎。在 GitHub Actions 里运行时开一个提醒（同名提醒还开着就不重复开）。
// 只提醒，不影响网页数据发布，出错也不让任务失败。用法：node scripts/check-engine-version.mjs <引擎数据目录>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { compareVersion } from './client/data-sync.mjs';

const dir = process.argv[2] ?? '.cache/engine-data';
try {
  const need = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8')).minimalApp;
  const appInfo = fs.readFileSync(new URL('../engine/lib/packages/app_info.dart', import.meta.url), 'utf8');
  const have = /versionString\s*=>\s*'([\d.]+)'/.exec(appInfo)?.[1];
  if (!need || !have) throw Error('读不到版本号');
  if (compareVersion(need, have) <= 0) {
    console.log(`引擎版本够用：Chaldea 数据要求 ${need}，引擎 ${have}`);
  } else {
    const title = `需要升级战斗引擎：Chaldea 数据要求程序 ${need}，引擎只到 ${have}`;
    console.log(title);
    if (process.env.GITHUB_ACTIONS && process.env.GH_TOKEN) {
      const open = execFileSync('gh', ['issue', 'list', '--state', 'open', '--search', `${title} in:title`, '--json', 'title'], { encoding: 'utf8' });
      if (JSON.parse(open).some((x) => x.title === title)) console.log('同名提醒已开着，不重复开');
      else execFileSync('gh', ['issue', 'create', '--title', title, '--body',
        '每日数据检查发现 Chaldea 新数据要求的程序版本高于本引擎。桌面版会暂停切换数据并提示需要新版客户端，网页数据照常更新。\n\n' +
        '升级步骤见 engine/UPSTREAM.md：换入新版 Chaldea 的 Laplace 代码，按清单重新加上本地改动，跑 tool/upstream-diff.mjs 和全部回归后发新版。'], { stdio: 'inherit' });
    }
  }
} catch (e) {
  console.log('检查引擎版本出错（不影响发布）：' + e.message);
}
