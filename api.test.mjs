import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {quoteReturnBounds} from './src/utils/quotePeriodReturns.ts';
const request = globalThis.fetch;
const now = Math.floor(Date.now()/1000);
const tickers = ['M&M','TCS','INFY', ...Array.from({length:20},(_,i)=>'TEST'+i)];
process.env.PORT='4142';
process.env.NODE_ENV='production';
process.env.RENDER_GIT_COMMIT='1234567890abcdef1234567890abcdef12345678';
let pageCalls=0,activeCharts=0,peakCharts=0,bulkFailures=0,extraCharts=0;
const chartCalls = new Map();
globalThis.fetch = async input => {
  const url = new URL(input);
  if (url.pathname === '/api/quote-equity') {
    const symbol = url.searchParams.get('symbol');
    if (['NSEOK','NSENOPREV','NSENODATE','NSEWRONG'].includes(symbol)) {
      const date=new Date((now-86400)*1000+19800000);
      const dateStr=date.toISOString().slice(0,10);
      const stamp=dateStr.slice(8,10)+'-'+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][date.getUTCMonth()]+'-'+dateStr.slice(0,4)+' 15:30:00';
      return Response.json({info:{symbol:symbol==='NSEWRONG'?'TCS':symbol},metadata:{lastUpdateTime:symbol==='NSENODATE'?null:stamp},
        priceInfo:{lastPrice:'110.00',previousClose:symbol==='NSENOPREV'?null:'100.00'}});
    }
    if (symbol==='VALIDFUND') return Response.json({metadata:{symbol,pdSymbolPe:'24.5',pdSectorPe:'32'},
      priceInfo:{lastPrice:'1,234.50',weekHighLow:{max:'1,500.00',min:'900'}}, securityInfo:{issuedSize:'1,00,000'}});
    if (symbol==='INVALIDFUND') return Response.json({metadata:{symbol,pdSymbolPe:'',pdSectorPe:'32',industry:'IT'},
      priceInfo:{lastPrice:'',weekHighLow:{max:'100',min:'200'}},securityInfo:{issuedSize:'1,00,000'}});
    if (symbol==='WRONGFUND') return Response.json({metadata:{symbol:'TCS',pdSymbolPe:50}});
  }
  if (url.pathname === '/api/fiidiiTradeReact') return Response.json([
    {category:'FII/FPI *',date:'31-Dec-2026',buyValue:'1,234.56',sellValue:'2,345.67',netValue:'-1,111.11'},
    {category:'DII **',date:'30-Dec-2026',netValue:'500.25'}
  ]);
  if (url.pathname === '/api/equity-stockIndices') {
    return Response.json({data:[{symbol:'NIFTY 500',pChange:99},
      ...Array.from({length:13},(_,i)=>({symbol:'EQ'+i,lastPrice:100+i,pChange:i-6,totalTradedVolume:1000+i,yearHigh:i===0?100.5:200,yearLow:i===12?112:50,...(i===0?{totalTradedValue:87654}:{} )})),{symbol:'EQ0',lastPrice:200,pChange:70},{symbol:'BAD',lastPrice:'—',pChange:99}]});
  }
  if (url.pathname === '/news-by-trendlyne/') pageCalls++;
  if (url.pathname === '/v7/finance/quote') {
    if (/NSE|INRWRONG/.test(url.searchParams.get('symbols'))) return Response.json({quoteResponse:{result:[]}});
    if (url.searchParams.get('symbols').includes('LOAD')) {
      bulkFailures++;
      return new Response('unauthorized',{status:401});
    }
    return Response.json({quoteResponse:{result:url.searchParams.get('symbols').split(',').map(symbol=>({
      symbol, currency:'INR', regularMarketPrice:110, regularMarketPreviousClose:100, regularMarketTime:now
    }))}});
  }
  if (url.pathname.startsWith('/v8/finance/chart/')) {
    if (url.pathname.endsWith('/EXTRA.NS')) {
      extraCharts++;
      const meta={symbol:'EXTRA.NS',currency:'INR',regularMarketTime:now,regularMarketPrice:110};
      if(url.searchParams.has('period1')) {
        const session=new Date(now*1000+19800000).toISOString().slice(0,10);
        const {yearStart,anniversary}=quoteReturnBounds(session);
        const dates=[...new Set([yearStart,anniversary].map(d=>Math.floor(Date.parse(d+'T00:00:00Z')/1000)-86400))].sort((a,b)=>a-b);
        return Response.json({chart:{result:[{meta,timestamp:dates,indicators:{quote:[{close:dates.map(()=>100)}]}}]}});
      }
      return Response.json({chart:{result:[{meta,timestamp:[now-86400,now],indicators:{quote:[{close:[100,110]}]}}]}});
    }
    if (url.pathname.includes('/NSE')) return new Response('missing',{status:404});
    if (url.pathname.includes('/INRWRONG')) return Response.json({chart:{result:[{meta:{symbol:'TCS.NS',currency:'USD',regularMarketTime:now,regularMarketPrice:110},timestamp:[now-86400,now],indicators:{quote:[{close:[100,110]}]}}]}});
    if (url.pathname.includes('/LOAD')) {
      const ticker = url.pathname.split('/').at(-1);
      chartCalls.set(ticker,(chartCalls.get(ticker)||0)+1);
      peakCharts=Math.max(peakCharts,++activeCharts);
      await new Promise(resolve=>setTimeout(resolve,800));
      activeCharts--;
      if (ticker==='LOAD31.NS') return new Response('missing',{status:404});
      return Response.json({chart:{result:[{
        meta:{symbol:ticker,regularMarketTime:now,regularMarketPrice:110,currency:'INR'},
        timestamp:[now-86400,now],indicators:{quote:[{close:[100,110]}]}
      }]}});
    }
    if (url.pathname.endsWith('/SPLIT.NS')) return Response.json({chart:{result:[{
      meta:{symbol:'SPLIT.NS',currency:'INR'},
      timestamp:[now-2*86400,now-86400,now],
      events:{splits:{[now-86400]:{date:now-86400,numerator:2,denominator:1}}},
      indicators:{quote:[{close:[100,110,-1],open:[99,108,0],high:[102,112,0],low:[98,107,0]}]}
    }]}});
    return Response.json({chart:{result:[{
      meta:{symbol:'TCS.NS',currency:'INR',fiftyTwoWeekHigh:125,fiftyTwoWeekLow:70},
      timestamp:[now-9*86400,now-2*86400,now-86400,now],
      indicators:{quote:[{close:[70,100,null,110],high:[75,103,null,112],low:[69,97,null,105]}]}
    }]}});
  }
  if (url.hostname==='economictimes.indiatimes.com') return new Response(
    '<rss><channel><item><title>Nifty shares rise TCS TEST19</title><link>https://example.org/markets</link><pubDate>'+
    new Date((now-60)*1000).toUTCString()+'</pubDate></item></channel></rss>');
  return new Response('Unavailable',{status:503});
};
try {
  await import('./build/server.cjs');
  const get = path => request('http://127.0.0.1:4142/api/'+path,{signal:AbortSignal.timeout(35000)});
  assert.deepEqual(await (await get('health')).json(),{ok:true,release:'1234567890ab'});
  for(const route of ['news/flush-cache','market/warm']){
    for(const method of ['GET','POST']){
      const denied=await request('http://127.0.0.1:4142/api/'+route,{method,signal:AbortSignal.timeout(5000)});
      assert.equal(denied.status,404);
      assert.deepEqual(await denied.json(),{error:'Unknown endpoint'});
    }
  }
  const news = await (await get('news/top')).json();
  assert.equal(news.news.length,1);
  assert.equal(news.news[0].title,'Nifty shares rise TCS TEST19');
  const feed = await (await get('news/watchlist?symbols='+encodeURIComponent(tickers.join(',')))).json();
  assert.deepEqual(feed.articles.map(a=>a.symbol).sort(),['TCS','TEST19']);
  assert.equal(pageCalls,1);
  const hist = await (await get('stocks/history?symbol=M%26M&range=1wk')).json();
  assert.deepEqual(hist.series.map(b=>b.price),[100,110]);
  assert.equal(hist.series[1].pctChange,10);
  assert.equal(hist.series[1].open,null);
  const split = await (await get('stocks/history?symbol=SPLIT&range=1wk')).json();
  assert.deepEqual(split.series.map(b=>b.price),[100,110]);
  assert.deepEqual(split.series.map(b=>b.open),[99,108]);
  assert.equal(split.series[1].pctChange,10);
  assert.equal(split.priceBasis,'split-adjusted-price-ex-dividends');
  assert.equal((await get('stocks/history?symbol=TCS&range=bad')).status,400);
  const partial = await (await get('stocks/fundamentals?symbol=TCS')).json();
  assert.equal(partial.partial,true);
  assert.equal(partial.fundamentals.week52High,125);
  assert.equal(partial.fundamentals.peRatio,null);
  assert.equal((await get('stocks/fundamentals?symbol=INFY')).status,502);
  const validFund = await (await get('stocks/fundamentals?symbol=VALIDFUND')).json();
  assert.equal(validFund.source,'nse');
  assert.equal(validFund.partial,true);
  assert.equal(validFund.fundamentals.marketCap,123450000);
  assert.equal(validFund.fundamentals.peRatio,24.5);
  assert.equal(validFund.fundamentals.week52High,1500);
  assert.equal(validFund.fundamentals.eps,null);
  assert.equal((await get('stocks/fundamentals?symbol=INVALIDFUND')).status,502);
  assert.equal((await get('stocks/fundamentals?symbol=WRONGFUND')).status,502);
  assert.equal((await get('stocks/fundamentals?symbol=INVALID%2FTEST')).status,400);
  for (const path of ['stocks/quote','stocks/quote-stream']) {
    assert.equal((await get(path+'?symbols=TCS%2FINFY')).status,400);
    assert.equal((await get(path+'?symbols='+Array.from({length:201},(_,i)=>'B'+i).join(','))).status,400);
    assert.equal((await get(path+'?includeExtras=true&symbols='+Array.from({length:11},(_,i)=>'B'+i).join(','))).status,400);
  }
  const dup = await (await get('stocks/quote?symbols=tcs,TCS')).json();
  assert.deepEqual(Object.keys(dup.quotes),['TCS']);
  const stream = await (await get('stocks/quote-stream?symbols='+encodeURIComponent(tickers.join(',')))).text();
  const rows = stream.split('\n').filter(x=>x.startsWith('data: {')).map(x=>JSON.parse(x.slice(6))).filter(x=>x.symbol);
  assert.deepEqual(rows.map(x=>x.symbol).sort(),[...tickers].sort());
  assert.ok(rows.every(x=>x.quote.chgPct===10));
  assert.ok(stream.includes('event: done'));
  const basicExtra=await (await get('stocks/quote?symbols=EXTRA')).json();
  assert.equal(basicExtra.quotes.EXTRA.ytdPct,null);
  const enriched=await (await get('stocks/quote?symbols=EXTRA&includeExtras=true')).json();
  assert.equal(enriched.quotes.EXTRA.ytdPct,10);
  assert.equal(enriched.quotes.EXTRA.oneYearPct,10);
  assert.equal(extraCharts,2);
  const enrichedAgain=await (await get('stocks/quote?symbols=EXTRA&includeExtras=true')).json();
  assert.equal(enrichedAgain.quotes.EXTRA.ytdPct,10);
  assert.equal(extraCharts,2);
  const enrichedStream=await (await get('stocks/quote-stream?symbols=EXTRA&includeExtras=true')).text();
  assert.ok(enrichedStream.includes('"ytdPct":10'));
  assert.equal(extraCharts,2);
  const invalidQuotes = await (await get('stocks/quote?symbols=NSEOK,NSENOPREV,NSENODATE,NSEWRONG,INRWRONG')).json();
  assert.equal(invalidQuotes.quotes.NSEOK.success,true);
  assert.equal(invalidQuotes.quotes.NSEOK.chgPct,10);
  assert.equal(invalidQuotes.quotes.NSEOK.quoteDate,new Date((now-86400)*1000+19800000).toISOString().slice(0,10));
  for (const symbol of ['NSENOPREV','NSENODATE','NSEWRONG','INRWRONG']) assert.equal(invalidQuotes.quotes[symbol].success,false,symbol);
  const flow = await (await get('market/fii-dii')).json();
  assert.equal(flow.source,'nse');
  assert.equal(flow.latest.date,'2026-12-31');
  assert.deepEqual(flow.latest.fii,{buy:1234.56,sell:2345.67,net:-1111.11});
  assert.deepEqual(flow.latest.dii,{buy:null,sell:null,net:null});
  assert.equal(flow.history[1].dii.net,500.25);
  const movers = await (await get('market/movers')).json();
  assert.deepEqual(movers.gainers.map(x=>x.pct),[6,5,4,3,2,1]);
  assert.deepEqual(movers.losers.map(x=>x.pct),[-6,-5,-4,-3,-2,-1]);
  const scan = await (await get('market/scan')).json();
  assert.equal(scan.universe,'NIFTY 500');
  assert.equal(scan.expected,500);
  assert.equal(scan.partial,true);
  assert.equal(scan.count,13);
  assert.equal(scan.stocks.find(r=>r.symbol==='EQ0').value,87654);
  assert.equal(scan.stocks.find(r=>r.symbol==='EQ1').value,null);
  assert.equal(movers.count,13);
  const active = await (await get('market/most-active')).json();
  assert.deepEqual(active.byValue.map(r=>r.symbol),['EQ0']);
  const near = await (await get('market/52week')).json();
  assert.deepEqual(near.highs.map(r=>r.symbol),['EQ0']);
  assert.deepEqual(near.lows.map(r=>r.symbol),['EQ12']);
  const large = Array.from({length:65},(_,i)=>'LOAD'+i);
  const query = '?symbols='+encodeURIComponent(large.join(','));
  const [events,json] = await Promise.all([
    get('stocks/quote-stream'+query).then(r=>r.text()),
    get('stocks/quote'+query).then(r=>r.json())
  ]);
  const received = events.split('\n').filter(x=>x.startsWith('data: {')).map(x=>JSON.parse(x.slice(6))).filter(x=>x.symbol);
  assert.equal(received.length,65);
  assert.equal(new Set(received.map(r=>r.symbol)).size,65);
  assert.ok(events.includes('event: done'));
  for (const {symbol,quote} of received) {
    assert.equal(quote.success,symbol!=='LOAD31');
    assert.equal(json.quotes[symbol].success,quote.success);
    assert.equal(chartCalls.get(symbol+'.NS'),1);
  }
  assert.ok(peakCharts<=6 && peakCharts>1);
  assert.ok(bulkFailures>0 && bulkFailures<=3);
  console.log('Compiled API fixtures passed. Peak chart requests:',peakCharts);
  for (const mode of ['401','429']) {
    const result=spawnSync(process.execPath,['fallback.test.mjs',mode],{stdio:'inherit',timeout:60000});
    assert.equal(result.status,0,'provider outage '+mode);
  }
  const fullFeed=spawnSync(process.execPath,['authorized.test.mjs'],{stdio:'inherit',timeout:30000});
  assert.equal(fullFeed.status,0,'authorized snapshot integration');
  process.exit(0);
} catch (error) { console.error(error); process.exit(1); }
