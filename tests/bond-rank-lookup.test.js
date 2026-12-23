import {expect,it,vi} from 'vitest';
import {optimize,rankBondScores} from '../src/core/optimizer.js';
import {scoreOf} from '../src/core/bond.js';
import {DEFAULT_SETTINGS} from '../src/core/input.js';
import {RankChip,createRankLookup,indexScores,matchingRank} from '../src/ui/bond-ranks.jsx';
import {randomInstance} from './gen.js';

it('只发布能由纯羁绊计算器完整结果确认的分数前缀，包含中途截止和重复分数',()=>{
  let partial=0,unconfirmed=0,confirmed=0;
  for(let seed=1;seed<=(Number(process.env.SEEDS)||500);seed++) {
    const input={...randomInstance(seed),topN:[1,5,20,1000][seed%4]};
    const expected=optimize(input).results.map(x=>x.score);
    const first=[];
    const full=rankBondScores(input,{timeLimitMs:Infinity,onFirst:x=>first.push(x)});
    expect(full.scores,'完整 '+seed).toEqual(expected);
    if(first.length)expect(first).toEqual(expected.slice(0,1));
    let clock=0;
    const cut=rankBondScores(input,{timeLimitMs:2+seed%25,now:()=>++clock});
    expect(cut.scores,'截断 '+seed).toEqual(expected.slice(0,cut.scores.length));
    if(cut.stats?.timedOut){
      if(cut.scores.length)partial++;
      else unconfirmed++;
    }else confirmed++;
  }
  if((Number(process.env.SEEDS)||500)>=100) {
    expect(partial).toBeGreaterThan(0);
    expect(unconfirmed).toBeGreaterThan(0);
    expect(confirmed).toBeGreaterThan(0);
  }
},60000);

it('同分显示最前的名次，不在对照榜的分数不推算名次，目标模式还要比其他成员',()=>{
  const rank=indexScores([9110,9110,9040,9030,9030],'team');
  expect(matchingRank(rank,{bond:9110})).toBe(1);
  expect(matchingRank(rank,{bond:9030})).toBe(4);
  for(const bond of [9120,9045,9000])expect(matchingRank(rank,{bond})).toBeNull();
  const target=indexScores([scoreOf('target',0,2000,7100),scoreOf('target',0,2000,7099)],'target');
  expect(matchingRank(target,{bond:2000,totalBond:9099})).toBe(2);
  expect(matchingRank(target,{bond:2000,score:target.first.keys().next().value})).toBe(1);
  expect(matchingRank(target,{bond:2000})).toBeNull();
});

it('标注最高值和数百名同分，未覆盖的不冒称名次，超出原范围另行提示',()=>{
  const ranks=indexScores(Array.from({length:1000},(_,i)=>13000-Math.floor(i/2)),'team');
  const chip=bond=>RankChip({ranks,entry:{bond}})?.props?.children;
  expect(chip(13000)).toBe('已达纯羁绊最高值');
  expect(chip(12700)).toBe('与纯羁绊榜第 601 名同分');
  expect(chip(13001)).toBe('高于原纯羁绊榜最高分');
  expect(chip(12499)).toBeUndefined();
  expect(RankChip({ranks:null,entry:{bond:1}})).toBeNull();
});

const quest={id:91,bond:1000,w:8}, settings={...DEFAULT_SETTINGS,questId:91,questPhase:1,topN:2};
const input={quest,settings,s:settings,data:{quests:[quest],wars:{8:{}},servants:[1,2,3,4,5].map(id=>({id,cost:4,forms:[{t:[]}]})),ces:[]}};
function stub(){
  const launches=[],states=[];
  const lookup=createRankLookup(st=>states.push(st),()=>{
    const w={postMessage:vi.fn(),terminate:vi.fn(),reply(id,scores,progress=false){
      w.onmessage({data:{id,ok:true,progress,res:{scores}}});
    }};
    launches.push(w);return w;
  });
  return {launches,states,lookup};
}
it('每个开算令牌只算一次。旧轮、已完成的消息和编辑后的设置不会串进新轮',()=>{
  const {launches,lookup,states}=stub();
  lookup.start('a',input);lookup.start('a',input);
  expect(launches).toHaveLength(1);
  const [a]=launches;
  expect(a.postMessage).toHaveBeenCalledTimes(1);
  expect(a.postMessage.mock.calls[0][0].inp.topN).toBe(1000);
  expect(settings.topN).toBe(2);
  a.reply('a',[9400],true);
  expect(matchingRank(states.at(-1),{bond:9400})).toBe(1);
  lookup.start('b',input);
  expect(a.terminate).toHaveBeenCalledTimes(1);
  a.reply('a',[9500]);
  expect(states.at(-1)).toMatchObject({token:'b',running:true,count:0});
  launches[1].reply('b',[9000,8800,8800]);
  lookup.start('b',input);
  launches[1].reply('b',[8900]);
  expect(launches).toHaveLength(2);
  expect(states.at(-1)).toMatchObject({token:'b',running:false,count:3});
  expect(matchingRank(states.at(-1),{bond:8800})).toBe(2);
  lookup.stop();
});
it('十秒达到时只保留已确认的名次，从未确认的第一名不显示',()=>{
  vi.useFakeTimers();
  try {
    const {launches,lookup,states}=stub();
    lookup.start('a',input);
    vi.advanceTimersByTime(10000);
    expect(launches[0].terminate).toHaveBeenCalledOnce();
    expect(states.at(-1)).toMatchObject({count:0,timedOut:true});
    lookup.start('b',input);
    launches[1].reply('b',[9481,9400],true);
    vi.advanceTimersByTime(10000);
    launches[1].reply('b',[9481,9400,9100]);
    expect(states.at(-1)).toMatchObject({count:2,running:false,timedOut:true});
    expect(matchingRank(states.at(-1),{bond:9100})).toBeNull();
    lookup.stop();
  } finally {vi.useRealTimers()}
});
