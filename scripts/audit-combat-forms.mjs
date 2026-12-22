// 对本机最新版引擎数据独立做逐外观对照，不依赖账号、关卡或网络。
// node scripts/audit-combat-forms.mjs [--base release/Kitsuna] [--report .cache/combat-forms.json]
// 也可单独指定 --engine <引擎数据目录> --data <网页 data.json>。
// 不执行战斗。比较的是同一养成与装备下，外观能改变的开战输入和保留外观的变身目标。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { combatForms } from '../src/solver/combatForms.js';

const { values } = parseArgs({ options: {
  base: {type:'string'}, engine: {type:'string'}, data: {type:'string'}, report: {type:'string'},
} });
const base = resolve(values.base ?? fileURLToPath(new URL('../release/Kitsuna', import.meta.url)));
const dir = resolve(values.engine ?? join(base,'data','engine'));
const web = resolve(values.data ?? join(base,'app','web','data','data.json'));
const json = path => JSON.parse(readFileSync(path,'utf8'));
const read = file => json(join(dir,file));
const data = json(web);
const shards = readdirSync(dir).filter(n => /^servants(?:\.\d+)?\.json$/.test(n)).sort();
const raw = shards.flatMap(read);
if (!raw.length || !data.servants?.length) throw Error('缺少引擎或网页从者数据，无法检查。');
const byId = rows => new Map(rows.map(s => [s.id,s]));
const actors = byId(raw), catalog = byId(data.servants);
const hides = read('constData.json').svtLimitHides;
if (!hides) throw Error('缺少 svtLimitHides，不能判定技能和宝具版本。');
const skills = byId(read('baseSkills.json')), tds = byId(read('baseTds.json'));
const transforms = new Set(read('baseFunctions.json').filter(f => f.funcType === 'transformServant').map(f => f.funcId));
const options = combatForms(dir,data);
const unique = a => [...new Set(a)].sort((x,y)=>x-y);
const ids = xs => (xs ?? []).map(x => typeof x === 'number' ? x : x.negative ? -Math.abs(x.id) : x.id);
const attrTrait = {sky:200, earth:201, ground:201, human:202, star:203, beast:204};
const ascFields = new Set([
  'attribute','individuality','overwriteRarity','overwriteClassPassive','overwriteCost','overwriteExpType',
  'overwriteAtkBase','overwriteHpBase','overwriteAtkMax','overwriteHpMax','voicePrefix','lvMax',
  'charaGraphChange','charaGraphChangeCommonRelease','faceChange','faceChangeCommonRelease','overWriteTDTypeText',
  'overWriteTDRank','overWriteTDName','overWriteTDRuby','overWriteTDFileName','overWriteServantName',
  'overWriteServantBattleName','overwriteSvtDetailName','overwriteSkillName',
]);
const errors = new Set(), unexpected = new Set();
const error = (id,message) => errors.add(id + ' ' + message);
if (actors.size !== raw.length || catalog.size !== data.servants.length) error('*','从者编号重复');
for (const s of actors.values()) {
  if (s.collectionNo > 0 && s.type !== 'enemyCollectionDetail' && !catalog.has(s.id)) error(s.id,'网页图鉴缺少引擎中的可用从者');
  for (const name of Object.keys(s.ascensionAdd ?? {})) {
    if (!ascFields.has(name)) unexpected.add('ascensionAdd.' + name);
  }
}
for (const h of Object.values(hides).flat()) {
  for (const name of Object.keys(h)) {
    if (!['limits','tds','activeSkills','classPassives','addPassives'].includes(name)) unexpected.add('svtLimitHides.' + name);
  }
}

// 分开计算无活动和逐个活动的完整战斗特性，不能仅对比用于羁绊的特性子集。
function traits(s, look, costume, changes, attr, eventId) {
  let list = ids(changes?.length ? changes : s.traits);
  const desired = attrTrait[attr];
  if (changes && desired && !list.includes(desired)) list = list.filter(n => n < 200 || n >= 210).concat(desired);
  for (const a of s.traitAdd ?? []) {
    if (a.eventId && a.eventId !== eventId) continue;
    if ((a.limitCount ?? -1) < 0 || a.limitCount === look || a.limitCount === costume) list.push(...ids(a.trait));
  }
  if (attr != null && attr !== 'default') {
    list = list.filter(x => x !== attrTrait[s.attribute]);
    if (desired) list.push(desired);
  }
  return unique(list);
}

