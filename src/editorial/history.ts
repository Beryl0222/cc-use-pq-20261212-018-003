import { audit,receive,requests,type Request } from "./edition.js";
import { Selections,unique } from "../library/selection.js";
import { id,integer } from "../library/contract.js";
import type { Snapshot,Evidence } from "../transcript/intake.js";

type Finder=(item:Evidence)=>Promise<Buffer|null>;

function key(req:Request) { return [req.activity,req.excerpt,req.program].join(":"); }

export async function amendment(snapshot:Snapshot, raw:unknown, proposed:unknown, find:Finder) {
  const old=receive(raw);
  if (!old.ok) return {usable:false as const,reason:old.reason};
  const wanted=requests(proposed);
  const previous=new Map(old.output.map(row=>[key({...row,asOf:0,when:0}),row]));
  const history=await audit(raw,find);
  const desk=new Selections(snapshot);
  const lines=[];
  for (const request of wanted) {
    const prior=previous.get(key(request));
    const newer=desk.read(request);
    if (newer.selected) {
      const status=!prior ? "new" : prior.edition===newer.selected.edition && prior.paragraph===newer.selected.paragraph ? "retained" : "amended";
      lines.push({key:key(request),status,previous:prior?.edition??null,now:newer.selected.edition,proof:newer.selected.evidence});
    } else {
      lines.push({key:key(request),status:"held",previous:prior?.edition??null,now:null,
        reason:newer.issue?.cause,proof:newer.issue?.evidence??[]});
    }
  }
  const proof=unique(lines.flatMap(row=>row.proof));
  return {usable:true as const,archiveVerified:history.ok,lines,physical:proof.reduce((sum,row)=>sum+row.to-row.from,0)};
}

export function archiveIndex(raw:unknown[]) {
  integer(raw.length,1,30,"edition archive count");
  const files=[];
  const versions=new Map<string,{city:string;activity:string;excerpt:string;program:string;versions:Set<number>}>();
  for (const [position,item] of raw.entries()) {
    const found=receive(item);
    if (!found.ok) {
      files.push({position,ok:false,reason:found.reason});
      continue;
    }
    files.push({position,ok:true,bytes:found.bytes,sources:found.proof.length});
    for (const row of found.output) {
      const current=[row.activity,row.excerpt,row.program].join(":");
      const value=versions.get(current)??{city:row.city,activity:row.activity,excerpt:row.excerpt,program:row.program,versions:new Set()};
      value.versions.add(row.edition);
      versions.set(current,value);
    }
  }
  return {files,inventory:[...versions.values()].map(row=>({...row,versions:[...row.versions].sort((a,b)=>a-b)}))};
}

export function audienceEvidence(raw:unknown,program:string,maximum:number) {
  id(program);
  integer(maximum,1,300,"audience excerpt count");
  const known=receive(raw);
  if (!known.ok) return known;
  const content=known.output.filter(row=>row.program===program);
  const activities=[...new Set(content.map(row=>row.activity))].sort();
  return {ok:true as const,program,activities,total:content.length,chosen:content.slice(0,maximum),
    editionBytes:known.bytes,remaining:Math.max(0,content.length-maximum)};
}
