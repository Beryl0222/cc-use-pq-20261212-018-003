import { integer, id } from "./contract.js";
import type { Activity } from "./contract.js";
import type { Evidence, Snapshot } from "../transcript/intake.js";
import { unique } from "./selection.js";

type Descriptor={record:Activity;proof:Evidence[]};

export function activities(snapshot:Snapshot,city:string,start:number,end:number) {
  id(city);
  integer(start,0,4_000_000_000-1,"activity starts");
  integer(end,start+1,4_000_000_000,"activity ends");
  const all=new Map<string,Map<string,Descriptor>>();
  for (const {record,proof} of snapshot.rows) {
    if (record.kind!=="activity") continue;
    const copies=all.get(record.id)??new Map();
    const key=JSON.stringify(record);
    const row=copies.get(key)??{record,proof:[]};
    row.proof.push(proof);
    copies.set(key,row);
    all.set(record.id,copies);
  }
  const confirmed=[];
  const conflicts=[];
  for (const [key,copies] of all) {
    const items=[...copies.values()];
    if (!items.some(item=>item.record.city===city && item.record.opens<end && start<item.record.closes)) continue;
    if (items.length===1) {
      const {record,proof}=items[0];
      confirmed.push({id:record.id,opens:record.opens,closes:record.closes,proof:unique(proof)});
    } else {
      conflicts.push({id:key,alternatives:items.map(row=>({...row.record,proof:unique(row.proof)}))});
    }
  }
  confirmed.sort((a,b)=>a.opens-b.opens || a.id.localeCompare(b.id,"en"));
  conflicts.sort((a,b)=>a.id.localeCompare(b.id,"en"));
  return {city,start,end,confirmed,conflicts};
}

export function deskCalendar(snapshot:Snapshot,city:string,start:number,end:number) {
  const found=activities(snapshot,city,start,end);
  const collections=new Map<string,{excerpts:Set<string>;grants:Set<string>;corrections:Set<string>;origins:Evidence[]}>();
  for (const {id,proof} of found.confirmed) collections.set(id,{excerpts:new Set(),grants:new Set(),corrections:new Set(),origins:proof});
  for (const {record,proof} of snapshot.rows) {
    if (record.kind==="activity") continue;
    const target=collections.get(record.activity);
    if (!target) continue;
    if (record.kind==="excerpt" && record.time>=start && record.time<end) {
      target.excerpts.add(record.id+":"+record.edition);
      target.origins.push(proof);
    }
    if (record.kind==="grant" && record.from<end && start<record.to) {
      target.grants.add(record.program+":"+record.id);
      target.origins.push(proof);
    }
    if (record.kind==="correction" && record.from>=start && record.from<end) {
      target.corrections.add(record.id);
      target.origins.push(proof);
    }
  }
  return {city,start,end,conflicts:found.conflicts,events:found.confirmed.map(event=>{
    const current=collections.get(event.id)!;
    const proof=unique(current.origins);
    return {event:event.id,opens:event.opens,closes:event.closes,excerpts:current.excerpts.size,rights:current.grants.size,
      revisions:current.corrections.size,evidence:proof,bytes:proof.reduce((sum,item)=>sum+item.to-item.from,0)};
  })};
}

export function sharedPrograms(snapshot:Snapshot,first:string,second:string,t:number,limit:number) {
  id(first);
  id(second);
  if (first===second) throw new RangeError("two different programs are needed");
  integer(t,0,4_000_000_000,"requested edition time");
  integer(limit,1,200,"maximum program comparisons");
  const index=new Map<string,{activity:string;excerpt:string;edition:number;programs:Set<string>;proof:Evidence[]}>();
  for (const {record,proof} of snapshot.rows) {
    if (record.kind!=="grant" || record.from>t || record.to<=t || (record.program!==first && record.program!==second)) continue;
    const key=[record.activity,record.excerpt,record.edition].join(":");
    const item=index.get(key)??{activity:record.activity,excerpt:record.excerpt,edition:record.edition,programs:new Set(),proof:[]};
    item.programs.add(record.program);
    item.proof.push(proof);
    index.set(key,item);
  }
  const shared=[],independent=[];
  for (const row of index.values()) {
    const entry={...row,programs:[...row.programs].sort(),proof:unique(row.proof)};
    if (row.programs.size===2) shared.push(entry);
    else independent.push(entry);
  }
  return {first,second,t,shared:shared.slice(0,limit),independent:independent.slice(0,limit),
    sharedTotal:shared.length,independentTotal:independent.length};
}
