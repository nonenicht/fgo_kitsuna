// 抓取插件的自检（不需要模拟器）：起一个假的游戏服务器，让 mitmproxy（反向代理模式）带着插件转发一次登录请求，
// 检查插件存下来的文件只含要保留的表、不含别的东西，并且导入结果和直接读原始数据一样。
// 用法（在 Kitsuna 目录）：node tools/capture/selftest.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAccount, readLoginFile } from '../../src/account/toplogin.js';

const here = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const mitmdump = process.env.MITMDUMP ?? 'C:/Program Files/mitmproxy/bin/mitmdump.exe';
const out = mkdtempSync(join(tmpdir(), 'kitsuna-capture-'));
const SERVER_PORT = 18081;
const PROXY_PORT = 18080;

const login = {
  response: [{ nid: 'login', resCode: '00', success: { sessionId: 'SECRET-SESSION' } }],
  cache: {
    serverTime: 1765000000,
    replaced: {
      userGame: [{ userId: '1', name: 'テスト', friendCode: '123456789', authKey: 'SECRET-AUTH', stone: '30' }],
      userSvt: [
        { id: '12', svtId: '105600', lv: '120', limitCount: '4', treasureDeviceLv1: '5', skillLv1: '10', skillLv2: '10', skillLv3: '10', adjustAtk: '200', adjustHp: '200', exceedCount: '10', createdAt: '200' },
        { id: '21', svtId: '9400340', lv: '100', limitCount: '4' },
      ],
      userSvtCollection: [{ svtId: '105600', friendshipRank: '15', friendshipExceedCount: '5' }],
      userEquip: [{ id: '1', equipId: '210', lv: '10' }],
      userSvtGrand: [{ grandGraphId: '10001', userSvtId: '12', svtId: '105600', script: { equipTarget2SkillChange: 1 } }],
      userItem: [{ itemId: '1', num: '999' }],
      userQuest: [{ questId: '1000000', clearNum: '1' }],
    },
  },
};
const data = {
  servants: [{ id: 105600, cls: 1, traits: [100], jp: 'メドゥーサ' }],
  ces: [{ id: 9400340 }],
  quests: [{ kind: 'grand', grand: { key: '100', label: 'セイバー' } }],
  classBoards: { 1: [1] },
};

// fetch 会丢掉自定义的 Host 头，所以用 http.request
const get = (path, host) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PROXY_PORT, path, headers: { host }, agent: false, timeout: 10000 }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve(body));
    });
    req.on('timeout', () => req.destroy(new Error(`请求超时：${path}`)));
    req.on('error', reject);
    req.end();
  });

const fail = (msg) => {
  console.log(`✗ ${msg}`);
  process.exitCode = 1;
};

const server = http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(req.url.startsWith('/login/top') ? JSON.stringify(login) : '{}');
});
await new Promise((r) => server.listen(SERVER_PORT, '127.0.0.1', r));

const mitm = spawn(mitmdump, [
  '-s', join(here, 'kitsuna_capture.py'), '--set', `kitsuna_out=${out}`,
  '--mode', `reverse:http://127.0.0.1:${SERVER_PORT}`, '--listen-host', '127.0.0.1', '--listen-port', String(PROXY_PORT),
  '--set', 'keep_host_header=true',
], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUNBUFFERED: '1' } });
let log = '';
mitm.stdout.on('data', (d) => (log += d));
mitm.stderr.on('data', (d) => (log += d));

try {
  // 等 mitmproxy 起来
  for (let i = 0; i < 40 && !log.includes('listening'); i++) await new Promise((r) => setTimeout(r, 250));
  // 普通请求（不是登录）不应该存文件
  await get('/home/top', 'game.fate-go.jp');
  // 其他网站的登录不应该存
  await get('/login/top', 'example.com');
  if (readdirSync(out).length) fail('不是游戏的登录响应也存了文件');
  // 游戏的登录
  await get('/login/top?_userId=1', 'game.fate-go.jp');
  for (let i = 0; i < 20 && !existsSync(join(out, 'kitsuna-capture-done.txt')); i++) await new Promise((r) => setTimeout(r, 250));
  if (!existsSync(join(out, 'kitsuna-capture-done.txt'))) throw new Error(`插件没有保存文件。mitmproxy 日志：\n${log}`);
  const saved = readFileSync(join(out, 'kitsuna-capture-done.txt'), 'utf8').trim();
  const text = readFileSync(saved, 'utf8');
  const cap = JSON.parse(text);
  console.log(`插件保存了：${saved}`);
  if (text.includes('SECRET')) fail('保存的文件里有不该保存的东西（会话、认证信息）');
  if (cap.tables.userItem || cap.tables.userQuest) fail('保存了不需要的表');
  if (cap.region !== 'JP') fail(`区服应为 JP，实际 ${cap.region}`);
  if (!cap.tableNames.includes('userQuest')) fail('tableNames 应列出原始数据里所有的表名');
  const a = buildAccount(readLoginFile(JSON.stringify(login)), data, 't');
  const b = buildAccount(readLoginFile(text), data, 't');
  if (JSON.stringify(a.servants) !== JSON.stringify(b.servants) || JSON.stringify(a.grands) !== JSON.stringify(b.grands)) {
    fail('插件保存的文件导入后和原始数据不一样');
  }
  if (b.servants[105600]?.lv !== 120 || b.grands[0]?.bondCeNp50 !== true) fail('导入结果不对');
  if (!process.exitCode) console.log('✓ 抓取插件自检通过');
} finally {
  mitm.kill();
  server.closeAllConnections?.();
  server.close();
  rmSync(out, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
