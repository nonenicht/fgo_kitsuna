// Kitsuna 引擎工具：把 dart analyze 的错误归到“哪个类的哪个成员”，方便判断是不是界面代码。
// 用法：node tool/members.cjs <analyze 输出文件> [路径片段过滤]
const fs = require('fs');
const [report, filter = ''] = process.argv.slice(2);
const LIB = 'D:/fgo_kitsuna/engine/lib/';
const lines = fs.readFileSync(report, 'utf8').split(/\r?\n/).filter((l) => l.startsWith('ERROR'));
const byFile = {};
for (const l of lines) {
  const p = l.split('|');
  const file = p[3].replace(/\\\\/g, '/').replace(/\\/g, '/').replace(/.*engine\/lib\//, '');
  if (!file.includes(filter) || p[2] === 'URI_DOES_NOT_EXIST') continue;
  (byFile[file] ??= []).push({ line: +p[4], code: p[2], msg: p[7] });
}
for (const [file, errs] of Object.entries(byFile)) {
  const src = fs.readFileSync(LIB + file, 'utf8').split(/\r?\n/);
  const groups = {};
  for (const e of errs) {
    let cls = '(top)', mem = '(top)';
    for (let i = e.line - 1; i >= 0; i--) {
      const s = src[i];
      if (mem === '(top)' && /^ {2}(?![ /])\S/.test(s)) {
        const m = s.match(/\bget\s+(\w+)|(\w+)\s*(?:<[^>]*>)?\s*\(|(\w+)\s*[;=]/);
        if (m) mem = m[1] || m[2] || m[3];
      }
      const c = s.match(/^(?:abstract |sealed |final |base )?(?:class|extension|mixin|enum)\s+(\w+)/);
      if (c) { cls = c[1]; break; }
      const t = s.match(/^[A-Za-z_][\w<>?, ]*\s+(\w+)\s*[(<]/);
      if (t && mem === '(top)') { cls = '(top)'; mem = t[1]; break; }
    }
    const k = `${cls}.${mem}`;
    (groups[k] ??= new Set()).add(e.msg.replace(/^(Undefined (class|name|method|getter)|The (method|getter|function|name)) /, '').slice(0, 60));
  }
  console.log(`== ${file}`);
  for (const [k, msgs] of Object.entries(groups)) console.log(`  ${k.padEnd(40)} ${[...msgs].slice(0, 3).join(' | ')}`);
}
