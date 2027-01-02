import { validDate, istSession } from './marketSnapshot.ts';
export function transactionNumber(v:unknown):number|null {
  if(typeof v==='string'){
    const s=v.trim().replace(/^₹\s*/,'');
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/.test(s))return null;
    v=Number(s.replace(/,/g,''));
  }
  return typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
}
export function transactionSide(v:unknown):'BUY'|'SELL'|null {
  if(typeof v!=='string')return null;
  const s=v.trim().toUpperCase();
  if(['B','BUY','PURCHASE','ACQUISITION','ACQUIRE'].includes(s))return 'BUY';
  if(['S','SELL','SALE','DISPOSAL','DISPOSE'].includes(s))return 'SELL';
  return null;
}
export function transactionDate(v:unknown,now=Date.now()):string|null {
  if(typeof v!=='string')return null;
  let s=v.trim();
  const m=/^(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{4})$/.exec(s);
  if(m){const month=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].toLowerCase())+1;if(!month)return null;s=m[3]+'-'+String(month).padStart(2,'0')+'-'+m[1].padStart(2,'0');}
  return validDate(s)&&s<=istSession(now)?s:null;
}
export function validDeal(r:any):boolean {
  return !!r&&typeof r.symbol==='string'&&/^[A-Za-z0-9&._-]{1,40}$/.test(r.symbol)&&
    !!transactionDate(r.date)&&!!transactionSide(r.buySell??r.type)&&
    Number.isSafeInteger(r.qty)&&r.qty>0&&typeof r.price==='number'&&Number.isFinite(r.price)&&r.price>0&&Number.isFinite(r.qty*r.price);
}
export function validInsider(r:any):boolean {
  return !!r&&typeof r.symbol==='string'&&/^[A-Za-z0-9&._-]{1,40}$/.test(r.symbol)&&
    !!transactionDate(r.date)&&!!transactionSide(r.buySell)&&Number.isSafeInteger(r.qty)&&r.qty>0&&
    typeof r.valueCr==='number'&&Number.isFinite(r.valueCr)&&r.valueCr>=0;
}
