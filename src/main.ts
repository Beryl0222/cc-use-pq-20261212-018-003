import { open, link, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { list,readAll } from "./transcript/intake.js";
import { handoff } from "./editorial/handoff.js";
import { repeatCopies,intakeWindows,splits } from "./transcript/plans.js";
import { askForEvidence,digestByCity,exactQuotation } from "./editorial/bulletin.js";
import { cutoffImpact,editorialQueue } from "./editorial/boundaries.js";
import { libraryIndex,compareSources,locateRows,sample } from "./transcript/inspection.js";
import { deskCalendar,sharedPrograms } from "./library/cities.js";
import { amendment,archiveIndex,audienceEvidence } from "./editorial/history.js";
import { findings } from "./transcript/repairs.js";
import { calendar,comparePrograms,permitConflicts } from "./library/rights.js";
import { correctionHistory,cityReadiness,linked } from "./library/reconciliation.js";
import { audit,publish,receive } from "./editorial/edition.js";
import { dispatch,importExchange } from "./editorial/exchange.js";
import { appearances,changes,readiness,sceneImpact,worklist } from "./editorial/desk.js";

const command=new Map([
 ["handoff","RECEIPT ORDERS BYTES"],
 ["editorial-queue","ACTIVITIES PROGRAM TIME LIMIT"],["cutoff-impact","ORDERS UNTIL BYTES"],
 ["evidence-requests","ORDERS LIMIT"],["city-digest","ORDERS LIMIT"],["exact","ACTIVITY EXCERPT TIME"],
 ["repeated","MINIMUM LIMIT"],["intake-windows","WIDTH LIMIT"],["split-at","SOURCE POSITION"],
 ["city-calendar","CITY FROM TO"],["shared-programs","FIRST SECOND TIME LIMIT"],
 ["amendment","RECEIPT ORDERS"],["findings","SOURCE FROM TO"],
 ["intake","LIMIT"],["locate","SOURCE START END LIMIT"],["sample","SOURCE START END BYTES"],["linked","LIMIT"],
 ["cities","CITY PROGRAM OBSERVED PRINT LIMIT"],["permissions","EVENT EXCERPT PROGRAM FROM TO"],["conflicts","EVENT PROGRAM TIME LIMIT"],
 ["corrections","EVENT EXCERPT LIMIT"],["appearance","EVENT EXCERPT PROGRAM START END LIMIT"],
 ["proof-catalog","ORDERS BYTES"],["worklist","ORDERS LIMIT"],["impact","SOURCE ORDERS"],
 ["compare","OTHER_MANIFEST ORDERS"],["source-diff","OTHER_MANIFEST"],["export","ORDERS BYTES OUTPUT"],
 ["audit","RECEIPT"],["dispatch","TEAMS BYTES OUTPUT"],["compare-programs","EVENT EXCERPT FIRST SECOND OBSERVED PRINT"],
]);
const help=[...[...command].map(([form,args])=>"  "+form+" MANIFEST BLOCK "+args),"  receive RECEIPT","  import-exchange EXCHANGE CITY","  archive-index LIST","  audience RECEIPT PROGRAM LIMIT"].join("\n");

function number(raw:string) {
  if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new RangeError("expected a bounded whole number");
  return Number(raw);
}
async function json(filename:string,maximum=6*1024*1024) {
  const file=await open(filename,"r");
  try {
    const start=await file.stat();
    if (!start.isFile() || start.size>maximum) throw new RangeError("edition input exceeds allowed bytes");
    const contents=Buffer.alloc(start.size+1);
    let offset=0;
    while (offset<contents.length) {
      const n=await file.read(contents,offset,contents.length-offset,offset);
      if (!n.bytesRead) break;
      offset+=n.bytesRead;
    }
    const end=await file.stat();
    if (offset!==start.size || start.ctimeMs!==end.ctimeMs || start.mtimeMs!==end.mtimeMs) throw new Error("input changed during read");
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(contents.subarray(0,offset))) as unknown;
  } finally {
    await file.close();
  }
}
async function save(filename:string,value:unknown) {
  const bytes=Buffer.from(JSON.stringify(value)+"\n");
  if (bytes.length>6*1024*1024) throw new RangeError("edition file outside publication size");
  const target=resolve(filename);
  const scratch=resolve(dirname(target),".reading-"+randomUUID());
  const file=await open(scratch,"wx",0o600);
  try {
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(scratch,target);
  } finally {
    await unlink(scratch);
  }
}

