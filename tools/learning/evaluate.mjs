// 离线评估搜索次序（第四阶段）。只评“先试谁”，不涉及过不过关。
// 真实三人组：共享配队按用户规则筛过、当前敌方版本、三人都是五星、主力在账号里。
// 账号的五星按调参基准试伤（probe-roster.mjs）。同样三人、同种收尾算一组。
// 指标：
//   driver：前 K 位主力覆盖的真实三人组比例（每个关卡算一个比例再平均）；宝具单人收尾、合打、暴击收尾分开列。
//   partner：真实三人组在它主力的搭档扫描里第几个出现。
//   cycle：用了减冷却或同一技能用两次的真实三人组，在冷却协同提名里第几个出现。
// 用法：node tools/learning/evaluate.mjs <代码根目录> <模式 driver|grid|partner|cycle> <split train|val|test|all> [参数 JSON]
import fs from 'node:fs';
import path from 'node:path';

const [root, mode = 'driver', split = 'train', extra = '{}'] = process.argv.slice(2);
const P = JSON.parse(extra);
const imp = (p) => import('file:///' + path.resolve(root, p).replace(/\\/g, '/'));
const X = await imp('src/solver/experience.js');
const { settleBranches } = await imp('src/solver/margins.js');
const dataset = JSON.parse(fs.readFileSync('.cache/learning/dataset.json', 'utf8'));
const probesDir = '.cache/learning/probes';

// 当前敌方版本：引擎缓存里关卡阶段数据的最后一个版本
function currentHashes() {
  const file = '.cache/learning/hashes.json';
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const map = {};
  for (const f of fs.readdirSync('D:/dev/engine-cache')) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join('D:/dev/engine-cache', f), 'utf8')); } catch { continue; }
    if (!j?.id || !j.phase || !j.enemyHash) continue;
    const latest = j.availableEnemyHashes?.at(-1) ?? j.enemyHash;
    map[j.id + '/' + j.phase] = latest;
  }
  fs.writeFileSync(file, JSON.stringify(map));
  return map;
}
const hashes = currentHashes();

// 读入一个关卡：账号五星的试伤和真实三人组
export function loadQuest(q) {
  const file = path.join(probesDir, `q${q.questId}.json`);
  if (!fs.existsSync(file)) return null;
  const pr = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!pr.waves?.length) return null;
  const own = new Map(Object.entries(pr.probes).map(([id, x]) => [+id, { ...settleBranches(x.profile), rarity: 5, tdLv: 5 }]));
  const cur = hashes[q.questId + '/1'];
  const trios = new Map();
  for (const t of q.teams) {
    if (!t.allFive || cur && t.enemyHash !== cur || t.turns.length !== pr.waves.length) continue;
    const drivers = t.drivers.filter((d) => own.has(d));
    if (!drivers.length) continue;
    const key = t.trio.join(',') + '|' + t.final;
    const x = trios.get(key) ?? { trio: t.trio, final: t.final, drivers, owned: t.trio.every((d) => own.has(d)), n: 0, cd: false, recast: false };
    x.n++; x.cd ||= t.labels.cd; x.recast ||= t.labels.recast;
    trios.set(key, x);
  }
  if (!trios.size) return null;
  return { questId: q.questId, waves: pr.waves, own, trios: [...trios.values()] };
}
const quests = dataset.quests.filter((q) => split === 'all' || q.split === split).map(loadQuest).filter(Boolean);

