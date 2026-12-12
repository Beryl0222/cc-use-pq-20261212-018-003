import { fingerprint, Transcript } from "../transcript/frames.js";
import type { Evidence, Snapshot } from "../transcript/intake.js";
import { fields, id, integer, record, type Record } from "../library/contract.js";
import { Selections, unique } from "../library/selection.js";

const MAX_CITATIONS=6000;
const EDITION_BYTES=2*1024*1024;
type EvidenceRead=(item:Evidence)=>Promise<Buffer|null>;
export type Request={activity:string;excerpt:string;program:string;asOf:number;when:number};
type Item={activity:string;city:string;excerpt:string;edition:number;paragraph:string;program:string};
type Publication={version:"READINGS-1";requests:Request[];output:Item[];proof:{source:Evidence;data:string}[];bytes:number};

function check(request:unknown):Request {
  const item=fields(request,["activity","excerpt","program","asOf","when"]);
  const asOf=integer(item.asOf,0,4_000_000_000,"observation time");
  const when=integer(item.when,asOf,4_000_000_000,"publication time");
  return {activity:id(item.activity),excerpt:id(item.excerpt),program:id(item.program),asOf,when};
}

export function requests(raw:unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length>120) throw new RangeError("selection request count outside limits");
  const found=raw.map(check);
  if (new Set(found.map(row=>JSON.stringify(row))).size!==found.length) throw new RangeError("same selection requested twice");
  return found;
}

function selection(snapshot:Snapshot,input:Request[]) {
  const shelf=new Selections(snapshot);
  const output:Item[]=[];
  const used:Evidence[]=[];
  const held=[];
  for (const request of input) {
    const result=shelf.read(request);
    if (!result.selected) {
      held.push({request,issue:result.issue});
      continue;
    }
    const {evidence,...published}=result.selected;
    output.push(published);
    for (const source of evidence) used.push(source);
  }
  return {output,held,proof:unique(used)};
}

function stamp(record:Publication) {
  return fingerprint(Buffer.from(JSON.stringify(record)));
}

export async function publish(snapshot:Snapshot, raw:unknown, budget:number, find:EvidenceRead) {
  integer(budget,1,EDITION_BYTES,"publication proof budget");
  const chosen=requests(raw);
  const result=selection(snapshot,chosen);
  if (result.held.length) return {published:false as const,reason:"some excerpts are held",held:result.held};
  const proofs=result.proof;
  const bytes=proofs.reduce((sum,row)=>sum+row.to-row.from,0);
  if (proofs.length>MAX_CITATIONS || bytes>budget) return {published:false as const,reason:"verified source ranges exceed allocation",bytes};
  const proof=[];
  for (const item of proofs) {
    const data=await find(item);
    if (!data || data.length!==item.to-item.from || fingerprint(data)!==item.digest) {
      return {published:false as const,reason:"edition has an unavailable original excerpt",source:item};
    }
    proof.push({source:item,data:data.toString("base64")});
  }
  const draft:Publication={version:"READINGS-1",requests:chosen,output:result.output,proof,bytes};
  const receipt={...draft,stamp:stamp(draft)};
  if (!receive(receipt).ok) return {published:false as const,reason:"edition cannot independently reproduce permission and wording"};
  return {published:true as const,receipt};
}

function position(value:unknown):Evidence {
  const row=fields(value,["source","from","to","digest"]);
  const source=id(row.source);
  const from=integer(row.from,0,12*1024*1024-1,"source start");
  const to=integer(row.to,from+1,Math.min(from+32780,12*1024*1024),"source end");
  if (typeof row.digest!=="string" || !/^[a-f0-9]{64}$/.test(row.digest)) throw new RangeError("missing source digest");
  return {source,from,to,digest:row.digest};
}

export function receive(raw:unknown) {
  const row=fields(raw,["version","requests","output","proof","bytes","stamp"]);
  if (row.version!=="READINGS-1" || !Array.isArray(row.output) || !Array.isArray(row.proof)
      || !row.proof.length || row.proof.length>MAX_CITATIONS) throw new RangeError("unsupported reading edition");
  const input=requests(row.requests);
  const declared=integer(row.bytes,1,EDITION_BYTES,"edition byte count");
  const snapshot:Snapshot={rows:[],issues:[],files:[],bytes:0};
  const proofs=[];
  for (const value of row.proof) {
    const item=fields(value,["source","data"]);
    const range=position(item.source);
    if (typeof item.data!=="string" || item.data.length!==Math.ceil((range.to-range.from)/3)*4) throw new RangeError("encoded source has wrong size");
    const bytes=Buffer.from(item.data,"base64");
    if (bytes.length!==range.to-range.from || bytes.toString("base64")!==item.data || fingerprint(bytes)!==range.digest) {
      throw new RangeError("source bytes differ from their evidence");
    }
    snapshot.bytes+=bytes.length;
    if (snapshot.bytes>declared) throw new RangeError("edition exceeds declared bytes");
    const records:Record[]=[];
    let issue=false;
    const parser=new Transcript(record,event=>{
      if (event.state==="complete") records.push(event.value);
      else issue=true;
    });
    parser.push(bytes);
    parser.close();
    if (issue || records.length!==1) throw new RangeError("edition evidence does not contain one complete frame");
    snapshot.rows.push({record:records[0],proof:range});
    proofs.push({source:range,data:item.data});
  }
  const recorded=proofs.map(item=>item.source);
  if (snapshot.bytes!==declared || JSON.stringify(recorded)!==JSON.stringify(unique(recorded))) throw new RangeError("invalid evidence total or order");
  const result=selection(snapshot,input);
  if (result.held.length || JSON.stringify(result.output)!==JSON.stringify(row.output)) {
    return {ok:false as const,reason:"published text or release cannot be reproduced"};
  }
  const found:Publication={version:row.version,requests:input,output:result.output,proof:proofs,bytes:declared};
  if (row.stamp!==stamp(found)) throw new RangeError("edition checksum differs");
  return {ok:true as const,output:result.output,bytes:declared,proof:proofs.map(item=>item.source)};
}

export async function audit(raw:unknown,locate:EvidenceRead) {
  const verified=receive(raw);
  if (!verified.ok) return verified;
  const missing=[];
  for (const row of verified.proof) {
    if (!await locate(row)) missing.push(row);
  }
  return {ok:missing.length===0,output:verified.output,missing};
}
