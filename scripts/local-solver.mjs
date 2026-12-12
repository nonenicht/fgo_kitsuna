// 仅挂到本机 Vite 开发服务器。每次调用启动独立进程，关闭页面即停止。
// 浏览器只能传计算输入。可执行文件、缓存目录和游戏数据路径均由服务器决定。
import {routes} from './clear-routes.mjs';
import {readHistory} from './search-history.mjs';
import { fork } from 'node:child_process';
import { join } from 'node:path';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const maxBytes = 128 * 1024 * 1024;

// spawnWorker：桌面版传入自己的启动方式（同一个 exe 换角色运行）；开发服务器用默认的 fork。
// onActive(true/false)：有实战计算在跑时通知桌面版，计算中不要自动退出。
// 主搜索、降配、打法审核和其他核对各有独立进程与停止凭据。
// 备选榜的手动核验（practicalRecheck）和精细降配共用一个位子：一次只跑一个，第二个回 409（用户 2026-12-11）。
const SIDE = ['refine', 'practicalRefine', 'practicalRecheck', 'traceRequest', 'playbookRequest', 'rearRequest', 'rearCheck', 'ceRequest', 'inspectQuest'];
export const isSideJob = (input) => SIDE.some((k) => input?.[k] != null);
export function localSolver({ spawnWorker, onActive } = {}) {
  const slots = { main: null, side: null, refine:null, playbook:null,route:null };
  let practicalMain=null; // 仅保留正在运行的那一轮的输入和可核验条目。
  const tokens = new Map(); // 停止凭据 → 子进程
  return {
    name: 'kitsuna-local-solver',
    apply: 'serve',
    configureServer(server) {
      server.httpServer?.on('close', () => { for (const c of Object.values(slots)) if (c?.connected) c.disconnect(); });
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
        if (req.url !== '/solve' && req.url !== '/stop' && req.url !== '/routes' && req.url !== '/history') return reject(404, '未知操作');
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
        if(req.url==='/routes'){
          try{const result=routes(input.id).api(input);res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(result))}
          catch(e){return reject(400,'清场记录暂不可用，请检查断点编号和本机存储。'+(e.code||''))}
        }
        if(req.url==='/history'){
          try{const page=readHistory(input);res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(page))}
          catch{return reject(404,'找不到本机历史。请核对编号，旧版没有保存完整记录。')}
        }
        if (req.url === '/stop') {
          const target = typeof input?.runToken === 'string' ? tokens.get(input.runToken) : null;
          if (!target?.connected) return reject(409, '本次任务已结束或停止凭据不匹配');
          target.send({ type: 'stop' }, err => {
            if (err) return reject(409, '无法通知求解进程，请检查榜单是否已返回');
            res.statusCode = 202;
            res.end();
          });
          return;
        }
        if (input?.runToken != null && (typeof input.runToken !== 'string' || !input.runToken.length || input.runToken.length > 256))
          return reject(400, '停止凭据无效');
        const kind = input?.routeReview?'route':input?.refine || input?.practicalRefine || input?.practicalRecheck ? 'refine' : input?.playbookRequest ? 'playbook' : isSideJob(input) ? 'side' : 'main';
        if (slots[kind]) return reject(409, kind === 'main' ? '本机已有实战计算，请等待完成或先停止'
          : '本机已有同类任务在算，请等待该任务结束');
        if (input?.runToken != null && tokens.has(input.runToken)) return reject(409, '停止凭据重复');
        // 使用主进程真正发过的条目及开算时的输入。独立核验仍可在原轮结束后进行。
        const manual=input.practicalRecheck;
        const source=practicalMain;
        let origin=null;
        if(kind==='refine' && source && source.token && manual?.sourceRunToken===source.token){
          const entry=source.backup.get(JSON.stringify([manual.entry?.ids,manual.entry?.mysticCode, manual.entry?.position??null]));
          if(entry||manual.draft){
            origin=source.child;
            const {account,version,settings,practical,battleOptions,restr}=source.input;
            input.account=account;input.version=version;
            input.practicalRecheck={...manual,entry,request:{settings,practical,battleOptions,restr}};
          }
        }
        const root = server.config.root;
        const child = spawnWorker ? spawnWorker() : fork(join(root, 'scripts/local-solver-worker.mjs'), [], {
          cwd: root, execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        });
        slots[kind] = child;
        if(kind==='main' && input.practical && input.runToken)
          practicalMain={child,token:input.runToken,input,backup:new Map()};
        onActive?.(true);
        const runToken = input?.runToken ?? null;
        if (runToken != null) tokens.set(runToken, child);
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
        const release=()=>{
          if(slots[kind]!==child)return;
          slots[kind]=null;
          if(practicalMain?.child===child)practicalMain=null;
          if(runToken!=null&&tokens.get(runToken)===child)tokens.delete(runToken);
          onActive?.(Object.values(slots).some(Boolean));
        };
        child.on('message', (msg) => {
          const rows=msg.result?.practical?.backup;
          if(practicalMain?.child===child && Array.isArray(rows)){
            practicalMain.backup.clear();
            for(const row of rows)if(row.kind==='layoutsFailed' && row.jobs>0)
              practicalMain.backup.set(JSON.stringify([row.ids,row.mysticCode, row.position??null]),row);
          }
          const proof=msg.result?.practicalRecheck;
          if(msg.type==='done' && proof?.ok===true && proof.allowMainBest!==false && Number.isSafeInteger(proof.score) &&
             origin?.connected && slots.main===origin)
            origin.send({type:'verifiedManualBest',score:proof.score},()=>{});
          if(msg.type==='done'||msg.type==='error')release();
          send(msg);
          if (msg.type === 'done' || msg.type === 'error') res.end();
        });
        const finish = () => {
          clearInterval(heartbeat);
          release();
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

