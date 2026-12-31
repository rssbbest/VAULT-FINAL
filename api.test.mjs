import assert from 'node:assert/strict';
const request = globalThis.fetch;
const now = Math.floor(Date.now()/1000);
const tickers = ['M&M','TCS','INFY', ...Array.from({length:20},(_,i)=>'TEST'+i)];
process.env.PORT='4142';
process.env.NODE_ENV='production';
let pageCalls=0;
globalThis.fetch = async input => {
  const url = new URL(input);
  if (url.pathname === '/news-by-trendlyne/') pageCalls++;
  if (url.pathname === '/v7/finance/quote') {
    return Response.json({quoteResponse:{result:url.searchParams.get('symbols').split(',').map(symbol=>({
      symbol, regularMarketPrice:110, regularMarketPreviousClose:100, regularMarketTime:now
    }))}});
  }
  if (url.pathname.startsWith('/v8/finance/chart/')) {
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
  const get = path => request('http://127.0.0.1:4142/api/'+path,{signal:AbortSignal.timeout(15000)});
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
  assert.equal((await get('stocks/history?symbol=TCS&range=bad')).status,400);
  const partial = await (await get('stocks/fundamentals?symbol=TCS')).json();
  assert.equal(partial.partial,true);
  assert.equal(partial.fundamentals.week52High,125);
  assert.equal(partial.fundamentals.peRatio,null);
  assert.equal((await get('stocks/fundamentals?symbol=INFY')).status,502);
  const stream = await (await get('stocks/quote-stream?symbols='+encodeURIComponent(tickers.join(',')))).text();
  const rows = stream.split('\n').filter(x=>x.startsWith('data: {')).map(x=>JSON.parse(x.slice(6))).filter(x=>x.symbol);
  assert.deepEqual(rows.map(x=>x.symbol).sort(),[...tickers].sort());
  assert.ok(rows.every(x=>x.quote.chgPct===10));
  assert.ok(stream.includes('event: done'));
  console.log('Compiled API fixtures passed');
  process.exit(0);
} catch (error) { console.error(error); process.exit(1); }
