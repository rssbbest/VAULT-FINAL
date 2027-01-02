import assert from 'node:assert/strict';
import { computeTechnicals, calendarYtdReturn, chartOverlays } from './src/utils/stockUtils.ts';
import { startDate } from './src/utils/window.ts';
const now = Date.parse('2024-03-31T10:00:00Z');
assert.equal(startDate('1mo',now),'2024-02-29');
assert.equal(startDate('1wk',now),'2024-03-25');
assert.equal(startDate('15d',now),'2024-03-17');
assert.equal(startDate('ytd',Date.parse('2024-12-31T18:30Z')),'2025-01-01');
assert.throws(()=>startDate('bad'));
const daily = Array.from({length:220},(_,i)=>({price:i+10,high:i+12,low:i+8,date:new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10),pctChange:0}));
const t = computeTechnicals({'1y':daily,max:daily.slice(0,40)});
assert.equal(t.rangeUsed,'1y');
assert.equal(t.sma20,219.5);
assert.equal(t.sma200,129.5);
assert.equal(t.atr14,4);
assert.equal(t.adx14,100);
assert.equal(t.rsi14,100);
assert.equal(computeTechnicals({max:daily}),null);
const flat = computeTechnicals({'1y':daily.map(p=>({...p,price:100,high:null,low:null}))});
assert.equal(flat.atr14,null);
assert.equal(flat.rsi14,50);
assert.equal(flat.volatilityAnnualizedPct,0);
const sample = n => computeTechnicals({'1y':daily.slice(0,n)});
assert.equal(sample(33).macd,null);
assert.equal(sample(34).macd,7);
assert.equal(sample(34).macdSignal,7);
assert.equal(sample(15).stochasticD,null);
assert.equal(sample(16).stochasticK,88.24);
assert.equal(sample(16).stochasticD,88.24);
console.log('21 market assertions passed');

import { parseCrore, flowDate, normalizeNseFlows, normalizeTrendlyneFlows } from './src/utils/institutionalFlows.ts';
assert.equal(parseCrore('1,23,456.78'),123456.78);
assert.equal(parseCrore('−4,110.60'),-4110.60);
assert.equal(parseCrore('0'),0);
for (const invalid of ['','12xyz','1,2','—',null,Infinity]) assert.equal(parseCrore(invalid),null);
assert.equal(flowDate('31-dec-2026'),'2026-12-31');
assert.equal(flowDate('31-Feb-2026'),null);
const flows = normalizeNseFlows([
  {category:'DII **',date:'31-12-2026',buyValue:'5,000.50',sellValue:'3,000.25'},
  {category:'FII/FPI *',date:'31-Dec-2026',buyValue:'4,000',sellValue:'5,500.50',netValue:'-1,500.50'},
  {category:'FII',date:'30-Dec-2026',netValue:'0'},
  {category:'unknown',date:'2027-01-01',netValue:'900'},
  {category:'DII',date:'2027-01-01',netValue:'—'}
]);
assert.deepEqual(flows,[
  {date:'2026-12-31',fii:{buy:4000,sell:5500.5,net:-1500.5},dii:{buy:5000.5,sell:3000.25,net:2000.25}},
  {date:'2026-12-30',fii:{buy:null,sell:null,net:0},dii:{buy:null,sell:null,net:null}}
]);
const fallback = normalizeTrendlyneFlows('FII were net sellers of ₹4,110.60 Cr in the cash segment on 31 Dec 2026 DII were net buyers of ₹6748.13 Cr in the cash segment on 30 Dec 2026');
assert.deepEqual(fallback,[
  {date:'2026-12-31',fii:{buy:null,sell:null,net:-4110.6},dii:{buy:null,sell:null,net:null}},
  {date:'2026-12-30',fii:{buy:null,sell:null,net:null},dii:{buy:null,sell:null,net:6748.13}}
]);
console.log('Institutional flow regression assertions passed');

