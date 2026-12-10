import {useState} from 'preact/hooks';

const change=(xs,i,v)=>xs.map((x,k)=>i===k?v:x);
const wave=()=>({skills:[],cards:[{any:true},{any:true},{any:true}]});
const blank=i=>({kind:i===2?'support':'own',id:null,ces:['auto','auto']});
const empty=()=>({enabled:false,cells:Array.from({length:6},(_,i)=>blank(i)),waves:[wave()]});
const label=x=>x?(x.cn||x.jp||x.name)+' · '+(x.no??x.id):'';
function Pick({list,catalog=list,value,set,placeholder,ce=false}){
  const [q,query]=useState(null);
  const found=list.find(x=>x.id===value);
  const title=found?label(found):ce&&value===null?'不带礼装':Number.isInteger(value)?(label(catalog.find(x=>x.id===value))||value)+'（请核对持有）':'';
  const choose=x=>{set(x);query(null);};
  return <div class="ref-pick">
    <input aria-label={placeholder} value={q??title} placeholder={placeholder} onFocus={()=>query('')}
      onInput={e=>query(e.currentTarget.value)} onKeyDown={e=>{if(e.key==='Escape')query(null);}}
      onBlur={e=>{if(!e.currentTarget.parentElement.contains(e.relatedTarget))query(null);}}/>
    {q!=null&&<div class="ref-options" onMouseDown={e=>e.preventDefault()}>
      <button type="button" onClick={()=>choose(ce?'auto':null)}>{ce?'自动选礼装':'清除从者'}</button>
      {ce&&<button type="button" onClick={()=>choose(null)}>本次参考不带礼装</button>}
      {list.filter(x=>[x.cn,x.jp,x.id,x.no,x.mc].join(' ').toLowerCase().includes(q.trim().toLowerCase())).slice(0,60)
        .map(x=><button type="button" onClick={()=>choose(x.id)}>{label(x)}</button>)}
    </div>}
  </div>;
}
const sel=(title,value,options,set)=><label>{title} <select aria-label={title} value={value??''}
  onChange={e=>set(e.currentTarget.value===''?undefined:Number(e.currentTarget.value))}>
  {options.map(([k,t])=><option value={k}>{t}</option>)}</select></label>;
