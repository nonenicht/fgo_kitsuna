export function preferred(rows,mode){
  return rows.reduce((best,r)=>{
    if(!best)return r;
    const delta=(r.npExtra??0)-(best.npExtra??0)||(mode==='atkFirst'?(r.attack-best.attack||r.extra-best.extra):(r.extra-best.extra||r.attack-best.attack));
    return delta<0?r:best;
  },null);
}
