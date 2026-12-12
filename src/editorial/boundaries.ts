import type { Evidence, Snapshot } from "../transcript/intake.js";
import { id,integer } from "../library/contract.js";
import { Selections,unique } from "../library/selection.js";
import { requests,type Request } from "./edition.js";

export function cutoffImpact(snapshot:Snapshot, raw:unknown, until:number, cap:number) {
  const items=requests(raw);
  integer(until,Math.max(...items.map(it=>it.asOf)),4_000_000_000,"new observation cutoff");
  integer(cap,1,2*1024*1024,"proof allowance");
  const ledger=new Selections(snapshot);
  const work=[];
  const certain=[];
  let proof:Evidence[]=[];
  let bytes=0;
  for (const request of items) {
    if (until>request.when) throw new RangeError("the new cutoff is later than the publishing date");
    const prior=ledger.read(request);
    const later=ledger.read({...request,asOf:until});
    const state=prior.selected?.edition===later.selected?.edition && prior.selected?.paragraph===later.selected?.paragraph
      && prior.issue?.cause===later.issue?.cause ? "unchanged" : "changed";
    const candidate=unique([...proof,...(prior.selected?.evidence??prior.issue?.evidence??[]),
      ...(later.selected?.evidence??later.issue?.evidence??[])]);
    const required=candidate.reduce((total,item)=>total+item.to-item.from,0);
    const comparison={request,old:prior.selected?.edition??null,next:later.selected?.edition??null,state,why:later.issue?.cause??null};
    if (required>cap) {
      work.push({...comparison,reason:"evidence does not fit cutoff review",required:required-bytes});
      continue;
    }
    certain.push({...comparison,net:required-bytes});
    bytes=required;
    proof=candidate;
  }
  return {until,cap,bytes,verified:certain,held:work,evidence:proof};
}

export function editorialQueue(snapshot:Snapshot,activities:string[],program:string,time:number,maximum:number) {
  id(program);
  integer(time,0,4_000_000_000,"editing time");
  integer(activities.length,1,30,"activity queue scope");
  integer(maximum,1,300,"queue material limit");
  const cities=new Set(activities.map(id));
  if (cities.size!==activities.length) throw new RangeError("the same activity was requested twice");
  const candidates=new Map<string,Request>();
  for (const {record} of snapshot.rows) {
    if (record.kind!=="excerpt" || !cities.has(record.activity) || record.time>time) continue;
    candidates.set(record.activity+":"+record.id,{activity:record.activity,excerpt:record.id,program,asOf:time,when:time});
  }
  const ledger=new Selections(snapshot);
  const actions=[];
  for (const request of candidates.values()) {
    const result=ledger.read(request);
    if (result.selected) continue;
    const why=result.issue?.cause??"no complete release";
    const priority=why.includes("inconsistent") || why.includes("disagree") ? 0
      : why.includes("permission") ? 2 : 1;
    actions.push({request,why,priority,proof:result.issue?.evidence??[]});
  }
  actions.sort((a,b)=>a.priority-b.priority || a.request.activity.localeCompare(b.request.activity,"en")
    || a.request.excerpt.localeCompare(b.request.excerpt,"en"));
  return {program,time,reviewed:candidates.size,personal:actions.slice(0,maximum),remaining:Math.max(0,actions.length-maximum)};
}
