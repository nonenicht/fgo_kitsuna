// 在 engine 目录运行。仅测试固定战斗输入的动作树，不验证这些单骑编成是否可在游戏中出击。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const exe = process.env.KITSUNA_ENGINE;
const args = ['--serve', process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist', process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache'];
const child = spawn(exe ?? process.env.DART ?? 'dart', exe ? args : ['run', 'bin/kitsuna_engine.dart', ...args], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await lines.next()).value);
const full = JSON.parse(readFileSync('test/cases/grand_saber_medusa.json', 'utf8')).request;
const solo = { quest: full.quest, team: [{ svtId: 100100, appendLvs: [0, 0, 0, 0, 0] }], mysticCode: null };
const charged = { ...solo, team: [{ ...solo.team[0], ce: { id: 9400340, limitBreak: true } }] };
let id = 0;
async function ask(request) {
  child.stdin.write(JSON.stringify({ mode: 'proveNp', budgetSeconds: 60, ...request, id: ++id }) + '\n');
  const r = await receive();
  assert.equal(r.id, id);
  assert.equal(r.ok, true, r.error);
  if (request.mode !== 'verify') assert.equal(r.proofModel, 'np-dfs-v1');
  return r;
}
try {
  assert.equal((await receive()).proveNp, 1);
  // 三个槽的所有有序子集共 1+3+6+6 个。满初始 NP 时每个前缀再多一个宝具分支。
  for (const [request, expected] of [[solo, 16], [charged, 32]]) {
    const once = await ask(request);
    assert.equal(once.status, 'exhausted', once.error);
    assert.equal(once.totalNodes, expected);
    let r = await ask({ ...request, budgetSeconds: 0 });
    assert.equal(r.status, 'pending');
    assert.equal(r.nodes, 0);
    let total = 0;
    while (r.status === 'pending') {
      r = await ask({ ...request, maxNodes: 3, cursor: r.cursor });
      assert.ok(r.nodes > 0 && r.nodes <= 3);
      total += r.nodes;
      assert.equal(r.totalNodes, total);
      assert.ok(total <= expected);
    }
    assert.equal(r.status, 'exhausted', r.error);
    assert.equal(total, expected);
    assert.equal(r.replayVerified, false);
  }

  const { cursor } = await ask({ ...solo, maxNodes: 1 });
  for (const request of [{ ...charged, cursor }, { ...solo, cursor: { ...cursor, path: [999] } },
    { ...solo, options: { random: 1100 }, cursor }, { ...solo, maxNodes: -1 }]) {
    const r = await ask(request);
    assert.equal(r.status, 'unknown');
    assert.equal(r.replayVerified, false);
  }

  assert.equal((await ask({...solo,options:{random:1100}})).status, "exhausted");
  const first = await ask({ ...full, mode: 'proveNp', maxNodes: 5 });
  assert.equal(first.status, 'pending', first.error);
  const found = await ask({ ...full, mode: 'proveNp', cursor: first.cursor, maxNodes: 300 });
  assert.equal(found.status, 'pass', found.error);
  assert.equal(found.replayVerified, true);
  assert.equal(found.plan.length, found.waves);
  assert.equal(found.totalNodes, first.nodes + found.nodes);
  const verify = hintPlan => ask({ ...full, mode: 'verify', hintOnly: true, hintPlan });
  const replay = await verify(found.plan);
  assert.equal(replay.hintHit, true);
  assert.deepEqual(replay.plan, found.plan);
  // 旧格式保留默认敌方目标。新格式允许每个技能前单独选敌。
  const w = found.plan[0];
  const explicit = enemyTarget => [{ ...w, skills: w.skills.map(m => ({ ...m, enemyTarget })) }];
  assert.equal((await verify(explicit(w.enemyTarget))).replayVerified, true);
  assert.equal((await verify(explicit(999))).replayVerified, false);
  console.log('固定编成宝具穷尽与续算回归通过，共 ' + id + ' 个请求');
} finally {
  child.stdin.end();
  child.kill();
}
