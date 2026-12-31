import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, RefreshCw, ChevronRight, TrendingUp, TrendingDown } from 'lucide-react';

interface VaultGPTWatchlistSummaryProps {
  watchlist: string[];
  onOpenChat: () => void;
}

// LLM calls now go through our own backend (/api/chat) — see server.ts.
// No provider key lives in this file anymore.

function VaultMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none">
      <circle cx="50" cy="50" r="48" stroke="#fff" strokeWidth="4" />
      <text x="50" y="68" textAnchor="middle" fontSize="52" fontWeight="900"
        fontFamily="Georgia, serif" fill="#fff">V</text>
    </svg>
  );
}

interface QuoteData {
  symbol: string;
  ltp: number;
  chgPct: number;
  dayHigh: number | null;
  dayLow: number | null;
  success: boolean;
}

// NOTE: "today" for 1D-change purposes is taken from the server's
// quote.quoteDate (IST-correct) inside derive1DChgPct below, rather than
// being re-derived independently here — see the comment on derive1DChgPct.

// Derive the correct 1-day % change for one symbol from its quote + history,
// mirroring the logic in WatchlistCard.tsx exactly so numbers never disagree.
//
// CORRECTED: this used to re-derive "today" independently via todayIST() and
// compare it against history's last date. WatchlistCard.tsx now compares
// against quote.quoteDate (the server's own IST-correct classification of
// this exact quote) instead, so this mirrors that to keep both surfaces in
// lockstep — re-deriving "today" twice from two different clocks/paths is
// an unnecessary second source of truth for the same fact.
function derive1DChgPct(
  quote: { ltp: number; chgPct: number; quoteDate?: string; success: true } | null,
  history: { date: string; price: number; pctChange: number }[]
): number | null {
  if (!quote?.success || !quote.ltp) return null;
  if (history.length === 0) return quote.chgPct;

  const quoteDateStr = quote.quoteDate;
  const lastEntry = history[history.length - 1];
  const lastEntryDate = lastEntry.date ? lastEntry.date.slice(0, 10) : null;

  if (quoteDateStr && lastEntryDate === quoteDateStr) {
    if (history.length < 2) return quote.chgPct;
    const prevClose = history[history.length - 2].price;
    if (!prevClose) return quote.chgPct;
    return Number((((quote.ltp - prevClose) / prevClose) * 100).toFixed(2));
  }

  // Market closed today — use last trading session's own close-to-close %.
  return lastEntry.pctChange ?? quote.chgPct;
}

// Fetch quotes AND history per symbol (batched in parallel) so the 1D % here
// always matches the cards. Retries once on failure/timeout instead of
// silently giving up after a single 5s window.
async function fetchWatchlistQuotes(symbols: string[]): Promise<QuoteData[]> {
  const trimmed = symbols.slice(0, 15);

  const attempt = async (): Promise<QuoteData[] | null> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);

      const [quoteRes, historyResults] = await Promise.all([
        fetch(`/api/stocks/quote?symbols=${encodeURIComponent(trimmed.join(','))}`, { signal: controller.signal }),
        Promise.allSettled(
          trimmed.map(sym =>
            fetch(`/api/stocks/history?symbol=${encodeURIComponent(sym)}&range=1mo`, { signal: controller.signal })
              .then(r => r.json())
          )
        ),
      ]);
      clearTimeout(timer);

      if (!quoteRes.ok) return null;
      const quoteData = await quoteRes.json();

      return trimmed.map((sym, i) => {
        const q = quoteData.quotes?.[sym];
        if (!q?.success) {
          return { symbol: sym, ltp: 0, chgPct: 0, dayHigh: null, dayLow: null, success: false };
        }
        const histResult = historyResults[i];
        const series = histResult.status === 'fulfilled' ? (histResult.value?.series ?? []) : [];
        const chgPct = derive1DChgPct({ ltp: q.ltp, chgPct: q.chgPct, quoteDate: q.quoteDate, success: true }, series);
        return {
          symbol: sym,
          ltp: q.ltp,
          chgPct: chgPct ?? q.chgPct,
          dayHigh: q.dayHigh ?? null,
          dayLow: q.dayLow ?? null,
          success: true,
        };
      });
    } catch {
      return null;
    }
  };

  // One retry on failure — most failures here are transient timeouts on a
  // batch of up to 15 symbols, not permanent errors.
  const first = await attempt();
  if (first) return first;
  const second = await attempt();
  return second ?? [];
}

