import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { Transcript, fingerprint, type Scanned } from "./frames.js";
import { fields,id,integer,record, type Record } from "../library/contract.js";

const SOURCE_LIMIT=12*1024*1024;
const COLLECTED=28*1024*1024;
const MAX_CONTENT=45000;
const MAX_SOURCES=36;

export type Evidence={source:string;from:number;to:number;digest:string};
export type Received={record:Record;proof:Evidence};
type Ticket={source:string;file:string};
type Notice={source:string;from:number;to:number;reason:string};

function tickets(raw:unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length>MAX_SOURCES) throw new RangeError("transcript source count outside bounds");
  const choices=raw.map(item=>{
    const value=fields(item,["source","file"]);
    if (typeof value.file!=="string" || !value.file || value.file.includes("\0")) throw new TypeError("file path is missing");
    return {source:id(value.source),file:value.file};
  });
  if (new Set(choices.map(row=>row.source)).size!==choices.length) throw new RangeError("source identity repeated");
  return choices.sort((a,b)=>a.source.localeCompare(b.source,"en"));
}

async function rawRead(file:string,limit:number) {
  const handle=await open(file,"r");
  try {
    const info=await handle.stat();
    if (!info.isFile() || info.size>limit) throw new RangeError("auxiliary file outside byte allowance");
    const store=Buffer.alloc(info.size+1);
    let index=0;
    while (index<store.length) {
      const found=await handle.read(store,index,store.length-index,index);
      if (!found.bytesRead) break;
      index+=found.bytesRead;
    }
    if (index!==info.size) throw new Error("auxiliary file changed during reading");
    return store.subarray(0,index);
  } finally {
    await handle.close();
  }
}

export async function list(file:string) {
  const raw=await rawRead(file,32768);
  return tickets(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)));
}

function state() {
  return {rows:[] as Received[],issues:[] as Notice[],files:[] as {source:string;bytes:number;count:number}[],bytes:0};
}
export type Snapshot=ReturnType<typeof state>;

function receiver(ledger:Snapshot,source:string) {
  return new Transcript(record,(output:Scanned<Record>)=>{
    if (output.state==="complete") {
      if (ledger.rows.length===MAX_CONTENT) throw new RangeError("transcript set exceeds record allowance");
      ledger.rows.push({record:output.value,proof:{source,...output.range}});
    } else ledger.issues.push({source,from:output.from,to:output.to,reason:output.reason});
  });
}

export function ingest(sources:{source:string;bytes:Buffer}[],block:number) {
  integer(block,1,65536,"transcript read block");
  const result=state();
  const ordered=[...sources].sort((a,b)=>a.source.localeCompare(b.source,"en"));
  if (!ordered.length || ordered.length>MAX_SOURCES || new Set(ordered.map(row=>id(row.source))).size!==ordered.length) {
    throw new RangeError("transcript sources are missing or duplicated");
  }
  for (const item of ordered) {
    result.bytes+=item.bytes.length;
    if (item.bytes.length>SOURCE_LIMIT || result.bytes>COLLECTED) throw new RangeError("transcript input outside byte allowance");
    const initial=result.rows.length;
    const parser=receiver(result,item.source);
    for (let i=0;i<item.bytes.length;i+=block) parser.push(item.bytes.subarray(i,i+block));
    parser.close();
    result.files.push({source:item.source,bytes:item.bytes.length,count:result.rows.length-initial});
  }
  return result;
}

export async function readAll(input:Ticket[],block:number) {
  integer(block,1,65536,"transcript read block");
  const chosen=tickets(input);
  const result=state();
  const names=new Map<string,string>();
  for (const item of chosen) {
    const file=await open(item.file,"r");
    try {
      const stat=await file.stat();
      if (!stat.isFile() || stat.size>SOURCE_LIMIT || result.bytes+stat.size>COLLECTED) {
        throw new RangeError("transcript input outside byte allowance");
      }
      const countBefore=result.rows.length;
      const reader=receiver(result,item.source);
      const stream=createReadStream(item.file,{fd:file.fd,autoClose:false,start:0,end:stat.size,highWaterMark:block});
      let bytes=0;
      for await (const chunk of stream) {
        bytes+=(chunk as Buffer).length;
        if (bytes>stat.size) throw new Error("transcript grew during reading");
        reader.push(chunk as Buffer);
      }
      reader.close();
      const after=await file.stat();
      if (bytes!==stat.size || after.ctimeMs!==stat.ctimeMs || after.mtimeMs!==stat.mtimeMs) throw new Error("transcript changed during reading");
      result.files.push({source:item.source,bytes,count:result.rows.length-countBefore});
      result.bytes+=bytes;
      names.set(item.source,item.file);
    } finally {
      await file.close();
    }
  }
  const locate=async (source:Evidence)=>{
    const filename=names.get(source.source);
    if (!filename || source.from<0 || source.to> SOURCE_LIMIT || source.to<=source.from || source.to-source.from>32780) return null;
    const handle=await open(filename,"r");
    try {
      const output=Buffer.alloc(source.to-source.from);
      let cursor=0;
      while (cursor<output.length) {
        const item=await handle.read(output,cursor,output.length-cursor,source.from+cursor);
        if (!item.bytesRead) return null;
        cursor+=item.bytesRead;
      }
      return fingerprint(output)===source.digest ? output : null;
    } finally {
      await handle.close();
    }
  };
  return {snapshot:result,locate};
}
