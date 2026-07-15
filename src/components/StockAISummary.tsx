import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, RefreshCw, ChevronRight } from 'lucide-react';
import type { Quote } from '../types';
import type { RatometerResult, TechnicalsResult } from '../utils/stockUtils';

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

interface StockAISummaryProps {
  symbol: string;
  quote: Quote | null;
  fundamentals: Fundamentals | null;
  technicals: TechnicalsResult | null;
  ratometer: RatometerResult | null;
}

// LLM calls now go through our own backend (/api/chat), which holds the
// real provider keys server-side and cascades across Groq → Gemini →
// Cerebras → OpenRouter on failure. No API key lives in this file anymore.

function VaultMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none">
      <circle cx="50" cy="50" r="48" stroke="#fff" strokeWidth="4" />
      <text x="50" y="68" textAnchor="middle" fontSize="52" fontWeight="900"
        fontFamily="Georgia, serif" fill="#fff">V</text>
    </svg>
  );
}

interface NewsHeadline {
  title: string;
  source: string;
  time: string;
}

// Fetches a handful of recent headlines for this symbol from our own
// backend (/api/news/stock — Finnhub + ET/NDTV/BS/Livemint/CNBC RSS + NSE,
// no Google News / public CORS proxies involved). Used only to tell the
// model "here are real recent headlines" — never invented.
async function fetchStockNews(symbol: string, companyName: string): Promise<NewsHeadline[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(
      `/api/news/stock?symbol=${encodeURIComponent(symbol)}&name=${encodeURIComponent(companyName)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = await res.json();
    const items: any[] = data?.news || [];
    return items.slice(0, 5).map(n => ({
      title: n.title,
      source: n.source,
      time: n.time,
    }));
  } catch {
    return [];
  }
}

// Builds a strictly-real data context string. Any field that's null/missing
// is explicitly labelled "not available" rather than omitted silently — that
// way the model is told what it doesn't know instead of being left to guess.
function buildDataContext(
  symbol: string,
  quote: Quote | null,
  fundamentals: Fundamentals | null,
  technicals: TechnicalsResult | null,
  ratometer: RatometerResult | null,
  news: NewsHeadline[]
): string {
  const lines: string[] = [];

  if (quote?.success) {
    lines.push(`PRICE: ${symbol} is at ₹${quote.ltp} (${quote.chgPct >= 0 ? '+' : ''}${quote.chgPct}% today). Prev close ₹${quote.prevClose}.`);
    if (quote.fiftyTwoWeekHigh != null && quote.fiftyTwoWeekLow != null) {
      lines.push(`52-week range: ₹${quote.fiftyTwoWeekLow} - ₹${quote.fiftyTwoWeekHigh}.`);
    }
  } else {
    lines.push('PRICE: live price unavailable right now.');
  }

  if (ratometer) {
    lines.push(`\nRATOMETER (momentum/volatility score, NOT a fundamentals rating): ${ratometer.score}/100 — ${ratometer.label}.`);
    ratometer.breakdown.forEach(b => lines.push(`  - ${b.name}: ${b.value}/100 (${b.detail})`));
  } else {
    lines.push('\nRATOMETER: not available (insufficient price history).');
  }

  if (fundamentals) {
    const f = fundamentals;
    const fmt = (v: number | null, suffix = '') => (v == null ? 'not available' : `${v}${suffix}`);
    lines.push('\nFUNDAMENTALS:');
    lines.push(`  P/E: ${fmt(f.peRatio)} | Forward P/E: ${fmt(f.forwardPE)} | Sector P/E: ${fmt(f.sectorPe ?? null)}`);
    lines.push(`  EPS: ${fmt(f.eps)} | P/B: ${fmt(f.pbRatio)} | Book Value: ${fmt(f.bookValue)}`);
    lines.push(`  ROE: ${fmt(f.roe, '%')} | ROCE: ${fmt(f.roce, '%')} | Debt/Equity: ${fmt(f.debtToEquity)}`);
    lines.push(`  Revenue Growth: ${fmt(f.revenueGrowth, '%')} | Gross Margins: ${fmt(f.grossMargins, '%')} | Current Ratio: ${fmt(f.currentRatio)}`);
    lines.push(`  Dividend Yield: ${fmt(f.dividendYield, '%')} | Market Cap: ${fmt(f.marketCap)}`);
    if (f.industry) lines.push(`  Industry: ${f.industry}`);
  } else {
    lines.push('\nFUNDAMENTALS: not available for this stock right now.');
  }

  if (technicals) {
    const t = technicals;
    const fmt = (v: number | null) => (v == null ? 'n/a' : v.toFixed(2));
    lines.push('\nTECHNICALS:');
    lines.push(`  Trend: ${t.trend} (${t.trendDetail})`);
    lines.push(`  RSI(14): ${fmt(t.rsi14)} — ${t.rsiSignal}`);
    lines.push(`  MACD: ${fmt(t.macd)} vs signal ${fmt(t.macdSignal)} — bias: ${t.macdBias}`);
    lines.push(`  SMA20/50/200: ${fmt(t.sma20)} / ${fmt(t.sma50)} / ${fmt(t.sma200)}`);
    lines.push(`  ADX(14): ${fmt(t.adx14)} — ${t.adxSignal}`);
    lines.push(`  Stochastic: ${t.stochasticSignal} | Williams %R: ${t.williamsRSignal} | CCI: ${t.cciSignal}`);
    if (t.pctFromHigh52 != null) lines.push(`  % from 52W high: ${t.pctFromHigh52.toFixed(2)}% | % from 52W low: ${t.pctFromLow52?.toFixed(2)}%`);
  } else {
    lines.push('\nTECHNICALS: not available (insufficient price history).');
  }

  if (news.length > 0) {
    lines.push('\nRECENT NEWS HEADLINES (real, last ~15 days):');
    news.forEach(n => lines.push(`  - "${n.title}" — ${n.source}, ${n.time}`));
  } else {
    lines.push('\nRECENT NEWS: no recent headlines found for this stock right now.');
  }

  return lines.join('\n');
}

interface SummarySections {
  fundamentals: string;
  technicals: string;
  news: string;
  nextMove: string;
}

function SectionCard({
  label,
  icon,
  text,
  highlight = false,
}: {
  label: string;
  icon: string;
  text: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-lg p-3 border ${highlight ? 'rule-line' : 'border-transparent'}`}
      style={highlight ? { background: 'rgba(184,147,42,0.07)', borderColor: 'rgba(184,147,42,0.25)' } : { background: 'rgba(0,0,0,0.015)' }}
    >
      <div className="flex items-center gap-1.5 mb-1.5">
        <span className="text-[11px] leading-none">{icon}</span>
        <span className="text-[9.5px] font-extrabold font-tape uppercase tracking-wider text-[var(--color-ink-soft)]">
          {label}
        </span>
      </div>
      <p className="text-[12px] leading-relaxed text-[var(--color-ink)] font-sans">{text}</p>
    </div>
  );
}

