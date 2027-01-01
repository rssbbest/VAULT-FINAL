import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Filter, Loader2, RefreshCw } from 'lucide-react';
import { filterScanRows, type ScanRow, type ScanSort } from '../utils/marketScan';
interface ScanPayload { success:true; source:string; universe:string; expected:number|null; count:number; partial:boolean; fetchedAt:string; stocks:ScanRow[] }
const PAGE=25;
const number=(value:number|null, digits=2) => value===null ? '—' : value.toLocaleString('en-IN',{maximumFractionDigits:digits});
const field='w-full rounded-lg border rule-line bg-[var(--color-paper)] px-3 py-2 text-xs text-[var(--color-ink)]';
const options: {key:ScanSort;label:string}[] = [
  {key:'symbol',label:'Symbol'},{key:'price',label:'Price (₹)'},{key:'pct',label:'1D change (%)'},
  {key:'volume',label:'Volume (shares)'},{key:'value',label:'Turnover (₹ Cr)'},
  {key:'distanceHighPct',label:'From 52W high (%)'},{key:'distanceLowPct',label:'From 52W low (%)'}
];
export default function MarketScanner({watchlist,onSelect}:{watchlist:string[];onSelect:(symbol:string)=>void}) {
  const [payload,setPayload]=useState<ScanPayload|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const [query,setQuery]=useState('');
  const [minPrice,setMinPrice]=useState('');
  const [maxPrice,setMaxPrice]=useState('');
  const [minVolume,setMinVolume]=useState('');
  const [minChange,setMinChange]=useState('');
  const [maxChange,setMaxChange]=useState('');
  const [near,setNear]=useState<''|'high'|'low'>('');
  const [onlyWatch,setOnlyWatch]=useState(false);
  const [sort,setSort]=useState<ScanSort>('pct');
  const [descending,setDescending]=useState(true);
  const [page,setPage]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true); setError('');
    (async()=>{
      try {
        const r=await fetch('/api/market/scan',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(40000)])});
        const data=await r.json();
        if (!r.ok || !data.success || !Array.isArray(data.stocks)) throw new Error(data.error || 'Market universe is temporarily unavailable.');
        if (!controller.signal.aborted) setPayload(data);
      } catch(e) {if(!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Unable to load the scanner.');}
      finally {if(!controller.signal.aborted) setLoading(false);}
    })();
    return ()=>controller.abort();
  },[refresh]);
  const parse=(s:string)=>s.trim()!=='' && Number.isFinite(Number(s)) ? Number(s):undefined;
  const invalid=(minPrice!==''&&maxPrice!==''&&Number(minPrice)>Number(maxPrice)) || (minChange!==''&&maxChange!==''&&Number(minChange)>Number(maxChange));
  const rows=useMemo(()=>invalid ? [] : filterScanRows(payload?.stocks || [],{
    query,minPrice:parse(minPrice),maxPrice:parse(maxPrice),minVolume:parse(minVolume),
    minChange:parse(minChange),maxChange:parse(maxChange),near:near || undefined,watchlist:onlyWatch?watchlist:undefined
  },sort,descending),[payload,query,minPrice,maxPrice,minVolume,minChange,maxChange,near,onlyWatch,watchlist,sort,descending,invalid]);
  useEffect(()=>setPage(0),[query,minPrice,maxPrice,minVolume,minChange,maxChange,near,onlyWatch,sort,descending]);
  const pages=Math.max(1,Math.ceil(rows.length/PAGE));
  const current=Math.min(page,pages-1);
  const selectSort=(key:ScanSort)=>{if(sort===key) setDescending(!descending);else {setSort(key);setDescending(!['symbol','distanceHighPct','distanceLowPct'].includes(key));}};
  return <section className="rounded-xl border rule-line bg-[var(--color-paper-raised)] p-4 space-y-4" aria-label="NSE market scanner">
    <div className="flex flex-wrap gap-2 items-center justify-between">
      <div><h4 className="font-display font-bold text-[var(--color-ink)] flex items-center gap-2"><Filter className="w-4 h-4"/> Market scanner</h4>
        {payload && <p className="text-xs text-[var(--color-ink-soft)] font-tape mt-1">{payload.source} · {payload.universe} · {payload.count}{payload.expected ? '/'+payload.expected : ''} stocks returned{payload.partial?' · partial coverage':''} · fetched {new Date(payload.fetchedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>}
      </div>
      <button type="button" onClick={()=>setRefresh(v=>v+1)} disabled={loading} className="flex items-center gap-1 border rule-line rounded-lg px-3 py-2 text-xs disabled:opacity-50"><RefreshCw className={'w-3.5 h-3.5 '+(loading?'animate-spin':'')}/> Refresh</button>
    </div>
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      <label className="text-xs text-[var(--color-ink-soft)]">Company or symbol<input className={field} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search stocks"/></label>
      <label className="text-xs text-[var(--color-ink-soft)]">Min price (₹)<input className={field} type="number" min="0" value={minPrice} onChange={e=>setMinPrice(e.target.value)} placeholder="Any"/></label>
      <label className="text-xs text-[var(--color-ink-soft)]">Max price (₹)<input className={field} type="number" min="0" value={maxPrice} onChange={e=>setMaxPrice(e.target.value)} placeholder="Any"/></label>
      <label className="text-xs text-[var(--color-ink-soft)]">Min volume (shares)<input className={field} type="number" min="0" value={minVolume} onChange={e=>setMinVolume(e.target.value)} placeholder="Any"/></label>
      <label className="text-xs text-[var(--color-ink-soft)]">Min 1D change (%)<input className={field} type="number" step="any" value={minChange} onChange={e=>setMinChange(e.target.value)} placeholder="Any"/></label>
      <label className="text-xs text-[var(--color-ink-soft)]">Max 1D change (%)<input className={field} type="number" step="any" value={maxChange} onChange={e=>setMaxChange(e.target.value)} placeholder="Any"/></label>
      <label className="text-xs text-[var(--color-ink-soft)]">52-week proximity<select className={field} value={near} onChange={e=>setNear(e.target.value as typeof near)}><option value="">Any</option><option value="high">Within 2% of high</option><option value="low">Within 2% of low</option></select></label>
      <label className="flex items-center gap-2 text-xs text-[var(--color-ink-soft)]"><input type="checkbox" checked={onlyWatch} onChange={e=>setOnlyWatch(e.target.checked)}/> Watchlist only</label>
    </div>
    <div className="flex flex-wrap justify-between items-center gap-2 text-xs text-[var(--color-ink-soft)]">
      <span>{payload ? rows.length+' matching stocks':loading?'Loading NSE universe…':'No snapshot available'}</span>
      <button className="underline" onClick={()=>{setQuery('');setMinPrice('');setMaxPrice('');setMinVolume('');setMinChange('');setMaxChange('');setNear('');setOnlyWatch(false);}}>Clear filters</button>
    </div>
    {error && <p role="alert" className="text-xs text-[var(--color-brick)]">{error}{payload?' Showing the previously fetched snapshot.':''}</p>}
    {invalid && <p role="alert" className="text-xs text-[var(--color-brick)]">Minimum must not exceed maximum.</p>}
    {loading&&!payload ? <div className="flex items-center justify-center py-10 gap-2 text-xs"><Loader2 className="w-4 h-4 animate-spin"/>Loading snapshot</div> : payload && <>
      <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-xs font-tape tabular-nums">
        <thead><tr className="border-b rule-line text-[var(--color-ink-soft)]">
          {options.map(o=><th key={o.key} scope="col" aria-sort={sort===o.key?(descending?'descending':'ascending'):'none'} className={o.key==='symbol'?'text-left p-2':'text-right p-2'}><button onClick={()=>selectSort(o.key)}>{o.label}{sort===o.key?(descending?' ↓':' ↑'):''}</button></th>)}
        </tr></thead>
        <tbody>{rows.slice(current*PAGE,(current+1)*PAGE).map(row=><tr key={row.symbol} className="border-b rule-line hover:bg-[var(--color-paper)]">
          <td className="p-2"><button onClick={()=>onSelect(row.symbol)} className="font-bold text-left text-[var(--color-ink)] underline decoration-dotted">{row.symbol}</button><p className="text-[10px] text-[var(--color-ink-soft)] max-w-36 truncate" title={row.name}>{row.name}</p></td>
          <td className="p-2 text-right">{number(row.price)}</td><td className="p-2 text-right" style={{color:row.pct===null?undefined:row.pct>=0?'var(--color-ledger-green)':'var(--color-brick)'}}>{row.pct===null?'—':(row.pct>0?'+':'')+number(row.pct)+'%'}</td>
          <td className="p-2 text-right">{number(row.volume,0)}</td><td className="p-2 text-right">{number(row.value===null?null:row.value/1e7)}</td>
          <td className="p-2 text-right">{number(row.distanceHighPct)}</td><td className="p-2 text-right">{number(row.distanceLowPct)}</td>
        </tr>)}</tbody>
      </table>
      </div>
      {!rows.length && <p className="text-center text-xs py-4 text-[var(--color-ink-soft)]">No stocks match these filters.</p>}
      <div className="flex items-center justify-end gap-3 text-xs">
        <button aria-label="Previous page" disabled={current===0} onClick={()=>setPage(current-1)} className="p-1 disabled:opacity-30"><ChevronLeft className="w-4 h-4"/></button>
        <span>Page {current+1} of {pages}</span>
        <button aria-label="Next page" disabled={current+1>=pages} onClick={()=>setPage(current+1)} className="p-1 disabled:opacity-30"><ChevronRight className="w-4 h-4"/></button>
      </div>
      <p className="text-[10px] text-[var(--color-ink-soft)]">Provider snapshot; fetch time is not trade time. Missing metrics are not estimated. Only returned constituents are screened.</p>
    </>}
  </section>;
}
