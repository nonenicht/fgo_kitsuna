// Kitsuna.exe 的入口（Node.js 单文件程序）。只按角色载入同目录 app/ 里的代码：
//   平时：app/main.js（启动器和本机服务）
//   KITSUNA_ROLE=solver：app/solver-worker.js（实战计算子进程，由启动器用同一个 exe 启动）
// 代码放在 exe 外面，改代码不用重新生成 exe。
const path = require('node:path');
const { createRequire } = require('node:module');

const dir = path.join(path.dirname(process.execPath), 'app');
const file = path.join(dir, process.env.KITSUNA_ROLE === 'solver' ? 'solver-worker.js' : 'main.js');
createRequire(path.join(dir, 'bootstrap.cjs'))(file);