// 从实际技能与宝具函数中找保留原外观的变身，不依赖生产代码的 script.transformInfo。
// 变身写死新 limitCount 时不会再依赖旧外观。
function retainedTargets(rows) {
  const targets = [];
  for (const row of rows) for (const f of row?.functions ?? []) {
    if (!transforms.has(f.funcId) && f.funcType !== 'transformServant') continue;
    for (const level of f.svals ?? []) {
      const v = {...f.svals[0], ...level};
      if (v.UseUserSpecifiedLimitCount === 1 || v.SetLimitCount == null) targets.push(v.Value);
    }
  }
  return unique(targets);
}

function state(s, look, path=[]) {
  const a = s.ascensionAdd ?? {}, costume = s.profile?.costume?.[look]?.id;
  const all = k => ({...a[k]?.ascension,...a[k]?.costume})[look];
  const value = k => [a[k]?.ascension?.[look],a[k]?.costume?.[look],a[k]?.costume?.[costume]]
    .find(v=>v != null && (!Array.isArray(v) || v.length));
  const attr = all('attribute');
  const events = unique((s.traitAdd ?? []).map(t=>t.eventId).filter(Boolean));
  const at = event => traits(s,look,costume,all('individuality'),attr,event);
  const stats = {};
  for (const k of ['atkBase','atkMax','hpBase','hpMax','rarity']) {
    stats[k] = value('overwrite' + k[0].toUpperCase() + k.slice(1)) ?? s[k];
  }
  stats.growthCurve = value('overwriteExpType') ?? s.growthCurve;
  const passive = value('overwriteClassPassive') ?? ids(s.classPassive);
  // Laplace 按完整 battleCharaId 匹配隐藏表，技能的解锁上限另取实际养成。
  const hide = [...hides[-1] ?? [], ...hides[s.id] ?? []].filter(h=>h.limits.some(n=>n===look || n===-1));
  const byPriority = (x,y)=>(x.priority??0)-(y.priority??0);
  const shown = (s.skills ?? []).filter(x=>!hide.some(h=>h.activeSkills?.[x.num]?.includes(x.id))).sort(byPriority);
  const kits = [0,1,2,3,4].map(raised=>[1,2,3].map(slot=>shown.filter(x=>x.num===slot && (x.condLimitCount??0)<=raised).at(-1)?.id ?? null));
  const before = (s.svtChange ?? []).flatMap(x=>x.beforeTreasureDeviceIds ?? []);
  const np = (s.noblePhantasms ?? []).filter(x=>(x.num??1)===1 && !before.includes(x.id) &&
    !hide.some(h=>h.tds?.includes(x.id))).sort(byPriority).map(x=>x.id);
  const skillIds = unique([...shown.map(x=>x.id), ...passive]);
  for (const id of skillIds) if (!skills.has(id)) error(s.id, '缺少技能 ' + id);
  for (const id of np) if (!tds.has(id)) error(s.id, '缺少宝具 ' + id);
  const targets = retainedTargets([...skillIds.map(id=>skills.get(id)),...np.map(id=>tds.get(id))]);
  const transform = {};
  for (const id of targets) {
    if (!actors.has(id)) error(s.id, '缺少变身目标 ' + id);
    else if (s.id !== id && !path.includes(id)) transform[id] = state(actors.get(id),look,[...path,s.id]);
  }
  const normal = at(0);
  // 单列活动额外获得的特性，避免普通特性在各个活动中重复计数。
  const eventTraits = Object.fromEntries(events.map(e=>[e,at(e).filter(x=>!normal.includes(x))]));
  return {attribute:attr != null && attr !== 'default' ? attr : s.attribute, traits:normal,
    eventTraits, ...stats, passive, skills:kits, noblePhantasms:np, transform};
}

const summary = {servants:catalog.size, costumes:0, appearances:0, checked:0, merged:0,
  defaultCombatGroups:0, defaultCombatAndBondGroups:0, defaultMultiple:0,
  allCombatGroups:0, allCombatAndBondGroups:0, allMultiple:0, crossBond:0};
