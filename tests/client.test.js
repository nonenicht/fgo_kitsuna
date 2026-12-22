// 桌面版：数据自动更新（data-sync / data-store）和本机服务（service）。不开引擎、不连网。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fork } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { syncSiteData, syncEngineData, buildManifest, compareVersion, MANIFEST } from '../scripts/client/data-sync.mjs';
import { dataStore } from '../scripts/client/data-store.mjs';
import { directUpdate } from '../scripts/client/direct-update.mjs';
import { ATLAS_INFO, CHALDEA_VERSION } from '../scripts/check-upstream.mjs';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kitsuna-client-'));
afterAll(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
let n = 0;
const tmp = () => { const d = path.join(tmpRoot, String(++n)); fs.mkdirSync(d, { recursive: true }); return d; };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const BASE = 'https://example.test/data/';

// 假的 GitHub Pages：files 是 { 相对路径: 字符串 }，记录每次请求
function fakeFetch(files) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const rel = url.slice(BASE.length);
    if (!(rel in files)) return new Response('', { status: 404 });
    return new Response(files[rel], { status: 200 });
  };
  f.calls = calls;
  return f;
}
function siteFiles({ version = 'abc123', generatedAt = '2026-12-08T00:00:00Z', format = 2, chaldea = 200, sha256 } = {}) {
  const c = { timestamp: chaldea, minimalApp: '2.5.0' };
  const data = JSON.stringify({ version, generatedAt, format, chaldea: c, servants: [] });
  return { 'data.json': data, 'version.json': JSON.stringify({ version, generatedAt, format, chaldea: c, sha256: sha256 ?? sha(data) }) };
}
// 写一个 Chaldea dist 目录：files = { 名字: 内容 }
function chaldeaDir(files, { timestamp = 100, minimalApp = '2.5.0' } = {}) {
  const d = tmp();
  for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(d, k), v);
  fs.writeFileSync(path.join(d, 'version.json'), JSON.stringify({ timestamp, utc: '', minimalApp, files: Object.fromEntries(Object.keys(files).map((k) => [k, {}])) }));
  fs.writeFileSync(path.join(d, MANIFEST), JSON.stringify(buildManifest(d)));
  return d;
}
// 把一个 dist 目录摆成网站上的 engine/ 文件
function remoteEngine(dir) {
  const out = {};
  for (const f of fs.readdirSync(dir)) out['engine/' + f] = fs.readFileSync(dir + '/' + f, 'utf8');
  return out;
}

