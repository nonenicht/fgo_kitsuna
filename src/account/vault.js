// Only the random ID and format metadata are public. The name also authenticates
// the wrapped key. A new random nonce is used on every save.
const utf = new TextEncoder();
const random = n => crypto.getRandomValues(new Uint8Array(n));
function encode(a) {
  let s = '';
  const bytes = new Uint8Array(a);
  for (let i=0;i<bytes.length;i+=8192) s += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(s);
}
const decode = s => Uint8Array.from(atob(s), c=>c.charCodeAt(0));
const aes = raw => crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
async function derive(password,salt) {
  const k = await crypto.subtle.importKey('raw',utf.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:decode(salt)},k,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function seal(key,bytes,aad) {
  const iv=random(12);
  const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf.encode(aad)},key,bytes);
  return [encode(iv),encode(body)];
}
function unseal(key,[iv,body],aad) {
  return crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData:utf.encode(aad)},key,decode(body));
}
export function checkEnvelope(x) {
  if(x?.format!=='kitsuna-1'||![x.id,x.rev].every(s=>/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s))
    ||typeof x.name!=='string'||typeof x.salt!=='string'||![x.wrap,x.payload].every(a=>Array.isArray(a)&&a.length===2&&a.every(v=>typeof v==='string')))
    throw Error('账号格式不兼容或不完整，请保留原文件');
  return x;
}
const aad = h=>JSON.stringify([h.format,h.id,h.name,h.salt]);
export async function createKey(name,password,id=crypto.randomUUID()) {
  name=name.trim();
  if(!name||name.length>64||password.length<8) throw Error('用户名限 1–64 字，密码至少 8 个字符');
  const h={format:'kitsuna-1',id,name,salt:encode(random(16))}, bytes=random(32);
  h.wrap=await seal(await derive(password,h.salt),bytes,aad(h));
  const key=await aes(bytes);
  bytes.fill(0);
  return {h,key};
}
export async function encryptProfile({h,key},value) {
  const rev=crypto.randomUUID();
  return {...h,rev,payload:await seal(key,utf.encode(JSON.stringify(value)),aad(h)+rev)};
}
export async function unlock(envelope,name,password) {
  const {payload,rev,...h}=checkEnvelope(envelope);
  let value,key;
  try {
    if(h.name!==name.trim()) throw Error();
    key=await aes(await unseal(await derive(password,h.salt),h.wrap,aad(h)));
    value=JSON.parse(new TextDecoder().decode(await unseal(key,payload,aad(h)+rev)));
  } catch { throw Error('用户名或密码不正确，或加密文件已损坏。原档未改动'); }
  if(value?.version!==1||!value.base?.servants||!value.settings||!value.edits)
    throw Error('资料版本不兼容，请保留旧版');
  return {h,key,value};
}

// Serialize commits. Failed writes retain the latest in-memory revision until retry.
export function writer(write,notify) {
  let pending=null,running=null;
  async function drain(){
    while(pending){
      const next=pending;
      await write(next);
      if(next===pending) pending=null;
    }
  }
  function flush(){
    if(running) return running.then(()=>pending?flush():undefined);
    if(!pending) return Promise.resolve();
    notify('保存中…');
    running=drain().then(()=>notify('已保存'),e=>{notify('保存失败，修改仍在内存中。'+e.message);throw e;})
      .finally(()=>{running=null;});
    return running.then(()=>pending?flush():undefined);
  }
  return {set(value){pending=value;flush().catch(()=>{});},flush,dirty:()=>!!pending||!!running};
}

