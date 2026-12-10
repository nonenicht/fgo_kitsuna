// 桌面版的数据目录（scripts/client/home.mjs，SPEC 第 10 节 2026-12-09）。
// 全部用临时目录；环境变量和路径都显式传入，不碰真实的 %LOCALAPPDATA%\FGO_Kitsuna。
import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { POINTER, COPYING, inspectDir, resolveHome, homeState, planHome, homeApi } from '../scripts/client/home.mjs';

const roots = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kitsuna-home-')); roots.push(d); return d; };
afterAll(() => { for (const d of roots) fs.rmSync(d, { recursive: true, force: true }); });
const put = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
// 一份像样的旧数据：账号、断点、Edge 的本地设置和缓存、日志
function seed(home) {
  put(path.join(home, 'Accounts', 'a1', 'profile.kitsuna'), '{"id":"a1"}');
  put(path.join(home, 'Search', 'local.key'), 'k');
  put(path.join(home, 'EdgeProfile', 'Default', 'Local Storage', 'leveldb', '000001.log'), 'settings');
  put(path.join(home, 'EdgeProfile', 'Default', 'Cache', 'Cache_Data', 'big'), 'cache');
  put(path.join(home, 'EdgeProfile', 'lockfile'), '');
  put(path.join(home, 'logs', 'client.log'), 'log');
}
const pointer = (base) => JSON.parse(fs.readFileSync(path.join(base, POINTER), 'utf8'));

