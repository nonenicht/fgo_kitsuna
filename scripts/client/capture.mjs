// 桌面版的账号抓取：在后台运行 capture.ps1（和 tools/capture 是同一个脚本，mitmproxy 随客户端打包在旁边）。
// 前提（用户只做一次）：打开 MuMu 模拟器，root 打开，模拟器里的日服 FGO 已登录（见 tools/capture/README.md）。
// 抓到的原始文件保留在 outDir（用户决定，SPEC 第 10 节 2026-12-07）。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

/**
 * @param {object} o
 *   script   capture.ps1 的路径
 *   outDir   抓到的文件放哪里
 *   command  测试用：代替 powershell 的命令 [exe, ...前置参数]，后面接 capture.ps1 的参数
 */
export function captureRunner({ script, outDir, command, log = () => {} }) {
  let child = null;
  const base = command ?? ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script];

  function run(args, onLine, env = process.env) {
    return new Promise((resolve) => {
      const p = spawn(base[0], [...base.slice(1), ...args], { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
      const lines = [];
      const take = (stream) => createInterface({ input: stream }).on('line', (l) => {
        const text = l.replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
        if (!text) return;
        lines.push(text);
        onLine?.(text);
      });
      take(p.stdout);
      take(p.stderr);
      p.on('error', (e) => { lines.push('无法运行抓取脚本：' + e.message); resolve({ code: -1, lines, p }); });
      p.on('close', (code) => resolve({ code, lines, p }));
    });
  }

  return {
    busy: () => !!child,
    /** 只检查环境，什么都不改 */
    async check() {
      if (child) throw Error('正在抓取，请等它结束');
      const r = await run(['-Check']);
      return { ok: r.code === 0, lines: r.lines };
    },
    /** 抓取。onLine 收到每一行进度。返回 { ok, name, text, lines }，text 是抓到的文件内容 */
    async start(onLine) {
      if (child) throw Error('已经在抓取了');
      fs.mkdirSync(outDir, { recursive: true });
      const done = path.join(outDir, 'kitsuna-capture-done.txt');
      fs.rmSync(done, { force: true });
      const stopFile = path.join(outDir, '.stop-' + randomUUID());
      const pending = run(['-Yes', '-Out', outDir], onLine, { ...process.env, KITSUNA_CAPTURE_STOP: stopFile });
      child = { pending, stopFile };
      let r;
      try { r = await pending; } finally {
        child = null;
        fs.rmSync(stopFile, { force: true });
      }
      if (r.code !== 0 || !fs.existsSync(done)) return { ok: false, lines: r.lines, code: r.code };
      // 插件把保存的文件路径写在 done 文件里；只认 outDir 里面的文件
      // Windows 可能同时使用短路径和长路径。解析两端的实际路径，
      // 既允许同目录的别名，又不能通过目录联接或符号链接读到外部文件。
      const file = fs.readFileSync(done, 'utf8').replace(/^\uFEFF/, '').trim();
      const missing = () => ({ ok: false, lines: [...r.lines, '找不到抓到的文件或文件位于抓取目录外'] });
      if (!path.isAbsolute(file) || !fs.existsSync(file)) return missing();
      const saved = fs.realpathSync.native(file);
      const rel = path.relative(fs.realpathSync.native(outDir), saved);
      if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep) || !fs.statSync(saved).isFile()) return missing();
      log('抓取完成：' + saved);
      return { ok: true, name: path.basename(saved), text: fs.readFileSync(saved, 'utf8'), lines: r.lines };
    },
    // 关闭页面、退出程序和手动停止可能同时到达。都等同一个脚本恢复，
    // 不强杀整棵 adb 进程树，也不另起 -Restore 覆盖用户原来的代理。
    async stop() {
      const active = child;
      if (!active) return { ok: true, lines: [] };
      fs.writeFileSync(active.stopFile, '');
      const r = await active.pending;
      const ok = r.code === 3 || r.code === 0;
      log(ok ? '抓取已结束' : '请检查抓取日志和模拟器设置');
      return { ok, lines: r.lines };
    },
  };
}
