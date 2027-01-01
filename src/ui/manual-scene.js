// 编辑器只预览明确选择的宝具变化，不替引擎判断技能可用性、触发条件或伤害。
// 复制取施技瞬间的颜色。先复制、后换色时，已复制的颜色不能随之改变。
export function previewNps(steps, wave, team, rules,looks=[]) {
  const view=(id,form)=>rules?.[id]?.views?.[form]??rules?.[id];
  const display=team.map((s,i)=>view(s?.id,looks[i]??s?.battleForm??s?.limitCount??4));
  const base=team.map((s,i)=>display[i]?.np??{card:s?.np});
  const history=team.map(()=>[]);
  const active=(i,w)=>history[i]?.findLast(x=>x.end>w)??base[i];
  const changes=[],used=[];
  for(let w=0;w<=wave;w++){
    for(const [index,a] of (steps[w]?.skills??[]).entries()){
      if(a.svt==null)continue;
      const i=a.svt,rule=display[i]?.special?.[a.skill];
      if(w===wave)used[index]=rule;
      if(!rule)continue;
      if(rule.transform){
        const next=view(rule.transform.id,rule.transform.form);
        if(next?.np){
          base[i]=next.np;
          display[i]=next;
          if(w===wave)changes[index]=active(i,w);
        }
        continue;
      }
      let selected;
      if(rule.targetNp){
        const target=active(a.target,w);
        if(target?.card)selected={card:target.card,range:base[i].range,source:target.range};
      }else if(rule.tdSelect)selected=rule.options?.find(v=>v.idx===a.tdChoice);
      else if(rule.buttons)selected=rule.buttons[a.choice];
      if(!selected?.card)continue;
      const duration=selected.turn??rule.turn??1;
      const effect={...selected,end:duration<0?Infinity:w+duration};
      history[i].push(effect);
      if(w===wave)changes[index]=effect;
    }
  }
  return {nps:base.map((_,i)=>active(i,wave)),changes,used,mechanics:display.map(v=>v?.special)};
}

// 关卡有空位，不能将列表顺序直接当成选敌编号。导入过的目标、已手选的目标都保留。
export function targetDraft(draft,fields){
  if(!fields)return draft;
  let same=true;
  const steps=draft.steps.map((step,i)=>{
    const foes=fields[i];
    if(!foes?.length||step.explicitTargets)return step;
    const target=foes.some(e=>e.field===step.target)?step.target:foes[0].field;
    const skillTarget=foes.some(e=>e.field===step.skillTarget)?step.skillTarget:target;
    if(target===step.target&&skillTarget===step.skillTarget)return step;
    same=false;
    return {...step,target,skillTarget};
  });
  return same?draft:{...draft,steps};
}

export function defaultMove(i,j,rule,card){
  if(i===3)return {mc:j,target:0};
  const move={svt:i,skill:j,target:i};
  if(rule?.tdSelect&&rule.options?.length){
    move.tdChoice=(rule.options.find(o=>o.card===card)??rule.options[0]).idx;
  }
  // 有按钮的技能可能有额外的星数、特性要求，不擅自选择第一个。
  return move;
}