export default function StockAISummary({ symbol, quote, fundamentals, technicals, ratometer }: StockAISummaryProps) {
  const [sections, setSections] = useState<SummarySections | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failReason, setFailReason] = useState<'no-data' | 'api-error'>('no-data');
  const [lastFetched, setLastFetched] = useState<Date | null>(null);
  const prevKeyRef = useRef('');

  const run = async () => {
    setLoading(true);
    setFailed(false);
    setSections(null);

    try {
      // Need at least a live price OR fundamentals OR technicals to say
      // anything real. If literally nothing loaded, don't call the model —
      // show an honest "not enough data" state instead of guessing.
      const hasAnyData = !!(quote?.success || fundamentals || technicals || ratometer);
      if (!hasAnyData) {
        console.log('[StockAISummary]', symbol, 'no data loaded yet — quote:', quote, 'fundamentals:', fundamentals, 'technicals:', technicals, 'ratometer:', ratometer);
        setFailReason('no-data');
        setFailed(true);
        setLoading(false);
        return;
      }

      const news = await fetchStockNews(symbol, symbol);
      const dataContext = buildDataContext(symbol, quote, fundamentals, technicals, ratometer, news);

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: false,
          maxTokens: 320,
          temperature: 0.6,
          jsonMode: true,
          messages: [
            {
              role: 'system',
              content: `You are Vault GPT, an elite Indian equity analyst. You will be given REAL data for one NSE-listed stock: live price, a momentum/volatility "Ratometer" score, fundamentals (P/E, ROE, ROCE, debt, margins, growth), technicals (RSI, MACD, trend, moving averages), and recent real news headlines if any were found.

Respond with ONLY a raw JSON object, no markdown fences, no preamble, in exactly this shape:
{
  "fundamentals": "1-2 sentences on valuation and quality (P/E vs sector, ROE/ROCE, debt, growth) using only the numbers given. If fundamentals are marked not available, say so plainly instead of guessing.",
  "technicals": "1-2 sentences on trend, RSI/MACD signal, and where price sits versus key moving averages and 52-week range, using only the numbers given.",
  "news": "1-2 sentences on what the recent headlines suggest, if any were given. If none were found, say plainly that there's no recent news on this stock right now — do not invent any events.",
  "nextMove": "1-2 sentences giving a balanced, hedged read on what the combination of the above suggests near-term (e.g. consolidation, breakout risk, mean-reversion, caution zone). This is NOT investment advice and must not tell the user to buy or sell — frame it as what the data suggests only, and note both the bullish and bearish read where the data is mixed."
}

Never invent a number, statistic, or news event that wasn't given to you. If a whole category is unavailable, state that plainly in its field instead of fabricating content. Each field should be one short sentence, two at most.`,
            },
            {
              role: 'user',
              content: dataContext,
            },
          ],
        }),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.log('[StockAISummary]', symbol, '/api/chat HTTP error', res.status, errBody);
        throw new Error(`chat ${res.status}`);
      }
      const data = await res.json();
      const raw: string = data.content?.trim() ?? '';
      console.log('[StockAISummary]', symbol, 'provider used:', data.provider, '| raw content:', raw);
      if (!raw) throw new Error('empty');
      const cleaned = raw.replace(/^```json\s*|```$/g, '').trim();
      const parsed = JSON.parse(cleaned);
      if (!parsed.fundamentals || !parsed.technicals || !parsed.news || !parsed.nextMove) {
        throw new Error('incomplete JSON');
      }
      setSections({
        fundamentals: parsed.fundamentals,
        technicals: parsed.technicals,
        news: parsed.news,
        nextMove: parsed.nextMove,
      });
      setLastFetched(new Date());
    } catch (err) {
      console.error('[StockAISummary]', symbol, 'run() failed:', err);
      setFailReason('api-error');
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  // Re-run when the selected stock changes, or when its data finishes
  // loading for the first time (quote/fundamentals/technicals/ratometer
  // arrive asynchronously and at different times).
  useEffect(() => {
    const dataReadyKey = [
      symbol,
      quote?.success ? 'q1' : 'q0',
      fundamentals ? 'f1' : 'f0',
      technicals ? 't1' : 't0',
      ratometer ? 'r1' : 'r0',
    ].join('-');
    if (dataReadyKey !== prevKeyRef.current) {
      prevKeyRef.current = dataReadyKey;
      run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, quote?.success, fundamentals, technicals, ratometer]);

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div
            className="w-7 h-7 rounded-full shrink-0 flex items-center justify-center"
            style={{
              background: 'linear-gradient(135deg,#C9A035,#E8C84A)',
              boxShadow: '0 0 0 2px rgba(232,200,74,.25), 0 2px 8px rgba(184,147,42,.2)',
            }}
          >
            <VaultMark size={15} />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-extrabold font-tape uppercase tracking-widest text-[var(--color-brass)]">
                Vault GPT
              </span>
              <span className="text-[10px] font-tape text-[var(--color-ink-soft)]">· Stock Brief</span>
              {lastFetched && (
                <span className="text-[10px] font-tape text-[var(--color-ink-soft)] opacity-60">
                  · {lastFetched.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <p className="text-[10px] text-[var(--color-ink-soft)] font-tape mt-0.5">
              Funda · Technicals · News · Next move
            </p>
          </div>
        </div>
        <button
          onClick={run}
          disabled={loading}
          title="Refresh"
          className="border rule-line rounded-md px-1.5 py-1 text-[var(--color-ink-soft)] hover:border-[var(--color-brass)] hover:text-[var(--color-brass)] transition-colors disabled:cursor-default"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {loading && (
        <div className="flex items-center gap-2 py-2">
          <Sparkles className="w-3.5 h-3.5 text-[var(--color-brass)] animate-pulse" />
          <span className="text-[11px] font-tape text-[var(--color-ink-soft)]">Reading funda, technicals &amp; news…</span>
        </div>
      )}

      {failed && !loading && (
        <p className="text-[12px] text-[var(--color-ink-soft)] italic">
          {failReason === 'no-data'
            ? "Still waiting on this stock's price, fundamentals or technicals to load."
            : 'Could not generate a brief right now — the AI request failed.'}{' '}
          <button onClick={run} className="text-[var(--color-brass)] font-bold not-italic hover:underline">
            Retry
          </button>
        </p>
      )}

      {sections && !loading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <SectionCard label="Fundamentals" icon="📊" text={sections.fundamentals} />
          <SectionCard label="Technicals" icon="📈" text={sections.technicals} />
          <SectionCard label="News" icon="📰" text={sections.news} />
          <SectionCard
            label="Next Possible Move"
            icon="🧭"
            text={sections.nextMove}
            highlight
          />
        </div>
      )}

      <p className="text-[9px] text-[var(--color-ink-soft)] leading-relaxed pt-2 border-t rule-line">
        Generated from this stock's live price, fundamentals, technicals and recent news only — not investment advice.
      </p>
    </div>
  );
}