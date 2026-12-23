// 桌面版的本机服务。只监听 127.0.0.1，提供：
//   网页文件（客户端自带的网页版产物；/data/data.json 换成当前在用的网页数据）
//   /__profile   账号目录（沿用开发服务器的插件 scripts/profile-store.mjs）
//   /__kitsuna   实战计算（沿用 scripts/local-solver.mjs）
//   /__client    客户端自己的接口：alive（窗口还开着）、update（启动时的数据更新结果）、capture（从模拟器抓取账号）、
//                home（数据目录：查看、选择新位置、确认、撤销，见 home.mjs）
// 两个插件原来挂在 Vite 上，这里给它们一个同样接口的小适配器，行为和 npm run dev 一致。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { localSolver } from '../local-solver.mjs';
import { localProfiles } from '../profile-store.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * @param {object} o
 *   webRoot     网页文件目录
 *   siteData()  返回当前网页数据目录（里面有 data.json、version.json）
 *   clientInfo  写进页面的 window.__KITSUNA_CLIENT__
 *   spawnWorker 启动实战计算子进程的方法（给 localSolver）
 *   linked      活动周回联动的核验服务（linked-engine.mjs）
 *   update()    启动时的数据更新（返回 Promise）
 *   onAlive()   页面报平安时调用
 *   onActive(b) 实战计算开始 / 结束
 *   capture     账号抓取（scripts/client/capture.mjs 的 captureRunner），没有就不提供
 *   home        数据目录接口（scripts/client/home.mjs 的 homeApi），没有就不提供
 */
