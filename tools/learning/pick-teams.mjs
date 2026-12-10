// 用选人模块（src/solver/questTeams.js）给每个有试伤数据的三面 90++ 本挑三人组，写成数据和核对报告。
// 可以再给一份“引擎验证通过的前排”清单，看选人模块把它们排在第几（只核对，不拿来调参数）。
// 用法：node tools/learning/pick-teams.mjs [源码根目录，默认 .] [验证过的前排清单 json，可不给]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root = '.', knownFile = ''] = process.argv.slice(2);
const imp = (p) => import(pathToFileURL(path.resolve(root, p)));
const { readQuest } = await imp('src/solver/questRead.js');
const { pickTeams, teamAssessor, describeTeam, describeTeams } = await imp('src/solver/questTeams.js');
const { settleBranches } = await imp('src/solver/margins.js');
const data = JSON.parse(fs.readFileSync('public/data/data.json', 'utf8'));
const svt = new Map(data.servants.map((s) => [s.id, s]));
const plain = (id) => svt.get(id)?.cn || svt.get(id)?.jp || String(id);
const dup = new Set(); { const seen = new Set(); for (const s of data.servants) { const n = s.cn || s.jp; if (seen.has(n)) dup.add(n); seen.add(n); } }
const name = (id) => (dup.has(plain(id)) ? `${plain(id)}（${svt.get(id)?.clsName}）` : plain(id));
const quests = new Map(data.quests.map((q) => [q.id, q]));
const known = knownFile ? JSON.parse(fs.readFileSync(knownFile, 'utf8')) : {};
const dir = '.cache/learning/probes';

const lines = ['# 按总账选人的结果（核对用）', '', '分数只用来排先后，不证明能不能过。真实的伤害和能量要把三个人放进引擎实测。', ''];
const all = [];
for (const f of fs.readdirSync(dir).sort()) {
  const pr = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  if (pr.waves?.length !== 3 || (Object.values(pr.probes ?? {})[0]?.profile?.probe ?? 1) < 2) continue;
  const q = quests.get(pr.questId);
  if (q?.lv !== '90++' || q.ap !== 40) continue;
  const roster = Object.entries(pr.probes).map(([id, x]) => ({ ...settleBranches(x.profile), id: +id, rarity: 5, tdLv: 5 }));
  const pf = `.cache/learning/pairs/q${pr.questId}.json`;
  const pairs = fs.existsSync(pf) ? JSON.parse(fs.readFileSync(pf, 'utf8')).pairs : null;
  const t0 = Date.now();
  const reading = readQuest({ waves: pr.waves, roster, pairs });
  const t1 = Date.now();
  const teams = pickTeams({ reading, roster, pairs, rules: { limit: Infinity } });
  const ms = Date.now() - t1;
  all.push({ id: pr.questId, name: q.cn || q.jp, teams: teams.slice(0, 300) });
  lines.push(`## ${pr.questId} ${q.cn || q.jp}`, '', `读本 ${t1 - t0} 毫秒，选人 ${ms} 毫秒，共 ${teams.length} 队候选。靠前的 15 队：`, '');
  for (const l of describeTeams(teams, name, 15)) lines.push('- ' + l);
  // 验证过的前排：直接评这三个人（不受候选清单限制），再看候选清单里有几队排在它前面。
  // “助战”那格不知道是谁：把账号里每个人都试一遍，取评得最好的。
  const refs = (known[pr.questId] ?? []).sort((a, b) => b.bond - a.bond);
  const { assess, better } = teamAssessor({ reading, roster, pairs });
  if (refs.length) lines.push('', '引擎验证通过的前排，新评分怎么看（名次 = 候选清单里有几队排在它前面，再加 1）：', '');
  const ranks = [];
  for (const ref of refs) {
    const ids = ref.front.filter((x) => typeof x === 'number');
    const tries = ids.length === 3 ? [ids] : roster.filter((p) => !ids.includes(p.id)).map((p) => [...ids, p.id]);
    const best = tries.map((x) => assess(x.slice().sort((a, b) => a - b))).filter(Boolean).reduce((b, t) => (!b || better(t, b) ? t : b), null);
    const rank = best ? teams.filter((t) => better(t, best)).length + 1 : null;
    ranks.push(rank ?? '无');
    lines.push(`- 羁绊 ${ref.bond}：${ref.front.map((x) => (typeof x === 'number' ? name(x) : '助战')).join(' + ')} → ` +
      (best ? `第 ${rank} 名，分数 ${best.score}。${describeTeam(best, name)}` : '这三个人凑不出任何一套方案'));
  }
  lines.push('');
  console.log(`${pr.questId}：${teams.length} 队候选，选人 ${ms} 毫秒` + (refs.length ? '；验证过的前排名次 ' + ranks.join('、') : ''));
}
fs.mkdirSync('.cache/learning', { recursive: true });
fs.writeFileSync('.cache/learning/quest-teams.md', lines.join('\n'));
fs.writeFileSync('.cache/learning/quest-teams.json', JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), quests: all }));
console.log('报告写到 .cache/learning/quest-teams.md，数据写到 .cache/learning/quest-teams.json');
