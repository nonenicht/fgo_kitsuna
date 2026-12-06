// 从 Chaldea 官方地址下载完整的数据 dist（战斗引擎用），并生成我们自己的清单 manifest.json。
// GitHub Actions 每天先跑这个，再用同一份数据生成网页数据（KITSUNA_DATA 指向这里），最后一起发布到 GitHub Pages。
// 用法：node scripts/fetch-engine-data.mjs <目标目录>
import fs from 'node:fs';
import path from 'node:path';
import { fetchChaldea } from './client/data-sync.mjs';

const dest = process.argv[2];
if (!dest) {
  console.error('用法：node scripts/fetch-engine-data.mjs <目标目录>');
  process.exit(1);
}
fs.rmSync(dest, { recursive: true, force: true });
const m = await fetchChaldea(path.resolve(dest));
const size = Object.values(m.files).reduce((s, f) => s + f.size, 0);
console.log(`Chaldea 数据 ${m.utc}（要求程序 ${m.minimalApp}）：${Object.keys(m.files).length} 个文件，${(size / 1048576).toFixed(1)} MB`);
