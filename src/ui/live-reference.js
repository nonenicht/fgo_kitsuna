import { referenceFront } from '../solver/referenceFront.js';

// 仅发送本轮凭据、三位前排及其可选礼装。分数必须由本机服务按开算时的条件计算。
export function frontOnly(reference) {
  return {
    enabled: true,
    cells: referenceFront(reference).map(({kind,id,ce,stats})=>({
      kind,id,ces:[ce,null],...(stats && Number.isSafeInteger(ce) && {ceStats:[stats,null]}),
    })),
  };
}

async function control(input,signal) {
  const res = await fetch('/__kitsuna/solve', {
    method:'POST', redirect:'error', credentials:'omit', signal,
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(input),
  });
  const text = await res.text();
  let reply;
  try { reply=JSON.parse(text); } catch { throw Error(text.slice(0,200)||'本机服务没有返回结果。'); }
  if(!res.ok || !reply?.ok)throw Error(reply?.message || '未收到本机服务确认。');
  return reply;
}

export async function setSearchPause(runToken,paused,signal){
  const reply=await control({runToken,practicalControl:paused?'pause':'resume'},signal);
  if(reply.paused!==paused)throw Error('未确认当前计算状态。');
}

export async function sendLiveReference(runToken, reference, signal) {
  if (!runToken || !reference?.enabled) throw Error('请先启用参考打法。');
  const reply=await control({runToken,applyReference:frontOnly(reference)},signal);
  if (!Number.isSafeInteger(reply.reference?.score) || !Number.isFinite(reply.reference?.bond))
    throw Error('未收到有效的参考羁绊。');
  return reply.reference;
}

// 主搜索推送和提交确认是两条连接。旧轮、较低的确认不能覆盖当前结果。
// 已收的手动核验结果在 mergeRechecks 处按当前门槛过滤。
export function applyToSnapshot(p, token, applied) {
  if(!applied || p?.ctx?.runToken!==token || (p.reference?.score??-Infinity)>applied.row.score)return p;
  const ref=applied.input, req=p.ctx.request;
  const request={...req,settings:{...req.settings,reference:ref}};
  if(req.practical?.bondSettings) request.practical={...req.practical,
    bondSettings:{...req.practical.bondSettings,reference:ref}};
  return {...p,reference:applied.row,ctx:{...p.ctx,request}};
}
