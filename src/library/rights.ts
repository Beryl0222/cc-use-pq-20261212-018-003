import { integer,id } from "./contract.js";
import { Selections,unique } from "./selection.js";
import type { Snapshot } from "../transcript/intake.js";
import type { Request } from "../editorial/edition.js";

type GrantWindow={from:number;to:number};
type Query={activity:string;excerpt:string;program:string};

export function calendar(snapshot:Snapshot,query:Query,start:number,end:number) {
  const checked={activity:id(query.activity),excerpt:id(query.excerpt),program:id(query.program)};
  integer(start,0,4_000_000_000-1,"calendar begins");
  integer(end,start+1,4_000_000_000,"calendar ends");
  const marks=new Set([start,end]);
  const moment=(x:number)=>{ if (x>start && x<end) marks.add(x); };
  for (const {record} of snapshot.rows) {
    if (record.kind==="activity") {
      if (record.id===checked.activity) {
        moment(record.opens);
        moment(record.closes);
      }
      continue;
    }
    if (record.activity!==checked.activity) continue;
    if (record.kind==="excerpt" && record.id===checked.excerpt) moment(record.time);
    if (record.kind==="correction" && record.excerpt===checked.excerpt) moment(record.from);
    if (record.kind==="grant" && record.excerpt===checked.excerpt && record.program===checked.program) {
      moment(record.from);
      moment(record.to);
    }
  }
  if (marks.size>1000) throw new RangeError("too many independent rights changes");
  const time=[...marks].sort((a,b)=>a-b);
  const catalog=new Selections(snapshot);
  const intervals=time.slice(0,-1).map((from,i)=>{
    const answer=catalog.read({...checked,asOf:from,when:from});
    return {from,to:time[i+1],eligible:answer.selected!==null,edition:answer.selected?.edition??null,
      reason:answer.issue?.cause??null,proof:answer.selected?.evidence??answer.issue?.evidence??[]};
  });
  return {checked,start,end,intervals,eligible:intervals.filter(row=>row.eligible).length};
}

export function comparePrograms(snapshot:Snapshot,request:Request,another:string) {
  id(another);
  if (request.program===another) throw new RangeError("choose two distinct publications");
  const round=new Selections(snapshot);
  const before=round.read(request);
  const after=round.read({...request,program:another});
  const mode=before.selected && after.selected ? "both" : before.selected ? "first" : after.selected ? "second" : "held";
  const proof=unique([...(before.selected?.evidence??before.issue?.evidence??[]),...(after.selected?.evidence??after.issue?.evidence??[])]);
  return {activity:request.activity,excerpt:request.excerpt,programs:[request.program,another],
    mode,before,after,physical:proof.reduce((sum,item)=>sum+item.to-item.from,0),proof};
}

export function permitConflicts(snapshot:Snapshot, activity:string,program:string,when:number,maximum:number) {
  integer(maximum,1,160,"diagnostic count");
  integer(when,0,4_000_000_000,"read time");
  id(activity);
  id(program);
  const found=new Map<string,{when:number;editions:Set<number>;intervals:GrantWindow[]}>();
  for (const item of snapshot.rows) {
    const grant=item.record;
    if (grant.kind!=="grant" || grant.activity!==activity || grant.program!==program || when<grant.from || grant.to<=when) continue;
    const state=found.get(grant.excerpt)??{when,editions:new Set<number>(),intervals:[]};
    state.editions.add(grant.edition);
    state.intervals.push({from:grant.from,to:grant.to});
    found.set(grant.excerpt,state);
  }
  const catalog=new Selections(snapshot);
  const result=[];
  for (const [excerpt,value] of found) {
    if (value.editions.size<=1) continue;
    const chosen=catalog.read({activity,excerpt,program,asOf:when,when});
    result.push({excerpt,editions:[...value.editions].sort((a,b)=>a-b),intervals:value.intervals,
      actual:chosen.selected?.edition??null,reason:chosen.issue?.cause??null});
  }
  return {activity,program,when,findings:result.slice(0,maximum),more:Math.max(0,result.length-maximum)};
}
