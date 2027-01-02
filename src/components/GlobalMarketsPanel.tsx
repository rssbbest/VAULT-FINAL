import React, { useEffect, useState, useCallback, useRef } from 'react';
import { TrendingUp, TrendingDown, Loader2, RefreshCw } from 'lucide-react';

interface Entry {
  name: string;
  value: number;
  pct: number;
  success: boolean;
  date?: string;
  timestamp?: number;
}

// Flag emojis + colors for each market
const INDEX_META: Record<string, { flag: string; color: string }> = {
  'S&P 500':    { flag: '🇺🇸', color: '#3B82F6' },
  'NASDAQ':     { flag: '🇺🇸', color: '#6366F1' },
  'DOW JONES':  { flag: '🇺🇸', color: '#8B5CF6' },
  'NIKKEI 225': { flag: '🇯🇵', color: '#EF4444' },
  'HANG SENG':  { flag: '🇭🇰', color: '#F97316' },
  'DAX':        { flag: '🇩🇪', color: '#EAB308' },
  'FTSE 100':   { flag: '🇬🇧', color: '#06B6D4' },
};

const COMMODITY_META: Record<string, { icon: string; color: string }> = {
  'GOLD':        { icon: '🥇', color: '#F59E0B' },
  'SILVER':      { icon: '🥈', color: '#94A3B8' },
  'CRUDE OIL':   { icon: '🛢️', color: '#78716C' },
  'NATURAL GAS': { icon: '🔥', color: '#F97316' },
};

// Market hours: 9:15 AM – 3:30 PM IST (UTC+5:30)
function isMarketHours(): boolean {
  const now = new Date();
  const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const h = ist.getHours();
  const m = ist.getMinutes();
  const minutes = h * 60 + m;
  const open  = 9 * 60 + 15;
  const close = 15 * 60 + 30;
  const day = ist.getDay();
  return day >= 1 && day <= 5 && minutes >= open && minutes <= close;
}

const POLL_INTERVAL_MS = 75_000; // 75 seconds

