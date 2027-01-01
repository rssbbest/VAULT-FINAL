import assert from 'node:assert/strict';
const request=globalThis.fetch;
const now=Math.floor(Date.now()/1000);
const rateLimited=process.argv[2]==='429';
process.env.PORT=rateLimited?'4144':'4143';
process.env.NODE_ENV='production';
let marketBulk=0, charts=0, active=0, peak=0;
globalThis.fetch=async input=>{
  const url=new URL(input);
  if(url.pathname==='/v7/finance/quote' && url.searchParams.get('fields')?.includes('regularMarketVolume')) {
    marketBulk++;
    return new Response('bulk unavailable',{status:rateLimited?429:401});
  }
  if(url.pathname.startsWith('/v8/finance/chart/') && decodeURIComponent(url.pathname).endsWith('.NS')) {
    charts++; active++; peak=Math.max(peak,active);
    await new Promise(r=>setTimeout(r,100)); active--;
    const symbol=decodeURIComponent(url.pathname.split('/').at(-1));
    return Response.json({chart:{result:[{
      meta:{symbol:symbol==='TCS.NS'?'WRONG.NS':symbol,regularMarketPrice:110,regularMarketTime:now,currency:'INR',regularMarketVolume:12,fiftyTwoWeekHigh:120,fiftyTwoWeekLow:80},
      timestamp:[now-86400,now],indicators:{quote:[{close:[100,110]}]}
    }]}});
  }
  return new Response('Unavailable',{status:404});
};
try {
  await import('./build/server.cjs');
  const get=path=>request('http://127.0.0.1:'+process.env.PORT+'/api/market/'+path,{signal:AbortSignal.timeout(45000)});
  const [scanRes,moversRes]=await Promise.all([get('scan'),get('movers')]);
  const scan=await scanRes.json(),movers=await moversRes.json();
  assert.equal(marketBulk,1);
  if(rateLimited) {
    assert.equal(charts,0);
    assert.equal(scanRes.status,503);
    assert.equal(movers.success,false);
  } else {
    assert.equal(scanRes.status,200);
    assert.equal(scan.source,'Yahoo fallback');
    assert.equal(scan.partial,true);
    assert.ok(scan.count>0 && scan.count<=23);
    assert.equal(scan.expected,500);
    assert.ok(scan.stocks.every(s=>s.value===null && Math.abs(s.pct-10)<1e-9 && s.symbol!=='TCS'));
    assert.equal(movers.count,scan.count);
    assert.ok(charts<=24 && peak<=4);
  }
  console.log('Provider outage scenario passed:',rateLimited?'429':'401','chart calls',charts,'peak',peak);
  process.exit(0);
} catch(e){console.error(e);process.exit(1);}