const reference = Array.from({length:80},(_,i)=>{
  const price=100+(i%7)*1.7+i*.23-(i%5)*.9;
  return {date:new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10),price,high:price+1.2+(i%3)*.4,low:price-.8-(i%4)*.3,pctChange:0};
});
const actual=computeTechnicals({'1y':reference});
for (const [key,expected] of Object.entries({sma20:119.285,ema20:118.75,rsi14:49.9,macd:1.13,macdSignal:1.55,macdHistogram:-0.42,atr14:4.67,adx14:9.65,stochasticK:23.90,stochasticD:21.35,williamsR:-76.10,cci20:-33.99,bollingerUpper:126.59,bollingerLower:111.98,volatilityAnnualizedPct:62.00})) {
  assert.ok(typeof actual[key]==='number' && Math.abs(actual[key]-expected)<=0.011,key+': '+actual[key]+' vs '+expected);
}
assert.equal(computeTechnicals({'1y':reference.map((p,i)=>i===5?{...p,price:NaN}:p)}),null);
assert.equal(computeTechnicals({'1y':reference.map((p,i)=>i===79?{...p,high:p.price-1}:p)}).atr14,null);
assert.equal(chartOverlays(reference,'EMA20').get(reference.at(-5).date).ma,computeTechnicals({'1y':reference.slice(0,-4)}).ema20);
assert.equal(chartOverlays(reference,'BB20').get(reference.at(-1).date).bbUpper,actual.bollingerUpper);
assert.equal(calendarYtdReturn([{date:'2026-12-31',price:100},{date:'2027-01-01',price:110}],'2027-01-01'),10);
assert.equal(calendarYtdReturn([{date:'2027-01-01',price:110}],'2027-01-01'),null);
console.log('Independent numerical and corporate-action basis regression assertions passed');

import { normalizeScanRows, filterScanRows, nearExtremes } from './src/utils/marketScan.ts';
const scanRows=normalizeScanRows([
  {symbol:'NIFTY 500',lastPrice:100,pChange:15},
  {symbol:'M&M',lastPrice:'1,100.00',previousClose:'1,000',pChange:99,totalTradedVolume:'1,23,456',totalTradedValue:'12,34,567.89',yearHigh:1120,yearLow:800},
  {symbol:'TCS',lastPrice:100,previousClose:100,yearHigh:200,yearLow:100,totalTradedVolume:0},
  {symbol:'UNKNOWN',lastPrice:500,pChange:'—',totalTradedVolume:'',yearHigh:450,yearLow:800},
  {symbol:'TCS',lastPrice:900,pChange:90},
  {symbol:'BAD',lastPrice:0,pChange:500}
]);
assert.deepEqual(scanRows.map(r=>r.symbol),['M&M','TCS','UNKNOWN']);
assert.ok(Math.abs(scanRows[0].pct-10)<1e-9);
assert.equal(scanRows[0].volume,123456);
assert.equal(scanRows[0].value,1234567.89);
assert.equal(scanRows[1].pct,0);
assert.equal(scanRows[1].volume,0);
assert.equal(scanRows[2].pct,null);
assert.equal(scanRows[2].high52,null);
assert.equal(scanRows[2].low52,null);
assert.deepEqual(filterScanRows(scanRows,{minChange:0},'pct',false).map(r=>r.symbol),['TCS','M&M']);
assert.deepEqual(filterScanRows(scanRows,{},'pct',true).map(r=>r.symbol),['M&M','TCS','UNKNOWN']);
assert.deepEqual(filterScanRows(scanRows,{watchlist:[]},'price',true),[]);
assert.deepEqual(filterScanRows(scanRows,{near:'high'},'price',true).map(r=>r.symbol),['M&M']);
assert.deepEqual(nearExtremes(scanRows,'low').map(r=>r.symbol),['TCS']);
assert.deepEqual(nearExtremes([{price:100,high52:150}],'high'),[]);
console.log('Cross-sectional scanner normalization and ranking assertions passed');

