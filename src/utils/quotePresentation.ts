import type { HistoryPoint, Quote, QuoteSuccess } from '../types';

// Source session is an exchange calendar date, not the time the browser received it.
export function isSessionDate(value: unknown): value is string {
  if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===value;
}
const positive=(v:unknown):v is number=>typeof v==='number' && Number.isFinite(v) && v>0;
export type WatchlistQuote=Quote & { refreshFailed?: boolean };
export function isUsableQuote(value: unknown, symbol: string, today = new Date(Date.now()+19800000).toISOString().slice(0,10)): value is QuoteSuccess {
  if(!value || typeof value!=='object') return false;
  const q=value as QuoteSuccess;
  return q.success===true && q.symbol===symbol && q.currency==='INR' && positive(q.ltp) && positive(q.prevClose)
    && Number.isFinite(q.chgPct) && isSessionDate(q.quoteDate) && q.quoteDate<=today;
}
export function refreshedQuote(previous: WatchlistQuote | undefined, incoming: unknown, symbol:string): WatchlistQuote {
  if(isUsableQuote(incoming,symbol) && (!previous?.success || !isSessionDate(previous.quoteDate) || incoming.quoteDate!>=previous.quoteDate)) {
    return {...incoming,refreshFailed:false};
  }
  if(isUsableQuote(previous,symbol)) return {...previous,refreshFailed:true};
  return {symbol,success:false,error:'Quote unavailable. Retrying automatically.'};
}
export function quotedSessionRow(quote:Quote|null, series:HistoryPoint[]) {
  if(!quote?.success || !isUsableQuote(quote,quote.symbol)) return null;
  const last=series.at(-1);
  // Only a later session can be appended. An equal or older session cannot
  // be presented as a new market tick or inserted over newer history.
  if(last && quote.quoteDate!<=last.date) return null;
  return {date:quote.quoteDate!,price:quote.ltp,isLive:false};
}
export function previousSessionPivots(quote:Quote|null, series:HistoryPoint[]) {
  if(!quote?.success || !isUsableQuote(quote,quote.symbol)) return null;
  const prior=series.filter(b=>isSessionDate(b.date) && b.date<quote.quoteDate!).sort((a,b)=>b.date.localeCompare(a.date))[0];
  if(!prior || !positive(prior.high) || !positive(prior.low) || !positive(prior.price) ||
     prior.low>prior.high || prior.price<prior.low || prior.price>prior.high ||
     Math.abs(prior.price-quote.prevClose)>0.02) return null;
  const h=prior.high,l=prior.low,c=prior.price,p=(h+l+c)/3;
  return {date:prior.date,p,r1:2*p-l,r2:p+h-l,s1:2*p-h,s2:p-h+l};
}
