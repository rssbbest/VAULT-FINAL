import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Search,
  TrendingUp,
  TrendingDown,
  Loader2,
  Plus,
  Check,
  BarChart4,
  AlertTriangle,
  BookOpen,
  ExternalLink,
  RefreshCw,
  Activity,
  Newspaper,
  Users,
  Layers,
  PieChart,
  FileText,
  Share2,
  Clock,
  Building2,
} from 'lucide-react';


// ---------------------------------------------------------------------------
import { popularTickers } from '../data/popularTickers';
import { computeRatometer, computeTechnicals, type RatometerResult, type TechnicalsResult } from '../utils/stockUtils';
import type { Quote, HistoryPoint, Announcement, SearchResult } from '../types';
import PriceChart, { type ChartRange } from './PriceChart';
import RatometerDial from './RatometerDial';
import VaultWheel from './VaultWheel';
import AnnouncementsFeed from './AnnouncementsFeed';
import StockAISummary from './StockAISummary';

interface ScreenerSectionProps {
  watchlist: string[];
  onToggleWatchlist: (symbol: string) => void;
  selectedStockSymbol: string | null;
  setSelectedStockSymbol: (symbol: string | null) => void;
}

interface Fundamentals {
  peRatio: number | null;
  forwardPE: number | null;
  eps: number | null;
  marketCap: number | null;
  bookValue: number | null;
  dividendYield: number | null;
  pbRatio: number | null;
  week52High: number | null;
  week52Low: number | null;
  avgVolume: number | null;
  debtToEquity: number | null;
  roe: number | null;
  roce: number | null;
  revenueGrowth: number | null;
  grossMargins: number | null;
  currentRatio: number | null;
  sectorPe?: number | null;
  industry?: string | null;
}

function formatMarketCap(val: number | null): string {
  if (!val) return '—';
  if (val >= 1e12) return `₹${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `₹${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)}Cr`;
  return `₹${val.toLocaleString('en-IN')}`;
}

function fmtPrice(val: number | null | undefined): string {
  if (val == null || isNaN(val)) return '—';
  return `₹${val.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function fmtPct(val: number | null | undefined, digits = 2): string {
  if (val == null || isNaN(val)) return '—';
  return `${val >= 0 ? '+' : ''}${val.toFixed(digits)}%`;
}

function fmtPlainNum(val: number | null | undefined, digits = 2): string {
  if (val == null || isNaN(val)) return '—';
  return val.toFixed(digits);
}

function fmtVolume(val: number | null | undefined): string {
  if (val == null || isNaN(val)) return '—';
  if (val >= 1e7) return `${(val / 1e7).toFixed(2)}Cr`;
  if (val >= 1e5) return `${(val / 1e5).toFixed(2)}L`;
  if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
  return `${val}`;
}

function MetricTile({ label, value, highlight, tone }: { label: string; value: string; highlight?: boolean; tone?: 'up' | 'down' }) {
  const toneColor = tone === 'up' ? 'var(--color-ledger-green)' : tone === 'down' ? 'var(--color-brick)' : undefined;
  return (
    <div className={`border rule-line rounded-lg px-3 py-2.5 ${highlight ? 'bg-[var(--color-ledger-green-soft)] border-[var(--color-ledger-green)]/20' : 'bg-[var(--color-paper)]'}`}>
      <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wider">{label}</p>
      <p
        className={`text-sm font-black font-tape mt-0.5 ${!toneColor ? (highlight ? 'text-[var(--color-ledger-green)]' : 'text-[var(--color-ink)]') : ''}`}
        style={toneColor ? { color: toneColor } : undefined}
      >
        {value}
      </p>
    </div>
  );
}

const FUND_SOURCE_LABEL: Record<string, string> = {
  finnhub: 'Finnhub',
  'yahoo-finance': 'Yahoo Finance',
  nse: 'NSE',
};

function FundamentalsGrid({ fundamentals }: { fundamentals: Fundamentals }) {
  const tiles: { label: string; value: string }[] = [
    { label: 'P/E (TTM)',      value: fmtPlainNum(fundamentals.peRatio) },
    { label: 'Forward P/E',    value: fmtPlainNum(fundamentals.forwardPE) },
    { label: 'P/B Ratio',      value: fmtPlainNum(fundamentals.pbRatio) },
    { label: 'Sector P/E',     value: fmtPlainNum(fundamentals.sectorPe) },
    { label: 'Market Cap',     value: formatMarketCap(fundamentals.marketCap) },
    { label: 'EPS (TTM)',      value: fundamentals.eps != null ? fmtPrice(fundamentals.eps) : '—' },
    { label: 'Book Value',     value: fundamentals.bookValue != null ? fmtPrice(fundamentals.bookValue) : '—' },
    { label: 'Div Yield',      value: fundamentals.dividendYield != null ? `${fundamentals.dividendYield.toFixed(2)}%` : '—' },
    { label: 'ROE',            value: fundamentals.roe != null ? `${fundamentals.roe.toFixed(2)}%` : '—' },
    { label: 'ROCE',           value: fundamentals.roce != null ? `${fundamentals.roce.toFixed(2)}%` : '—' },
    { label: 'Debt / Equity',  value: fmtPlainNum(fundamentals.debtToEquity) },
    { label: 'Current Ratio',  value: fmtPlainNum(fundamentals.currentRatio) },
    { label: 'Revenue Growth', value: fundamentals.revenueGrowth != null ? `${fundamentals.revenueGrowth.toFixed(2)}%` : '—' },
    { label: 'Gross Margins',  value: fundamentals.grossMargins != null ? `${fundamentals.grossMargins.toFixed(2)}%` : '—' },
    { label: '52W High',       value: fmtPrice(fundamentals.week52High) },
    { label: '52W Low',        value: fmtPrice(fundamentals.week52Low) },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      {tiles.map(t => <MetricTile key={t.label} label={t.label} value={t.value} />)}
    </div>
  );
}

function SignalBadge({ signal }: { signal: 'Buy' | 'Sell' | 'Neutral' | 'Overbought' | 'Oversold' | 'Strong Trend' | 'Weak Trend' }) {
  const color =
    signal === 'Buy' || signal === 'Oversold' ? 'text-[var(--color-ledger-green)]' :
    signal === 'Sell' || signal === 'Overbought' ? 'text-[var(--color-brick)]' :
    signal === 'Strong Trend' ? 'text-amber-600' :
    'text-[var(--color-ink-soft)]';
  return <span className={`text-[11px] font-bold font-tape ${color}`}>{signal}</span>;
}

function TechnicalsGrid({ technicals }: { technicals: TechnicalsResult }) {
  const trendTone = technicals.trend === 'Bullish' ? 'up' : technicals.trend === 'Bearish' ? 'down' : undefined;
  const fmtN = (v: number | null, d = 2) => v != null ? v.toFixed(d) : '—';

  // Tally all signals for the scoreboard
  const allSignals: Array<'Buy' | 'Sell' | 'Neutral'> = [
    technicals.rsiSignal === 'Overbought' ? 'Sell' : technicals.rsiSignal === 'Oversold' ? 'Buy' : 'Neutral',
    technicals.stochasticSignal,
    technicals.williamsRSignal,
    technicals.cciSignal,
    technicals.macdBias,
    // MAs vs price
    ...[technicals.ema10, technicals.ema20, technicals.ema30, technicals.ema50, technicals.ema100, technicals.ema200,
        technicals.sma20, technicals.sma50, technicals.sma200].map(v =>
      v == null ? 'Neutral' as const : technicals.lastPrice > v ? 'Buy' as const : technicals.lastPrice < v ? 'Sell' as const : 'Neutral' as const
    ),
  ];
  const buyCount  = allSignals.filter(s => s === 'Buy').length;
  const sellCount = allSignals.filter(s => s === 'Sell').length;
  const neutralCount = allSignals.filter(s => s === 'Neutral').length;
  const total = allSignals.length;

  const buyPct  = Math.round((buyCount  / total) * 100);
  const sellPct = Math.round((sellCount / total) * 100);
  const neutralPct = 100 - buyPct - sellPct;

  const overallSignal: 'Buy' | 'Sell' | 'Neutral' =
    buyCount > sellCount && buyCount > neutralCount ? 'Buy' :
    sellCount > buyCount && sellCount > neutralCount ? 'Sell' : 'Neutral';

  const overallColor =
    overallSignal === 'Buy'  ? 'text-[var(--color-ledger-green)]' :
    overallSignal === 'Sell' ? 'text-[var(--color-brick)]' :
    'text-[var(--color-ink-soft)]';

  return (
    <div className="space-y-5">
      {/* ── SCOREBOARD ─────────────────────────────────────────── */}
      <div className="bg-[var(--color-paper)] border rule-line rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-tape font-bold uppercase tracking-wider text-[var(--color-ink-soft)]">Technical Summary</p>
          <span className={`text-[15px] font-black font-tape uppercase tracking-wide ${overallColor}`}>
            {overallSignal}
          </span>
        </div>

        {/* Gauge bar */}
        <div className="relative h-3 rounded-full overflow-hidden flex">
          <div
            className="h-full transition-all duration-500"
            style={{ width: `${buyPct}%`, background: 'var(--color-ledger-green)' }}
          />
          <div
            className="h-full transition-all duration-500"
            style={{ width: `${neutralPct}%`, background: 'var(--color-rule-strong)' }}
          />
          <div
            className="h-full transition-all duration-500"
            style={{ width: `${sellPct}%`, background: 'var(--color-brick)' }}
          />
        </div>

        {/* Counts */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div>
            <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wide">Buy</p>
            <p className="text-[22px] font-black font-tape text-[var(--color-ledger-green)] leading-tight">{buyCount}</p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wide">Neutral</p>
            <p className="text-[22px] font-black font-tape text-[var(--color-ink-soft)] leading-tight">{neutralCount}</p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wide">Sell</p>
            <p className="text-[22px] font-black font-tape text-[var(--color-brick)] leading-tight">{sellCount}</p>
          </div>
        </div>

        <p className="text-[11px] text-[var(--color-ink-soft)] font-tape text-center">
          Based on {total} indicators · oscillators + moving averages
        </p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <MetricTile label="Trend Bias" value={technicals.trend} tone={trendTone as any} />
        <MetricTile label="Volatility (Ann.)" value={technicals.volatilityAnnualizedPct != null ? `${technicals.volatilityAnnualizedPct}%` : '—'} />
        <MetricTile label="Vs 52W High" value={fmtPct(technicals.pctFromHigh52)} tone={technicals.pctFromHigh52 != null ? (technicals.pctFromHigh52 >= 0 ? 'up' : 'down') : undefined} />
        <MetricTile label="Vs 52W Low" value={fmtPct(technicals.pctFromLow52)} tone={technicals.pctFromLow52 != null ? (technicals.pctFromLow52 >= 0 ? 'up' : 'down') : undefined} />
      </div>

      {/* Oscillators */}
      <div>
        <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wider mb-1.5">Oscillators</p>
        <div className="overflow-x-auto">
          <table className="w-full text-[12px] font-tape border-collapse">
            <thead>
              <tr className="border-b rule-line">
                <th className="text-left text-[10px] text-[var(--color-ink-soft)] uppercase tracking-wide py-1 pr-4 font-bold">Indicator</th>
                <th className="text-right text-[10px] text-[var(--color-ink-soft)] uppercase tracking-wide py-1 pr-4 font-bold">Value</th>
                <th className="text-right text-[10px] text-[var(--color-ink-soft)] uppercase tracking-wide py-1 font-bold">Signal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-rule)]">
              {[
                { label: 'RSI (14)', value: fmtN(technicals.rsi14, 2), signal: technicals.rsiSignal },
                { label: 'Stochastic %K (14,3,3)', value: fmtN(technicals.stochasticK), signal: technicals.stochasticSignal },
                { label: 'Williams %R (14)', value: fmtN(technicals.williamsR), signal: technicals.williamsRSignal },
                { label: 'CCI (20)', value: fmtN(technicals.cci20), signal: technicals.cciSignal },
                { label: 'MACD (12,26)', value: fmtN(technicals.macd), signal: technicals.macdBias },
                { label: 'MACD Signal', value: fmtN(technicals.macdSignal), signal: technicals.macdBias },
                { label: 'MACD Histogram', value: fmtN(technicals.macdHistogram), signal: technicals.macdBias },
                { label: 'ATR (14)', value: fmtN(technicals.atr14), signal: 'Neutral' as const },
                { label: 'ADX (14)', value: fmtN(technicals.adx14), signal: technicals.adxSignal },
              ].map(row => (
                <tr key={row.label} className="hover:bg-[var(--color-paper)] transition-colors">
                  <td className="py-1.5 pr-4 text-[var(--color-ink)] font-semibold">{row.label}</td>
                  <td className="py-1.5 pr-4 text-right text-[var(--color-ink)]">{row.value}</td>
                  <td className="py-1.5 text-right"><SignalBadge signal={row.signal as any} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Moving Averages */}
      <div>
        <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wider mb-1.5">Moving Averages</p>
        <div className="overflow-x-auto">
          <table className="w-full text-[12px] font-tape border-collapse">
            <thead>
              <tr className="border-b rule-line">
                <th className="text-left text-[10px] text-[var(--color-ink-soft)] uppercase tracking-wide py-1 pr-4 font-bold">MA</th>
                <th className="text-right text-[10px] text-[var(--color-ink-soft)] uppercase tracking-wide py-1 pr-4 font-bold">Value</th>
                <th className="text-right text-[10px] text-[var(--color-ink-soft)] uppercase tracking-wide py-1 font-bold">Signal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-rule)]">
              {[
                { label: 'EMA (10)',  value: technicals.ema10,  type: 'EMA' },
                { label: 'SMA (10)',  value: null,              type: 'SMA' }, // Not computed — placeholder shows —
                { label: 'EMA (20)',  value: technicals.ema20,  type: 'EMA' },
                { label: 'SMA (20)',  value: technicals.sma20,  type: 'SMA' },
                { label: 'EMA (30)',  value: technicals.ema30,  type: 'EMA' },
                { label: 'SMA (30)',  value: null,              type: 'SMA' },
                { label: 'EMA (50)',  value: technicals.ema50,  type: 'EMA' },
                { label: 'SMA (50)',  value: technicals.sma50,  type: 'SMA' },
                { label: 'EMA (100)', value: technicals.ema100, type: 'EMA' },
                { label: 'SMA (100)', value: null,              type: 'SMA' },
                { label: 'EMA (200)', value: technicals.ema200, type: 'EMA' },
                { label: 'SMA (200)', value: technicals.sma200, type: 'SMA' },
              ].map(row => {
                const last = technicals.lastPrice;
                const sig: 'Buy' | 'Sell' | 'Neutral' = row.value == null ? 'Neutral' : last > row.value ? 'Buy' : last < row.value ? 'Sell' : 'Neutral';
                return (
                  <tr key={row.label} className="hover:bg-[var(--color-paper)] transition-colors">
                    <td className="py-1.5 pr-4 text-[var(--color-ink)] font-semibold">{row.label}</td>
                    <td className="py-1.5 pr-4 text-right text-[var(--color-ink)]">{row.value != null ? fmtPrice(row.value) : '—'}</td>
                    <td className="py-1.5 text-right"><SignalBadge signal={sig} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bollinger Bands */}
      {(technicals.bollingerUpper || technicals.bollingerLower) && (
        <div>
          <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wider mb-1.5">Bollinger Bands (20, 2)</p>
          <div className="grid grid-cols-3 gap-2">
            <MetricTile label="Upper Band" value={fmtPrice(technicals.bollingerUpper)} />
            <MetricTile label="Basis (SMA 20)" value={fmtPrice(technicals.bollingerMid)} />
            <MetricTile label="Lower Band" value={fmtPrice(technicals.bollingerLower)} />
          </div>
        </div>
      )}

      {/* Price Change */}
      <div>
        <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wider mb-1.5">Price Change</p>
        <div className="grid grid-cols-5 gap-1.5">
          {technicals.changePeriods.map(p => (
            <div key={p.label} className="border rule-line rounded-lg px-1.5 py-2 text-center bg-[var(--color-paper)]">
              <p className="text-[10px] text-[var(--color-ink-soft)] font-tape font-bold uppercase">{p.label}</p>
              <p
                className="text-[12px] font-black font-tape mt-0.5"
                style={{ color: p.pct == null ? 'var(--color-ink-soft)' : p.pct >= 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
              >
                {p.pct != null ? fmtPct(p.pct) : '—'}
              </p>
            </div>
          ))}
        </div>
      </div>

      <p className="text-[11px] text-[var(--color-ink-soft)] leading-relaxed pt-1 border-t rule-line">
        {technicals.trendDetail} Computed from {technicals.pointsUsed} real daily closes ({technicals.rangeUsed} window).
      </p>
    </div>
  );
}

function FundamentalsTechnicalsPanel({
  symbol,
  fundamentals,
  fundamentalsLoading,
  fundamentalsError,
  fundamentalsSource,
  fundamentalsNote,
  technicals,
}: {
  symbol: string;
  fundamentals: Fundamentals | null;
  fundamentalsLoading: boolean;
  fundamentalsError: string | null;
  fundamentalsSource: string | null;
  fundamentalsNote: string | null;
  technicals: TechnicalsResult | null;
}) {
  const [tab, setTab] = useState<'fundamentals' | 'technicals'>('fundamentals');

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          {tab === 'fundamentals' ? (
            <BookOpen className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
          ) : (
            <Activity className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
          )}
          <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
            Fundamentals & Technicals
          </h5>
        </div>
        <div className="flex gap-1 bg-[var(--color-paper)] border rule-line rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => setTab('fundamentals')}
            className={`text-[11px] font-bold font-tape uppercase px-3 py-1 rounded-md transition-colors ${tab === 'fundamentals' ? 'bg-[var(--color-ink)] text-white' : 'text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'}`}
          >
            Fundamentals
          </button>
          <button
            type="button"
            onClick={() => setTab('technicals')}
            className={`text-[11px] font-bold font-tape uppercase px-3 py-1 rounded-md transition-colors ${tab === 'technicals' ? 'bg-[var(--color-ink)] text-white' : 'text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'}`}
          >
            Technicals
          </button>
        </div>
      </div>

      {tab === 'fundamentals' ? (
        fundamentalsLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 animate-pulse">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-[52px] rounded-lg bg-[var(--color-ink-soft)]/8" />
            ))}
          </div>
        ) : fundamentals ? (
          <>
            <FundamentalsGrid fundamentals={fundamentals} />
            <div className="flex items-center justify-between flex-wrap gap-1 pt-1 border-t rule-line">
              <p className="text-[11px] text-[var(--color-ink-soft)] leading-relaxed">
                {fundamentalsNote || `Live fundamentals for ${symbol}, fetched in real time — no figures are estimated.`}
              </p>
              {fundamentalsSource && (
                <span className="text-[10px] font-tape text-[var(--color-ink-soft)] bg-[var(--color-rule)] px-2 py-0.5 rounded uppercase tracking-wide shrink-0">
                  Source: {FUND_SOURCE_LABEL[fundamentalsSource] || fundamentalsSource}
                </span>
              )}
            </div>
          </>
        ) : (
          <div className="bg-[var(--color-brick-soft)] border border-[var(--color-brick)]/30 text-[var(--color-brick)] rounded-xl p-3 text-[13px] font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{fundamentalsError || 'Fundamentals are temporarily unavailable for this stock.'}</span>
          </div>
        )
      ) : technicals ? (
        <TechnicalsGrid technicals={technicals} />
      ) : (
        <div className="bg-[var(--color-paper)] border border-dashed rule-line rounded-xl p-4 text-center">
          <p className="text-[12px] text-[var(--color-ink-soft)]">Not enough real price history loaded yet to compute technicals — give the chart a moment.</p>
        </div>
      )}
    </div>
  );
}