export function createService({ webRoot, siteData, clientInfo, spawnWorker, solverDataKey, update, onAlive, onActive, linked, capture, home, log = () => {} }) {
  const routes = [];
  const server = http.createServer(handle);
  let port = 0;
  const adapter = {
    config: { root: webRoot },
    httpServer: server,
    middlewares: { use(prefix, fn) { routes.push({ prefix, fn }); } },
  };
  localProfiles().configureServer(adapter);
  localSolver({ spawnWorker, solverDataKey, onActive, onMain: linked?.main }).configureServer(adapter);
  routes.push({ prefix: '/__client', fn: clientApi });

  // 只认 127.0.0.1 / localhost 加本服务端口的 Host，挡住借别的域名指过来的请求（DNS 重绑定）。
  const hostOk = (host) => host === `127.0.0.1:${port}` || host === `localhost:${port}`;

  async function handle(req, res) {
    try {
      if (!loopback.has(req.socket.remoteAddress) || !hostOk(req.headers.host ?? '')) {
        res.statusCode = 403;
        return res.end('forbidden');
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      const url = req.url ?? '/';
      for (const { prefix, fn } of routes) {
        if (url === prefix || url.startsWith(prefix + '/') || url.startsWith(prefix + '?')) {
          // 和 Vite（connect）一样：交给插件时去掉前缀
          req.originalUrl = url;
          req.url = url.slice(prefix.length) || '/';
          if (!req.url.startsWith('/')) req.url = '/' + req.url;
          return await fn(req, res, () => { res.statusCode = 404; res.end(); });
        }
      }
      return serveFile(req, res, url);
    } catch (e) {
      log('请求出错 ' + (e.stack ?? e));
      if (!res.headersSent) res.statusCode = 500;
      if (!res.writableEnded) res.end();
    }
  }

  async function readBody(req, limit = 1 << 20) {
    const parts = [];
    let size = 0;
    for await (const p of req) {
      if ((size += p.length) > limit) throw Error('请求太大');
      parts.push(p);
    }
    return parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {};
  }

  async function clientApi(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method !== 'POST' || req.headers.origin !== 'http://' + req.headers.host) {
      res.statusCode = 403;
      return res.end('{}');
    }
    if (req.url === '/linked' && linked) {
      if (req.headers['content-type'] !== 'application/json') {
        res.statusCode = 415;
        return res.end('{"error":"需要 JSON 请求"}');
      }
      if (Number(req.headers['content-length']) > 1 << 20) {
        res.statusCode = 413;
        return res.end('{"error":"活动核验输入过大"}');
      }
      const input = await readBody(req).catch(() => null);
      if (res.destroyed) return;
      const reply = await linked.handle(input, res);
      if (res.destroyed || res.writableEnded) return;
      res.statusCode = reply.status;
      return res.end(JSON.stringify(reply.body));
    }
    const body = await readBody(req).catch(() => ({}));
    if (req.url === '/capture' && capture) return captureApi(body, res);
    if (req.url === '/home' && home) {
      try { return res.end(JSON.stringify(await home(body))); }
      catch (e) { res.statusCode = 409; return res.end(JSON.stringify({ error: e.message })); }
    }
    if (req.url === '/alive') {
      onAlive?.();
      return res.end('{}');
    }
    if (req.url === '/update') {
      const r = await update({ force: body?.force === true });
      // 只回状态，不回本机路径
      const brief = (x) => x && { status: x.status, reason: x.reason, message: x.message, minimalApp: x.minimalApp, remoteFormat: x.remoteFormat,
        version: x.version?.version, generatedAt: x.version?.generatedAt, timestamp: x.manifest?.timestamp, downloaded: x.downloaded };
      return res.end(JSON.stringify({ site: brief(r.site), engine: brief(r.engine),
        checkedAt: r.checkedAt, nextCheckAt: r.nextCheckAt, githubStatus: r.githubStatus, fallbackFailed: r.fallbackFailed }));
    }
    res.statusCode = 404;
    res.end('{}');
  }

  // 账号抓取。op：check（只检查环境）、start（抓取，逐行返回进度，最后返回抓到的文件内容）、stop（中途停止并恢复模拟器）
  async function captureApi(body, res) {
    const op = body?.op;
    if (op === 'check') return res.end(JSON.stringify(await capture.check().catch((e) => ({ ok: false, lines: [e.message] }))));
    if (op === 'stop') return res.end(JSON.stringify(await capture.stop()));
    if (op !== 'start') { res.statusCode = 400; return res.end('{}'); }
    if (capture.busy()) { res.statusCode = 409; return res.end(JSON.stringify({ error: '已经在抓取了' })); }
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    const send = (m) => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(m) + '\n'); };
    let finished = false;
    // 页面关了或刷新了：停掉抓取，恢复模拟器设置
    res.on('close', () => { if (!finished && capture.busy()) capture.stop().catch(() => {}); });
    const r = await capture.start((text) => send({ type: 'log', text })).catch((e) => ({ ok: false, lines: [e.message] }));
    finished = true;
    send(r.ok ? { type: 'done', name: r.name, text: r.text } : { type: 'error', message: r.lines.at(-1) ?? '抓取没有成功' });
    res.end();
  }

  function serveFile(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      return res.end();
    }
    let rel;
    try { rel = decodeURIComponent(url.split(/[?#]/)[0]); } catch { rel = null; }
    if (rel == null || rel.includes('\0')) {
      res.statusCode = 400;
      return res.end();
    }
    if (rel.endsWith('/')) rel += 'index.html';
    let base = webRoot;
    // 网页数据换成当前在用的那份（可能是自动更新下载的）
    if (rel === '/data/data.json' || rel === '/data/version.json') {
      base = siteData();
      rel = rel.slice('/data'.length);
    }
    const file = path.resolve(base, '.' + path.posix.normalize(rel));
    if (file !== path.resolve(base) && !file.startsWith(path.resolve(base) + path.sep)) {
      res.statusCode = 403;
      return res.end();
    }
    let stat;
    try { stat = fs.statSync(file); } catch { stat = null; }
    if (!stat?.isFile()) {
      res.statusCode = 404;
      return res.end('not found');
    }
    const ext = path.extname(file).toLowerCase();
    res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
    // 带哈希的打包文件可以长期缓存，其它（页面、数据）每次都要重新确认
    res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (rel === '/index.html') {
      const html = fs.readFileSync(file, 'utf8').replace('</head>',
        `<script>window.__KITSUNA_CLIENT__=${JSON.stringify(clientInfo).replace(/</g, '\\u003c')}</script></head>`);
      const body = Buffer.from(html, 'utf8');
      res.setHeader('Content-Length', body.length);
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    res.setHeader('Content-Length', stat.size);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  return {
    server,
    /** 监听 127.0.0.1:port。port 为数组时依次尝试。返回实际端口。 */
    async listen(ports) {
      for (const p of [].concat(ports)) {
        try {
          await new Promise((ok, no) => {
            server.once('error', no);
            server.listen(p, '127.0.0.1', () => { server.off('error', no); ok(); });
          });
          port = server.address().port;
          return port;
        } catch (e) {
          if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
        }
      }
      throw Error('本机端口都被占用：' + [].concat(ports).join('、'));
    },
    async close() {
      linked?.close();
      // 关窗口时还在抓取：先停掉并恢复模拟器设置
      if (capture?.busy()) await capture.stop().catch(() => {});
      return new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); });
    },
  };
}
