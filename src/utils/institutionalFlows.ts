// Institutional flows are reported in INR crore, not INR.
export interface FlowAmounts { buy: number | null; sell: number | null; net: number | null }
export interface FlowDay { date: string; fii: FlowAmounts; dii: FlowAmounts }
const empty = (): FlowAmounts => ({ buy: null, sell: null, net: null });

export function parseCrore(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const s = value.trim().replace(/\u2212/g, '-');
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function flowDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  let y: number, m: number, d: number;
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dayFirst = s.match(/^(\d{1,2})[- /]([a-z]{3,9}|\d{1,2})[- /](\d{4})$/i);
  if (iso) [,y,m,d] = iso.map(Number);
  else if (dayFirst) {
    d = Number(dayFirst[1]); y = Number(dayFirst[3]);
    m = /^\d+$/.test(dayFirst[2]) ? Number(dayFirst[2]) : months.indexOf(dayFirst[2].slice(0,3).toLowerCase()) + 1;
  } else return null;
  if (y < 1900 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y,m-1,d));
  if (date.getUTCMonth() !== m-1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0,10);
}

export function normalizeNseFlows(payload: any): FlowDay[] {
  const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
  const byDate = new Map<string, FlowDay>();
  for (const r of rows) {
    const date = flowDate(r?.date ?? r?.DATE);
    const cat = String(r?.category ?? r?.CATEGORY ?? '').toUpperCase();
    const key = /\b(?:FII|FPI)\b/.test(cat) ? 'fii' : /\bDII\b/.test(cat) ? 'dii' : null;
    if (!date || !key) continue;
    const buy = parseCrore(r.buyValue ?? r.buy_value ?? r.BUY_VALUE);
    const sell = parseCrore(r.sellValue ?? r.sell_value ?? r.SELL_VALUE);
    const reportedNet = parseCrore(r.netValue ?? r.net_value ?? r.NET_VALUE);
    const net = reportedNet ?? (buy !== null && sell !== null ? Math.round((buy-sell)*100)/100 : null);
    if (buy === null && sell === null && net === null) continue;
    const day = byDate.get(date) ?? { date, fii: empty(), dii: empty() };
    day[key] = { buy, sell, net };
    byDate.set(date, day);
  }
  return [...byDate.values()].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,10);
}

// Parse each category independently: never combine figures from two dates.
export function normalizeTrendlyneFlows(text: string): FlowDay[] {
  const byDate = new Map<string, FlowDay>();
  for (const key of ['fii','dii'] as const) {
    const match = text.match(new RegExp(key + ' were net (buyers|sellers) of ₹?\\s*([+−-]?[\\d,.]+)\\s*Cr in the cash segment on (\\d{1,2}\\s+\\w+\\s+\\d{4})','i'));
    if (!match) continue;
    const date = flowDate(match[3]), amount = parseCrore(match[2]);
    if (!date || amount === null) continue;
    const day = byDate.get(date) ?? {date, fii: empty(), dii: empty()};
    day[key] = {buy:null,sell:null,net:match[1].toLowerCase()==='sellers' ? -Math.abs(amount) : Math.abs(amount)};
    byDate.set(date,day);
  }
  return [...byDate.values()].sort((a,b)=>b.date.localeCompare(a.date));
}