// ── Candlestick Chart (Pure SVG) ─────────────────────────────────────────

interface OHLCBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

function detectCandlePattern(bars: OHLCBar[], i: number): string | null {
  if (i < 1) return null;
  const b = bars[i];
  const p = bars[i - 1];
  const bodySize = Math.abs(b.close - b.open);
  const totalRange = b.high - b.low || 0.001;
  const upperWick = b.high - Math.max(b.close, b.open);
  const lowerWick = Math.min(b.close, b.open) - b.low;
  const isUp = b.close >= b.open;
  if (bodySize / totalRange < 0.1) return 'Doji';
  if (lowerWick > bodySize * 2 && upperWick < bodySize * 0.5 && !isUp) return 'Hammer';
  if (upperWick > bodySize * 2 && lowerWick < bodySize * 0.5 && isUp && p.close < b.close) return 'Shooting Star';
  if (isUp && p.close < p.open && b.close > p.open && b.open < p.close) return 'Bull Engulf';
  if (!isUp && p.close > p.open && b.close < p.open && b.open > p.close) return 'Bear Engulf';
  return null;
}

function CandlestickPanel({ symbol, seriesMap }: { symbol: string; seriesMap: Partial<Record<ChartRange, HistoryPoint[]>> }) {
  const [range, setRange] = useState<'1wk' | '1mo' | '3mo' | '6mo' | '1y'>('1mo');
  const [maType, setMaType] = useState<'EMA20' | 'SMA50' | 'BB20' | 'none'>('EMA20');
  const [showVolume, setShowVolume] = useState(true);
  const [hovered, setHovered] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Uses REAL open/high/low/close from the exchange feed (server now returns
  // these for every range) instead of approximating O/H/L from day-over-day
  // close movement. Falls back to a close-only approximation only for the
  // rare bar where the upstream feed is missing an O/H/L field, so the chart
  // never renders a flat/zero-range candle.
  //
  // CORRECTED: the daily-interval feed (used for 1wk/1mo/3mo/etc.) frequently
  // omits open/high/low specifically for TODAY's still-forming bar — Yahoo
  // only backfills a daily bar's OHLC once the session closes. That's exactly
  // the case a trader looks at most often, and it was falling through to the
  // close-to-close synthetic approximation, giving an "Open" that didn't
  // match the real Day Open shown in the stat tiles / intraday price chart.
  // Fix: before resorting to the synthetic approximation, check if we already
  // have the real intraday '1d' series for the same calendar date — if so,
  // derive today's Open/High/Low directly from those real exchange ticks
  // (first tick = open, min/max of ticks = low/high) instead of guessing.
  const displayBars: OHLCBar[] = useMemo(() => {
    const series = seriesMap[range] || seriesMap['1mo'] || [];
    if (series.length < 2) return [];
    const intradaySeries = seriesMap['1d'] || [];
    const todayDateKey = intradaySeries.length > 0 ? (intradaySeries[0] as any).date?.slice(0, 10) : null;
    const intradayOhlc = (() => {
      if (!todayDateKey || intradaySeries.length === 0) return null;
      const prices = intradaySeries.map((p: any) => p.price).filter((v: number) => typeof v === 'number');
      if (prices.length === 0) return null;
      return {
        open: (intradaySeries[0] as any).open ?? prices[0],
        high: Math.max(...intradaySeries.map((p: any) => p.high ?? p.price)),
        low: Math.min(...intradaySeries.map((p: any) => p.low ?? p.price)),
      };
    })();

    return series.map((pt: any, i) => {
      const prev = series[i - 1]?.price ?? pt.price;
      const hasRealOhlc = pt.open != null && pt.high != null && pt.low != null;
      if (hasRealOhlc) {
        return {
          date: pt.date?.slice(0, 10) || '',
          open: pt.open,
          high: pt.high,
          low: pt.low,
          close: pt.price,
          volume: pt.volume ?? 0,
        };
      }
      // Missing OHLC on this bar — if it's today's bar and we have the real
      // intraday series for today, use that instead of the synthetic guess.
      const barDateKey = pt.date?.slice(0, 10) || '';
      if (intradayOhlc && barDateKey === todayDateKey) {
        return {
          date: barDateKey,
          open: intradayOhlc.open,
          high: intradayOhlc.high,
          low: intradayOhlc.low,
          close: pt.price,
          volume: pt.volume ?? 0,
        };
      }
      // Fallback approximation (only hit if the upstream feed omitted OHLC
      // for this particular bar) — kept narrow and clearly bounded by the
      // actual close-to-close move rather than an arbitrary multiplier.
      const isUp = pt.price >= prev;
      const dayMove = Math.abs(pt.price - prev);
      const halfSpread = dayMove * 0.4;
      const wickExtra = dayMove * 0.15;
      return {
        date: barDateKey,
        open: isUp ? pt.price - halfSpread : pt.price + halfSpread,
        high: Math.max(pt.price, prev) + wickExtra,
        low: Math.min(pt.price, prev) - wickExtra,
        close: pt.price,
        volume: pt.volume ?? 0,
      };
    });
  }, [seriesMap, range]);

  // True if every bar currently on screen came from real exchange OHLC
  // (including today's bar backfilled from the real intraday series above) —
  // drives the disclaimer footnote.
  const usingRealOhlc = useMemo(() => {
    const series = seriesMap[range] || seriesMap['1mo'] || [];
    if (series.length === 0) return false;
    const intradaySeries = seriesMap['1d'] || [];
    const todayDateKey = intradaySeries.length > 0 ? (intradaySeries[0] as any).date?.slice(0, 10) : null;
    return series.every((pt: any) => {
      if (pt.open != null && pt.high != null && pt.low != null) return true;
      const barDateKey = pt.date?.slice(0, 10) || '';
      return !!todayDateKey && barDateKey === todayDateKey && intradaySeries.length > 0;
    });
  }, [seriesMap, range]);

  const overlayValues: { ma: number | null; bbUpper: number | null; bbLower: number | null }[] = useMemo(() => {
    return displayBars.map((_, i) => {
      if (maType === 'EMA20' && i >= 19) {
        const k = 2 / 21;
        let ema = displayBars.slice(0, 20).reduce((s, b) => s + b.close, 0) / 20;
        for (let j = 20; j <= i; j++) ema = displayBars[j].close * k + ema * (1 - k);
        return { ma: parseFloat(ema.toFixed(2)), bbUpper: null, bbLower: null };
      }
      if (maType === 'SMA50' && i >= 49) {
        const sma = displayBars.slice(i - 49, i + 1).reduce((s, b) => s + b.close, 0) / 50;
        return { ma: parseFloat(sma.toFixed(2)), bbUpper: null, bbLower: null };
      }
      if (maType === 'BB20' && i >= 19) {
        const slice = displayBars.slice(i - 19, i + 1).map(b => b.close);
        const sma = slice.reduce((s, v) => s + v, 0) / 20;
        const std = Math.sqrt(slice.reduce((s, v) => s + (v - sma) ** 2, 0) / 20);
        return { ma: parseFloat(sma.toFixed(2)), bbUpper: parseFloat((sma + 2 * std).toFixed(2)), bbLower: parseFloat((sma - 2 * std).toFixed(2)) };
      }
      return { ma: null, bbUpper: null, bbLower: null };
    });
  }, [displayBars, maType]);

  const fmtDate = (d: string) => {
    const dt = new Date(d);
    return isNaN(dt.getTime()) ? d : dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  };

  // Determine if data is still loading (key absent from seriesMap) vs genuinely empty
  const isRangeLoading = seriesMap[range] === undefined;
  const minBars = range === '1wk' ? 2 : 5;

  if (isRangeLoading || displayBars.length < minBars) {
    return (
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <BarChart4 className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
          <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">Candlestick Chart · {symbol}</h5>
        </div>
        <div className="h-48 flex items-center justify-center gap-2 text-[var(--color-ink-soft)] text-[12px] font-tape">
          {isRangeLoading
            ? <><Loader2 className="w-4 h-4 animate-spin" /> Loading {range === '1wk' ? '1W' : range === '1y' ? '1Y' : range.toUpperCase()} data…</>
            : 'Not enough data for this range.'}
        </div>
      </div>
    );
  }

  const step = Math.max(1, Math.floor(displayBars.length / 90));
  const bars = displayBars.filter((_, i) => i % step === 0 || i === displayBars.length - 1);
  const overlays = overlayValues.filter((_, i) => i % step === 0 || i === displayBars.length - 1);

  const W = 800;
  const PRICE_H = showVolume ? 230 : 280;
  const VOL_H = showVolume ? 60 : 0;
  const GAP = showVolume ? 10 : 0;
  const H = PRICE_H + GAP + VOL_H + 32;
  const PAD_L = 62, PAD_R = 12, PAD_T = 14, PAD_B = 24;
  const plotW = W - PAD_L - PAD_R;
  const plotH = PRICE_H - PAD_T;

  const allPrices = bars.flatMap(b => [b.high, b.low]);
  const minPBase = Math.min(...allPrices) * 0.997;
  const maxPBase = Math.max(...allPrices) * 1.003;

  const bbUppers = overlays.map(o => o.bbUpper).filter((v): v is number => v != null);
  const bbLowers = overlays.map(o => o.bbLower).filter((v): v is number => v != null);
  const effectiveMinP = maType === 'BB20' && bbLowers.length > 0 ? Math.min(minPBase, ...bbLowers) * 0.998 : minPBase;
  const effectiveMaxP = maType === 'BB20' && bbUppers.length > 0 ? Math.max(maxPBase, ...bbUppers) * 1.002 : maxPBase;
  const effectivePriceRange = effectiveMaxP - effectiveMinP || 1;

  const toX = (i: number) => PAD_L + (i / Math.max(bars.length - 1, 1)) * plotW;
  const toY = (p: number) => PAD_T + (1 - (p - effectiveMinP) / effectivePriceRange) * plotH;

  const volY0 = PRICE_H + GAP;
  const volAreaH = VOL_H;
  const volumes = bars.map(b => b.volume ?? 0);
  const maxVol = Math.max(...volumes, 1);
  const toVolH = (v: number) => (v / maxVol) * (volAreaH - 4);

  // Wider, better-looking candles
  const availWidthPerBar = plotW / Math.max(bars.length, 1);
  const barW = Math.max(4, Math.min(18, Math.floor(availWidthPerBar * 0.72)));
  const wickW = Math.max(1.5, barW * 0.12);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(t => ({
    price: effectiveMinP + t * effectivePriceRange,
    y: PAD_T + (1 - t) * plotH,
  }));
  const xTicks = [0, Math.floor(bars.length * 0.25), Math.floor(bars.length * 0.5), Math.floor(bars.length * 0.75), bars.length - 1].filter(i => i < bars.length);

  const hoveredBar = hovered !== null ? bars[hovered] : null;
  const hoveredOverlay = hovered !== null ? overlays[hovered] : null;

  const patternBars: { bar: OHLCBar; pattern: string; globalIdx: number }[] = [];
  bars.slice(-20).forEach((b, i) => {
    const globalIdx = bars.length - 20 + i;
    if (globalIdx < 0) return;
    const pat = detectCandlePattern(bars, globalIdx);
    if (pat) patternBars.push({ bar: b, pattern: pat, globalIdx });
  });

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <BarChart4 className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
          <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
            Candlestick Chart · {symbol}
          </h5>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex gap-1 bg-[var(--color-paper)] border rule-line rounded-lg p-0.5">
            {(['1wk', '1mo', '3mo', '6mo', '1y'] as const).map(r => (
              <button key={r} onClick={() => setRange(r)}
                className={`text-[10px] font-bold font-tape uppercase px-2.5 py-1 rounded-md transition-colors ${range === r ? 'bg-[var(--color-ink)] text-white' : 'text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'}`}>
                {r === '1wk' ? '1W' : r === '1mo' ? '1M' : r === '3mo' ? '3M' : r === '6mo' ? '6M' : '1Y'}
              </button>
            ))}
          </div>
          <div className="flex gap-1 bg-[var(--color-paper)] border rule-line rounded-lg p-0.5">
            {(['EMA20', 'SMA50', 'BB20', 'none'] as const).map(m => (
              <button key={m} onClick={() => setMaType(m)}
                className={`text-[10px] font-bold font-tape uppercase px-2.5 py-1 rounded-md transition-colors ${maType === m ? 'bg-amber-600 text-white' : 'text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'}`}>
                {m === 'none' ? 'Off' : m}
              </button>
            ))}
          </div>
          <button
            onClick={() => setShowVolume(v => !v)}
            className={`text-[10px] font-bold font-tape uppercase px-2.5 py-1 rounded-md border transition-colors ${showVolume ? 'bg-blue-600 text-white border-blue-600' : 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-ink-soft)]'}`}>
            Vol
          </button>
        </div>
      </div>

      {hoveredBar ? (
        <div className="bg-[var(--color-paper)] border rule-line rounded-lg px-4 py-2 flex flex-wrap gap-4 items-center text-[11px] font-tape">
          <span className="font-bold text-[var(--color-ink)]">{fmtDate(hoveredBar.date)}</span>
          <span>O: <span className="font-bold text-[var(--color-ink)]">₹{hoveredBar.open.toFixed(2)}</span></span>
          <span>H: <span className="font-bold text-[var(--color-ledger-green)]">₹{hoveredBar.high.toFixed(2)}</span></span>
          <span>L: <span className="font-bold text-[var(--color-brick)]">₹{hoveredBar.low.toFixed(2)}</span></span>
          <span>C: <span className={`font-bold ${hoveredBar.close >= hoveredBar.open ? 'text-[var(--color-ledger-green)]' : 'text-[var(--color-brick)]'}`}>₹{hoveredBar.close.toFixed(2)}</span></span>
          {hoveredBar.volume ? <span>Vol: <span className="font-bold text-[var(--color-ink)]">{hoveredBar.volume >= 1e7 ? `${(hoveredBar.volume / 1e7).toFixed(1)}Cr` : hoveredBar.volume >= 1e5 ? `${(hoveredBar.volume / 1e5).toFixed(1)}L` : hoveredBar.volume.toLocaleString('en-IN')}</span></span> : null}
          {hoveredOverlay?.ma != null && <span>{maType === 'BB20' ? 'BB Mid' : maType}: <span className="font-bold text-amber-600">₹{hoveredOverlay.ma.toFixed(2)}</span></span>}
          {hoveredOverlay?.bbUpper != null && <span>BB+2σ: <span className="font-bold text-indigo-500">₹{hoveredOverlay.bbUpper.toFixed(2)}</span></span>}
        </div>
      ) : (
        <div className="bg-[var(--color-paper)] border rule-line rounded-lg px-4 py-2 text-[11px] font-tape text-[var(--color-ink-soft)]">
          Hover candles for OHLC · Patterns auto-detected on recent candles
        </div>
      )}

      <div className="relative rounded-xl overflow-hidden border rule-line bg-[var(--color-paper)]">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full"
          style={{ height: Math.round(H * 0.55) + 'px', minHeight: 260 }}
          onMouseLeave={() => setHovered(null)}
        >
          <defs>
            <filter id="candle-shadow" x="-10%" y="-10%" width="120%" height="120%">
              <feDropShadow dx="0" dy="1" stdDeviation="1" floodOpacity="0.12" />
            </filter>
          </defs>

          {yTicks.map((t, i) => (
            <line key={i} x1={PAD_L} y1={t.y} x2={W - PAD_R} y2={t.y}
              stroke="var(--color-rule)" strokeWidth="0.5" strokeDasharray={i === 0 || i === 4 ? 'none' : '3,5'} />
          ))}
          {yTicks.map((t, i) => (
            <text key={i} x={PAD_L - 6} y={t.y + 3.5} textAnchor="end"
              fontSize="10" fontFamily="monospace" fill="var(--color-ink-soft)" fontWeight="600">
              {t.price >= 1000 ? `${(t.price / 1000).toFixed(1)}k` : t.price.toFixed(0)}
            </text>
          ))}
          {xTicks.map((idx, i) => bars[idx] && (
            <text key={i} x={toX(idx)} y={H - 4} textAnchor="middle"
              fontSize="9" fontFamily="monospace" fill="var(--color-ink-soft)" fontWeight="500">
              {fmtDate(bars[idx].date)}
            </text>
          ))}

          {maType === 'BB20' && (() => {
            const bbPts = bars.map((_, i) => ({ i, upper: overlays[i]?.bbUpper, lower: overlays[i]?.bbLower })).filter(p => p.upper != null && p.lower != null);
            if (bbPts.length < 2) return null;
            const upperPath = bbPts.map((p, j) => `${j === 0 ? 'M' : 'L'} ${toX(p.i)} ${toY(p.upper!)}`).join(' ');
            const lowerPath = [...bbPts].reverse().map((p, j) => `${j === 0 ? 'L' : 'L'} ${toX(p.i)} ${toY(p.lower!)}`).join(' ');
            return (
              <>
                <path d={`${upperPath} ${lowerPath} Z`} fill="rgba(99,102,241,0.07)" />
                {['upper', 'lower'].map(side => {
                  const path = bbPts.map((p, j) => `${j === 0 ? 'M' : 'L'} ${toX(p.i)} ${toY(side === 'upper' ? p.upper! : p.lower!)}`).join(' ');
                  return <path key={side} d={path} fill="none" stroke="rgba(99,102,241,0.5)" strokeWidth="1" strokeDasharray="4,3" />;
                })}
              </>
            );
          })()}

          {maType !== 'none' && (() => {
            let path = '';
            let inSeg = false;
            bars.forEach((_, i) => {
              const ma = overlays[i]?.ma;
              if (ma != null) {
                if (!inSeg) { path += `M ${toX(i)} ${toY(ma)}`; inSeg = true; }
                else path += ` L ${toX(i)} ${toY(ma)}`;
              } else { inSeg = false; }
            });
            if (!path) return null;
            return <path d={path} fill="none" stroke="#D97706" strokeWidth="1.8" strokeDasharray={maType === 'BB20' ? 'none' : '5,3'} />;
          })()}

          {bars.map((bar, i) => {
            const x = toX(i);
            const isUp = bar.close >= bar.open;
            const upColor = '#1F6F50';
            const downColor = '#9A2B2B';
            const color = isUp ? upColor : downColor;
            const bodyTop = toY(Math.max(bar.open, bar.close));
            const bodyBot = toY(Math.min(bar.open, bar.close));
            const bodyH = Math.max(2, bodyBot - bodyTop);
            const wickTop = toY(bar.high);
            const wickBot = toY(bar.low);
            const isHovered = hovered === i;
            return (
              <g key={i} onMouseEnter={() => setHovered(i)} style={{ cursor: 'crosshair' }}>
                {/* Hover highlight zone */}
                <rect x={x - barW} y={PAD_T} width={barW * 2} height={plotH}
                  fill={isHovered ? 'rgba(120,120,120,0.06)' : 'transparent'} />
                {/* Crosshair vertical line on hover */}
                {isHovered && (
                  <line x1={x} y1={PAD_T} x2={x} y2={PRICE_H}
                    stroke="var(--color-ink-soft)" strokeWidth="0.6" strokeDasharray="4,3" />
                )}
                {/* Upper wick */}
                <line x1={x} y1={wickTop} x2={x} y2={bodyTop} stroke={color} strokeWidth={wickW} strokeLinecap="round" />
                {/* Lower wick */}
                <line x1={x} y1={bodyBot} x2={x} y2={wickBot} stroke={color} strokeWidth={wickW} strokeLinecap="round" />
                {/* Candle body */}
                {isUp ? (
                  <rect x={x - barW / 2} y={bodyTop} width={barW} height={bodyH}
                    fill={upColor} rx="1.5" filter={isHovered ? 'url(#candle-shadow)' : undefined}
                    fillOpacity={isHovered ? 1 : 0.92} />
                ) : (
                  <>
                    <rect x={x - barW / 2} y={bodyTop} width={barW} height={bodyH}
                      fill={downColor} fillOpacity={isHovered ? 0.3 : 0.2} rx="1.5" />
                    <rect x={x - barW / 2} y={bodyTop} width={barW} height={bodyH}
                      fill="none" stroke={downColor} strokeWidth="1.5" rx="1.5"
                      filter={isHovered ? 'url(#candle-shadow)' : undefined} />
                  </>
                )}
              </g>
            );
          })}

          {patternBars.map(({ bar, pattern, globalIdx }) => {
            const x = toX(globalIdx);
            const isUp = bar.close >= bar.open;
            const labelY = isUp ? toY(bar.high) - 7 : toY(bar.low) + 15;
            const bullPat = ['Bull Engulf', 'Hammer'].includes(pattern);
            return (
              <text key={globalIdx} x={x} y={labelY} textAnchor="middle"
                fontSize="7.5" fontFamily="monospace" fontWeight="bold"
                fill={bullPat ? 'var(--color-ledger-green)' : 'var(--color-brick)'}>
                {pattern}
              </text>
            );
          })}

          {showVolume && bars.map((bar, i) => {
            const x = toX(i);
            const isUp = bar.close >= bar.open;
            const vh = toVolH(bar.volume ?? 0);
            const vy = volY0 + volAreaH - vh;
            return (
              <rect key={i} x={x - barW / 2} y={vy} width={barW} height={Math.max(1.5, vh)}
                fill={isUp ? '#1F6F50' : '#9A2B2B'} fillOpacity={hovered === i ? 0.75 : 0.45} rx="1" />
            );
          })}

          {showVolume && (
            <>
              <line x1={PAD_L} y1={volY0} x2={W - PAD_R} y2={volY0}
                stroke="var(--color-rule)" strokeWidth="0.5" />
              <text x={PAD_L - 6} y={volY0 + 12} textAnchor="end"
                fontSize="8.5" fontFamily="monospace" fill="var(--color-ink-soft)">
                {maxVol >= 1e7 ? `${(maxVol / 1e7).toFixed(0)}Cr` : maxVol >= 1e5 ? `${(maxVol / 1e5).toFixed(0)}L` : maxVol.toLocaleString()}
              </text>
              <text x={PAD_L - 6} y={volY0 + volAreaH - 2} textAnchor="end"
                fontSize="7.5" fontFamily="monospace" fill="var(--color-ink-soft)">0</text>
            </>
          )}
        </svg>
      </div>

      <p className="text-[10px] text-[var(--color-ink-soft)] font-tape">
        Filled candles = bullish (close &gt; open) · Hollow = bearish · Wicks = high/low range
        {maType !== 'none' && ` · Amber = ${maType}${maType === 'BB20' ? ' (±2σ Bollinger Bands)' : ''}`}
        {showVolume && ' · Volume bars at bottom'}
        {patternBars.length > 0 && ' · Patterns labelled on recent candles'}
        {usingRealOhlc ? ' · Real exchange OHLC' : ' · OHLC approximated from daily close data (real OHLC unavailable for this range)'}
      </p>
    </div>
  );
}

