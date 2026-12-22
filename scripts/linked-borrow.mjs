import {checkEngineOptions} from '../src/solver/battleOptions.js';

// 主搜索仍独占其引擎池的管理权。仅在收到活动核验请求时才会调用这里。
// 不创建新的搜索，也不触碰主搜索的进度、成绩或剪枝下限。
export function linkedBorrower({pool, ready, quest, send, signal, activityOnly=false}) {
  let running = null;
  return async ({type, id, request, more}) => {
    if (type === 'linkedCancel') {
      if (running?.id === id) running.controller.abort();
      return;
    }
    const reply = body => send({type:'linkedReply', id, body});
    if (signal.aborted || running)
      return reply({retry:true, error:'主引擎正在收尾，稍后自动继续活动核验。'});
    const q = request?.quest;
    if (!['planCheck','planSearch'].includes(request?.mode) || q?.id !== quest.id ||
        q.phase !== quest.phase || (q.enemyHash ?? null) !== (quest.enemyHash ?? null))
      return reply({retry:true, error:'活动与当前战斗关卡版本不同，等待独立引擎。'});
    const controller = new AbortController();
    running = {id, controller};
    try {
      checkEngineOptions(ready, true, request.options ?? {});
      const result = await pool.borrow(request, controller.signal, {activityOnly, more:more===true});
      if (!controller.signal.aborted) reply(result);
    } catch {
      if (!controller.signal.aborted) reply({failed:true});
    } finally {
      running = null;
    }
  };
}
