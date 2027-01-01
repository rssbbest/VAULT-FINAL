import { parseCrore } from './institutionalFlows.ts';
export interface ScanRow {
  symbol: string; name: string; price: number; pct: number | null; change: number | null;
  volume: number | null; value: number | null; high52: number | null; low52: number | null;
  distanceHighPct: number | null; distanceLowPct: number | null;
  rsi14?: number|null; sma50?: number|null; sma200?: number|null; macd?: number|null;
  peRatio?: number|null; roePct?: number|null; rocePct?: number|null; marketCapInr?: number|null; debtToEquity?: number|null;
  technicalAsOf?: string; fundamentalAsOf?: string; quoteSession?: string;
}
export const positive = (v: unknown) => { const n = parseCrore(v); return n !== null && n > 0 ? n : null; };
const nonnegative = (v: unknown) => { const n = parseCrore(v); return n !== null && n >= 0 ? n : null; };
export function normalizeScanRows(rows: unknown[]): ScanRow[] {
  const result = new Map<string, ScanRow>();
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const s = raw as Record<string, any>;
    const symbol = typeof s.symbol === 'string' ? s.symbol.trim().toUpperCase() : '';
    if (!/^[A-Z0-9&._-]{1,32}$/.test(symbol) || s.meta?.symbol && s.meta.symbol !== symbol) continue;
    const price = positive(s.lastPrice ?? s.ltp);
    if (price === null) continue;
    const previous = positive(s.previousClose);
    const pct = previous === null ? parseCrore(s.pChange ?? s.perChange) : (price / previous - 1) * 100;
    const change = previous === null ? parseCrore(s.change) : price - previous;
    let high52 = positive(s.yearHigh), low52 = positive(s.yearLow);
    if (high52 !== null && low52 !== null && high52 < low52) high52 = low52 = null;
    // Inconsistent or stale extrema are not presented as valid proximity.
    if (high52 !== null && price > high52) high52 = null;
    if (low52 !== null && price < low52) low52 = null;
    const row: ScanRow = {
      symbol, name: typeof s.meta?.companyName === 'string' && s.meta.companyName.trim() ? s.meta.companyName : symbol,
      price, pct, change, volume: nonnegative(s.totalTradedVolume ?? s.tradedQuantity),
      value: nonnegative(s.totalTradedValue), high52, low52,
      distanceHighPct: high52 === null ? null : (1 - price / high52) * 100,
      distanceLowPct: low52 === null ? null : (price / low52 - 1) * 100
    };
    // Do not mix fields from timestamps or duplicate records.
    if (!result.has(symbol)) result.set(symbol,row);
  }
  return [...result.values()];
}
export type ScanSort = 'symbol' | 'price' | 'pct' | 'volume' | 'value' | 'distanceHighPct' | 'distanceLowPct' | 'rsi14' | 'sma50' | 'sma200' | 'macd' | 'peRatio' | 'roePct' | 'rocePct' | 'marketCapInr' | 'debtToEquity';
export interface ScanFilters { query?: string; minPrice?: number; maxPrice?: number; minVolume?: number; minChange?: number; maxChange?: number; near?: 'high' | 'low'; watchlist?: string[]; minRsi?: number; maxRsi?: number; maxPe?: number; minRoe?: number; minRoce?: number; minMarketCapInr?: number; maxDebtToEquity?: number; aboveSma200?: boolean; }
export function filterScanRows(rows: ScanRow[], filters: ScanFilters, sort: ScanSort, descending: boolean): ScanRow[] {
  const q = filters.query?.trim().toUpperCase() || '';
  const watch = filters.watchlist === undefined ? null : new Set(filters.watchlist);
  return rows.filter(row => {
    if (q && !row.symbol.includes(q) && !row.name.toUpperCase().includes(q)) return false;
    if (watch && !watch.has(row.symbol)) return false;
    if (filters.minPrice !== undefined && row.price < filters.minPrice) return false;
    if (filters.maxPrice !== undefined && row.price > filters.maxPrice) return false;
    if (filters.minVolume !== undefined && (row.volume === null || row.volume < filters.minVolume)) return false;
    if (filters.minChange !== undefined && (row.pct === null || row.pct < filters.minChange)) return false;
    if (filters.maxChange !== undefined && (row.pct === null || row.pct > filters.maxChange)) return false;
    if (filters.minRsi !== undefined && (row.rsi14 == null || row.rsi14 < filters.minRsi)) return false;
    if (filters.maxRsi !== undefined && (row.rsi14 == null || row.rsi14 > filters.maxRsi)) return false;
    if (filters.maxPe !== undefined && (row.peRatio == null || row.peRatio <= 0 || row.peRatio > filters.maxPe)) return false;
    if (filters.minRoe !== undefined && (row.roePct == null || row.roePct < filters.minRoe)) return false;
    if (filters.minRoce !== undefined && (row.rocePct == null || row.rocePct < filters.minRoce)) return false;
    if (filters.minMarketCapInr !== undefined && (row.marketCapInr == null || row.marketCapInr < filters.minMarketCapInr)) return false;
    if (filters.maxDebtToEquity !== undefined && (row.debtToEquity == null || row.debtToEquity < 0 || row.debtToEquity > filters.maxDebtToEquity)) return false;
    if (filters.aboveSma200 && (row.sma200 == null || row.price <= row.sma200)) return false;
    if (filters.near) { const distance = filters.near === 'high' ? row.distanceHighPct : row.distanceLowPct; if (distance === null || distance > 2 + 1e-9) return false; }
    return true;
  }).sort((a,b) => {
    const av = a[sort], bv = b[sort];
    if (av == null) return bv == null ? a.symbol.localeCompare(b.symbol) : 1;
    if (bv == null) return -1;
    const cmp = typeof av === 'string' ? av.localeCompare(String(bv)) : av - (bv as number);
    return (descending ? -cmp : cmp) || a.symbol.localeCompare(b.symbol);
  });
}
export function nearExtremes<T extends { price?: number | null; high52?: number | null; low52?: number | null }>(rows: T[], side: 'high' | 'low') {
  const distance = (r: typeof rows[number]) => {
    const p = r.price, edge = side === 'high' ? r.high52 : r.low52;
    if (typeof p !== 'number' || typeof edge !== 'number' || !Number.isFinite(p) || !Number.isFinite(edge) || p <= 0 || edge <= 0) return Infinity;
    const d = side === 'high' ? (1 - p/edge)*100 : (p/edge - 1)*100;
    return d >= 0 ? d : Infinity;
  };
  return rows.filter(r => distance(r) <= 2 + 1e-9).sort((a,b)=>distance(a)-distance(b));
}
