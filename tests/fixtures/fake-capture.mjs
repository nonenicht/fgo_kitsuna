// 测试用：代替 capture.ps1（不碰模拟器）。参数和真脚本一样：-Check、-Restore、-Yes -Out 目录。
// FAKE_CAPTURE=hang 时抓取一直等着（测中途停止），=fail 时没抓到，=outside 时 done 文件指向输出目录外面。
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const mode = process.env.FAKE_CAPTURE ?? 'ok';
const say = (s) => console.log(s);
if (args.includes('-Check')) {
  say('检查环境：');
  say('  [好] 已连上模拟器');
  process.exit(mode === 'notready' ? 1 : 0);
}
if (args.includes('-Restore')) {
  say('恢复模拟器设置…');
  fs.writeFileSync(path.join(process.env.FAKE_CAPTURE_MARK, 'restored'), 'yes');
  process.exit(0);
}
const out = args[args.indexOf('-Out') + 1];
say('  [好] 证书已临时放好');
say('现在请到模拟器里：点进游戏，登录到主界面（看到公告或主菜单即可）。');
if (mode === 'hang') setInterval(() => {
  if (!fs.existsSync(process.env.KITSUNA_CAPTURE_STOP)) return;
  fs.writeFileSync(path.join(process.env.FAKE_CAPTURE_MARK, 'restored'), 'original');
  process.exit(3);
}, 25);
else if (mode === 'fail') { say('  [不行] 没有看到游戏的连接经过代理'); process.exit(2); }
else {
  const file = mode === 'outside' ? path.join(out, '..', 'elsewhere.json')
    : mode === 'linkedOutside' ? path.join(out, 'external', 'elsewhere.json')
    : path.join(mode === 'alias' ? fs.realpathSync.native(out) : out, 'kitsuna-account-test.json');
  fs.writeFileSync(file, JSON.stringify({ kitsunaCapture: 1, tables: {} }));
  fs.writeFileSync(path.join(out, 'kitsuna-capture-done.txt'), file);
  say('抓到了：' + file);
  process.exit(0);
}
