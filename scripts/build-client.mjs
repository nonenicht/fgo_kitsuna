// 生成桌面版客户端文件夹 release/Kitsuna/（结构见 scripts/client/main.mjs 开头和 docs/ARCHITECTURE.md 第 20 节）。
// 用法：node scripts/build-client.mjs [--zip]
// 先要有：网页数据（npm run data 生成，格式要是 DATA_FORMAT）、编好的引擎、Chaldea 数据 dist。
// 环境变量（都有默认值）：
//   KITSUNA_SITE_DATA_DIR 网页数据目录（默认 public/data），打包时换掉网页产物里的 data/
//   KITSUNA_ENGINE   已编好的引擎 exe（引擎源码比它新时自动重新编译到 .cache/client/）
//   KITSUNA_DATA     Chaldea 数据 dist（打包成客户端自带的引擎数据）
//   MITMPROXY_DIR    mitmdump.exe 所在的文件夹，默认本机安装位置。两种都行：官方 zip 解压出来的单文件版；
//                    安装版（旁边有 _internal 文件夹，一起复制）
// 另外生成单独的抓号小程序 release/Kitsuna-Capture/（--zip 时压缩成 Kitsuna-Capture-windows-x64.zip）。
//   DART             dart.exe（重新编译引擎时用）
//   VITE_GITHUB_REPO owner/仓库名（检查更新用；不设就读 git 的 origin）
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import { build as esbuild } from 'esbuild';
import { channel, DATA_FORMAT } from '../src/dataFormat.js';
import { codeDigest } from '../src/solver/checkpoint.js';
import { buildManifest, compareVersion, MANIFEST } from './client/data-sync.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = (...p) => path.join(ROOT, ...p);
const ZIP = process.argv.includes('--zip');
const pkg = JSON.parse(fs.readFileSync(r('package.json'), 'utf8'));
// KITSUNA_CLIENT_OUT：换一个输出文件夹（只能在 release/ 里面），旧版还开着时不用删它正在用的文件
const OUT = process.env.KITSUNA_CLIENT_OUT ? path.resolve(ROOT, process.env.KITSUNA_CLIENT_OUT) : r('release', 'Kitsuna');
if (path.dirname(OUT) !== r('release')) throw Error('KITSUNA_CLIENT_OUT 必须是 release/ 下的一个文件夹：' + OUT);
const WORK = r('.cache', 'client');
const step = (msg) => console.log('▶ ' + msg);

function newestMtime(dir) {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newestMtime(p) : fs.statSync(p).mtimeMs);
  }
  return t;
}

// ---------- 1. 检查数据 ----------
step('检查网页数据和引擎数据');
const siteDir = process.env.KITSUNA_SITE_DATA_DIR || r('public', 'data');
const siteVer = JSON.parse(fs.readFileSync(path.join(siteDir, 'version.json'), 'utf8'));
if (siteVer.format !== DATA_FORMAT)
  throw Error(`${siteDir} 的格式是 ${siteVer.format ?? '旧格式'}，客户端要 ${DATA_FORMAT}。请先运行 npm run data（带 KITSUNA_DATA 指向同一份 Chaldea 数据）。`);
const chaldeaDir = process.env.KITSUNA_DATA || 'D:/dev/chaldea-data/dist';
const chaldeaVer = JSON.parse(fs.readFileSync(path.join(chaldeaDir, 'version.json'), 'utf8'));
// 自带的网页数据和引擎数据必须是一对（客户端按 Chaldea 时间戳配对，见 scripts/client/data-store.mjs）
if (siteVer.chaldea?.timestamp !== chaldeaVer.timestamp)
  throw Error(`网页数据用的 Chaldea 版本（${siteVer.chaldea?.timestamp}）和要打包的引擎数据（${chaldeaVer.timestamp}）不同。请用同一份 Chaldea 数据（KITSUNA_DATA）重新生成网页数据。`);

