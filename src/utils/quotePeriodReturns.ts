import { startDate } from './window.ts';
import { isSessionDate } from './quotePresentation.ts';

const dayMs=86400000;
export function quoteReturnBounds(session: string) {
  const quoteTime=Date.parse(session+'T00:00:00Z');
  const yearStart=session.slice(0,4)+'-01-01';
  const anniversary=startDate('1y', quoteTime);
  const first=anniversary<yearStart?anniversary:yearStart;
  return {yearStart,anniversary,period1:Math.floor((Date.parse(first+'T00:00:00Z')-14*dayMs-19800000)/1000),
    period2:Math.floor((quoteTime+dayMs-19800000)/1000)};
}

// Split-adjusted price returns (not total returns). Anchor strictly before
// Jan 1, and on or before the trailing anniversary, never after it.
export function quotePeriodReturns(session: string, price: number, bars: {date:string;price:number}[]) {
  const missing={ytdPct:null,oneYearPct:null};
  if(!isSessionDate(session) || !Number.isFinite(price) || price<=0) return missing;
  const {yearStart,anniversary}=quoteReturnBounds(session);
  const sorted=bars.filter(b=>isSessionDate(b.date) && b.date<session && Number.isFinite(b.price) && b.price>0).sort((a,b)=>b.date.localeCompare(a.date));
  const calc=(cutoff:string,strict:boolean):number|null=>{
    const item=sorted.find(b=>strict?b.date<cutoff:b.date<=cutoff);
    if(!item || Date.parse(cutoff)-Date.parse(item.date)>10*dayMs) return null;
    return Number(((price/item.price-1)*100).toFixed(2));
  };
  return {ytdPct:calc(yearStart,true),oneYearPct:calc(anniversary,false)};
}

export function parseQuoteSymbols(value:unknown, extras:boolean):string[]|null {
  if(value===undefined || value==='') return [];
  if(typeof value!=='string' || value.length>8192) return null;
  const raw=value.split(',').map(x=>x.trim().toUpperCase());
  if(raw.some(x=>!(/^[A-Z0-9&._-]{1,32}$/).test(x))) return null;
  const symbols=[...new Set(raw)];
  return symbols.length<=(extras?10:200)?symbols:null;
}