// ── Support & Resistance ───────────────────────────────────────────────────
function computeSupportResistance(series: HistoryPoint[], currentPrice: number): {
  supports: { level: number; strength: 'Strong' | 'Moderate' | 'Weak'; label: string }[];
  resistances: { level: number; strength: 'Strong' | 'Moderate' | 'Weak'; label: string }[];
} {
  if (series.length < 10) return { supports: [], resistances: [] };

  const prices = series.map(p => p.price);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);

  // Key levels: 52W high/low, round numbers, pivot points, recent swing highs/lows
  const levels: { level: number; label: string; count: number }[] = [];

  // Add series range endpoints
  levels.push({ level: minP, label: '52W Low', count: 3 });
  levels.push({ level: maxP, label: '52W High', count: 3 });

  // Find swing highs and lows (local extremes)
  const window = 5;
  for (let i = window; i < prices.length - window; i++) {
    const slice = prices.slice(i - window, i + window + 1);
    const localMax = Math.max(...slice);
    const localMin = Math.min(...slice);

    if (prices[i] === localMax) {
      // Check if level already exists nearby
      const existing = levels.find(l => Math.abs(l.level - prices[i]) / prices[i] < 0.008);
      if (existing) existing.count++;
      else levels.push({ level: prices[i], label: 'Swing High', count: 1 });
    }
    if (prices[i] === localMin) {
      const existing = levels.find(l => Math.abs(l.level - prices[i]) / prices[i] < 0.008);
      if (existing) existing.count++;
      else levels.push({ level: prices[i], label: 'Swing Low', count: 1 });
    }
  }

  // Recent lows: last 20 sessions
  const recent = prices.slice(-20);
  const recentLow = Math.min(...recent);
  const recentHigh = Math.max(...recent);
  const existL = levels.find(l => Math.abs(l.level - recentLow) / recentLow < 0.01);
  if (existL) existL.count += 2; else levels.push({ level: recentLow, label: 'Recent Low', count: 2 });
  const existH = levels.find(l => Math.abs(l.level - recentHigh) / recentHigh < 0.01);
  if (existH) existH.count += 2; else levels.push({ level: recentHigh, label: 'Recent High', count: 2 });

  // Add round number levels within the range
  const roundStep = maxP > 5000 ? 500 : maxP > 1000 ? 100 : maxP > 200 ? 50 : 10;
  const roundMin = Math.ceil(minP / roundStep) * roundStep;
  for (let r = roundMin; r <= maxP; r += roundStep) {
    const existing = levels.find(l => Math.abs(l.level - r) / r < 0.005);
    if (existing) existing.count++; else levels.push({ level: r, label: 'Round Number', count: 1 });
  }

  // Fibonacci retracements of the full range
  const fibLevels = [0.236, 0.382, 0.5, 0.618, 0.786].map(f => ({
    level: parseFloat((minP + (maxP - minP) * f).toFixed(2)),
    label: `Fib ${(f * 100).toFixed(1)}%`,
    count: 2,
  }));
  for (const fib of fibLevels) {
    const existing = levels.find(l => Math.abs(l.level - fib.level) / fib.level < 0.005);
    if (existing) { existing.count += 2; } else levels.push(fib);
  }

  // Separate into supports (below current) and resistances (above current)
  const getStrength = (count: number): 'Strong' | 'Moderate' | 'Weak' =>
    count >= 4 ? 'Strong' : count >= 2 ? 'Moderate' : 'Weak';

  const supports = levels
    .filter(l => l.level < currentPrice * 0.998)
    .sort((a, b) => b.level - a.level)
    .slice(0, 5)
    .map(l => ({ level: parseFloat(l.level.toFixed(2)), strength: getStrength(l.count), label: l.label }));

  const resistances = levels
    .filter(l => l.level > currentPrice * 1.002)
    .sort((a, b) => a.level - b.level)
    .slice(0, 5)
    .map(l => ({ level: parseFloat(l.level.toFixed(2)), strength: getStrength(l.count), label: l.label }));

  return { supports, resistances };
}

