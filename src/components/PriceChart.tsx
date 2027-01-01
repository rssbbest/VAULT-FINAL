import React, { useState, useRef } from 'react';
import { Loader2, AlertTriangle, TrendingUp, TrendingDown } from 'lucide-react';
import type { HistoryPoint } from '../types';

export type ChartRange = '1d' | '1wk' | '15d' | '1mo' | '2mo' | '3mo' | '6mo' | '9mo' | '1y' | '3y' | '5y' | 'max' | 'ytd';

// NOTE: `HistoryPoint` is expected to optionally carry `open`/`high`/`low`
// alongside the existing `date`/`price`(=close)/`pctChange`/`volume` fields.
// The server now returns real exchange OHLC for every range (previously only
// `close` was sent, and the candlestick chart had to fabricate O/H/L from
// close-to-close movement — see CandlestickPanel in ScreenerSection.tsx).
// If your local `types.ts` doesn't yet have these fields on HistoryPoint,
// add them as optional numbers so this still compiles with old cached data:
//   interface HistoryPoint { date: string; price: number; pctChange: number; volume?: number | null; open?: number | null; high?: number | null; low?: number | null; }

interface LiveRow {
  date: string;      // "today" ISO date string e.g. "2026-06-24"
  price: number;     // live intraday price
  isLive: boolean;
}

// Always-populated snapshot of the current quote, regardless of whether
// today's price has already settled into the history series. Used to derive
// "1D change" independently of liveRow, which is intentionally null once the
// live price matches what's already in history (e.g. after market close).
interface LatestQuote {
  ltp: number;
  prevClose: number;
  chgPct: number;
  volume?: number | null;
}

interface PriceChartProps {
  seriesMap: Partial<Record<ChartRange, HistoryPoint[]>>;
  liveRow?: LiveRow | null;  // today's live price to inject into table
  latestQuote?: LatestQuote | null;
  loading: boolean;
  error: string | null;
  chartRange: ChartRange;
  onRangeChange: (r: ChartRange) => void;
}

const RANGE_LABELS: Record<ChartRange, string> = {
  '1d':  '1D',
  '1wk': '1W',
  '15d': '15D',
  '1mo': '1M',
  '2mo': '2M',
  '3mo': '3M',
  '6mo': '6M',
  '9mo': '9M',
  '1y':  '1Y',
  '3y':  '3Y',
  '5y':  '5Y',
  'max': 'ALL',
  'ytd': 'YTD',
};

function calcGrowth(series: HistoryPoint[]): number | null {
  if (!series || series.length < 2) return null;
  const first = series[0].price;
  const last = series[series.length - 1].price;
  if (!first) return null;
  return parseFloat((((last - first) / first) * 100).toFixed(2));
}

// CORRECTED: the "1D" range pill used to call calcGrowth(seriesMap['1d']),
// which compares the latest intraday tick against the FIRST tick of today's
// 5-minute series — i.e. "% move since today's market open". Every other
// pill (1W, 1M, 3M, ...) compares against the close N sessions ago, and the
// "1D Growth" badge in the summary table below ALSO means "vs yesterday's
// close" — so showing "vs today's open" under the same "1D" label produced
// two different, individually-correct-but-conflicting numbers on screen at
// once (e.g. +5.32% intraday-since-open vs -1.74% vs-prev-close), which is
// exactly the contradiction reported: closing price down 1.74% on the day,
// while the 1D pill claimed +5.32%.
// Fix: 1D growth must mean the same thing everywhere in this app — latest
// price vs the last COMPLETED session's close. `todayPctChange` (computed
// below from liveRow vs the last daily close) already does this, so the 1D
// pill now uses that directly instead of recomputing a different metric
// from the intraday series.
function calc1DGrowth(
  intradaySeries: HistoryPoint[] | undefined,
  todayPctChange: number | null
): number | null {
  if (todayPctChange !== null) return todayPctChange;
  // Fallback (e.g. before the live quote has loaded): use the intraday
  // series' own day-over-day pctChange field, which the server computes
  // against the session's open — not perfect, but better than nothing while
  // todayPctChange is unavailable.
  if (!intradaySeries || intradaySeries.length === 0) return null;
  return intradaySeries[intradaySeries.length - 1].pctChange ?? null;
}

