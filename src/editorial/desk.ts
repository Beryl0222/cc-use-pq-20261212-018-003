import type { Evidence, Snapshot } from "../transcript/intake.js";
import { id,integer } from "../library/contract.js";
import { Selections, unique } from "../library/selection.js";
import { requests, type Request } from "./edition.js";

type Clipping={excerpt:string;activity:string;program:string};
type Pass=ReturnType<Selections["read"]>;
const MEG=1024*1024;

function selectedId(input:Request) {
  return [input.activity,input.excerpt,input.program,input.asOf,input.when].join(":");
}

function links(result:Pass) {
  return result.selected?.evidence??result.issue?.evidence??[];
}

export function worklist(snapshot:Snapshot,input:unknown,limit:number) {
  integer(limit,1,120,"selection report count");
  const shelf=new Selections(snapshot);
  const all=requests(input);
  const ready=[];
  const held=[];
  for (const query of all) {
    const checked=shelf.read(query);
    if (checked.selected) ready.push(checked.selected);
    else held.push({query,reason:checked.issue?.cause??"no accepted reading",proof:links(checked)});
  }
  return {readyCount:ready.length,heldCount:held.length,ready:ready.slice(0,limit),held:held.slice(0,limit),
    noRoom:Math.max(0,ready.length-limit)+Math.max(0,held.length-limit)};
}

export function changes(before:Snapshot,after:Snapshot, raw:unknown) {
  const wanted=requests(raw);
  const first=new Selections(before), second=new Selections(after);
  const results=[];
  for (const query of wanted) {
    const old=first.read(query), next=second.read(query);
    if (old.selected?.edition===next.selected?.edition && old.selected?.paragraph===next.selected?.paragraph
        && old.issue?.cause===next.issue?.cause) continue;
    results.push({id:selectedId(query),request:query,old:old.selected?.edition??null,next:next.selected?.edition??null,
      issue:next.issue?.cause??null,proof:unique([...links(old),...links(next)])});
  }
  return {checked:wanted.length,changed:results.length,results};
}

export function readiness(snapshot:Snapshot, raw:unknown, cap:number) {
  integer(cap,1,2*MEG,"edition byte allowance");
  const all=requests(raw);
  const shelf=new Selections(snapshot);
  const accepted=[];
  const denied=[];
  let proof:Evidence[]=[];
  let consumed=0;
  for (const query of all) {
    const checked=shelf.read(query);
    if (!checked.selected) {
      denied.push({query,reason:checked.issue?.cause,bytes:0});
      continue;
    }
    const merged=unique([...proof,...links(checked)]);
    const total=merged.reduce((sum,item)=>sum+item.to-item.from,0);
    if (total>cap) {
      denied.push({query,reason:"release evidence exceeds remaining allowance",bytes:total-consumed});
      continue;
    }
    accepted.push({query,edition:checked.selected.edition,city:checked.selected.city,bytes:total-consumed});
    consumed=total;
    proof=merged;
  }
  return {cap,accepted,denied,proof,consumed};
}

export function sceneImpact(snapshot:Snapshot,source:string,raw:unknown) {
  id(source);
  const specified=snapshot.rows.filter(item=>item.proof.source===source);
  const pruned={...snapshot,rows:snapshot.rows.filter(item=>item.proof.source!==source)};
  const report=changes(snapshot,pruned,raw);
  const affected=new Map<string,Set<string>>();
  for (const {record} of specified) {
    const meeting=record.kind==="activity" ? record.id : record.activity;
    const known=affected.get(meeting)??new Set<string>();
    known.add(record.kind);
    affected.set(meeting,known);
  }
  return {exists:specified.length>0,source,removed:specified.length,
    activities:[...affected].map(([activity,types])=>({activity,types:[...types].sort()})),...report};
}

export function appearances(snapshot:Snapshot,clip:Clipping,first:number,last:number,limit:number) {
  integer(first,0,4_000_000_000-1,"appears since");
  integer(last,first+1,4_000_000_000,"appears before");
  integer(limit,1,200,"appearance limit");
  const collection=unique(snapshot.rows.filter(row=>row.record.kind==="excerpt" && row.record.activity===clip.activity
    && row.record.id===clip.excerpt && row.record.time>=first && row.record.time<last).map(row=>row.proof));
  const known=new Selections(snapshot);
  const approval=known.read({...clip,asOf:last-1,when:last-1});
  return {clip,first,last,materials:collection.slice(0,limit),materialCount:collection.length,
    available:approval.selected,held:approval.issue,ignored:Math.max(0,collection.length-limit)};
}
