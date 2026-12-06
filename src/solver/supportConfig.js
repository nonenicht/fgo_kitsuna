import {codeNames} from './trainingCatalog.js';
import { supportServant } from './tiers.js';

function object(value, path) {
  if (!value || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw Error(`${path} 必须是对象`);
  }
  return value;
}

function integer(value, path, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw Error(`${path} 必须是 ${min} 到 ${max} 的整数`);
  }
  return value;
}

function idKey(key, path, max) {
  if (!/^[1-9]\d*$/.test(key)) throw Error(`${path} 的键必须是正整数`);
  return integer(Number(key), path, 1, max);
}

function array(values, path, min, max, check) {
  if (!Array.isArray(values) || values.length < min || values.length > max) {
    throw Error(`${path} 需要 ${min === max ? min : min + ' 到 ' + max} 项`);
  }
  return Array.from(values, (v, i) => check(v, `${path}[${i}]`));
}

function stats(value, path) {
  if (value === 'max') return value;
  const keys = Object.keys(object(value, path));
  if (keys.length !== 1 || keys[0] !== 'byClass') throw Error(`${path} 需要 max 或仅含 byClass 的对象`);
  for (const [cls, counts] of Object.entries(object(value.byClass, path + '.byClass'))) {
    idKey(cls, path + '.byClass');
    for (const [type, count] of Object.entries(object(counts, `${path}.byClass.${cls}`))) {
      idKey(type, `${path}.byClass.${cls}`, 5);
      integer(count, `${path}.byClass.${cls}.${type}`, 0);
    }
  }
  return structuredClone(value);
}

