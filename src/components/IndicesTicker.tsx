import React, { useEffect, useState } from 'react';
import { TrendingUp, TrendingDown, Loader2 } from 'lucide-react';

interface IndexEntry {
  name: string;
  value?: number;
  change?: number;
  pct?: number;
  success: boolean;
  date?: string;
  reason?: string;
}

export default function IndicesTicker() {
  const [indices, setIndices] = useState<IndexEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const fetchIndices = () => {
      fetch('/api/indices')
        .then(res => res.json())
        .then(data => { if (!cancelled) { setIndices(data.indices || []); setLoading(false); } })
        .catch(() => { if (!cancelled) { setIndices([]); setLoading(false); } });
    };
    fetchIndices();
    const interval = setInterval(fetchIndices, 75000); // poll every 75s
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-[var(--color-ink-soft)] text-[11px] font-tape font-bold">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading indices…
      </div>
    );
  }

  if (indices.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-3">
      {indices.map((idx) => (
        <div key={idx.name} title={idx.date ? `Quote session: ${idx.date}` : idx.reason} className="flex items-center gap-2 bg-[var(--color-paper)] border rule-line rounded-lg px-3 py-1.5">
          <span className="text-[10px] font-bold text-[var(--color-ink-soft)] font-tape uppercase">{idx.name}</span>
          {idx.success && typeof idx.value === 'number' ? (
            <>
              <span className="text-xs font-black text-[var(--color-ink)] font-tape">{idx.value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
              <span
                className="text-[10px] font-bold font-tape flex items-center gap-0.5"
                style={{ color: (idx.pct ?? 0) >= 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
              >
                {(idx.pct ?? 0) >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                {(idx.pct ?? 0) >= 0 ? '+' : ''}{typeof idx.pct === 'number' ? idx.pct.toFixed(2) : '—'}%
              </span>
            </>
          ) : (
            <span title={idx.reason} className="text-[10px] text-[var(--color-ink-soft)] font-tape">Unavailable</span>
          )}
        </div>
      ))}
    </div>
  );
}
