// 形态分组只保证羁绊等价。实际战斗仍须逐个区分外观。
// 灵衣资格由用户指定。未解锁的再临阶段不能作为当前可用外观。
export function appearances(data,account,settings,config,shapeIndex=null){
  const representatives=new Map();
  const byId=new Map(data.servants.map(v=>[v.id,v]));
  const allowed=new Set(settings.costumes??[]);
  function options(c,sup){
    if(!c)return [null];
    const borrow=c.kind==='support',id=borrow?sup:c.id;
    if(id==null)return [null];
    const all=byId.get(id)?.forms;
    const group=settings.forms?.[id]??c.form??0;
    const forms=borrow?all:[all?.[group]];
    const choices=forms?.flatMap(f=>f?.appearances??[])??[];
    if(!choices.length)return [null];
    // 账号里没有的己方从者（后排范围里“全角色”或自己加的、分层里手动加的，用户 2026-12-11）按再临 4；后排的外观不影响战斗
    const max=borrow?(config.profile(id).limitCount??4):(account.servants[id]?.limitCount??4);
    if(shapeIndex){
      const key=[borrow,id,group,max].join('/');
      if(!representatives.has(key)){
        const options=shapeIndex(id,{limitCount:max},settings,borrow);
        const matches=borrow?options:options.filter(x=>x.form===group);
        const seen=new Set();
        representatives.set(key,matches.filter(x=>!seen.has(x.key)&&seen.add(x.key)).map(x=>x.battleForm));
      }
      return representatives.get(key);
    }
    const pinned=settings.battleForms?.[(borrow?'s':'o')+id]??(settings.actualAppearance?max:null);
    const result=choices.filter(x=>x.lc!=null?x.lc<=max:allowed.has(x.costume))
      .map(x=>x.lc??x.costume).filter(x=>pinned==null||x===pinned);
    return [...new Set(result)].sort((a,b)=>Number(b===max)-Number(a===max)||a-b);
  }
  return function* variants(layout,sup){
    const lists=layout.map(c=>options(c,sup));
    if(lists.some(x=>!x.length))return;
    const path=lists.map(x=>x[0]);
    // 前排变动最快。每次只生成一个出击输入。
    function* walk(i){
      if(i<0){yield path.slice();return;}
      for(const x of lists[i]){path[i]=x;yield* walk(i-1);}
    }
    yield* walk(lists.length-1);
  };
}
