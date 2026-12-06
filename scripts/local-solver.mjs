// 仅挂到本机 Vite 开发服务器。每次调用启动独立进程，关闭页面即停止。
// 浏览器只能传计算输入。可执行文件、缓存目录和游戏数据路径均由服务器决定。
import { fork } from 'node:child_process';
import { join } from 'node:path';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const maxBytes = 128 * 1024 * 1024;

// spawnWorker：桌面版传入自己的启动方式（同一个 exe 换角色运行）；开发服务器用默认的 fork。
// onActive(true/false)：有实战计算在跑时通知桌面版，计算中不要自动退出。
export function localSolver({ spawnWorker, onActive } = {}) {
  let active = null, runToken = null;
  return {
    name: 'kitsuna-local-solver',
    apply: 'serve',
    configureServer(server) {
      server.httpServer?.on('close', () => { if (active?.connected) active.disconnect(); });
      server.middlewares.use('/__kitsuna', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const reject = (status, msg) => {
          res.statusCode = status;
          res.end(msg);
        };
        const host = req.headers.host ?? '';
        if (!loopback.has(req.socket.remoteAddress) || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ||
            req.headers.origin !== 'http://' + host) return reject(403, '只能在本机同源页面使用实战计算');
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return reject(415, '需要 JSON 请求');
        if (req.url !== '/solve' && req.url !== '/stop') return reject(404, '未知操作');
        let input;
        try {
          const parts = [];
          let size = 0;
          for await (const part of req) {
            size += part.length;
            if (size > maxBytes) return reject(413, '输入过大，请检查账号快照');
            parts.push(part);
          }
          input = JSON.parse(Buffer.concat(parts).toString('utf8'));
        } catch {
          return reject(400, '无法读取计算输入');
        }
        if (res.destroyed) return;
        if (req.url === '/stop') {
          if (!active?.connected || !runToken || input?.runToken !== runToken) return reject(409, '本次任务已结束或停止凭据不匹配');
          active.send({ type: 'stop' }, err => {
            if (err) return reject(409, '无法通知求解进程，请检查榜单是否已返回');
            res.statusCode = 202;
            res.end();
          });
          return;
        }
        if (input?.runToken != null && (typeof input.runToken !== 'string' || !input.runToken.length || input.runToken.length > 256))
          return reject(400, '停止凭据无效');
        if (active) return reject(409, '本机已有实战计算，请等待完成或先停止');
        const root = server.config.root;
        const child = spawnWorker ? spawnWorker() : fork(join(root, 'scripts/local-solver-worker.mjs'), [], {
          cwd: root, execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        });
        active = child;
        onActive?.(true);
        runToken = input?.runToken ?? null;
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        const send = (msg) => {
          if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(msg) + '\n');
        };
        const heartbeat = setInterval(() => send({ type: 'alive' }), 15000);
        const disconnect = () => {
          clearInterval(heartbeat);
          if (child.connected) child.disconnect();
        };
        res.on('close', disconnect);
        child.on('message', (msg) => {
          send(msg);
          if (msg.type === 'done' || msg.type === 'error') res.end();
        });
        const finish = () => {
          clearInterval(heartbeat);
          if (active === child) { active = null; runToken = null; onActive?.(false); }
          send({ type: 'error', message: '本地求解进程异常退出，请检查引擎和数据' });
          if (!res.writableEnded && !res.destroyed) res.end();
        };
        child.once('error', finish);
        child.once('exit', finish);
        send({ type: 'status', message: '正在读取本地游戏数据并启动 Laplace…' });
        child.send(input);
      });
    },
  };
}

