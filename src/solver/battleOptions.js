// 一次搜索使用同一组战斗判定参数。覆盖率以整数百分比输入，伤害乱数以千分比输入。
import { normalizePointBuffs } from './pointBuffs.js';
export const DEFAULT_BATTLE_OPTIONS = Object.freeze({ random: 900, probability:100, critAll: 42, critFocus: 25, coverage: 100,
  eventBonus:Object.freeze({}), extraBuffs:Object.freeze({}), fullBoards:true, manualEvent:false });

export const EXTRA_LABELS=Object.freeze({
  atk:'攻击力',card:'全色卡性能',buster:'红卡性能',arts:'蓝卡性能',quick:'绿卡性能',
  power:'威力加成',np:'宝具威力',crit:'暴击威力',npSpecial:'宝具特攻倍率',
});

export function describeExtra(values={}) {
  return Object.entries(EXTRA_LABELS).filter(([k])=>values[k]).map(([k,label])=>
    label+' +'+values[k]+(k==='npSpecial'?' 个百分点':'%')).join('、');
}

function object(x) {
  return !!x && typeof x==='object' && !Array.isArray(x);
}
function checkId(id) {
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(+id)) throw Error('请使用有效的从者 ID');
}
function checkPercent(v) {
  if(typeof v!=='number' || !Number.isInteger(v*10) || v<0 || v>1000)
    throw Error('加成须为 0 到 1000 的百分数，最多一位小数');
}

export function normalizeBattleOptions(options = {},questId) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(k => k!=='eventBondChoices' && k!=='pointBuffs' && k!=='fieldReleases' && !Object.hasOwn(DEFAULT_BATTLE_OPTIONS, k))) throw Error('请检查战斗判定参数名称');
  const result = { ...DEFAULT_BATTLE_OPTIONS, ...options };
  const choices = options.eventBondChoices ?? {};
  if (!object(choices)) throw Error('活动兑换名额不正确');
  delete result.eventBondChoices;
  for (const [event, slots] of Object.entries(choices)) {
    checkId(event);
    if (!Array.isArray(slots) || slots.some(id => !Number.isSafeInteger(id) || id < 0) ||
        new Set(slots.filter(Boolean)).size !== slots.filter(Boolean).length) throw Error('活动兑换名额重复或无效');
    if (slots.some(Boolean)) (result.eventBondChoices ??= {})[event] = slots.slice();
  }
  const flags=options.fieldReleases??{};
  if(!object(flags)||Object.entries(flags).some(([k,v])=>!(/^\d+$/.test(k)&&String(+k)===k&&Number.isSafeInteger(+k)&&typeof v==='boolean')))
    throw Error('场地条件须使用有效编号和明确的满足或不满足选项');
  if(Object.keys(flags).length)result.fieldReleases={...flags};
  else delete result.fieldReleases;
  for (const [k, label, lo, hi] of [
    ['probability','概率技能门槛（%）',0,100], ['random', '伤害乱数（千分比）', 900, 1100], ['critAll', '全体暴击星数', 0, 50],
    ['critFocus', '集星暴击星数', 0, 50], ['coverage', '要求覆盖率（%）', 1, 100],
  ]) {
    if (!Number.isInteger(result[k]) || result[k] < lo || result[k] > hi)
      throw Error(label + '应为 ' + lo + ' 到 ' + hi + ' 的整数');
  }
  if (![95,100].includes(result.coverage)) throw Error('整场发牌覆盖率请选择 95% 或 100%');
  if (result.critFocus > result.critAll) throw Error('集星暴击所需星数不能高于全体暴击所需星数');
  if (result.fullBoards!==true || typeof result.manualEvent!=='boolean') throw Error('本版统一使用满盘，请检查战斗参数');
  if (!object(result.eventBonus) || !object(result.extraBuffs)) throw Error('请按从者 ID 填写加成');
  const legacy={}, extra={};
  for (const [id,v] of Object.entries(result.eventBonus)) {
    checkId(id);
    checkPercent(v);
    if(v) legacy[id]=v;
  }
  for(const [id,values] of Object.entries(result.extraBuffs)) {
    checkId(id);
    if(!object(values)) throw Error('每位从者的额外加成需按乘区填写');
    for(const [k,v] of Object.entries(values)) {
      if(!Object.hasOwn(EXTRA_LABELS,k)) throw Error('未知加成字段 · '+k);
      if(v==null || v==='') continue;
      checkPercent(v);
      if(v) (extra[id]??={})[k]=v;
    }
  }
  if(result.manualEvent ? Object.keys(extra).length : Object.keys(legacy).length)
    throw Error('旧版手动活动规则与自动活动加成不能混用');
  const points=normalizePointBuffs(options.pointBuffs,questId);
  if(Object.keys(points).length){
    if(result.manualEvent)throw Error('活动点数不能与旧版手动活动规则混用');
    result.pointBuffs=points;
  }else delete result.pointBuffs;
  result.eventBonus=legacy;
  result.extraBuffs=extra;
  return result;
}