describe('数据目录', () => {
  it('分辨目录：不存在、空、已有 Kitsuna 数据、没复制完、别的文件', () => {
    const d = tmp();
    expect(inspectDir(path.join(d, 'none'))).toBe('missing');
    expect(inspectDir(d)).toBe('empty');
    put(path.join(d, POINTER), '{}');
    expect(inspectDir(d)).toBe('empty'); // 只有位置记录也算空
    put(path.join(d, 'photo.jpg'));
    expect(inspectDir(d)).toBe('other');
    fs.mkdirSync(path.join(d, 'Accounts'));
    expect(inspectDir(d)).toBe('kitsuna');
    put(path.join(d, COPYING));
    expect(inspectDir(d)).toBe('incomplete');
  });

  it('启动时：环境变量优先；没有记录用默认位置；记录指向可用目录就用它', () => {
    const local = tmp(), other = tmp();
    const base = path.join(local, 'FGO_Kitsuna');
    expect(resolveHome({ env: { LOCALAPPDATA: local, KITSUNA_HOME: other } })).toMatchObject({ home: other, source: 'env' });
    expect(resolveHome({ env: { LOCALAPPDATA: local } })).toMatchObject({ home: base, base, source: 'default' });
    seed(other);
    put(path.join(base, POINTER), JSON.stringify({ home: other }));
    const r = resolveHome({ env: { LOCALAPPDATA: local } });
    expect(r).toMatchObject({ home: other, source: 'pointer' });
    expect(r.warning).toBeUndefined();
    expect(homeState(r)).toMatchObject({ home: other, pending: null, canChange: true, isDefault: false });
    expect(homeState(resolveHome({ env: { LOCALAPPDATA: local, KITSUNA_HOME: other } })).canChange).toBe(false);
  });

  it('设定的目录用不了（移动硬盘没接）：这次暂用默认位置并提示，记录保留，接上后恢复', () => {
    const local = tmp(), gone = path.join(tmp(), 'D-drive', 'Kitsuna-Data');
    const base = path.join(local, 'FGO_Kitsuna');
    put(path.join(base, POINTER), JSON.stringify({ home: gone }));
    const r = resolveHome({ env: { LOCALAPPDATA: local } });
    expect(r.home).toBe(base);
    expect(r.warning).toMatch(/现在用不了/);
    expect(homeState(r).pending).toBeNull(); // 不显示成“待生效”
    expect(pointer(base).home).toBe(gone);
    seed(gone);
    expect(resolveHome({ env: { LOCALAPPDATA: local } }).home).toBe(gone);
  });

  it('换到空目录：确认后只写记录；下次启动才复制（跳过浏览器缓存和锁文件），旧目录保留', async () => {
    const local = tmp(), target = path.join(tmp(), 'Kitsuna-Data');
    const base = path.join(local, 'FGO_Kitsuna');
    seed(base);
    const resolved = resolveHome({ env: { LOCALAPPDATA: local } });
    const api = homeApi({ resolved, programDir: path.join(tmp(), 'Kitsuna-next'), pick: async () => target });
    const plan = await api({ op: 'pick' });
    expect(plan).toMatchObject({ home: target, copy: true });
    expect(fs.existsSync(path.join(base, POINTER))).toBe(false); // 选了还没确认，不写记录
    await expect(api({ op: 'apply', token: 'wrong' })).rejects.toThrow('请重新选择位置');
    const state = await api({ op: 'apply', token: plan.token });
    expect(state).toMatchObject({ home: base, pending: { home: target, copy: true } });
    expect(fs.readdirSync(target)).toEqual([]); // 运行中不复制
    // 下次启动
    const next = resolveHome({ env: { LOCALAPPDATA: local } });
    expect(next).toMatchObject({ home: target, source: 'pointer', copied: base });
    expect(fs.readFileSync(path.join(target, 'Accounts', 'a1', 'profile.kitsuna'), 'utf8')).toBe('{"id":"a1"}');
    expect(fs.existsSync(path.join(target, 'Search', 'local.key'))).toBe(true);
    expect(fs.existsSync(path.join(target, 'EdgeProfile', 'Default', 'Local Storage', 'leveldb', '000001.log'))).toBe(true);
    expect(fs.existsSync(path.join(target, 'EdgeProfile', 'Default', 'Cache'))).toBe(false);
    expect(fs.existsSync(path.join(target, 'EdgeProfile', 'lockfile'))).toBe(false);
    expect(fs.existsSync(path.join(target, POINTER))).toBe(false);
    expect(fs.existsSync(path.join(target, COPYING))).toBe(false);
    expect(fs.existsSync(path.join(base, 'Accounts', 'a1', 'profile.kitsuna'))).toBe(true); // 旧的不删
    expect(pointer(base)).not.toHaveProperty('copyFrom'); // 只复制一次
    expect(resolveHome({ env: { LOCALAPPDATA: local } })).toMatchObject({ home: target, copied: null });
  });

  it('换到已有 Kitsuna 数据的目录：不复制，直接用；撤销后记录改回现在的目录', async () => {
    const local = tmp(), existing = tmp();
    const base = path.join(local, 'FGO_Kitsuna');
    seed(base); seed(existing);
    fs.writeFileSync(path.join(existing, 'Accounts', 'a1', 'profile.kitsuna'), '{"id":"d-drive"}');
    const resolved = resolveHome({ env: { LOCALAPPDATA: local } });
    const api = homeApi({ resolved, programDir: tmp(), pick: async () => existing });
    const plan = await api({ op: 'pick' });
    expect(plan.copy).toBe(false);
    expect((await api({ op: 'apply', token: plan.token })).pending).toEqual({ home: existing, copy: false });
    expect((await api({ op: 'cancel' })).pending).toBeNull();
    expect(fs.existsSync(path.join(base, POINTER))).toBe(false);
    const again = await api({ op: 'pick' });
    await api({ op: 'apply', token: again.token });
    expect(resolveHome({ env: { LOCALAPPDATA: local } })).toMatchObject({ home: existing, copied: null });
    expect(fs.readFileSync(path.join(existing, 'Accounts', 'a1', 'profile.kitsuna'), 'utf8')).toBe('{"id":"d-drive"}');
  });

  it('选的文件夹里有别的文件：改用里面的 FGO_Kitsuna 子目录', () => {
    const current = tmp(), mixed = tmp();
    put(path.join(mixed, 'photo.jpg'));
    expect(planHome({ picked: mixed, current })).toEqual({ home: path.join(mixed, 'FGO_Kitsuna'), copy: true });
    put(path.join(mixed, 'FGO_Kitsuna', 'notes.txt'));
    expect(() => planHome({ picked: mixed, current })).toThrow('请选一个空文件夹');
  });

  it('不能选：现在的目录、程序文件夹里面、现在目录的里面或外层、没复制完的目录', () => {
    const current = tmp(), program = tmp(), parent = tmp();
    expect(() => planHome({ picked: current, current })).toThrow('这就是现在的数据目录');
    expect(() => planHome({ picked: path.join(program, 'data'), current, programDir: program })).toThrow('程序文件夹');
    expect(() => planHome({ picked: path.join(current, 'sub'), current })).toThrow('不能在现在的数据目录里面');
    // 选的目录本身像 Kitsuna 数据目录，又包含现在的目录
    const inner = path.join(parent, 'old');
    seed(inner);
    fs.mkdirSync(path.join(parent, 'Accounts'));
    expect(() => planHome({ picked: parent, current: inner })).toThrow('也不能包含它');
    const half = tmp();
    put(path.join(half, COPYING));
    expect(() => planHome({ picked: half, current })).toThrow('没复制完');
    expect(() => planHome({ picked: 'relative/dir', current })).toThrow('请选一个文件夹');
  });

  it('复制中途出错：退回原目录并提示；复制了一半的目录带标记，以后不能选，也不会被当成数据目录', async () => {
    const local = tmp(), target = path.join(tmp(), 'new');
    const base = path.join(local, 'FGO_Kitsuna');
    seed(base);
    const resolved = resolveHome({ env: { LOCALAPPDATA: local } });
    const api = homeApi({ resolved, pick: async () => target });
    const plan = await api({ op: 'pick' });
    await api({ op: 'apply', token: plan.token });
    const broken = (from, to, o) => { fs.cpSync(from, to, o); if (from.endsWith("Accounts")) throw Error("磁盘满了"); };
    const r = resolveHome({ env: { LOCALAPPDATA: local }, cp: broken });
    expect(r).toMatchObject({ home: base, source: 'default' });
    expect(r.warning).toMatch(/没有完成（磁盘满了）/);
    expect(fs.existsSync(path.join(base, POINTER))).toBe(false);
    expect(inspectDir(target)).toBe('incomplete');
    expect(() => planHome({ picked: target, current: base })).toThrow('没复制完');
    put(path.join(base, POINTER), JSON.stringify({ home: target }));
    expect(resolveHome({ env: { LOCALAPPDATA: local } })).toMatchObject({ home: base });
  });

  it('本机服务：/__client/home 只接受同源 POST；页面不能直接传路径', async () => {
    const local = tmp(), target = tmp(), web = tmp();
    fs.writeFileSync(path.join(web, 'index.html'), '<html><head></head><body></body></html>');
    process.env.KITSUNA_HOME = tmp(); // 账号目录插件读它，指向临时目录
    const { createService } = await import('../scripts/client/service.mjs');
    const resolved = resolveHome({ env: { LOCALAPPDATA: local } });
    const service = createService({ webRoot: web, siteData: () => web, clientInfo: { version: 't', dataHome: true }, update: async () => ({}),
      spawnWorker: () => null, home: homeApi({ resolved, pick: async () => target }) });
    const port = await service.listen([0]);
    const self = `http://127.0.0.1:${port}`;
    const post = (body, origin = self) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, path: '/__client/home', method: 'POST',
        headers: { host: `127.0.0.1:${port}`, origin, 'content-type': 'application/json' }, agent: false }, (res) => {
        let text = ''; res.setEncoding('utf8'); res.on('data', (d) => { text += d; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
      });
      r.on('error', reject); r.end(JSON.stringify(body));
    });
    try {
      expect((await post({ op: 'get' }, 'http://evil.example')).status).toBe(403);
      expect((await post({ op: 'get' })).json).toMatchObject({ home: path.join(local, 'FGO_Kitsuna'), isDefault: true, canChange: true });
      // 传进来的路径不起作用：只认上一步选出来的方案编号
      expect((await post({ op: 'apply', token: 'x', home: 'C:\\Windows' })).json.error).toBe('请重新选择位置');
      const plan = (await post({ op: 'pick' })).json;
      expect(plan).toMatchObject({ home: target, copy: true });
      expect((await post({ op: 'apply', token: plan.token })).json.pending).toEqual({ home: target, copy: true });
    } finally { await service.close(); }
  });
});
