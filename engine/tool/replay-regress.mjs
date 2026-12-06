// 在 engine 目录运行 node tool/replay-regress.mjs。复用同一引擎，检查提示失败后能否正常搜索。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';

const exe = process.env.KITSUNA_ENGINE;
const args = ['--serve', process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist', process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache'];
const child = spawn(exe ?? process.env.DART ?? 'dart', exe ? args : ['run', 'bin/kitsuna_engine.dart', ...args], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await lines.next()).value);
const fixture = name => JSON.parse(readFileSync('test/cases/' + name + '.json', 'utf8')).request;
const team = fixture('grand_saber_medusa');
let id = 0;
async function verify(request) {
  child.stdin.write(JSON.stringify({...team, screen: true, quick: true, ...request, id: ++id}) + '\n');
  const result = await receive();
  assert.equal(result.id, id);
  assert.equal(result.ok, true, result.error);
  return result;
}
function passed(result, hit) {
  assert.equal(result.status, 'pass', result.error);
  assert.equal(result.replayVerified, true);
  assert.equal(result.hintHit, hit);
  assert.equal(result.plan.length, result.waves);
}
try {
  assert.equal((await receive()).replayProtocol, 1);
  const found = await verify({});
  passed(found, false);
  const w = found.plan[0];
  const reused = await verify({hintPlan: [{...w, after: {np: [-1], stars: -1}}]});
  passed(reused, true);
  assert.deepEqual(reused.plan, found.plan);
  assert.equal(reused.simulations, 1);
  const exact = await verify({hintOnly:true, hintPlan:found.plan, quick:false});
  passed(exact, true);
  assert.deepEqual(exact.plan, found.plan);
  const invalid = await verify({hintOnly:true, hintPlan:[]});
  assert.equal(invalid.status, 'notFound');
  assert.equal(invalid.kind, 'replayOnly');
  assert.equal(invalid.replayVerified, false);
  const simple = await verify({hintPlan: found.plan, quick: false});
  passed(simple, true);
  assert.ok(simple.plan[0].skills.length <= w.skills.length);
  for (const bad of [[], [w, w], [{...w, wave: 2}], [{...w, nps: [w.nps[0], w.nps[0]]}],
    [{...w, enemyTarget: 999}], [{...w, skills: [...w.skills, {mc: 999}]}],
    [{...w, skills: [{svt: 0, skill: 0, mc: 0}]}]]) {
    const retry = await verify({hintPlan: bad});
    passed(retry, false);
    assert.deepEqual(retry.plan, found.plan);
  }
  const miss = await verify({...fixture('grand_saber_altria_no_board'), hintPlan: found.plan});
  assert.equal(miss.status, 'notFound');
  assert.equal(miss.hintHit, false);
  assert.equal(miss.replayVerified, false);
  assert.equal(miss.plan, undefined);
  console.log('重放回归通过，共 ' + id + ' 个请求');
} finally {
  child.stdin.end();
  child.kill();
}
