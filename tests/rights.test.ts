import assert from "node:assert/strict";
import test from "node:test";
import { Selections } from "../src/library/selection.js";
import { calendar,comparePrograms,permitConflicts } from "../src/library/rights.js";
import { correctionHistory,cityReadiness,linked } from "../src/library/reconciliation.js";
import { activities,deskCalendar,sharedPrograms } from "../src/library/cities.js";
import { askForEvidence,digestByCity,exactQuotation } from "../src/editorial/bulletin.js";
import { cutoffImpact,editorialQueue } from "../src/editorial/boundaries.js";
import { appearances,changes,readiness,sceneImpact,worklist } from "../src/editorial/desk.js";
import { branch,cities,correction,early,grant,newPrint,newText,nextGrant,original,secondary,southern,state } from "../examples/story.js";

test("an excerpt may be independently accepted in two cities with its own scope",()=>{
  const index=new Selections(state());
  const primary=index.read(early), other=index.read(southern);
  assert.ok(primary.selected && other.selected);
  assert.equal(primary.selected.city,"CEDAR");
  assert.equal(other.selected.city,"PINE");
  assert.equal(primary.selected.paragraph,original.paragraph);
  assert.equal(other.selected.paragraph,branch.paragraph);
  assert.equal(primary.selected.evidence.length,3);
  assert.equal(other.selected.evidence.length,3);
  assert.equal(index.read({...southern,program:"READER"}).selected,null);
});

test("a late correction is effective at the declared instant, subject to the separate grant",()=>{
  const index=new Selections(state());
  const start=index.read({...early,asOf:99,when:105});
  const amended=index.read({...early,asOf:100,when:105});
  assert.ok(start.selected && amended.selected);
  assert.equal(start.selected.edition,1);
  assert.equal(amended.selected.edition,2);
  assert.equal(amended.selected.paragraph,newText.paragraph);
  assert.ok(amended.selected.evidence.some(row=>row.source==="AMENDED"));
  assert.equal(index.read({...newPrint,program:"CLASSROOM"}).selected,null);
  assert.equal(index.read({...early,when:190}).selected,null);
});

test("a conflicting earlier correction cannot be silently ignored by taking the last stream record",()=>{
  const variant={...correction,id:"CONTESTED",edition:3};
  const index=new Selections(state([variant]));
  const already=index.read(early);
  assert.ok(already.selected);
  const current=index.read(newPrint);
  assert.equal(current.selected,null);
  assert.match(current.issue?.cause??"",/corrections disagree/);
  assert.equal(current.issue?.evidence.filter(row=>row.source==="AMENDED" || row.source==="UPDATES").length,2);
});

test("an incomplete reference to another transcript edition holds only that correction",()=>{
  const temp={...correction,id:"LATE",replaces:2,edition:3,from:130};
  const input=state([temp]);
  const index=new Selections(input);
  assert.equal(index.read(newPrint).selected?.edition,2);
  const pending=index.read({...newPrint,asOf:140});
  assert.equal(pending.selected,null);
  assert.match(pending.issue?.cause??"",/wording is missing/);
  const origins=linked(input,20);
  assert.equal(origins.errors,1);
  assert.deepEqual(origins.findings.map(row=>row.id),["LATE"]);
});

test("an inconsistent release identifier does not grant permission without a second legitimate source",()=>{
  const another={...grant,program:"NEWS"};
  const conflict=state([another]);
  const denied=new Selections(conflict).read(early);
  assert.equal(denied.selected,null);
  assert.ok(denied.issue?.evidence.some(row=>row.source==="UPDATES"));
  const backed=state([another,{...grant,id:"REDUNDANT"}]);
  const covered=new Selections(backed).read(early);
  assert.ok(covered.selected);
  assert.equal(covered.selected.evidence.filter(row=>row.source==="RIGHTS").length,0);
  assert.equal(covered.selected.evidence.filter(row=>row.source==="UPDATES").length,1);
});

test("calendar renders boundaries for text availability, permissions, corrections and expiration",()=>{
  const result=calendar(state(),early,39,194);
  assert.deepEqual(result.intervals.map(row=>[row.from,row.to,row.edition]),
    [[39,40,null],[40,45,null],[45,90,1],[90,100,1],[100,190,2],[190,194,null]]);
  assert.equal(result.eligible,3);
  assert.equal(result.intervals[0].reason,"no excerpt was established at this observation time");
  assert.ok(result.intervals[4].proof.some(row=>row.source==="AMENDED"));
  assert.throws(()=>calendar(state(),early,55,55),/calendar ends/);
});

test("the same record may have separate programs without widening its publishing period",()=>{
  const checked=comparePrograms(state(),early,"CLASSROOM");
  assert.equal(checked.mode,"both");
  assert.ok(checked.physical>0);
  const amended=comparePrograms(state(),newPrint,"CLASSROOM");
  assert.equal(amended.mode,"first");
  assert.match(amended.after.issue?.cause??"",/permission/);
  const scope=permitConflicts(state(),"NORTH","READER",110,20);
  assert.deepEqual(scope.findings[0].editions,[1,2]);
  assert.equal(scope.findings[0].actual,2);
  assert.throws(()=>comparePrograms(state(),early,"READER"),/two distinct/);
});