const three=[0,1,2],automatic=['','自动'],enemy=[automatic,...three.map(i=>[i,'敌 '+(i+1)])];
const colors=[[1,'Arts'],[2,'Buster'],[3,'Quick']];
function Card({i,c,set,party}){
  const mode=c.any?0:c.np!=null?c.np+1:4;
  return <div class="row gap wrap">
    {sel('第 '+(i+1)+' 张',mode,[[0,'程序选（含宝具）'],...party.map(([k,t])=>[k+1,t+' 宝具']),[4,'普通卡']],
      v=>set(v===0?{any:true}:v===4?{}:{np:v-1}))}
    {mode===4&&<>{sel('出卡者',c.svt,[automatic,...party],svt=>set({...c,svt}))}
      {sel('卡色',c.color,[automatic,...colors],color=>set({...c,color}))}</>}
  </div>;
}
function Turn({w,index,set,party}){
  return <section class="ref-turn"><b>第 {index+1} 面</b>
    {w.skills.map((m,i)=>{
      const owner=m.mc!=null?3:m.svt;
      const put=x=>set({...w,skills:change(w.skills,i,x)});
      const move=k=>{const a=w.skills.slice();a.splice(i,1);a.splice(k,0,m);set({...w,skills:a});};
      return <div class="ref-step"><div class="row gap wrap">
        <b>{i+1}</b>
        {sel('使用者',owner,[...party,[3,'御主']],v=>put(v===3?{mc:0}:{svt:v,skill:0}))}
        {sel('技能',m.mc??m.skill,three.map(k=>[k,k+1]),v=>put({...m,[owner===3?'mc':'skill']:v}))}
        {sel('己方目标',m.target,[automatic,...party],target=>put({...m,target}))}
        {sel('敌方目标',m.enemyTarget,enemy,enemyTarget=>put({...m,enemyTarget}))}
        <button type="button" disabled={!i} onClick={()=>move(i-1)}>上移</button>
        <button type="button" onClick={()=>set({...w,skills:w.skills.filter((_,k)=>k!==i)})}>删除</button>
      </div><details><summary>技能分支与宝具变色</summary>
        {sel('技能选项',m.choice,[automatic,...[0,1,2,3,4].map(k=>[k,'第 '+(k+1)+' 项'])],choice=>put({...m,choice}))}
        {sel('宝具颜色',m.tdChoice,[automatic,...colors],tdChoice=>put({...m,tdChoice}))}
      </details></div>;
    })}
    <button type="button" onClick={()=>set({...w,skills:[...w.skills,{svt:0,skill:0}]})}>＋ 添加技能</button>
    <p>{sel('攻击目标',w.enemyTarget,enemy,enemyTarget=>set({...w,enemyTarget}))}</p>
    {w.cards.map((c,i)=><Card i={i} c={c} party={party} set={v=>set({...w,cards:change(w.cards,i,v)})}/>)}
  </section>;
}
export function ReferenceEditor({data,account,grand,value,onChange,disabled,original,supports}){
  const r=value??empty(),patch=x=>onChange({...r,...x});
  const pos=r.cells.findIndex(c=>c.kind==='support');
  const party=three.map(i=>[i,(i+1)+' '+(data.servants.find(x=>x.id===r.cells[i].id)?.cn??'号位')]);
  const mine=data.servants.filter(x=>account?.servants?.[x.id]);
  const ces=data.ces.filter(x=>account?.ces?.[x.id]?.count>0);
  return <details class="fold ref-editor"><summary>参考打法（可选） · {r.enabled?'已启用':'未启用'}</summary>
    <fieldset disabled={disabled}>
      <label><input type="checkbox" checked={r.enabled} onChange={e=>patch({enabled:e.currentTarget.checked})}/>先验证我的方案，再继续自由搜索</label>
      <p>这里的编队和操作只供首次验证。三名前排、助战、礼装和打法都可以在后续搜索中更换。主编队原有锁位仍生效。只有通过本次覆盖率要求的方案才入榜。</p>
      {r.enabled&&<>
        <p>指定前三人和助战，后排可留给程序补齐。等级、技能、外观和助战配置沿用本次设置。非羁绊礼装请先加入实战候选。</p>
        <button type="button" onClick={()=>{
          const p=original.findIndex(c=>c?.kind==='support');
          const slot=p>=0?p:original.findIndex((c,i)=>i>=2&&!c);
          patch({cells:r.cells.map((_,i)=>({kind:i===(slot<0?2:slot)?'support':'own',id:original[i]?.id??null,
            ces:[0,1].map(k=>original[i]?.ces?.[k]===undefined?'auto':original[i].ces[k])}))});
        }}>复制主编队到参考栏</button> <small>复制后可自行解除主编队锁位。也可直接在这里填写。</small>
        <p>{sel('助战位置',pos,r.cells.map((_,i)=>[i,i+1]),p=>patch({cells:r.cells.map((c,i)=>({...c,kind:i===p?'support':'own'}))}))}</p>
        {r.cells.map((c,i)=>{
          const put=x=>patch({cells:change(r.cells,i,{...c,...x})});
          return <div class="ref-member"><b>{i+1} · {i===pos?'助战':i<3?'前排':'后排'}</b>
            <Pick list={i===pos?supports:mine} value={c.id} set={id=>put({id})} placeholder={'第 '+(i+1)+' 位从者'}/>
            {(grand&&(i===pos||account?.grands?.some(g=>g.svtId===c.id))?[0,1]:[0]).map(k=>
              <Pick ce catalog={data.ces} list={i===pos?data.ces:ces} value={c.ces[k]} set={v=>put({ces:change(c.ces,k,v)})}
                placeholder={k?'报酬位礼装（自动）':'普通礼装（自动）'}/>)}
          </div>;
        })}
        <p>{sel('魔术礼装',r.mc,[['','请选择'],...Object.entries(account?.mysticCodes??{}).filter(([,lv])=>lv)
          .map(([id,lv])=>[+id,(data.mysticCodes?.[id]?.cn||data.mysticCodes?.[id]?.name||id)+' Lv.'+lv])],mc=>patch({mc}))}</p>
        {grand&&['ownNp50','supNp50'].map((k,i)=><label><input type="checkbox" checked={!!r[k]} onChange={e=>patch({[k]:e.currentTarget.checked})}/>{i?'助战':'己方'}冠位羁绊礼装转初始 NP（服从正式设置） </label>)}
        <p>每面按顺序添加技能，再指定三张卡。自动项可按手牌决定。若指定的普通卡没有发到，该手可能失败。请按实际面数填写。</p>
        {r.waves.map((w,i)=><Turn w={w} index={i} party={party} set={v=>patch({waves:change(r.waves,i,v)})}/>)}
        <button type="button" onClick={()=>patch({waves:[...r.waves,wave()]})}>＋ 添加下一面</button>
        {r.waves.length>1&&<button type="button" onClick={()=>patch({waves:r.waves.slice(0,-1)})}>移除最后一面</button>}
      </>}
    </fieldset>
  </details>;
}

