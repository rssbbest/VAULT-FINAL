import React, { useEffect, useState, useRef } from 'react';
import { Bell, Loader2, AlertTriangle, FileText, ArrowUpRight, Inbox, RefreshCw } from 'lucide-react';
import type { Announcement } from '../types';

interface AlertsStreamProps {
  watchlist: string[];
  userName: string;
}

interface FeedItem extends Announcement {
  symbol: string;
}

// Module-level cache so results survive tab switches
const cache = new Map<string, { items: FeedItem[]; ok: boolean; fetchedAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

// Fetch one symbol, returning early from cache if fresh
async function fetchAnnouncements(symbol: string): Promise<{ symbol: string; ok: boolean; announcements: Announcement[] }> {
  const cached = cache.get(symbol);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { symbol, ok: cached.ok, announcements: cached.items };
  }
  try {
    const res = await fetch(`/api/stocks/announcements?symbol=${encodeURIComponent(symbol)}`);
    const data = await res.json();
    const announcements = (data.announcements || []) as Announcement[];
    const ok = !!data.success;
    cache.set(symbol, { items: announcements.map(a => ({ ...a, symbol })), ok, fetchedAt: Date.now() });
    return { symbol, ok, announcements };
  } catch {
    return { symbol, ok: false, announcements: [] };
  }
}

// Run promises with max N concurrent at a time
async function* withConcurrency<T>(tasks: (() => Promise<T>)[], limit: number) {
  const executing = new Set<Promise<void>>();
  for (const task of tasks) {
    let resolve!: () => void;
    const wrapper = new Promise<void>(r => { resolve = r; });
    executing.add(wrapper);
    task().then(val => {
      executing.delete(wrapper);
      resolve();
      return val;
    });
    if (executing.size >= limit) await Promise.race(executing);
  }
}

