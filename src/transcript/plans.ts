import { integer,id } from "../library/contract.js";
import type { Evidence, Snapshot } from "./intake.js";
import { unique } from "../library/selection.js";

export function repeatCopies(snapshot:Snapshot,minimum:number,limit:number) {
  integer(minimum,2,30,"minimum repeated sources");
  integer(limit,1,200,"report bound");
  const groups=new Map<string,{record:string;kind:string;source:Map<string,Evidence[]>}>();
  for (const item of snapshot.rows) {
    const group=groups.get(item.proof.digest)??{record:item.record.id,kind:item.record.kind,source:new Map()};
    const site=group.source.get(item.proof.source)??[];
    site.push(item.proof);
    group.source.set(item.proof.source,site);
    groups.set(item.proof.digest,group);
  }
  const report=[];
  for (const [digest,group] of groups) {
    if (group.source.size<minimum) continue;
    const proof=unique([...group.source.values()].flat());
    report.push({digest,record:group.record,kind:group.kind,copies:group.source.size,proof,
      physical:proof.reduce((sum,item)=>sum+item.to-item.from,0)});
  }
  report.sort((a,b)=>b.copies-a.copies || a.record.localeCompare(b.record,"en"));
  return {frequency:minimum,count:report.length,shown:report.slice(0,limit),omitted:Math.max(0,report.length-limit)};
}

type Difference={source:string;first:number;last:number;incoming:number;verified:number};
export function intakeWindows(snapshot:Snapshot,width:number,maximum:number) {
  integer(width,1,12*1024*1024,"window length");
  integer(maximum,1,500,"list length");
  const differences:Difference[]=[];
  for (const file of snapshot.files) {
    const windows=Math.ceil(file.bytes/width);
    if (windows>25000) throw new RangeError("Too many windows requested for this source");
    const known=new Map<number,Difference>();
    for (const {proof} of snapshot.rows) {
      if (proof.source!==file.source) continue;
      const block=Math.floor(proof.from/width);
      const begin=block*width;
      const window=known.get(block)??{source:file.source,first:begin,last:Math.min(begin+width,file.bytes),incoming:0,verified:0};
      window.incoming++;
      if (proof.to<=window.last) window.verified++;
      known.set(block,window);
    }
    for (const row of known.values()) differences.push(row);
  }
  differences.sort((a,b)=>a.source.localeCompare(b.source,"en") || a.first-b.first);
  return {width,scanned:differences.length,display:differences.slice(0,maximum),unused:Math.max(0,differences.length-maximum)};
}

export function splits(snapshot:Snapshot,label:string,location:number) {
  id(label);
  integer(location,0,12*1024*1024,"selected byte location");
  const file=snapshot.files.find(item=>item.source===label);
  if (!file || location>=file.bytes) return {found:false as const,reason:"no bytes at the requested location"};
  const found=snapshot.rows.find(row=>row.proof.source===label && row.proof.from<=location && location<row.proof.to);
  if (found) return {found:true as const,kind:found.record.kind,key:found.record.id,position:found.proof};
  const issue=snapshot.issues.find(row=>row.source===label && row.from<=location && location<row.to);
  return {found:false as const,reason:issue?.reason??"location is outside a verified record",issue};
}