// 主力队列：每个关卡的伤害估计只算一次，不同参数只改排序
const KS = [10, 20, 30];
function prepare(Q) {
  const all = X.roster({ own: Q.own, support: new Map(), waves: Q.waves });
  const { np, cards } = X.driverLists(all, Q.waves, {});
  return { Q, all, np, cards };
}
function queueOf(prep, tune, share) {
  const q = X.driverQueue(prep.np, prep.cards, () => share, { ...X.TUNE, ...tune });
  const out = [];
  for (let d; (d = q.next());) out.push({ id: (d.source ?? d).id, kind: d.source ? 'card' : 'np' });
  return out;
}
function oldQueue(prep) {
  const drivers = prep.all.filter((a) => a.boss > 0 || a.rarity === 5 && ['both', 'advantage'].includes(a.group));
  const lanes = ['both', 'advantage', 'special', 'other'].map((g) => drivers.filter((x) => x.group === g).sort((a, b) => b.rank - a.rank));
  const out = []; while (lanes.some((l) => l.length)) for (const l of lanes) if (l.length) out.push({ id: l.shift().id, kind: 'np' });
  return out;
}
function score(prep, queue) {
  const pos = (t) => Math.min(...t.drivers.map((d) => {
    const i = queue.findIndex((x) => x.id === d && x.kind === (t.final === 'card' ? 'card' : 'np'));
    return i < 0 ? Infinity : i;
  }));
  const ps = prep.Q.trios.map((t) => ({ t, p: pos(t) }));
  const cov = (k, f = () => true) => { const r = ps.filter((x) => f(x.t)); return r.length ? r.filter((x) => x.p < k).length / r.length : null; };
  return Object.fromEntries([...KS.map((k) => ['all' + k, cov(k)]),
    ...KS.map((k) => ['np1_' + k, cov(k, (t) => t.final === 'np1')]),
    ...KS.map((k) => ['multi' + k, cov(k, (t) => t.final === 'npMulti')]),
    ...KS.map((k) => ['card' + k, cov(k, (t) => t.final === 'card')])]);
}
const mean = (rows, k) => { const v = rows.map((r) => r[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const pct = (x) => (x == null ? '  —' : String(Math.round(100 * x)).padStart(3) + '%');
function report(label, rows) {
  const line = (pre) => KS.map((k) => pct(mean(rows, pre + k))).join(' ');
  console.log(`${label.padEnd(26)} 全部 ${line('all')} │ 单人宝具 ${line('np1_')} │ 合打 ${line('multi')} │ 暴击 ${line('card')}`);
}
const preps = quests.map(prepare);
const total = quests.reduce((n, Q) => n + Q.trios.length, 0);
console.log(`[${split}] 关卡 ${quests.length}，真实三人组 ${total}（单人宝具 ${quests.reduce((n, Q) => n + Q.trios.filter((t) => t.final === 'np1').length, 0)}，合打 ${quests.reduce((n, Q) => n + Q.trios.filter((t) => t.final === 'npMulti').length, 0)}，暴击 ${quests.reduce((n, Q) => n + Q.trios.filter((t) => t.final === 'card').length, 0)}）；每格依次是前 10 / 20 / 30 位主力的覆盖率`);

if (mode === 'driver') {
  report('旧排法（四组轮流）', preps.map((p) => score(p, oldQueue(p))));
  report('现行默认', preps.map((p) => score(p, queueOf(p, {}, X.CARD_QUOTA.start))));
  if (Object.keys(P).length) report('参数 ' + JSON.stringify(P), preps.map((p) => score(p, queueOf(p, P.tune ?? {}, P.share ?? X.CARD_QUOTA.start))));
}
if (mode === 'grid') {
  const results = [];
  for (const segment of [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 1])
    for (const scoreBy of ['one', 'two', 'solo'])
      for (const useClass of [true, false])
        for (const share of [0.1, 0.2, 0.3, 0.4, 0.5]) {
          const rows = preps.map((p) => score(p, queueOf(p, { segment, score: scoreBy, useClass }, share)));
          results.push({ tune: { segment, score: scoreBy, useClass }, share, m20: mean(rows, 'all20'), m10: mean(rows, 'all10'), m30: mean(rows, 'all30') });
        }
  results.sort((a, b) => b.m20 - a.m20 || b.m10 - a.m10 || b.m30 - a.m30);
  const def = results.find((r) => r.tune.segment === 0.9 && r.tune.score === 'one' && r.tune.useClass && r.share === 0.2);
  console.log('现行默认：', JSON.stringify(def));
  console.log('前 15（按前 20 位覆盖率，再按前 10、前 30）：');
  for (const r of results.slice(0, 15)) console.log(' ', pct(r.m10), pct(r.m20), pct(r.m30), JSON.stringify({ tune: r.tune, share: r.share }));
  fs.writeFileSync(`.cache/learning/grid-${split}.json`, JSON.stringify(results));
}
if (mode === 'partner') {
  const limit = P.limit ?? 1000, tune = P.tune ?? {};
  const rows = [];
  for (const Q of quests) {
    const hit = [];
    for (const t of Q.trios.filter((x) => x.owned && x.final !== 'npMulti')) {
      const face = t.final === 'card';
      let best = Infinity;
      for (const d of t.drivers) {
        const seeds = X.driverSeeds({ waves: Q.waves, own: Q.own, support: new Map(), tuning: tune }, d, face, limit);
        const i = seeds.findIndex((s) => s.P.join(',') === t.trio.join(',') && !!s.cardWaves?.length === face);
        if (i >= 0) best = Math.min(best, i);
      }
      hit.push(best);
    }
    if (hit.length) rows.push(Object.fromEntries([30, 100, 300, limit].map((k) => ['p' + k, hit.filter((x) => x < k).length / hit.length])));
  }
  console.log(`搭档排序 ${JSON.stringify(tune)}：真实三人组在其主力的生成顺序里前 30 / 100 / 300 / ${limit} 个出现的比例（按关卡平均，${rows.length} 关）：`,
    [30, 100, 300, limit].map((k) => pct(mean(rows, 'p' + k))).join(' '));
  console.log('RESULT ' + JSON.stringify(Object.fromEntries([30, 100, 300, limit].map((k) => ['p' + k, mean(rows, 'p' + k)]))));
}
if (mode === 'cycle') {
  const rows = [];
  for (const Q of quests) {
    const want = Q.trios.filter((t) => t.owned && (t.cd || t.recast));
    if (!want.length) continue;
    const seeds = [];
    for (const s of X.cycleSeeds({ waves: Q.waves, own: Q.own, support: new Map() })) { if (s) seeds.push(s); if (seeds.length >= 600) break; }
    const idx = want.map((t) => seeds.findIndex((s) => s.P.join(',') === t.trio.join(',')));
    rows.push(Object.fromEntries([100, 300, 600].map((k) => ['c' + k, idx.filter((i) => i >= 0 && i < k).length / want.length])));
  }
  console.log(`冷却协同提名：用了减冷却或技能重复的真实三人组，在该提名的前 100 / 300 / 600 个里出现的比例（${rows.length} 关）：`,
    [100, 300, 600].map((k) => pct(mean(rows, 'c' + k))).join(' '));
}
if (mode === 'share') {
  // 每个关卡单独看：暴击主力固定占多少时前 20 位覆盖最多（只看有暴击收尾真实组的关卡）
  const hist = {};
  for (const p of preps) {
    if (!p.Q.trios.some((t) => t.final === 'card')) continue;
    const shares = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8];
    const vals = shares.map((s) => score(p, queueOf(p, {}, s)).all20);
    const best = Math.max(...vals);
    const pick = shares.filter((s, i) => vals[i] === best);
    const key = pick.length === shares.length ? '都一样' : pick.join('/');
    hist[key] = (hist[key] ?? 0) + 1;
  }
  console.log('有暴击收尾的关卡里，前 20 位覆盖最多的暴击比例（并列时列出全部）：', hist);
}
