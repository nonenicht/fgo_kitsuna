// 核对引擎里改过的 Chaldea 原文件是否都记在 engine/UPSTREAM.md 里。
// 用法（在 engine/ 目录）：node tool/upstream-diff.mjs [Chaldea 目录，默认 D:/dev/chaldea]
// Chaldea 目录要停在 pubspec.yaml 写的来源版本。比较时忽略空白和换行符差异。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const engine = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const upstream = path.resolve(process.argv[2] ?? 'D:/dev/chaldea');
const DIRS = ['app', 'models', 'packages', 'utils', 'generated'];

const base = fs.readFileSync(path.join(engine, 'pubspec.yaml'), 'utf8').match(/chaldea-center\/chaldea ([0-9a-f]{40})/)?.[1];
if (!base) throw Error('pubspec.yaml 里找不到来源版本');
let head = null;
try { head = execFileSync('git', ['-C', upstream, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}
if (head !== base) console.log(`注意：${upstream} 停在 ${head ?? '（不是 git 目录）'}，来源版本是 ${base}。比较结果可能不准。`);

const walk = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]) : [];
const norm = (file) => fs.readFileSync(file, 'utf8').replace(/\s+/g, '');
const changed = [], added = [];
let removed = 0;
for (const d of DIRS) {
  const mine = walk(path.join(engine, 'lib', d)), theirs = new Set(walk(path.join(upstream, 'lib', d)).map((f) => path.relative(path.join(upstream, 'lib'), f)));
  for (const f of mine) {
    const rel = path.relative(path.join(engine, 'lib'), f);
    if (!theirs.has(rel)) added.push(rel);
    else if (norm(f) !== norm(path.join(upstream, 'lib', rel))) changed.push(rel);
    theirs.delete(rel);
  }
  removed += theirs.size;
}
const slash = (p) => 'lib/' + p.split(path.sep).join('/');
const listed = new Set([...fs.readFileSync(path.join(engine, 'UPSTREAM.md'), 'utf8').matchAll(/`(lib\/[^`]+\.dart)`/g)].map((m) => m[1]).filter((f) => DIRS.some((d) => f.startsWith(`lib/${d}/`))));
const actual = [...changed, ...added].map(slash);
const missing = actual.filter((f) => !listed.has(f));
const stale = [...listed].filter((f) => !actual.includes(f));
console.log(`和 Chaldea 不同：${changed.length} 个；Chaldea 没有、引擎新加：${added.length} 个；引擎删掉（界面代码）：${removed} 个。`);
for (const f of missing) console.log('没记在 UPSTREAM.md：' + f);
for (const f of stale) console.log('UPSTREAM.md 里有，但已经和 Chaldea 一样或不存在：' + f);
if (missing.length) { console.log('请在 engine/UPSTREAM.md 补上改动原因。'); process.exit(1); }
console.log(stale.length ? '清单里有多余的条目，请删掉。' : '清单和实际一致。');
