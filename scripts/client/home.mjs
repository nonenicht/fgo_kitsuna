// 桌面版的数据目录：账号、断点、界面设置（Edge 的用户目录）、引擎缓存、日志都放在这里（SPEC 第 10 节 2026-12-09）。
// 默认是 %LOCALAPPDATA%\FGO_Kitsuna。用户可以在账号页换到别的位置：默认目录里只留一个小文件 data-location.json
// 记着新位置，所以替换程序文件夹不受影响。环境变量 KITSUNA_HOME 优先（测试和开发用），这时页面里不能改。
// 换位置分两步：页面里选好、确认后只写记录；下次启动时（窗口还没开、文件没被占用）才复制数据并切换。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const POINTER = 'data-location.json';
export const COPYING = '.kitsuna-copying'; // 复制到一半的标记：有它的目录不能当数据目录用
const MARKS = ['Accounts', 'Search', 'EdgeProfile', 'EngineCache', 'logs', 'Captures'];
// Edge 用户目录里的缓存不复制，浏览器会自己重建；页面的本地设置（Local Storage、IndexedDB）照常复制
const EDGE_SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'GrShaderCache', 'ShaderCache', 'GraphiteDawnCache',
  'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Crashpad', 'BrowserMetrics', 'lockfile']);

export const defaultHome = (env = process.env) => path.join(env.LOCALAPPDATA || os.homedir(), 'FGO_Kitsuna');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const same = (a, b) => real(a).toLowerCase() === real(b).toLowerCase();
// a 在 b 里面（不含相等）
function inside(a, b) {
  const r = path.relative(real(b).toLowerCase(), real(a).toLowerCase());
  return !!r && !r.startsWith('..') && !path.isAbsolute(r);
}
function writeJson(file, obj) {
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1), { flag: 'wx' });
  fs.renameSync(tmp, file);
}

/** 目录是什么情况：missing 不存在、unreadable 打不开、empty 空、kitsuna 已有 Kitsuna 数据、incomplete 上次没复制完、other 有别的文件 */
export function inspectDir(dir) {
  let items;
  try { items = fs.readdirSync(dir); } catch (e) { return e.code === 'ENOENT' ? 'missing' : 'unreadable'; }
  items = items.filter((x) => x !== POINTER);
  if (items.includes(COPYING)) return 'incomplete';
  if (!items.length) return 'empty';
  if (MARKS.some((m) => items.includes(m))) return 'kitsuna';
  return 'other';
}

/** 把旧数据目录复制到空的新目录。不覆盖任何东西；中途出错时留下标记，这个目录以后不会被当成可用目录。 */
export function copyData(from, to, cp = fs.cpSync) {
  fs.mkdirSync(to, { recursive: true });
  if (inspectDir(to) !== 'empty') throw Error('目标目录不是空的');
  const mark = path.join(to, COPYING);
  fs.writeFileSync(mark, new Date().toISOString());
  const top = path.resolve(from);
  const filter = (src) => {
    const parts = path.relative(top, path.resolve(src)).split(path.sep);
    return !(parts[0] === 'EdgeProfile' && parts.slice(1).some((p) => EDGE_SKIP.has(p)));
  };
  // 顶层逐项复制（目标是空的，不会撞名）；不覆盖任何已有文件
  for (const name of fs.readdirSync(from)) {
    if (name === POINTER || name === COPYING) continue;
    cp(path.join(from, name), path.join(to, name), { recursive: true, force: false, errorOnExist: true, filter });
  }
  fs.rmSync(mark);
}

/**
 * 启动时决定数据目录（在打开日志、开窗口之前调用）。
 * 返回 { home, base, source:'env'|'pointer'|'default', warning?, copied? }
 */
export function resolveHome({ env = process.env, cp } = {}) {
  const base = defaultHome(env);
  if (env.KITSUNA_HOME) return { home: env.KITSUNA_HOME, base, source: 'env' };
  const file = path.join(base, POINTER);
  const p = readJson(file);
  if (!p?.home) return { home: base, base, source: 'default' };
  let copied = null;
  if (p.copyFrom) {
    try {
      copyData(p.copyFrom, p.home, cp);
      if (same(p.home, base)) fs.rmSync(file, { force: true });
      else writeJson(file, { home: p.home, since: new Date().toISOString() });
      copied = p.copyFrom;
    } catch (e) {
      // 复制失败：退回原来的目录，复制了一半的文件留着（有标记），让用户自己处理
      if (same(p.copyFrom, base)) fs.rmSync(file, { force: true });
      else writeJson(file, { home: p.copyFrom });
      const back = same(p.copyFrom, base) ? { home: base, source: 'default' } : { home: p.copyFrom, source: 'pointer' };
      return { ...back, base, warning: `把数据复制到 ${p.home} 没有完成（${e.message}），仍用原来的 ${back.home}。那个目录里复制了一半的文件可以删掉，再重新选。` };
    }
  }
  if (same(p.home, base)) return { home: base, base, source: 'default', copied };
  const kind = inspectDir(p.home);
  if (kind === 'kitsuna' || kind === 'empty') return { home: p.home, base, source: 'pointer', copied };
  // 设定的目录现在用不了（移动硬盘没接、被删或改名）。这次暂用默认目录，记录保留，下次接上就恢复。
  const why = { missing: '找不到这个目录', unreadable: '打不开这个目录', incomplete: '里面是上次没复制完的数据', other: '里面不是 Kitsuna 的数据' }[kind];
  return { home: base, base, source: 'default', configured: p.home,
    warning: `设定的数据目录 ${p.home} 现在用不了（${why}），这次暂用默认目录 ${base}。接上或恢复那个目录后重新打开程序即可；也可以重新选择数据目录。` };
}

