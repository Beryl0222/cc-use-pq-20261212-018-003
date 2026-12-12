import { fingerprint } from "./frames.js";
import type { Evidence, Snapshot } from "./intake.js";
import { id,integer } from "../library/contract.js";

type Reader=(row:Evidence)=>Promise<Buffer|null>;

export function libraryIndex(snapshot:Snapshot,limit:number) {
  integer(limit,1,300,"intake report size");
  const output=[];
  for (const source of snapshot.files) {
    const present=snapshot.rows.filter(row=>row.proof.source===source.source);
    const issues=snapshot.issues.filter(row=>row.source===source.source);
    const counts=new Map<string,number>();
    let material=0;
    for (const {record,proof} of present) {
      counts.set(record.kind,(counts.get(record.kind)??0)+1);
      material+=proof.to-proof.from;
    }
    output.push({source:source.source,records:source.count,bytes:source.bytes,material,
      types:Object.fromEntries(counts),damaged:issues.length,shown:issues.slice(0,limit)});
  }
  return {bytes:snapshot.bytes,records:snapshot.rows.length,findings:snapshot.issues.length,sources:output};
}

export function locateRows(snapshot:Snapshot,source:string,from:number,to:number,limit:number) {
  id(source);
  integer(from,0,12*1024*1024-1,"range begins");
  integer(to,from+1,12*1024*1024,"range ends");
  integer(limit,1,200,"maximum records");
  const located=snapshot.rows.filter(row=>row.proof.source===source && row.proof.from<to && from<row.proof.to);
  const issues=snapshot.issues.filter(row=>row.source===source && row.from<to && from<row.to);
  const rows=located.slice(0,limit).map(row=>({kind:row.record.kind,id:row.record.id,complete:row.proof.from>=from && row.proof.to<=to,proof:row.proof}));
  return {source,from,to,verified:located.length,held:issues.length,rows,issues,
    omitted:Math.max(0,located.length-limit),available:snapshot.files.some(file=>file.source===source)};
}

export function compareSources(snapshot:Snapshot,update:Snapshot) {
  const old=new Map(snapshot.files.map(row=>[row.source,row]));
  const current=new Map(update.files.map(row=>[row.source,row]));
  const ids=[...new Set([...old.keys(),...current.keys()])].sort();
  const signatures=(state:Snapshot,source:string)=>state.rows.filter(row=>row.proof.source===source).map(row=>row.proof.digest);
  const results=[];
  for (const source of ids) {
    const before=old.get(source),after=current.get(source);
    const a=signatures(snapshot,source),b=signatures(update,source);
    const first=new Set(a);
    const second=new Set(b);
    results.push({source,oldBytes:before?.bytes??0,bytes:after?.bytes??0,unchanged:a.filter(row=>second.has(row)).length,
      removed:a.filter(row=>!second.has(row)).length,added:b.filter(row=>!first.has(row)).length,
      issuesBefore:snapshot.issues.filter(x=>x.source===source),issuesAfter:update.issues.filter(x=>x.source===source)});
  }
  return {results,previous:snapshot.bytes,current:update.bytes};
}

export async function sample(snapshot:Snapshot,source:string,from:number,to:number,budget:number,read:Reader) {
  const item=locateRows(snapshot,source,from,to,200);
  integer(budget,1,2*1024*1024,"quotation evidence allowance");
  const verified=[];
  const held=[];
  let physical=0;
  for (const row of item.rows) {
    const size=row.proof.to-row.proof.from;
    if (!row.complete || physical+size>budget) {
      held.push({id:row.id,reason:row.complete ? "source exceeds remaining byte allowance" : "request only covers part of the evidence"});
      continue;
    }
    const content=await read(row.proof);
    if (!content || content.length!==size || fingerprint(content)!==row.proof.digest) {
      held.push({id:row.id,reason:"archive does not reproduce original range"});
      continue;
    }
    physical+=content.length;
    verified.push(row);
  }
  return {source,from,to,budget,physical,verified,held,more:item.omitted};
}
