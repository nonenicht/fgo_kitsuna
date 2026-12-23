// 桌面版启动器（打包后是 app/main.js，由 Kitsuna.exe 载入）。
// 做的事：只开一个实例 → 定数据目录（home.mjs，需要时先复制）→ 选好数据 → 起本机服务 → 用 Edge 应用模式开窗口 → 后台检查数据更新 → 窗口关了就退出。
// 客户端文件夹的结构（scripts/build-client.mjs 生成）：
//   Kitsuna.exe                 Node.js 单文件程序，只负责载入 app/ 里的代码
//   app/main.js                 本文件打包后
//   app/solver-worker.js        实战计算子进程（scripts/local-solver-worker.mjs 打包后）
//   app/bondWorker.js           羁绊优化线程
//   app/client.json             版本号、更新地址、引擎对应的 Chaldea 版本、数据格式
//   app/web/                    网页（含自带的网页数据 data/）
//   app/capture/                账号抓取脚本和 mitmproxy（mitmproxy/mitmdump.exe），抓到的文件存在 <本机目录>/Captures
//   engine/kitsuna-engine.exe   战斗引擎
//   data/engine/                自带的引擎数据（Chaldea dist + manifest.json）
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createService } from './service.mjs';
import { linkedEngine } from './linked-engine.mjs';
import { dataStore } from './data-store.mjs';
import { directUpdate } from './direct-update.mjs';
import { captureRunner } from './capture.mjs';
import { defaultHome, resolveHome, homeApi } from './home.mjs';

const PORTS = [47615, 47616, 47617, 47618, 47619]; // 端口固定，页面的本地设置（按网址保存）才不会丢
const IDLE_MS = 5 * 60 * 1000; // 页面 5 分钟没报平安、也没有计算在跑，就退出

const appDir = path.dirname(fileURLToPath(import.meta.url)); // …/Kitsuna/app
const rootDir = path.dirname(appDir);
const info = JSON.parse(fs.readFileSync(path.join(appDir, 'client.json'), 'utf8'));
// 数据目录（账号、断点、界面设置、缓存、日志）在拿到单实例锁之后才定（home.mjs）：换位置时要先复制，不能和正在运行的那个抢文件。
// 单实例锁按默认位置算，不随数据目录改变。
const lockBase = process.env.KITSUNA_HOME || defaultHome();
let home = null, logFile = null, logFd = null;
const early = []; // 日志打开前的记录

// ---------- 日志（窗口程序没有控制台，出问题看这个文件） ----------
function openLog() {
  fs.mkdirSync(path.join(home, 'logs'), { recursive: true });
  logFile = path.join(home, 'logs', 'client.log');
  try { if (fs.statSync(logFile).size > 2 * 1024 * 1024) fs.renameSync(logFile, logFile + '.old'); } catch { /* 没有旧日志 */ }
  logFd = fs.openSync(logFile, 'a');
  if (fs.fstatSync(logFd).size === 0) fs.writeSync(logFd, Buffer.from([0xef, 0xbb, 0xbf])); // 带 BOM，记事本和 PowerShell 都能正确显示中文
  for (const line of early.splice(0)) fs.writeSync(logFd, line);
}
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  if (logFd == null) return void early.push(line);
  try { fs.writeSync(logFd, line); } catch { /* 写不了日志也继续 */ }
}
process.on('uncaughtException', (e) => { log('未处理的错误 ' + (e.stack ?? e)); });
process.on('unhandledRejection', (e) => { log('未处理的错误 ' + (e?.stack ?? e)); });

function alert(message) {
  // 用 Windows 自带的消息框。文字放环境变量里传，不拼进命令。
  try {
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName PresentationFramework; [void][System.Windows.MessageBox]::Show($env:KITSUNA_MSG, "FGO Kitsuna")'],
    { env: { ...process.env, KITSUNA_MSG: message }, windowsHide: true, stdio: 'ignore', detached: true }).unref();
  } catch { /* 弹不出来就只记日志 */ }
}
function fail(message) {
  log('启动失败：' + message);
  alert(message + (logFile ? '\n\n日志：' + logFile : ''));
  setTimeout(() => process.exit(1), 300);
}

// ---------- 只开一个实例：第二次打开时让第一个实例再开一次窗口 ----------
const pipe = '\\\\.\\pipe\\kitsuna-client-' + crypto.createHash('sha256').update(lockBase.toLowerCase()).digest('hex').slice(0, 32);
let openWindow = () => {};
function lock() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer((s) => {
      s.on('data', (b) => { if (String(b).startsWith('show')) openWindow(); s.end(); });
      s.on('error', () => {});
    });
    srv.once('error', (e) => {
      if (e.code !== 'EADDRINUSE') return reject(e);
      const c = net.connect(pipe, () => { c.end('show\n'); });
      c.on('close', () => resolve(false));
      c.on('error', () => resolve(false));
    });
    srv.listen(pipe, () => resolve(true));
  });
}

// ---------- 找 Edge ----------
function findEdge() {
  const dirs = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const d of dirs) {
    const exe = path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}