export async function run(argv:string[]) {
  const [verb,path,...params]=argv;
  if (!verb || verb==="--help") return {usage:help};
  if (!path) throw new RangeError("an input file is required");
  if (verb==="archive-index" && params.length===0) {
    const listing=await json(path);
    if (!Array.isArray(listing)) throw new RangeError("edition listing must be an array");
    return archiveIndex(listing);
  }
  if (verb==="audience" && params.length===2) return audienceEvidence(await json(path),params[0],number(params[1]));
  if (verb==="receive" && params.length===0) return receive(await json(path));
  if (verb==="import-exchange" && params.length===1) return importExchange(await json(path),params[0]);
  const signature=command.get(verb);
  const [block,...actual]=params;
  if (!signature || actual.length!==signature.split(" ").length) throw new RangeError("unknown action or wrong number of inputs\n"+help);
  const {snapshot,locate}=await readAll(await list(path),number(block));
  const [a,b,c,d,e,f]=actual;
  if (verb==="handoff") return handoff(snapshot,await json(a),await json(b,65536),number(c),locate);
  if (verb==="editorial-queue") return editorialQueue(snapshot,a.split(","),b,number(c),number(d));
  if (verb==="cutoff-impact") return cutoffImpact(snapshot,await json(a,65536),number(b),number(c));
  if (verb==="evidence-requests") return askForEvidence(snapshot,await json(a,65536),number(b));
  if (verb==="city-digest") return digestByCity(snapshot,await json(a,65536),number(b));
  if (verb==="exact") return exactQuotation(snapshot,a,b,number(c));
  if (verb==="repeated") return repeatCopies(snapshot,number(a),number(b));
  if (verb==="intake-windows") return intakeWindows(snapshot,number(a),number(b));
  if (verb==="split-at") return splits(snapshot,a,number(b));
  if (verb==="city-calendar") return deskCalendar(snapshot,a,number(b),number(c));
  if (verb==="shared-programs") return sharedPrograms(snapshot,a,b,number(c),number(d));
  if (verb==="amendment") return amendment(snapshot,await json(a),await json(b,65536),locate);
  if (verb==="findings") return findings(snapshot,a,number(b),number(c));
  if (verb==="intake") return libraryIndex(snapshot,number(a));
  if (verb==="linked") return linked(snapshot,number(a));
  if (verb==="locate") return locateRows(snapshot,a,number(b),number(c),number(d));
  if (verb==="sample") return sample(snapshot,a,number(b),number(c),number(d),locate);
  if (verb==="cities") return cityReadiness(snapshot,a,b,number(c),number(d),number(e));
  if (verb==="permissions") return calendar(snapshot,{activity:a,excerpt:b,program:c},number(d),number(e));
  if (verb==="conflicts") return permitConflicts(snapshot,a,b,number(c),number(d));
  if (verb==="corrections") return correctionHistory(snapshot,a,b,number(c));
  if (verb==="compare-programs") return comparePrograms(snapshot,{activity:a,excerpt:b,program:c,asOf:number(e),when:number(f)},d);
  if (verb==="appearance") return appearances(snapshot,{activity:a,excerpt:b,program:c},number(d),number(e),number(f));
  if (verb==="proof-catalog") return readiness(snapshot,await json(a,65536),number(b));
  if (verb==="worklist") return worklist(snapshot,await json(a,65536),number(b));
  if (verb==="impact") return sceneImpact(snapshot,a,await json(b,65536));
  if (verb==="compare" || verb==="source-diff") {
    const next=(await readAll(await list(a),number(block))).snapshot;
    return verb==="source-diff" ? compareSources(snapshot,next) : changes(snapshot,next,await json(b,65536));
  }
  if (verb==="audit") return audit(await json(a),locate);
  if (verb==="dispatch") {
    const result=await dispatch(snapshot,await json(a,65536),number(b),locate);
    await save(c,result);
    return {delivered:result.delivery.map(row=>row.id),held:result.held,bytes:result.physical};
  }
  const outcome=await publish(snapshot,await json(a,65536),number(b),locate);
  if (outcome.published) await save(c,outcome.receipt);
  return outcome;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then(result=>console.log(JSON.stringify(result))).catch((error:unknown)=>{
    console.error(error instanceof Error ? error.message : "cannot compile the reading edition");
    process.exitCode=1;
  });
}