describe('数据更新', () => {
  it('版本号比较', () => {
    expect(compareVersion('2.6.2', '2.6.2')).toBe(0);
    expect(compareVersion('2.6.10', '2.6.2')).toBeGreaterThan(0);
    expect(compareVersion('2.5.22', '2.6.2')).toBeLessThan(0);
    expect(compareVersion('3', '2.9.9')).toBeGreaterThan(0);
  });

  it('网页数据：格式不同、没有更新、校验不通过都不下载；只有 Chaldea 变了也要下载', async () => {
    const cur = { version: 'old111', generatedAt: '2026-12-07T00:00:00Z', chaldea: { timestamp: 100 } };
    const root = tmp();
    expect((await syncSiteData({ base: BASE, current: cur, root, format: 2, fetchImpl: fakeFetch({}) })).status).toBe('none');
    expect((await syncSiteData({ base: BASE, current: cur, root, format: 3, fetchImpl: fakeFetch(siteFiles()) })))
      .toEqual({ status: 'format', remoteFormat: 2 });
    const same = { version: 'abc123', generatedAt: '2026-12-07T00:00:00Z', chaldea: { timestamp: 200 } };
    expect((await syncSiteData({ base: BASE, current: same, root, format: 2, fetchImpl: fakeFetch(siteFiles()) })).status).toBe('latest');
    expect((await syncSiteData({ base: BASE, current: { ...cur, generatedAt: '2027' }, root, format: 2, fetchImpl: fakeFetch(siteFiles()) })).status).toBe('latest');
    await expect(syncSiteData({ base: BASE, current: cur, root, format: 2, fetchImpl: fakeFetch(siteFiles({ sha256: 'a'.repeat(64) })) }))
      .rejects.toThrow(/校验/);
    expect(fs.readdirSync(root)).toEqual([]); // 校验失败不留目录
    const r = await syncSiteData({ base: BASE, current: cur, root, format: 2, fetchImpl: fakeFetch(siteFiles()) });
    expect(r.status).toBe('updated');
    expect(JSON.parse(fs.readFileSync(path.join(r.dir, 'data.json'), 'utf8')).version).toBe('abc123');
    expect(fs.readdirSync(root)).toEqual(['abc123-200']);
    // 内容版本相同、只有配套的 Chaldea 变了：也要下载（引擎数据才能跟着换），放在另一个目录
    const r2 = await syncSiteData({ base: BASE, current: { ...same, chaldea: { timestamp: 150 } }, root, format: 2, fetchImpl: fakeFetch(siteFiles()) });
    expect(r2.status).toBe('updated');
    const r3 = await syncSiteData({ base: BASE, current: cur, root, format: 2, fetchImpl: fakeFetch(siteFiles({ chaldea: 300, generatedAt: '2026-12-09T00:00:00Z' })) });
    expect(path.basename(r3.dir)).toBe('abc123-300');
  });

  it('引擎数据：只下载变了的文件，没变的从当前目录复制；版本不配套或要求更新的程序时不下载', async () => {
    const cur = chaldeaDir({ 'a.json': '{"a":1}', 'b.json': '{"b":1}' }, { timestamp: 100 });
    const next = chaldeaDir({ 'a.json': '{"a":1}', 'b.json': '{"b":2}', 'c.json': '[3]' }, { timestamp: 200 });
    const current = { dir: cur, manifest: JSON.parse(fs.readFileSync(path.join(cur, MANIFEST), 'utf8')) };
    const root = tmp();
    const f = fakeFetch(remoteEngine(next));
    // 网页数据要的是 250 这一版，网站上的是 200：不配套，不下载
    expect(await syncEngineData({ base: BASE, current, root, appVersion: '2.6.2', want: 250, fetchImpl: f }))
      .toEqual({ status: 'mismatch', timestamp: 200, want: 250 });
    expect(fs.readdirSync(root)).toEqual([]);
    const r = await syncEngineData({ base: BASE, current, root, appVersion: '2.6.2', want: 200, fetchImpl: f });
    expect(r.status).toBe('updated');
    expect(r.downloaded).toBe(3); // b、c、version.json
    expect(f.calls.some((u) => u.endsWith('engine/a.json'))).toBe(false);
    for (const x of ['a.json', 'b.json', 'c.json', 'version.json', MANIFEST])
      expect(fs.readFileSync(path.join(r.dir, x), 'utf8')).toBe(fs.readFileSync(path.join(next, x), 'utf8'));
    // 已是最新
    const now = { dir: r.dir, manifest: r.manifest };
    expect((await syncEngineData({ base: BASE, current: now, root, appVersion: '2.6.2', fetchImpl: f })).status).toBe('latest');
    // 新数据要求更新的程序
    const newer = chaldeaDir({ 'a.json': '{}' }, { timestamp: 300, minimalApp: '2.7.0' });
    expect(await syncEngineData({ base: BASE, current: now, root, appVersion: '2.6.2', want: 300, fetchImpl: fakeFetch(remoteEngine(newer)) }))
      .toEqual({ status: 'needApp', minimalApp: '2.7.0' });
    // 网站上的文件被改坏：校验不通过，不留临时目录
    const bad = remoteEngine(chaldeaDir({ 'a.json': '{"a":9}' }, { timestamp: 400 }));
    bad['engine/a.json'] = '{"a":8}';
    await expect(syncEngineData({ base: BASE, current: now, root, appVersion: '2.6.2', fetchImpl: fakeFetch(bad) })).rejects.toThrow(/校验/);
    expect(fs.readdirSync(root)).toEqual([path.basename(r.dir)]);
    // 清单里的文件名不能带路径
    const evil = remoteEngine(newer);
    const m = JSON.parse(evil['engine/' + MANIFEST]);
    m.minimalApp = '2.0.0';
    m.files['../x.json'] = { size: 1, sha256: 'a'.repeat(64) };
    evil['engine/' + MANIFEST] = JSON.stringify(m);
    await expect(syncEngineData({ base: BASE, current: now, root, appVersion: '2.6.2', fetchImpl: fakeFetch(evil) })).rejects.toThrow(/文件不对/);
  });

  // 客户端自带一对：网页数据（配 Chaldea 100）+ 引擎数据（100）
  function bundledPair() {
    const site = tmp();
    fs.writeFileSync(path.join(site, 'version.json'), JSON.stringify({ version: 'old111', generatedAt: '2026-12-07T00:00:00Z', format: 2, chaldea: { timestamp: 100 } }));
    fs.writeFileSync(path.join(site, 'data.json'), '{}');
    return { site, engine: chaldeaDir({ 'a.json': '{}' }, { timestamp: 100 }) };
  }
  const storeOf = (home, b, remote, o = {}) => dataStore({ home, bundledSite: b.site, bundledEngine: b.engine, format: 2, engineApp: '2.6.2', base: BASE, fetchImpl: fakeFetch(remote), ...o });

  it('Pages 落后时补检复用不变的引擎文件，校验失败、版本不兼容时不切换', async () => {
    for (const mode of ['changed','unchanged','invalid','incompatible']) {
      const b = bundledPair(), home = tmp();
      let builds = 0;
      const hash = crypto.createHash('md5').update('{}').digest('hex').slice(0, 6);
      const next = { timestamp: mode === 'unchanged' ? 100 : 200, minimalApp: mode === 'incompatible' ? '99' : '2',
        files: { 'a.json': { minHash: hash, minSize: 2 } } };
      fs.writeFileSync(path.join(b.engine, 'version.json'), JSON.stringify({ ...next, timestamp: 100 }));
      const atlas = { hash: 'new', timestamp: 9 };
      const pages = { ...JSON.parse(fs.readFileSync(path.join(b.site,'version.json'))), atlas };
      fs.writeFileSync(path.join(b.site,'version.json'), JSON.stringify(pages));
      const fetchImpl = async url => {
        if (url === CHALDEA_VERSION) return Response.json(next);
        if (url === ATLAS_INFO) return Response.json({ JP: atlas });
        if (url === BASE + 'version.json') return Response.json(pages);
        throw Error('重复下载 ' + url);
      };
      const generate = async ({out,engine}) => {
        builds++;
        expect(fs.readFileSync(path.join(engine,'a.json'),'utf8')).toBe('{}');
        fs.mkdirSync(out);
        const data = { ...pages, generatedAt:'2027', chaldea:{timestamp:200}, version:'cccccc', quests:[1], servants:[1], eventBond:{}, bondCampaigns:[] };
        fs.writeFileSync(path.join(out,'data.json'),JSON.stringify(data));
        fs.writeFileSync(path.join(out,'version.json'),JSON.stringify({ ...data, sha256: mode === 'invalid' ? 'invalid' : sha(JSON.stringify(data)) }));
      };
      const store = storeOf(home,b,{}, { fetchImpl, fallback: o => directUpdate({...o,generate}) });
      const [a,c] = await Promise.all([store.update(),store.update()]);
      expect(a).toBe(c);
      expect(builds).toBe(['changed','invalid'].includes(mode) ? 1 : 0);
      expect(store.site().version.chaldea.timestamp).toBe(mode === 'changed' ? 200 : 100);
      expect(store.engine().manifest.timestamp).toBe(store.site().version.chaldea.timestamp);
      expect(store.current().bundled).toBe(mode !== 'changed');
    }
  });

  it('手动和重新打开可以绕过缓存，正在下载时复用同一份请求', async () => {
    const b = bundledPair(), remote = { ...siteFiles(), ...remoteEngine(chaldeaDir({ 'a.json': '{}' }, { timestamp: 200 })) };
    const fetchImpl = fakeFetch(remote);
    const s = storeOf(tmp(), b, remote, { fetchImpl });
    const old = await s.update();
    expect(old.site.status).toBe('updated');
    expect(old.nextCheckAt - old.checkedAt).toBe(3600000);
    Object.assign(remote, siteFiles({version:'bee222', generatedAt:'2026-12-11T00:00:00Z'}));
    expect(await s.update()).toBe(old);
    const check = s.update({force:true});
    expect(s.update({force:true})).toBe(check);
    expect(s.update()).toBe(check);
    expect((await check).site.version.version).toBe('bee222');
    expect(fetchImpl.calls.filter(x => x === BASE + 'version.json')).toHaveLength(2);
  });

  it('站点格式比本机低或高都必须尝试本机补检，绝不能直接套用不兼容的内容', async () => {
    for (const format of [1, 7]) {
      const fallback = vi.fn(async () => null);
      const s = storeOf(tmp(), bundledPair(), siteFiles({format}), { fallback });
      expect((await s.update()).site).toEqual({status:'format', remoteFormat:format});
      expect(fallback).toHaveBeenCalledOnce();
      expect(s.current().bundled).toBe(true);
    }
  });

  it('失败五分钟内复用结果，到点并发复检只发一次请求，成功缓存一小时', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
    try {
      const remote = siteFiles({ sha256: 'a'.repeat(64) });
      const fetchImpl = fakeFetch(remote);
      const s = storeOf(tmp(), bundledPair(), remote, { fetchImpl });
      const first = await s.update();
      expect(first.site.status).toBe('error');
      expect(s.current().bundled).toBe(true);
      Object.assign(remote, siteFiles(), remoteEngine(chaldeaDir({ 'a.json': '{}' }, { timestamp: 200 })));
      clock.mockReturnValue(299999);
      expect(await s.update()).toBe(first);
      expect(fetchImpl.calls.filter(u => u === BASE + 'version.json')).toHaveLength(1);
      clock.mockReturnValue(300000);
      const next = s.update();
      expect(s.update()).toBe(next);
      const result = await next;
      expect(result.site.status).toBe('updated');
      expect(s.site().version.chaldea.timestamp).toBe(200);
      expect(s.engine().manifest.timestamp).toBe(200);
      expect(fetchImpl.calls.filter(u => u === BASE + 'version.json')).toHaveLength(2);
      clock.mockReturnValue(3899999);
      expect(await s.update()).toBe(result);
      clock.mockReturnValue(3900000);
      expect((await s.update()).site.status).toBe('latest');
      expect(fetchImpl.calls.filter(u => u === BASE + 'version.json')).toHaveLength(3);
    } finally {
      clock.mockRestore();
    }
  });

  it('两份数据一起切换；启动时清掉旧目录；自带的更新或格式不同时用自带的', async () => {
    const home = tmp(), b = bundledPair();
    const remote = { ...siteFiles(), ...remoteEngine(chaldeaDir({ 'a.json': '{"x":1}' }, { timestamp: 200 })) };
    const s = storeOf(home, b, remote);
    expect(s.current().bundled).toBe(true);
    const r = await s.update();
    expect(r.site.status).toBe('updated');
    expect(r.engine.status).toBe('updated');
    const cur = s.current();
    expect([cur.site.version.version, cur.site.version.chaldea.timestamp, cur.engine.manifest.timestamp]).toEqual(['abc123', 200, 200]);
    expect(await s.update()).toBe(r); // 同一小时内复用结果
    // 留一个没下载完的临时目录和一个旧目录，启动时清掉
    fs.mkdirSync(path.join(home, 'Data', 'site', '.part-x'));
    fs.mkdirSync(path.join(home, 'Data', 'engine', '50'));
    storeOf(home, b, remote).cleanup();
    expect(fs.readdirSync(path.join(home, 'Data', 'site'))).toEqual(['abc123-200']);
    expect(fs.readdirSync(path.join(home, 'Data', 'engine'))).toEqual(['200']);
    // 换成要格式 3 的新版客户端：下载的格式 2 不用
    expect(storeOf(home, b, remote, { format: 3 }).current().bundled).toBe(true);
    // 自带的数据更新（新版客户端）：用自带的那一对
    fs.writeFileSync(path.join(b.site, 'version.json'), JSON.stringify({ version: 'new999', generatedAt: '2027-01-01T00:00:00Z', format: 2, chaldea: { timestamp: 100 } }));
    expect(storeOf(home, b, remote).current().bundled).toBe(true);
    // 不检查更新
    expect((await storeOf(home, b, remote, { base: '' }).update()).site.status).toBe('off');
  });

  it('配套的引擎数据拿不到（下载失败、要新版程序、网站正在更新）：两份都不换，也不写切换记录', async () => {
    const site = siteFiles();
    const good = remoteEngine(chaldeaDir({ 'a.json': '{"x":1}' }, { timestamp: 200 }));
    const broken = { ...good, 'engine/a.json': '{"x":2}' };
    const needApp = remoteEngine(chaldeaDir({ 'a.json': '{"x":1}' }, { timestamp: 200, minimalApp: '2.7.0' }));
    const other = remoteEngine(chaldeaDir({ 'a.json': '{"x":1}' }, { timestamp: 300 }));
    for (const [engine, reason] of [[broken, 'error'], [needApp, 'needApp'], [other, 'mismatch'], [{}, 'none']]) {
      const home = tmp(), b = bundledPair();
      const s = storeOf(home, b, { ...site, ...engine });
      const r = await s.update();
      expect(r.site).toMatchObject({ status: 'held', reason });
      expect(s.current().bundled).toBe(true);
      expect(fs.existsSync(path.join(home, 'Data', 'current.json'))).toBe(false);
      // 下次启动清掉下好但没切换的网页数据
      storeOf(home, b, {}).cleanup();
      expect(fs.readdirSync(path.join(home, 'Data', 'site'))).toEqual([]);
    }
  });

  it('只有网页数据变了（配套的 Chaldea 没变）：只换网页数据，引擎数据沿用自带的', async () => {
    const home = tmp(), b = bundledPair();
    const s = storeOf(home, b, siteFiles({ chaldea: 100 }));
    const r = await s.update();
    expect(r.site.status).toBe('updated');
    expect(r.engine.status).toBe('latest');
    const cur = s.current();
    expect(cur.site.version.version).toBe('abc123');
    expect(cur.engine.bundled).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(home, 'Data', 'current.json'), 'utf8')).engine).toBeNull();
  });

  it('切换记录指向不配套的两份（比如旧版客户端各自切换过）：不用，回到自带的那一对', async () => {
    const home = tmp(), b = bundledPair();
    const siteDir = path.join(home, 'Data', 'site', 'abc123-200');
    fs.mkdirSync(siteDir, { recursive: true });
    const f = siteFiles();
    fs.writeFileSync(path.join(siteDir, 'data.json'), f['data.json']);
    fs.writeFileSync(path.join(siteDir, 'version.json'), f['version.json']);
    const engDir = path.join(home, 'Data', 'engine', '300');
    fs.cpSync(chaldeaDir({ 'a.json': '{}' }, { timestamp: 300 }), engDir, { recursive: true });
    fs.writeFileSync(path.join(home, 'Data', 'current.json'), JSON.stringify({ site: siteDir, engine: engDir }));
    expect(storeOf(home, b, {}).current().bundled).toBe(true);
    // 引擎换成配套的 200 就能用
    const eng200 = path.join(home, 'Data', 'engine', '200');
    fs.cpSync(chaldeaDir({ 'a.json': '{}' }, { timestamp: 200 }), eng200, { recursive: true });
    fs.writeFileSync(path.join(home, 'Data', 'current.json'), JSON.stringify({ site: siteDir, engine: eng200 }));
    expect(storeOf(home, b, {}).current().engine.manifest.timestamp).toBe(200);
  });
});

