import { sourceTimestamp, istSession } from './marketSnapshot.ts';
import { parseCrore } from './institutionalFlows.ts';

type Sector = {name:string;value:number;pct:number;date:string;timestamp:number;advances?:number;declines?:number};
const positive=(v:unknown)=>{const n=parseCrore(v);return n!==null&&n>0?n:null;};
const count=(v:unknown)=>{const n=parseCrore(v);return n!==null&&Number.isSafeInteger(n)&&n>=0?n:undefined;};
const recent=(t:number,now:number)=>Number.isFinite(t)&&t>0&&t<=now+60000&&now-t<=7*86400000;
export function normalizeNseSectors(data:any,allow:ReadonlySet<string>,now=Date.now()):Sector[] {
  const timestamp=sourceTimestamp(data?.timestamp,now);
  if(!timestamp||!recent(Date.parse(timestamp),now)||!Array.isArray(data?.data)) return [];
  const t=Date.parse(timestamp),date=istSession(t);
  const rows:Sector[]=[];const seen=new Set<string>();
  for(const row of data.data){
    if(!row||!allow.has(row.index)||seen.has(row.index)) continue;
    const value=positive(row.last),prev=positive(row.previousClose);
    if(value===null||prev===null) continue;
    const pct=(value-prev)/prev*100;
    const reported=parseCrore(row.percentChange);
    if(!Number.isFinite(pct)||(reported!==null&&Math.abs(reported-pct)>0.02)) continue;
    seen.add(row.index);
    rows.push({name:row.index.replace('NIFTY ','').replace(' INDEX',''),value,pct,date,timestamp:t/1000,advances:count(row.advances),declines:count(row.declines)});
  }
  return rows.sort((a,b)=>b.pct-a.pct);
}
export function normalizeYahooSector(name:string,symbol:string,data:any,now=Date.now()):Sector|null {
  const chart=data?.chart?.result?.[0],meta=chart?.meta;
  const t=meta?.regularMarketTime;
  if(meta?.symbol!==symbol||meta.currency!=='INR'||!['Asia/Kolkata','Asia/Calcutta'].includes(meta.exchangeTimezoneName)||typeof t!=='number'||!recent(t*1000,now)) return null;
  const value=positive(meta.regularMarketPrice);
  if(value===null||!Array.isArray(chart.timestamp)||!Array.isArray(chart.indicators?.quote?.[0]?.close)) return null;
  const date=istSession(t*1000);let prior=0,prev:number|null=null;
  for(let i=0;i<chart.timestamp.length;i++){
    const epoch=chart.timestamp[i],close=positive(chart.indicators.quote[0].close[i]);
    if(typeof epoch==='number'&&recent(epoch*1000,now)&&epoch>prior&&istSession(epoch*1000)<date&&close!==null){prior=epoch;prev=close;}
  }
  if(prev===null) return null;
  const pct=(value-prev)/prev*100;
  return Number.isFinite(pct)?{name,value,pct,date,timestamp:t}:null;
}
