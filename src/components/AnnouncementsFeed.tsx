import React from 'react';
import { Loader2, AlertTriangle, FileText, ArrowUpRight, Inbox } from 'lucide-react';
import type { Announcement } from '../types';

interface AnnouncementsFeedProps {
  symbol: string;
  announcements: Announcement[];
  loading: boolean;
  error: string | null;
}

export default function AnnouncementsFeed({ symbol, announcements, loading, error }: AnnouncementsFeedProps) {
  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-4">
      <div className="flex justify-between items-center">
        <h5 className="text-[11px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
          Exchange Filings &amp; Announcements
        </h5>
      </div>

      {loading && (
        <div className="flex flex-col items-center justify-center gap-2 py-8 text-[var(--color-ink-soft)]">
          <Loader2 className="w-5 h-5 animate-spin" />
          <p className="text-[11px] font-semibold font-tape uppercase tracking-wider">Pulling filings from NSE…</p>
        </div>
      )}

      {!loading && error && (
        <div className="flex flex-col items-center text-center gap-2 py-8 border border-dashed rule-line rounded-lg px-6">
          <AlertTriangle className="w-5 h-5 text-[var(--color-brick)]" />
          <p className="text-xs font-bold text-[var(--color-ink)]">Filings feed unavailable right now</p>
          <p className="text-[11px] text-[var(--color-ink-soft)] max-w-sm leading-relaxed">{error}</p>
          <a
            href={`https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(symbol)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--color-ink)] underline hover:no-underline mt-1"
          >
            <span>Check directly on NSE</span>
            <ArrowUpRight className="w-3 h-3" />
          </a>
        </div>
      )}

      {!loading && !error && announcements.length === 0 && (
        <div className="flex flex-col items-center text-center gap-2 py-8">
          <Inbox className="w-6 h-6 text-[var(--color-rule-strong)]" />
          <p className="text-xs font-bold text-[var(--color-ink)]">No recent filings found</p>
          <p className="text-[10px] text-[var(--color-ink-soft)] max-w-sm leading-relaxed">
            NSE hasn't published any new corporate announcements for {symbol} recently.
          </p>
        </div>
      )}

      {!loading && !error && announcements.length > 0 && (
        <div className="space-y-3 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
          {announcements.map((a, idx) => (
            <div key={idx} className="p-3 bg-[var(--color-paper)] border rule-line rounded-lg space-y-2">
              <div className="flex justify-between items-start gap-2">
                <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-[var(--color-paper-raised)] text-[var(--color-ink-soft)] border rule-line uppercase tracking-wider font-tape shrink-0">
                  {a.subject || 'Filing'}
                </span>
                <span className="text-[9px] text-[var(--color-ink-soft)] font-bold font-tape text-right shrink-0">
                  {formatDateTime(a.date)}
                </span>
              </div>

              <p className="text-xs font-bold text-[var(--color-ink)] leading-snug flex items-start gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[var(--color-ink-soft)] shrink-0 mt-0.5" />
                <span>{a.title}</span>
              </p>

              {a.attachmentUrl && (
                <div className="flex justify-end pt-1 border-t rule-line">
                  <a
                    href={a.attachmentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[10px] text-[var(--color-ink)] hover:underline font-bold"
                  >
                    <span>Open original filing (PDF)</span>
                    <ArrowUpRight className="w-3 h-3 text-[var(--color-ink-soft)]" />
                  </a>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function formatDateTime(value: string | null) {
  if (!value) return '—';
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