function IndexRow({ entry }: { entry: Entry }) {
  const isUp = entry.pct >= 0;
  const meta = INDEX_META[entry.name] || { flag: '🌐', color: '#6B7280' };
  return (
    <div title={entry.date ? `Quote session: ${entry.date}` : "Quote unavailable"} className="flex items-center justify-between py-2 px-3 rounded-xl hover:bg-white/5 transition-colors group">
      <div className="flex items-center gap-2.5">
        <span className="text-base leading-none">{meta.flag}</span>
        <span className="text-[12px] font-bold text-[var(--color-ink-soft)] font-tape uppercase tracking-wide group-hover:text-[var(--color-ink)] transition-colors">
          {entry.name}
        </span>
      </div>
      {entry.success ? (
        <div className="flex items-center gap-2.5 text-right">
          <span className="text-[13px] font-black text-[var(--color-ink)] font-tape tabular-nums">
            {entry.value.toLocaleString('en-US', { maximumFractionDigits: 2 })}
          </span>
          <span
            className="text-[12px] font-bold font-tape flex items-center gap-0.5 min-w-[56px] justify-end tabular-nums"
            style={{ color: isUp ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
          >
            {isUp ? <TrendingUp className="w-3 h-3 shrink-0" /> : <TrendingDown className="w-3 h-3 shrink-0" />}
            {isUp ? '+' : ''}{entry.pct.toFixed(2)}%
          </span>
        </div>
      ) : (
        <span className="text-[12px] text-[var(--color-ink-soft)] font-tape">—</span>
      )}
    </div>
  );
}

function CommodityRow({ entry }: { entry: Entry }) {
  const isUp = entry.pct >= 0;
  const meta = COMMODITY_META[entry.name] || { icon: '📦', color: '#6B7280' };
  return (
    <div title={entry.date ? `Quote session: ${entry.date}` : "Quote unavailable"} className="flex items-center justify-between py-2 px-3 rounded-xl hover:bg-white/5 transition-colors group">
      <div className="flex items-center gap-2.5">
        <span className="text-base leading-none">{meta.icon}</span>
        <span className="text-[12px] font-bold text-[var(--color-ink-soft)] font-tape uppercase tracking-wide group-hover:text-[var(--color-ink)] transition-colors">
          {entry.name}
        </span>
      </div>
      {entry.success ? (
        <div className="flex items-center gap-2.5 text-right">
          <span className="text-[13px] font-black text-[var(--color-ink)] font-tape tabular-nums">
            ${entry.value.toLocaleString('en-US', { maximumFractionDigits: 2 })}
          </span>
          <span
            className="text-[12px] font-bold font-tape flex items-center gap-0.5 min-w-[56px] justify-end tabular-nums"
            style={{ color: isUp ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
          >
            {isUp ? <TrendingUp className="w-3 h-3 shrink-0" /> : <TrendingDown className="w-3 h-3 shrink-0" />}
            {isUp ? '+' : ''}{entry.pct.toFixed(2)}%
          </span>
        </div>
      ) : (
        <span className="text-[12px] text-[var(--color-ink-soft)] font-tape">—</span>
      )}
    </div>
  );
}

function VixCard({ entry }: { entry: Entry }) {
  if (!entry.success) return null;
  const v = entry.value;
  const isUp = entry.pct >= 0;
  const level   = v > 25 ? 'HIGH FEAR' : v > 16 ? 'ELEVATED' : 'CALM';
  const color   = v > 25 ? '#EF4444'  : v > 16  ? '#F97316'  : '#10B981';
  const barPct  = Math.min((v / 40) * 100, 100);
  return (
    <div
      className="rounded-xl p-3 border"
      style={{ borderColor: color + '30', background: color + '0D' }}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <span className="text-base">🌡️</span>
          <div>
            <p className="text-[11px] font-bold font-tape uppercase tracking-wider text-[var(--color-ink-soft)]">India VIX</p>
            <p className="text-[10px] font-bold font-tape" style={{ color }}>Fear Gauge · {level}</p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-[19px] font-black font-tape leading-none tabular-nums" style={{ color }}>{v.toFixed(2)}</p>
          <p className="text-[11px] font-bold font-tape tabular-nums" style={{ color }}>
            {isUp ? '▲' : '▼'} {Math.abs(entry.pct).toFixed(2)}%
          </p>
        </div>
      </div>
      <div className="h-1 rounded-full bg-white/10 overflow-hidden">
        <div className="h-full rounded-full transition-all duration-700" style={{ width: `${barPct}%`, backgroundColor: color }} />
      </div>
      <div className="flex justify-between mt-1">
        <span className="text-[10px] font-tape text-[var(--color-ink-soft)]">0 — Calm</span>
        <span className="text-[10px] font-tape text-[var(--color-ink-soft)]">40 — Panic</span>
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] text-[var(--color-ink-soft)] font-tape font-bold uppercase tracking-widest px-3 pt-1 pb-0.5">
      {children}
    </p>
  );
}

export default function GlobalMarketsPanel() {
  const [indices, setIndices]         = useState<Entry[]>([]);
  const [commodities, setCommodities] = useState<Entry[]>([]);
  const [vix, setVix]                 = useState<Entry | null>(null);
  const [loading, setLoading]         = useState(true);
  const [errored, setErrored]         = useState(false);
  const [retryKey, setRetryKey]       = useState(0);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchAll = useCallback(async () => {
    if (document.visibilityState === 'hidden') return;
    setLoading(true);
    setErrored(false);
    try {
      const r = await fetch('/api/global-markets');
      if (!r.ok) throw new Error(`status ${r.status}`);
      const data = await r.json();

      setIndices((data.indices || []).map((x: any) => ({
        name: x.name, value: x.value, pct: x.pct, date: x.date, timestamp: x.timestamp, success: x.success === true && Number.isFinite(x.value) && Number.isFinite(x.pct),
      })));
      setCommodities((data.commodities || []).map((x: any) => ({
        name: x.name, value: x.value, pct: x.pct, date: x.date, timestamp: x.timestamp, success: x.success === true && Number.isFinite(x.value) && Number.isFinite(x.pct),
      })));
      setVix(data.vix ? {
        name: 'INDIA VIX', value: data.vix.value, pct: data.vix.pct, date: data.vix.date, timestamp: data.vix.timestamp, success: data.vix.success === true && Number.isFinite(data.vix.value) && Number.isFinite(data.vix.pct),
      } : null);

      const anyOk = (data.indices || []).some((x: any) => x.success) || (data.commodities || []).some((x: any) => x.success) || (data.vix?.success);
      setErrored(!anyOk);
      const times = [...(data.indices || []), ...(data.commodities || []), data.vix].filter((x: any) => x?.success && Number.isFinite(x.timestamp)).map((x: any) => x.timestamp);
      setLastUpdated(times.length ? new Date(Math.max(...times) * 1000) : null);
    } catch {
      setErrored(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial fetch + auto-refresh during market hours
  useEffect(() => {
    fetchAll();

    const startPolling = () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      {
        intervalRef.current = setInterval(() => {
          if (document.visibilityState !== 'hidden') fetchAll();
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
          <span className="text-base">🌐</span>
          <h5 className="text-[13px] font-bold text-[var(--color-ink)] uppercase tracking-widest font-tape">
            Global Markets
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

      <div className="p-3 space-y-3">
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

        {!loading && !errored && (
          <>
            {vix?.success && <VixCard entry={vix} />}

            {indices.length > 0 && (
              <div>
                <SectionLabel>🌍 Global Indices</SectionLabel>
                <div className="space-y-0">
                  {indices.map(e => <IndexRow key={e.name} entry={e} />)}
                </div>
              </div>
            )}

            {commodities.length > 0 && (
              <div className="border-t rule-line pt-2">
                <SectionLabel>💎 Commodities</SectionLabel>
                <div className="space-y-0">
                  {commodities.map(e => <CommodityRow key={e.name} entry={e} />)}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}