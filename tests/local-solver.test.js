import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { localSolver } from '../scripts/local-solver.mjs';

// 只调用中间件，不开启监听端口。合法格式但缺账号时，子进程应在启动引擎之前拒绝。
async function request({ plugin = localSolver(), root = process.cwd(), url = '/solve', onWrite, remoteAddress = '127.0.0.1', host = 'localhost:5173', origin = 'http://localhost:5173',
  method = 'POST', type = 'application/json', body = '{}' } = {}) {
  let handle;
  plugin.configureServer({
    config: { root },
    middlewares: { use(path, fn) { expect(path).toBe('/__kitsuna'); handle = fn; } },
  });
  const req = Object.assign(Readable.from([Buffer.from(body)]), {
    url, socket: { remoteAddress }, method, headers: { host, origin, 'content-type': type },
  });
  return new Promise((resolve, reject) => {
    let text = '';
    const headers = {};
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      setHeader(k, v) { headers[k] = v; },
      write(data) { text += data; onWrite?.(data); },
      end(data = '') {
        this.writableEnded = true;
        this.emit('close');
        resolve({ status: this.statusCode, text: text + data, headers });
      },
    });
    handle(req, res).catch(reject);
  });
}

describe('实战本机入口', () => {
  it('拒绝非本机、伪造主机名及跨源请求', async () => {
    for (const options of [
      { remoteAddress: '192.0.2.10' },
      { host: 'example.org', origin: 'http://example.org' },
      { origin: 'http://localhost:5174' }, { origin: 'null' },
    ]) expect((await request(options)).status).toBe(403);
  });
  it('只接受 JSON POST', async () => {
    expect((await request({ method: 'GET' })).status).toBe(415);
    expect((await request({ type: 'text/plain' })).status).toBe(415);
    expect((await request({ body: '{' })).status).toBe(400);
  });
  it('只有本机同源、同一任务的停止请求能让原连接返回最终榜单', async () => {
    const plugin = localSolver();
    const root = join(process.cwd(), 'tests/fixtures/local-solver');
    let ready;
    const running = new Promise(resolve => { ready = resolve; });
    const body = JSON.stringify({ runToken: 'current' });
    const pending = request({ plugin, root, body, onWrite(data) {
      if (JSON.parse(data).type === 'progress') ready();
    } });
    await running;
    const stop = options => request({ plugin, root, url: '/stop', body, ...options });
    try {
      expect((await stop({ origin: 'http://example.org' })).status).toBe(403);
      expect((await stop({ body: '{}' })).status).toBe(409);
      expect((await stop({ body: '{"runToken":"previous"}' })).status).toBe(409);
    } finally {
      expect((await stop()).status).toBe(202);
    }
    const lines = (await pending).text.trim().split('\n').map(s => JSON.parse(s));
    expect(lines.at(-1)).toEqual({ type: 'done', result: { stats: { stopReason: 'cancelled' } } });
  });
  it('主搜索、降配和打法审核并行，同类排斥，停止主搜索不取消另外两项', async () => {
    const plugin = localSolver();
    const root = join(process.cwd(), 'tests/fixtures/local-solver');
    const start = (body) => {
      let ready;
      const running = new Promise(resolve => { ready = resolve; });
      const pending = request({ plugin, root, body: JSON.stringify(body), onWrite(data) {
        if (JSON.parse(data).type === 'progress') ready();
      } });
      return { running, pending };
    };
    const main = start({ runToken: 'main' });
    await main.running;
    const side = start({ runToken: 'side', playbookRequest: {} });
    await side.running;
    const refine=start({runToken:"refine",refine:{}});await refine.running;
    const busy = (body) => request({ plugin, root, body: JSON.stringify(body) });
    expect((await busy({ runToken: 'main2' })).status).toBe(409);
    expect((await busy({ runToken: 'side2', playbookRequest: {} })).status).toBe(409);
    const stop = (runToken) => request({ plugin, root, url: '/stop', body: JSON.stringify({ runToken }) });
    expect((await busy({runToken:'other',refine:{}})).status).toBe(409);
    for(const [id,job] of [['main',main],['refine',refine],['side',side]]){
      expect((await stop(id)).status).toBe(202);
      const lines=(await job.pending).text.trim().split('\n').map(JSON.parse);
      expect(lines.at(-1)).toEqual({type:'done',result:{stats:{stopReason:'cancelled'}}});
    }
  });
  it('通过独立进程返回输入错误，结果不可缓存', async () => {
    const r = await request({ remoteAddress: '::1' });
    expect(r.status).toBe(200);
    expect(r.headers['Cache-Control']).toBe('no-store');
    const lines = r.text.trim().split('\n').map(s => JSON.parse(s));
    expect(lines.map(m => m.type)).toEqual(['status', 'error']);
    expect(lines[1].message).toMatch(/账号/);
  });
});

