import { integer,id } from "./contract.js";
import { unique, Selections } from "./selection.js";
import type { Evidence, Snapshot } from "../transcript/intake.js";
import type { Request } from "../editorial/edition.js";

type Views={activity:string;excerpt:string;editions:Map<number,Evidence[]>};
function identifiers(activity:string,excerpt:string) {
  return id(activity)+":"+id(excerpt);
}

export function linked(snapshot:Snapshot,limit:number) {
  integer(limit,1,250,"reconciliation limit");
  const events=new Map<string,Evidence[]>();
  const evidence=new Map<string,Views>();
  for (const {record,proof} of snapshot.rows) {
    if (record.kind==="activity") {
      const rows=events.get(record.id)??[];
      rows.push(proof);
      events.set(record.id,rows);
    } else if (record.kind==="excerpt") {
      const k=identifiers(record.activity,record.id);
      const catalog=evidence.get(k)??{activity:record.activity,excerpt:record.id,editions:new Map()};
      const edition=catalog.editions.get(record.edition)??[];
      edition.push(proof);
      catalog.editions.set(record.edition,edition);
      evidence.set(k,catalog);
    }
  }
  const issues=[];
  for (const {record,proof} of snapshot.rows) {
    if (record.kind==="activity") continue;
    if (!events.has(record.activity)) {
      issues.push({kind:record.kind,id:record.id,why:"no verified activity matches the reference",evidence:[proof]});
      continue;
    }
    if (record.kind==="excerpt") continue;
    const known=evidence.get(identifiers(record.activity,record.excerpt));
    if (!known?.editions.has(record.edition)) {
      issues.push({kind:record.kind,id:record.id,why:"referenced wording edition is missing",evidence:[proof]});
    }
    if (record.kind==="correction" && !known?.editions.has(record.replaces)) {
      issues.push({kind:record.kind,id:record.id,why:"wording replaced by the correction is missing",evidence:[proof]});
    }
  }
  return {activities:events.size,excerpts:evidence.size,errors:issues.length,findings:issues.slice(0,limit),
    more:Math.max(0,issues.length-limit)};
}

export function correctionHistory(snapshot:Snapshot,activity:string,excerpt:string,maximum:number) {
  identifiers(activity,excerpt);
  integer(maximum,1,250,"maximum revision entries");
  const origins=new Map<number,{wordings:Set<string>;evidence:Evidence[]}>();
  const chronology=[];
  for (const {record,proof} of snapshot.rows) {
    if (record.kind==="activity" || record.activity!==activity) continue;
    if (record.kind==="excerpt" && record.id===excerpt) {
      const row=origins.get(record.edition)??{wordings:new Set<string>(),evidence:[]};
      row.wordings.add(record.paragraph);
      row.evidence.push(proof);
      origins.set(record.edition,row);
    }
    if (record.kind==="correction" && record.excerpt===excerpt) chronology.push({at:record.from,id:record.id,from:record.replaces,
      to:record.edition,proof});
  }
  chronology.sort((a,b)=>a.at-b.at || a.from-b.from || a.to-b.to || a.id.localeCompare(b.id,"en"));
  const editions=[...origins].sort(([a],[b])=>a-b).map(([edition,row])=>({edition,distinct:row.wordings.size,proof:unique(row.evidence)}));
  return {activity,excerpt,editions:editions.slice(0,maximum),changes:chronology.slice(0,maximum),
    more:Math.max(0,chronology.length-maximum)+Math.max(0,editions.length-maximum)};
}

export function cityReadiness(snapshot:Snapshot,city:string,program:string,asOf:number,when:number,limit:number) {
  id(city);
  id(program);
  integer(asOf,0,4_000_000_000,"observation time");
  integer(when,asOf,4_000_000_000,"print time");
  integer(limit,1,200,"city report size");
  const activityIds=new Set(snapshot.rows.filter(row=>row.record.kind==="activity" && row.record.city===city).map(row=>row.record.id));
  const clips=new Map<string,Request>();
  for (const {record} of snapshot.rows) {
    if (record.kind!=="excerpt" || !activityIds.has(record.activity) || record.time>asOf) continue;
    clips.set(identifiers(record.activity,record.id),{activity:record.activity,excerpt:record.id,program,asOf,when});
  }
  const ledger=new Selections(snapshot);
  const ready=[];
  const held=[];
  for (const request of clips.values()) {
    const reviewed=ledger.read(request);
    if (reviewed.selected && reviewed.selected.city===city) ready.push(reviewed.selected);
    else held.push({request,reason:reviewed.issue?.cause??"city of the recorded activity cannot be verified"});
  }
  return {city,program,asOf,when,total:clips.size,available:ready.length,pending:held.length,
    ready:ready.slice(0,limit),held:held.slice(0,limit)};
}