export function validateBonusIds(options,data) {
  const ids=new Set(data.servants.map(s=>s.id));
  for(const id of Object.keys({...options.eventBonus,...options.extraBuffs})) if(!ids.has(+id)) throw Error('加成的从者 ID 不存在 · '+id);
}

// 查询和复核共用。旧榜单未开启满盘时仍按当时的配置重建输入。
export function applyBattleBoards(sv,grandQuest,options) {
  if (!sv || options?.fullBoards!==true) return sv;
  const out={...sv,classBoard:'full'};
  if (grandQuest && sv.grand===true) {
    out.grandBoard='full';
    out.grandStats='max';
  } else {
    delete out.grandBoard;
    delete out.grandStats;
  }
  return out;
}

export function checkEngineOptions(ready, proveHands, options) {
  if(options.eventBondChoices && ready.some(r=>r.eventBondChoices!==1))throw Error('请更新引擎以支持活动兑换加成');
  if(Object.keys(options.pointBuffs??{}).length && ready.some(r=>r.pointBuffs!==1))
    throw Error('请更新引擎以支持活动点数档次校验');
  if(options.fieldReleases&&ready.some(r=>r.fieldReleases!==1))throw Error('请更新引擎以支持场地条件');
  if(options.probability!=null&&options.probability!==100&&ready.some(r=>r.probability!==1))throw Error("请更新引擎以支持概率效果门槛");
  if (!options.manualEvent && (proveHands || Object.keys(options.extraBuffs).length) && ready.some(r=>r.extraBuffs!==1))
    throw Error('请更新本机战斗引擎以支持自动活动效果和额外乘区加成');
  if (options.manualEvent && ready.some(r=>r.manualEvent!==1))
    throw Error('请更新本机战斗引擎以支持手动活动加成和满盘规则');
  if (proveHands && ready.some(r => r.proveHands !== 1))
    throw Error('当前战斗引擎不支持手牌验证。请更新本机引擎。');
  if (ready.some(r => r.proveHands !== 1) &&
      (['random','critAll','critFocus','coverage'].some(k => options[k] !== DEFAULT_BATTLE_OPTIONS[k]) || Object.keys(options.eventBonus).length))
    throw Error('旧版战斗引擎仅能使用默认判定参数。请更新本机引擎。');
}


// 命令行也接受 930。页面用 0.930，避免浮点乘法把 1.001 变成 1000.999…。
export function parseRandom(value) {
  const text = String(value).trim();
  if (/^\d{3,4}$/.test(text)) return Number(text);
  if (!/^(?:0?\.\d{1,3}|1(?:\.\d{1,3})?)$/.test(text)) throw Error('伤害乱数请填 0.900 到 1.100，最多三位小数');
  return Math.round(Number(text) * 1000);
}

// 旧版只有百分数。引擎同时提供精确分数时，用整数判定临界值，防止把接近全覆盖误算为全覆盖。
export function meetsCoverage(result,required) {
  const {coveragePercent:p,coverageFraction:f}=result;
  if (!Number.isFinite(p) || p<0 || p>100 || ![95,100].includes(required)) return false;
  if (f==null) return p>=required;
  if (!Array.isArray(f) || f.length!==2 || !f.every(v=>typeof v==='string' && /^\d+$/.test(v))) return false;
  const [n,d]=f.map(BigInt);
  return d>0n && n<=d && n*100n>=BigInt(required)*d;
}
