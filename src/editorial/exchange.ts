import type { Snapshot,Evidence } from "../transcript/intake.js";
import { fields,id,integer } from "../library/contract.js";
import { fingerprint } from "../transcript/frames.js";
import { audit,publish,receive,requests, type Request } from "./edition.js";

const CAP=3*1024*1024;
type Reader=(item:Evidence)=>Promise<Buffer|null>;
type Publication=Extract<Awaited<ReturnType<typeof publish>>,{published:true}>["receipt"];
type Recipient={id:string;articles:Request[]};

function recipients(value:unknown) {
  if (!Array.isArray(value) || !value.length || value.length>24) throw new RangeError("recipient count outside allowance");
  const result:Recipient[]=value.map(item=>{
    const data=fields(item,["id","articles"]);
    return {id:id(data.id),articles:requests(data.articles)};
  });
  if (new Set(result.map(x=>x.id)).size!==result.length) throw new RangeError("publication recipient repeated");
  return result;
}

export async function dispatch(snapshot:Snapshot,order:unknown,budget:number,read:Reader) {
  integer(budget,1,CAP,"exchange byte allowance");
  const delivery:{id:string;receipt:Publication}[]=[];
  const held=[];
  let physical=0;
  for (const row of recipients(order)) {
    const edition=await publish(snapshot,row.articles,Math.max(1,Math.min(budget-physical,2*1024*1024)),read);
    if (!edition.published) {
      held.push({id:row.id,reason:edition.reason,bytes:edition.bytes??null});
      continue;
    }
    if (edition.receipt.bytes+physical>budget) {
      held.push({id:row.id,reason:"exchange does not fit a full edition",bytes:edition.receipt.bytes});
      continue;
    }
    physical+=edition.receipt.bytes;
    delivery.push({id:row.id,receipt:edition.receipt});
  }
  const frame={version:"EXCHANGE-1",budget,physical,delivery,held};
  return {...frame,digest:fingerprint(Buffer.from(JSON.stringify(frame)))};
}

export function importExchange(raw:unknown,which:string) {
  id(which);
  const state=fields(raw,["version","budget","physical","delivery","held","digest"]);
  const {version,budget,physical,delivery,held,digest}=state;
  if (version!=="EXCHANGE-1" || !Array.isArray(delivery) || !Array.isArray(held) || delivery.length+held.length>24) {
    throw new RangeError("invalid exchange envelope");
  }
  const limit=integer(budget,1,CAP,"exchange budget"), amount=integer(physical,0,limit,"exchange amount");
  if (fingerprint(Buffer.from(JSON.stringify({version,budget,physical,delivery,held})))!==digest) {
    throw new RangeError("exchange envelope checksum is inconsistent");
  }
  const visited=new Set<string>();
  let delivered=0;
  let selected=null;
  for (const item of delivery) {
    const row=fields(item,["id","receipt"]);
    const name=id(row.id);
    if (visited.has(name)) throw new RangeError("duplicate recipient");
    visited.add(name);
    const edition=receive(row.receipt);
    if (!edition.ok) throw new RangeError("exchange contains an edition that cannot be read independently");
    delivered+=edition.bytes;
    if (name===which) selected=edition;
  }
  if (delivered!==amount) throw new RangeError("exchange physical bytes do not match");
  const denied=[];
  for (const item of held) {
    const data=fields(item,["id","reason","bytes"]);
    const name=id(data.id);
    if (visited.has(name) || typeof data.reason!=="string") throw new RangeError("malformed held recipient");
    visited.add(name);
    if (data.bytes!==null) integer(data.bytes,1,CAP,"held edition byte count");
    denied.push({id:name,reason:data.reason});
  }
  return selected ? {available:true as const,edition:selected}
    : {available:false as const,reason:denied.find(row=>row.id===which)?.reason??"no copy was issued"};
}

export async function receipts(raw:Publication[],read:Reader) {
  integer(raw.length,1,20,"receipt inventory size");
  const findings=[];
  let physical=0;
  let complete=0;
  for (const release of raw) {
    const checked=await audit(release,read);
    findings.push({stamp:release.stamp,...checked});
    physical+=release.bytes;
    complete+=Number(checked.ok);
  }
  return {examined:raw.length,complete,physical,findings};
}
