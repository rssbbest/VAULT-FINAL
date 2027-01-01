// Server-side bounded least-recently-used cache. Serialized bytes are a
// conservative budget proxy, not a measurement of actual Node heap usage.
export class BoundedCache<T> {
  private entries = new Map<string,{value:T;bytes:number}>();
  private bytes = 0;
  private maxEntries:number;
  private maxBytes:number;
  private maxEntryBytes:number;
  constructor(maxEntries:number,maxBytes:number,maxEntryBytes:number) {
    this.maxEntries=maxEntries; this.maxBytes=maxBytes; this.maxEntryBytes=maxEntryBytes;
  }
  get size(){return this.entries.size;}
  get serializedBytes(){return this.bytes;}
  get(key:string):T|undefined {
    const entry=this.entries.get(key);
    if(!entry)return undefined;
    this.entries.delete(key);
    this.entries.set(key,entry);
    return entry.value;
  }
  delete(key:string):boolean {
    const entry=this.entries.get(key);
    if(!entry)return false;
    this.bytes-=entry.bytes;
    return this.entries.delete(key);
  }
  set(key:string,value:T):void {
    this.delete(key);
    let bytes:number;
    try {
      const json=JSON.stringify(value);
      if(json===undefined)return;
      bytes=Buffer.byteLength(key)+Buffer.byteLength(json);
    } catch {return;}
    if(bytes>this.maxBytes || bytes>this.maxEntryBytes || this.maxEntries<1)return;
    while(this.size>=this.maxEntries || this.bytes+bytes>this.maxBytes) {
      const oldest=this.entries.keys().next();
      if(oldest.done)return;
      this.delete(oldest.value);
    }
    this.entries.set(key,{value,bytes});
    this.bytes+=bytes;
  }
}
// Independent lanes preserve capacity for foreground watchlists even when
// background requests are saturated. Active calls have their separate cap.
export function providerQueueHasRoom(priority:'high'|'low',highQueued:number,lowQueued:number):boolean {
  return priority==='high' ? highQueued<400 : lowQueued<100;
}
