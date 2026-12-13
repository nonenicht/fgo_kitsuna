// 备选榜的手动核验（界面这边，SPEC 第 10 节 2026-12-11）：哪些行给按钮、通过后怎么并进羁绊榜、状态怎么存
import { describe, it, expect } from 'vitest';
import {manualFeedback} from '../src/ui/manual-battle.jsx';

it('在计算器显示任务结束后的结果，即使错误文字已清空',async()=>{
  for(const [result,title,detail] of [
    [{ok:true,entry:{bond:14954}},'打法核验通过','14954'],
    [{ok:false,failedWave:3,reason:'任意卡清场未通过'},'打法未通过核验 · 第 3 面','任意卡'],
    [{ok:false,failedWave:2,incomplete:true},'核验未完成 · 第 2 面','上限'],
    [{ok:true,simulation:true,reason:'独立试算'},'模拟核验通过','独立试算'],
    [{ok:false,stopped:true},'核验已停止','尚未'],
  ]){
    const id='manual-feedback';
    await startRecheck(id,async(_,receive)=>receive({result:{practicalRecheck:result}}));
    const feedback=manualFeedback(recheckOf(id));
    expect(feedback.title).toBe(title);
    expect(feedback.detail).toContain(detail);
  }
  clearRechecks();
});
import { canRecheck, recheckKey, mergeRechecks, belowReason, recheckProgress, recheckFailText, recheckPassText } from '../src/ui/practical-options.jsx';
import { startRecheck, recheckOf, recheckRunning, refineRunning, rechecksOf, clearRechecks } from '../src/ui/refine-store.js';

// 榜上的条目（practicalEntry 的样子）：三人组在 key 的第一段
const entry = (ids, bond, extra = {}) => ({ key: ids.join('/') + '|0|-,-,-', bond, layout: [], ...extra });
const failed = (ids, extra = {}) => ({ ids, bond: null, rank: null, reason: '实际编成没过', support: null, kind: 'layoutsFailed', jobs: 3, ...extra });

describe('哪些备选行给“手动核验”', () => {
  it('只有基准队打过、实际编成没过（有实际编成）的行', () => {
    expect(canRecheck(failed([1, 2, 3]))).toBe(true);
    expect(canRecheck(failed([1, 2, 3], { jobs: 0 }))).toBe(false); // 没有凑得出来的实际编成
    expect(canRecheck({ ids: [1, 2, 3], bond: 90, rank: 6, kind: 'below' })).toBe(false); // 已经核过、只是羁绊低
    expect(canRecheck({ ids: [1, 2, 3], bond: null, rank: null, reason: '清场候选待复核' })).toBe(false); // 旧格式、不支持的模式
  });
  it('状态按“本次计算 # 三人组 | 御主礼装”存', () => {
    expect(recheckKey('run1', failed([1, 2, 3], { mysticCode: { id: 20, level: 10 } }))).toBe('run1#1/2/3|20');
    expect(recheckKey('run1', failed([1, 2, 3]))).toBe('run1#1/2/3|0');
  });
});

it('助战分组各有自己的手动状态，较高候选通过后只更新原来那条羁绊成绩',()=>{
  const ids=[1,2,3],front=failed(ids,{position:'front',bond:15913}),back=failed(ids,{position:'back'});
  const key=recheckKey('case',front);
  expect(key).not.toBe(recheckKey('case',back));
  const p={board:[entry(ids,14954)],backup:[front],boardSize:10};
  const higher=entry(ids,15913,{supFront:true});
  const post=mergeRechecks(p,[{key,entry:higher,score:15913}]);
  expect(post.board).toEqual([higher]);
  expect(post.placed.get(key).onBoard).toBe(true);
});

