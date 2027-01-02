import React, { useEffect, useState, useCallback, useRef } from 'react';
import { TrendingUp, TrendingDown, Loader2, RefreshCw, ExternalLink } from 'lucide-react';

interface Entry {
  name: string;
  value: number;
  pct: number;
  success: boolean;
  date?: string;
  timestamp?: number;
}

// Icon + accent color for each tile.
const META: Record<string, { icon: string; color: string }> = {
  'NIFTY 50':   { icon: '📈', color: '#10B981' },
  'SENSEX':     { icon: '🏛️', color: '#3B82F6' },
  'NIFTY BANK': { icon: '🏦', color: '#8B5CF6' },
  'USD/INR':    { icon: '💵', color: '#EAB308' },
};

// GIFT NIFTY is no longer fetched as live data — there is no free public
// feed for the real NSE IX futures contract, so it used to just mirror the
// NIFTY 50 tile as a proxy (same number, twice). Instead we link out to an
// authentic source that actually carries the real GIFT City / NSE IX quote.
// (NSE IX's own site does not reliably serve this page, so we point to
// TradingView's GIFT Nifty futures quote instead.)
const GIFT_NIFTY_URL = 'https://www.tradingview.com/symbols/NSEIX-NIFTY1!/';

function GiftNiftyTile() {
  return (
    <a
      href={GIFT_NIFTY_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-2xl border rule-line p-3 bg-[var(--color-paper)] hover:shadow-sm transition-shadow flex flex-col justify-between min-h-[96px] cursor-pointer group"
    >
      <div className="flex items-center gap-1.5 mb-2">
        <span className="text-base leading-none shrink-0">🎁</span>
        <span className="text-[11px] font-bold text-[var(--color-ink-soft)] font-tape uppercase tracking-wide truncate">
          GIFT NIFTY
        </span>
      </div>
      <div className="flex items-center gap-1 text-[var(--color-ink-soft)] group-hover:text-[var(--color-ink)] transition-colors">
        <span className="text-[12px] font-tape font-bold">View on TradingView</span>
        <ExternalLink className="w-3 h-3 shrink-0" />
      </div>
    </a>
  );
}

// Market hours: 9:15 AM – 3:30 PM IST, Mon–Fri
// Uses UTC offset arithmetic (IST = UTC+5:30) instead of toLocaleString()
// which can silently fall back to local time in some JS environments.
function isMarketHours(): boolean {
  const nowUtcMs = Date.now();
  const istMs = nowUtcMs + (5 * 60 + 30) * 60 * 1000; // UTC+5:30
  const ist = new Date(istMs);
  const day = ist.getUTCDay(); // 0=Sun … 6=Sat
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const open  = 9 * 60 + 15;  // 9:15 AM IST
  const close = 15 * 60 + 30; // 3:30 PM IST
  return day >= 1 && day <= 5 && minutes >= open && minutes <= close;
}

const POLL_INTERVAL_MS = 75_000; // 75 seconds

function Tile({ entry }: { entry: Entry }) {
  const isUp = entry.pct >= 0;
  const meta = META[entry.name] || { icon: '🇮🇳', color: '#6B7280' };
  const isRate = entry.name === 'USD/INR';

  // Shorten long names for the label
  const displayName = entry.name === 'NIFTY BANK' ? 'NIFTY BNK' : entry.name;

  return (
    <div title={entry.date ? `Quote session: ${entry.date}` : "Quote unavailable"} className="rounded-2xl border rule-line p-3 bg-[var(--color-paper)] hover:shadow-sm transition-shadow flex flex-col justify-between min-h-[96px]">
      {/* Header row */}
      <div className="flex items-center gap-1.5 mb-2">
        <span className="text-base leading-none shrink-0">{meta.icon}</span>
        <span className="text-[11px] font-bold text-[var(--color-ink-soft)] font-tape uppercase tracking-wide truncate">
          {displayName}
        </span>
      </div>

      {/* Value block — stacked so it never overflows */}
      {entry.success ? (
        <div className="flex flex-col gap-0.5">
          <span className="text-[15px] font-black text-[var(--color-ink)] font-tape tabular-nums leading-tight">
            {isRate
              ? `₹${entry.value.toFixed(2)}`
              : entry.value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
          </span>
          <span
            className="text-[11px] font-bold font-tape flex items-center gap-0.5 tabular-nums"
            style={{ color: isUp ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
          >
            {isUp ? <TrendingUp className="w-3 h-3 shrink-0" /> : <TrendingDown className="w-3 h-3 shrink-0" />}
            {isUp ? '+' : ''}{entry.pct.toFixed(2)}%
          </span>
        </div>
      ) : (
        <span className="text-[13px] text-[var(--color-ink-soft)] font-tape">—</span>
      )}
    </div>
  );
}

export default function IndianMarketsPanel() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [errored, setErrored] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchAll = useCallback(async () => {
    if (document.visibilityState === 'hidden') return;
    setLoading(true);
    setErrored(false);
    try {
      const r = await fetch('/api/indices');
      if (!r.ok) throw new Error(`status ${r.status}`);
      const data = await r.json();
      const mapped: Entry[] = (data.indices || [])
        .filter((x: any) => x.name !== 'GIFT NIFTY')
        .map((x: any) => ({
          name: x.name, value: x.value, pct: x.pct, date: x.date, timestamp: x.timestamp, success: x.success === true && Number.isFinite(x.value) && Number.isFinite(x.pct),
        }));
      setEntries(mapped);
      const anyOk = mapped.some(e => e.success);
      setErrored(!anyOk);
      const times = mapped.filter((x: any) => x?.success && Number.isFinite(x.timestamp)).map((x: any) => x.timestamp);
      setLastUpdated(times.length ? new Date(Math.max(...times) * 1000) : null);
    } catch {
      setErrored(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();

    const startPolling = () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      {
        intervalRef.current = setInterval(() => {
          if (document.visibilityState !== 'hidden' && isMarketHours()) fetchAll();
        }, POLL_INTERVAL_MS);
      }
    };

    startPolling();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchAll();
        startPolling();
      } else {
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
          intervalRef.current = null;
        }
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [fetchAll, retryKey]);

  const fmtTime = (d: Date) =>
    d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b rule-line">
        <div className="flex items-center gap-2">
          <span className="text-base">🇮🇳</span>
          <h5 className="text-[13px] font-bold text-[var(--color-ink)] uppercase tracking-widest font-tape">
            Indian Markets
          </h5>
        </div>
        <div className="flex items-center gap-2">
          {lastUpdated && !loading && (
            <span className="text-[10px] text-[var(--color-ink-soft)] font-tape">
              Latest quote: {lastUpdated.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} {fmtTime(lastUpdated)}
            </span>
          )}
          <button
            onClick={() => setRetryKey(c => c + 1)}
            className="text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="p-3">
        {loading && (
          <div className="flex items-center gap-2 py-4 justify-center text-[var(--color-ink-soft)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span className="text-xs font-tape">Fetching market data…</span>
          </div>
        )}

        {!loading && errored && (
          <div className="py-3 text-center space-y-2">
            <p className="text-[13px] text-[var(--color-ink-soft)]">Temporarily unavailable.</p>
            <button
              onClick={() => setRetryKey(c => c + 1)}
              className="text-[11px] font-tape font-bold text-[var(--color-ledger-green)] hover:underline cursor-pointer"
            >
              Try again
            </button>
          </div>
        )}

        {/* 5 tiles in a single responsive row — stacked values so nothing clips */}
        {!loading && !errored && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {entries.map(e => <Tile key={e.name} entry={e} />)}
            <GiftNiftyTile />
          </div>
        )}
      </div>
    </div>
  );
}