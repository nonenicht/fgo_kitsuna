// 调度只能改变先后。始终留出证明时间，剩余队列可借用空闲进程。
// 按进程实际占用毫秒累计欠额，避免一次三秒的深搜和一次短检查被算成等量工作。
export function proofShare({ found, filled, gap, idleMs, small, stalled }) {
  if (!found) return idleMs >= 30000 ? 0.3 : 0.1;
  let share = gap <= 0.01 ? 0.7 : gap <= 0.05 ? 0.5 : 0.3;
  if (!filled) share = Math.min(share, 0.4);
  if (small) share = Math.max(share, 0.7);
  share += Math.min(0.6, Math.floor(idleMs / 30000) * 0.2);
  if (stalled) share -= 0.15;
  return Math.max(0.1, Math.min(0.9, Math.round(share * 100) / 100));
}

// 有限等待后让完整搜索优先领取所有可用进程。改善可延后切换，分数和候选数均有限。
// 这些秒数只改变顺序。单个证明需要等待时，快搜仍可借用空闲进程。
export function proofWaitMs({found,filled,gap}) {
  return 1000*(!found ? 480 : filled && gap<=.01 ? 60 : gap<=.05 ? 120 : 180);
}
export function preferProof(state) {
  return state.idleMs>=proofWaitMs(state);
}

export function workerBalance(now = Date.now) {
  let debt = 0, last = now(), exact = 0, fast = 0, share = 0.1;
  function update(next = share) {
    const t = now();
    const dt = Math.max(0,t-last);
    debt = Math.max(-3000,Math.min(3000,debt + dt * (share * (exact + fast) - exact)));
    last = t;
    share = next;
  }
  return {
    prefer(next, capacity) {
      update(next);
      // 防止长片同时占满所有进程。单进程通过累计欠额轮换。
      if (capacity > 1 && exact >= Math.ceil(next * capacity)) return false;
      return debt > 0 || (debt === 0 && exact < next * (exact + fast));
    },
    start(isExact) {
      update();
      if (isExact) exact++; else fast++;
      return () => {
        update();
        if (isExact) exact--; else fast--;
      };
    },
  };
}