describe('核验通过的结果并进羁绊榜', () => {
  const p = {
    boardSize: 3,
    board: [entry([1, 2, 3], 300), entry([4, 5, 6], 200), entry([7, 8, 9], 100)],
    backup: [
      { ids: [10, 11, 12], bond: 90, rank: 4, reason: belowReason(4, 3), support: null },
      { ids: [13, 14, 15], bond: 80, rank: 5, reason: belowReason(5, 3), support: null },
      failed([21, 22, 23]),
      failed([31, 32, 33]),
    ],
  };
  it('没有通过的就原样返回', () => {
    const r = mergeRechecks(p, []);
    expect(r.board).toBe(p.board);
    expect(r.backup).toBe(p.backup);
    expect(r.extra).toEqual([]);
  });
  it('羁绊够高就进榜，挤出去的进备选榜，原来排不进的名次往后挪', () => {
    const won = { ...entry([21, 22, 23], 250), manualCheck: true };
    const r = mergeRechecks(p, [{ key: 'k1', entry: won, score: null }]);
    expect(r.board.map((e) => e.bond)).toEqual([300, 250, 200]);
    expect(r.board[1]).toBe(won);
    expect(r.placed.get('k1')).toEqual({ rank: 2, onBoard: true, size: 3 });
    expect(r.extra).toEqual([]);
    // 被挤出的第 3 名变成备选第 4 名，原来的 4、5 名变成 5、6 名；没过的行照旧排在后面
    expect(r.backup.map((x) => [x.ids.join('/'), x.rank, x.reason])).toEqual([
      ['7/8/9', 4, belowReason(4, 3)],
      ['10/11/12', 5, belowReason(5, 3)],
      ['13/14/15', 6, belowReason(6, 3)],
      ['21/22/23', null, '实际编成没过'],
      ['31/32/33', null, '实际编成没过'],
    ]);
    expect(r.backup[0]).toMatchObject({ bond: 100, kind: 'below', pushedOut: true });
  });
  it('不够高就留在备选榜（完整结果卡），比它低的名次往后挪', () => {
    const low = entry([21, 22, 23], 85);
    const r = mergeRechecks(p, [{ key: 'k1', entry: low }]);
    expect(r.board).toEqual(p.board);
    expect(r.extra).toEqual([{ key: 'k1', entry: low, rank: 5 }]);
    expect(r.placed.get('k1')).toEqual({ rank: 5, onBoard: false, size: 3 });
    expect(r.backup.filter((x) => x.rank != null).map((x) => [x.ids.join('/'), x.rank])).toEqual([['10/11/12', 4], ['13/14/15', 6]]);
  });
  it('和榜上最后一名同分挤不进（要严格更高），排在原来的后面', () => {
    const tie = entry([21, 22, 23], 100);
    const r = mergeRechecks(p, [{ key: 'k1', entry: tie }]);
    expect(r.board).toEqual(p.board);
    expect(r.placed.get('k1')).toEqual({ rank: 4, onBoard: false, size: 3 });
    expect(r.backup.filter((x) => x.rank != null).map((x) => x.rank)).toEqual([5, 6]);
  });
  it('榜没排满时直接进榜', () => {
    const q = { boardSize: 5, board: [entry([1, 2, 3], 300)], backup: [failed([21, 22, 23])] };
    const r = mergeRechecks(q, [{ key: 'k1', entry: entry([21, 22, 23], 50) }]);
    expect(r.board.map((e) => e.bond)).toEqual([300, 50]);
    expect(r.backup).toEqual([failed([21, 22, 23])]);
  });
  it('两边都有 score 时按 score 排（特定从者模式下 score 和羁绊不同）', () => {
    const q = { boardSize: 1, board: [entry([1, 2, 3], 100, { score: 1000 })], backup: [failed([21, 22, 23])] };
    const r = mergeRechecks(q, [{ key: 'k1', entry: entry([21, 22, 23], 120), score: 900 }]);
    expect(r.board[0].bond).toBe(100);
    expect(r.extra[0].rank).toBe(2);
  });
  it('同一三人组只留羁绊高的一份', () => {
    const q = { boardSize: 3, board: [entry([1, 2, 3], 300), entry([4, 5, 6], 100)], backup: [] };
    const better = entry([4, 5, 6], 200);
    const r = mergeRechecks(q, [{ key: 'k1', entry: better }]);
    expect(r.board).toEqual([q.board[0], better]);
    const worse = entry([1, 2, 3], 250);
    const r2 = mergeRechecks(q, [{ key: 'k2', entry: worse }]);
    expect(r2.board).toEqual(q.board);
    expect(r2.extra).toEqual([{ key: 'k2', entry: worse, rank: null }]);
  });
  it('几条一起通过时一起排', () => {
    const a = entry([21, 22, 23], 250), b = entry([31, 32, 33], 95);
    const r = mergeRechecks(p, [{ key: 'a', entry: a }, { key: 'b', entry: b }]);
    expect(r.board.map((e) => e.bond)).toEqual([300, 250, 200]);
    expect(r.extra).toEqual([{ key: 'b', entry: b, rank: 5 }]);
    expect(r.backup.filter((x) => x.rank != null).map((x) => [x.ids.join('/'), x.rank])).toEqual([['7/8/9', 4], ['10/11/12', 6], ['13/14/15', 7]]);
  });
});

