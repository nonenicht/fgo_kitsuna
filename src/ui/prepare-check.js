// 打开编辑器、降配或可核验的备选时准备引擎。不提交账号和打法。
let last=0,lastVersion;
export function prepareCheck(version,keepFreeGB){
  if(typeof window==='undefined'||typeof fetch!=='function'||version==null)return;
  const now=Date.now();
  if(lastVersion===version&&now>=last&&now-last<20_000)return;
  lastVersion=version;last=now;
  void fetch('/__kitsuna/prepare',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({version,keepFreeGB})}).catch(()=>{});
}
