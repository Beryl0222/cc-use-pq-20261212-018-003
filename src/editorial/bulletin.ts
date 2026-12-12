import type { Evidence, Snapshot } from "../transcript/intake.js";
import { id, integer } from "../library/contract.js";
import { Selections,unique } from "../library/selection.js";
import { requests, type Request } from "./edition.js";

type Proposal={query:Request;source:string;cause:string};

export function askForEvidence(snapshot:Snapshot, input:unknown, limit:number) {
  integer(limit,1,200,"follow-up request maximum");
  const planned=requests(input);
  const desk=new Selections(snapshot);
  const pending:Proposal[]=[];
  for (const query of planned) {
    const choice=desk.read(query);
    if (choice.selected) continue;
    const suspects=[...new Set(choice.issue?.evidence.map(row=>row.source)??[])];
    if (suspects.length===0) suspects.push("UNASSIGNED");
    for (const source of suspects) pending.push({query,source,cause:choice.issue?.cause??"no source is recorded"});
  }
  const groups=new Map<string,Proposal[]>();
  for (const row of pending) {
    const set=groups.get(row.source)??[];
    set.push(row);
    groups.set(row.source,set);
  }
  const campaigns=[...groups].sort(([a],[b])=>a.localeCompare(b,"en")).map(([source,list])=>({
    source,people:[...new Set(list.map(row=>row.query.activity))].length,cases:list.length,items:list.slice(0,limit),
  }));
  return {requested:planned.length,followups:pending.length,campaigns};
}

export function digestByCity(snapshot:Snapshot, raw:unknown, maximum:number) {
  integer(maximum,1,240,"city roundup length");
  const catalog=new Selections(snapshot);
  const all=requests(raw);
  const cities=new Map<string,{cities:string;items:string[];origins:Evidence[];rendered:number;visits:Set<string>}>();
  const unresolved=[];
  for (const item of all) {
    const result=catalog.read(item);
    if (!result.selected) {
      unresolved.push({item,reason:result.issue?.cause});
      continue;
    }
    const row=result.selected;
    const identity=row.city;
    const bucket=cities.get(identity)??{cities:identity,items:[],origins:[],rendered:0,visits:new Set<string>()};
    bucket.items.push(row.excerpt);
    bucket.visits.add(row.activity);
    for (const evidence of row.evidence) bucket.origins.push(evidence);
    bucket.rendered+=Buffer.byteLength(row.paragraph);
    cities.set(identity,bucket);
  }
  return {checked:all.length,unresolved, cities:[...cities].sort(([a],[b])=>a.localeCompare(b,"en")).map(([city,value])=>{
    const proof=unique(value.origins);
    return {city,available:value.items.length,activities:[...value.visits].sort(),renderedBytes:value.rendered,
      references:proof,sourceBytes:proof.reduce((sum,row)=>sum+row.to-row.from,0),
      excerpts:value.items.slice(0,maximum),hidden:Math.max(0,value.items.length-maximum)};
  })};
}

export function exactQuotation(snapshot:Snapshot,activity:string,excerpt:string,asOf:number) {
  id(activity);
  id(excerpt);
  integer(asOf,0,4_000_000_000,"inspection cutoff");
  const entries=snapshot.rows.flatMap(row=>{
    const fact=row.record;
    return fact.kind==="excerpt" && fact.activity===activity && fact.id===excerpt && fact.time<=asOf
      ? [{edition:fact.edition,paragraph:fact.paragraph,recorded:fact.time,proof:row.proof}] : [];
  });
  entries.sort((a,b)=>a.edition-b.edition || a.recorded-b.recorded || a.proof.source.localeCompare(b.proof.source,"en"));
  const groups=new Map<number,Map<string,Evidence[]>>();
  for (const item of entries) {
    const options=groups.get(item.edition)??new Map();
    const report=options.get(item.paragraph)??[];
    report.push(item.proof);
    options.set(item.paragraph,report);
    groups.set(item.edition,options);
  }
  const editions=[...groups].map(([edition,options])=>({edition,consistent:options.size===1,
    readings:[...options].map(([paragraph,proof])=>({paragraph,proof:unique(proof)}))}));
  return {activity,excerpt,asOf,samples:entries.length,editions};
}