describe('核验的说明文字', () => {
  it('进度：阶段、第几份实际编成、引擎判断次数、用时', () => {
    // 本机服务的进度格式：{ stage, checks, layout, of }
    expect(recheckProgress({ stage: 'search', layout: 2, of: 5, checks: 17 }, 31)).toBe('正在手动核验 · 用实际礼装重新找打法 · 第 2 / 5 份实际编成 · 引擎判断 17 次 · 已用 31 秒');
    expect(recheckProgress(null, 0)).toBe('正在手动核验 · 已用 0 秒');
    expect(recheckProgress({stage:'repair',kind:'np',action:'charge-only',failAt:1},1))
      .toContain('针对第 2 面NP 不足 · 补充 NP');
    expect(recheckProgress({stage:'deep',layout:2,of:20,step:4,steps:25,checks:33},25))
      .toContain('宝具安排 4 / 25 · 第 2 / 20 份实际编成 · 引擎判断 33 次');
  });
  it('没通过：本机服务的理由加引擎判断次数；页面断开的写数目', () => {
    expect(recheckFailText({ ok: false, reason: '手动核验没有通过：实际战斗配置去重后有 4 种', jobs: 4, tried: 9, left: 0, stopped: false }))
      .toBe('手动核验没有通过：实际战斗配置去重后有 4 种。引擎共判断 9 次。');
    expect(recheckFailText({ ok: false, stopped: true })).toBe('已停止，还没找到能通过的');
    expect(recheckFailText({ ok: false, jobs: 3, left: 2, tried: 4 })).toBe('手动核验没有通过。实际编成 3 种，还有 2 种没有重新找打法，引擎共判断 4 次。');
  });
  it('通过：进榜写名次，没进写排第几', () => {
    expect(recheckPassText({ rank: 2, onBoard: true, size: 5 })).toBe('手动核验通过，已进羁绊榜第 2 名');
    expect(recheckPassText({ rank: 7, onBoard: false, size: 5 })).toBe('手动核验通过，羁绊排第 7 名，榜只列前 5 名，见下面的结果卡');
  });
});

describe('核验状态', () => {
  it('一次只做一条；做的时候算在 refineRunning 里；通过的条目标上“手动核验通过”', async () => {
    clearRechecks();
    let finish;
    const call = (job, receive) => new Promise((resolve) => {
      receive({ type: 'progress', result: { practicalRecheck: { partial: true, stage: 'finish', checks: 1 } } });
      finish = () => { receive({ type: 'done', result: { practicalRecheck: { ok: true, entry: entry([1, 2, 3], 10), score: 10 } } }); resolve(); };
    });
    const running = startRecheck('r#1/2/3|0', call);
    expect(recheckRunning()).toBe(true);
    expect(refineRunning()).toBe(true);
    expect(recheckOf('r#1/2/3|0')).toMatchObject({ busy: true, progress: { stage: 'finish', checks: 1 } });
    // 第二条点不动
    let second = false;
    await startRecheck('r#4/5/6|0', () => { second = true; });
    expect(second).toBe(false);
    finish();
    await running;
    expect(recheckRunning()).toBe(false);
    expect(refineRunning()).toBe(false);
    const st = recheckOf('r#1/2/3|0');
    expect(st.busy).toBe(false);
    expect(st.result.ok).toBe(true);
    expect(st.result.entry.manualCheck).toBe(true);
    expect(rechecksOf('r').map(([k]) => k)).toEqual(['r#1/2/3|0']);
    expect(rechecksOf('other')).toEqual([]);
    clearRechecks();
    expect(recheckOf('r#1/2/3|0')).toBe(null);
  });
  it('开始新的计算时断开正在做的核验，旧状态不再写回', async () => {
    clearRechecks();
    const call = (job) => new Promise((_, reject) => job.controller.signal.addEventListener('abort', () => reject(Error('aborted'))));
    const running = startRecheck('r#1/2/3|0', call);
    clearRechecks();
    await running;
    expect(recheckOf('r#1/2/3|0')).toBe(null);
    expect(recheckRunning()).toBe(false);
  });
  it('本机服务忙（409）时说清楚原因', async () => {
    clearRechecks();
    await startRecheck('r#1/2/3|0', async () => { throw Error('本机已有同类任务在算，请等待该任务结束'); });
    expect(recheckOf('r#1/2/3|0').error).toBe('本机服务正在做精细降配或另一项核验，请等它结束再点。');
    clearRechecks();
  });
});
