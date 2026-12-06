// 普通卡用 0..14 的物理编号。等价类只来自引擎，不能按颜色自行合并。
export function matchHand(strategy, node, hand) {
  if (hand.length !== 5 || new Set(hand).size !== 5) return null;
  const groups = new Map();
  for (const ids of strategy.cardClasses ?? []) for (const id of ids) groups.set(id,Math.min(...ids));
  const cls = id => groups.get(id) ?? id;
  const sorted = ids => [...ids].sort((a,b) => cls(a)-cls(b) || a-b);
  const actual = sorted(hand);
  for (const branch of node.branches ?? []) {
    const representative = sorted(branch.hand);
    if (representative.length !== 5 || representative.some((id,i) => cls(id)!==cls(actual[i]))) continue;
    const map = new Map(representative.map((id,i) => [id,actual[i]]));
    return { branch, cardId:id => map.get(id) ?? id };
  }
  return null;
}

export function followingStep(root,branch) {
  if (!branch) return {};
  const redraw=branch.redraw!=null || branch.redrawId!=null;
  const id=redraw?branch.redrawId:branch.nextId;
  return {redraw,next:branch.redraw ?? branch.next ?? root.nodes?.[id],referenced:id!=null};
}

export function cardLabel(strategy,id,actualType) {
  const type = ({1:'蓝',2:'红',3:'绿'})[actualType ?? strategy.cardTypes?.[id]] ?? '';
  const code = strategy.cardCodes?.[id], atk = strategy.cardStrengthens?.[id];
  return (Math.floor(id/5)+1)+'号第'+(id%5+1)+'张'+type+(code?' · 纹章'+code:'')+(atk?' · +'+atk:'');
}

export function skillLabel(x) {
  return (x.enemyTarget == null ? '' : '先选敌方 '+(x.enemyTarget+1)+' 号，再用')+
    (x.mc != null ? '礼装技能 '+(x.mc+1) : (x.svt+1)+' 号技能 '+(x.skill+1))+
    (x.target == null ? '' : ' → '+(x.target+1)+' 号')+
    (x.choice == null ? '' : '，选第 '+(x.choice+1)+' 项')+
    (x.tdChoice == null ? '' : '，选'+(({1:'蓝',2:'红',3:'绿'})[x.tdChoice] ?? '第 '+x.tdChoice+' 个')+'宝具');
}

// 本机实时传输仅推送新策略。按次处理，原榜单和最终导出的 JSON 始终包含完整策略。
function remap(result, fn) {
  const mapEntry=e=>({...e,verification:fn(e.verification),...(e.alternatives&&{alternatives:e.alternatives.map(mapEntry)})});
  const board = b => ({...b,tiers:Object.fromEntries(Object.entries(b.tiers).map(([key,t])=>
    [key,{...t,results:t.results.map(mapEntry)}]))});
  return {...board(result),...(result.preferred && {preferred:Object.fromEntries(
    Object.entries(result.preferred).map(([key,b])=>[key,board(b)]))})};
}

export function packUpdates() {
  let previous = new Map(), nextId = 1;
  return result => {
    const current = new Map(), strategies = {};
    const packed = remap(result, verification => {
      if (!verification?.strategy) return verification;
      const {strategy,...rest} = verification;
      let id = current.get(strategy) ?? previous.get(strategy);
      if (!id) { id = nextId++; strategies[id] = strategy; }
      current.set(strategy,id);
      return {...rest,strategyId:id};
    });
    previous = current;
    return {result:packed,strategies};
  };
}

export function unpackUpdates() {
  let previous = new Map();
  return ({result,strategies}) => {
    if (!strategies) return result;
    const current = new Map();
    const full = remap(result, verification => {
      if (!verification?.strategyId) return verification;
      const {strategyId,...rest} = verification;
      const strategy = strategies[strategyId] ?? previous.get(strategyId);
      if (!strategy) throw Error('未收到完整手牌策略，请保留上次榜单');
      current.set(strategyId,strategy);
      return {...rest,strategy};
    });
    previous = current;
    return full;
  };
}


// 极接近 100% 的有理数可能显示为 100。只有分子等于分母才写成全覆盖。
export function coverageLabel(v) {
  if (!v.coverageFraction) return v.coveragePercent+'%';
  const [n,d] = v.coverageFraction.map(BigInt);
  if (n===d) return '100%';
  const scaled = n*1000000n/d;
  return '至少 '+(Number(scaled)/10000)+'%（'+n+'/'+d+'）';
}