describe('本机服务', () => {
  const home = tmp();
  const web = tmp(), site = tmp();
  fs.writeFileSync(path.join(web, 'index.html'), '<html><head><title>t</title></head><body></body></html>');
  fs.mkdirSync(path.join(web, 'assets'));
  fs.writeFileSync(path.join(web, 'assets', 'x.js'), 'console.log(1)');
  fs.mkdirSync(path.join(web, 'data'));
  fs.writeFileSync(path.join(web, 'data', 'data.json'), '{"bundled":true}');
  fs.writeFileSync(path.join(tmpRoot, 'secret.txt'), 'secret');
  fs.writeFileSync(path.join(site, 'data.json'), '{"current":true}');
  let alive = 0, service, port, self;
  beforeAll(async () => {
  process.env.KITSUNA_HOME = home;
  const { createService } = await import('../scripts/client/service.mjs');
  service = createService({
    webRoot: web, siteData: () => site, clientInfo: { version: '9.9.9' },
    update: async () => ({ site: { status: 'updated', dir: 'C:\\secret', version: { version: 'v1', generatedAt: 'g' } }, engine: { status: 'latest' } }),
    onAlive: () => { alive++; },
    spawnWorker: () => fork(path.join(process.cwd(), 'tests/fixtures/local-solver/scripts/local-solver-worker.mjs'), [], { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }),
  });
  port = await service.listen([0]);
  self = `http://127.0.0.1:${port}`;
  });
  afterAll(() => service.close());
  // onData：收到第一段回应时调用（用来等计算子进程开始）
  const req = (p, { method = 'GET', host = `127.0.0.1:${port}`, origin, body, onData } = {}) => new Promise((resolve, reject) => {
    const headers = { host };
    if (origin) headers.origin = origin;
    if (body != null) headers['content-type'] = 'application/json';
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; onData?.(d); });
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
    });
    r.on('error', reject);
    r.end(body);
  });

  it('页面写入客户端标记；网页数据用当前那份', async () => {
    const r = await req('/');
    expect(r.status).toBe(200);
    expect(r.text).toContain('window.__KITSUNA_CLIENT__={"version":"9.9.9"}</script></head>');
    expect((await req('/data/data.json')).text).toBe('{"current":true}');
    expect((await req('/assets/x.js')).headers['cache-control']).toMatch(/immutable/);
    expect((await req('/data/data.json')).headers['cache-control']).toBe('no-cache');
  });

  it('只认本机地址的主机名；不能跳出网页目录', async () => {
    expect((await req('/', { host: 'evil.example:' + port })).status).toBe(403);
    expect((await req('/', { host: `localhost:${port}` })).status).toBe(200);
    for (const p of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/data/..%2f..%2fsecret.txt'])
      expect([403, 404]).toContain((await req(p)).status);
    expect((await req('/nothing.js')).status).toBe(404);
    expect((await req('/', { method: 'POST' })).status).toBe(405);
  });

  it('客户端接口：要同源 POST；更新结果不带本机路径', async () => {
    expect((await req('/__client/alive', { method: 'POST', body: '{}' })).status).toBe(403);
    expect((await req('/__client/alive', { method: 'POST', body: '{}', origin: 'http://evil.example' })).status).toBe(403);
    expect((await req('/__client/alive', { method: 'POST', body: '{}', origin: self })).status).toBe(200);
    expect(alive).toBe(1);
    const u = await req('/__client/update', { method: 'POST', body: '{}', origin: self });
    expect(JSON.parse(u.text).site).toMatchObject({ status: 'updated', version: 'v1' });
    expect(u.text).not.toContain('secret');
  });

  it('账号目录和实战计算沿用开发服务器的插件', async () => {
    const list = await req('/__profile', { method: 'POST', body: '{"op":"list"}', origin: self });
    expect(list.status).toBe(200);
    expect(JSON.parse(list.text).locations[0].dir).toBe(path.join(home, 'Accounts'));
    expect((await req('/__profile', { method: 'POST', body: '{"op":"list"}', origin: 'http://evil.example' })).status).toBe(403);
    // 假的计算子进程：先报进度，收到停止后返回榜单
    const body = JSON.stringify({ runToken: 'tok' });
    let started;
    const progress = new Promise((r) => { started = r; });
    const solve = req('/__kitsuna/solve', { method: 'POST', body, origin: self, onData: (d) => { if (d.includes('progress')) started(); } });
    await progress;
    expect((await req('/__kitsuna/stop', { method: 'POST', body, origin: self })).status).toBe(202);
    const lines = (await solve).text.trim().split('\n').map((s) => JSON.parse(s));
    expect(lines.at(-1)).toEqual({ type: 'done', result: { stats: { stopReason: 'cancelled' } } });
  });
});

