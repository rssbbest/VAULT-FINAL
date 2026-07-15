import React, { useState, useEffect } from 'react';
import { X, ChevronRight, Loader2, AlertTriangle, TrendingUp, TrendingDown, BarChart2 } from 'lucide-react';
import type { Quote } from '../types';

interface WatchlistCardProps {
  symbol: string;
  prefetchedQuote?: any | null;
  onSelect: () => void;
  onRemove: () => void;
}

// ---------------------------------------------------------------------------
// FIX: this card used to have its own /api/stocks/history fallback fetch —
// timed to fire 5s after mount if the batched quote hadn't arrived yet —
// used to derive 1D % change locally when quote.chgPct was missing. Server
// logs from a real 63-symbol watchlist load showed this was actively making
// things worse, not better:
//
//   1. quote.chgPct is ALWAYS present whenever the server reports
//      success:true (both the batched Yahoo path and the per-symbol
//      fallback compute it) — so this fallback almost never had anything
//      useful to contribute. It was dead weight in the success case.
//   2. Its own grace-period timer set `loading = false` independently of
//      whether the REAL quote had arrived. If the quote pipeline took
//      longer than the grace period (batching + retries can take a few
//      seconds under load), the card would render "Price unavailable"
//      prematurely — even though the real quote fetch was still in
//      flight and might succeed moments later.
//   3. Every card whose grace period elapsed fired a request that could
//      trigger a real NSE historical-data backfill call — so on a slow
//      page load, a large fraction of the watchlist would pile onto NSE
//      at once. Server logs showed NSE returning 503 to nearly every one
//      of these ("non-fatal — no gap-backfill this call" — i.e. harmless
//      to the history endpoint itself, but still needless load on an
//      already-strained NSE connection, for a value the card doesn't need).
//
// Fix: this card now shows exactly what the server's quote pipeline says,
// nothing else. "Loading" until prefetchedQuote arrives (success or
// failure), then render based on that result. No separate timer, no NSE
// calls, no premature "give up."
// ---------------------------------------------------------------------------

export default function WatchlistCard({ symbol, prefetchedQuote, onSelect, onRemove }: WatchlistCardProps) {
  const [quote, setQuote] = useState<Quote | null>(prefetchedQuote || null);
  const [loading, setLoading] = useState(!prefetchedQuote);

  // The only thing that ever ends "loading" now: the real quote arriving
  // from the server (via the batched quote-stream in App.tsx), whether it
  // succeeded or failed. No client-side timer, no independent fallback.
  useEffect(() => {
    if (prefetchedQuote) {
      setQuote(prefetchedQuote);
      setLoading(false);
    }
  }, [prefetchedQuote]);

  const displayChgPct = quote?.success ? quote.chgPct ?? null : null;
  const isPositive = displayChgPct === null ? null : displayChgPct >= 0;
  const changeColor = isPositive === null ? 'text-[var(--color-ink-soft)]' : isPositive ? 'text-[var(--color-ledger-green)]' : 'text-[var(--color-brick)]';
  const changeBg = isPositive === null ? '' : isPositive ? 'bg-[var(--color-ledger-green-soft)]' : 'bg-[var(--color-brick-soft)]';

  // Day range comes straight from the quote (dayHigh/dayLow), same as
  // before — this never depended on history1M in the first place.
  const rangeLow = quote?.success ? quote.dayLow : null;
  const rangeHigh = quote?.success ? quote.dayHigh : null;

  return (
    <div
      onClick={onSelect}
      className="relative bg-[var(--color-paper)] border rule-line hover:border-[var(--color-ink)]/30 hover:shadow-md rounded-xl p-4 cursor-pointer transition-all group overflow-hidden"
    >
      {/* Subtle left accent bar based on direction */}
      {!loading && quote?.success && (
        <div className={`absolute left-0 top-0 bottom-0 w-0.5 rounded-l-xl ${isPositive ? 'bg-[var(--color-ledger-green)]' : 'bg-[var(--color-brick)]'}`} />
      )}

      {/* Header row */}
      <div className="flex justify-between items-start mb-3">
        <div className="flex items-center gap-2">
          <span className="bg-[var(--color-ink)] text-white font-tape text-[12px] font-black px-2 py-0.5 rounded-md">
            {symbol}
          </span>
          <BarChart2 className="w-3 h-3 text-[var(--color-rule-strong)] group-hover:text-[var(--color-ink-soft)] transition-colors" />
        </div>
        <button
          onClick={(e) => { e.stopPropagation(); onRemove(); }}
          className="text-[var(--color-rule-strong)] hover:text-[var(--color-brick)] p-0.5 rounded transition-colors"
          title="Remove from watchlist"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Price block */}
      <div className="space-y-2">
        {loading ? (
          <div className="flex items-center gap-2 h-10">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--color-ink-soft)]" />
            <span className="text-[12px] text-[var(--color-ink-soft)] font-tape">Loading…</span>
          </div>
        ) : quote?.success && displayChgPct !== null ? (
          <>
            <div className="flex items-baseline justify-between">
              <span className="text-xl font-black text-[var(--color-ink)] font-tape tracking-tight">
                ₹{quote.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              <span className={`text-[12px] font-bold font-tape flex items-center gap-0.5 px-1.5 py-0.5 rounded-full ${changeColor} ${changeBg}`}>
                {isPositive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                {isPositive ? '+' : ''}{displayChgPct}%
              </span>
            </div>
            {/* Day range mini bar — bar position and L/H labels always come from the same pair of numbers */}
            {rangeHigh != null && rangeLow != null && (
              <div className="space-y-0.5">
                <div className="w-full h-1 bg-[var(--color-rule)] rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${isPositive ? 'bg-[var(--color-ledger-green)]' : 'bg-[var(--color-brick)]'}`}
                    style={{ width: `${Math.max(5, Math.min(95, ((quote.ltp - rangeLow) / Math.max(0.01, rangeHigh - rangeLow)) * 100))}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] text-[var(--color-ink-soft)] font-tape">
                  <span>L ₹{rangeLow.toLocaleString('en-IN')}</span>
                  <span>H ₹{rangeHigh.toLocaleString('en-IN')}</span>
                </div>
              </div>
            )}
          </>
        ) : (
          <span className="flex items-center gap-1.5 text-[var(--color-brick)] text-[13px] font-bold h-10">
            <AlertTriangle className="w-3.5 h-3.5" /> Price unavailable
          </span>
        )}
      </div>

      {/* Footer hint */}
      <div className="absolute bottom-2 right-3 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--color-ink-soft)] flex items-center gap-0.5 text-[10px] font-bold font-tape">
        <span>Open in Screener</span>
        <ChevronRight className="w-3 h-3" />
      </div>
    </div>
  );
}