async function main() {
  if (!(await lock())) return process.exit(0); // 已经有一个在运行，让它打开窗口
  const resolved = resolveHome();
  home = resolved.home;
  process.env.KITSUNA_HOME = home;
  openLog();
  log(`启动 v${info.version}，程序目录 ${rootDir}`);
  log(`数据目录 ${home}（${{ env: '环境变量 KITSUNA_HOME', pointer: '用户设定', default: '默认位置' }[resolved.source]}）`);
  if (resolved.copied) log(`已把数据从 ${resolved.copied} 复制到这里，原目录保留`);
  if (resolved.warning) { log('提示：' + resolved.warning); alert(resolved.warning); }

  const engineExe = path.join(rootDir, 'engine', 'kitsuna-engine.exe');
  if (!fs.existsSync(engineExe)) return fail('找不到战斗引擎 engine\\kitsuna-engine.exe。请把客户端文件夹完整解压后再打开。');
  const webRoot = path.join(appDir, 'web');
  const store = dataStore({
    home,
    bundledSite: path.join(webRoot, 'data'),
    bundledEngine: path.join(rootDir, 'data', 'engine'),
    format: info.dataFormat,
    engineApp: info.engineApp,
    base: process.env.KITSUNA_UPDATE_BASE ?? info.updateBase ?? '',
    fallback: process.env.KITSUNA_UPDATE_BASE == null ? directUpdate : null,
    log,
  });
  try { store.cleanup(); } catch (e) { log('清理旧数据失败 ' + e.message); }
  const engineCache = path.join(home, 'EngineCache');
  fs.mkdirSync(engineCache, { recursive: true });

  // ---------- 本机服务 ----------
  let lastAlive = Date.now(), solving = false, quitting = false;
  const captureScript = path.join(appDir, 'capture', 'capture.ps1');
  const capture = fs.existsSync(captureScript)
    ? captureRunner({ script: captureScript, outDir: path.join(home, 'Captures'), log }) : null;
  const service = createService({
    webRoot,
    siteData: () => store.site().dir,
    solverDataKey: () => {
      const cur=store.current();
      return [cur.engine.dir,cur.site.dir];
    },
    clientInfo: { version: info.version, capture: !!capture, dataHome: true, linkedEngine: true },
    linked: linkedEngine({
      options: () => ({ exe: engineExe, dataDir: store.current().engine.dir, cacheDir: engineCache }),
      log,
    }),
    capture,
    home: homeApi({ resolved, programDir: rootDir, log }),
    update: async (options) => {
      const result = await store.update(options);
      return { ...result, site: { ...result.site, version: store.current().site.version } };
    },
    onAlive: () => { lastAlive = Date.now(); },
    onActive: (b) => { solving = b; lastAlive = Date.now(); },
    log,
    // 实战计算子进程：打包后由 Kitsuna.exe 换角色运行（KITSUNA_ROLE=solver）；直接用 node 运行时就是这个文件本身。
    // 网页数据和引擎数据一次取齐（是配套的一对），不分两次取。
    spawnWorker: () => {
      const cur = store.current();
      return fork(path.join(appDir, 'solver-worker.js'), [], {
        cwd: rootDir, execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', logFd, 'ipc'],
        env: {
          ...process.env, KITSUNA_ROLE: 'solver', KITSUNA_ENGINE: engineExe, KITSUNA_CACHE: engineCache,
          KITSUNA_DATA: cur.engine.dir, KITSUNA_SITE_DATA: path.join(cur.site.dir, 'data.json'),
        },
      });
    },
  });
  let port;
  try {
    port = await service.listen(PORTS);
  } catch (e) {
    return fail(e.message);
  }
  const url = `http://127.0.0.1:${port}/`;
  const cur = store.current();
  log('服务地址 ' + url + '，网页数据 ' + cur.site.dir + '，引擎数据 ' + cur.engine.dir);

  async function quit(why) {
    if (quitting) return;
    quitting = true;
    log('退出：' + why);
    // 抓取还在清理设备时不能按普通窗口的三秒期限强行退出。
    if (capture?.busy()) await capture.stop().catch(e => log(e.message));
    await Promise.race([service.close(), new Promise((r) => setTimeout(r, 3000))]);
    setTimeout(() => process.exit(0), 500);
  }

  // ---------- 窗口 ----------
  const edge = findEdge();
  const checkUpdates = (force = false) => store.update({ force }).catch((e) => log('数据更新出错 ' + e.message));
  openWindow = () => {
    // 已有客户端时再次双击也主动检查。后台检查不依赖 Edge 是否挂起。
    checkUpdates(true);
    // 测试用：KITSUNA_NO_WINDOW=1 时不开窗口，只起服务（靠页面心跳判断何时退出）
    if (process.env.KITSUNA_NO_WINDOW) return log('不开窗口（KITSUNA_NO_WINDOW）');
    if (edge) {
      const started = Date.now();
      const p = spawn(edge, [
        '--app=' + url, '--user-data-dir=' + path.join(home, 'EdgeProfile'), '--window-size=1360,900',
        '--no-first-run', '--no-default-browser-check', '--disable-sync',
      ], { stdio: 'ignore', windowsHide: false });
      p.on('error', (e) => { log('Edge 打不开 ' + e.message); spawn('explorer.exe', [url], { stdio: 'ignore' }); });
      p.on('exit', (code) => {
        // 很快就退出，说明窗口交给了已经开着的 Edge 进程，改靠页面报平安判断窗口是否还开着
        if (Date.now() - started < 8000) log('Edge 进程很快退出（窗口交给了已开着的 Edge，退出码 ' + code + '），继续看页面心跳');
        else quit('窗口已关闭');
      });
    } else {
      log('没找到 Edge，用默认浏览器打开');
      spawn('explorer.exe', [url], { stdio: 'ignore' });
    }
  };
  openWindow();

  setInterval(() => checkUpdates(), 60000).unref?.();

  setInterval(() => {
    if (!solving && Date.now() - lastAlive > IDLE_MS) quit('页面已关闭（长时间没有心跳）');
  }, 30000).unref?.();
}

main().catch((e) => fail(String(e?.stack ?? e)));