export default function AlertsStream({ watchlist, userName }: AlertsStreamProps) {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loadingSymbols, setLoadingSymbols] = useState<Set<string>>(new Set());
  const [failedSymbols, setFailedSymbols] = useState<string[]>([]);
  const [retryKey, setRetryKey] = useState(0);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (watchlist.length === 0) {
      setItems([]);
      setLoadingSymbols(new Set());
      setFailedSymbols([]);
      return;
    }

    cancelledRef.current = false;

    // Seed UI immediately from cache
    const cachedItems: FeedItem[] = [];
    const toFetch: string[] = [];
    for (const symbol of watchlist) {
      const cached = cache.get(symbol);
      if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
        cachedItems.push(...cached.items);
      } else {
        toFetch.push(symbol);
      }
    }

    if (cachedItems.length > 0) {
      setItems(sortItems(cachedItems));
    }

    if (toFetch.length === 0) {
      setLoadingSymbols(new Set());
      return;
    }

    // Show which symbols are loading
    setLoadingSymbols(new Set(toFetch));

    // Fetch with max 3 concurrent requests, show results as they arrive
    const failed: string[] = [];

    const tasks = toFetch.map(symbol => async () => {
      if (cancelledRef.current) return;
      const result = await fetchAnnouncements(symbol);
      if (cancelledRef.current) return;

      if (!result.ok) failed.push(symbol);

      // Merge new results into current items
      setItems(prev => {
        const existing = prev.filter(i => i.symbol !== symbol);
        const newItems = result.announcements.map(a => ({ ...a, symbol }));
        return sortItems([...existing, ...newItems]);
      });
      setLoadingSymbols(prev => {
        const next = new Set(prev);
        next.delete(symbol);
        return next;
      });
      setFailedSymbols([...failed]);
    });

    // Run with concurrency limit of 3
    (async () => {
      const queue = [...tasks];
      const active = new Set<Promise<void>>();

      const runNext = () => {
        if (queue.length === 0) return;
        const task = queue.shift()!;
        const p: Promise<void> = task().finally(() => active.delete(p));
        active.add(p);
      };

      // Start initial batch
      for (let i = 0; i < Math.min(3, tasks.length); i++) runNext();

      while (active.size > 0) {
        await Promise.race(active);
        runNext();
      }
    })();

    return () => { cancelledRef.current = true; };
  }, [watchlist, retryKey]);

  const isLoading = loadingSymbols.size > 0;

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-6 space-y-4">
      <div className="flex justify-between items-center">
        <div>
          <h3 className="text-base font-display font-semibold text-[var(--color-ink)] flex items-center gap-2">
            <Bell className="w-4 h-4" /> Filings Stream
          </h3>
          <p className="text-[var(--color-ink-soft)] text-xs mt-0.5">
            Real exchange filings for everything in {userName}'s watchlist, pulled live from NSE.
          </p>
        </div>
        {!isLoading && watchlist.length > 0 && (
          <button
            onClick={() => {
              // Clear cache for all watchlist symbols to force fresh fetch
              watchlist.forEach(s => cache.delete(s));
              setRetryKey(k => k + 1);
            }}
            className="text-[10px] font-tape font-bold text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] flex items-center gap-1 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        )}
      </div>

      {/* Loading progress bar */}
      {isLoading && watchlist.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[10px] font-tape text-[var(--color-ink-soft)]">
            <span className="flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              Loading {loadingSymbols.size} of {watchlist.length} tickers…
            </span>
            <span>{watchlist.length - loadingSymbols.size}/{watchlist.length} done</span>
          </div>
          <div className="h-1 bg-[var(--color-rule)] rounded-full overflow-hidden">
            <div
              className="h-full bg-[var(--color-ledger-green)] rounded-full transition-all duration-500"
              style={{ width: `${((watchlist.length - loadingSymbols.size) / watchlist.length) * 100}%` }}
            />
          </div>
        </div>
      )}

      {watchlist.length === 0 && (
        <div className="bg-[var(--color-paper)] border border-dashed rule-line rounded-xl p-8 text-center">
          <Inbox className="w-9 h-9 text-[var(--color-rule-strong)] mx-auto mb-2" />
          <p className="text-xs font-bold text-[var(--color-ink)]">Your watchlist is empty</p>
          <p className="text-[10px] text-[var(--color-ink-soft)] mt-1 max-w-sm mx-auto leading-relaxed">
            Add stocks from the Screener Terminal to see their real corporate filings here.
          </p>
        </div>
      )}

      {failedSymbols.length > 0 && (
        <div className="bg-[var(--color-brick-soft)] border border-[var(--color-brick)]/30 text-[var(--color-brick)] rounded-lg p-3 text-[10px] font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>Could not load filings for: {failedSymbols.join(', ')}. NSE occasionally rate-limits rapid requests — try refreshing in a minute.</span>
        </div>
      )}

      {watchlist.length > 0 && !isLoading && items.length === 0 && failedSymbols.length === 0 && (
        <div className="bg-[var(--color-paper)] border border-dashed rule-line rounded-xl p-8 text-center">
          <Inbox className="w-9 h-9 text-[var(--color-rule-strong)] mx-auto mb-2" />
          <p className="text-xs font-bold text-[var(--color-ink)]">No recent filings</p>
          <p className="text-[10px] text-[var(--color-ink-soft)] mt-1">None of your watched stocks have new NSE announcements right now.</p>
        </div>
      )}

      {items.length > 0 && (
        <div className="space-y-3 max-h-[32rem] overflow-y-auto pr-1 custom-scrollbar">
          {items.map((item, idx) => (
            <div key={idx} className="p-4 bg-[var(--color-paper)] border rule-line rounded-xl space-y-2">
              <div className="flex justify-between items-start gap-2">
                <div className="flex items-center gap-2">
                  <span className="bg-[var(--color-ink)] text-white font-tape text-[10px] font-black px-2 py-0.5 rounded">
                    {item.symbol}
                  </span>
                  {item.subject && (
                    <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-[var(--color-paper-raised)] text-[var(--color-ink-soft)] border rule-line uppercase tracking-wider font-tape">
                      {item.subject}
                    </span>
                  )}
                </div>
                <span className="text-[9px] text-[var(--color-ink-soft)] font-bold font-tape shrink-0">
                  {formatDateTime(item.date)}
                </span>
              </div>

              <p className="text-xs font-bold text-[var(--color-ink)] leading-snug flex items-start gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[var(--color-ink-soft)] shrink-0 mt-0.5" />
                <span>{item.title}</span>
              </p>

              {item.attachmentUrl && (
                <div className="flex justify-end pt-1.5 border-t rule-line">
                  <a
                    href={item.attachmentUrl}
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

function sortItems(items: FeedItem[]): FeedItem[] {
  return [...items].sort((a, b) => {
    const da = a.date ? new Date(a.date).getTime() : 0;
    const db = b.date ? new Date(b.date).getTime() : 0;
    return db - da;
  });
}

function formatDateTime(value: string | null) {
  if (!value) return '—';
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