function SupportResistancePanel({ series, currentPrice }: { series: HistoryPoint[]; currentPrice: number | null }) {
  if (!currentPrice || series.length < 10) {
    return (
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <TrendingUp className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
          <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">Support & Resistance</h5>
        </div>
        <p className="text-[12px] text-[var(--color-ink-soft)]">Not enough price history to compute levels.</p>
      </div>
    );
  }

  const { supports, resistances } = computeSupportResistance(series, currentPrice);
  const strengthColor = (s: string) =>
    s === 'Strong' ? 'text-[var(--color-ledger-green)] bg-[var(--color-ledger-green-soft)]' :
    s === 'Moderate' ? 'text-amber-700 bg-amber-50' :
    'text-[var(--color-ink-soft)] bg-[var(--color-rule)]';

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-2">
        <TrendingUp className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
          Support &amp; Resistance
        </h5>
        <span className="ml-auto text-[10px] font-tape text-[var(--color-ink-soft)]/60">Computed · Swing + Fib levels</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Resistances */}
        <div>
          <p className="text-[11px] font-tape font-bold uppercase tracking-wider text-[var(--color-brick)] mb-2">Resistance Zones ↑</p>
          {resistances.length === 0 ? (
            <p className="text-[12px] text-[var(--color-ink-soft)]">No resistance zones above current price.</p>
          ) : (
            <div className="space-y-1.5">
              {resistances.map((r, i) => {
                const distPct = ((r.level - currentPrice) / currentPrice * 100).toFixed(1);
                return (
                  <div key={i} className="flex items-center gap-2 bg-[var(--color-brick-soft)]/30 border border-[var(--color-brick)]/15 rounded-lg px-3 py-2">
                    <span className="font-black font-tape text-[13px] text-[var(--color-brick)]">₹{r.level.toLocaleString('en-IN')}</span>
                    <span className="text-[10px] text-[var(--color-ink-soft)] font-tape ml-auto">+{distPct}%</span>
                    <span className={`text-[9px] font-black font-tape px-1.5 py-0.5 rounded uppercase tracking-wide ${strengthColor(r.strength)}`}>{r.strength}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Current price divider */}
        {/* Supports */}
        <div>
          <p className="text-[11px] font-tape font-bold uppercase tracking-wider text-[var(--color-ledger-green)] mb-2">Support Zones ↓</p>
          {supports.length === 0 ? (
            <p className="text-[12px] text-[var(--color-ink-soft)]">No support zones below current price.</p>
          ) : (
            <div className="space-y-1.5">
              {supports.map((s, i) => {
                const distPct = ((currentPrice - s.level) / currentPrice * 100).toFixed(1);
                return (
                  <div key={i} className="flex items-center gap-2 bg-[var(--color-ledger-green-soft)]/30 border border-[var(--color-ledger-green)]/15 rounded-lg px-3 py-2">
                    <span className="font-black font-tape text-[13px] text-[var(--color-ledger-green)]">₹{s.level.toLocaleString('en-IN')}</span>
                    <span className="text-[10px] text-[var(--color-ink-soft)] font-tape ml-auto">-{distPct}%</span>
                    <span className={`text-[9px] font-black font-tape px-1.5 py-0.5 rounded uppercase tracking-wide ${strengthColor(s.strength)}`}>{s.strength}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 border-t rule-line pt-3">
        <div className="flex-1 h-2 bg-[var(--color-rule)] rounded-full overflow-hidden relative">
          {supports.length > 0 && resistances.length > 0 && (() => {
            const rangeMin = supports[supports.length - 1]?.level ?? currentPrice * 0.9;
            const rangeMax = resistances[resistances.length - 1]?.level ?? currentPrice * 1.1;
            const pct = ((currentPrice - rangeMin) / (rangeMax - rangeMin) * 100);
            return (
              <div className="absolute left-0 top-0 h-full bg-gradient-to-r from-[var(--color-ledger-green)] to-[var(--color-brick)]"
                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
            );
          })()}
        </div>
        <span className="text-[10px] font-tape font-bold text-[var(--color-ink)]">
          CMP ₹{currentPrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
        </span>
      </div>
    </div>
  );
}

// ── Shareholding Pattern Panel ───────────────────────────────────────────
// Replaces the old "FII Activity" panel. That panel only ever showed NSE's
// market-wide FII/FPI cash-segment flows — never anything specific to the
// selected stock, since per-stock FII buy/sell flows aren't published in
// real time by NSE. This panel instead shows the stock's actual quarterly
// Promoter / FII / DII / Mutual Fund / Public shareholding split, sourced
// from Trendlyne (server-side via /api/stocks/shareholding).
interface ShareholdingQuarter {
  quarter: string;
  promoter: number | null;
  promoterPledged: number | null;
  fii: number | null;
  dii: number | null;
  mutualFunds: number | null;
  public: number | null;
}
interface ShareholdingData {
  companyName: string | null;
  latest: ShareholdingQuarter;
  history: ShareholdingQuarter[];
}

// Company profile — real business summary + sector/industry from Yahoo's
// assetProfile module. "Products" isn't a separate structured field
// anywhere on Yahoo/NSE, so rather than fabricate a product list, we
// surface the real business-summary text (which for almost every company
// names its main products/segments up front) and let it speak for itself.
interface CompanyProfile {
  description: string | null;
  sector: string | null;
  industry: string | null;
  website: string | null;
  employees: number | null;
  address: string | null;
}

function CompanyProfilePanel({ symbol }: { symbol: string }) {
  const [profile, setProfile] = useState<CompanyProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setProfile(null);
    setExpanded(false);
    fetch(`/api/stocks/profile?symbol=${symbol}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        if (d.success) setProfile(d.profile);
        else setError(d.error || 'Company profile unavailable.');
        setLoading(false);
      })
      .catch(() => { if (!cancelled) { setError('Company profile unavailable.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [symbol]);

  if (loading) {
    return (
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5">
        <div className="flex items-center gap-2 text-[var(--color-ink-soft)] py-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-[12px] font-tape">Loading company profile…</span>
        </div>
      </div>
    );
  }

  if (error || !profile || !profile.description) {
    return (
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5">
        <div className="flex items-center gap-2 mb-1">
          <Building2 className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
          <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">About</h5>
        </div>
        <p className="text-[11px] text-[var(--color-ink-soft)] font-tape py-2">
          {error || 'Company profile unavailable for this stock right now.'}
        </p>
      </div>
    );
  }

  const desc = profile.description;
  const isLong = desc.length > 420;
  const shown = expanded || !isLong ? desc : desc.slice(0, 420).trimEnd() + '…';

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <Building2 className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">About {symbol}</h5>
        {profile.sector && (
          <span className="text-[9px] font-tape font-bold uppercase tracking-wide bg-[var(--color-paper)] border rule-line px-2 py-0.5 rounded text-[var(--color-ink-soft)]">
            {profile.sector}
          </span>
        )}
        {profile.industry && (
          <span className="text-[9px] font-tape font-bold uppercase tracking-wide bg-[var(--color-paper)] border rule-line px-2 py-0.5 rounded text-[var(--color-ink-soft)]">
            {profile.industry}
          </span>
        )}
      </div>

      <p className="text-[12px] leading-relaxed text-[var(--color-ink)] font-tape">
        {shown}
        {isLong && (
          <button
            onClick={() => setExpanded(e => !e)}
            className="ml-1 text-[var(--color-brass)] font-bold underline"
          >
            {expanded ? 'Show less' : 'Read more'}
          </button>
        )}
      </p>

      {(profile.employees || profile.website || profile.address) && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1 border-t rule-line text-[10px] font-tape text-[var(--color-ink-soft)]">
          {profile.employees != null && <span>Employees: <strong className="text-[var(--color-ink)]">{profile.employees.toLocaleString('en-IN')}</strong></span>}
          {profile.address && <span>HQ: <strong className="text-[var(--color-ink)]">{profile.address}</strong></span>}
          {profile.website && (
            <a href={profile.website} target="_blank" rel="noopener noreferrer" className="text-[var(--color-brass)] underline font-bold">
              Official Website
            </a>
          )}
        </div>
      )}
    </div>
  );
}

// Real quarterly earnings, parsed directly from NSE's own filed XBRL
// document for each quarter (NSE Corporate Filings → Financial Results tab
// attaches an XBRL .xml per quarter — this is that same file, fetched and
// read server-side). No estimates, no Yahoo consensus figures — every
// number here is exactly what the company filed with the exchange. If a
// quarter's filing couldn't be parsed, it's shown as unavailable rather
// than filled in with a guess.
interface EarningsQuarterFinancials {
  revenue: number | null;
  totalIncome: number | null;
  profitBeforeTax: number | null;
  profitAfterTax: number | null;
  totalExpenses: number | null;
  eps: number | null;
  ebitda: number | null;
  financeCosts: number | null;
  depreciation: number | null;
}

interface EarningsQuarter {
  period: string | null;
  xbrl: string | null;
  audited: boolean;
  consolidated: boolean;
  financials: EarningsQuarterFinancials | null;
}

function EarningsPanel({ symbol }: { symbol: string }) {
  const [quarters, setQuarters] = useState<EarningsQuarter[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setQuarters([]);
    fetch(`/api/stocks/results?symbol=${symbol}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        if (d.success) setQuarters(d.quarters || []);
        else setError(d.error || 'Earnings data unavailable.');
        setLoading(false);
      })
      .catch(() => { if (!cancelled) { setError('Earnings data unavailable.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [symbol]);

  const fmtCr = (v: number | null | undefined) => {
    if (v == null) return '—';
    // Server already converts Lakhs/Crores-scale XBRL decimals to actual
    // rupees (see parseFinancialResultsXbrl's `scale` handling) — so this
    // is always a real rupee figure here; we just re-express it in crores
    // for display, which is the standard unit for these numbers.
    const cr = v / 1e7;
    return `₹${cr.toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`;
  };

  const parsableQuarters = quarters.filter(q => q.financials && q.financials.revenue != null);

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-3">
      <div className="flex items-center gap-2">
        <FileText className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">Quarterly Earnings</h5>
        <span className="ml-auto text-[9px] font-tape text-[var(--color-ink-soft)]/60 uppercase tracking-wide">
          Source: NSE filed results (XBRL)
        </span>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-[var(--color-ink-soft)] py-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-[12px] font-tape">Fetching filed results…</span>
        </div>
      )}

      {!loading && (error || quarters.length === 0) && (
        <p className="text-[11px] text-[var(--color-ink-soft)] font-tape py-2">
          {error || 'No parsable quarterly filings found for this stock right now.'}
        </p>
      )}

      {!loading && parsableQuarters.length >= 2 && (
        <EarningsInsightsChart quarters={parsableQuarters} />
      )}

      {!loading && quarters.length > 0 && (
        <div className="border rule-line rounded-lg overflow-hidden text-[11px]">
          <div className="bg-[var(--color-paper)] py-1.5 px-3 border-b rule-line grid grid-cols-4 font-bold text-[var(--color-ink-soft)] text-[10px] uppercase font-tape">
            <span>Quarter</span>
            <span className="text-right">Revenue</span>
            <span className="text-right">Net Profit</span>
            <span className="text-right">EPS</span>
          </div>
          <div className="divide-y divide-[var(--color-rule)]">
            {quarters.map((q, i) => (
              <div key={i} className="py-2 px-3 grid grid-cols-4 font-tape">
                <span className="font-semibold text-[var(--color-ink-soft)] flex items-center gap-1.5">
                  {q.period || `Q${i + 1}`}
                  <span className="text-[8px] font-black uppercase tracking-wide px-1 py-0.5 rounded bg-[var(--color-paper)] border rule-line text-[var(--color-ink-soft)]/80">
                    {q.consolidated ? 'Consol.' : 'Standalone'}
                  </span>
                </span>
                {q.financials ? (
                  <>
                    <span className="text-right font-bold text-[var(--color-ink)]">{fmtCr(q.financials.revenue)}</span>
                    <span
                      className="text-right font-bold"
                      style={{ color: (q.financials.profitAfterTax ?? 0) >= 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
                    >
                      {fmtCr(q.financials.profitAfterTax)}
                    </span>
                    <span className="text-right font-bold text-[var(--color-ink)]">{q.financials.eps != null ? `₹${q.financials.eps.toFixed(2)}` : '—'}</span>
                  </>
                ) : (
                  <span className="col-span-3 text-right text-[var(--color-ink-soft)] text-[10px]">Filing couldn't be parsed</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Revenue-vs-Net-Profit trend chart + computed insights for the earnings
// panel. Takes quarters newest-first (as the API returns them) and reverses
// to oldest→newest for a left-to-right reading chart.
function EarningsInsightsChart({ quarters }: { quarters: EarningsQuarter[] }) {
  const data = [...quarters].reverse();

  const shortPeriod = (p: string | null) => {
    if (!p) return '—';
    const d = new Date(p);
    if (isNaN(d.getTime())) return p;
    return d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
  };

  const revenues = data.map(q => q.financials?.revenue ?? 0);
  const profits = data.map(q => q.financials?.profitAfterTax ?? 0);
  const maxVal = Math.max(...revenues, ...profits, 1);
  const minVal = Math.min(0, ...profits, ...revenues);
  const span = maxVal - minVal || 1;

  const W = 640, H = 200, padTop = 10, padBottom = 26, padSide = 10;
  const plotH = H - padTop - padBottom;
  const scaleY = (v: number) => padTop + ((maxVal - v) / span) * plotH;
  const zeroY = scaleY(0);

  const groupW = (W - padSide * 2) / data.length;
  const barW = Math.max(6, Math.min(16, groupW / 3.2));

  // --- Insights (computed from whatever quarters we actually have) ---
  const latest = data[data.length - 1];
  const yoyBase = data.length >= 5 ? data[data.length - 5] : null; // same quarter, 4 filings back
  const yoy = yoyBase && yoyBase.financials?.revenue
    ? Number((((latest.financials!.revenue! - yoyBase.financials!.revenue!) / yoyBase.financials!.revenue!) * 100).toFixed(1))
    : null;

  const profitableCount = data.filter(q => (q.financials?.profitAfterTax ?? 0) > 0).length;

  const bestMargin = data.reduce<{ q: EarningsQuarter; margin: number } | null>((best, q) => {
    const rev = q.financials?.revenue;
    if (!rev) return best;
    const margin = (q.financials?.profitAfterTax ?? 0) / rev;
    return !best || margin > best.margin ? { q, margin } : best;
  }, null);

  return (
    <div className="space-y-3 bg-[var(--color-paper)] border rule-line rounded-lg p-3">
      <div className="flex items-center justify-between">
        <p className="text-[9px] font-tape font-bold uppercase tracking-wider text-[var(--color-ink-soft)]">Revenue vs Net Profit — last {data.length} quarters</p>
        <div className="flex items-center gap-3 text-[8px] font-tape font-bold uppercase tracking-wide text-[var(--color-ink-soft)]">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: 'var(--color-ink-soft)', opacity: 0.5 }} />
            Revenue
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: 'var(--color-ledger-green)' }} />
            Net Profit
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[170px]" preserveAspectRatio="none">
        <line x1={padSide} y1={zeroY} x2={W - padSide} y2={zeroY} stroke="var(--color-rule)" strokeWidth="1" />
        {data.map((q, i) => {
          const cx = padSide + i * groupW + groupW / 2;
          const rev = q.financials?.revenue ?? 0;
          const pat = q.financials?.profitAfterTax ?? 0;
          const revY = scaleY(rev);
          const patY = scaleY(pat);
          return (
            <g key={i}>
              <rect
                x={cx - barW - 2} y={Math.min(revY, zeroY)}
                width={barW} height={Math.max(1, Math.abs(zeroY - revY))}
                fill="var(--color-ink-soft)" opacity="0.5" rx="2"
              />
              <rect
                x={cx + 2} y={Math.min(patY, zeroY)}
                width={barW} height={Math.max(1, Math.abs(zeroY - patY))}
                fill={pat >= 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)'} rx="2"
              />
              <text
                x={cx} y={H - padBottom + 14} textAnchor="middle"
                style={{ fontSize: 8, fontWeight: 700, fill: 'var(--color-ink-soft)', fontFamily: 'inherit' }}
              >
                {shortPeriod(q.period)}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {yoy != null && (
          <InsightCard label="Revenue YoY" value={`${yoy >= 0 ? '+' : ''}${yoy}%`} positive={yoy >= 0} />
        )}
        <InsightCard label="Profitable Quarters" value={`${profitableCount} / ${data.length}`} positive={profitableCount > data.length / 2} />
        {bestMargin && (
          <InsightCard
            label="Best Margin Quarter"
            value={`${shortPeriod(bestMargin.q.period)} (${(bestMargin.margin * 100).toFixed(1)}%)`}
            positive={bestMargin.margin >= 0}
          />
        )}
      </div>
    </div>
  );
}

function InsightCard({ label, value, positive }: { label: string; value: string; positive: boolean }) {
  return (
    <div className="border rule-line rounded-lg px-3 py-2 bg-[var(--color-paper-raised)]">
      <p className="text-[8px] font-tape font-bold uppercase tracking-wider text-[var(--color-ink-soft)]">{label}</p>
      <p className="text-[13px] font-black font-tape mt-0.5" style={{ color: positive ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}>
        {value}
      </p>
    </div>
  );
}

function ShareholdingPatternPanel({ symbol }: { symbol: string }) {
  const [data, setData] = useState<ShareholdingData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    fetch(`/api/stocks/shareholding?symbol=${symbol}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        if (d.success) setData(d);
        else setError(d.error || 'Shareholding data unavailable.');
        setLoading(false);
      })
      .catch(() => { if (!cancelled) { setError('Shareholding data unavailable.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [symbol]);

  const fmtPct = (v: number | null) => (v == null ? '—' : `${v.toFixed(2)}%`);

  const latest = data?.latest;
  const previous = data?.history?.[1];

  // Trend arrow vs the previous quarter for a given category.
  const trend = (key: keyof ShareholdingQuarter): 'up' | 'down' | 'flat' | null => {
    if (!latest || !previous) return null;
    const cur = latest[key];
    const prev = previous[key];
    if (typeof cur !== 'number' || typeof prev !== 'number') return null;
    const diff = cur - prev;
    if (Math.abs(diff) < 0.005) return 'flat';
    return diff > 0 ? 'up' : 'down';
  };

  const TrendArrow = ({ t }: { t: 'up' | 'down' | 'flat' | null }) => {
    if (!t || t === 'flat') return null;
    return t === 'up'
      ? <TrendingUp className="w-2.5 h-2.5 text-[var(--color-ledger-green)] inline ml-1" />
      : <TrendingDown className="w-2.5 h-2.5 text-[var(--color-brick)] inline ml-1" />;
  };

  const tiles: { label: string; key: keyof ShareholdingQuarter; tone: string }[] = [
    { label: 'Promoter', key: 'promoter', tone: 'text-[var(--color-ink)]' },
    { label: 'Public', key: 'public', tone: 'text-[var(--color-ink-soft)]' },
  ];

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-2">
        <PieChart className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
          Shareholding Pattern
        </h5>
        <span className="ml-auto text-[10px] font-tape text-[var(--color-ink-soft)]/60">
          {latest ? latest.quarter : 'Per-stock · Trendlyne'}
        </span>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-[var(--color-ink-soft)] py-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-[12px] font-tape">Loading shareholding data…</span>
        </div>
      )}

      {error && !loading && (
        <div className="border border-dashed rule-line rounded-lg p-4 text-center">
          <p className="text-[12px] font-bold text-[var(--color-ink-soft)]">{error}</p>
          <a
            href={`https://www.nseindia.com/companies-listing/corporate-filings-shareholding-pattern?symbol=${symbol}`}
            target="_blank" rel="noopener noreferrer"
            className="text-[11px] font-tape text-[var(--color-ledger-green)] hover:underline mt-1 inline-flex items-center gap-1"
          >
            View on NSE <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </div>
      )}

      {data && latest && !loading && (
        <>
          {/* Latest quarter breakdown */}
          <div className="grid grid-cols-2 gap-2.5">
            {tiles.map(t => (
              <div key={t.key} className="bg-[var(--color-paper)] border rule-line rounded-lg px-2.5 py-2.5">
                <p className="text-[9px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wider truncate">{t.label}</p>
                <p className={`text-sm font-black font-tape mt-0.5 ${t.tone}`}>
                  {fmtPct(latest[t.key] as number | null)}
                  <TrendArrow t={trend(t.key)} />
                </p>
              </div>
            ))}
          </div>

          {/* Promoter pledge callout — only shown when non-zero, since a
              pledge above 0% is the one figure on this panel worth flagging. */}
          {latest.promoterPledged != null && latest.promoterPledged > 0 && (
            <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" />
              <p className="text-[11px] font-tape text-amber-800">
                {latest.promoterPledged.toFixed(2)}% of promoter holding is pledged as of {latest.quarter}.
              </p>
            </div>
          )}

          {/* Historical quarters table */}
          {data.history.length > 1 && (
            <div className="border rule-line rounded-xl overflow-hidden text-[11px]">
              <div className="bg-[var(--color-paper)] py-1.5 px-3 border-b rule-line grid grid-cols-3 font-bold text-[var(--color-ink-soft)] text-[10px] uppercase font-tape">
                <span>Quarter</span>
                <span className="text-right">Promoter</span>
                <span className="text-right">Public</span>
              </div>
              <div className="divide-y divide-[var(--color-rule)] max-h-48 overflow-y-auto custom-scrollbar">
                {data.history.slice(0, 12).map((q, i) => (
                  <div key={i} className="py-1.5 px-3 grid grid-cols-3 font-tape hover:bg-[var(--color-paper)] transition-colors">
                    <span className="text-[var(--color-ink-soft)]">{q.quarter}</span>
                    <span className="text-right text-[var(--color-ink)] font-bold">{fmtPct(q.promoter)}</span>
                    <span className="text-right text-[var(--color-ink-soft)] font-bold">{fmtPct(q.public)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-[10px] text-[var(--color-ink-soft)]/70 font-tape leading-relaxed">
            Quarterly shareholding disclosure, filed with the exchanges. Updated each quarter, not daily.
          </p>
        </>
      )}
    </div>
  );
}

// ── Sector & Peer Comparison ───────────────────────────────────────────────
interface PeerStock {
  symbol: string;
  name: string;
  ltp: number;
  pct1d: number;
  marketCap: number | null;
  pe: number | null;
}

function SectorPeerPanel({ symbol, currentPrice }: { symbol: string; currentPrice: number | null }) {
  const [sectorData, setSectorData] = useState<{
    sector: string | null; industry: string | null; macroSector: string | null;
    basicIndustry: string | null; peers: PeerStock[]; note?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSectorData(null);
    fetch(`/api/stocks/sector-peers?symbol=${symbol}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        if (d.success) setSectorData(d);
        else setError(d.error || 'Sector data unavailable.');
        setLoading(false);
      })
      .catch(() => { if (!cancelled) { setError('Sector data unavailable.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [symbol]);

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-2">
        <Layers className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
          Sector &amp; Peers
        </h5>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-[var(--color-ink-soft)] py-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-[12px] font-tape">Loading sector info…</span>
        </div>
      )}
      {error && !loading && (
        <p className="text-[12px] text-[var(--color-brick)]">{error}</p>
      )}

      {sectorData && !loading && (
        <>
          {/* Sector breadcrumbs */}
          <div className="flex flex-wrap gap-2 items-center">
            {sectorData.macroSector && (
              <span className="text-[11px] font-tape font-bold px-2 py-1 bg-[var(--color-ink)] text-white rounded-lg">{sectorData.macroSector}</span>
            )}
            {sectorData.sector && (
              <><span className="text-[var(--color-ink-soft)] text-[11px]">›</span>
              <span className="text-[11px] font-tape font-bold px-2 py-1 bg-[var(--color-paper)] border rule-line rounded-lg text-[var(--color-ink)]">{sectorData.sector}</span></>
            )}
            {sectorData.industry && (
              <><span className="text-[var(--color-ink-soft)] text-[11px]">›</span>
              <span className="text-[11px] font-tape font-bold px-2 py-1 bg-[var(--color-paper)] border rule-line rounded-lg text-[var(--color-ink)]">{sectorData.industry}</span></>
            )}
            {sectorData.basicIndustry && sectorData.basicIndustry !== sectorData.industry && (
              <><span className="text-[var(--color-ink-soft)] text-[11px]">›</span>
              <span className="text-[11px] font-tape px-2 py-1 text-[var(--color-ink-soft)]">{sectorData.basicIndustry}</span></>
            )}
          </div>

          {/* Peer comparison table */}
          {sectorData.peers.length > 0 ? (
            <div>
              <p className="text-[11px] font-tape font-bold uppercase tracking-wider text-[var(--color-ink-soft)] mb-2">Sector Peers Comparison</p>
              <div className="border rule-line rounded-xl overflow-hidden text-[11px]">
                <div className="bg-[var(--color-paper)] py-1.5 px-3 border-b rule-line grid grid-cols-4 font-bold text-[var(--color-ink-soft)] text-[10px] uppercase font-tape">
                  <span className="col-span-2">Company</span>
                  <span className="text-right">Price / 1D</span>
                  <span className="text-right">P/E</span>
                </div>
                {/* Current stock row (highlighted) */}
                <div className="py-2 px-3 grid grid-cols-4 font-tape bg-[var(--color-ledger-green-soft)]/40 border-b rule-line">
                  <div className="col-span-2">
                    <span className="font-black text-[var(--color-ink)] bg-[var(--color-ink)] text-white text-[9px] px-1.5 py-0.5 rounded mr-1">{symbol}</span>
                    <span className="text-[9px] text-[var(--color-ledger-green)] font-bold">← You</span>
                  </div>
                  <div className="text-right">
                    <p className="font-black text-[var(--color-ink)]">{currentPrice ? `₹${currentPrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '—'}</p>
                  </div>
                  <span className="text-right text-[var(--color-ink-soft)]">—</span>
                </div>
                <div className="divide-y divide-[var(--color-rule)] max-h-64 overflow-y-auto custom-scrollbar">
                  {sectorData.peers.map((peer, i) => (
                    <div key={i} className="py-2 px-3 grid grid-cols-4 font-tape hover:bg-[var(--color-paper)] transition-colors">
                      <div className="col-span-2">
                        <p className="font-black text-[var(--color-ink)] text-[11px]">{peer.symbol}</p>
                        <p className="text-[9px] text-[var(--color-ink-soft)] truncate max-w-[120px]">{peer.name}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-bold text-[var(--color-ink)]">₹{peer.ltp.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                        <p className={`text-[10px] font-bold ${peer.pct1d >= 0 ? 'text-[var(--color-ledger-green)]' : 'text-[var(--color-brick)]'}`}>
                          {peer.pct1d >= 0 ? '+' : ''}{peer.pct1d?.toFixed(2)}%
                        </p>
                      </div>
                      <span className="text-right text-[var(--color-ink)] self-center">{peer.pe != null ? peer.pe.toFixed(1) : '—'}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="border border-dashed rule-line rounded-lg p-4 text-center">
              <p className="text-[12px] font-bold text-[var(--color-ink-soft)]">
                {sectorData.note || 'No other NIFTY 500 stocks share this sector classification.'}
              </p>
              <p className="text-[11px] text-[var(--color-ink-soft)]/70 mt-1 leading-relaxed">
                {sectorData.note
                  ? 'Sector and industry labels above are still accurate — just the peer comparison table couldn\'t be built this time.'
                  : 'Peer comparisons need NSE\'s own index-membership data, which only covers broad-market indices — this sector may simply have too few listed peers in that universe.'}
              </p>
              <a href={`https://www.nseindia.com/companies-listing/corporate-filings-equity-listing?symbol=${symbol}`}
                target="_blank" rel="noopener noreferrer"
                className="text-[11px] font-tape text-[var(--color-ledger-green)] hover:underline mt-2 inline-flex items-center gap-1">
                View on NSE <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Insider Trades Panel ──────────────────────────────────────────────────
interface InsiderTrade {
  name: string;
  designation: string;
  type: 'Buy' | 'Sell' | string;
  qty: number;
  price: number;
  value: number;
  date: string;
}

function InsiderTradesPanel({ symbol }: { symbol: string }) {
  const [trades, setTrades] = useState<InsiderTrade[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);

  useEffect(() => {
    if (!symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setTrades([]);
    setSource(null);

    // Fetch insider trades from NSE; falls back to Trendlyne server-side if NSE is unavailable.
    fetch(`/api/stocks/insiders?symbol=${symbol}`)
      .then(r => r.json())
      .then(data => {
        if (cancelled) return;
        if (data.success && Array.isArray(data.trades)) {
          setTrades(data.trades.slice(0, 20));
          setSource(data.source || null);
        } else {
          setError(data.error || 'No insider trade data available.');
        }
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) { setError('Could not load insider trade data.'); setLoading(false); }
      });

    return () => { cancelled = true; };
  }, [symbol]);

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-3">
      <div className="flex items-center gap-2">
        <Users className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
          Insider Trades
        </h5>
        <span className="text-[10px] text-[var(--color-ink-soft)]/60 font-tape ml-auto">
          {source === 'trendlyne' ? 'Trendlyne (NSE fallback)' : 'NSE SAST / SEBI filings'}
        </span>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-[var(--color-ink-soft)] py-3">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-[12px] font-tape">Loading insider trades…</span>
        </div>
      )}

      {error && !loading && (
        <div className="border border-dashed rule-line rounded-lg p-4 text-center">
          <p className="text-[12px] font-bold text-[var(--color-ink-soft)]">{error}</p>
          <a
            href={`https://www.nseindia.com/companies-listing/corporate-filings-insider-trading?symbol=${symbol}`}
            target="_blank" rel="noopener noreferrer"
            className="text-[11px] font-tape text-[var(--color-ledger-green)] hover:underline mt-1 inline-flex items-center gap-1"
          >
            View on NSE <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </div>
      )}

      {!loading && trades.length > 0 && (
        <div className="border rule-line rounded-xl overflow-hidden text-[11px]">
          <div className="bg-[var(--color-paper)] py-1.5 px-3 border-b rule-line grid grid-cols-4 font-bold text-[var(--color-ink-soft)] text-[10px] uppercase font-tape">
            <span>Name</span>
            <span className="text-center">Type</span>
            <span className="text-right">Qty</span>
            <span className="text-right">Date</span>
          </div>
          <div className="divide-y divide-[var(--color-rule)] max-h-60 overflow-y-auto custom-scrollbar">
            {trades.map((t, i) => (
              <div key={i} className="py-2 px-3 grid grid-cols-4 font-tape hover:bg-[var(--color-paper)] transition-colors">
                <div>
                  <p className="font-semibold text-[var(--color-ink)] truncate max-w-[110px]">{t.name}</p>
                  <p className="text-[9px] text-[var(--color-ink-soft)] truncate max-w-[110px]">{t.designation}</p>
                </div>
                <span className={`text-center font-black self-center ${t.type === 'Buy' ? 'text-[var(--color-ledger-green)]' : 'text-[var(--color-brick)]'}`}>
                  {t.type}
                </span>
                <span className="text-right text-[var(--color-ink)] self-center">
                  {t.qty >= 1e5 ? `${(t.qty / 1e5).toFixed(2)}L` : t.qty.toLocaleString('en-IN')}
                </span>
                <span className="text-right text-[var(--color-ink-soft)] self-center">{t.date}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Quarterly Financial Results Panel ────────────────────────────────────
interface FinancialMetric {
  label: string;
  value: number | null;
  isCr?: boolean; // true = show in ₹ Cr, false = plain number (EPS)
  highlight?: boolean;
}

function QuarterlyResultsPanel({ symbol }: { symbol: string }) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    fetch(`/api/stocks/results?symbol=${symbol}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        if (d.success) setData(d);
        else setError(d.error || 'Financial results unavailable.');
        setLoading(false);
      })
      .catch(() => { if (!cancelled) { setError('Could not load results.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [symbol]);

  const fmtCr = (v: number | null) => {
    if (v == null) return '—';
    const cr = v / 1e7;
    return cr >= 1000
      ? `₹${(cr / 1000).toFixed(2)}K Cr`
      : `₹${cr.toFixed(2)} Cr`;
  };

  const lf = data?.latestFinancials;
  const latestPeriod = data?.quarters?.[0]?.period || '—';

  const metrics: FinancialMetric[] = lf ? [
    { label: 'Revenue',          value: lf.revenue,          isCr: true },
    { label: 'Total Income',     value: lf.totalIncome,      isCr: true },
    { label: 'EBITDA',           value: lf.ebitda,           isCr: true },
    { label: 'Finance Costs',    value: lf.financeCosts,     isCr: true },
    { label: 'Depreciation',     value: lf.depreciation,     isCr: true },
    { label: 'PBT',              value: lf.profitBeforeTax,  isCr: true, highlight: true },
    { label: 'PAT',              value: lf.profitAfterTax,   isCr: true, highlight: true },
    { label: 'EPS (Basic)',      value: lf.eps,              isCr: false },
  ].filter(m => m.value != null) : [];

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-3">
      <div className="flex items-center gap-2">
        <FileText className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
          Quarterly Results
        </h5>
        <span className="ml-auto text-[10px] font-tape text-[var(--color-ink-soft)]/60">
          {lf ? latestPeriod : 'NSE filings'}
        </span>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-[var(--color-ink-soft)] py-3">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-[12px] font-tape">Loading results…</span>
        </div>
      )}

      {error && !loading && (
        <div className="border border-dashed rule-line rounded-lg p-4 text-center">
          <p className="text-[12px] font-bold text-[var(--color-ink-soft)]">{error}</p>
          <a
            href={`https://www.nseindia.com/companies-listing/corporate-filings-financial-results?symbol=${symbol}`}
            target="_blank" rel="noopener noreferrer"
            className="text-[11px] font-tape text-[var(--color-ledger-green)] hover:underline mt-1 inline-flex items-center gap-1"
          >
            View on NSE <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </div>
      )}

      {/* Metrics grid from XBRL parse */}
      {!loading && lf && metrics.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {metrics.map(m => (
            <div key={m.label} className={`rounded-lg px-2.5 py-2 border rule-line ${m.highlight ? 'bg-[var(--color-paper)]' : 'bg-transparent'}`}>
              <p className="text-[9px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wider">{m.label}</p>
              <p className={`text-[13px] font-black font-tape mt-0.5 ${
                m.highlight
                  ? (m.value != null && m.value >= 0 ? 'text-[var(--color-ledger-green)]' : 'text-[var(--color-brick)]')
                  : 'text-[var(--color-ink)]'
              }`}>
                {m.isCr ? fmtCr(m.value) : (m.value != null ? `₹${m.value.toFixed(2)}` : '—')}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Filed quarters list — always shown if we have any rows */}
      {!loading && data?.quarters?.length > 0 && (
        <div className="border rule-line rounded-xl overflow-hidden text-[11px]">
          <div className="bg-[var(--color-paper)] py-1.5 px-3 border-b rule-line grid grid-cols-3 font-bold text-[var(--color-ink-soft)] text-[10px] uppercase font-tape">
            <span className="col-span-2">Period</span>
            <span className="text-right">Type</span>
          </div>
          <div className="divide-y divide-[var(--color-rule)] max-h-40 overflow-y-auto custom-scrollbar">
            {data.quarters.slice(0, 8).map((q: any, i: number) => (
              <div key={i} className="py-1.5 px-3 grid grid-cols-3 font-tape hover:bg-[var(--color-paper)] transition-colors">
                <span className="col-span-2 text-[var(--color-ink-soft)]">{q.period}</span>
                <span className="text-right">
                  <span className={`text-[9px] font-black px-1 py-0.5 rounded ${
                    q.audited ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'
                  }`}>
                    {q.audited ? 'Audited' : 'Unaudited'}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {!loading && !error && !lf && data?.quarters?.length === 0 && (
        <p className="text-[11px] text-[var(--color-ink-soft)] font-tape">No filed results found.</p>
      )}
    </div>
  );
}

// ── Bulk / Block Deals Panel ──────────────────────────────────────────────
interface Deal {
  client: string;
  type: 'Buy' | 'Sell' | string;
  qty: number;
  price: number;
  date: string;
  dealType: 'Bulk' | 'Block';
}

function BulkBlockDealsPanel({ symbol }: { symbol: string }) {
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);

  useEffect(() => {
    if (!symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDeals([]);
    setSource(null);

    fetch(`/api/stocks/deals?symbol=${symbol}`)
      .then(r => r.json())
      .then(data => {
        if (cancelled) return;
        if (data.success && Array.isArray(data.deals)) {
          setDeals(data.deals.slice(0, 20));
          setSource(data.source || null);
        } else {
          setError(data.error || 'No bulk/block deal data available.');
        }
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) { setError('Could not load deal data.'); setLoading(false); }
      });

    return () => { cancelled = true; };
  }, [symbol]);

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-3">
      <div className="flex items-center gap-2">
        <Layers className="w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
          Bulk &amp; Block Deals
        </h5>
        <span className="text-[10px] text-[var(--color-ink-soft)]/60 font-tape ml-auto">
          {source === 'trendlyne' ? 'Trendlyne (NSE fallback)' : 'NSE filings · last 30 days'}
        </span>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-[var(--color-ink-soft)] py-3">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-[12px] font-tape">Loading deals…</span>
        </div>
      )}

      {error && !loading && (
        <div className="border border-dashed rule-line rounded-lg p-4 text-center">
          <p className="text-[12px] font-bold text-[var(--color-ink-soft)]">{error}</p>
          <a
            href={`https://www.nseindia.com/companies-listing/corporate-filings-bulk-block-deals?symbol=${symbol}`}
            target="_blank" rel="noopener noreferrer"
            className="text-[11px] font-tape text-[var(--color-ledger-green)] hover:underline mt-1 inline-flex items-center gap-1"
          >
            View on NSE <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </div>
      )}

      {!loading && deals.length > 0 && (
        <div className="border rule-line rounded-xl overflow-hidden text-[11px]">
          <div className="bg-[var(--color-paper)] py-1.5 px-3 border-b rule-line grid grid-cols-5 font-bold text-[var(--color-ink-soft)] text-[10px] uppercase font-tape">
            <span className="col-span-2">Client</span>
            <span className="text-center">Type</span>
            <span className="text-right">Qty</span>
            <span className="text-right">Date</span>
          </div>
          <div className="divide-y divide-[var(--color-rule)] max-h-60 overflow-y-auto custom-scrollbar">
            {deals.map((d, i) => (
              <div key={i} className="py-2 px-3 grid grid-cols-5 font-tape hover:bg-[var(--color-paper)] transition-colors">
                <div className="col-span-2">
                  <p className="font-semibold text-[var(--color-ink)] truncate max-w-[130px]">{d.client}</p>
                  <span className={`text-[9px] font-black px-1 py-0.5 rounded ${d.dealType === 'Block' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
                    {d.dealType}
                  </span>
                </div>
                <span className={`text-center font-black self-center ${d.type === 'Buy' || d.type === 'BUY' ? 'text-[var(--color-ledger-green)]' : 'text-[var(--color-brick)]'}`}>
                  {d.type}
                </span>
                <span className="text-right text-[var(--color-ink)] self-center">
                  {d.qty >= 1e5 ? `${(d.qty / 1e5).toFixed(2)}L` : d.qty.toLocaleString('en-IN')}
                </span>
                <span className="text-right text-[var(--color-ink-soft)] self-center">{d.date}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function ScreenerSection({
  watchlist,
  onToggleWatchlist,
  selectedStockSymbol,
  setSelectedStockSymbol,
}: ScreenerSectionProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);

  // Recent search history — stored in localStorage, shown as quick-chips below the input
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('vault-recent-searches') || '[]').slice(0, 8); }
    catch { return []; }
  });
  const addToHistory = (symbol: string) => {
    setRecentSearches(prev => {
      const next = [symbol, ...prev.filter(s => s !== symbol)].slice(0, 8);
      try { localStorage.setItem('vault-recent-searches', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  // URL sharing — sync selectedStockSymbol to/from ?symbol= query param
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sym = params.get('symbol');
    if (sym && !selectedStockSymbol) setSelectedStockSymbol(sym.toUpperCase());
  }, []);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (selectedStockSymbol) url.searchParams.set('symbol', selectedStockSymbol);
    else url.searchParams.delete('symbol');
    window.history.replaceState(null, '', url.toString());
  }, [selectedStockSymbol]);

  // Ref for the search container — used to close the dropdown when user clicks
  // outside of it (e.g. on the Watch button). Without this, the dropdown stays
  // open and its z-50 layer blocks pointer events on the Watch button.
  const searchContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchResults([]);
        setSearchError(null);
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const [quote, setQuote] = useState<Quote | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);

  const [chartRange, setChartRange] = useState<ChartRange>('1mo');
  const [seriesMap, setSeriesMap] = useState<Partial<Record<ChartRange, HistoryPoint[]>>>({});
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [announcementsLoading, setAnnouncementsLoading] = useState(false);
  const [announcementsError, setAnnouncementsError] = useState<string | null>(null);

  const [fundamentals, setFundamentals] = useState<Fundamentals | null>(null);
  const [fundamentalsLoading, setFundamentalsLoading] = useState(false);
  const [fundamentalsError, setFundamentalsError] = useState<string | null>(null);
  const [fundamentalsSource, setFundamentalsSource] = useState<string | null>(null);
  const [fundamentalsNote, setFundamentalsNote] = useState<string | null>(null);

  // --- Live ticker search ---
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      setSearchError(null);
      return;
    }
    const delayDebounce = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(searchQuery)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Search failed');
        setSearchResults(data.quotes || []);
      } catch (err: any) {
        setSearchResults([]);
        setSearchError('Search is temporarily unavailable.');
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(delayDebounce);
  }, [searchQuery]);

  // --- Live quote (polls every 30s during market hours) ---
  useEffect(() => {
    if (!selectedStockSymbol) { setQuote(null); return; }
    let cancelled = false;
    setLoadingQuote(true);
    const fetchQuote = () => {
      fetch(`/api/stocks/quote?symbols=${selectedStockSymbol}`)
        .then(res => res.json())
        .then(data => { if (!cancelled) { setQuote(data.quotes?.[selectedStockSymbol] || null); setLoadingQuote(false); } })
        .catch(() => { if (!cancelled) { setQuote({ symbol: selectedStockSymbol, success: false, error: 'Live price unavailable right now.' }); setLoadingQuote(false); } });
    };
    fetchQuote();
    const interval = setInterval(fetchQuote, 30000); // poll every 30s
    return () => { cancelled = true; clearInterval(interval); };
  }, [selectedStockSymbol]);

  // --- Historical data ---
  useEffect(() => {
    if (!selectedStockSymbol) {
      setSeriesMap({});
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    setSeriesMap({});

    Promise.all([
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=1d`).then(r => r.json()),
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=1wk`).then(r => r.json()),
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=15d`).then(r => r.json()),
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=1mo`).then(r => r.json()),
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=2mo`).then(r => r.json()),
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=3mo`).then(r => r.json()),
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=6mo`).then(r => r.json()),
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=9mo`).then(r => r.json()),
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=ytd`).then(r => r.json()),
    ]).then(([oneDay, oneWeek, fifteenDay, oneMo, twoMo, threeMo, sixMo, nineMo, ytdData]) => {
      if (cancelled) return;
      if (!oneMo.success && !threeMo.success) {
        setHistoryError(oneMo.error || threeMo.error || 'Historical price data is temporarily unavailable.');
      }
      setSeriesMap(prev => ({
        ...prev,
        '1d':  oneDay.series    || [],
        '1wk': oneWeek.series   || [],
        '15d': fifteenDay.series || [],
        '1mo': oneMo.series     || [],
        '2mo': twoMo.series     || [],
        '3mo': threeMo.series   || [],
        '6mo': sixMo.series     || [],
        '9mo': nineMo.series    || [],
        'ytd': ytdData.series   || [],
      }));
    }).catch(() => {
      if (!cancelled) setHistoryError('Historical price data is temporarily unavailable.');
    }).finally(() => {
      if (!cancelled) setHistoryLoading(false);
    });

    const lazyRanges: ChartRange[] = ['6mo', '1y', '3y', '5y', 'max'];
    lazyRanges.forEach(range => {
      fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=${range}`)
        .then(r => r.json())
        .then(data => {
          if (cancelled) return;
          if (data.success && data.series?.length > 0) {
            setSeriesMap(prev => ({ ...prev, [range]: data.series }));
          }
        })
        .catch(() => {});
    });

    return () => { cancelled = true; };
  }, [selectedStockSymbol]);

  useEffect(() => {
    if (!selectedStockSymbol || seriesMap[chartRange] !== undefined) return;
    fetch(`/api/stocks/history?symbol=${selectedStockSymbol}&range=${chartRange}`)
      .then(r => r.json())
      .then(data => {
        if (data.success && data.series?.length > 0) {
          setSeriesMap(prev => ({ ...prev, [chartRange]: data.series }));
        }
      })
      .catch(() => {});
  }, [chartRange, selectedStockSymbol]);

  // --- Announcements ---
  useEffect(() => {
    if (!selectedStockSymbol) { setAnnouncements([]); return; }
    let cancelled = false;
    setAnnouncementsLoading(true);
    setAnnouncementsError(null);
    fetch(`/api/stocks/announcements?symbol=${selectedStockSymbol}`)
      .then(res => res.json())
      .then(data => {
        if (cancelled) return;
        if (!data.success) setAnnouncementsError(data.error || 'Filings feed unavailable.');
        setAnnouncements(data.announcements || []);
      })
      .catch(() => { if (!cancelled) setAnnouncementsError('Filings feed unavailable right now.'); })
      .finally(() => { if (!cancelled) setAnnouncementsLoading(false); });
    return () => { cancelled = true; };
  }, [selectedStockSymbol]);

  // --- Fundamentals (Finnhub → Yahoo Finance → NSE, whichever has real data) ---
  useEffect(() => {
    if (!selectedStockSymbol) {
      setFundamentals(null);
      setFundamentalsError(null);
      setFundamentalsSource(null);
      setFundamentalsNote(null);
      return;
    }
    let cancelled = false;
    setFundamentalsLoading(true);
    setFundamentalsError(null);
    fetch(`/api/stocks/fundamentals?symbol=${selectedStockSymbol}`)
      .then(res => res.json())
      .then(data => {
        if (cancelled) return;
        if (data.success && data.fundamentals) {
          setFundamentals(data.fundamentals);
          setFundamentalsSource(data.source || null);
          setFundamentalsNote(data.note || null);
        } else {
          setFundamentals(null);
          setFundamentalsError(data.error || 'Fundamentals are temporarily unavailable for this stock.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFundamentals(null);
          setFundamentalsError('Fundamentals are temporarily unavailable right now.');
        }
      })
      .finally(() => { if (!cancelled) setFundamentalsLoading(false); });
    return () => { cancelled = true; };
  }, [selectedStockSymbol]);

  // Yahoo's chart/history endpoint lags by ~1 day: history might end at 23 Jun
  // while the quote API already has 24 Jun's close. We detect this and inject
  // the quote close into the series so the chart and table both show the right date.
  const mergedSeriesMap = useMemo(() => {
    if (!quote || !quote.success || !quote.ltp) return seriesMap;
    const quoteDate: string = quote.quoteDate || '';
    if (!quoteDate) return seriesMap;

    const result: Partial<Record<ChartRange, HistoryPoint[]>> = { ...seriesMap };

    (['1d', '1mo', '3mo', '6mo', '1y', 'ytd'] as ChartRange[]).forEach(range => {
      const series = seriesMap[range];
      if (!series || series.length === 0) return;
      const lastDate = series[series.length - 1].date;
      // Only inject if quote date is strictly newer than last history point
      if (quoteDate <= lastDate) return;
      const prevPrice = series[series.length - 1].price;
      const pctChange = prevPrice
        ? Number((((quote.ltp - prevPrice) / prevPrice) * 100).toFixed(2))
        : 0;
      result[range] = [
        ...series,
        { date: quoteDate, price: Number(quote.ltp.toFixed(2)), pctChange },
      ];
    });

    return result;
  }, [seriesMap, quote]);

  const history1M = mergedSeriesMap['1mo'] || [];
  const history3M = mergedSeriesMap['3mo'] || [];
  const ratometer: RatometerResult | null = useMemo(
    () => (history1M.length > 0 && history3M.length > 0 ? computeRatometer(history1M, history3M) : null),
    [history1M, history3M]
  );
  const technicals: TechnicalsResult | null = useMemo(
    () => computeTechnicals(
      mergedSeriesMap as Partial<Record<string, HistoryPoint[]>>,
      quote && quote.success ? quote.fiftyTwoWeekHigh : null,
      quote && quote.success ? quote.fiftyTwoWeekLow : null
    ),
    [mergedSeriesMap, quote]
  );
  const isWatching = selectedStockSymbol ? watchlist.includes(selectedStockSymbol) : false;

  // --- Derive the accurate 1D change from the last two closed sessions ---
  const historyDerived1D: { chg: number; chgPct: number; prevClose: number } | null = (() => {
    if (history1M.length >= 2) {
      const prev = history1M[history1M.length - 2].price;
      const last = history1M[history1M.length - 1].price;
      const chg = Number((last - prev).toFixed(2));
      const chgPct = Number(((chg / prev) * 100).toFixed(2));
      return { chg, chgPct, prevClose: prev };
    }
    return null;
  })();

  // --- Derive YTD % change from ytd series ---
  const ytdDerived: { chgPct: number; startPrice: number; endPrice: number } | null = (() => {
    const ytdSeries = mergedSeriesMap['ytd'] || [];
    if (ytdSeries.length >= 2) {
      const startPrice = ytdSeries[0].price;
      const endPrice = ytdSeries[ytdSeries.length - 1].price;
      const chgPct = Number((((endPrice - startPrice) / startPrice) * 100).toFixed(2));
      return { chgPct, startPrice, endPrice };
    }
    // Fallback: use server-returned ytdPct from quote
    if (quote?.success && (quote as any).ytdPct != null) {
      return { chgPct: (quote as any).ytdPct, startPrice: 0, endPrice: quote.ltp };
    }
    return null;
  })();

  // Build liveRow for table: today's intraday price if market is currently open
  // (i.e. quoteDate matches today and quote price differs from close already in history)
  //
  // CORRECTED: the fallback when quote.quoteDate is missing used to be
  // `new Date().toISOString().slice(0, 10)` — the UTC date, which is wrong
  // for ~5.5 hours every night (IST is UTC+5:30). quote.quoteDate is now
  // always IST-correct server-side, so this fallback should match.
  const liveRow = (() => {
    if (!quote || !quote.success || !quote.ltp) return null;
    const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
    const quoteDate: string = quote.quoteDate || new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const lastMergedDate = history1M.length > 0 ? history1M[history1M.length - 1].date : '';
    // Only show as "live" if the quote price is different from what's already in merged history
    // (meaning the market is still open intraday — not a settled close)
    const alreadyInHistory = lastMergedDate === quoteDate &&
      Math.abs(history1M[history1M.length - 1].price - quote.ltp) < 0.01;
    if (alreadyInHistory) return null;
    return { date: quoteDate, price: quote.ltp, isLive: true };
  })();

  return (
    <div className="rounded-2xl overflow-hidden border rule-line shadow-sm">
      {/* Dark header matching watchlist */}
      <div className="bg-gradient-to-r from-[#0B0E14] to-[#111520] px-6 py-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h3 className="text-base font-display font-semibold text-white">Screener Terminal</h3>
            <p className="text-white/50 text-[12px] font-tape mt-0.5">
              Live NSE prices · Real exchange filings · Vault Ratometer
            </p>
          </div>

          <div ref={searchContainerRef} className="relative w-full sm:w-80">
            <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none">
              {searching ? (
                <Loader2 className="w-4 h-4 text-white/60 animate-spin" />
              ) : (
                <Search className="w-4 h-4 text-white/40" />
              )}
            </div>
            <input
              type="text"
              placeholder="Search NSE stocks (e.g. RELIANCE, TCS)…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
              className="w-full bg-white/10 border border-white/20 rounded-xl py-2 pl-10 pr-4 text-xs text-white placeholder-white/40 focus:bg-white/15 focus:outline-none focus:ring-2 focus:ring-white/20 focus:border-white/40 transition-all"
            />

            {/* Recent search chips — shown when search box is focused and empty */}
            {searchFocused && !searchQuery && recentSearches.length > 0 && searchResults.length === 0 && (
              <div className="absolute left-0 right-0 mt-2 bg-[var(--color-paper-raised)] border rule-line rounded-xl shadow-xl z-50 overflow-hidden p-3">
                <p className="text-[10px] font-tape font-bold text-[var(--color-ink-soft)] uppercase tracking-wider mb-2 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Recent
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {recentSearches.map(sym => (
                    <button key={sym} onClick={() => { setSelectedStockSymbol(sym); setSearchQuery(''); }}
                      className="text-[11px] font-tape font-bold px-2 py-1 rounded-lg bg-[var(--color-paper)] border rule-line text-[var(--color-ink)] hover:bg-[var(--color-ink)] hover:text-white transition-colors cursor-pointer">
                      {sym}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {searchError && (
              <p className="absolute mt-1 text-[12px] text-[var(--color-brick)] font-semibold">{searchError}</p>
            )}

            {searchResults.length > 0 && (
              <div className="absolute left-0 right-0 mt-2 bg-[var(--color-paper-raised)] border rule-line rounded-xl shadow-xl z-50 overflow-hidden divide-y divide-[var(--color-rule)] max-h-80 overflow-y-auto custom-scrollbar">
                {searchResults.map((item) => (
                  <div
                    key={item.symbol}
                    onClick={() => {
                      setSelectedStockSymbol(item.symbol);
                      addToHistory(item.symbol);
                      setSearchQuery('');
                      setSearchResults([]);
                    }}
                    className="flex items-center justify-between p-3 hover:bg-[var(--color-paper)] transition-colors cursor-pointer"
                  >
                    <div className="flex flex-col">
                      {/* Symbol prominent */}
                      <span className="font-tape font-black text-xs text-[var(--color-ink)] bg-[var(--color-ink)] text-white px-1.5 py-0.5 rounded self-start mb-0.5">
                        {item.symbol}
                      </span>
                      <span className="text-[12px] text-[var(--color-ink-soft)] line-clamp-1">{item.name}</span>
                    </div>
                    <span className="text-[12px] bg-[var(--color-paper)] text-[var(--color-ink)] px-2 py-0.5 rounded font-bold border rule-line font-tape">
                      {item.exchange}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Content area */}
      <div className="bg-[var(--color-paper-raised)] p-6">
      {selectedStockSymbol ? (
        <div className="space-y-6 animate-fadeIn">
          {/* Header card */}
          <div className="bg-[var(--color-paper)] border rule-line rounded-xl p-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="bg-[var(--color-ink)] text-white font-tape text-[13px] font-black px-2.5 py-0.5 rounded">
                  {selectedStockSymbol}
                </span>
                <h4 className="text-base font-bold text-[var(--color-ink)] font-display">
                  {quote && quote.success ? quote.name : selectedStockSymbol}
                </h4>
              </div>
              <p className="text-[var(--color-ink-soft)] text-xs mt-1">NSE-listed equity</p>
            </div>

            <div className="flex items-center gap-3 flex-wrap justify-end">
              <div className="text-right">
                <p className="text-[12px] text-[var(--color-ink-soft)] font-bold uppercase tracking-wider font-tape">Price · 1D Change</p>
                {loadingQuote ? (
                  <Loader2 className="w-4 h-4 text-[var(--color-ink)] animate-spin mt-1 inline-block" />
                ) : quote && quote.success ? (
                  <div className="flex items-center gap-1.5 justify-end mt-0.5 font-tape">
                    <span className="text-lg font-black text-[var(--color-ink)]">
                      ₹{quote.ltp.toLocaleString('en-IN')}
                    </span>
                    {(() => {
                      // CORRECTED: this used to prefer historyDerived1D
                      // (recomputed client-side from history1M[len-2] vs
                      // history1M[len-1]) over quote.chgPct. historyDerived1D
                      // doesn't check WHICH bar ended up last in the merged
                      // series, so depending on merge timing it can disagree
                      // with the server's own quote.chgPct — which is what
                      // PriceChart's 1D pill now uses via latestQuote. Prefer
                      // the server's number so every "1D change" on this page
                      // (header, chart pill, chart badge) reads identically.
                      const pct = quote.chgPct ?? historyDerived1D?.chgPct ?? 0;
                      return (
                        <span className="text-xs font-bold flex items-center"
                          style={{ color: pct >= 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}>
                          {pct >= 0 ? <TrendingUp className="w-3 h-3 mr-0.5" /> : <TrendingDown className="w-3 h-3 mr-0.5" />}
                          {pct >= 0 ? '+' : ''}{pct}%
                        </span>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 justify-end mt-0.5 text-[var(--color-brick)]">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span className="text-[13px] font-bold">Price unavailable</span>
                  </div>
                )}
              </div>

              {/* Share this stock URL */}
              <button
                type="button"
                onClick={() => {
                  const url = new URL(window.location.href);
                  url.searchParams.set('symbol', selectedStockSymbol);
                  navigator.clipboard?.writeText(url.toString()).then(() => {
                    const btn = document.getElementById('share-btn');
                    if (btn) { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Share'; }, 2000); }
                  });
                }}
                id="share-btn"
                className="py-2 px-3 rounded-xl text-xs font-black border rule-line text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] transition-all flex items-center gap-1.5 cursor-pointer bg-[var(--color-paper-raised)]"
              >
                <Share2 className="w-3.5 h-3.5" /> Share
              </button>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onToggleWatchlist(selectedStockSymbol); }}
                className={`py-2 px-4 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer ${
                  isWatching
                    ? 'bg-[var(--color-paper-raised)] border rule-line text-[var(--color-ink-soft)]'
                    : 'bg-[var(--color-ink)] text-white'
                }`}
              >
                {isWatching ? (
                  <><Check className="w-3.5 h-3.5" /> Watching</>
                ) : (
                  <><Plus className="w-3.5 h-3.5" /> Watch</>
                )}
              </button>
            </div>
          </div>

          {/* About the company — moved here, right below the name, per request */}
          <CompanyProfilePanel symbol={selectedStockSymbol} />

          {/* Price range tiles: Day Open / Prev Close / Day High/Low + 52W */}
          {quote && quote.success && (() => {
            // Daily Pivot Points: P=(H+L+C)/3  R1=2P-L  R2=P+(H-L)  S1=2P-H  S2=P-(H-L)
            const h = quote.dayHigh;
            const l = quote.dayLow;
            const c = (quote as any).prevClose || quote.ltp;
            const pivotP = h && l && c ? ((h + l + c) / 3) : null;
            const pivotR1 = pivotP && l ? (2 * pivotP - l) : null;
            const pivotR2 = pivotP && h && l ? (pivotP + (h - l)) : null;
            const pivotS1 = pivotP && h ? (2 * pivotP - h) : null;
            const pivotS2 = pivotP && h && l ? (pivotP - (h - l)) : null;
            const fmtPvt = (v: number | null) => v ? `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '—';
            // Day Open: the quote endpoint's dayOpen can come back null (Yahoo's
            // v7/meta open fields both frequently omit it for NSE symbols — see
            // server-side comment in /api/stocks/quote). When that happens, fall
            // back to the real intraday 1D series' first bar's own `open` field
            // — that's the actual exchange print for today's open, not the
            // first 5-minute bar's *close* (which can differ once price moves
            // within that first 5-minute window) and not a guess.
            const intraday1d = mergedSeriesMap['1d'] || [];
            const realDayOpen = (quote as any).dayOpen ?? (intraday1d[0] as any)?.open ?? null;
            return (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {[
                    { label: 'Day Open',   value: realDayOpen ? `₹${realDayOpen.toLocaleString('en-IN')}` : '—' },
                    { label: 'Prev Close', value: (quote as any).prevClose ? `₹${(quote as any).prevClose.toLocaleString('en-IN')}` : '—' },
                    { label: 'Day High',   value: quote.dayHigh  ? `₹${quote.dayHigh.toLocaleString('en-IN')}` : '—' },
                    { label: 'Day Low',    value: quote.dayLow   ? `₹${quote.dayLow.toLocaleString('en-IN')}` : '—' },
                    { label: '52W High',   value: quote.fiftyTwoWeekHigh ? `₹${quote.fiftyTwoWeekHigh.toLocaleString('en-IN')}` : '—' },
                    { label: '52W Low',    value: quote.fiftyTwoWeekLow  ? `₹${quote.fiftyTwoWeekLow.toLocaleString('en-IN')}` : '—' },
                  ].map(({ label, value }) => (
                    <div key={label} className="bg-[var(--color-paper)] border rule-line rounded-lg px-3 py-2.5">
                      <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-wider">{label}</p>
                      <p className="text-sm font-black font-tape text-[var(--color-ink)] mt-0.5">{value}</p>
                    </div>
                  ))}
                </div>
                {pivotP && (
                  <div className="bg-[var(--color-paper)] border rule-line rounded-xl p-4 space-y-2">
                    <p className="text-[11px] font-tape font-bold text-[var(--color-ink-soft)] uppercase tracking-wider">Daily Pivot Points <span className="text-[10px] font-normal opacity-60">· P=(H+L+C)/3 · CPR</span></p>
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {[
                        { label: 'S2', value: fmtPvt(pivotS2), tone: 'text-[var(--color-brick)]' },
                        { label: 'S1', value: fmtPvt(pivotS1), tone: 'text-[var(--color-brick)]' },
                        { label: 'Pivot', value: fmtPvt(pivotP), tone: 'text-[var(--color-brass)]' },
                        { label: 'R1', value: fmtPvt(pivotR1), tone: 'text-[var(--color-ledger-green)]' },
                        { label: 'R2', value: fmtPvt(pivotR2), tone: 'text-[var(--color-ledger-green)]' },
                      ].map(({ label, value, tone }) => (
                        <div key={label} className="text-center bg-[var(--color-paper-raised)] border rule-line rounded-lg px-2 py-2">
                          <p className="text-[10px] text-[var(--color-ink-soft)] font-tape font-bold uppercase">{label}</p>
                          <p className={`text-[13px] font-black font-tape mt-0.5 ${tone}`}>{value}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          {quote && !quote.success && (
            <div className="bg-[var(--color-brick-soft)] border border-[var(--color-brick)]/30 text-[var(--color-brick)] rounded-xl p-3 text-[13px] font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{quote.error} This usually means the live feed rate-limited the request — refresh in a moment.</span>
            </div>
          )}

          {/* Dual column layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-6">
              {/* Price chart */}
              <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-4">
                <div>
                  <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
                    Price Chart
                  </h5>
                  <p className="text-[12px] text-[var(--color-ink-soft)] mt-0.5">Real daily closes (intraday ticks on 1D) · select a range to view growth</p>
                </div>

                <PriceChart
                  seriesMap={mergedSeriesMap}
                  liveRow={liveRow}
                  latestQuote={quote && quote.success ? { ltp: quote.ltp, prevClose: quote.prevClose, chgPct: quote.chgPct, volume: (quote as any).volume ?? null } : null}
                  loading={historyLoading}
                  error={historyError}
                  chartRange={chartRange}
                  onRangeChange={setChartRange}
                />
              </div>

              <AnnouncementsFeed
                symbol={selectedStockSymbol}
                announcements={announcements}
                loading={announcementsLoading}
                error={announcementsError}
              />
            </div>

            <div className="lg:col-span-5 space-y-6">
              <VaultWheel result={ratometer} loading={historyLoading} />
              <RatometerDial result={ratometer} loading={historyLoading} />
            </div>
          </div>

          {/* Full-width Vault GPT stock brief — more horizontal room so the
              four paragraphs (funda/technicals/news/next move) wrap properly
              instead of being squeezed into the narrow 5-col sidebar. */}
          {selectedStockSymbol && (
            <StockAISummary
              symbol={selectedStockSymbol}
              quote={quote}
              fundamentals={fundamentals}
              technicals={technicals}
              ratometer={ratometer}
            />
          )}

          {/* Full-width Fundamentals & Technicals — more horizontal room for the data grid */}
          <FundamentalsTechnicalsPanel
            symbol={selectedStockSymbol}
            fundamentals={fundamentals}
            fundamentalsLoading={fundamentalsLoading}
            fundamentalsError={fundamentalsError}
            fundamentalsSource={fundamentalsSource}
            fundamentalsNote={fundamentalsNote}
            technicals={technicals}
          />

          {/* TradingView Interactive Chart */}
          <CandlestickPanel symbol={selectedStockSymbol} seriesMap={mergedSeriesMap} />

          {/* Real Quarterly Earnings (NSE XBRL) */}
          <EarningsPanel symbol={selectedStockSymbol} />

          {/* Support & Resistance + Shareholding Pattern */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SupportResistancePanel
              series={mergedSeriesMap['1y'] || mergedSeriesMap['6mo'] || mergedSeriesMap['3mo'] || []}
              currentPrice={quote?.success ? quote.ltp : null}
            />
            <ShareholdingPatternPanel symbol={selectedStockSymbol} />
          </div>

          {/* Sector & Peer Comparison */}
          <SectorPeerPanel symbol={selectedStockSymbol} currentPrice={quote?.success ? quote.ltp : null} />

          {/* Insider Trades + Bulk/Block Deals */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <InsiderTradesPanel symbol={selectedStockSymbol} />
            <BulkBlockDealsPanel symbol={selectedStockSymbol} />
          </div>
        </div>
      ) : (
        <div className="bg-[var(--color-paper)] border border-dashed rule-line rounded-xl p-10 text-center">
          <BarChart4 className="w-10 h-10 text-[var(--color-rule-strong)] mx-auto mb-3" />
          <p className="text-xs font-bold text-[var(--color-ink)]">No stock selected</p>
          <p className="text-[13px] text-[var(--color-ink-soft)] max-w-sm mx-auto mt-1 leading-relaxed">
            Search for any NSE-listed stock above, or pick a popular ticker below.
          </p>

          <div className="flex flex-wrap gap-2 justify-center mt-5 max-w-md mx-auto">
            {popularTickers.map(t => (
              <button
                key={t.symbol}
                onClick={() => { setSelectedStockSymbol(t.symbol); addToHistory(t.symbol); }}
                className="bg-[var(--color-paper-raised)] hover:bg-white text-[var(--color-ink)] text-[13px] font-black px-3 py-1.5 rounded-xl border rule-line cursor-pointer transition-colors font-tape"
              >
                {t.symbol}
              </button>
            ))}
          </div>
        </div>
      )}
      </div>
    </div>
  );
}