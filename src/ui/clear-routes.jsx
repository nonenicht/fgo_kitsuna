import {useEffect,useState,useRef} from 'preact/hooks';
import {fieldTeam,SkillActions,ChainView,SvtIcon} from './icons.jsx';
import {SimplePlan,RuleCards} from './simple-plan.jsx';
import {coverageLabel} from './hand-strategy.js';
import {HandView} from './hand-view.jsx';
async function post(path,body){
 const r=await fetch('/__kitsuna/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok)throw Error(await r.text());
 return path==='stop'?null:r.json();
}
const status=s=>({failed:'本时序未通过',unknown:'本路线未确认',pending:'有续算进度',pass:'已通过',paused:'已暂停'})[s]||'尚无结论';
export function ClearRoutes({data,id,ids,runLocal,busy}){
 const [old,pick]=useState(''),[page,go]=useState(0),[list,set]=useState(null),[error,err]=useState(''),[job,start]=useState(null),[msg,tell]=useState(''),[result,show]=useState(null),[rev,refresh]=useState(0);
 const [remaining,filter]=useState(false);
 const [group,selectGroup]=useState(null);
 const current=old||id,token=useRef(null);
 useEffect(()=>{pick('')},[id]);
 useEffect(()=>{selectGroup(null)},[current]);
 useEffect(()=>{go(0);show(null);set(null)},[current,group,remaining]);
 useEffect(()=>{
   if(!current)return;
   let dead=false,t;
   const load=async()=>{try{const x=await post('routes',{id:current,op:'list',page,grouped:true,group,remaining});if(!dead)set(x)}
     catch(e){if(!dead)tellList(String(e))}
     finally{if(!dead&&(busy||job))t=setTimeout(load,2000)}};
   function tellList(message){set({error:message,total:0,rows:[]})}
   load();return()=>{dead=true;clearTimeout(t)};
 },[current,page,busy,job,rev,group,remaining]);
 async function act(op,k,value){
   err('');
   try{const x=await post('routes',{id:current,op,k,value,page});
     if(op==='result'||op==='extendedResult')show({k,v:x,extended:op==='extendedResult'});else refresh(n=>n+1);
   }catch(e){err(String(e))}
 }
 async function review(row,extended=false){
   if(token.current)return;
   const runToken=crypto.randomUUID();token.current=runToken;start(row.k);err('');tell('正在启动独立复核');
   try{await runLocal({runToken,routeReview:{id:current,k:row.k,extended}},new AbortController().signal,m=>tell(m.result?status(m.result.status):m.message))}
   catch(e){err(String(e))}
   finally{token.current=null;start(null);refresh(n=>n+1)}
 }
 if(!current)return null;
 const label=(a,id)=>{const x=a.find(x=>x.id===id);return x?.cn||x?.jp||id};
 return <section class="fold">
 <h3>清场与手动复核 · {list?.teams??0} 队 · {list?.routes??0} 条记录</h3>
 {group&&<button onClick={()=>selectGroup(null)}>返回全部前排</button>}
 <p>主搜索只找 S0 纯宝具和 S1 任意补位，允许重新安排技能。未通过只针对本时序。S2 指定颜色或从者、S3 简单条件分支仅在手动选择后复核，单独保存，不混入主榜。展开可查看各配置和样例。手动复核同样遵守单怪、开场 10 万 HP 和末面强制出卡限制。通过覆盖率和独立重放后才能确认为稳定打法。停止主搜索后仍可查看和单独复核。</p>
 <button aria-pressed={!remaining} onClick={()=>{filter(false);selectGroup(null)}}>全部前排</button> <button aria-pressed={remaining} onClick={()=>{filter(true);selectGroup(null)}}>手动复核 · 全部未通过或已暂停路线</button>
 {remaining&&<p>包括主搜索停止、达到一分钟、简化证明不足、尚未轮到或已有反例的记录。同队的其他打法通过后，仍可在这里查看。可选深度 S0 / S1 或扩展 S2 / S3。手动复核不限一分钟，可暂停。</p>}
 <label>本机记录 <select value={old} onChange={e=>pick(e.currentTarget.value)}><option value="">当前 · {id?.slice(0,8)}</option>{(ids||[]).filter(x=>x!==id).map(x=><option value={x} key={x}>{x.slice(0,12)}</option>)}</select></label>
 <button onClick={()=>refresh(n=>n+1)}>刷新</button>
 {list?.auto!=null&&<label><input type="checkbox" checked={list.auto} onChange={e=>act('default',null,e.currentTarget.checked)}/>主搜索默认自动复核</label>}
 <p class="small">单条设置优先。长复核自动轮转。同一战斗配置通过后，其他样例不再重复寻找打法。手动复核期间，自动调度暂让出该条路线。暂缓在当前时间片结束后生效。手动复核独立运行，可在停止主搜索后继续。已结束的榜单保持原样。</p>
 {job&&<button onClick={()=>post('stop',{runToken:token.current}).catch(e=>err(String(e)))}>暂停手动复核并保存</button>}
 <div role="status">{msg}</div>{(error||list?.error)&&<p class="warn">{error||list.error}</p>}
 {list?.total>20&&<div><button disabled={!page} onClick={()=>go(page-1)}>上一页</button> {page+1} / {Math.ceil(list.total/20)} <button disabled={(page+1)*20>=list.total} onClick={()=>go(page+1)}>下一页</button></div>}
 <div style="max-height:65vh;overflow:auto">
 {list?.rows.map(row=>{
 const {req,k}=row,verified=row.verified||row.teamVerified,team=req.team.slice(0,3),mc=req.mysticCode;
 const entry={layout:team.map(x=>({id:x.svtId,kind:x.support?'support':'own'})),mysticCode:mc};
 const front=fieldTeam(data,entry);
 return <article key={k} style="border-top:1px solid #8886;padding:12px 0">
 {!group&&<button onClick={()=>selectGroup(row.group)}>查看本队 {row.count} 条记录和逐条控制</button>}
 <span class="acts">{front.map(s=><SvtIcon sv={s}/>)}</span> <b>#{row.number} · {team.map(x=>(x.support?'助战 ':'')+label(data.servants,x.svtId)).join(' / ')} · {data.mysticCodes?.[mc?.id]?.cn||mc?.id||'无御主礼装'}</b>
 {row.closed&&!verified&&<p>本轮自动处理结束，未确认 S0 / S1。不会自动进入扩展复核。</p>}
 <p>{new Date(row.at).toLocaleString()} · 关卡 {req.quest?.id} · 要求 {req.options.coverage}% · {row.verified?'已通过复核':row.teamVerified?'同配置已有合格策略，示例本身未单独认证':row.cards?'一次清场样例':'待验证候选'} · {row.main?.npState==='needsReview'?'需检查手牌':row.main?.npState==='certifying'?'宝具路径已找到':''} · 自动 {row.main?.manualDepth?"已转手动（旧版记录）":!busy&&row.main?.status==="pending"?"已停，可续审":status(row.main?.status)} · 手动 {job===k?'运行中':status(row.manual?.status)}</p>
 {/* “转手动”只在旧搜索的多面分支里有，那部分已删（用户 2026-12-11），新记录一律记 false、不显示；旧版存下的记录照样能看 */}
 {row.main?.manualDepth&&<p>旧版记录：已转手动 · {row.main.reason} · 自动 S1 累计 {((row.main.s1Ms??0)/1000).toFixed(1)} 秒</p>}
 {!row.verified&&<><select aria-label="这条路线的自动复核设置" value={row.choice} onChange={e=>act('choose',k,e.currentTarget.value)}><option value="default">跟随默认</option><option value="auto">自动复核</option><option value="pause">暂缓自动复核</option></select>
 <button disabled={!!job} onClick={()=>review(row)}>深度复核 S0 / S1 或继续</button></>}
 {!row.verified&&<button disabled={!!job} onClick={()=>review(row,true)}>单独检查 S2 / S3 或继续</button>}
 <span> 扩展复核 {status(row.extended?.status)}</span>
 {row.extended?.status==='pass'&&<button onClick={()=>act('extendedResult',k)}>查看扩展打法</button>}
 <details><summary>查看配置和图形打法</summary>
 {team.map((x,i)=><p>{i+1} 号 · {label(data.servants,x.svtId)} · {[x.ce,x.equip3].filter(Boolean).map(c=>label(data.ces,c.id)+' Lv.'+c.lv).join(' / ')||'未带礼装'}</p>)}
 {row.program?<SimplePlan preview verification={{strategy:{program:row.program}}} data={data} entry={entry}/>:<>
 <p class="small">{row.cards?'以下为一次清场时实际选择的卡，不能据此推断其他手牌也能过。':'候选时序。没有保存实体卡时只显示待核对的出牌要求。'}</p>
 {row.plan.map((w,i)=><section key={i} class="playbook-rule">
 <b>第 {w.wave??i+1} 面</b>
 <div><SkillActions numbered list={w.skills} team={front} mc={mc} data={data}/></div>
 <div>{w.enemyTarget!=null&&<span class="enemy-target">敌 {w.enemyTarget+1} 号</span>}
 {row.cards?.[i]?.length?<ChainView cards={row.cards[i]} team={front} root={{}}/>:
 <RuleCards team={front} cards={w.fixedCards??(w.cardPattern??[...w.nps,...Array(Math.max(0,3-w.nps.length)).fill(-1)]).map(n=>n>=0?{np:n}:{})}/>}</div>
 </section>)}
 </>}
 <details><summary>完整战斗配置</summary><pre style="white-space:pre-wrap">{JSON.stringify(req,null,2)}</pre></details></details>
 {verified&&<button onClick={()=>result?.k===k?show(null):act('result',k)}>{result?.k===k?'收起打法':'查看已复核打法'}</button>}
 {result?.k===k&&result.v&&<><p>已验证覆盖率 {coverageLabel(result.v)}</p><HandView data={data} entry={entry} verification={result.v} coverage={req.options.coverage}/></>}
 </article>})}</div></section>;
}
