import assert from 'node:assert/strict';
const request=globalThis.fetch;
const now=Date.now(),session=new Date(now+19800000).toISOString().slice(0,10);
process.env.PORT='4145';process.env.NODE_ENV='production';
process.env.VAULT_MARKET_SNAPSHOT_URL='https://snapshot.example.invalid/feed';
process.env.VAULT_MARKET_SNAPSHOT_TOKEN='test-only-not-a-credential';
let calls=0,charts=0,marketUniverseCalls=0;
globalThis.fetch=async(input,options)=>{
 const url=new URL(input);
 if(url.hostname==='snapshot.example.invalid') {
   calls++;
   assert.equal(options.headers.Authorization,'Bearer test-only-not-a-credential');
   assert.equal(options.redirect,'error');
   return Response.json({version:1,currency:'INR',universe:'NIFTY 500',provider:'Fixture',mode:'eod',asOf:new Date(now).toISOString(),sessionDate:session,
     rows:Array.from({length:500},(_,i)=>({symbol:'EQ'+i,sessionDate:session,price:100+i,previousClose:100,volumeShares:1000+i,turnoverInr:100000+i,
       ...(i===0?{fundamentals:{asOf:session,peRatio:18,roePct:20}}:{})}))});
 }
 if(url.pathname.startsWith('/v8/finance/chart/')) charts++;
 if(url.pathname==='/api/equity-stockIndices') marketUniverseCalls++;
 return new Response('Unavailable',{status:404});
};
try {
 await import('./build/server.cjs');
 const get=path=>request('http://127.0.0.1:4145/api/market/'+path,{signal:AbortSignal.timeout(15000)}).then(r=>r.json());
 const [scan,movers,active]=await Promise.all([get('scan'),get('movers'),get('most-active')]);
 assert.equal(scan.count,500);assert.equal(scan.partial,false);assert.equal(scan.mode,'eod');assert.equal(scan.sessionDate,session);
 assert.equal(scan.source,'Fixture');assert.equal(scan.stocks[0].peRatio,18);
 assert.equal(movers.count,500);assert.equal(movers.gainers[0].symbol,'EQ499');
 assert.equal(active.byValue[0].value,100499);
 assert.equal(calls,1);assert.equal(charts,0);assert.equal(marketUniverseCalls,0);
 console.log('Authorized snapshot integration: 500 stocks, one upstream request, zero per-stock chart calls');
 process.exit(0);
} catch(e){console.error(e);process.exit(1);}
