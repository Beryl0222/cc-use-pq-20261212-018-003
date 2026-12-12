import { ingest,type Snapshot } from "./intake.js";
import { fingerprint } from "./frames.js";
import { id,integer } from "../library/contract.js";
import { changes } from "../editorial/desk.js";

type Input={source:string;bytes:Buffer};

export function replacement(input:Input[], proposed:Input, cap:number, edits:unknown) {
  id(proposed.source);
  integer(cap,1,28*1024*1024,"source set recovery allowance");
  const previous=input.find(row=>row.source===proposed.source);
  if (!previous) return {accepted:false as const,reason:"replacement does not identify any original source"};
  if (proposed.bytes.length>12*1024*1024) return {accepted:false as const,reason:"replacement violates the independent source allowance"};
  const next=input.map(row=>row===previous ? proposed : row);
  const physical=next.reduce((sum,row)=>sum+row.bytes.length,0);
  if (physical>cap) return {accepted:false as const,reason:"updated archive does not fit physical allowance",physical};
  const former=ingest(input,65536), selected=ingest(next,65536);
  const defects=selected.issues.filter(row=>row.source===proposed.source);
  const repaired=selected.rows.filter(row=>row.proof.source===proposed.source);
  if (defects.length || !repaired.length) return {accepted:false as const,reason:"replacement still contains unrecoverable transcript ranges",defects};
  const old=former.rows.filter(row=>row.proof.source===proposed.source);
  const ranges=new Map(repaired.map(row=>[row.proof.digest,row.proof]));
  const moved=old.flatMap(row=>{
    const moved=ranges.get(row.proof.digest);
    if (!moved || moved.from===row.proof.from) return [];
    return [{id:row.record.id,before:row.proof,after:moved}];
  });
  return {accepted:true as const,physical,oldDigest:fingerprint(previous.bytes),newDigest:fingerprint(proposed.bytes),
    oldRecords:old.length,newRecords:repaired.length,moved,affects:changes(former,selected,edits)};
}

function overlaps(begin:number,end:number,issue:{from:number;to:number}) {
  return issue.from<end && issue.to>begin;
}

export function findings(snapshot:Snapshot,source:string,from:number,to:number) {
  id(source);
  integer(from,0,12*1024*1024-1,"damaged range start");
  integer(to,from+1,12*1024*1024,"damaged range end");
  const facts=snapshot.rows.filter(row=>row.proof.source===source && overlaps(from,to,row.proof));
  const problems=snapshot.issues.filter(row=>row.source===source && overlaps(from,to,row));
  const partial=facts.filter(row=>row.proof.from<from || row.proof.to>to);
  return {source,from,to,valid:facts.length-partial.length,uncertain:facts.length?partial.length:0,problems,
    ranges:facts.map(row=>({id:row.record.id,record:row.record.kind,physical:row.proof}))};
}