import { validDate, sourceTimestamp, latestSession, validateAuthorizedSnapshot } from './src/utils/marketSnapshot.ts';
const snapshotNow=Date.parse('2027-01-01T11:00:00Z');
assert.equal(sourceTimestamp('01-Jan-2027 15:30:00',snapshotNow),'2027-01-01T10:00:00.000Z');
assert.equal(sourceTimestamp('2027-02-30T10:00:00Z',snapshotNow),null);
assert.equal(sourceTimestamp('2027-01-02T10:00:00Z',snapshotNow),null);
assert.equal(validDate('2027-02-29'),false);
assert.deepEqual(latestSession([{symbol:'A',quoteDate:'2026-12-31'},{symbol:'B',quoteDate:'2027-01-01'},{symbol:'C',quoteDate:'2027-01-02'},{symbol:'D'}],'2027-01-01'),{sessionDate:'2027-01-01',rows:[{symbol:'B',quoteDate:'2027-01-01'}]});
const licensedRows=Array.from({length:500},(_,i)=>({symbol:'EQ'+i,sessionDate:'2027-01-01',price:110+i,previousClose:100+i,volumeShares:1000,turnoverInr:100000}));
const dailyHistory={priceBasis:'split-adjusted-price-ex-dividends',bars:Array.from({length:220},(_,i)=>({date:new Date(Date.UTC(2027,0,1-219+i)).toISOString().slice(0,10),close:100+i}))};
licensedRows[0].dailyHistory=dailyHistory;
licensedRows[0].fundamentals={asOf:'2026-09-30',peRatio:18,roePct:20,rocePct:22,marketCapInr:1e9,debtToEquity:.5};
const providerInput={version:1,currency:'INR',universe:'NIFTY 500',provider:'Fixture',asOf:'2027-01-01T10:00:00Z',sessionDate:'2027-01-01',mode:'eod',rows:licensedRows};
const validated=validateAuthorizedSnapshot(providerInput,snapshotNow);
assert.equal(validated.count,500);
assert.equal(validated.partial,false);
assert.equal(validated.stocks[0].rsi14,100);
assert.equal(validated.stocks[0].sma200,219.5);
assert.equal(validated.stocks[0].technicalAsOf,'2027-01-01');
assert.equal(validated.stocks[0].fundamentalAsOf,'2026-09-30');
assert.equal(validated.stocks[0].value,100000);
assert.deepEqual(filterScanRows(validated.stocks,{maxPe:20,minRoe:15,minRsi:80,minRoce:20,maxDebtToEquity:1,minMarketCapInr:1e8},'peRatio',false).map(r=>r.symbol),['EQ0']);
assert.equal(filterScanRows(validated.stocks,{},'rsi14',true)[0].symbol,'EQ0');
assert.equal(validateAuthorizedSnapshot({...providerInput,mode:'live'},snapshotNow).stocks[0].technicalAsOf,'2026-12-31');
assert.equal(validateAuthorizedSnapshot({...providerInput,sessionDate:'2026-12-31'},snapshotNow),null);
const damaged=validateAuthorizedSnapshot({...providerInput,rows:[licensedRows[0],licensedRows[0],{...licensedRows[1],sessionDate:'2026-12-31'}]},snapshotNow);
assert.equal(damaged.count,1);assert.equal(damaged.partial,true);
assert.equal(validateAuthorizedSnapshot({...providerInput,rows:[{...licensedRows[0],dailyHistory:{...dailyHistory,priceBasis:'raw'},fundamentals:{asOf:'2027-01-02',peRatio:1}}]},snapshotNow).stocks[0].rsi14,undefined);
console.log('Authorized 500-stock feed, session and advanced screener assertions passed');

// Quote refresh and prior-session financial arithmetic regressions.
import {isUsableQuote,refreshedQuote,quotedSessionRow,previousSessionPivots} from './src/utils/quotePresentation.ts';
const q={symbol:'TCS',currency:'INR',success:true,ltp:111,prevClose:100,chgPct:11,quoteDate:'2024-03-04'};
const prior={date:'2024-03-01',price:100,high:110,low:90,pctChange:2};
const current={date:'2024-03-04',price:111,high:120,low:99,pctChange:11};
assert.equal(isUsableQuote(q,'TCS'),true);
assert.equal(isUsableQuote({...q,quoteDate:'2024-02-30'},'TCS'),false);
assert.equal(isUsableQuote({...q,chgPct:NaN},'TCS'),false);
assert.equal(isUsableQuote(q,'INFY'),false);
assert.equal(refreshedQuote(q,null,'TCS').refreshFailed,true);
assert.equal(refreshedQuote(q,{...q,quoteDate:'2024-03-01'},'TCS').quoteDate,'2024-03-04');
assert.equal(refreshedQuote(q,{...q,ltp:112},'TCS').refreshFailed,false);
assert.equal(refreshedQuote(undefined,null,'TCS').success,false);
assert.deepEqual(previousSessionPivots(q,[prior,current]),{date:'2024-03-01',p:100,r1:110,r2:120,s1:90,s2:80});
assert.equal(previousSessionPivots({...q,prevClose:99},[prior,current]),null);
assert.equal(previousSessionPivots(q,[{...prior,high:null},current]),null);
assert.equal(quotedSessionRow(q,[current]),null);
assert.equal(quotedSessionRow(q,[prior]).date,'2024-03-04');
assert.equal(quotedSessionRow({...q,quoteDate:'2024-02-28'},[prior]),null);
console.log('Dated quote and pivot regressions passed');

import {parseQuoteSymbols,quotePeriodReturns} from './src/utils/quotePeriodReturns.ts';
const quoteBars=[{date:'2023-03-03',price:80},{date:'2023-12-29',price:100},{date:'2024-01-02',price:110},{date:'2024-03-05',price:999}];
assert.deepEqual(quotePeriodReturns('2024-03-04',120,quoteBars),{ytdPct:20,oneYearPct:50});
assert.deepEqual(quotePeriodReturns('2024-03-04',120,quoteBars.slice(2)),{ytdPct:null,oneYearPct:null});
assert.deepEqual(quotePeriodReturns('2024-01-02',110,[{date:'2023-12-29',price:100}]),{ytdPct:10,oneYearPct:null});
assert.deepEqual(parseQuoteSymbols('tcs,M&M,TCS',false),['TCS','M&M']);
assert.equal(parseQuoteSymbols('TCS/INFY',false),null);
assert.equal(parseQuoteSymbols(['TCS'],false),null);
assert.equal(parseQuoteSymbols(Array.from({length:201},(_,i)=>'B'+i).join(','),false),null);
assert.equal(parseQuoteSymbols(Array.from({length:11},(_,i)=>'B'+i).join(','),true),null);
console.log('Quote period returns and request limit regressions passed');

