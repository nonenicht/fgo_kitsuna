// 命令行导入账号：node scripts/import-account.mjs <抓到的文件> [--out 账号快照.json]
// 读抓取工具保存的文件（或游戏登录响应原文），用 public/data/data.json 整理成账号快照，打印摘要。
// 联合搜索（引擎）用 --out 写出的快照。
import { readFileSync, writeFileSync } from 'node:fs';
import { bond15Of, buildAccount, readLoginFile } from '../src/account/toplogin.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const outIdx = args.indexOf('--out');
const out = outIdx >= 0 ? args[outIdx + 1] : null;
if (!file) {
  console.log('用法：node scripts/import-account.mjs <抓到的文件> [--out 账号快照.json]');
  process.exit(1);
}
const data = JSON.parse(readFileSync(new URL('../public/data/data.json', import.meta.url), 'utf8'));
const acc = buildAccount(readLoginFile(readFileSync(file, 'utf8')), data);

const svts = Object.values(acc.servants);
const nameOf = (id) => {
  const sv = data.servants.find((x) => x.id === id);
  return sv ? (sv.cn ?? sv.jp) : String(id);
};
const b15 = Object.entries(acc.bond).filter(([id, b]) => acc.servants[id] && bond15Of(b));
console.log(`区服 ${acc.region}，抓取时间 ${acc.capturedAt}`);
console.log(`从者 ${svts.length} 骑（保管室 ${svts.filter((x) => x.inStorage).length}，有多份的 ${svts.filter((x) => x.copies > 1).length}）`);
console.log(`  120 级 ${svts.filter((x) => x.lv >= 120).length}，宝具 5 ${svts.filter((x) => x.tdLv >= 5).length}，技能全 10 ${svts.filter((x) => x.skillLvs.every((l) => l >= 10)).length}，芙芙 2000 ${svts.filter((x) => x.atkFou >= 2000).length}`);
console.log(`  绊15 ${b15.length} 骑（已到上限 ${b15.filter(([, b]) => bond15Of(b) === 1).length}）`);
const ces = Object.entries(acc.ces);
console.log(`礼装 ${ces.length} 种，共 ${ces.reduce((a, [, c]) => a + c.count, 0)} 张，满破 ${ces.filter(([, c]) => c.limitCount >= 4).length} 种；羁绊礼装 ${ces.filter(([id]) => data.ces.find((c) => c.id === +id)?.bond).length} 种`);
console.log(`魔术礼装 ${Object.keys(acc.mysticCodes).length} 件；技能盘 ${Object.keys(acc.classBoards).length} 个（${Object.entries(acc.classBoards).map(([id, b]) => `${id}:${b.enhanced.length}`).join(' ')}）`);
console.log(`冠位从者：${acc.grands.map((g) => `${g.key}${g.slot ? '#2' : ''} ${nameOf(g.svtId)}${g.bondCeNp50 ? '（NP50）' : ''}`).join('，') || '无'}`);
console.log(`冠位统计值（${acc.classStatsEstimated ? '估算' : '游戏数据'}）：${Object.entries(acc.classStats).map(([c, v]) => `${c}:[${Object.values(v).join(',')}]`).join(' ')}`);
if (acc.warnings.length) console.log(`警告：\n  ${acc.warnings.join('\n  ')}`);
console.log(`原始数据里的表（${acc.tableNames.length}）：${acc.tableNames.join(', ')}`);
if (out) {
  writeFileSync(out, JSON.stringify(acc));
  console.log(`已写出账号快照：${out}`);
}
