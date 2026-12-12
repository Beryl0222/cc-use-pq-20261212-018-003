import assert from "node:assert/strict";
import test from "node:test";
import { appendFile,mkdtemp,rm,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { FRAME_LIMIT,Transcript,transcript,fingerprint,type Scanned } from "../src/transcript/frames.js";
import { record,type Record } from "../src/library/contract.js";
import { ingest,list,readAll } from "../src/transcript/intake.js";
import { compareSources,libraryIndex,locateRows,sample } from "../src/transcript/inspection.js";
import { repeatCopies,intakeWindows,splits } from "../src/transcript/plans.js";
import { findings,replacement } from "../src/transcript/repairs.js";
import { cities,early,inputs,memory,newPrint,original,correction } from "../examples/story.js";

function controlled(chunks:Buffer[]) {
  const output:Scanned<Record>[]=[];
  const state=new Transcript(record,value=>output.push(value));
  for (const chunk of chunks) state.push(chunk);
  state.close();
  return output;
}

test("every single split position preserves Unicode, record boundaries and evidence digest",()=>{
  const complete=transcript([cities[0],original,correction]);
  const full=controlled([complete]);
  assert.equal(full.length,3);
  for (let split=0;split<=complete.length;split++) {
    const actual=controlled([complete.subarray(0,split),Buffer.alloc(0),complete.subarray(split)]);
    assert.deepEqual(actual,full);
  }
  for (const event of full) {
    assert.ok(event.state==="complete");
    assert.equal(event.range.digest,fingerprint(complete.subarray(event.range.from,event.range.to)));
  }
});

test("source groups normalize arrival order without merging physical ranges",()=>{
  const all=inputs();
  const block=ingest(all,65536);
  assert.deepEqual(ingest(all.toReversed(),1),block);
  assert.equal(block.rows.length,10);
  assert.equal(block.files.length,4);
  assert.equal(block.bytes,all.reduce((sum,row)=>sum+row.bytes.length,0));
  assert.deepEqual(block.issues,[]);
  assert.equal(block.rows.filter(row=>row.record.kind==="grant").length,4);
  assert.throws(()=>ingest([all[0],all[0]],8),/duplicated/);
  assert.throws(()=>ingest(all,0),/read block/);
});

test("short tail preserves complete frames and emits a stable partial range",()=>{
  const first=transcript([cities[0]]);
  const whole=transcript([cities[0],original]);
  const bytes=whole.subarray(0,-5);
  const input=controlled([...bytes].map(byte=>Buffer.from([byte])));
  assert.deepEqual(input,controlled([bytes]));
  assert.equal(input[0].state,"complete");
  assert.deepEqual(input[1],{state:"unreadable",reason:"source ended inside transcript record",from:first.length,to:bytes.length});
  assert.equal(controlled([whole]).length,2);
});

test("malformed frame bodies retain later independent frames if the boundary can be trusted",()=>{
  const first=Buffer.from("3:{x}\n");
  const extra=transcript([original]);
  const report=controlled([Buffer.concat([first,extra])]);
  assert.equal(report.length,2);
  assert.equal(report[0].state,"unreadable");
  assert.ok(report[1].state==="complete");
  assert.equal(report[1].range.from,first.length);
  assert.equal(report[1].value.id,original.id);
  const typed=transcript([{...original,edition:0},original]);
  const after=controlled([typed]);
  assert.equal(after[0].state,"unreadable");
  assert.equal(after[1].state,"complete");
});

test("missing terminator and untrusted length stop recovery without manufacturing a frame",()=>{
  const good=transcript([original]);
  const wrong=Buffer.from(good);
  wrong[wrong.length-1]=0x7c;
  const observed=controlled([wrong,good]);
  assert.equal(observed.length,1);
  assert.ok(observed[0].state==="unreadable");
  assert.match(observed[0].reason,/terminator/);
  const unknown=controlled([Buffer.from("07:"),good]);
  assert.equal(unknown[0].state,"unreadable");
  assert.equal(unknown.length,1);
  const limit=controlled([Buffer.from((FRAME_LIMIT+1)+":"),good]);
  assert.ok(limit[0].state==="unreadable");
  assert.match(limit[0].reason,/maximum/);
});

test("fatal invalid UTF-8 errors do not erase independently complete frames",()=>{
  const bad=Buffer.from([0x33,0x3a,0x22,0xff,0x22,0x0a]);
  const data=Buffer.concat([bad,transcript([original])]);
  const check=controlled([data]);
  assert.deepEqual(check,controlled([...data].map(x=>Buffer.from([x]))));
  assert.ok(check[0].state==="unreadable");
  assert.equal(check[0].from,0);
  assert.equal(check[0].to,bad.length);
  assert.equal(check[1].state,"complete");
  assert.throws(()=>transcript(["x".repeat(FRAME_LIMIT+1)]),/record exceeds/);
});

test("intake classifies true damaged spans without moving subsequent checks",()=>{
  const sample=inputs();
  const clipped=sample.map(row=>row.source==="WORDS" ? {...row,bytes:row.bytes.subarray(0,-1)} : row);
  const state=ingest(clipped,3);
  const report=libraryIndex(state,10);
  assert.equal(report.findings,1);
  assert.equal(report.sources.find(row=>row.source==="WORDS")?.types.excerpt,2);
  const location=state.rows.find(row=>row.proof.source==="WORDS")!.proof;
  assert.deepEqual(splits(state,"WORDS",0),{found:true,kind:"excerpt",key:"RIVER",position:location});
  const issue=state.issues[0];
  assert.equal(splits(state,issue.source,issue.from).found,false);
  assert.equal(locateRows(state,"WORDS",location.from,location.to,15).rows[0].complete,true);
  assert.equal(locateRows(state,"WORDS",location.from+1,location.to,15).rows[0].complete,false);
  assert.equal(findings(state,"WORDS",issue.from,issue.to).problems.length,1);
});

test("collection report keeps real duplicate copies rather than counting byte-identical frames as two variants",()=>{
  const input=inputs();
  const copy={source:"COPY",bytes:transcript([original])};
  const state=ingest([...input,copy],37);
  const names=repeatCopies(state,2,20);
  assert.equal(names.count,1);
  assert.equal(names.shown[0].copies,2);
  assert.equal(names.shown[0].proof.length,2);
  const offsets=intakeWindows(state,100,2);
  assert.equal(offsets.display.length,2);
  assert.ok(offsets.unused>0);
  const summary=compareSources(ingest(input,50),state);
  assert.equal(summary.results[1].source,"COPY");
  assert.equal(summary.results[1].added,1);
  assert.equal(summary.results.find(row=>row.source==="WORDS")?.unchanged,3);
});

test("disk reads at arbitrary block sizes allow exact original recovery after opening",async()=>{
  const folder=await mkdtemp(join(tmpdir(),"reader-intake-"));
  try {
    const input=inputs();
    const manifest=join(folder,"manifest.json");
    const files=[];
    for (const row of input) {
      const file=join(folder,row.source);
      await writeFile(file,row.bytes);
      files.push({source:row.source,file});
    }
    await writeFile(manifest,JSON.stringify(files));
    const checked=await readAll(await list(manifest),1);
    assert.deepEqual(checked.snapshot,ingest(input,11));
    const original=checked.snapshot.rows.find(row=>row.proof.source==="WORDS")!.proof;
    assert.ok(await checked.locate(original));
    assert.equal(await checked.locate({...original,source:"UNKNOWN"}),null);
    assert.equal(await checked.locate({...original,digest:"0".repeat(64)}),null);
    await appendFile(files[1].file,Buffer.from("garbage"));
    const changed=await readAll(await list(manifest),20);
    assert.equal(changed.snapshot.issues.length,1);
    assert.equal(changed.snapshot.rows.length,checked.snapshot.rows.length);
  } finally {
    await rm(folder,{recursive:true,force:true});
  }
});

test("replacement review reports physical budget and true before and after publication impact",async()=>{
  const set=inputs();
  const last=set[1].bytes;
  const damaged=set.map(row=>row===set[1] ? {...row,bytes:last.subarray(0,-4)} : row);
  const changed=replacement(damaged,set[1],10000,[early,newPrint]);
  assert.ok(changed.accepted);
  assert.equal(changed.oldRecords,2);
  assert.equal(changed.newRecords,3);
  assert.equal(changed.affects.changed,1);
  assert.equal(changed.affects.results[0].next,2);
  assert.equal(replacement(damaged,damaged[1],10000,[early]).accepted,false);
  assert.equal(replacement(damaged,set[1],1,[early]).accepted,false);
  const material=ingest(set,1);
  const origin=material.rows.find(row=>row.proof.source==="WORDS")!.proof;
  const limited=await sample(material,"WORDS",origin.from,origin.to,origin.to-origin.from-1,memory(set));
  assert.equal(limited.verified.length,0);
  assert.equal(limited.held.length,1);
});
