import {mcName,ceLabel} from './common.jsx';
import {SimplePlan} from './simple-plan.jsx';
import {weakHandProgram} from '../solver/practicalEntries.js';
import {rangesOf} from '../planner/refineStages.js';

export function RefinedPlan({entry,data,hint}){
  if(!hint)return null;
  function program(e,h){
    return <SimplePlan data={data} entry={e} verification={{...e.verification,kind:'practical',
      coverageModel:'cards-v2',coveragePercent:100,strategy:weakHandProgram(h)}}/>;
  }
  if(!entry.activityStages)return program(entry,hint);
  return <section class="prf-phases"><p><b>全程已核验 · {entry.activityRuns} 局</b> · 各段共用上方练度</p>
    {entry.activityStages.map((stage,i)=>{
      const {request}=stage.verification, team=request.team,mc=request.mysticCode;
      return <details class="fold" key={i} open={i===0}>
        <summary>第 {rangesOf(stage)} 局 · {mc?mcName(data,mc)+' Lv.'+mc.level:'不带御主礼装'}</summary>
        <p class="small">前排礼装 · {team.map((m,k)=>
          <span key={k}>{k+1} 号 {m.ce?ceLabel(data,m.ce.id)+' Lv.'+m.ce.lv+(m.ce.limitBreak?' 满破':''):'未装备'}　</span>)}</p>
        {program({...entry,battleTeam:team,mysticCode:mc},hint[i])}
      </details>;
    })}</section>;
}
