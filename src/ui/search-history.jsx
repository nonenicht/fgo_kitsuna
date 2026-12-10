import {matchRoster} from '../solver/traceRoster.js';
import {useState} from 'preact/hooks';
import {svtName} from './common.jsx';

async function read(id,page){
  const r=await fetch('/__kitsuna/history',{method:'POST',credentials:'omit',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({id,page})});
  if(!r.ok)throw Error(await r.text());
  return r.json();
}
export function SearchHistory({data,live,initial}){
  const [id,setId]=useState(initial??''),[view,setView]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [query,setQuery]=useState(''),[trace,setTrace]=useState(null);
  const key=live?.id??id.trim(),stats=live??view;
  const names=new Map(data.servants.map(x=>[x.id,svtName(x)]));
  const name=i=>i?(names.get(i)||String(i)):'—';
  const mc=i=>i?(data.mysticCodes?.[i]?.cn??i):'—';
  const fields=x=>[x.seq,x.round,Math.floor(x.ms/1000),x.stage,x.mode,x.request,x.why,(x.ids??[]).map(name).join(' / '),name(x.support),
    (x.actors??[]).map(name).join(' → '),name(x.lead),mc(x.mc),x.cleared,x.status,
    x.plan?.map(w=>w.map(name).join('+')).join(' → '),x.recovery?'是':'',x.detail?JSON.stringify(x.detail):x.scan?'搭档扫描 '+x.scan.bits.length+' 对，可按三人查询':''];
  const labels=['序号','轮次','秒','阶段','引擎操作','请求号','来源','队员','助战','预定分工','预定末面','御主礼装','清面数','结果','返回的宝具顺序','复查','调度详情'];
  async function act(fn){
    setBusy(true);setError('');
    try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const load=p=>act(async()=>setView(await read(key,p)));
  const diagnose=()=>act(async()=>{
    const terms=query.trim().split(/[\s,，/]+/).filter(Boolean);
    if(terms.length!==3)throw Error('请填三个从者名、名称片段或内部编号，用空格分开');
    const first=await read(key,1),last=[],counts={};
    const match=(i,id)=>/^\d+$/.test(terms[i])?String(id)===terms[i]:name(id).toLowerCase().includes(terms[i].toLowerCase());
    for(let p=1;p<=first.last;p++){
      const page=p===1?first:await read(key,p);
      for(const row of page.rows)if(row.seq<=first.total)for(const x of matchRoster(row,match)){
        const k=x.stage==='搭档扫描'?x.why:x.stage;
        counts[k]=(counts[k]??0)+1;
        last.push(x);if(last.length>160)last.shift();
      }
    }
    setTrace({key,query,total:first.total,last,counts});
  });
  const download=()=>act(async()=>{
    const first=await read(key,1),parts=['\ufeff'+labels.join(',')+'\r\n'];
    for(let p=1;p<=first.last;p++){
      const v=p===1?first:await read(key,p);
      parts.push(v.rows.filter(x=>x.seq<=first.total).map(x=>fields(x.scan?{...x,detail:x.scan}:x).map(y=>'"'+String(y??'').replaceAll('"','""')+'"').join(',')+'\r\n').join(''));
    }
    const url=URL.createObjectURL(new Blob(parts,{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='Kitsuna-'+first.quest+'-'+first.total+'.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  });
  return <details class="fold"><summary>{live?'完整搜索记录与主力统计 · '+live.total+' 条':'按断点编号查看历史搜索'}</summary>
    {!live&&<input placeholder="本机断点编号" value={id} disabled={busy} onInput={e=>{setId(e.currentTarget.value);setView(null)}}/>}
    {live&&<p>本机断点编号 {key}</p>}
    {stats?.error&&<p class="warn">{stats.error}</p>}
    <p>每次续算另记轮次。提名、实际逐面请求和返回分开计数。同队可多次尝试。末面分工是搜索建议，实际打法可能改变。自由搜索和精确证明没有指定主力时不归到任何人。清面数不代表已通过手牌复核。</p>
    {stats&&<table><thead><tr><th>预定末面主力</th><th>提名</th><th>逐面请求</th><th>已返回</th><th>最多清面</th></tr></thead><tbody>
      {Object.entries(stats.drivers??{}).sort((a,b)=>b[1].sent-a[1].sent||b[1].proposed-a[1].proposed).map(([i,x])=><tr><td>{name(+i)}</td><td>{x.proposed}</td><td>{x.sent}</td><td>{x.returned}</td><td>{x.returned?x.cleared:'—'}</td></tr>)}
    </tbody></table>}
    <div class="row gap wrap">
      <input placeholder="三个从者名或内部编号，用空格分开" value={query} onInput={e=>setQuery(e.currentTarget.value)}/>
      <button disabled={!key||busy} type="button" onClick={diagnose}>跨页查询三人组</button>
    </div>
    {trace?.key===key&&trace&&<details open class="fold"><summary>{trace.query} · 截至第 {trace.total} 条 · 各阶段计数和最近 160 条</summary>
      <p>{Object.entries(trace.counts).map(([k,n])=>k+' '+n).join(' · ')||'当前记录没有匹配项。旧版缺少生成日志，不能据此判断无解。'}</p>
      {trace.last.map(x=><div class="small">{fields(x).filter(v=>v!=null&&v!==''&&v!=='—').join(' · ')}</div>)}
    </details>}
    <div class="row gap wrap">
      <button type="button" disabled={busy||!key} onClick={()=>load(1)}>最早一页</button>
      <button type="button" disabled={busy||!view||view.page<=1} onClick={()=>load(view.page-1)}>上一页</button>
      <button type="button" disabled={busy||!view||view.page>=Math.ceil((live?.total??view?.total??0)/160)} onClick={()=>load(view.page+1)}>下一页</button>
      <button type="button" disabled={busy||!key} onClick={()=>load(null)}>读取最新页</button>
      <button type="button" disabled={busy||!key} onClick={download}>导出全部 CSV</button>
    </div>
    <p class="small">页内按时间正序。翻页不会打断计算。导出为明文，包含队伍信息，请自行保管。</p>
    {busy&&<p>正在读取本机记录…</p>}{error&&<p class="warn">{error}</p>}
    {view&&<><p>关卡 {view.quest} · 读取时共 {view.total} 条 · 第 {view.page} / {view.last} 页</p>
      {view.rows.map(x=><div class="small">{fields(x).map((v,i)=>v!=null&&v!==''&&v!=='—'?labels[i]+' '+v:null).filter(Boolean).join(' · ')}</div>)}</>}
  </details>;
}
