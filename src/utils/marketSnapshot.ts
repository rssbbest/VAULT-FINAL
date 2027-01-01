import { normalizeScanRows, type ScanRow } from './marketScan.ts';
import { computeTechnicals } from './stockUtils.ts';
export type MarketMode='live'|'delayed'|'eod'|'unknown';
export interface ValidatedSnapshot { provider:string; universe:'NIFTY 500'; marketAsOf:string; sessionDate:string; mode:MarketMode; stocks:ScanRow[]; count:number; expected:500; partial:boolean; }
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
export function validDate(v:unknown):v is string {
  return typeof v==='string'&&datePattern.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
}
export function istSession(timestamp:number):string { return new Date(timestamp+19800000).toISOString().slice(0,10); }
export function sourceTimestamp(value:unknown,now=Date.now()):string|null {
  if(typeof value!=='string') return null;
  // Accept only explicit timezone ISO timestamps or NSE's documented IST clock form.
  let t=NaN;
  if(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&validDate(value.slice(0,10))) t=Date.parse(value);
  else {
    const match=value.trim().match(/^(\d{2})-([A-Za-z]{3})-(\d{4})[ T](\d{2}):(\d{2}):(\d{2})$/);
    if(match) {
      const month=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(match[2].toLowerCase())+1;
      const day=match[3]+'-'+String(month).padStart(2,'0')+'-'+match[1];
      if(month&&validDate(day)) t=Date.parse(day+'T'+match[4]+':'+match[5]+':'+match[6]+'+05:30');
    }
  }
  return Number.isFinite(t)&&t<=now+60000 ? new Date(t).toISOString():null;
}
export function latestSession<T extends {quoteDate?:string|null}>(rows:T[],today:string) {
  const valid=rows.filter(r=>validDate(r.quoteDate)&&r.quoteDate<=today);
  const sessionDate=valid.map(r=>r.quoteDate as string).sort().at(-1)??null;
  return {sessionDate,rows:sessionDate===null?[]:valid.filter(r=>r.quoteDate===sessionDate)};
}
const finite=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)?v:null;
const positive=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>0?v:null;
function readFundamentals(raw:unknown,session:string):Partial<ScanRow> {
  if(!raw||typeof raw!=='object') return {};
  const f=raw as Record<string,unknown>;
  if(!validDate(f.asOf)||f.asOf>session||Date.parse(session)-Date.parse(f.asOf)>550*86400000) return {};
  return {fundamentalAsOf:f.asOf,peRatio:finite(f.peRatio),roePct:finite(f.roePct),rocePct:finite(f.rocePct),marketCapInr:positive(f.marketCapInr),debtToEquity:finite(f.debtToEquity)};
}
function readTechnicals(raw:unknown,session:string,mode:MarketMode):Partial<ScanRow> {
  if(!raw||typeof raw!=='object') return {};
  const h=raw as {priceBasis?:unknown;bars?:unknown};
  if(h.priceBasis!=='split-adjusted-price-ex-dividends'||!Array.isArray(h.bars)||h.bars.length<15||h.bars.length>550) return {};
  const rows=h.bars;
  if(rows.some((b,i)=>!b||!validDate(b.date)||b.date>session||positive(b.close)===null||(i>0&&b.date<=rows[i-1].date))) return {};
  const completed=mode==='eod'?rows:rows.filter(b=>b.date<session);
  const last=completed.at(-1);
  if(!last||Date.parse(session)-Date.parse(last.date)>7*86400000) return {};
  const t=computeTechnicals({'1y':completed.map(b=>({date:b.date,price:b.close,high:positive(b.high),low:positive(b.low),pctChange:0}))});
  if(!t) return {};
  return {technicalAsOf:last.date,rsi14:t.rsi14,sma50:t.sma50,sma200:t.sma200,macd:t.macd};
}
/** Accept a licensed/owner-authorized provider's documented snapshot only. No fake metrics. */
export function validateAuthorizedSnapshot(data:unknown,now=Date.now()):ValidatedSnapshot|null {
  if(!data||typeof data!=='object') return null;
  const d=data as Record<string,any>;
  const asOf=sourceTimestamp(d.asOf,now);
  if(d.version!==1||d.currency!=='INR'||d.universe!=='NIFTY 500'||!asOf||
    !validDate(d.sessionDate)||istSession(Date.parse(asOf))!==d.sessionDate||
    now-Date.parse(asOf)>7*86400000||!['live','delayed','eod'].includes(d.mode)||
    typeof d.provider!=='string'||d.provider.trim().length<1||d.provider.length>60||
    !Array.isArray(d.rows)||d.rows.length<1||d.rows.length>550) return null;
  const seen=new Set<string>();const stocks:ScanRow[]=[];
  for(const row of d.rows) {
    if(!row||typeof row.symbol!=='string'||row.sessionDate!==d.sessionDate||seen.has(row.symbol)||positive(row.price)===null||positive(row.previousClose)===null) continue;
    const stock=normalizeScanRows([{symbol:row.symbol,meta:{companyName:row.name},lastPrice:row.price,previousClose:row.previousClose,
      totalTradedVolume:row.volumeShares,totalTradedValue:row.turnoverInr,yearHigh:row.high52,yearLow:row.low52}])[0];
    if(!stock||seen.has(stock.symbol)) continue;
    seen.add(stock.symbol);
    stocks.push({...stock,quoteSession:d.sessionDate,...readTechnicals(row.dailyHistory,d.sessionDate,d.mode),...readFundamentals(row.fundamentals,d.sessionDate)});
  }
  if(!stocks.length) return null;
  return {provider:d.provider.trim(),universe:d.universe,marketAsOf:asOf,sessionDate:d.sessionDate,mode:d.mode,stocks,count:stocks.length,expected:500,partial:stocks.length!==500};
}
