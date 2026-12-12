import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,readFile,readdir,rm,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { publish,receive,audit,requests } from "../src/editorial/edition.js";
import { amendment,archiveIndex,audienceEvidence } from "../src/editorial/history.js";
import { dispatch,importExchange,receipts } from "../src/editorial/exchange.js";
import { handoff } from "../src/editorial/handoff.js";
import { fingerprint } from "../src/transcript/frames.js";
import { ingest } from "../src/transcript/intake.js";
import { run } from "../src/main.js";
import { early,inputs,memory,newPrint,newText,original,southern,state } from "../examples/story.js";

test("one-city publication reconstructs exact words and proof without the source archive",async()=>{
  const files=inputs();
  const first=await publish(state(),[early],10000,memory(files));
  assert.ok(first.published);
  const confirmed=receive(first.receipt);
  assert.ok(confirmed.ok);
  assert.deepEqual(confirmed.output.map(row=>[row.city,row.activity,row.edition]),[["CEDAR","NORTH",1]]);
  assert.equal(confirmed.output[0].paragraph,original.paragraph);
  assert.equal(confirmed.proof.length,3);
  assert.equal(confirmed.bytes,first.receipt.proof.reduce((sum,item)=>sum+Buffer.from(item.data,"base64").length,0));
  assert.equal((await audit(first.receipt,memory(files))).ok,true);
});

test("corrected edition retains enough old and new source evidence for independent replay",async()=>{
  const all=inputs();
  const from=await publish(state(),[early,newPrint,southern],20000,memory(all));
  assert.ok(from.published);
  const actual=receive(from.receipt);
  assert.ok(actual.ok);
  assert.deepEqual(actual.output.map(row=>row.edition),[1,2,1]);
  assert.equal(actual.output[1].paragraph,newText.paragraph);
  assert.equal(actual.output[2].city,"PINE");
  assert.ok(actual.proof.some(row=>row.source==="AMENDED"));
  const words=actual.proof.filter(row=>row.source==="WORDS");
  assert.equal(words.length,3);
  assert.ok(words.every(row=>row.to>row.from));
});

test("capacity is calculated from full physical evidence rather than the rendered article",async()=>{
  const files=inputs(), read=memory(files);
  const original=await publish(state(),[early,newPrint],10000,read);
  assert.ok(original.published);
  const total=original.receipt.bytes;
  const at=await publish(state(),[early,newPrint],total,read);
  assert.ok(at.published);
  assert.equal(at.receipt.stamp,original.receipt.stamp);
  const denied=await publish(state(),[early,newPrint],total-1,read);
  assert.equal(denied.published,false);
  if (!denied.published) assert.equal(denied.bytes,total);
  await assert.rejects(publish(state(),[early],0,read),/budget/);
  assert.throws(()=>requests([early,early]),/twice/);
});

test("physically missing evidence or a permission gap prevents new independent publication",async()=>{
  const all=inputs();
  const readWithoutRights=memory(all.filter(row=>row.source!=="RIGHTS"));
  const original=await publish(state(),[early],10000,readWithoutRights);
  assert.equal(original.published,false);
  if (!original.published) assert.equal(original.source?.source,"RIGHTS");
  const checks=await publish(state(),[newPrint,{...southern,program:"READER"}],10000,memory(all));
  assert.equal(checks.published,false);
  if (!checks.published) assert.equal(checks.held?.length,1);
  const previous=await publish(state(),[early],10000,memory(all));
  assert.ok(previous.published);
  const auditResult=await audit(previous.receipt,readWithoutRights);
  assert.equal(auditResult.ok,false);
  if ("missing" in auditResult) assert.deepEqual(auditResult.missing.map(x=>x.source),["RIGHTS"]);
  assert.ok(receive(previous.receipt).ok);
});

test("field, checksum, extent and independently rederived result changes are all rejected",async()=>{
  const all=inputs();
  const known=await publish(state(),[early],10000,memory(all));
  assert.ok(known.published);
  const existing=known.receipt;
  assert.throws(()=>receive({...existing,stamp:"0".repeat(64)}),/checksum/);
  assert.throws(()=>receive({...existing,bytes:existing.bytes-1}),/exceeds/);
  assert.throws(()=>receive({...existing,proof:existing.proof.toReversed()}),/order/);
  assert.throws(()=>receive({...existing,proof:[{...existing.proof[0],data:"xyz"},...existing.proof.slice(1)]}),/size/);
  const {stamp,...content}=existing;
  assert.ok(stamp);
  const draft={...content,output:content.output.map(row=>({...row,paragraph:"伪造的合成段落。"}))};
  assert.equal(receive({...draft,stamp:fingerprint(Buffer.from(JSON.stringify(draft)))}).ok,false);
});

