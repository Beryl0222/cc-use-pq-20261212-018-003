import assert from "node:assert/strict";
import { mkdtemp,rm,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { run } from "../src/main.js";
import { early,inputs,newPrint,southern } from "./story.js";

const temp=await mkdtemp(join(tmpdir(),"reader-edition-"));
try {
  const files=inputs();
  const placements=[];
  for (const {source,bytes} of files) {
    const file=join(temp,source);
    await writeFile(file,bytes);
    placements.push({source,file});
  }
  const index=join(temp,"places.json"), order=join(temp,"order.json"), printed=join(temp,"book.json");
  await writeFile(index,JSON.stringify(placements));
  await writeFile(order,JSON.stringify([early,newPrint,southern]));
  const first=await run(["worklist",index,"1",order,"10"]);
  const second=await run(["worklist",index,"65536",order,"10"]);
  assert.deepEqual(first,second);
  const released=await run(["export",index,"3",order,"5000",printed]);
  assert.ok(released && "published" in released && released.published);
  const details=released.receipt.output.map(row=>[row.city,row.edition]);
  assert.deepEqual(details,[["CEDAR",1],["CEDAR",2],["PINE",1]]);
  await writeFile(placements[1].file,files[1].bytes.subarray(0,-2));
  const audited=await run(["audit",index,"2",printed]);
  assert.ok(audited && "missing" in audited && audited.missing.length===1);
  const recovered=await run(["receive",printed]);
  assert.ok(recovered && "proof" in recovered && "ok" in recovered && recovered.ok);
  console.log(JSON.stringify({published:details,offlineReplay:recovered.ok,missingInArchive:audited.missing[0].source,
    byteBudget:released.receipt.bytes}));
} finally {
  await rm(temp,{recursive:true,force:true});
}
