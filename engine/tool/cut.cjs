// Kitsuna 引擎工具：从 Dart 源文件里删掉指定的顶层声明或类成员（用来去掉 Chaldea 源码里的界面代码）。
// 用法：
//   node tool/cut.cjs <文件> top:<名字>[,<名字>…]        删掉顶层的 class/extension/enum/mixin/函数
//   node tool/cut.cjs <文件> member:<类名>.<成员名>[,…]   删掉类（或扩展）里的方法/getter/字段
//   node tool/cut.cjs <文件> import:<片段>[,…]            删掉包含该片段的 import/export 行
// 被删的位置留一行注释“// Kitsuna 删除：…”，方便核对。按花括号配对，会跳过字符串和注释。
const fs = require('fs');

function scanEnd(src, start) {
  // 从 start 开始找声明结束：遇到最外层的 { … } 结束，或者深度为 0 的 ';'
  let i = start, depth = 0, sawBrace = false;
  const n = src.length;
  while (i < n) {
    const c = src[i], c2 = src.slice(i, i + 2), c3 = src.slice(i, i + 3);
    if (c2 === '//') { i = src.indexOf('\n', i); if (i < 0) return n; continue; }
    if (c2 === '/*') { i = src.indexOf('*/', i + 2) + 2; continue; }
    if (c === "'" || c === '"') {
      const raw = src[i - 1] === 'r';
      const q = c3 === c.repeat(3) ? c3 : c;
      i += q.length;
      while (i < n && src.slice(i, i + q.length) !== q) {
        if (!raw && src[i] === '\\') { i += 2; continue; }
        if (!raw && src[i] === '$' && src[i + 1] === '{') {
          // 字符串插值：跳过配对的花括号
          let d = 1; i += 2;
          while (i < n && d > 0) { if (src[i] === '{') d++; else if (src[i] === '}') d--; i++; }
          continue;
        }
        i++;
      }
      i += q.length;
      continue;
    }
    if (c === '{' || c === '(' || c === '[') { depth++; if (c === '{') sawBrace = true; }
    else if (c === '}' || c === ')' || c === ']') {
      depth--;
      if (depth === 0 && c === '}' && sawBrace) {
        // 方法体结束；但如果后面紧跟 ';'（比如 => {...};）也一起吃掉
        let j = i + 1; while (src[j] === ' ') j++;
        return src[j] === ';' ? j + 1 : i + 1;
      }
    } else if (c === ';' && depth === 0) return i + 1;
    else if (c === '=' && src[i + 1] === '>' && depth === 0) { sawBrace = false; i += 2; continue; }
    i++;
  }
  return n;
}

// 把起点往前扩到前面紧挨着的注释、注解行
function extendUp(src, lineStart) {
  let s = lineStart;
  while (s > 0) {
    const prevEnd = s - 1;
    const prevStart = src.lastIndexOf('\n', prevEnd - 1) + 1;
    const line = src.slice(prevStart, prevEnd).trim();
    if (line.startsWith('///') || line.startsWith('//') || line.startsWith('@')) s = prevStart; else break;
  }
  return s;
}

function removeRange(src, a, b, label) {
  let end = b;
  if (src[end] === '\r') end++;
  if (src[end] === '\n') end++;
  const indent = src.slice(a).match(/^[ \t]*/)[0];
  return src.slice(0, a) + `${indent}// Kitsuna 删除：${label}（界面代码）\n` + src.slice(end);
}

const [file, ...ops] = process.argv.slice(2);
let src = fs.readFileSync(file, 'utf8');
const eol = src.includes('\r\n') ? '\r\n' : '\n';
src = src.replace(/\r\n/g, '\n');
const missing = [];
for (const op of ops) {
  const [kind, list] = [op.slice(0, op.indexOf(':')), op.slice(op.indexOf(':') + 1)];
  for (const name of list.split(',').filter(Boolean)) {
    if (kind === 'import') {
      const re = new RegExp(`^(import|export)[^\\n]*${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}[^\\n]*\\n`, 'm');
      if (re.test(src)) src = src.replace(re, `// Kitsuna 删除：$&`.trimEnd() + '\n'); else missing.push(op + ' ' + name);
      continue;
    }
    if (kind === 'top') {
      const re = new RegExp(`^(?:abstract |sealed |final |base )?(?:class|extension|enum|mixin|typedef)\\s+${name}\\b|^[A-Za-z_][\\w<>?, ]*\\s+${name}\\s*[(<]|^(?:Future|void|String|bool|int|double|Widget)[^\\n]*\\b${name}\\s*\\(`, 'm');
      const m = re.exec(src);
      if (!m) { missing.push(`top ${name}`); continue; }
      const a = extendUp(src, m.index);
      const b = scanEnd(src, m.index);
      src = removeRange(src, a, b, name);
      continue;
    }
    if (kind === 'member') {
      const [cls, mem] = name.split('.');
      const cm = new RegExp(`^(?:abstract |sealed |final |base )?(?:class|extension|mixin|enum)\\s+${cls}\\b`, 'm').exec(src);
      if (!cm) { missing.push(`class ${cls}`); continue; }
      const bodyStart = src.indexOf('{', cm.index);
      const bodyEnd = scanEnd(src, cm.index);
      const body = src.slice(bodyStart, bodyEnd);
      const mre = new RegExp(`^[ ]{2}(?![ /])[^\\n]*?(?:\\bget\\s+${mem}\\b|\\b${mem}\\s*(?:<[^>\\n]*>)?\\s*\\(|\\b${mem}\\s*[;=])`, 'm');
      const mm = mre.exec(body);
      if (!mm) { missing.push(`member ${cls}.${mem}`); continue; }
      const at = bodyStart + mm.index;
      const a = extendUp(src, at);
      const b = scanEnd(src, at);
      src = removeRange(src, a, b, `${cls}.${mem}`);
      continue;
    }
    missing.push('unknown op ' + op);
  }
}
fs.writeFileSync(file, eol === '\r\n' ? src.replace(/\n/g, '\r\n') : src);
if (missing.length) { console.log('NOT FOUND in ' + file + ': ' + missing.join('; ')); process.exitCode = 1; }