// A handful of different "angles" for Vault GPT to take on the same data.
// Rotating the instruction (and nudging temperature/seed) is what stops the
// model from producing near-identical wording on every refresh.
const ANALYSIS_ANGLES = [
  'Lead with the single biggest mover (gainer or loser), then call out a second and third stock by name with their own %, then note the overall tilt of the list.',
  'Open with the overall tilt of the watchlist (how many up vs down, roughly), then spotlight the top gainer and top loser by name and %, then flag one mid-range stock worth watching.',
  'Compare the best performer against the worst performer directly by name and %, then mention at least two other stocks from the middle of the pack, then end with a one-line outlook.',
  'Group the stocks loosely into strong movers vs flat/quiet ones, name at least three tickers across that spread with their %, then close with what to watch next.',
  'Start with a one-line verdict on portfolio mood, back it with three named tickers and their % spread from best to worst, then flag the most volatile-looking one.',
];

export default function VaultGPTWatchlistSummary({ watchlist, onOpenChat }: VaultGPTWatchlistSummaryProps) {
  const [summary, setSummary] = useState('');
  const [quotes, setQuotes] = useState<QuoteData[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lastFetched, setLastFetched] = useState<Date | null>(null);
  const prevWatchlistKey = useRef('');
  const angleIndex = useRef(0);

  const run = async () => {
    if (watchlist.length === 0) return;
    setLoading(true);
    setFailed(false);
    setSummary('');

    try {
      const liveQuotes = await fetchWatchlistQuotes(watchlist);
      const validQuotes = liveQuotes.filter(q => q.success);
      setQuotes(validQuotes);

      // No real data at all — do NOT let the model invent numbers. Show a
      // clear "unavailable" state instead of a hallucinated summary.
      if (validQuotes.length === 0) {
        setFailed(true);
        setLoading(false);
        return;
      }

      const today = new Date().toLocaleDateString('en-IN', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      });

      const sortedByChg = [...validQuotes].sort((a, b) => b.chgPct - a.chgPct);
      const gainers = sortedByChg.filter(q => q.chgPct > 0);
      const losers = [...sortedByChg].filter(q => q.chgPct < 0).reverse();
      const flat = sortedByChg.filter(q => q.chgPct === 0);

      const avgPct = validQuotes.reduce((sum, q) => sum + q.chgPct, 0) / validQuotes.length;

      // Full list, sorted best to worst, so the model has every stock's real
      // % in front of it — not just the single top gainer/loser — and can
      // reference the middle of the pack too.
      const fullList = sortedByChg
        .map(q => `  ${q.symbol}: ₹${q.ltp} (${q.chgPct >= 0 ? '+' : ''}${q.chgPct.toFixed(2)}%)`)
        .join('\n');

      const dataContext =
        `Live 1-day prices for watchlist, sorted best to worst (${today}):\n` +
        fullList +
        `\n\nSummary stats: ${gainers.length} up, ${losers.length} down, ${flat.length} flat. ` +
        `Average change across watchlist: ${avgPct >= 0 ? '+' : ''}${avgPct.toFixed(2)}%.` +
        (gainers.length ? `\nBest performer: ${gainers[0].symbol} +${gainers[0].chgPct.toFixed(2)}%` : '') +
        (losers.length ? `\nWorst performer: ${losers[0].symbol} ${losers[0].chgPct.toFixed(2)}%` : '');

      // Rotate through different analytical angles each call, and never
      // repeat the same one twice in a row, so refreshing reads differently.
      let angle = ANALYSIS_ANGLES[angleIndex.current % ANALYSIS_ANGLES.length];
      angleIndex.current += 1;

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: false,
          maxTokens: 140,
          temperature: 0.85,
          messages: [
            {
              role: 'system',
              content: `You are Vault GPT, an elite Indian market analyst. The user is watching specific NSE stocks. You will be given EVERY stock's real live 1-day % change — use the actual numbers given, never invent or estimate a number that wasn't provided. Write exactly 2-3 punchy sentences analysing the watchlist. ${angle} Reference at least 3 different tickers by name across the spread (not just the top mover) where the data allows it. Vary your sentence structure and word choice each time — do not reuse stock phrasing like "standout mover" or "cautiously bearish" repeatedly. No markdown, no bullets. Plain text only.`,
            },
            {
              role: 'user',
              content: dataContext,
            },
          ],
        }),
      });

      if (!res.ok) throw new Error(`chat ${res.status}`);
      const data = await res.json();
      const text: string = data.content?.trim() ?? '';
      if (!text) throw new Error('empty');
      setSummary(text);
      setLastFetched(new Date());
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  // Re-run when watchlist changes meaningfully
  useEffect(() => {
    const key = [...watchlist].sort().join(',');
    if (key !== prevWatchlistKey.current && watchlist.length > 0) {
      prevWatchlistKey.current = key;
      run();
    }
  }, [watchlist]);

  if (watchlist.length === 0) return null;

  // Top 3 movers for the mini pill strip
  const sorted = [...quotes].sort((a, b) => Math.abs(b.chgPct) - Math.abs(a.chgPct)).slice(0, 4);

  return (
    <div style={{
      background: 'var(--color-paper-raised, #f5f3ed)',
      border: '1px solid var(--color-rule, #dedad1)',
      borderLeft: '3px solid var(--color-ledger-green, #1a7a4a)',
      borderRadius: 12,
      padding: '14px 18px',
      boxShadow: '0 1px 4px rgba(11,14,20,0.05)',
    }}>
      {/* Header row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {/* Avatar */}
          <div style={{
            width: 30, height: 30, borderRadius: '50%', flexShrink: 0,
            background: 'linear-gradient(135deg,#C9A035,#E8C84A)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 0 0 2px rgba(232,200,74,.25), 0 2px 8px rgba(184,147,42,.2)',
          }}>
            <VaultMark size={17} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{
                fontSize: 9, fontWeight: 800, fontFamily: 'var(--font-mono)',
                color: 'var(--color-brass, #B8932A)',
                letterSpacing: '.1em', textTransform: 'uppercase',
              }}>Vault GPT</span>
              <span style={{ fontSize: 9, fontFamily: 'var(--font-mono)', color: 'var(--color-ink-soft, #999)' }}>
                · Watchlist Snapshot
              </span>
              {lastFetched && (
                <span style={{ fontSize: 9, fontFamily: 'var(--font-mono)', color: 'var(--color-ink-soft, #999)', opacity: 0.6 }}>
                  · {lastFetched.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <p style={{ margin: 0, fontSize: 9.5, color: 'var(--color-ink-soft, #999)', fontFamily: 'var(--font-mono)', marginTop: 1 }}>
              {watchlist.length} stocks tracked
            </p>
          </div>
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <button
            onClick={run} disabled={loading} title="Refresh"
            style={{
              background: 'none', border: '1px solid var(--color-rule, #dedad1)',
              borderRadius: 6, padding: '3px 6px',
              cursor: loading ? 'default' : 'pointer',
              color: 'var(--color-ink-soft, #999)',
              display: 'flex', alignItems: 'center', transition: 'all .15s',
            }}
            onMouseEnter={e => {
              if (!loading) {
                (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--color-brass, #B8932A)';
                (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-brass, #B8932A)';
              }
            }}
            onMouseLeave={e => {
              (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--color-rule, #dedad1)';
              (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-ink-soft, #999)';
            }}
          >
            <RefreshCw size={10} style={{ animation: loading ? 'vgwSpin 1s linear infinite' : 'none' }} />
          </button>
          <button
            onClick={onOpenChat}
            style={{
              display: 'flex', alignItems: 'center', gap: 4,
              background: 'var(--color-ink, #0B0E14)', border: 'none',
              borderRadius: 7, padding: '5px 10px', cursor: 'pointer',
              color: '#fff', fontSize: 9.5, fontWeight: 700,
              fontFamily: 'var(--font-mono)',
              letterSpacing: '.06em', textTransform: 'uppercase',
              whiteSpace: 'nowrap', transition: 'opacity .15s',
            }}
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.opacity = '0.8'; }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.opacity = '1'; }}
          >
            <Sparkles size={9} style={{ color: '#E8C84A', flexShrink: 0 }} />
            Ask Vault GPT
            <ChevronRight size={9} style={{ opacity: 0.5 }} />
          </button>
        </div>
      </div>

      {/* Mover pills — only when quotes loaded */}
      {sorted.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {sorted.map(q => (
            <div key={q.symbol} style={{
              display: 'flex', alignItems: 'center', gap: 4,
              background: q.chgPct >= 0 ? 'rgba(26,122,74,0.08)' : 'rgba(192,57,43,0.07)',
              border: `1px solid ${q.chgPct >= 0 ? 'rgba(26,122,74,0.2)' : 'rgba(192,57,43,0.18)'}`,
              borderRadius: 6, padding: '3px 8px',
            }}>
              {q.chgPct >= 0
                ? <TrendingUp size={9} style={{ color: 'var(--color-ledger-green, #1a7a4a)', flexShrink: 0 }} />
                : <TrendingDown size={9} style={{ color: 'var(--color-brick, #c0392b)', flexShrink: 0 }} />
              }
              <span style={{
                fontSize: 9.5, fontWeight: 700, fontFamily: 'var(--font-mono)',
                color: 'var(--color-ink, #1a1a1a)',
              }}>{q.symbol.replace(/\.(NS|BO)$/i, '')}</span>
              <span style={{
                fontSize: 9.5, fontWeight: 700, fontFamily: 'var(--font-mono)',
                color: q.chgPct >= 0 ? 'var(--color-ledger-green, #1a7a4a)' : 'var(--color-brick, #c0392b)',
              }}>
                {q.chgPct >= 0 ? '+' : ''}{q.chgPct?.toFixed(2)}%
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Divider */}
      {sorted.length > 0 && (
        <div style={{ borderTop: '1px solid var(--color-rule, #dedad1)', marginBottom: 10 }} />
      )}

      {/* Summary text */}
      {loading && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {[0, 1, 2].map(i => (
            <div key={i} style={{
              width: 4, height: 4, borderRadius: '50%',
              background: 'var(--color-brass, #B8932A)',
              animation: `vgwDot 1.1s ease-in-out ${i * 0.16}s infinite`,
            }} />
          ))}
          <span style={{ fontSize: 11, color: 'var(--color-ink-soft, #999)', fontFamily: 'var(--font-mono)' }}>
            Analysing your watchlist…
          </span>
        </div>
      )}

      {failed && !loading && (
        <span style={{ fontSize: 12, color: 'var(--color-ink-soft, #999)', fontStyle: 'italic' }}>
          Could not load live prices for your watchlist, so no snapshot was generated.{' '}
          <button onClick={run} style={{
            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
            color: 'var(--color-brass, #B8932A)', fontWeight: 700, fontSize: 12,
          }}>Retry</button>
        </span>
      )}

      {summary && !loading && (
        <p style={{
          margin: 0, fontSize: 12.5, lineHeight: 1.65,
          color: 'var(--color-ink, #1a1a1a)',
          fontFamily: 'var(--font-sans)',
        }}>{summary}</p>
      )}

      <style>{`
        @keyframes vgwDot {
          0%,100% { opacity:.25; transform:scale(.7); }
          50% { opacity:1; transform:scale(1); }
        }
        @keyframes vgwSpin {
          from { transform:rotate(0deg); }
          to { transform:rotate(360deg); }
        }
      `}</style>
    </div>
  );
}