test("independent readers receive a complete edition or a concrete reason to wait",async()=>{
  const content=inputs();
  const teams=[{id:"FIRST",articles:[early]},{id:"SECOND",articles:[southern]}];
  const issued=await dispatch(state(),teams,9000,memory(content));
  assert.equal(issued.delivery.length,2);
  assert.equal(issued.held.length,0);
  assert.equal(issued.physical,issued.delivery.reduce((sum,item)=>sum+item.receipt.bytes,0));
  assert.equal(importExchange(issued,"FIRST").available,true);
  const limited=await dispatch(state(),teams,issued.physical-1,memory(content));
  assert.deepEqual(limited.delivery.map(row=>row.id),["FIRST"]);
  assert.equal(limited.held[0].id,"SECOND");
  assert.equal(importExchange(limited,"SECOND").available,false);
  assert.throws(()=>importExchange({...limited,physical:1},"FIRST"),/checksum/);
  await assert.rejects(dispatch(state(),[teams[0],teams[0]],9000,memory(content)),/repeated/);
});

test("archive index compares amendment text and physical access separately",async()=>{
  const originalSource=inputs();
  const older=await publish(state(),[early],9000,memory(originalSource));
  const next=await publish(state(),[newPrint],9000,memory(originalSource));
  assert.ok(older.published && next.published);
  const pocket=archiveIndex([older.receipt,next.receipt]);
  assert.deepEqual(pocket.inventory[0].versions,[1,2]);
  const reviewer=await amendment(state(),older.receipt,[newPrint],memory(originalSource));
  assert.ok(reviewer.usable);
  assert.ok(reviewer.archiveVerified);
  assert.equal(reviewer.lines[0].status,"amended");
  assert.equal(reviewer.lines[0].now,2);
  const packageSummary=audienceEvidence(older.receipt,"READER",1);
  assert.ok(packageSummary.ok);
  assert.equal(packageSummary.total,1);
  const validation=await receipts([older.receipt,next.receipt],memory(originalSource.filter(row=>row.source!=="AMENDED")));
  assert.equal(validation.complete,1);
  assert.equal(validation.examined,2);
});

test("handoff compares exact old physical evidence and does not charge already available ranges",async()=>{
  const files=inputs();
  const baseline=await publish(state(),[early],10000,memory(files));
  assert.ok(baseline.published);
  const first=await handoff(state(),baseline.receipt,[early],10000,memory(files));
  assert.ok(first.available);
  assert.equal(first.retained.length,1);
  assert.equal(first.physical,0);
  const next=await handoff(state(),baseline.receipt,[newPrint],10000,memory(files));
  assert.ok(next.available);
  assert.equal(next.revision[0].present,1);
  assert.equal(next.revision[0].latest,2);
  assert.ok(next.physical>0);
  const denied=await handoff(state(),baseline.receipt,[newPrint],next.physical-1,memory(files));
  assert.ok(denied.available);
  assert.equal(denied.holding.length,1);
  assert.equal(denied.physical,0);
});

test("CLI preserves the first result under concurrent publication and reads the copy independently",async()=>{
  const folder=await mkdtemp(join(tmpdir(),"edition-receive-"));
  try {
    const metadata=join(folder,"files.json"), queue=join(folder,"queue.json"), issued=join(folder,"first.json");
    const files=[];
    for (const source of inputs()) {
      const file=join(folder,source.source);
      await writeFile(file,source.bytes);
      files.push({source:source.source,file});
    }
    await writeFile(metadata,JSON.stringify(files));
    await writeFile(queue,JSON.stringify([early,newPrint]));
    const commands=["export",metadata,"1",queue,"20000",issued];
    const results=await Promise.allSettled([run(commands),run(commands)]);
    assert.equal(results.filter(row=>row.status==="fulfilled").length,1);
    const receipt=await readFile(issued,"utf8");
    const guessed=await run(["receive",issued]);
    assert.ok(guessed && "ok" in guessed && guessed.ok);
    await assert.rejects(run(commands),/EEXIST/);
    assert.equal(await readFile(issued,"utf8"),receipt);
    assert.ok((await readdir(folder)).every(row=>!row.startsWith(".reading-")));
  } finally {
    await rm(folder,{recursive:true,force:true});
  }
});

test("identical result under bursty source reads holds the same exact edition fingerprint",async()=>{
  const material=inputs();
  const one=await publish(ingest(material,1),[newPrint,southern],10000,memory(material));
  const many=await publish(ingest(material.toReversed(),65536),[newPrint,southern],10000,memory(material));
  assert.ok(one.published && many.published);
  assert.deepEqual(one.receipt,many.receipt);
  assert.equal(one.receipt.output.length,2);
  assert.equal(one.receipt.proof.filter(ref=>ref.source.source==="WORDS").length,3);
  assert.equal(one.receipt.requests[0].when,newPrint.when);
});
