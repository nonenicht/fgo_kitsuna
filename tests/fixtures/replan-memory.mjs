// 合成输入，不读取账号。逐面换人时漏传御主礼装会让候选层失去宽度限制。
import {replans} from '../../src/solver/family.js';
const team=[0,1,2].map(()=>({effects:[1,2,3].map(skill=>({skill,type:'gainNp',target:'ptOne',v:1000*skill,turn:1})),timing:[{cd:4},{cd:5},{cd:6}],damage:[[100],[100],[100]]}));
const w=[[50],[70],[90]],o=[0,1,2],mc={effects:[{slot:1,skill:99,key:'shortenSkill|ptOne||',value:2}]};
let routes=0;
for(const x of replans(team,w,o,mc))if(x?.actors)routes++;
console.log(JSON.stringify({routes,heap:process.memoryUsage().heapUsed}));