test("city readiness and archive show genuine activities rather than caller selection labels",()=>{
  const base=state();
  const city=cityReadiness(base,"PINE","CLASSROOM",55,70,5);
  assert.equal(city.available,1);
  assert.equal(city.ready[0].activity,"SOUTH");
  assert.equal(cityReadiness(base,"PINE","READER",55,70,5).pending,1);
  const found=activities(base,"CEDAR",20,100);
  assert.deepEqual(found.confirmed.map(row=>row.id),["NORTH"]);
  assert.equal(found.conflicts.length,0);
  const two=activities(state([{...cities[0],city:"BIRCH"}]),"CEDAR",20,100);
  assert.equal(two.confirmed.length,0);
  assert.equal(two.conflicts.length,1);
  assert.equal(deskCalendar(base,"CEDAR",20,130).events[0].excerpts,2);
});

test("raw correction and transcript variants are visible while original text retains independent proof",()=>{
  const conflicting=state([{...original,paragraph:"另外一份合成的稿。"}]);
  const items=exactQuotation(conflicting,"NORTH","RIVER",55);
  assert.equal(items.samples,2);
  assert.equal(items.editions[0].consistent,false);
  assert.equal(items.editions[0].readings.length,2);
  const expanded=correctionHistory(conflicting,"NORTH","RIVER",10);
  assert.equal(expanded.editions[0].distinct,2);
  assert.deepEqual(expanded.changes.map(row=>[row.at,row.from,row.to]),[[100,1,2]]);
  const board=appearances(conflicting,early,20,55,4);
  assert.equal(board.materialCount,2);
  assert.equal(board.available,null);
  assert.match(board.held?.cause??"",/inconsistent/);
});

test("publication worklist and followups distinguish held excerpts and missing permissions",()=>{
  const records=[early,southern,{...newPrint,program:"CLASSROOM"}];
  const list=worklist(state(),records,2);
  assert.equal(list.readyCount,2);
  assert.equal(list.heldCount,1);
  assert.equal(list.held[0].query.program,"CLASSROOM");
  assert.match(list.held[0].reason,/permission/);
  const tasks=askForEvidence(state(),records,1);
  assert.ok(tasks.campaigns.some(row=>row.source==="AMENDED"));
  const digest=digestByCity(state(),records,1);
  assert.deepEqual(digest.cities.map(row=>row.city),["CEDAR","PINE"]);
  assert.equal(digest.unresolved.length,1);
  assert.ok(digest.cities.every(row=>row.sourceBytes>row.renderedBytes));
});

test("source impacts and before-after views preserve independent physical details",()=>{
  const pristine=state();
  const impact=sceneImpact(pristine,"AMENDED",[early,newPrint,southern]);
  assert.equal(impact.exists,true);
  assert.equal(impact.changed,1);
  assert.equal(impact.results[0].old,2);
  assert.equal(impact.results[0].next,1);
  assert.ok(impact.results[0].proof.some(row=>row.source==="AMENDED"));
  const trusted=changes(pristine,state([{...nextGrant,id:"WRONG",program:"SCENE"}]),[newPrint]);
  assert.equal(trusted.changed,0);
  const scope=sharedPrograms(pristine,"CLASSROOM","READER",125,2);
  assert.equal(scope.sharedTotal,1);
  assert.equal(scope.independentTotal,2);
});

test("new observation time cannot silently overwrite conflicting earlier release decisions",()=>{
  const cap=state();
  const query={...early,when:150};
  const first=cutoffImpact(cap,[query],110,20000);
  assert.equal(first.verified[0].old,1);
  assert.equal(first.verified[0].next,2);
  assert.equal(first.held.length,0);
  assert.ok(first.bytes>0);
  const tight=cutoffImpact(cap,[query],110,first.bytes-1);
  assert.equal(tight.verified.length,0);
  assert.equal(tight.held[0].state,"changed");
  const wanted=readiness(cap,[early,southern],20000);
  const denied=readiness(cap,[early,southern],wanted.consumed-1);
  assert.deepEqual(denied.accepted.map(row=>row.city),["CEDAR"]);
  const audit=editorialQueue(cap,["SOUTH"],"READER",55,5);
  assert.equal(audit.personal.length,1);
  assert.equal(audit.personal[0].priority,2);
});

test("references with missing activity or missing edition are separately named",()=>{
  const outside={...secondary,id:"OUTSIDE",activity:"EAST"};
  const missing={...correction,id:"NO-WORDS",replaces:7,edition:8,from:36};
  const audit=linked(state([outside,missing]),2);
  assert.equal(audit.errors,3);
  assert.equal(audit.more,1);
  const remarks=linked(state([outside,missing]),10);
  assert.ok(remarks.findings.some(row=>row.id==="OUTSIDE" && row.why.includes("activity")));
  assert.equal(remarks.findings.filter(row=>row.id==="NO-WORDS").length,2);
});
