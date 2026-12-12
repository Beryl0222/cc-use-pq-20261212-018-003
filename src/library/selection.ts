import { id,integer, type Activity,type Excerpt,type Grant,type Correction,type Record } from "./contract.js";
import type { Evidence, Snapshot } from "../transcript/intake.js";

type Known<T>={record:T;evidence:Evidence[]};
type Need={activity:string;excerpt:string;program:string;asOf:number;when:number};
type Issue={cause:string;evidence:Evidence[]};
type Eligible={activity:string;city:string;excerpt:string;edition:number;program:string;paragraph:string;evidence:Evidence[]};

export function unique(source:Iterable<Evidence>) {
  const known=new Map<string,Evidence>();
  for (const row of source) known.set([row.source,row.from,row.to,row.digest].join(":"),row);
  return [...known.values()].sort((a,b)=>a.source.localeCompare(b.source,"en")||a.from-b.from||a.to-b.to);
}
function kept<T>(arr:Known<T>[]) {
  const ledger=new Map<string,Known<T>>();
  for (const {record,evidence} of arr) {
    const mark=JSON.stringify(record);
    const current=ledger.get(mark)??{record,evidence:[]};
    current.evidence.push(...evidence);
    ledger.set(mark,current);
  }
  return [...ledger.values()].map(row=>({...row,evidence:unique(row.evidence)}));
}

export class Selections {
  private readonly activities=new Map<string,Known<Activity>[]>();
  private readonly fragments=new Map<string,Known<Excerpt>[]>();
  private readonly permits=new Map<string,Known<Grant>[]>();
  private readonly edits=new Map<string,Known<Correction>[]>();

  constructor(snapshot:Snapshot) {
    function add<T extends Record>(index:Map<string,Known<T>[]>, key:string,record:T,evidence:Evidence) {
      const all=index.get(key)??[];
      all.push({record,evidence:[evidence]});
      index.set(key,all);
    }
    for (const {record,proof} of snapshot.rows) {
      if (record.kind==="activity") add(this.activities,record.id,record,proof);
      else if (record.kind==="excerpt") add(this.fragments,record.activity+":"+record.id,record,proof);
      else if (record.kind==="grant") add(this.permits,record.activity+":"+record.excerpt,record,proof);
      else add(this.edits,record.activity+":"+record.excerpt,record,proof);
    }
  }

  read(key:Need):{selected:Eligible|null;issue:Issue|null} {
    const activity=id(key.activity), excerpt=id(key.excerpt), program=id(key.program);
    const asOf=integer(key.asOf,0,4_000_000_000,"cutoff");
    const when=integer(key.when,asOf,4_000_000_000,"publication time");
    const identifier=activity+":"+excerpt;
    const found=kept(this.activities.get(activity)??[]);
    const proof:Evidence[]=[];
    const hold=(cause:string)=>({selected:null,issue:{cause,evidence:unique(proof)}});
    if (found.length!==1) {
      for (const row of found) proof.push(...row.evidence);
      return hold("reading activity not independently identified");
    }
    const event=found[0];
    proof.push(...event.evidence);
    const copies=kept((this.fragments.get(identifier)??[]).filter(({record:x})=>x.time<=asOf && x.time>=event.record.opens && x.time<event.record.closes));
    if (!copies.length) return hold("no excerpt was established at this observation time");
    const editions=[...new Set(copies.map(row=>row.record.edition))].sort((a,b)=>a-b);
    let edition=editions[0];
    for (const copy of copies.filter(row=>row.record.edition===edition)) {
      for (const source of copy.evidence) proof.push(source);
    }
    const changes=new Map<number,Known<Correction>[]>();
    for (const edit of kept((this.edits.get(identifier)??[]).filter(({record:x})=>x.from<=asOf))) {
      const list=changes.get(edit.record.replaces)??[];
      list.push(edit);
      changes.set(edit.record.replaces,list);
    }
    while (true) {
      const applicable=changes.get(edition)??[];
      if (!applicable.length) break;
      const outcomes=new Set(applicable.map(row=>row.record.edition));
      for (const row of applicable) proof.push(...row.evidence);
      if (outcomes.size!==1) return hold("corrections disagree about the replacement");
      edition=applicable[0].record.edition;
    }
    const published=copies.filter(row=>row.record.edition===edition);
    for (const row of published) proof.push(...row.evidence);
    if (published.length!==1) return hold("selected wording is missing or inconsistent");
    const declarations=new Map<string,Known<Grant>[]>();
    for (const permit of (this.permits.get(identifier)??[]).filter(({record:x})=>x.from<=asOf)) {
      const list=declarations.get(permit.record.id)??[];
      list.push(permit);
      declarations.set(permit.record.id,list);
    }
    const verified=[];
    const conflicts=[];
    for (const copies of declarations.values()) {
      const known=kept(copies);
      const matches=known.filter(({record:x})=>x.edition===edition && x.program===program && when<x.to);
      if (!matches.length) continue;
      if (known.length===1) verified.push(known[0]);
      else for (const item of known) conflicts.push(...item.evidence);
    }
    if (!verified.length) {
      for (const range of conflicts) proof.push(range);
      return hold("no permission covers this edition at the publication time");
    }
    for (const row of verified) proof.push(...row.evidence);
    return {issue:null,selected:{activity,city:event.record.city,excerpt,edition,program,
      paragraph:published[0].record.paragraph,evidence:unique(proof)}};
  }
}
