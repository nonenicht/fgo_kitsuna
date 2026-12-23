// 本机开发服务器及桌面客户端。主搜索独立，交互核验可在同一版数据内短时复用引擎。
// 浏览器只能传计算输入。可执行文件、缓存目录和游戏数据路径均由服务器决定。
import {randomUUID} from 'node:crypto';
import {manualSkills} from '../src/solver/manualSkills.js';
import {routes} from './clear-routes.mjs';
import {probeSession} from './probe-reuse.mjs';
import {readHistory} from './search-history.mjs';
import {interactiveSlot} from './interactive-slot.mjs';
import {freemem} from 'node:os';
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
export function localSolver({ spawnWorker, solverDataKey, onActive, onMain } = {}) {
  const idle=interactiveSlot();
  const slots = { main: null, side: null, refine:null, playbook:null,route:null };
  const probes=probeSession();
  let practicalMain=null; // 仅保留正在运行的那一轮的输入和可核验条目。
  const tokens = new Map(); // 停止凭据 → 子进程
  // 待确认结果只留在本机服务。确认时只接收选择，不接收页面填写的分数或通关结论。
  const decisions = new Map();
  const syncScore=(origin,score)=>{
    if(!origin?.connected || slots.main!==origin || !Number.isSafeInteger(score))return false;
    if(practicalMain?.child===origin&&score<=practicalMain.referenceScore)return false;
    origin.send({type:'verifiedManualBest',score},()=>{});
    return true;
  };
  return {
    name: 'kitsuna-local-solver',
    apply: 'serve',
    configureServer(server) {
      const newWorker=()=>spawnWorker?spawnWorker():fork(join(server.config.root,'scripts/local-solver-worker.mjs'),[],{
        cwd:server.config.root,execArgv:[],windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],
      });
      server.httpServer?.on('close', () => { idle.clear();for (const c of Object.values(slots)) if (c?.connected) c.disconnect(); });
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
        if (req.url !== '/solve' && req.url !== '/stop' && req.url !== '/routes' && req.url !== '/history' && req.url !== '/prepare' && req.url !== '/manual-choice' && req.url !== '/manual-skills') return reject(404, '未知操作');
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
        if (!input || typeof input!=='object' || Array.isArray(input))return reject(400,'计算输入需要对象');
        // 预热只接受版本信息，不接收引擎指令或路径。忙或内存不足时直接略过。
        delete input._interactive;
        delete input._prepareEngine;
        delete input._sideAlone;
        const key=()=>solverDataKey&&input.version!=null ? JSON.stringify([solverDataKey(),input.version]) : null;
        if(req.url==='/manual-skills'){
          try{
            const dirs=solverDataKey?.();
            const dir=Array.isArray(dirs)?dirs[0]:process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist';
            const table=manualSkills(dir);
            res.setHeader('Content-Type','application/json; charset=utf-8');
            return res.end(JSON.stringify(table));
          }catch{return reject(503,'暂时无法读取本机技能资料，核验时会再检查。')}
        }
        if(req.url==='/manual-choice'){
          const x=decisions.get(input.ticket);
          if(!x||!input.runToken||x.run!==input.runToken||typeof input.accept!=='boolean')
            return reject(409,'未找到本轮待确认的打法，请重新核验。');
          decisions.delete(input.ticket);
          if(input.accept&&x.stamp!==JSON.stringify(solverDataKey?.()))
            return reject(409,'本机游戏数据已更新，请刷新后重新核验。');
          // 待确认条目不持有旧轮的子进程和账号快照。即便重复使用同一个 runToken 也不能串轮。
          const origin=x.identity&&x.identity===practicalMain?.identity?practicalMain.child:null;
          const synced=input.accept&&syncScore(origin,x.proof.score);
          res.setHeader('Content-Type','application/json; charset=utf-8');
          return res.end(JSON.stringify(input.accept?{...x.proof,allowMainBest:true,synced}:{declined:true}));
        }
        if(req.url==='/prepare'){
          const stamp=key();
          const reserve=Math.max(2,Number(input.keepFreeGB)||0);
          if(stamp&&!slots.main&&!slots.refine&&!idle.touch(stamp,reserve)&&freemem()>(reserve+0.8)*2**30){
            const w=newWorker();
            if(idle.park(w,stamp,reserve))w.send({_prepareEngine:true},err=>{if(err&&w.connected)w.disconnect()});
            else if(w.connected)w.disconnect();
          }
          res.statusCode=204;res.end();return;
        }
        if(req.url==='/routes'){
          try{const result=routes(input.id).api(input);res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(result))}
          catch(e){return reject(400,'清场记录暂不可用，请检查断点编号和本机存储。'+(e.code||''))}
        }
        if(req.url==='/history'){
          try{const page=readHistory(input);res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(page))}
          catch{return reject(404,'找不到本机历史。请核对编号，旧版没有保存完整记录。')}
        }
        // 运行中给同轮主搜索插入参考前排。只有求解进程按原始快照算出的值才生效。
        // 复用主进程及其生命周期，不占核验或降配槽位，不让控制请求的关闭中止主搜索。
        if (req.url === '/solve' && input && (Object.hasOwn(input, 'applyReference')||Object.hasOwn(input,'practicalControl'))) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          const reply=(status,body)=>{
            if(res.destroyed||res.writableEnded)return;
            res.statusCode=status;
            res.end(JSON.stringify(body));
          };
          const source=practicalMain;
          if(!source?.child.connected || source.token!==input.runToken || source.stopping || source.single)
            return reply(409,{message:'本轮普通多面本搜索未运行或已结束，请重新确认。'});
          const id=++source.serial;
          const pause=Object.hasOwn(input,'practicalControl'),key=pause?'control':'pending';
          if(source[key])return reply(409,{message:pause?'上一次暂停或继续请求还在处理中。':'正在计算上一套参考打法，请等羁绊结果返回。'});
          let message;
          if(pause){
            if(!['pause','resume'].includes(input.practicalControl)||Object.hasOwn(input,'applyReference'))
              return reply(400,{message:'请选择暂停或继续计算。'});
            message={type:'practicalControl',id,action:input.practicalControl};
          }else{
            const ref=input.applyReference;
            if(ref?.enabled!==true||!Array.isArray(ref.cells)||ref.cells.length<3)
              return reply(400,{message:'请启用参考打法并填好前排三人。'});
            message={type:'applyReference',id,reference:{enabled:true,cells:ref.cells.slice(0,3)}};
          }
          source[key]={id,reference:message.reference,reply};
          const failed=()=>{
            if(source[key]?.id!==id)return;
            source[key]=null;
            reply(409,{message:'无法通知本轮求解进程，请检查搜索是否已结束。'});
          };
          try{source.child.send(message,err=>{if(err)failed();});}
          catch{failed();}
          return;
        }
        if (req.url === '/stop') {
          const target = typeof input?.runToken === 'string' ? tokens.get(input.runToken) : null;
          if (!target?.connected) return reject(409, '本次任务已结束或停止凭据不匹配');
          if(practicalMain?.child===target)practicalMain.stopping=true;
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
        const reviewStamp=manual?.draft?JSON.stringify(solverDataKey?.()):null;
        let origin=null;
        if(kind==='refine' && source && source.token && manual?.sourceRunToken===source.token){
          const entry=source.backup.get(JSON.stringify([manual.entry?.ids,manual.entry?.mysticCode, manual.entry?.position??null,manual.entry?.formChoice??manual.entry?.route?.formChoice??null]));
          if(entry||manual.draft){
            origin=source.child;
            const {account,version,settings,practical,battleOptions,restr}=source.input;
            input.account=account;input.version=version;
            input.practicalRecheck={...manual,entry,request:{settings,practical,battleOptions,restr}};
          }
        }
        // 只有本轮主搜索能收发试伤缓存。其他入口不能提供或读取它。
        delete input.localProbes;
        const saveProbes=kind==='main'&&spawnWorker?probes.begin(input):null;
        if(kind==='main'){
          idle.clear();
          if(slots.refine?.hasAhead&&slots.refine.connected)slots.refine.send({type:'yieldAhead'},()=>{});
        }
        const stamp=kind==='refine'&&(input.practicalRecheck||input.practicalRefine)?key():null;
        // 主搜索运行期间不提前启动。手动核验完成后只有仍空余两台引擎的空间才短暂保留。
        if(stamp)input._interactive=true;
        if(stamp&&!slots.main&&manual&&!manual.draft)input._sideAlone=true;
        const child=(stamp&&idle.take(stamp))||newWorker();
        if(kind==='refine')child.hasAhead=!!input._sideAlone;
        slots[kind] = child;
        if (kind === 'main') onMain?.(input, child);
        if(kind==='main' && input.practical && input.runToken)
          practicalMain={child,token:input.runToken,input,identity:{},referenceScore:-Infinity,backup:new Map(),single:input.practical.waves===1,serial:0};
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
          if (kind === 'main') onMain?.(null);
          if(practicalMain?.child===child){
            practicalMain.pending?.reply(409,{message:'本轮搜索已结束，参考打法未能应用。'});
            practicalMain.control?.reply(409,{message:'本轮搜索已结束，无法暂停或继续。'});
            practicalMain=null;
          }
          if(runToken!=null&&tokens.get(runToken)===child)tokens.delete(runToken);
          onActive?.(Object.values(slots).some(Boolean));
        };
        const receive = (msg) => {
          // 活动请求由桌面端的联动接口单独接收，结果不能进入实战输出流。
          if(msg.type==='linkedReply')return;
          if(msg.type==='localProbes'){
            if(slots.main===child)saveProbes?.(msg.book);
            return;
          }
          if(msg.type==='practicalPause'){
            const main=practicalMain, pending=main?.control;
            if(main?.child!==child || (msg.id!=null && pending?.id!==msg.id))return;
            if(msg.id!=null)main.control=null;
            if(msg.closed||typeof msg.paused!=='boolean')
              return pending?.reply(409,{message:msg.message||'暂停或继续未能应用。'});
            send({type:msg.type,paused:msg.paused});
            if(msg.id!=null)pending.reply(200,{ok:true,paused:msg.paused});
            return;
          }
          if(msg.type==='referenceApplied'){
            const main=practicalMain, pending=main?.pending;
            if(main?.child!==child || !pending || pending.id!==msg.id)return;
            main.pending=null;
            if(!Number.isFinite(msg.reference?.score))
              return pending.reply(msg.closed?409:400,{message:msg.message||'未能计算参考打法羁绊。'});
            // 同轮后续手动核验也按新的参考前排计算，保留它原有的队伍和关卡限制。
            const {settings,practical}=main.input;
            main.referenceScore=msg.reference.score;
            main.input.settings={...settings,reference:pending.reference};
            main.input.practical={...practical,s:{...practical.s,reference:pending.reference}};
            return pending.reply(200,{ok:true,reference:msg.reference});
          }
          if(practicalMain?.child===child&&msg.type==='questWaves'&&msg.waves===1)practicalMain.single=true;
          const rows=msg.result?.practical?.backup;
          if(practicalMain?.child===child && Array.isArray(rows)){
            practicalMain.backup.clear();
            for(const row of rows)if(row.kind==='layoutsFailed' && row.jobs>0)
              practicalMain.backup.set(JSON.stringify([row.ids,row.mysticCode, row.position??null,row.formChoice??row.route?.formChoice??null]),row);
          }
          const proof=msg.result?.practicalRecheck;
          if(msg.type==='done' && proof?.ok===true && Number.isSafeInteger(proof.score)){
            if(manual?.draft&&proof.review?.length&&proof.entry){
              const ticket=randomUUID();
              if(decisions.size>=32)decisions.delete(decisions.keys().next().value);
              decisions.set(ticket,{run:manual.sourceRunToken,identity:origin?source.identity:null,proof,stamp:reviewStamp});
              msg.result.practicalRecheck={ok:true,allowMainBest:false,review:proof.review,ticket,
                bond:proof.entry.bond,simulationTurns:proof.entry.verification?.fixedPlan?.fixedTurns};
            }else if(proof.allowMainBest!==false){
              proof.synced=syncScore(origin,proof.score);
            }
          }
          if(msg.type!=='done'&&msg.type!=='error'){send(msg);return;}
          clearInterval(heartbeat);
          const reusable=msg._interactive && stamp && !res.destroyed &&
            msg.type==='done' && slots[kind]===child;
          delete msg._interactive;
          if(reusable){
            const reserve=Math.max(1,Number(input.practicalRefine?.keepFreeGB??manual?.request?.practical?.s?.keepFreeGB??2)||0);
            const memory=slots.main?Math.max(reserve,Number(practicalMain?.input?.practical?.s?.keepFreeGB??2)||0)+1.5:reserve;
            if(idle.park(child,stamp,memory)){
              res.off('close',disconnect);
              child.off('message',receive);
              child.off('error',finish);
              child.off('exit',finish);
            }
          }
          release();
          send(msg);
          if(!res.writableEnded&&!res.destroyed)res.end();
        };
        child.on('message',receive);
        const finish = () => {
          clearInterval(heartbeat);
          release();
          send({ type: 'error', message: '本地求解进程异常退出，请检查引擎和数据' });
          if (!res.writableEnded && !res.destroyed) res.end();
        };
        child.once('error', finish);
        child.once('exit', finish);
        send({ type: 'status', message: '正在读取本地游戏数据并启动 Laplace…' });
        child.send(input,err=>{if(err)finish()});
      });
    },
  };
}

