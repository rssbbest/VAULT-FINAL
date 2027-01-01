import assert from 'node:assert/strict';
import { computeTechnicals } from './src/utils/stockUtils.ts';
import { startDate } from './src/utils/window.ts';
const now = Date.parse('2024-03-31T10:00:00Z');
assert.equal(startDate('1mo',now),'2024-02-29');
assert.equal(startDate('1wk',now),'2024-03-25');
assert.equal(startDate('15d',now),'2024-03-17');
assert.equal(startDate('ytd',Date.parse('2024-12-31T18:30Z')),'2025-01-01');
assert.throws(()=>startDate('bad'));
const daily = Array.from({length:220},(_,i)=>({price:i+10,high:i+12,low:i+8,date:String(i),pctChange:0}));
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
