// 引擎固定测试：逐个跑 test/cases/*.json 里的验证请求，和预期结果比较。
// 用法（在 engine 目录）：node tool/regress.mjs [名字里包含的文字]
// 环境变量：KITSUNA_DATA（chaldea-data/dist 目录）、KITSUNA_CACHE（缓存目录）、DART（dart 可执行文件）、
//           KITSUNA_ENGINE（编译好的引擎 exe，可选）。
// 每个用例：{ name, source, expect: { status, kind?, noWarnings?, warningsAtLeast? }, request: {...} }
// 注意：dart run 不能同时跑两个（会抢着编译，没有输出就退出），这里一个一个跑。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const here = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const dataDir = process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist';
const cacheDir = process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache';
const dart = process.env.DART ?? 'D:/dev/flutter/bin/cache/dart-sdk/bin/dart.exe';
const filter = process.argv[2] ?? '';
const casesDir = join(here, 'test', 'cases');
const tmp = mkdtempSync(join(tmpdir(), 'kitsuna-regress-'));

let failed = 0;
for (const file of readdirSync(casesDir).filter((f) => f.endsWith('.json') && f.includes(filter))) {
  const c = JSON.parse(readFileSync(join(casesDir, file), 'utf8'));
  const reqFile = join(tmp, file);
  writeFileSync(reqFile, JSON.stringify({ ...c.request, dataDir, cacheDir }));
  let out;
  try {
    // KITSUNA_ENGINE：编译好的引擎 exe（dart compile exe bin/kitsuna_engine.dart）。不设就用 dart run（总是最新代码）。
    const exe = process.env.KITSUNA_ENGINE;
    const text = execFileSync(exe ?? dart, exe ? [reqFile] : ['run', 'bin/kitsuna_engine.dart', reqFile], {
      cwd: here,
      encoding: 'utf8',
      maxBuffer: 64 << 20,
      env: { ...process.env, PUB_CACHE: process.env.PUB_CACHE ?? 'D:/dev/pub-cache' },
    });
    out = JSON.parse(text);
  } catch (e) {
    out = { ok: false, error: String(e.stdout || e.message).slice(0, 500) };
  }
  const problems = [];
  const e = c.expect;
  if (!out.ok) problems.push(`引擎出错：${out.error}`);
  if (e.status && out.status !== e.status) problems.push(`status 应为 ${e.status}，实际 ${out.status}`);
  if (e.kind && out.kind !== e.kind) problems.push(`kind 应为 ${e.kind}，实际 ${out.kind}`);
  const warnings = out.warnings ?? [];
  if (e.noWarnings && warnings.length) problems.push(`不应有警告：${warnings.join('；')}`);
  if (e.warningsAtLeast && warnings.length < e.warningsAtLeast) problems.push(`警告应至少 ${e.warningsAtLeast} 条，实际 ${warnings.length}`);
  const info = `${out.status ?? '-'}，${out.simulations ?? '-'} 次模拟，${out.ms ?? '-'} ms`;
  if (problems.length) {
    failed++;
    console.log(`✗ ${file}（${info}）\n    ${c.name}\n    ${problems.join('\n    ')}`);
  } else {
    console.log(`✓ ${file}（${info}）`);
  }
}
console.log(failed ? `${failed} 个用例失败` : '全部通过');
process.exit(failed ? 1 : 0);