import {BoundedCache,providerQueueHasRoom} from './src/utils/resourceLimits.ts';
const tiny=new BoundedCache(2,80,50);
tiny.set('a','one');tiny.set('b','two');assert.equal(tiny.get('a'),'one');tiny.set('c','three');assert.equal(tiny.get('b'),undefined);assert.equal(tiny.get('a'),'one');assert.equal(tiny.size,2);
tiny.set('a','x'.repeat(100));assert.equal(tiny.get('a'),undefined);assert.equal(tiny.size,1);
const sizeBound=new BoundedCache(10,20,20);sizeBound.set('x','x'.repeat(10));sizeBound.set('y','y'.repeat(10));assert.equal(sizeBound.size,1);assert.ok(sizeBound.serializedBytes<=20);sizeBound.delete('y');assert.equal(sizeBound.serializedBytes,0);
assert.equal(providerQueueHasRoom('high',399,100),true);assert.equal(providerQueueHasRoom('high',400,0),false);assert.equal(providerQueueHasRoom('low',400,99),true);assert.equal(providerQueueHasRoom('low',0,100),false);
console.log('Backend resource-limit assertions passed');

import { validateChatBody, ChatAdmission } from './src/utils/chatGuard.ts';
const chatBody={messages:[{role:'user',content:'Explain P/E'}]};
assert.equal(validateChatBody(chatBody).maxTokens,800);
for(const invalid of [{...chatBody,maxTokens:99999},{...chatBody,stream:'true'},{...chatBody,temperature:NaN},{messages:[{role:'tool',content:'x'}]},{messages:[{role:'user',content:' '.repeat(25000)}]}]) assert.equal(validateChatBody(invalid),null);
const admission=new ChatAdmission();
const leases=Array.from({length:4},()=>admission.acquire('client',0));
assert.ok(leases.every(Boolean));
assert.equal(admission.acquire('other',0),null);
leases.forEach(release=>release());
const fifth=admission.acquire('client',0);assert.ok(fifth);fifth();fifth();
assert.equal(admission.acquire('client',0),null);
assert.ok(admission.acquire('client',60000));
console.log('Chat guard regression assertions passed');

import { pipeChatStream } from './src/utils/chatStream.ts';
import { EventEmitter as StreamEmitter } from 'node:events';
class TestChatResponse extends StreamEmitter {
  destroyed=false; ended=false; chunks=[]; blocked=false;
  write(value){this.chunks.push(value);return !this.blocked;}
  end(){this.ended=true;}
}
const chatResponse=new TestChatResponse();
await pipeChatStream(new ReadableStream({start(c){c.enqueue(new Uint8Array([1]));c.close();}}),chatResponse,new AbortController().signal);
assert.equal(chatResponse.ended,true);
assert.equal(chatResponse.chunks.length,1);
const blockedResponse=new TestChatResponse();blockedResponse.blocked=true;
const streamAbort=new AbortController();
const blockedPipe=pipeChatStream(new ReadableStream({start(c){c.enqueue(new Uint8Array([2]));c.enqueue(new Uint8Array([3]));c.close();}}),blockedResponse,streamAbort.signal);
await new Promise(resolve=>setImmediate(resolve));
assert.equal(blockedResponse.chunks.length,1);
blockedResponse.blocked=false;blockedResponse.emit('drain');
await blockedPipe;
assert.equal(blockedResponse.chunks.length,2);
const cancelledResponse=new TestChatResponse();cancelledResponse.blocked=true;
const cancelController=new AbortController();
const cancelPipe=pipeChatStream(new ReadableStream({start(c){c.enqueue(new Uint8Array([4]));}}),cancelledResponse,cancelController.signal);
const cancellation=assert.rejects(cancelPipe);
await new Promise(resolve=>setImmediate(resolve));cancelController.abort();await cancellation;
assert.equal(cancelledResponse.ended,false);
await assert.rejects(pipeChatStream(new ReadableStream({start(c){c.error(new Error('provider failure'));}}),new TestChatResponse(),new AbortController().signal));
console.log('Chat streaming regression assertions passed');