describe('账号抓取（桌面版）', () => {
  const fake = path.join(process.cwd(), 'tests/fixtures/fake-capture.mjs');
  let captureRunner;
  beforeAll(async () => { ({ captureRunner } = await import('../scripts/client/capture.mjs')); });
  // 用假的抓取脚本代替 powershell + capture.ps1，不碰模拟器
  const make = () => {
    const out = tmp(), mark = tmp();
    process.env.FAKE_CAPTURE_MARK = mark;
    return { out, mark, cap: captureRunner({ script: 'unused', outDir: out, command: [process.execPath, fake] }) };
  };

  it('检查环境；抓到后返回文件内容，原始文件留在输出目录', async () => {
    const { out, cap } = make();
    process.env.FAKE_CAPTURE = 'ok';
    expect((await cap.check()).ok).toBe(true);
    process.env.FAKE_CAPTURE = 'notready';
    expect((await cap.check()).ok).toBe(false);
    process.env.FAKE_CAPTURE = 'ok';
    const seen = [];
    const r = await cap.start((l) => seen.push(l));
    expect(r).toMatchObject({ ok: true, name: 'kitsuna-account-test.json' });
    expect(JSON.parse(r.text).kitsunaCapture).toBe(1);
    expect(seen.some((l) => /登录到主界面/.test(l))).toBe(true);
    expect(fs.existsSync(path.join(out, 'kitsuna-account-test.json'))).toBe(true);
    expect(cap.busy()).toBe(false);
  });

  it('没抓到、或者 done 文件指向输出目录外面：都不算成功', async () => {
    const { cap } = make();
    process.env.FAKE_CAPTURE = 'fail';
    expect((await cap.start()).ok).toBe(false);
    process.env.FAKE_CAPTURE = 'outside';
    expect((await cap.start()).ok).toBe(false);
  });

  it('同一目录的别名可以导入，但不能沿目录联接读到外部文件', async () => {
    const dir = tmp(), out = path.join(dir, 'actual'), alias = path.join(dir, 'alias');
    fs.mkdirSync(out);
    fs.symlinkSync(out, alias, 'junction');
    fs.symlinkSync(tmp(), path.join(out, 'external'), 'junction');
    const cap = captureRunner({ script: 'unused', outDir: alias, command: [process.execPath, fake] });
    process.env.FAKE_CAPTURE = 'alias';
    expect((await cap.start()).ok).toBe(true);
    process.env.FAKE_CAPTURE = 'linkedOutside';
    expect((await cap.start()).ok).toBe(false);
  });

  it('重复停止等待原脚本恢复，清理结束前只能抓一次', async () => {
    const { mark, cap } = make();
    process.env.FAKE_CAPTURE = 'hang';
    const p = cap.start();
    await new Promise((r) => setTimeout(r, 600));
    expect(cap.busy()).toBe(true);
    await expect(cap.start()).rejects.toThrow(/已经在抓取/);
    const stopping = Promise.all([cap.stop(), cap.stop()]);
    expect(cap.busy()).toBe(true);
    expect((await stopping).every(r => r.ok)).toBe(true);
    expect(fs.readFileSync(path.join(mark, 'restored'), 'utf8')).toBe('original');
    expect((await p).ok).toBe(false);
    expect(fs.existsSync(path.join(mark, 'restored'))).toBe(true);
    expect(cap.busy()).toBe(false);
  });

  it('本机服务的抓取接口：同源 POST，逐行返回进度，最后返回文件内容', async () => {
    process.env.KITSUNA_HOME = tmp();
    const { createService } = await import('../scripts/client/service.mjs');
    const web = tmp();
    fs.writeFileSync(path.join(web, 'index.html'), '<html><head></head></html>');
    const { cap } = make();
    const service = createService({ webRoot: web, siteData: () => web, clientInfo: {}, update: async () => ({}), capture: cap });
    const port = await service.listen([0]);
    const self = `http://127.0.0.1:${port}`;
    const post = (body, origin = self) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, path: '/__client/capture', method: 'POST', agent: false,
        headers: { host: `127.0.0.1:${port}`, origin, 'content-type': 'application/json' } }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { text += d; });
        res.on('end', () => resolve({ status: res.statusCode, text }));
      });
      r.on('error', reject);
      r.end(JSON.stringify(body));
    });
    try {
      expect((await post({ op: 'start' }, 'http://evil.example')).status).toBe(403);
      process.env.FAKE_CAPTURE = 'ok';
      expect(JSON.parse((await post({ op: 'check' })).text).ok).toBe(true);
      const r = await post({ op: 'start' });
      const msgs = r.text.trim().split('\n').map((s) => JSON.parse(s));
      expect(msgs.some((m) => m.type === 'log' && /登录到主界面/.test(m.text))).toBe(true);
      expect(msgs.at(-1)).toMatchObject({ type: 'done', name: 'kitsuna-account-test.json' });
      expect(JSON.parse(msgs.at(-1).text).kitsunaCapture).toBe(1);
      process.env.FAKE_CAPTURE = 'fail';
      expect(JSON.parse((await post({ op: 'start' })).text.trim().split('\n').at(-1)).type).toBe('error');
    } finally {
      await service.close();
    }
  });
});
