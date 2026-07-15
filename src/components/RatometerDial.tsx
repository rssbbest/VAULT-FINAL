import React from 'react';
import { Loader2, Gauge } from 'lucide-react';
import type { RatometerResult } from '../utils/stockUtils';

interface RatometerDialProps {
  result: RatometerResult | null;
  loading: boolean;
}

export default function RatometerDial({ result, loading }: RatometerDialProps) {
  if (loading) {
    return (
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 flex items-center justify-center gap-2 text-[var(--color-ink-soft)] h-40">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span className="text-[11px] font-bold font-tape uppercase tracking-wider">Computing Ratometer…</span>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 text-center space-y-1">
        <Gauge className="w-6 h-6 text-[var(--color-rule-strong)] mx-auto" />
        <p className="text-xs font-bold text-[var(--color-ink)]">Ratometer needs more history</p>
        <p className="text-[10px] text-[var(--color-ink-soft)] max-w-xs mx-auto leading-relaxed">
          We need at least one month of real daily closes to compute this. Try again once the price feed has loaded.
        </p>
      </div>
    );
  }

  const dialColor =
    result.score >= 60 ? 'var(--color-ledger-green)' : result.score <= 40 ? 'var(--color-brick)' : 'var(--color-brass)';

  const positives = result.breakdown.filter(b => b.value >= 50);
  const negatives = result.breakdown.filter(b => b.value < 50);

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-4 animate-stampIn">
      <div className="flex justify-between items-start">
        <div>
          <h5 className="text-[11px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
            Vault Ratometer
          </h5>
          <p className="text-[10px] text-[var(--color-ink-soft)] mt-0.5">Price &amp; momentum score · 1M + 3M closes</p>
        </div>
        <span className="text-[9px] bg-[var(--color-brass-soft)] text-[var(--color-brass)] border border-[var(--color-brass)]/30 font-bold px-2 py-0.5 rounded uppercase tracking-wide font-tape">
          Real Data Only
        </span>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative w-20 h-20 shrink-0">
          <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
            <path
              stroke="var(--color-rule)"
              strokeWidth="3.5"
              fill="none"
              d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
            />
            <path
              stroke={dialColor}
              strokeDasharray={`${result.score}, 100`}
              strokeWidth="3.5"
              strokeLinecap="round"
              fill="none"
              d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-base font-black font-tape leading-none" style={{ color: dialColor }}>
              {result.score}
            </span>
            <span className="text-[7px] text-[var(--color-ink-soft)] font-bold uppercase mt-0.5 font-tape">/ 100</span>
          </div>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-bold text-[var(--color-ink)]">{result.label}</p>
          <p className="text-[10px] text-[var(--color-ink-soft)] leading-relaxed">{result.description}</p>
        </div>
      </div>

      {/* Score bars */}
      <div className="space-y-2.5 pt-3 border-t rule-line">
        {result.breakdown.map((b, idx) => (
          <div key={idx} className="space-y-1">
            <div className="flex justify-between text-[10px] font-bold">
              <span className="text-[var(--color-ink-soft)] font-tape">{b.name}</span>
              <span className="text-[var(--color-ink)] font-tape">{b.value}/100</span>
            </div>
            <div className="h-1.5 w-full bg-[var(--color-rule)] rounded-full overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{ width: `${b.value}%`, backgroundColor: b.value >= 50 ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* Positives & Negatives grouped below bars */}
      <div className="space-y-2.5 pt-3 border-t rule-line">
        {positives.length > 0 && (
          <div className="rounded-lg border border-[var(--color-ledger-green)]/30 bg-[var(--color-ledger-green)]/8 p-3 space-y-1.5">
            <p className="text-[9px] font-black font-tape uppercase tracking-widest text-[var(--color-ledger-green)]">✦ Positives</p>
            {positives.map((b, idx) => (
              <div key={idx} className="flex gap-2 items-start">
                <span className="text-[var(--color-ledger-green)] text-[10px] leading-none mt-px shrink-0">▲</span>
                <div className="text-[10px] font-tape leading-snug">
                  <span className="font-black text-[var(--color-ledger-green)]">{b.name}: </span>
                  <span className="font-bold text-[var(--color-ink)]">{b.detail}</span>
                </div>
              </div>
            ))}
          </div>
        )}
        {negatives.length > 0 && (
          <div className="rounded-lg border border-[var(--color-brick)]/30 bg-[var(--color-brick)]/8 p-3 space-y-1.5">
            <p className="text-[9px] font-black font-tape uppercase tracking-widest text-[var(--color-brick)]">✦ Negatives</p>
            {negatives.map((b, idx) => (
              <div key={idx} className="flex gap-2 items-start">
                <span className="text-[var(--color-brick)] text-[10px] leading-none mt-px shrink-0">▼</span>
                <div className="text-[10px] font-tape leading-snug">
                  <span className="font-black text-[var(--color-brick)]">{b.name}: </span>
                  <span className="font-bold text-[var(--color-ink)]">{b.detail}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <p className="text-[9px] text-[var(--color-ink-soft)] leading-relaxed pt-2 border-t rule-line">
        This score reflects price momentum and volatility only — it is not a fundamentals or valuation rating.
        Vault does not have a free, reliable source for real-time P/E, ROCE, or shareholding data, so it never fabricates those numbers.
      </p>
    </div>
  );
}