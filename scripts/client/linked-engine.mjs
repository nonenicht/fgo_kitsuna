// 空间足够时用一个低优先级进程。主搜索占满内存时，一次只借用现有引擎池的一份请求。
import { loadPlacementData } from './linked-ce.mjs';
import { constants, freemem, setPriority } from 'node:os';
import { EnginePool } from '../../src/solver/engine.js';
import { checkEngineOptions } from '../../src/solver/battleOptions.js';
import { ENGINE_MB, KEEP_FREE_GB, keepBytes, stopAndSpeed } from '../../src/solver/practicalSettings.js';

const positive = n => Number.isSafeInteger(n) && n > 0;
const object = v => v != null && typeof v === 'object' && !Array.isArray(v);
const allowed = new Set(['mode', 'quest', 'team', 'mysticCode', 'options', 'plan', 'detail']);
function valid(q) {
  // 服务只接受战斗输入。引擎路径、数据目录、缓存和进程数均由桌面端指定。
  if (!object(q) || !Object.keys(q).every(k => allowed.has(k)) ||
      !['planCheck', 'planSearch'].includes(q.mode)) return false;
  const { quest, team, plan, options, mysticCode } = q;
  return positive(quest?.id) && (quest.phase == null || positive(quest.phase)) &&
    (quest.enemyHash == null || typeof quest.enemyHash === 'string' && /^[a-zA-Z0-9_-]{0,128}$/.test(quest.enemyHash)) &&
    Array.isArray(team) && team.length >= 3 && team.length <= 6 &&
    team.every((m, i) => (i >= 3 && m == null) || positive(m?.svtId)) &&
    (mysticCode == null || positive(mysticCode.id)) && (options == null || object(options)) &&
    Array.isArray(plan?.waves) && plan.waves.length > 0 && plan.waves.length <= 3 &&
    plan.waves.every(w => object(w) && (w.np == null || Array.isArray(w.np) && w.np.length <= 3 &&
      w.np.every(i => Number.isInteger(i) && i >= 0 && i < 3)));
}

const pressure = { status: 503, body: { retry: true, error: '正在切换核验引擎，稍后自动继续。' } };
const stopped = { status: 200, body: { ok: false, cancelled: true, error: '活动核验已停止' } };
const fail = (status, error) => ({ status, body: { error } });

