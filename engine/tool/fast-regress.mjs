// 一面战快速尝试。每个成功方案都要能作为普通验证请求的提示再次通过。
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
let id = 0;
async function verify(request) {
  child.stdin.write(JSON.stringify({fastTrial: true, screen: true, ...request, id: ++id}) + '\n');
  const result = await receive();
  assert.equal(result.id, id);
  assert.equal(result.ok, true, result.error);
  if (request.mode === 'probe') console.log(id, 'probe', result.damage);
  else console.log(id, result.status, result.kind, result.simulations, result.skillActivations, result.ms, result.closest ?? '');
  return result;
}
try {
  assert.equal((await receive()).fastTrial, true);
  for (const name of ['grand_berserker_castoria', 'grand_saber_medusa']) {
    const request = fixture(name);
    const result = await verify(request);
    assert.equal(result.status, 'pass', result.error);
    assert.equal(result.replayVerified, true);
    assert.equal(result.hintHit, false);
    assert.ok(result.plan[0].skills.some(s => s.target != null));
    const replay = await verify({...request, fastTrial: false, quick: true, hintPlan: result.plan});
    assert.equal(replay.hintHit, true);
    assert.deepEqual(replay.plan, result.plan);
  }
  // 105200 的技能会在日志里显示负特性。无界面仅启用日文时，
  // 旧版因缺失否定词翻译而在估伤和两种验证入口都抛出空值异常。
  const negativeTrait = {
    quest: {id: 94145407, phase: 1}, mysticCode: {id: 460, level: 10},
    team: [{svtId: 105200, lv: 120, tdLv: 5, skillLvs: [10, 10, 10], appendLvs: [10, 10, 10, 10, 10],
      atkFou: 2000, hpFou: 2000, support: true, grand: true, classBoard: 'full', grandBoard: 'full',
      grandStats: 'max', bondCe: true}],
  };
  const probe = await verify({...negativeTrait, mode: 'probe'});
  assert.ok(Number.isFinite(probe.damage));
  for (const fastTrial of [true, false]) {
    const result = await verify({...negativeTrait, mode: 'verify', fastTrial, quick: true});
    assert.equal(result.status, 'notFound', result.error);
    assert.equal(result.replayVerified, false);
  }
  const weak = fixture('grand_saber_altria_no_board');
  const miss = await verify(weak);
  assert.equal(miss.status, 'notFound');
  assert.equal(miss.kind, 'fastTrial');
  assert.equal(miss.replayVerified, false);
  assert.ok(miss.closest.enemyHpLeft > 0);
  // 单骑无礼装、无附加充能，只能靠自身技能，不能强行放宝具。
  const empty = await verify({...weak, team: [{svtId: 100100, appendLvs: [0, 0, 0, 0, 0]}], mysticCode: null});
  assert.equal(empty.status, 'notFound');
  assert.equal(empty.simulations, 0);
  assert.equal(empty.closest.noAttack, true);
  assert.ok(empty.closest.enemyHpLeft > 0);
  const timed = await verify({...weak, budgetSeconds: 0});
  assert.equal(timed.status, 'timeout');
  assert.equal(timed.replayVerified, false);
  console.log('快速尝试回归通过，共 ' + id + ' 个请求');
} finally {
  child.stdin.end();
  child.kill();
}