function smoothPath(points: { x: number; y: number }[]): string {
  if (points.length < 2) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const cpx1 = prev.x + (curr.x - prev.x) / 3;
    const cpx2 = curr.x - (curr.x - prev.x) / 3;
    d += ` C ${cpx1} ${prev.y}, ${cpx2} ${curr.y}, ${curr.x} ${curr.y}`;
  }
  return d;
}

export default function PriceChart({ seriesMap, liveRow, latestQuote, loading, error, chartRange, onRangeChange }: PriceChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);

  const series = seriesMap[chartRange] || [];
  const allRanges: ChartRange[] = ['1d', '1wk', '15d', '1mo', '2mo', '3mo', '6mo', '9mo', '1y', 'ytd', '3y', '5y', 'max'];

  // --- Always use 3M data for the table, regardless of chart range ---
  const tableSeries: HistoryPoint[] = seriesMap['3mo'] || [];

  // Build the table rows: start with 3M history, then inject today's live price on top
  // if it's a different date than the last history entry
  //
  // CORRECTED: this used to be `new Date().toISOString().slice(0, 10)`, the
  // UTC calendar date. Between 00:00–05:29 IST the UTC date is still
  // yesterday, so right after IST midnight this would treat the day's own
  // session as "not new" relative to history that's already dated correctly
  // in IST — causing the live row injection (and its 1D % calc) to silently
  // skip or misfire during that early-morning window.
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const todayStr = new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10); // "2026-06-29"
  const lastHistoryDate = tableSeries.length > 0 ? tableSeries[tableSeries.length - 1].date : '';

  // Compute today's 1D change using the last closed session.
  //
  // CORRECTED: this used to require `liveRow` to be non-null. But liveRow is
  // intentionally null whenever the live quote price already matches what's
  // in history (i.e. AFTER market close, once today's session has settled) —
  // see ScreenerSection's liveRow builder. That meant todayPctChange silently
  // went null for most of the day (whenever the user wasn't looking at the
  // chart during the few live trading hours), and the 1D pill/badge fell back
  // to calc1DGrowth's vs-today's-open branch instead — a different number
  // than the "Price · 1D Change" header above the chart, which is exactly
  // the contradiction reported (chart said +1.48%, header said +4.32%).
  // Fix: prefer latestQuote (always populated from the live quote, with the
  // server's own prevClose — the SAME prevClose the header derives its
  // number from) so the chart and header can never disagree. Only fall back
  // to the liveRow-vs-history calc if latestQuote isn't available yet.
  const lastClose = tableSeries.length > 0 ? tableSeries[tableSeries.length - 1].price : null;
  const todayPctChange = latestQuote && latestQuote.prevClose > 0
    ? Number((((latestQuote.ltp - latestQuote.prevClose) / latestQuote.prevClose) * 100).toFixed(2))
    : (liveRow && lastClose && lastClose > 0)
    ? Number((((liveRow.price - lastClose) / lastClose) * 100).toFixed(2))
    : null;

  // Inject live row into table if it's a new date (today's market is open or recently closed)
  let tableRows = [...tableSeries];
  const showLiveRow = liveRow && liveRow.date !== lastHistoryDate && liveRow.price > 0;
  const liveTableEntry: HistoryPoint | null = showLiveRow && todayPctChange !== null
    ? { date: liveRow!.date, price: liveRow!.price, pctChange: todayPctChange }
    : null;

  // CORRECTED: when chartRange === '1d' this badge is literally labeled
  // "1D Growth" and sits right next to "Closing Price -1.74%" in the same
  // strip — it must use the same vs-prev-close definition, not vs-today's-
  // open, or the two numbers contradict each other on screen (the exact bug
  // reported: Closing Price -1.74% next to 1D Growth +5.32%).
  const growth = chartRange === '1d' ? calc1DGrowth(seriesMap['1d'], todayPctChange) : calcGrowth(series);

  // Shimmer skeleton for lazy-loaded ranges (6M/1Y/3Y shown while data fetches)
  const rangeIsLoading = !loading && seriesMap[chartRange] === undefined;

  if (loading || rangeIsLoading) {
    return (
      <div className="space-y-3">
        {/* Keep ranges interactive while a request is in flight. */}
        <div className="flex flex-wrap gap-1.5">
          {allRanges.map(r => (
            <button key={r} onClick={() => onRangeChange(r)}
              className={`px-3 py-1.5 rounded-lg text-[10px] font-bold font-tape ${chartRange === r ? 'bg-[var(--color-ink)] text-white' : 'bg-[var(--color-paper)] border rule-line text-[var(--color-ink-soft)]'}`}>
              {RANGE_LABELS[r]}
            </button>
          ))}
        </div>
        {/* Chart area shimmer */}
        <div className="relative h-64 rounded-xl overflow-hidden bg-[var(--color-paper)] border rule-line">
          <div className="absolute inset-0 animate-pulse">
            {/* Fake sparkline bars */}
            <svg width="100%" height="100%" viewBox="0 0 400 160" preserveAspectRatio="none">
              {[30,55,45,70,60,80,65,90,75,85,70,95,80,100,88].map((h, i) => (
                <rect key={i} x={i*27+4} y={160-h} width={22} height={h}
                  fill="var(--color-rule)" rx="2" opacity={0.6 + (i%3)*0.1} />
              ))}
            </svg>
          </div>
          <div className="absolute bottom-4 left-0 right-0 flex justify-center">
            <p className="text-[11px] font-tape text-[var(--color-ink-soft)] flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {rangeIsLoading ? `Loading ${chartRange.toUpperCase()} data…` : 'Loading chart data…'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (series.length < 2) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {allRanges.map(r => {
            const g = r === '1d' ? calc1DGrowth(seriesMap['1d'], todayPctChange) : calcGrowth(seriesMap[r] || []);
            return (
              <button
                key={r}
                onClick={() => onRangeChange(r)}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-bold font-tape transition-all flex items-center gap-1.5 ${
                  chartRange === r
                    ? 'bg-[var(--color-ink)] text-white shadow-sm'
                    : 'bg-[var(--color-paper)] border rule-line text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'
                }`}
              >
                {RANGE_LABELS[r]}
                {g !== null && (
                  <span className={`text-[9px] font-black ${g >= 0 ? 'text-[var(--color-ledger-green)]' : 'text-[var(--color-brick)]'} ${chartRange === r ? 'opacity-80' : ''}`}>
                    {g >= 0 ? '+' : ''}{g}%
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="h-56 flex flex-col items-center justify-center gap-2 text-center px-6 border border-dashed rounded-xl rule-line">
          <AlertTriangle className="w-5 h-5 text-[var(--color-brick)]" />
          <p className="text-xs font-bold text-[var(--color-ink)]">Chart data unavailable</p>
          <p className="text-[11px] text-[var(--color-ink-soft)] max-w-sm leading-relaxed">
            {error || 'Not enough trading sessions to draw a chart for this range.'}
          </p>
        </div>
      </div>
    );
  }

  const minPrice = Math.min(...series.map(h => h.price));
  const maxPrice = Math.max(...series.map(h => h.price));
  const priceRange = maxPrice - minPrice || 1;

  const isPositiveTrend = series[series.length - 1].price >= series[0].price;
  const lineColor = isPositiveTrend ? 'var(--color-ledger-green)' : 'var(--color-brick)';
  const lineColorHex = isPositiveTrend ? '#1F6F50' : '#9A2B2B';

  const selectedIndex = hoveredIndex !== null ? hoveredIndex : series.length - 1;
  const selectedPoint = series[selectedIndex];

  const W = 600;
  const H = 160;
  const PAD_X = 0;
  const PAD_Y = 8;

  const toXY = (idx: number) => ({
    x: PAD_X + (idx / (series.length - 1)) * (W - PAD_X * 2),
    y: PAD_Y + (1 - (series[idx].price - minPrice) / priceRange) * (H - PAD_Y * 2),
  });

  const xyPoints = series.map((_, i) => toXY(i));
  const linePath = smoothPath(xyPoints);
  const areaPath = `${linePath} L ${W} ${H} L 0 ${H} Z`;

  const gradId = `vault-grad-${isPositiveTrend ? 'pos' : 'neg'}`;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(t => ({
    price: minPrice + t * priceRange,
    y: PAD_Y + (1 - t) * (H - PAD_Y * 2),
  }));

  return (
    <div className="space-y-3">
      {/* Range selector with growth badges */}
      <div className="flex flex-wrap gap-1.5">
        {allRanges.map(r => {
          const g = r === '1d' ? calc1DGrowth(seriesMap['1d'], todayPctChange) : calcGrowth(seriesMap[r] || []);
          const isActive = chartRange === r;
          // CORRECTED: this used to be `(seriesMap[r] || []).length >= 2`,
          // which disables the button for any range that hasn't been fetched
          // yet. Ranges like 15D/2M/9M are only fetched lazily on click (see
          // the effect in ScreenerSection keyed on `chartRange`) — so an
          // unfetched range was permanently disabled and could never be
          // clicked to trigger that fetch in the first place. A range should
          // only be treated as "no data" once we've actually tried and
          // gotten back too few points — not simply because we haven't
          // asked yet.
          const notYetFetched = seriesMap[r] === undefined;
          const hasData = notYetFetched || (seriesMap[r] || []).length >= 2;
          return (
            <button
              key={r}
              onClick={() => onRangeChange(r)}
              disabled={!hasData}
              className={`px-3 py-1.5 rounded-lg text-[10px] font-bold font-tape transition-all flex items-center gap-1.5 ${
                isActive
                  ? 'bg-[var(--color-ink)] text-white shadow-sm'
                  : hasData
                  ? 'bg-[var(--color-paper)] border rule-line text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] hover:border-[var(--color-rule-strong)]'
                  : 'bg-[var(--color-paper)] border rule-line text-[var(--color-rule-strong)] cursor-not-allowed opacity-50'
              }`}
            >
              {RANGE_LABELS[r]}
              {g !== null && hasData && (
                <span
                  className={`text-[9px] font-black ${
                    g >= 0 ? (isActive ? 'text-emerald-300' : 'text-[var(--color-ledger-green)]') : (isActive ? 'text-red-300' : 'text-[var(--color-brick)]')
                  }`}
                >
                  {g >= 0 ? '+' : ''}{g}%
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Live readout strip */}
      <div className="bg-[var(--color-paper)] border rule-line rounded-xl p-3 flex justify-between items-center">
        <div>
          <p className="text-[9px] text-[var(--color-ink-soft)] font-bold uppercase tracking-wider font-tape">
            {hoveredIndex !== null ? 'Selected Session' : liveTableEntry ? 'Live Price' : 'Latest Close'}
          </p>
          <p className="text-xs font-extrabold text-[var(--color-ink)] font-tape mt-0.5 flex items-center gap-1">
            {hoveredIndex !== null
              ? formatDate(selectedPoint.date, chartRange === '1d')
              : liveTableEntry
              ? <>{formatDate(liveTableEntry.date)} <span className="text-[7px] font-black bg-[var(--color-ledger-green)] text-white px-1 py-0.5 rounded uppercase tracking-wide">Live</span></>
              : formatDate(selectedPoint.date, chartRange === '1d')
            }
          </p>
        </div>
        <div className="text-right">
          <p className="text-[9px] text-[var(--color-ink-soft)] font-bold uppercase tracking-wider font-tape">
            {hoveredIndex !== null || !liveTableEntry ? 'Closing Price' : 'Intraday Price'}
          </p>
          <div className="flex items-center gap-1.5 justify-end mt-0.5 font-tape">
            {(() => {
              const displayPoint = hoveredIndex !== null
                ? selectedPoint
                : liveTableEntry ?? selectedPoint;
              // CORRECTED: when not hovering (i.e. showing today's own
              // number), this used to fall back to `selectedPoint.pctChange`
              // whenever there was no liveTableEntry — that's the intraday
              // series' own per-point pctChange, a different computation
              // from `todayPctChange` (which the 1D pill and the "1D
              // Growth" badge both use). Same underlying bug class as the
              // one already fixed above: two numbers meaning the same thing
              // computed two different ways, shown side by side. Prefer
              // todayPctChange here too whenever we're not hovering a past
              // point, so all three "today" numbers on this screen can
              // never disagree.
              const chg = hoveredIndex !== null
                ? selectedPoint.pctChange
                : todayPctChange ?? liveTableEntry?.pctChange ?? selectedPoint.pctChange;
              return (
                <>
                  <span className="text-sm font-black text-[var(--color-ink)]">
                    ₹{displayPoint.price.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                  <span
                    className="text-[10px] font-bold flex items-center gap-0.5"
                    style={{ color: chg >= 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
                  >
                    {chg >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                    {chg >= 0 ? '+' : ''}{chg}%
                  </span>
                </>
              );
            })()}
          </div>
        </div>
        {growth !== null && (
          <div className="text-right border-l rule-line pl-3 ml-1">
            <p className="text-[9px] text-[var(--color-ink-soft)] font-bold uppercase tracking-wider font-tape">{RANGE_LABELS[chartRange]} Growth</p>
            <div
              className="flex items-center gap-1 justify-end mt-0.5 font-tape text-sm font-black"
              style={{ color: growth >= 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
            >
              {growth >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
              {growth >= 0 ? '+' : ''}{growth}%
            </div>
          </div>
        )}
      </div>

      {/* Chart canvas */}
      <div
        ref={chartRef}
        className="relative bg-[var(--color-paper)] rounded-xl border rule-line overflow-hidden select-none"
        style={{ height: '200px' }}
      >
        <div className="absolute left-0 top-0 bottom-6 w-16 flex flex-col justify-between py-2 z-10 pointer-events-none">
          {[...yTicks].reverse().map((t, i) => (
            <span key={i} className="text-[8px] font-tape text-[var(--color-ink-soft)] font-bold px-2">
              ₹{t.price >= 1000 ? (t.price / 1000).toFixed(1) + 'k' : t.price.toFixed(0)}
            </span>
          ))}
        </div>

        <div className="absolute inset-0 pl-16 pb-6">
          <svg className="w-full h-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={lineColorHex} stopOpacity="0.25" />
                <stop offset="60%" stopColor={lineColorHex} stopOpacity="0.06" />
                <stop offset="100%" stopColor={lineColorHex} stopOpacity="0" />
              </linearGradient>
              <filter id="glow">
                <feGaussianBlur stdDeviation="1.5" result="coloredBlur" />
                <feMerge>
                  <feMergeNode in="coloredBlur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {yTicks.map((t, i) => (
              <line
                key={i}
                x1={0} y1={t.y} x2={W} y2={t.y}
                stroke="var(--color-rule)"
                strokeWidth="0.5"
                strokeDasharray={i === 0 || i === yTicks.length - 1 ? 'none' : '3,4'}
              />
            ))}

            <path d={areaPath} fill={`url(#${gradId})`} />
            <path
              d={linePath}
              fill="none"
              stroke={lineColor}
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {hoveredIndex !== null && (() => {
              const { x, y } = xyPoints[hoveredIndex];
              return (
                <g>
                  <line x1={x} y1={0} x2={x} y2={H} stroke="var(--color-ink-soft)" strokeWidth="0.5" strokeDasharray="3,3" />
                  <circle cx={x} cy={y} r="4" fill={lineColor} filter="url(#glow)" />
                  <circle cx={x} cy={y} r="2.5" fill="white" />
                  <circle cx={x} cy={y} r="1.5" fill={lineColor} />
                </g>
              );
            })()}
          </svg>

          <div className="absolute inset-0 flex" onMouseLeave={() => setHoveredIndex(null)}>
            {series.map((_, idx) => (
              <div key={idx} className="flex-1 h-full cursor-crosshair" onMouseEnter={() => setHoveredIndex(idx)} />
            ))}
          </div>
        </div>

        <div className="absolute bottom-0 left-16 right-0 h-6 flex justify-between items-center px-2">
          <span className="text-[8px] font-tape text-[var(--color-ink-soft)] font-bold">{formatDate(series[0]?.date, chartRange === '1d')}</span>
          <span className="text-[8px] font-tape text-[var(--color-ink-soft)] font-bold">{formatDate(series[Math.floor(series.length / 2)]?.date, chartRange === '1d')}</span>
          <span className="text-[8px] font-tape text-[var(--color-ink-soft)] font-bold">{formatDate(series[series.length - 1]?.date, chartRange === '1d')}</span>
        </div>
      </div>

      {/* 30-day avg volume pill */}
      {(() => {
        const thirtyDaySeries = (seriesMap['1mo'] || []).filter(h => h.volume != null && h.volume! > 0);
        if (thirtyDaySeries.length === 0) return null;
        const avgVol = Math.round(thirtyDaySeries.reduce((s, h) => s + (h.volume ?? 0), 0) / thirtyDaySeries.length);
        const fmt = avgVol >= 1e7 ? `${(avgVol / 1e7).toFixed(2)} Cr` : avgVol >= 1e5 ? `${(avgVol / 1e5).toFixed(2)} L` : avgVol.toLocaleString('en-IN');
        return (
          <div className="flex items-center gap-2 px-1">
            <span className="text-[10px] font-tape font-bold text-[var(--color-ink-soft)] uppercase tracking-wider">30D Avg Volume</span>
            <span className="text-[11px] font-black font-tape text-[var(--color-ink)] bg-[var(--color-paper)] border rule-line px-2 py-0.5 rounded">{fmt}</span>
          </div>
        );
      })()}

      {/* Summary table — ALWAYS shows 3M history + today's live price */}
      <div className="border rule-line rounded-xl overflow-hidden text-[11px]">
        <div className="bg-[var(--color-paper-raised)] py-1.5 px-3 border-b rule-line grid grid-cols-4 font-bold text-[var(--color-ink-soft)] text-[10px] uppercase font-tape">
          <span>Session</span>
          <span className="text-right">Close / Price</span>
          <span className="text-right">1D Chg %</span>
          <span className="text-right">Volume</span>
        </div>
        <div className="divide-y divide-[var(--color-rule)] max-h-52 overflow-y-auto custom-scrollbar">
          {/* Today's live row — shown at top if market is open or price is fresh */}
          {liveTableEntry && (
            <div className="py-2 px-3 grid grid-cols-4 font-tape bg-[var(--color-ledger-green-soft)]/40 hover:bg-[var(--color-ledger-green-soft)] transition-colors">
              <span className="font-semibold text-[var(--color-ledger-green)] flex items-center gap-1">
                {formatDate(liveTableEntry.date)}
                <span className="text-[7px] font-black bg-[var(--color-ledger-green)] text-white px-1 py-0.5 rounded uppercase tracking-wide">Live</span>
              </span>
              <span className="text-right font-bold text-[var(--color-ink)]">₹{liveTableEntry.price.toFixed(2)}</span>
              <span
                className="text-right font-bold"
                style={{ color: liveTableEntry.pctChange >= 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
              >
                {liveTableEntry.pctChange >= 0 ? '+' : ''}{liveTableEntry.pctChange}%
              </span>
              <span className="text-right text-[var(--color-ink-soft)]">
                {(() => {
                  const v = latestQuote?.volume;
                  if (v == null || v === 0) return '—';
                  return v >= 1e7 ? `${(v / 1e7).toFixed(2)}Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(2)}L` : v.toLocaleString('en-IN');
                })()}
              </span>
            </div>
          )}

          {/* 3M historical rows — always fixed regardless of chart range */}
          {tableRows.length === 0 && (
            <div className="py-4 px-3 text-center text-[var(--color-ink-soft)] text-[10px]">
              Loading 3-month history…
            </div>
          )}
          {tableRows
            .slice()
            .reverse()
            .map((h, idx) => {
              const vol = h.volume;
              const volFmt = vol == null || vol === 0 ? '—'
                : vol >= 1e7 ? `${(vol / 1e7).toFixed(2)}Cr`
                : vol >= 1e5 ? `${(vol / 1e5).toFixed(2)}L`
                : vol.toLocaleString('en-IN');
              return (
                <div key={idx} className="py-2 px-3 grid grid-cols-4 font-tape hover:bg-[var(--color-paper-raised)] transition-colors">
                  <span className="font-semibold text-[var(--color-ink-soft)]">{formatDate(h.date)}</span>
                  <span className="text-right font-bold text-[var(--color-ink)]">₹{h.price.toFixed(2)}</span>
                  <span
                    className="text-right font-bold"
                    style={{ color: h.pctChange >= 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
                  >
                    {h.pctChange >= 0 ? '+' : ''}{h.pctChange}%
                  </span>
                  <span className="text-right text-[var(--color-ink-soft)] text-[10px]">{volFmt}</span>
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
}

function formatDate(iso: string | undefined, intraday = false) {
  if (!iso) return '—';
  // Intraday points come back as "YYYY-MM-DD HH:MM" — show just the time.
  if (intraday && iso.includes(' ')) {
    const [, timePart] = iso.split(' ');
    return timePart || iso;
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' });
}