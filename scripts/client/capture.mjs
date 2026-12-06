// 桌面版的账号抓取：在后台运行 capture.ps1（和 tools/capture 是同一个脚本，mitmproxy 随客户端打包在旁边）。
// 前提（用户只做一次）：打开 MuMu 模拟器，root 打开，模拟器里的日服 FGO 已登录（见 tools/capture/README.md）。
// 抓到的原始文件保留在 outDir（用户决定，SPEC 第 10 节 2026-12-07）。
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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

  function run(args, onLine) {
    return new Promise((resolve) => {
      const p = spawn(base[0], [...base.slice(1), ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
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
      run.last = p;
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
      const pending = run(['-Yes', '-Out', outDir], onLine);
      child = run.last;
      let r;
      try { r = await pending; } finally { child = null; }
      if (r.code !== 0 || !fs.existsSync(done)) return { ok: false, lines: r.lines, code: r.code };
      // 插件把保存的文件路径写在 done 文件里；只认 outDir 里面的文件
      const saved = path.resolve(fs.readFileSync(done, 'utf8').replace(/^﻿/, '').trim());
      if (!saved.startsWith(path.resolve(outDir) + path.sep) || !fs.existsSync(saved)) return { ok: false, lines: [...r.lines, '找不到抓到的文件'] };
      log('抓取完成：' + saved);
      return { ok: true, name: path.basename(saved), text: fs.readFileSync(saved, 'utf8'), lines: r.lines };
    },
    /** 中途停止：结束脚本（连同 mitmproxy），再把模拟器的代理和证书恢复原样 */
    async stop() {
      const p = child;
      if (p?.pid) {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true });
        else p.kill('SIGKILL');
      }
      const r = await run(['-Restore']);
      log('抓取已停止并恢复模拟器设置');
      return { lines: r.lines };
    },
  };
}
