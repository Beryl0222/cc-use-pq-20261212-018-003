import type { Evidence, Snapshot } from "../transcript/intake.js";
import { id, integer } from "../library/contract.js";
import { Selections,unique } from "../library/selection.js";
import { receive, requests, type Request } from "./edition.js";

type Review={candidate:Request;status:string;latest:number|null;present:number|null;sources:Evidence[]};
type Finder=(item:Evidence)=>Promise<Buffer|null>;

function sourceKey(item:Evidence) {
  return [item.source,item.from,item.to,item.digest].join(":");
}
function publicationKey(row:{activity:string;excerpt:string;program:string}) {
  return [row.activity,row.excerpt,row.program].join(":");
}
export async function handoff(snapshot:Snapshot,old:unknown,wanted:unknown,maximum:number,locate:Finder) {
  integer(maximum,1,2*1024*1024,"handoff byte allowance");
  const opened=receive(old);
  if (!opened.ok) return {available:false as const,reason:opened.reason};
  const selected=requests(wanted);
  const past=new Map(opened.output.map(row=>[publicationKey(row),row]));
  const real=new Map<string,Evidence>();
  const missing:Evidence[]=[];
  for (const source of opened.proof) {
    if (await locate(source)) real.set(sourceKey(source),source);
    else missing.push(source);
  }
  const shelf=new Selections(snapshot);
  const retained:Review[]=[];
  const revision:Review[]=[];
  const holding:Review[]=[];
  const cost=[];
  const seen=new Set<string>();
  let physical=0;
  for (const candidate of selected) {
    const previous=past.get(publicationKey(candidate));
    const current=shelf.read(candidate);
    if (!current.selected) {
      holding.push({candidate,status:current.issue?.cause??"no material",latest:null,
        present:previous?.edition??null,sources:current.issue?.evidence??[]});
      continue;
    }
    const alternate=current.selected;
    const ranges=unique(alternate.evidence);
    if (previous?.edition===alternate.edition && previous.paragraph===alternate.paragraph && ranges.every(row=>real.has(sourceKey(row)))) {
      retained.push({candidate,status:"original edition still valid",latest:alternate.edition,present:previous.edition,sources:ranges});
      continue;
    }
    const extra=ranges.filter(row=>!real.has(sourceKey(row)) && !seen.has(sourceKey(row)));
    const increase=extra.reduce((sum,row)=>sum+row.to-row.from,0);
    if (physical+increase>maximum) {
      holding.push({candidate,status:"receipt changes exceed remaining byte allowance",latest:alternate.edition,
        present:previous?.edition??null,sources:ranges});
      continue;
    }
    cost.push({activity:id(candidate.activity),edition:alternate.edition,physical:increase});
    for (const row of extra) seen.add(sourceKey(row));
    physical+=increase;
    revision.push({candidate,status:"updated edition requires review",latest:alternate.edition,present:previous?.edition??null,sources:ranges});
  }
  return {available:true as const,retained,revision,holding,missing,physical,maximum,cost};
}