// ---------- 2. 引擎 ----------
step('准备战斗引擎');
const appInfo = fs.readFileSync(r('engine', 'lib', 'packages', 'app_info.dart'), 'utf8');
const engineApp = /versionString\s*=>\s*'([\d.]+)'/.exec(appInfo)?.[1];
if (!engineApp) throw Error('读不到引擎对应的 Chaldea 版本（engine/lib/packages/app_info.dart）');
let engineExe = process.env.KITSUNA_ENGINE || 'D:/dev/kitsuna-engine.exe';
const srcTime = Math.max(newestMtime(r('engine', 'lib')), newestMtime(r('engine', 'bin')), fs.statSync(r('engine', 'pubspec.lock')).mtimeMs);
if (!fs.existsSync(engineExe) || fs.statSync(engineExe).mtimeMs < srcTime) {
  const dart = process.env.DART || 'D:/dev/flutter/bin/cache/dart-sdk/bin/dart.exe';
  engineExe = path.join(WORK, 'kitsuna-engine.exe');
  fs.mkdirSync(WORK, { recursive: true });
  console.log('  引擎源码比 exe 新，重新编译（约 1–2 分钟）');
  const env = { ...process.env };
  if (!env.PUB_CACHE && fs.existsSync('D:/dev/pub-cache')) env.PUB_CACHE = 'D:/dev/pub-cache';
  execFileSync(dart, ['compile', 'exe', 'bin/kitsuna_engine.dart', '-o', engineExe], { cwd: r('engine'), stdio: 'inherit', env });
}
console.log('  引擎 ' + engineExe + '（Chaldea ' + engineApp + '）');
if (compareVersion(chaldeaVer.minimalApp, engineApp) > 0)
  throw Error(`Chaldea 数据要求程序 ${chaldeaVer.minimalApp}，引擎只到 ${engineApp}，需要先更新引擎`);

// ---------- 3. 网页 ----------
let repo = process.env.VITE_GITHUB_REPO;
if (!repo) {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim();
    repo = /github\.com[:/]([^/]+\/[^/.]+)/.exec(url)?.[1];
  } catch { /* 没有 git 远端 */ }
}
const updateBase = repo ? `https://${repo.split('/')[0].toLowerCase()}.github.io/${repo.split('/')[1]}/data/` + channel(DATA_FORMAT) : '';
step('构建网页' + (repo ? `（检查更新：${repo}）` : '（没有仓库名，不检查更新）'));
process.env.VITE_GITHUB_REPO = repo ?? '';
await viteBuild({ root: ROOT, configFile: r('vite.config.js'), logLevel: 'warn' });

// ---------- 4. 清空输出目录 ----------
step('生成 ' + path.relative(ROOT, OUT));
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'app'), { recursive: true });

