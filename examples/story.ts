import { transcript } from "../src/transcript/frames.js";
import { ingest, type Evidence } from "../src/transcript/intake.js";
import type { Activity,Correction,Excerpt,Grant,Record } from "../src/library/contract.js";

export const cities:Activity[]=[
  {kind:"activity",id:"NORTH",city:"CEDAR",opens:20,closes:220},
  {kind:"activity",id:"SOUTH",city:"PINE",opens:20,closes:220},
];
export const original:Excerpt={kind:"excerpt",id:"RIVER",activity:"NORTH",edition:1,time:40,paragraph:"当春潮回到河口，灯塔重新亮起来。"};
export const newText:Excerpt={...original,edition:2,time:90,paragraph:"春潮到达河口以前，旧灯塔仍亮着。"};
export const branch:Excerpt={...original,activity:"SOUTH",paragraph:"合成段落，记录小镇读书会结束。"};
export const correction:Correction={kind:"correction",id:"EDIT",activity:"NORTH",excerpt:"RIVER",edition:2,replaces:1,from:100};
export const grant:Grant={kind:"grant",id:"RELEASE-A",activity:"NORTH",excerpt:"RIVER",program:"READER",edition:1,from:45,to:190};
export const nextGrant:Grant={...grant,id:"RELEASE-B",edition:2,from:100,to:190};
export const secondary:Grant={...grant,id:"RELEASE-C",activity:"SOUTH",program:"CLASSROOM"};
export const extraProgram:Grant={...grant,id:"RELEASE-D",program:"CLASSROOM"};

export function inputs(extra:Record[]=[]) {
  const prepared=[
    {source:"PLACES",bytes:transcript(cities)},
    {source:"WORDS",bytes:transcript([original,branch,newText])},
    {source:"RIGHTS",bytes:transcript([grant,secondary,nextGrant,extraProgram])},
    {source:"AMENDED",bytes:transcript([correction])},
  ];
  return extra.length ? [...prepared,{source:"UPDATES",bytes:transcript(extra)}] : prepared;
}
export const early={activity:"NORTH",excerpt:"RIVER",program:"READER",asOf:55,when:70};
export const newPrint={...early,asOf:120,when:140};
export const southern={...early,activity:"SOUTH",program:"CLASSROOM"};

export function state(extra:Record[]=[],block=64) { return ingest(inputs(extra),block); }
export function memory(complete:{source:string;bytes:Buffer}[]) {
  return async (proof:Evidence)=>{
    const file=complete.find(row=>row.source===proof.source);
    return file && proof.to<=file.bytes.length ? file.bytes.subarray(proof.from,proof.to) : null;
  };
}