/** 页面要显示的状态。pending：已选好、重启后生效的新位置 */
export function homeState(resolved) {
  const { home, base, source, warning } = resolved;
  const p = source === 'env' ? null : readJson(path.join(base, POINTER));
  const target = p?.home ?? base;
  // 设定的目录这次用不了时（resolved.configured）只显示提示，不算“待生效”
  const pending = source !== 'env' && !resolved.configured && !same(target, home) ? { home: target, copy: !!p?.copyFrom } : null;
  return { home, source, warning: warning ?? null, pending, canChange: source !== 'env', isDefault: same(home, base) };
}

/**
 * 用户选了一个文件夹：检查能不能用，返回方案（还不改任何记录）。
 * kitsuna：直接用里面已有的数据；empty / missing：下次启动时把现在的数据复制过去；other：改用里面的 FGO_Kitsuna 子目录。
 */
export function planHome({ picked, current, programDir }) {
  if (!picked || !path.isAbsolute(picked)) throw Error('请选一个文件夹');
  let target = path.resolve(picked);
  let kind = inspectDir(target);
  if (kind === 'other') { target = path.join(target, 'FGO_Kitsuna'); kind = inspectDir(target); }
  if (same(target, current)) throw Error('这就是现在的数据目录');
  if (programDir && (same(target, programDir) || inside(target, programDir)))
    throw Error('不能放在程序文件夹里面：以后替换程序时会被一起删掉。请选程序文件夹外面的位置');
  if (inside(target, current) || inside(current, target)) throw Error('新位置不能在现在的数据目录里面，也不能包含它');
  if (kind === 'incomplete') throw Error('这个目录里有上次没复制完的数据，请先删掉它或换一个位置');
  if (kind === 'unreadable') throw Error('这个目录打不开，请换一个位置');
  if (kind === 'other') throw Error('这个文件夹里已经有别的文件，里面的 FGO_Kitsuna 也不是空的。请选一个空文件夹，或已有的 Kitsuna 数据目录');
  const copy = kind !== 'kitsuna';
  // 先确认能写：新建（需要时）并写一个临时文件再删掉
  fs.mkdirSync(target, { recursive: true });
  const probe = path.join(target, '.kitsuna-write-test-' + crypto.randomUUID());
  try { fs.writeFileSync(probe, ''); fs.rmSync(probe); } catch (e) { throw Error('这个位置不能写入：' + e.message); }
  return { home: target, copy };
}

/** 确认方案：写记录，下次启动生效。copy 时下次启动把 current 复制过去。 */
export function applyHome({ base, current, plan }) {
  fs.mkdirSync(base, { recursive: true });
  const file = path.join(base, POINTER);
  if (same(plan.home, base) && !plan.copy) return fs.rmSync(file, { force: true });
  writeJson(file, { home: plan.home, ...(plan.copy && { copyFrom: current }), chosenAt: new Date().toISOString() });
}

/** 撤销还没生效的更改：记录改回现在在用的目录 */
export function cancelHome({ base, current }) {
  const file = path.join(base, POINTER);
  if (same(current, base)) fs.rmSync(file, { force: true });
  else writeJson(file, { home: current });
}

/** Windows 的选文件夹窗口，放在最前面（不会被程序窗口挡住）。取消时返回空字符串。 */
export async function pickFolder(description = '选择 Kitsuna 的数据目录（账号、断点、界面设置都会放在这里）') {
  if (process.platform !== 'win32') throw Error('这个选择窗口只在 Windows 上可用');
  const cmd = 'Add-Type -AssemblyName System.Windows.Forms; $f=New-Object System.Windows.Forms.FolderBrowserDialog; ' +
    '$f.Description=$env:KITSUNA_MSG; $f.ShowNewFolderButton=$true; ' +
    '$o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; ' +
    'if ($f.ShowDialog($o) -eq "OK") {[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($f.SelectedPath)))}; $o.Dispose()';
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-STA', '-Command', cmd],
    { windowsHide: true, env: { ...process.env, KITSUNA_MSG: description } });
  return Buffer.from(stdout.trim(), 'base64').toString('utf8');
}

/** 给本机服务用的接口（/__client/home）。页面只拿到状态和方案编号，不能直接传路径进来。 */
export function homeApi({ resolved, programDir, pick = pickFolder, log = () => {} }) {
  let proposal = null;
  const state = () => homeState(resolved);
  return async function call(body) {
    const op = body?.op;
    if (op === 'get') return state();
    if (!state().canChange) throw Error('数据目录由环境变量 KITSUNA_HOME 指定，这里不能改');
    if (op === 'pick') {
      const picked = await pick();
      if (!picked) return { cancelled: true };
      const plan = planHome({ picked, current: resolved.home, programDir });
      proposal = { token: crypto.randomUUID(), plan };
      return { token: proposal.token, home: plan.home, copy: plan.copy };
    }
    if (op === 'apply') {
      if (!proposal || body.token !== proposal.token) throw Error('请重新选择位置');
      applyHome({ base: resolved.base, current: resolved.home, plan: proposal.plan });
      log(`数据目录改为 ${proposal.plan.home}${proposal.plan.copy ? '（下次启动时复制现在的数据）' : '（直接用已有数据）'}，重启后生效`);
      proposal = null;
      return state();
    }
    if (op === 'cancel') {
      cancelHome({ base: resolved.base, current: resolved.home });
      log('撤销了还没生效的数据目录更改');
      return state();
    }
    throw Error('未知操作');
  };
}