// ---------- 5. 打包本机服务代码 ----------
step('打包本机服务（esbuild）');
await esbuild({
  absWorkingDir: ROOT,
  entryPoints: {
    main: r('scripts', 'client', 'main.mjs'),
    'data-rebuild': r('scripts', 'build-data.mjs'),
    'solver-worker': r('scripts', 'local-solver-worker.mjs'),
    bondWorker: r('src', 'solver', 'bondWorker.js'),
    // 新实战计算的羁绊上限线程（src/solver/practicalRun.js 用 new URL('./practicalBondWorker.js') 找它）
    practicalBondWorker: r('src', 'solver', 'practicalBondWorker.js'),
  },
  outdir: path.join(OUT, 'app'),
  bundle: true, platform: 'node', format: 'esm', target: 'node22',
  supported: { 'top-level-await': false }, // bootstrap.cjs 同步加载，构建期拦住无法启动的包
  // 打包后源文件不在了，断点续算要用的代码指纹先算好写进去
  define: { __KITSUNA_CODE__: JSON.stringify(codeDigest()) },
  loader: { '.jsx': 'jsx' }, jsx: 'automatic', jsxImportSource: 'preact',
  logLevel: 'warning', legalComments: 'none',
});
for (const f of ['main.js', 'data-rebuild.js', 'solver-worker.js', 'bondWorker.js', 'practicalBondWorker.js']) {
  if (/__require\(/.test(fs.readFileSync(path.join(OUT, 'app', f), 'utf8'))) throw Error(f + ' 里有 CommonJS 的 require，打包后不能用');
}
fs.writeFileSync(path.join(OUT, 'app', 'package.json'), JSON.stringify({ type: 'module' }));
fs.writeFileSync(path.join(OUT, 'app', 'client.json'), JSON.stringify({
  version: pkg.version, repo: repo ?? null, updateBase, engineApp, dataFormat: DATA_FORMAT, builtAt: new Date().toISOString(),
}, null, 2));
fs.cpSync(r('dist'), path.join(OUT, 'app', 'web'), { recursive: true });
for (const f of ['data.json', 'version.json']) fs.copyFileSync(path.join(siteDir, f), path.join(OUT, 'app', 'web', 'data', f));

// ---------- 6. 引擎和引擎数据 ----------
step('复制引擎和引擎数据');
fs.mkdirSync(path.join(OUT, 'engine'));
fs.copyFileSync(engineExe, path.join(OUT, 'engine', 'kitsuna-engine.exe'));
fs.copyFileSync(r('engine', 'LICENSE'), path.join(OUT, 'engine', 'LICENSE.txt'));
const dataOut = path.join(OUT, 'data', 'engine');
fs.mkdirSync(dataOut, { recursive: true });
for (const f of [...Object.keys(chaldeaVer.files), 'version.json']) fs.copyFileSync(path.join(chaldeaDir, f), path.join(dataOut, f));
fs.writeFileSync(path.join(dataOut, MANIFEST), JSON.stringify(buildManifest(dataOut)));

// ---------- 6b. 账号抓取：脚本 + mitmproxy ----------
// SPEC 第 10 节 2026-12-07：mitmproxy 打包进桌面版（app/capture/）；网页版用单独的抓号小程序（release/Kitsuna-Capture/）。
// mitmproxy 用官方 Windows 版的 mitmdump.exe（PyInstaller 打包，不用装 Python）。官方 zip 里是单文件版；
// 本机安装版是 mitmdump.exe + _internal 文件夹，有 _internal 就一起复制。
step('复制账号抓取工具和 mitmproxy');
const mitmDir = process.env.MITMPROXY_DIR || 'C:/Program Files/mitmproxy/bin';
if (!fs.existsSync(path.join(mitmDir, 'mitmdump.exe')))
  throw Error(`找不到 mitmproxy：${mitmDir} 里没有 mitmdump.exe。用 MITMPROXY_DIR 指定。`);
const mitmInternal = fs.existsSync(path.join(mitmDir, '_internal'));
console.log('  mitmproxy：' + mitmDir + (mitmInternal ? '（安装版，带 _internal）' : '（单文件版）'));
function putCapture(dest) {
  fs.mkdirSync(path.join(dest, 'mitmproxy'), { recursive: true });
  for (const f of ['capture.ps1', 'CaptureJob.cs', 'kitsuna_capture.py', 'repair-network.cmd']) fs.copyFileSync(r('tools', 'capture', f), path.join(dest, f));
  fs.copyFileSync(path.join(mitmDir, 'mitmdump.exe'), path.join(dest, 'mitmproxy', 'mitmdump.exe'));
  if (mitmInternal) fs.cpSync(path.join(mitmDir, '_internal'), path.join(dest, 'mitmproxy', '_internal'), { recursive: true });
  fs.copyFileSync(r('tools', 'capture', 'mitmproxy-LICENSE.txt'), path.join(dest, 'mitmproxy', 'LICENSE.txt'));
}
putCapture(path.join(OUT, 'app', 'capture'));
// KITSUNA_CAPTURE_OUT：抓号小程序换一个输出文件夹（只能在 release/ 里面），本机试打包时不动正在用的那份
const CAP = process.env.KITSUNA_CAPTURE_OUT ? path.resolve(ROOT, process.env.KITSUNA_CAPTURE_OUT) : r('release', 'Kitsuna-Capture');
if (path.dirname(CAP) !== r('release')) throw Error('KITSUNA_CAPTURE_OUT 必须是 release/ 下的一个文件夹：' + CAP);
fs.rmSync(CAP, { recursive: true, force: true });
putCapture(CAP);
fs.writeFileSync(path.join(CAP, 'capture.cmd'), [
  '@echo off', 'rem 双击运行 Kitsuna 抓号小程序（参数原样传给 capture.ps1，例如 capture.cmd -Check）', 'chcp 65001 >nul',
  'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0capture.ps1" -Open %*', 'pause', '',
].join('\r\n'));
fs.writeFileSync(path.join(CAP, '使用说明.txt'), [
  'Kitsuna 抓号小程序（日服 FGO，Windows + MuMu 模拟器）',
  '',
  '作用：在模拟器里登录 FGO 时，把服务器发回的账号数据存成一个文件，再导入 Kitsuna（网页版或桌面版）。',
  '不需要也不会保存密码、引继码。mitmproxy 已经带在 mitmproxy 文件夹里，不用另装。',
  '',
  '第一次（只做一次）：',
  '  1. 在 MuMu 模拟器里装好日服 FGO，并登录你自己的账号（手机上的账号先用游戏里的“引き継ぎ”转到模拟器）。',
  '  2. 打开 MuMu 的 root。在 PowerShell 里运行下面两行（MuMu 装在别处时改路径）：',
  "     & 'C:\\Program Files\\Netease\\MuMuPlayer-12.0\\nx_main\\MuMuManager.exe' setting -v 0 -k root_permission -val true",
  "     & 'C:\\Program Files\\Netease\\MuMuPlayer-12.0\\nx_main\\MuMuManager.exe' control -v 0 restart",
  '     模拟器里弹出“是否允许 root”时点允许。',
  '  3. 可以先检查环境：在这个文件夹的地址栏输入 cmd 回车，运行 capture.cmd -Check，全部显示 [好] 就行。',
  '',
  '每次：',
  '  1. 打开 MuMu 模拟器。',
  '  2. 双击 capture.cmd。它会先检查环境，再列出要临时改动的地方，输入 y 确认。',
  '  3. 到模拟器里点进游戏，登录到主界面。',
  '  4. 抓到后自动恢复模拟器设置，并打开文件所在的文件夹（captures 里的 kitsuna-account-日期.json）。',
  '  5. 打开 Kitsuna 的账号页，登录后在“导入或刷新日服快照”里选这个文件，预览确认后导入。',
  '',
  '万一中途被强行关掉：运行 capture.cmd -Restore，把模拟器的代理和证书恢复原样（重启模拟器也会恢复证书）。',
  '抓到的文件里是完整的登录数据，请妥善保管，不要发给别人。',
  'mitmproxy 是 MIT 许可证，见 mitmproxy\\LICENSE.txt。',
  '',
].join('\r\n'), 'utf8');

// ---------- 7. Kitsuna.exe（Node.js 单文件程序） ----------
step('生成 Kitsuna.exe');
fs.mkdirSync(WORK, { recursive: true });
const exe = path.join(OUT, 'Kitsuna.exe');
const seaConfig = path.join(WORK, 'sea-config.json');
fs.writeFileSync(seaConfig, JSON.stringify({
  main: r('scripts', 'client', 'bootstrap.cjs'), output: exe, disableExperimentalSEAWarning: true, useCodeCache: false, useSnapshot: false,
}));
execFileSync(process.execPath, ['--build-sea', seaConfig], { cwd: WORK, stdio: 'inherit' });
setGuiSubsystem(exe);

// ---------- 8. 说明 ----------
fs.writeFileSync(path.join(OUT, '使用说明.txt'), [
  `FGO Kitsuna 桌面版 v${pkg.version}（日服）`,
  '',
  '打开：双击 Kitsuna.exe。会用 Windows 自带的 Edge 开一个单独的窗口（不是平常的浏览器）。',
  '关闭：关掉这个窗口，后台服务会跟着退出。',
  '数据：每次打开会自动检查 GitHub 上的新数据，有就下载，提示后生效；没有网络时用自带的数据。',
  '      网页数据和引擎数据是一对，要么一起更新，要么都不换（只下好一份时先不换，下次启动再试）。',
  '联网：某个关卡第一次实战计算时，要从 Atlas Academy 下载这一关的敌人数据，之后存在本机，没网也能算。',
  '账号：和网页版的账号各存一份，不会自动同步。一边点“安全导出”，另一边点“选择加密备份”，输入原用户名和密码恢复。',
  '抓号：账号页“从模拟器抓取”。先打开 MuMu 模拟器（第一次要打开 root、登录日服 FGO），点“开始抓取”后在模拟器里登录。',
  '      mitmproxy 已带在 app\\capture\\mitmproxy（MIT 许可证）。抓到的原始文件保留在数据目录的 Captures 文件夹。',
  '账号和设置存在数据目录，默认是 %LOCALAPPDATA%\\FGO_Kitsuna\\。可以在“账号”页“更改数据目录…”换到别的盘（换电脑时复制整个数据目录，或在“账号”页导出加密文件）。',
  '出问题时看数据目录里的 logs\\client.log。',
  '',
  '整个文件夹要放在一起，不能只拷 Kitsuna.exe。',
  '战斗引擎改自 Chaldea（AGPL-3.0），许可证见 engine\\LICENSE.txt。',
  '',
].join('\r\n'), 'utf8');

if (ZIP) {
  step('压缩');
  const zip = r('release', `Kitsuna-v${pkg.version}-windows-x64.zip`);
  fs.rmSync(zip, { force: true });
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${OUT}' -DestinationPath '${zip}' -CompressionLevel Optimal`], { stdio: 'inherit' });
  console.log('  ' + path.relative(ROOT, zip) + '  ' + (fs.statSync(zip).size / 1048576).toFixed(1) + ' MB');
  // 抓号小程序的文件名不带版本号，网页版用 releases/latest/download/ 这个固定地址下载
  const capZip = r('release', 'Kitsuna-Capture-windows-x64.zip');
  fs.rmSync(capZip, { force: true });
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${CAP}' -DestinationPath '${capZip}' -CompressionLevel Optimal`], { stdio: 'inherit' });
  console.log('  ' + path.relative(ROOT, capZip) + '  ' + (fs.statSync(capZip).size / 1048576).toFixed(1) + ' MB');
}
console.log('完成：' + OUT);

// 把 exe 改成“窗口程序”，双击时不弹黑色控制台窗口（PE 头里 Subsystem 字段 3 → 2）
function setGuiSubsystem(file) {
  const fd = fs.openSync(file, 'r+');
  try {
    const b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, 0x3c);
    const pe = b.readUInt32LE(0);
    const head = Buffer.alloc(26);
    fs.readSync(fd, head, 0, 26, pe);
    if (head.toString('latin1', 0, 4) !== 'PE\0\0') throw Error('不是 PE 文件');
    const magic = head.readUInt16LE(24);
    if (magic !== 0x20b && magic !== 0x10b) throw Error('PE 可选头不对');
    const s = Buffer.alloc(2);
    s.writeUInt16LE(2);
    fs.writeSync(fd, s, 0, 2, pe + 24 + 68);
  } finally {
    fs.closeSync(fd);
  }
}
