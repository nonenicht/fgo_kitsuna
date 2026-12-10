// 抓取 90++ 关卡的 Laplace 共享配队（Chaldea 公开接口，不需要登录），供离线调参使用。
// 只保存配队本身（编队、操作、赞踩、敌方版本），不保存上传者的名字和编号。
// 每秒最多一次请求；已经抓完的关卡跳过，中断后重跑会接着抓。
// 用法：node tools/learning/fetch-shared.mjs [输出目录，默认 .cache/learning/shared]
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2] ?? '.cache/learning/shared';
const API = 'https://api.chaldea.center/api/v1/teams/';
const data = JSON.parse(fs.readFileSync('public/data/data.json', 'utf8'));
const quests = data.quests.filter((q) => q.lv === '90++');
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function get(url) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = last + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'kitsuna-research' } });
      if (res.ok) return await res.json();
      if (res.status === 404) return null;
      console.log('HTTP', res.status, url);
    } catch (e) {
      console.log('error', String(e).slice(0, 120));
    }
    await sleep(3000 * (attempt + 1));
  }
  throw Error('多次失败：' + url);
}
let done = 0, teams = 0;
for (const q of quests) {
  const file = path.join(out, `q${q.id}.json`);
  if (fs.existsSync(file)) { done++; continue; }
  const phase = q.ph.at(-1)[0];
  const rows = [];
  let total = 0;
  for (let offset = 0; ; offset += 200) {
    const page = await get(`${API}?questId=${q.id}&phase=${phase}&limit=200${offset ? '&offset=' + offset : ''}`);
    if (!page) break;
    total = page.total ?? 0;
    for (const t of page.data ?? []) {
      rows.push({ id: t.id, phase: t.phase, enemyHash: t.enemy_hash, createdAt: t.created_at, up: t.up, down: t.down, data: t.data });
    }
    if ((page.data ?? []).length < 200 || rows.length >= total) break;
  }
  fs.writeFileSync(file + '.tmp', JSON.stringify({ questId: q.id, phase, total, teams: rows }));
  fs.renameSync(file + '.tmp', file);
  done++; teams += rows.length;
  console.log(`${done}/${quests.length} ${q.id} ${q.cn ?? q.jp} 共享配队 ${rows.length}`);
}
console.log('完成', done, '个关卡，本次新抓', teams, '套');