const different = [], fields = {};
const diff = (left,right) => Object.keys(left).filter(k=>!isDeepStrictEqual(left[k],right[k]));
for (const row of catalog.values()) {
  const id = row.id, s = actors.get(id);
  if (!s) { error(id,'引擎缺少此从者'); continue; }
  const costumes = Object.entries(s.profile?.costume ?? {}).filter(([,c])=>c.shortName).map(([k])=>+k);
  const looks = [0,1,2,3,4,...costumes];
  const listed = (row.forms ?? []).flatMap(f=>(f.appearances ?? []).map(a=>a.lc ?? a.costume));
  if (!isDeepStrictEqual(unique(looks),unique(listed)) || listed.length !== looks.length)
    error(id,'羁绊形态中的可用外观不齐或重复，期望 '+looks+'，实际 '+listed);
  const all = options(id,{},{costumes}), plain = options(id,{},{});
  summary.appearances += looks.length;
  summary.costumes += costumes.length;
  summary.defaultCombatAndBondGroups += plain.length;
  const nDefault = new Set(plain.map(x=>x.key)).size;
  summary.defaultCombatGroups += nDefault;
  if (nDefault>1) summary.defaultMultiple++;
  summary.allCombatAndBondGroups += all.length;
  if (plain[0]?.battleForm !== 4) error(id,'默认未优先选最高再临');
  const groups = new Map(), byLook = new Map();
  for (const look of looks) {
    const pin = options(id,{}, {costumes,battleForms:{['o'+id]:look}});
    const sup = options(id,{limitCount:Math.min(4,look)}, {costumes,battleForms:{['s'+id]:look}},true);
    if (pin.length !== 1 || pin[0].battleForm !== look || !isDeepStrictEqual(sup,pin)) {
      error(id,'己方/助战无法准确锁定外观 '+look); continue;
    }
    const {key,form} = pin[0];
    if (!row.forms[form]?.appearances?.some(x=>(x.lc??x.costume)===look)) error(id,'羁绊组错位 '+look);
    for (const rows of look>4 ? [all] : [plain,all]) {
      if (rows.filter(x=>x.key===key && x.form===form).length !== 1) error(id,'缺失或重复的战斗与羁绊组合 '+look);
    }
    const detail = state(s,look);
    summary.checked++;
    byLook.set(look,detail);
    if (!groups.has(key)) groups.set(key,{key,looks:[],forms:new Set()});
    const g = groups.get(key);
    if (g.looks.length) {
      summary.merged++;
      const first = g.looks[0], delta = diff(byLook.get(first),detail);
      if (delta.length) error(id,'误合并 '+first+' / '+look+'，差异 '+delta.join(', '));
    }
    g.looks.push(look);
    g.forms.add(form);
  }
  summary.allCombatGroups += groups.size;
  if (groups.size>1) summary.allMultiple++;
  if ([...groups.values()].some(g=>g.forms.size>1)) summary.crossBond++;
  const defaults = byLook.get(4);
  if (!defaults) continue;
  const branches = [...groups.values()].map(g=>{
    const detail=byLook.get(g.looks[0]);
    const delta=diff(defaults,detail);
    return {key:g.key, appearances:g.looks, bondForms:[...g.forms],
      differences:Object.fromEntries(delta.map(k=>[k,{default:defaults[k],actual:detail[k]}]))};
  });
  for (const k of new Set(branches.flatMap(b=>Object.keys(b.differences)))) fields[k]=(fields[k]??0)+1;
  if (groups.size>1 || branches.some(b=>b.bondForms.length>1)) {
    different.push({id,name:row.cn||row.jp||s.name,defaultCombatGroups:nDefault,branches});
  }
}
if (unexpected.size) error('*','新字段需复核 '+[...unexpected].join(', '));
if (summary.appearances !== summary.checked) error('*','存在未核对的外观');
const report = {dataGeneratedAt:data.generatedAt, summary, differencesByServant:fields, errors:[...errors],
  unrecognizedFields:[...unexpected], servants:different};
if (values.report) writeFileSync(resolve(values.report),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,servants:undefined},null,2));
if (errors.size) process.exitCode=1;
