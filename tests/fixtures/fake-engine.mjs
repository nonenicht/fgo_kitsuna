// 测试用的假引擎：和 kitsuna-engine --serve 一样一行一个 JSON。
// 启动后报 ready；每个请求等 req.delay 毫秒（默认 0）后回 { id, ok: true, pid }；标准输入关了就退出。
import readline from 'node:readline';

console.log(JSON.stringify({ ready: true, probability: 1 }));
const rl = readline.createInterface({ input: process.stdin });
let open = 0, ended = false;
rl.on('line', (line) => {
  let req;
  try { req = JSON.parse(line); } catch { return; }
  open++;
  setTimeout(() => {
    console.log(JSON.stringify({ id: req.id, ok: true, pid: process.pid, plan: req.testPlan }));
    open--;
    if (ended && !open) process.exit(0);
  }, req.delay ?? 0);
});
rl.on('close', () => { ended = true; if (!open) process.exit(0); });
