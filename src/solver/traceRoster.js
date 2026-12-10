// 三个条件分别匹配三个位置，允许重复从者和助战。仅用于回看，不向搜索器传递查询。
export function matchRoster(row,match){
 const fits=ids=>ids.length===3&&ids.some((a,i)=>match(0,a)&&ids.some((b,j)=>
   i!==j&&match(1,b)&&match(2,ids[3-i-j])));
 if(!row.scan){
   const ids=[...(row.ids??[])];
   if(ids.length===2&&row.support!=null)ids.push(row.support);
   return fits(ids)?[row]:[];
 }
 const {driver,order,start,bits,kept}=row.scan,d=Math.abs(driver);
 const out=[],pairs=new Set(kept.map(a=>a.join('/')));
 for(let t=0;t<3;t++){
   if(!match(t,d))continue;
   const a=[],b=[];
   for(let i=0;i<order.length;i++){
     const id=Math.abs(order[i]);
     if(match((t+1)%3,id))a.push(i);
     if(match((t+2)%3,id))b.push(i);
   }
   const seen=new Set();
   for(const x of a)for(const y of b){
     if(x===y)continue;
     const k=Math.max(x,y),i=Math.min(x,y),p=k*(k-1)/2+i-start;
     if(p<0||p>=bits.length||seen.has(p))continue;
     seen.add(p);
     const ids=[driver,order[i],order[k]];
     out.push({...row,scan:undefined,ids:ids.map(Math.abs),support:Math.abs(ids.find(v=>v<0)??0)||null,
       why:bits[p]!=='1'?'不满足生成约束':pairs.has(order[i]+'/'+order[k])?'进入资源方向代表池，仍需排队提名':'本块未进入资源方向代表池',
       detail:{主手:d,扫描序号:start+p+1}});
   }
 }
 return [...new Map(out.map(x=>[x.detail.扫描序号,x])).values()];
}