// 只解释助战练度和礼装候选。位置与身份锁由 bindCells 处理。
export function createSupportConfig(locks = {}, { grandQuest, supports, data, supportSlots = grandQuest ? 2 : 1 }) {
  integer(supportSlots, '助战礼装格数', 1, grandQuest ? 2 : 1);
  const known = new Set(['supportRow', 'supportSlot', 'supportIds', 'supportDefaults', 'supportOverrides', 'supportCEs']);
  for (const key of Object.keys(locks)) {
    if (key.startsWith('support') && !known.has(key)) throw Error(`未知助战设置 ${key}`);
  }
  const ceIds = new Set(data.ces.map(c => c.id));
  const checkedCE = (id, path) => {
    if (!ceIds.has(integer(id, path))) throw Error(`${path} 未知礼装 ${id}`);
    return id;
  };
  const slots = fill => Array(supportSlots).fill(fill);
  const ceOptions = slots(null);
  const requested = {};
  if (locks.supportCEs !== undefined) {
    const options = array(locks.supportCEs, 'supportCEs', 0, supportSlots, (ids, path) =>
      ids === null ? null : [...new Set(array(ids, path, 1, Number.MAX_SAFE_INTEGER, checkedCE))]);
    Object.assign(ceOptions, options);
    if (ceOptions.some(Boolean)) requested.supportCEs = structuredClone(ceOptions);
  }

  function parse(input, path) {
    const result = {};
    for (const [key, v] of Object.entries(object(input, path))) {
      const p = path + '.' + key;
      if (!grandQuest && (key === 'grandStats' || key === 'grandBoard' || (key === 'bondMode' && v !== 'auto'))) {
        throw Error(`${p} 只能用于冠位战`);
      }
      switch (key) {
        case 'limitCount': result.limitCount = integer(v, p, 0, 4); break;
        case 'lv': result.lv = integer(v, p, 1, 120); break;
        case 'tdLv': result.tdLv = integer(v, p, 1, 5); break;
        case 'atkFou':
        case 'hpFou': result[key] = integer(v, p, 0, 2000); break;
        case 'skillLvs': result.skillLvs = array(v, p, 3, 3, (n, k) => integer(n, k, 1, 10)); break;
        case 'appendLvs': result.appendLvs = array(v, p, 5, 5, (n, k) => integer(n, k, 0, 10)); break;
        case 'cardStrengthens':
          result[key]=array(v,p,5,5,(n,k)=>integer(n,k,0,500));
          if(result[key].some(x=>x%20))throw Error('单卡 ATK 以 20 为单位');
          break;
        case 'commandCodes':
          result[key]=array(v,p,5,5,(n,k)=>{
            if(n==null||n===0)return null;
            if(!Object.hasOwn(codeNames,integer(n,k)))throw Error('未知助战纹章 '+n);
            return n;
          });break;
        case 'classBoard':
        case 'grandBoard':
          // 数据简表不含各盘格子和解锁前置。这里只验证格式，[] 明确表示全关。
          result[key] = v === 'full' ? v : [...new Set(array(v, p, 0, Number.MAX_SAFE_INTEGER, integer))];
          break;
        case 'grandStats': result.grandStats = stats(v, p); break;
        case 'bondMode':
          if (!['auto', 'np50', 'bond'].includes(v)) throw Error(`${p} 需要 auto、np50 或 bond`);
          result.bondMode = v;
          break;
        case 'ceLevels': result.ceLevels = array(v, p, 1, supportSlots, (n, k) => integer(n, k, 1, 100)); break;
        case 'ceMlb':
          result.ceMlb = array(v, p, 1, supportSlots, (b, k) => {
            if (typeof b !== 'boolean') throw Error(`${k} 必须是布尔值`);
            return b;
          });
          break;
        default: throw Error(`未知助战设置 ${p}`);
      }
    }
    return result;
  }

  const defaults = parse(locks.supportDefaults === undefined ? {} : locks.supportDefaults, 'supportDefaults');
  if (Object.keys(defaults).length) requested.supportDefaults = defaults;
  const allowed = new Set(supports.map(s => s.id));
  const overrides = {};
  const raw = locks.supportOverrides === undefined ? {} : object(locks.supportOverrides, 'supportOverrides');
  for (const [key, value] of Object.entries(raw)) {
    const id = idKey(key, 'supportOverrides');
    if (!allowed.has(id)) throw Error(`单骑覆盖的助战不在候选内 ${id}`);
    const patch = parse(value, 'supportOverrides.' + key);
    if (Object.keys(patch).length) overrides[id] = patch;
  }
  if (Object.keys(overrides).length) requested.supportOverrides = overrides;

  const profiles = new Map();
  for (const sv of supports) {
    const preset = supportServant(sv, { grand: grandQuest });
    delete preset.bondCe;
    const patch = overrides[sv.id] ?? {};
    profiles.set(sv.id, {
      ...preset, bondMode: 'auto', ...defaults, ...patch,
      // 只指定第一格时保留第二格的设置。未指定等级时沿用引擎原本的礼装等级。
      ceLevels: Object.assign(slots(null), defaults.ceLevels, patch.ceLevels),
      ceMlb: Object.assign(slots(true), defaults.ceMlb, patch.ceMlb),
    });
  }
  function profile(id) {
    if (!profiles.has(id)) throw Error(`助战不在候选内 ${id}`);
    return profiles.get(id);
  }
  function build(id, supCell, np50 = false) {
    const { ceLevels, ceMlb, bondMode, ...sv } = profile(id);
    if (grandQuest) sv[(bondMode === 'auto' ? np50 : bondMode === 'np50') ? 'bondCeNp50' : 'bondCe'] = true;
    for (const [i, ce] of (supCell?.ces ?? []).entries()) {
      if (ce == null) continue;
      if (i >= supportSlots) throw Error('助战没有此礼装格');
      checkedCE(ce, `助战礼装第 ${i + 1} 格`);
      if (ceOptions[i] && !ceOptions[i].includes(ce)) throw Error(`礼装 ${ce} 不在助战第 ${i + 1} 格候选内`);
      // 未满破且未知等级时用一级，避免把满级攻击力算进可行解。
      const lv = ceLevels[i] ?? (ceMlb[i] ? null : 1);
      sv[i ? 'equip3' : 'ce'] = { id: ce, limitBreak: ceMlb[i], ...(lv != null && { lv }) };
    }
    return sv;
  }
  return { active: Object.keys(requested).length > 0, requested: structuredClone(requested), ceOptions, profile, build };
}
