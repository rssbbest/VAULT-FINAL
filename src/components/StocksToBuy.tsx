import React, { useState, useEffect } from 'react';
import { TrendingUp, Loader2, RefreshCw, ExternalLink, ChevronRight } from 'lucide-react';

interface BuyArticle {
  title: string;
  url: string;
  source: string;
  time: string;
  imageUrl?: string | null;
  summary?: string | null;
}

interface BuyResponse {
  articles: BuyArticle[];
  isWeekend?: boolean;
}

const SOURCE_COLORS: Record<string, string> = {
  'ET Markets': 'text-orange-700 bg-orange-50 border-orange-200',
  'NDTV Profit': 'text-red-700 bg-red-50 border-red-200',
  'Business Standard': 'text-blue-700 bg-blue-50 border-blue-200',
  'Livemint': 'text-teal-700 bg-teal-50 border-teal-200',
  'Zee Business': 'text-purple-700 bg-purple-50 border-purple-200',
  'Google News': 'text-gray-600 bg-gray-50 border-gray-200',
  'CNBC TV18': 'text-[#CC0000] bg-red-50 border-red-300',
};

// Fetching moved server-side (GET /api/news/buy) — see server.ts. The
// previous version of this component fetched RSS feeds directly from the
// browser through public CORS proxies (rss2json/allorigins/corsproxy.io),
// which failed or rate-limited unpredictably with no visible error, and
// silently dropped whole sources on a bad day. The server route reuses the
// same RSS fetcher as the rest of the app's news endpoints, with proper
// logging on failure.
async function fetchBuyArticles(): Promise<BuyResponse> {
  const res = await fetch('/api/news/buy');
  if (!res.ok) throw new Error(`status ${res.status}`);
  const data = await res.json();
  return { articles: data.articles || [], isWeekend: !!data.isWeekend };
}

export default function StocksToBuy() {
  const [articles, setArticles] = useState<BuyArticle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [isWeekend, setIsWeekend] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    setLoading(true);
    setError(false);
    fetchBuyArticles()
      .then(({ articles: items, isWeekend: weekend }) => {
        setArticles(items);
        setIsWeekend(!!weekend);
        // Only treat an empty result as an "error" state when it's NOT
        // just a quiet weekend — NSE/BSE don't trade Sat/Sun, so every
        // "stocks to buy" source genuinely runs thin those days. Showing
        // the same broken-looking error/retry UI then is misleading.
        if (items.length === 0 && !weekend) setError(true);
      })
      .catch(() => {
        setArticles([]);
        setIsWeekend(false);
        setError(true);
      })
      .finally(() => setLoading(false));
  }, [retryKey]);

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-4 space-y-3">
      {/* Header */}
      <div className="flex justify-between items-center">
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape flex items-center gap-1.5">
          <TrendingUp className="w-3.5 h-3.5 text-[var(--color-ledger-green)]" />
          Stocks to Buy
          <span className="text-[10px] ml-1 text-[var(--color-ink-soft)]/60">· daily picks</span>
        </h5>
        <button
          onClick={() => setRetryKey(k => k + 1)}
          disabled={loading}
          className="text-[11px] font-tape font-bold text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex items-center gap-2 py-3 text-[var(--color-ink-soft)]">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="text-[12px] font-tape">Scanning buy recommendations…</span>
        </div>
      )}

      {/* Quiet weekend — not an error, NSE/BSE are simply shut */}
      {!loading && !error && isWeekend && articles.length === 0 && (
        <div className="py-4 text-center">
          <p className="text-[12px] text-[var(--color-ink-soft)] font-tape">No fresh picks today</p>
          <p className="text-[11px] text-[var(--color-ink-soft)]/60 font-tape mt-0.5">NSE &amp; BSE are closed for the weekend · check back Monday</p>
        </div>
      )}

      {/* Error / fallback */}
      {!loading && error && (
        <div className="space-y-2 py-2">
          <p className="text-[12px] text-[var(--color-ink-soft)] font-tape">Could not load picks right now. Try directly:</p>
          {[
            { label: 'ET Markets Picks', url: 'https://economictimes.indiatimes.com/markets/stocks/recos' },
            { label: 'NDTV Profit Picks', url: 'https://www.ndtvprofit.com/personal-finance/market-watch' },
            { label: 'CNBC TV18 Picks', url: 'https://www.cnbctv18.com/market/stocks/' },
            { label: 'Zee Business Picks', url: 'https://www.zeebiz.com/markets/stocks' },
          ].map(({ label, url }) => (
            <a key={label} href={url} target="_blank" rel="noopener noreferrer"
              className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--color-paper)] border rule-line hover:border-[var(--color-ledger-green)]/50 transition-all text-[12px] font-bold text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]">
              {label}
              <ExternalLink className="w-3 h-3 opacity-40" />
            </a>
          ))}
          <button onClick={() => setRetryKey(k => k + 1)}
            className="text-[12px] font-tape font-bold text-[var(--color-ledger-green)] hover:underline flex items-center gap-1 cursor-pointer mt-1">
            <RefreshCw className="w-3 h-3" /> Retry
          </button>
        </div>
      )}

      {/* Articles list */}
      {!loading && articles.length > 0 && (
        <div className="space-y-2 max-h-80 overflow-y-auto custom-scrollbar pr-0.5">
          {articles.slice(0, 12).map((article, i) => {
            const srcColor = SOURCE_COLORS[article.source] || 'text-gray-600 bg-gray-50 border-gray-200';
            return (
              <a key={i} href={article.url} target="_blank" rel="noopener noreferrer"
                className="flex items-start gap-2 p-2.5 rounded-lg bg-[var(--color-paper)] border rule-line hover:border-[var(--color-ledger-green)]/40 hover:shadow-sm transition-all group">
                {/* Green accent bar */}
                <div className="w-0.5 self-stretch bg-[var(--color-ledger-green)] rounded-full shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1 mb-0.5 flex-wrap">
                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border font-tape uppercase tracking-wide ${srcColor}`}>
                      {article.source}
                    </span>
                    <span className="text-[10px] text-[var(--color-ink-soft)] font-tape">{article.time}</span>
                  </div>
                  <p className="text-[12px] font-semibold text-[var(--color-ink)] leading-snug group-hover:text-[var(--color-ledger-green)] transition-colors line-clamp-2">
                    {article.title}
                  </p>
                </div>
                <ChevronRight className="w-3 h-3 text-[var(--color-ink-soft)]/30 group-hover:text-[var(--color-ledger-green)] shrink-0 mt-1 transition-colors" />
              </a>
            );
          })}
        </div>
      )}

      {/* Today's date badge */}
      {!loading && articles.length > 0 && (
        <p className="text-[10px] text-[var(--color-ink-soft)]/50 font-tape text-right">
          {new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} · {articles.length} picks found
        </p>
      )}
    </div>
  );
}