export function linkedEngine({ options, free = freemem, log = () => {}, idleMs = 30000, watchMs = 1000,
  makePool = o => new EnginePool(o), prioritize = pid => setPriority(pid, constants.priority.PRIORITY_LOW) }) {
  let slot = null, mainKeep = null, expandable = false, closed = false;
  let child = null, pending = null, serial = 0, activityOnly = false;
  // 联动先退让。主搜索可以再增加一个引擎时，还要给它留出这份空间。
  const need = (keep, starting) => keepBytes(Math.max(keep, mainKeep ?? 0)) +
    (Number(starting) + Number(expandable)) * ENGINE_MB * 2 ** 20;
  const room = (keep, starting) => free() >= need(keep, starting);
  const waiting = keep => ({
    status:503, body:{retry:true, error:`活动核验等待内存，当前空闲 ${(free()/2**30).toFixed(2)} GB，独立核验需 ${(need(keep,true)/2**30).toFixed(2)} GB。关闭占用内存较多的程序后会自动继续，也可调低「给电脑留的空闲内存」后重新开算。`},
  });
  // 只在活动优先、主引擎仍可借用时，避免内存刚过线就反复创建和回收独立进程。
  // 两次采样之间照常核验，不阻塞任务。余量充足时直接开，主搜索结束后也无需等。
  let recovering = null;
  function shouldShare(keep, token) {
    const left = free() - need(keep, !slot);
    if (left < 0) {
      if (activityOnly) recovering = { token };
      return true;
    }
    if (!slot && activityOnly && child?.connected && recovering?.token === token &&
        left < ENGINE_MB * 2 ** 20) {
      const now = performance.now();
      recovering.since ??= now;
      if (now - recovering.since < watchMs) return true;
    }
    recovering = null;
    return false;
  }
  function release(s, reason = stopped) {
    if (!s || slot !== s) return;
    if (activityOnly && reason === pressure) recovering = { token: s.token };
    slot = null;
    s.end = reason;
    clearTimeout(s.idle);
    clearInterval(s.watch);
    s.pool.cancel(); // 也会唤醒还在等进程就绪、或正等待重放的请求。
  }
  function main(input, worker) {
    pending?.cancel(pressure);
    child = input?.practical && input.practical.waves !== 1 ? worker : null;
    activityOnly = !!input?.practical?.activityOnly;
    const speed = input && stopAndSpeed({ ...input.settings, ...input.practical?.s });
    mainKeep = speed?.keepFreeGB ?? null;
    expandable = !!speed && speed.engines !== 1;
    if (input) release(slot, pressure); // 让主搜索按原本可用的内存启动。
    recovering = null;
  }
  // 暂停、页面关闭只撤回这一份。主搜索结束时交还队首，下一轮重试走独立引擎。
  function borrow(worker, token, request, res, more) {
    const id = ++serial;
    return new Promise(resolve => {
      const finish = result => {
        if (pending?.id !== id) return false;
        pending = null;
        worker.off('message', receive);
        worker.off('disconnect', gone);
        res.off('close', abort);
        resolve(result);
        return true;
      };
      const receive = msg => {
        if (msg.type !== 'linkedReply' || msg.id !== id) return;
        if (!msg.body || msg.body.failed)
          return finish(fail(502, '活动编成核验失败，请检查引擎和数据后重试。'));
        finish({status:200, body:{...msg.body, sharedEngine:true}});
      };
      const gone = () => finish(pressure);
      const cancel = reason => {
        if (!finish(reason) || !worker.connected) return;
        try { worker.send({type:'linkedCancel', id}, () => {}); } catch { /* 主进程已退出 */ }
      };
      const abort = () => cancel(stopped);
      pending = {id, token, cancel};
      worker.on('message', receive);
      worker.once('disconnect', gone);
      res.once('close', abort);
      if (res.destroyed) return abort();
      try { worker.send({type:'linkedCheck', id, request, more}, err => { if (err) gone(); }); }
      catch { gone(); }
    });
  }
  let profileDir,profiles;
  async function handle(body, res) {
    if (closed) return stopped;
    const { op, runToken, request, keepFreeGB = KEEP_FREE_GB } = body ?? {};
    if (typeof runToken !== 'string' || !runToken.length || runToken.length > 256)
      return fail(400, '活动核验凭据无效');
    if (op === 'ceProfiles') {
      const {ids,event}=body;
      if(!Array.isArray(ids)||ids.length>512||!ids.every(Number.isSafeInteger)||!Number.isSafeInteger(event))
        return fail(400,'请检查活动和概念礼装编号');
      try{
        const dir=options().dataDir;
        if(!profiles||profileDir!==dir){
          profileDir=dir;
          profiles=loadPlacementData(dir);
        }
        const get=await profiles;
        return {status:200,body:{profiles:get(ids,event)}};
      }catch(e){profiles=null;log('活动礼装数据读取失败 '+e.message);return fail(500,'无法读取活动礼装属性')}
    }
    if (op === 'stop') {
      if ((slot && slot.token !== runToken) || (pending && pending.token !== runToken))
        return fail(409, '活动核验凭据不匹配');
      pending?.cancel(stopped);
      release(slot);
      return { status: 200, body: { ok: true } };
    }
    if (op !== 'check' || !valid(request) || !Number.isFinite(keepFreeGB) || keepFreeGB < 0.5 || keepFreeGB > 64)
      return fail(400, '请检查活动核验的关卡、前排和打法');
    if (slot?.busy || pending) return { status: 409, body: { retry: true, error: '上一份活动编成正在核验。' } };
    if (slot && slot.token !== runToken) release(slot);
    if (shouldShare(keepFreeGB, runToken)) {
      release(slot, pressure);
      return child?.connected ? borrow(child, runToken, request, res, activityOnly && body.more === true) : waiting(keepFreeGB);
    }
    let s = slot;
    const abort = () => release(s);
    try {
      if (!s) {
        const pool = makePool({ ...options(), workers: 1 });
        slot = s = { pool, token: runToken };
        // 内存降低时，正在进行的一次核验可以做完，下一次再按可用内存选引擎。
        s.watch = setInterval(() => { if (!s.busy && !room(s.keep, false)) release(s, pressure); }, watchMs);
        s.watch.unref?.();
      }
      clearTimeout(s.idle);
      s.busy = true;
      s.keep = keepFreeGB;
      res.once('close', abort);
      if (res.destroyed) { release(s); return stopped; }
      if (!s.ready) {
        // 两榜联动给普通战斗让路。活动优先下，实际核验也属于主任务。
        const ready = s.pool.start();
        const pid = s.pool.workers[0]?.proc.pid;
        if (pid && !activityOnly) {
          try { prioritize(pid); }
          catch (e) { ready.catch(() => {}); throw e; }
        }
        s.ready = await ready;
      }
      if (s.end) return s.end;
      checkEngineOptions(s.ready, true, request.options ?? {});
      const result = await s.pool.request(request);
      return s.end ?? { status: 200, body: result };
    } catch (e) {
      if (s?.end) return s.end;
      log('活动战斗核验异常 ' + e.message);
      release(s);
      return fail(502, '活动战斗核验异常，请检查本地引擎和数据后重试。');
    } finally {
      res.off('close', abort);
      if (s && slot === s) {
        s.busy = false;
        // 不给进行中的核验设整队时限。只有等不到下一份工作才回收。
        if (!room(s.keep, false)) release(s, pressure);
        else {
          s.idle = setTimeout(() => release(s), idleMs);
          s.idle.unref?.();
        }
      }
    }
  }
  return { handle, main, close() { closed = true; pending?.cancel(stopped); child = null; release(slot); } };
}
