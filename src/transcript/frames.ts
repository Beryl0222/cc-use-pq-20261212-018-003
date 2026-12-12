import { createHash } from "node:crypto";

export const FRAME_LIMIT=32768;
const FILE_LIMIT=12*1024*1024;
const MAX_FRAMES=20000;
const utf8=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
type Range={from:number;to:number;digest:string};
export type Scanned<T> =
  | {state:"complete";value:T;range:Range}
  | {state:"unreadable";reason:string;from:number;to:number};
type Stage="length"|"body"|"line-end"|"halted";
const separator=0x3a;
const terminator=0x0a;

export function fingerprint(bytes:Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export class Transcript<T> {
  private stage:Stage="length";
  private width=0;
  private digits=0;
  private at=0;
  private start=0;
  private frames=0;
  private body:Buffer|null=null;
  private used=0;
  private finalized=false;
  constructor(private readonly decode:(value:unknown)=>T,private readonly emit:(value:Scanned<T>)=>void) {}

  private stop(reason:string) {
    if (this.stage==="halted") return;
    this.stage="halted";
    this.body=null;
    this.emit({state:"unreadable",reason,from:this.start,to:this.at});
  }

  push(block:Uint8Array) {
    if (this.finalized) throw new Error("transcript already closed");
    let index=0;
    while (index<block.length && this.stage!=="halted") {
      if (this.at===FILE_LIMIT) {
        this.stop("source byte allowance exceeded");
        break;
      }
      if (this.stage==="body") {
        const body=this.body!;
        const amount=Math.min(body.length-this.used,block.length-index,FILE_LIMIT-this.at);
        body.set(block.subarray(index,index+amount),this.used);
        this.used+=amount;
        this.at+=amount;
        index+=amount;
        if (this.used===body.length) this.stage="line-end";
        continue;
      }
      const byte=block[index++];
      this.at++;
      if (this.stage==="line-end") {
        if (byte!==terminator) {
          this.stop("missing transcript record terminator");
          continue;
        }
        this.finishFrame();
        continue;
      }
      if (byte===separator) {
        if (!this.digits || !this.width || this.frames>=MAX_FRAMES) {
          this.stop("empty or over-limit transcript record");
          continue;
        }
        this.body=Buffer.alloc(this.width);
        this.used=0;
        this.stage="body";
      } else if (byte>=0x30 && byte<=0x39 && !(this.digits===0 && byte===0x30)) {
        this.digits++;
        this.width=this.width*10+byte-0x30;
        if (this.width>FRAME_LIMIT) this.stop("record exceeds maximum declared size");
      } else {
        this.stop("could not determine transcript record length");
      }
    }
  }

  private finishFrame() {
    const payload=this.body!;
    const from=this.start,to=this.at;
    this.body=null;
    this.stage="length";
    this.digits=0;
    this.width=0;
    this.start=this.at;
    this.frames++;
    let value:T;
    try {
      value=this.decode(JSON.parse(utf8.decode(payload)) as unknown);
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof SyntaxError || error instanceof TypeError)) throw error;
      this.emit({state:"unreadable",reason:error.message,from,to});
      return;
    }
    const header=Buffer.from(String(payload.length)+":");
    const digest=createHash("sha256").update(header).update(payload).update("\n").digest("hex");
    this.emit({state:"complete",value,range:{from,to,digest}});
  }

  close() {
    if (this.finalized) return;
    this.finalized=true;
    if (this.at!==this.start && this.stage!=="halted") this.stop("source ended inside transcript record");
  }
}

export function transcript(records:unknown[]) {
  const parts=[];
  let size=0;
  for (const record of records) {
    const data=Buffer.from(JSON.stringify(record));
    if (!data.length || data.length>FRAME_LIMIT) throw new RangeError("transcript record exceeds byte budget");
    const header=Buffer.from(String(data.length)+":");
    size+=header.length+data.length+1;
    if (size>FILE_LIMIT) throw new RangeError("transcript exceeds byte budget");
    parts.push(header,data,Buffer.from("\n"));
  }
  if (records.length>MAX_FRAMES) throw new RangeError("transcript record count exceeds allowance");
  return Buffer.concat(parts,size);
}
