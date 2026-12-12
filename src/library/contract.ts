export type Activity={kind:"activity";id:string;city:string;opens:number;closes:number};
export type Excerpt={kind:"excerpt";id:string;activity:string;edition:number;time:number;paragraph:string};
export type Grant={kind:"grant";id:string;activity:string;excerpt:string;edition:number;from:number;to:number;program:string};
export type Correction={kind:"correction";id:string;activity:string;excerpt:string;edition:number;replaces:number;from:number};
export type Record=Activity|Excerpt|Grant|Correction;
const LIMIT=4_000_000_000;

export function fields(value:unknown, required:string[]) {
  if (!value || typeof value!=="object" || Array.isArray(value) || Object.keys(value).length!==required.length
      || !required.every(key=>Object.hasOwn(value,key))) throw new TypeError("unexpected transcript fields");
  return value as {[x:string]:unknown};
}

export function id(value:unknown) {
  if (typeof value!=="string" || !/^[A-Z][A-Z0-9_-]{0,39}$/.test(value)) throw new RangeError("invalid reading-series identifier");
  return value;
}

export function integer(value:unknown,a:number,b:number,subject:string) {
  if (typeof value!=="number" || !Number.isSafeInteger(value) || value<a || value>b) throw new RangeError(subject+" outside limits");
  return value;
}

function text(value:unknown,limit:number) {
  if (typeof value!=="string" || !value.trim() || value!==value.normalize("NFC")
      || Buffer.byteLength(value)>limit || /[\p{Cc}\p{Cs}]/u.test(value)) throw new RangeError("invalid excerpt text");
  return value;
}

export function record(raw:unknown):Record {
  const input=raw as null|{kind?:unknown};
  switch (input?.kind) {
    case "activity": {
      const row=fields(input,["kind","id","city","opens","closes"]);
      const opens=integer(row.opens,0,LIMIT-1,"activity begins");
      return {kind:"activity",id:id(row.id),city:id(row.city),opens,closes:integer(row.closes,opens+1,LIMIT,"activity closes")};
    }
    case "excerpt": {
      const row=fields(input,["kind","id","activity","edition","time","paragraph"]);
      return {kind:"excerpt",id:id(row.id),activity:id(row.activity),edition:integer(row.edition,1,10000,"edition"),
        time:integer(row.time,0,LIMIT,"wording time"),paragraph:text(row.paragraph,16000)};
    }
    case "grant": {
      const row=fields(input,["kind","id","activity","excerpt","edition","from","to","program"]);
      const from=integer(row.from,0,LIMIT-1,"release effective time");
      return {kind:"grant",id:id(row.id),activity:id(row.activity),excerpt:id(row.excerpt),edition:integer(row.edition,1,10000,"edition"),
        program:id(row.program),from,to:integer(row.to,from+1,LIMIT,"release expires")};
    }
    case "correction": {
      const row=fields(input,["kind","id","activity","excerpt","edition","replaces","from"]);
      const replaces=integer(row.replaces,1,9999,"superseded print");
      return {kind:"correction",id:id(row.id),activity:id(row.activity),excerpt:id(row.excerpt),replaces,
        edition:integer(row.edition,replaces+1,10000,"corrected edition"),from:integer(row.from,0,LIMIT,"effective correction")};
    }
    default: throw new RangeError("unknown transcript record kind");
  }
}
