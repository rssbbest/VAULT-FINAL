import React, { useState, useEffect } from 'react';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType
} from './firebase';
import {
  onAuthStateChanged,
  signOut,
  User
} from 'firebase/auth';
import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot
} from 'firebase/firestore';

import {
  Bell,
  Loader2,
  Zap,
  AlertCircle,
  LogOut,
  Building,
  Shield,
  Layers,
  ArrowRight,
  Gauge,
  Newspaper,
  ExternalLink,
  RefreshCw,
  Globe2,
  Plus,
  Sun,
  Moon,
  BookOpen,
} from 'lucide-react';

import AuthCard from './components/AuthCard';
import ScreenerSection from './components/ScreenerSection';
import AlertsStream from './components/AlertsStream';
import WatchlistCard from './components/WatchlistCard';

// ---------------------------------------------------------------------------
// Last-known-quote cache (localStorage) — purely cosmetic, never a source of
// truth for price decisions. Keyed per symbol so it survives watchlist edits,
// tab switches, and full page reloads. Only successful quotes are cached;
// a failed/unavailable result is never written here, so a stale bad state
// can't get "stuck" and keep re-displaying itself.
// ---------------------------------------------------------------------------
const QUOTE_CACHE_KEY = 'vault:lastKnownQuotes:v1';

function readQuoteCache(): Record<string, any> {
  try {
    const raw = localStorage.getItem(QUOTE_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {}; // corrupted/blocked storage — just skip the cache, don't crash
  }
}

function writeQuoteCache(cache: Record<string, any>) {
  try {
    localStorage.setItem(QUOTE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* storage full or unavailable (private browsing, etc) — non-fatal */
  }
}

// Streams watchlist quotes over Server-Sent Events instead of one big (or
// even chunked) JSON request. Each symbol's card updates the instant that
// SYMBOL's own data is ready — no card is ever blocked waiting on any other
// symbol, slow or not. See /api/stocks/quote-stream in server.ts.
//
// FIX: this used to start every symbol at `undefined` on every mount (page
// reload, switching away from and back to the Watchlist tab, etc), so even
// a symbol whose price hadn't changed at all showed a bare spinner for
// several seconds until its SSE chunk came back around — indistinguishable,
// visually, from a real slow-loading or failing symbol. Now the hook seeds
// its initial state from the last-known-quote cache: a card that has a
// recent real price shows THAT immediately (clearly a live price, not a
// placeholder), then gets silently replaced the instant the fresh SSE value
// for that symbol arrives. A symbol with no cache entry yet (first time
// it's ever been tracked) still shows the normal Loading state — nothing
// about the failure/"unavailable" handling below changes.
function useBatchedWatchlistQuotes(watchlist: string[]) {
  const [quotes, setQuotes] = React.useState<Record<string, any>>(() => {
    const cache = readQuoteCache();
    const seeded: Record<string, any> = {};
    for (const symbol of watchlist) {
      if (cache[symbol]) seeded[symbol] = cache[symbol];
    }
    return seeded;
  });
  React.useEffect(() => {
    if (watchlist.length === 0) { setQuotes({}); return; }
    // Re-seed from cache for any symbol newly added to the watchlist (e.g.
    // a stock added in this session, or a page reload) that isn't in state
    // yet — this effect body always runs before the SSE connection opens.
    setQuotes(prev => {
      const cache = readQuoteCache();
      let changed = false;
      const next = { ...prev };
      for (const symbol of watchlist) {
        if (!(symbol in next) && cache[symbol]) {
          next[symbol] = cache[symbol];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    let cancelled = false;
    let es: EventSource | null = null;
    let quickRetryTimeout: ReturnType<typeof setTimeout> | null = null;

    // FIX: this used to convert ANY symbol that hadn't reported in by the
    // time a stream ended (cleanly via "done", or dropped via onerror)
    // straight into an explicit `success: false` — on a big watchlist, one
    // stream cycle ending while a handful of genuinely-slow symbols were
    // still mid-retry server-side (see STRAGGLER_DEADLINE_MS in server.ts)
    // meant those cards flashed "unavailable" even though the server was
    // still actively working on them and likely to succeed moments later.
    // Now: a symbol only gets marked failed after several CONSECUTIVE
    // cycles in a row have ended without it reporting in — one slow/blipped
    // cycle just leaves the card quietly spinning for another round instead
    // of announcing a failure it hasn't actually earned yet.
    const MISSES_BEFORE_FAILED = 3;
    const missCounts = new Map<string, number>();

    const handleCycleEnd = (droppedEarly: boolean) => {
      if (cancelled) return;
      setQuotes(prev => {
        const next = { ...prev };
        let changed = false;
        for (const symbol of watchlist) {
          if (symbol in next) {
            missCounts.delete(symbol); // it resolved (success or failure) this cycle — reset
            continue;
          }
          const misses = (missCounts.get(symbol) ?? 0) + 1;
          missCounts.set(symbol, misses);
          if (misses >= MISSES_BEFORE_FAILED) {
            next[symbol] = { symbol, success: false, error: 'Live price unavailable right now.' };
            changed = true;
          }
          // else: leave it absent from `quotes` — WatchlistCard keeps showing
          // "Loading…" and the next cycle gets another shot at it.
        }
        return changed ? next : prev;
      });
      // A dropped-early connection (network blip, server restart) is worth
      // retrying sooner than the normal 60s cadence — the whole point is to
      // keep symbols quietly trying rather than sitting idle until the next
      // scheduled cycle.
      if (droppedEarly && !cancelled) {
        quickRetryTimeout = setTimeout(connect, 2000);
      }
    };

    const connect = () => {
      if (cancelled) return;
      if (quickRetryTimeout) { clearTimeout(quickRetryTimeout); quickRetryTimeout = null; }
      es?.close(); // in case the previous cycle's stream is somehow still open
      // FIX: this was the actual root cause of "only the first N symbols
      // ever load, every time" — NOT a timeout, retry, or scheduler issue
      // (all real, but downstream of this). watchlist.join(',') was spliced
      // straight into the URL with no encoding. Any symbol containing a
      // literal "&" — e.g. J&KBANK (Jammu & Kashmir Bank, a completely
      // normal NSE ticker) — breaks the query string: the browser sends
      // "...symbols=...,J&KBANK,..." which the server's query parser reads
      // as symbols="...,J" (truncated at the "&") plus a bogus, ignored
      // "KBANK=..." parameter. Every symbol positioned AFTER J&KBANK in the
      // watchlist array never reaches the server as part of the request at
      // all — not dropped by Yahoo/NSE, not timed out, just never sent.
      // That's why the cutoff was stable across every reconnect: it's
      // determined by J&KBANK's fixed position in the list, not by load or
      // timing. (The "[quote] J Yahoo fetch failed — 404" lines in the
      // server logs are the server faithfully trying to fetch a quote for
      // a literal ticker called "J", which of course doesn't exist — a
      // symptom of this bug, not a separate one.)
      // Fix: encode each symbol before joining, matching the pattern
      // already used correctly for /api/news/watchlist below.
      const encodedSymbols = watchlist.map(s => encodeURIComponent(s)).join(',');
      es = new EventSource(`/api/stocks/quote-stream?symbols=${encodedSymbols}`);
      es.onmessage = (e) => {
        if (cancelled) return;
        try {
          const { symbol, quote } = JSON.parse(e.data);
          // Merge one symbol in at a time — this is what makes each card
          // pop in independently instead of waiting for a batch/group.
          setQuotes(prev => ({ ...prev, [symbol]: quote }));
          // Cache only real successes — a transient failure should never
          // overwrite (or masquerade as) a previously-known good price.
          if (quote?.success) {
            const cache = readQuoteCache();
            cache[symbol] = quote;
            writeQuoteCache(cache);
          }
        } catch { /* ignore malformed event */ }
      };
      es.addEventListener('done', () => {
        es?.close();
        handleCycleEnd(false);
      });
      es.onerror = () => {
        // Connection dropped before "done" (network blip, server restart,
        // etc). Close and reconnect quickly rather than waiting out the
        // full 60s cadence — see handleCycleEnd above.
        es?.close();
        handleCycleEnd(true);
      };
    };

    connect();
    // Reconnect on the same 60s cadence the old polling approach used.
    const interval = setInterval(connect, 60000);
    return () => {
      cancelled = true;
      clearInterval(interval);
      if (quickRetryTimeout) clearTimeout(quickRetryTimeout);
      es?.close();
    };
  }, [watchlist.join(',')]);
  return quotes;
}
import VaultFooter from './components/VaultFooter';
import DisclaimerBanner from './components/DisclaimerBanner';
import PrivacyPolicy from './components/PrivacyPolicy';
import TermsOfService from './components/TermsOfService';
import GlossaryPage from './components/GlossaryPage';
import LearningHub from './components/LearningHub';
import GlobalMarketsPanel from './components/GlobalMarketsPanel';
import IndianMarketsPanel from './components/IndianMarketsPanel';
import MarketsDataPanel from './components/MarketsDataPanel';
import VaultGPT from './components/VaultGPT';
import VaultGPTMarketSummary from './components/VaultGPTMarketSummary';
import VaultGPTWatchlistSummary from './components/VaultGPTWatchlistSummary';
import StocksToBuy from './components/StocksToBuy';

interface NewsItem {
  title: string;
  url: string;
  source: string;
  time: string;
  publishedAt: number | null; // epoch ms, for filtering — `time` is display-only
  imageUrl?: string | null;
  summary?: string | null;
}

interface WatchlistNewsItem extends NewsItem {
  symbol: string;
}


const NEWS_SOURCE_COLORS: Record<string, string> = {
  'ET Markets': 'text-orange-700 bg-orange-50 border-orange-200',
  'NDTV Profit': 'text-red-700 bg-red-50 border-red-200',
  'Business Standard': 'text-blue-700 bg-blue-50 border-blue-200',
  'Livemint': 'text-teal-700 bg-teal-50 border-teal-200',
  'CNBC TV18': 'text-[#CC0000] bg-red-50 border-red-300',
  'Zee Business': 'text-purple-700 bg-purple-50 border-purple-200',
  'Finnhub': 'text-blue-700 bg-blue-50 border-blue-200',
  'Yahoo Finance': 'text-purple-700 bg-purple-50 border-purple-200',
  'Google News': 'text-[var(--color-ink-soft)] bg-[var(--color-paper-raised)] border-[var(--color-rule)]',
};

function fmtTime(unixSec: number): string {
  const diff = Date.now() - unixSec * 1000;
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  if (diff < 3600000) return `${mins}m ago`;
  if (diff < 86400000) return `${hours}h ago`;
  return new Date(unixSec * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

// ---------------------------------------------------------------------------
// THEME (light / dark mode)
// Persists choice to localStorage and reflects it as data-theme="light"|"dark"
// on <html>, which index.css keys all its dark-mode color overrides off of.
// If the person hasn't chosen yet, we default to their OS preference.
// ---------------------------------------------------------------------------
type Theme = 'light' | 'dark';

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem('vault-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // localStorage unavailable — fall through to OS preference
  }
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('vault-theme', theme);
    } catch {
      // ignore — e.g. private browsing with storage disabled
    }
  }, [theme]);

  const toggleTheme = () => setTheme(t => (t === 'dark' ? 'light' : 'dark'));
  return [theme, toggleTheme];
}

// Small switch used in both the landing-page header and the dashboard header.
function ThemeToggle({ theme, onToggle, light }: { theme: Theme; onToggle: () => void; light?: boolean }) {
  return (
    <button
      onClick={onToggle}
      title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`theme-toggle ${light ? 'opacity-90 hover:opacity-100' : ''}`}
    >
      <span className="theme-toggle-knob">
        {theme === 'dark' ? <Moon className="w-3 h-3" /> : <Sun className="w-3 h-3" />}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// CLIENT-SIDE RSS FETCHING
// RSS feeds are fetched directly in the browser via rss2json.com (free, no key)
// This bypasses server-side IP blocks that Indian news sites apply to cloud IPs.
// rss2json converts any public RSS feed to JSON and handles CORS.
// ---------------------------------------------------------------------------

const RSS_FEEDS: Array<{ url: string; source: string }> = [
  // ET Markets — dedicated equity/market section feeds
  { url: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms', source: 'ET Markets' },
  { url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',     source: 'ET Markets' },
  { url: 'https://economictimes.indiatimes.com/markets/stocks/recos/rssfeeds/2146843.cms', source: 'ET Markets' },
  // NDTV Profit
  { url: 'https://feeds.feedburner.com/ndtvprofit-latest',         source: 'NDTV Profit' },
  { url: 'https://www.ndtvprofit.com/feed',                        source: 'NDTV Profit' },
  // Business Standard — stocks & markets feeds only (finance-103 is press releases)
  { url: 'https://www.business-standard.com/rss/markets-106.rss',  source: 'Business Standard' },
  { url: 'https://www.business-standard.com/rss/stocks-10901.rss', source: 'Business Standard' },
  // Livemint — try both with and without .xml suffix since the proxy sometimes needs it
  { url: 'https://www.livemint.com/rss/markets',                   source: 'Livemint' },
  { url: 'https://www.livemint.com/rss/markets.xml',               source: 'Livemint' },
  { url: 'https://www.livemint.com/rss/companies',                 source: 'Livemint' },
  { url: 'https://www.livemint.com/rss/companies.xml',             source: 'Livemint' },
  // CNBC TV18
  { url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml',           source: 'CNBC TV18' },
  { url: 'https://www.cnbctv18.com/commonfeeds/v1/eng/rss/market.xml',           source: 'CNBC TV18' },
  { url: 'https://www.cnbctv18.com/commonfeeds/v1/eng/rss/personal-finance.xml', source: 'CNBC TV18' },
  // Zee Business
  { url: 'https://zeenews.india.com/rss/business-stocks.xml', source: 'Zee Business' },
  { url: 'https://www.zeebiz.com/rss/india',                  source: 'Zee Business' },
];

const BLOCK_WORDS = [
  'world cup','fifa','football','soccer','cricket match','ipl match',
  'tennis','olympics','eliminated','curacao','ivory coast','bollywood',
  'movie','celebrity','recipe','earthquake','social security',
  'washington lawmakers','motley fool','tmx','afp wire','T20','ODI','exam','actor','actress','box office'
];

// Drop anything older than this from every feed — keeps the news panels
// focused on recent coverage instead of accumulating months-old articles
// some feeds (especially Google News searches) can return.
const NEWS_MAX_AGE_DAYS = 7;

// Normalise an RSS pubDate string before parsing.
//
// Two distinct problems show up here, both specific to Livemint/CNBC TV18:
//
// 1. Their RAW feed uses "IST" as the timezone abbreviation (e.g.
//    "Sun, 28 Jun 2026 14:30:00 IST"). Browsers don't recognise "IST" and
//    return Invalid Date — fixed by swapping it for the numeric "+0530".
//
// 2. When the rss2json.com proxy (our primary fetch path) re-serves that
//    same item, it frequently STRIPS the "IST"/timezone token entirely and
//    reformats the date as a bare "YYYY-MM-DD HH:mm:ss" string — but the
//    hour:minute:second numbers are still the original IST wall-clock time,
//    just with nothing left to mark them as such. New Date() on a string
//    like that is parsed as UTC by some engines and as local time by
//    others, and EITHER reading is wrong here: the numbers are IST, not UTC
//    and not the visitor's local time. The visible symptom isn't "Invalid
//    Date" (which we already guard against) — it's a silently wrong "ago"
//    figure, which on the Markets tab can read as the badge being blank if
//    the resulting offset pushes the diff negative.
//
// Fix: detect the no-timezone "YYYY-MM-DD HH:mm:ss" / "YYYY-MM-DDTHH:mm:ss"
// shape and explicitly append the +05:30 offset ourselves, exactly like we
// already do for an explicit "IST" token, instead of leaving it for the
// runtime to guess.
function normalisePubDate(dateStr: string): string {
  let s = dateStr.trim();
  // Strip CDATA wrappers — some Livemint items wrap <pubDate> in CDATA when
  // fetched via the raw-XML (allorigins) proxy path, e.g.:
  // <![CDATA[Sun, 28 Jun 2026 14:30:00 IST]]>
  // Leaving the wrapper intact makes new Date() return Invalid Date → 'Recently'.
  s = s.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
  // Explicit "IST" abbreviation -> numeric offset.
  s = s.replace(/\bIST\b/g, '+0530');
  // Bare "YYYY-MM-DD HH:mm:ss[.mmm]" or "YYYY-MM-DDTHH:mm:ss[.mmm]" with
  // NO trailing offset/Z — rss2json strips the IST token and re-emits the
  // wall-clock time as a bare string. Append +05:30 so it isn't guessed
  // as UTC or local time (both wrong — the numbers are IST wall-clock).
  // The optional \.\d+ handles millisecond suffixes rss2json sometimes adds
  // (e.g. "2026-06-28 09:30:00.000") which would otherwise slip past the
  // regex and be parsed as UTC, producing a wrong "ago" figure.
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) {
    s = s.replace(' ', 'T').replace(/\.\d+$/, '') + '+05:30';
  }
  return s;
}

// Builds the "Xm ago" / "Xh ago" / "DD Mon" label. NEVER returns an empty
// string for a non-empty input — a parse failure falls back to "Recently"
// rather than rendering as a blank badge (which is what made CNBC TV18 /
// Livemint items look like they had no timestamp at all on the Markets tab).
function fmtPubDate(dateStr: string): string {
  if (!dateStr) return '';
  const date = new Date(normalisePubDate(dateStr));
  if (isNaN(date.getTime())) return 'Recently';
  const diff = Date.now() - date.getTime();
  // A "future" timestamp (clock skew between the source and the reader, or
  // a feed that publishes slightly ahead) should still read as "just now"
  // rather than a confusing negative figure.
  if (diff < 0) return 'Just now';
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${mins}m ago`;
  if (diff < 86400000) return `${hours}h ago`;
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

// Parses a raw RSS pubDate string to epoch ms, or null if missing/unparsable.
// Used to filter out stale articles — `time` above is for display only and
// loses precision (and the year) once an item is more than a day old.
function parsePubDate(dateStr: string): number | null {
  if (!dateStr) return null;
  const ms = new Date(normalisePubDate(dateStr)).getTime();
  return isNaN(ms) ? null : ms;
}

// Keep only items published within the last N days. Items with no parsable
// date are kept rather than dropped — better to show an unfiltered item than
// to silently lose real headlines because of a date-format quirk in a feed.
function withinLastDays(publishedAt: number | null, days: number): boolean {
  if (publishedAt === null) return true;
  return Date.now() - publishedAt <= days * 86400000;
}

function isBlockedArticle(title: string, description: string): boolean {
  const text = (title + ' ' + description).toLowerCase();
  return BLOCK_WORDS.some(w => text.includes(w));
}

// ---------------------------------------------------------------------------
// MULTI-PROXY RSS FETCHING
// We try 3 different CORS proxies in sequence so that if one is rate-limited
// or down, the feed still loads. Order: rss2json → allorigins → corsproxy.io
// ---------------------------------------------------------------------------

function extractImageFromHtml(html: string): string | null {
  if (!html) return null;
  // Google News wraps content in CDATA with <img> tags
  const patterns = [
    /<img[^>]+src=["']([^"']+)["'][^>]*>/i,
    /src=["']([^"']+\.(?:jpg|jpeg|png|webp|gif)[^"']*)["']/i,
    /<media:thumbnail[^>]+url=["']([^"']+)["']/i,
    /<media:content[^>]+url=["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1] && !m[1].includes('1x1') && m[1].startsWith('http')) return m[1];
  }
  return null;
}

function parseRssItems(xmlText: string, source: string): NewsItem[] {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'text/xml');
    const items = Array.from(doc.querySelectorAll('item'));
    return items.slice(0, 25).map(item => {
      const title = item.querySelector('title')?.textContent?.trim() || '';
      const link  = item.querySelector('link')?.textContent?.trim()
                 || item.querySelector('guid')?.textContent?.trim() || '';
      const pubDate = item.querySelector('pubDate')?.textContent?.trim() || '';
      const desc = item.querySelector('description')?.textContent || '';
      const rawXml = item.innerHTML || '';

      // Try every image source in priority order
      const encUrl = item.querySelector('enclosure')?.getAttribute('url') || null;
      const mediaUrl = item.querySelector('content')?.getAttribute('url')
                    || item.querySelector('thumbnail')?.getAttribute('url') || null;
      const imageUrl = encUrl || mediaUrl
                    || extractImageFromHtml(desc)
                    || extractImageFromHtml(rawXml)
                    || null;

      const summary = desc.replace(/<[^>]+>/g, '').trim().slice(0, 200);
      const publishedAt = parsePubDate(pubDate);
      return { title, url: link, source, time: fmtPubDate(pubDate), publishedAt, imageUrl, summary: summary || null };
    }).filter(n =>
      n.title && n.url &&
      !isBlockedArticle(n.title, n.summary || '') &&
      withinLastDays(n.publishedAt, NEWS_MAX_AGE_DAYS)
    );
  } catch {
    return [];
  }
}

async function fetchFeedViaProxy(feedUrl: string, source: string): Promise<NewsItem[]> {
  const encoded = encodeURIComponent(feedUrl);

  // Proxy 1: rss2json.com (JSON response, very clean)
  try {
    const r = await fetch(
      `https://api.rss2json.com/v1/api.json?rss_url=${encoded}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (r.ok) {
      const data = await r.json();
      if (data.status === 'ok' && Array.isArray(data.items) && data.items.length > 0) {
        return data.items
          .map((item: any) => {
            const desc = item.description || item.content || '';
            const imageUrl = item.thumbnail
                          || item.enclosure?.link
                          || extractImageFromHtml(desc)
                          || null;
            return {
              title: item.title?.trim() || '',
              url: item.link || '',
              source,
              time: fmtPubDate(item.pubDate),
              publishedAt: parsePubDate(item.pubDate),
              imageUrl,
              summary: desc ? desc.replace(/<[^>]+>/g, '').trim().slice(0, 200) : null,
            };
          })
          .filter((n: NewsItem) =>
            n.title && n.url &&
            !isBlockedArticle(n.title, n.summary || '') &&
            withinLastDays(n.publishedAt, NEWS_MAX_AGE_DAYS)
          );
      }
    }
  } catch { /* fall through */ }

  // Proxy 2: allorigins.win (returns raw XML)
  try {
    const r = await fetch(
      `https://api.allorigins.win/get?url=${encoded}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (r.ok) {
      const data = await r.json();
      if (data.contents) return parseRssItems(data.contents, source);
    }
  } catch { /* fall through */ }

  // Proxy 3: corsproxy.io
  try {
    const r = await fetch(
      `https://corsproxy.io/?${encoded}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (r.ok) {
      const text = await r.text();
      if (text) return parseRssItems(text, source);
    }
  } catch { /* fall through */ }

  return [];
}

async function fetchAllNSENews(): Promise<NewsItem[]> {
  try {
    const response = await fetch('/api/news/top', { signal: AbortSignal.timeout(12500) });
    if (response.ok) {
      const { news } = await response.json();
      if (Array.isArray(news) && news.length) return news;
    }
  } catch { /* browser fallback */ }
  const results = await Promise.allSettled(
    RSS_FEEDS.map(({ url, source }) => fetchFeedViaProxy(url, source))
  );

  // Group by source, deduplicated globally
  const bySource: Record<string, NewsItem[]> = {};
  const globalSeen = new Set<string>();

  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    for (const item of result.value) {
      if (!item.url || globalSeen.has(item.url)) continue;
      globalSeen.add(item.url);
      if (!bySource[item.source]) bySource[item.source] = [];
      bySource[item.source].push(item);
    }
  }

  // Cap each source so no single publisher dominates
  const SOURCE_CAP = 8;
  for (const src of Object.keys(bySource)) {
    bySource[src] = bySource[src].slice(0, SOURCE_CAP);
  }

  // Round-robin interleave across sources
  const SOURCE_ORDER = ['ET Markets', 'NDTV Profit', 'CNBC TV18', 'Business Standard', 'Livemint'];
  const allSources = [
    ...SOURCE_ORDER.filter(s => bySource[s]?.length),
    ...Object.keys(bySource).filter(s => !SOURCE_ORDER.includes(s) && bySource[s]?.length),
  ];

  const interleaved: NewsItem[] = [];
  const maxLen = Math.max(0, ...allSources.map(s => bySource[s]?.length ?? 0));
  for (let i = 0; i < maxLen; i++) {
    for (const src of allSources) {
      if (bySource[src]?.[i]) interleaved.push(bySource[src][i]);
    }
  }

  return interleaved;
}

function TopNews() {
  const [news, setNews] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [newsError, setNewsError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [activeSource, setActiveSource] = useState<string>('All');

  useEffect(() => {
    setLoading(true);
    setNewsError(false);
    fetchAllNSENews()
      .then(articles => {
        setNews(articles);
        if (articles.length === 0) setNewsError(true);
      })
      .catch(() => {
        setNews([]);
        setNewsError(true);
      })
      .finally(() => setLoading(false));
  }, [retryKey]);

  const sources = ['All', ...Array.from(new Set(news.map(n => n.source)))];
  const filtered = activeSource === 'All' ? news : news.filter(n => n.source === activeSource);

  // Featured story is the first with an image
  const featured = filtered.find(n => n.imageUrl);
  const rest = filtered.filter(n => n !== featured).slice(0, 20);

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-4">
      <div className="flex justify-between items-center">
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape flex items-center gap-1.5">
          <Newspaper className="w-3.5 h-3.5" /> NSE Market News
          <span className="text-[10px] ml-1 text-[var(--color-ink-soft)]/70">· ET Markets · NDTV Profit · CNBC TV18 · Business Standard · Livemint</span>
        </h5>
        {newsError && !loading && (
          <button
            onClick={() => setRetryKey(k => k + 1)}
            className="text-[11px] font-tape font-bold text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] flex items-center gap-1 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" /> Retry
          </button>
        )}
      </div>

      {/* Source filter tabs */}
      {!loading && news.length > 0 && (
        <div className="flex gap-1.5 flex-wrap">
          {sources.map(src => {
            const isActive = activeSource === src;
            const colors: Record<string, string> = {
              'ET Markets': isActive ? 'bg-orange-600 text-white border-orange-600' : 'text-orange-700 bg-orange-50 border-orange-200 hover:bg-orange-100',
              'NDTV Profit': isActive ? 'bg-red-600 text-white border-red-600' : 'text-red-700 bg-red-50 border-red-200 hover:bg-red-100',
              'CNBC TV18': isActive ? 'bg-[#CC0000] text-white border-[#CC0000]' : 'text-[#CC0000] bg-red-50 border-red-300 hover:bg-red-100',
              'Business Standard': isActive ? 'bg-blue-600 text-white border-blue-600' : 'text-blue-700 bg-blue-50 border-blue-200 hover:bg-blue-100',
              'Livemint': isActive ? 'bg-teal-600 text-white border-teal-600' : 'text-teal-700 bg-teal-50 border-teal-200 hover:bg-teal-100',
              'All': isActive ? 'bg-[var(--color-ink)] text-white border-[var(--color-ink)]' : 'text-[var(--color-ink-soft)] bg-[var(--color-paper)] border-[var(--color-rule)] hover:bg-[var(--color-paper-raised)]',
            };
            return (
              <button key={src} onClick={() => setActiveSource(src)}
                className={`text-[11px] font-bold px-2.5 py-1 rounded-full border font-tape uppercase tracking-wide transition-all cursor-pointer ${colors[src] || (isActive ? 'bg-[var(--color-ink)] text-white border-[var(--color-ink)]' : 'text-[var(--color-ink-soft)] bg-[var(--color-paper)] border-[var(--color-rule)]')}`}>
                {src}
              </button>
            );
          })}
        </div>
      )}

      {loading && (
        <div className="flex items-center gap-2 py-4 text-[var(--color-ink-soft)]">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-xs font-tape">Fetching top stories…</span>
        </div>
      )}
      {!loading && news.length === 0 && (
        <div className="py-4 space-y-3">
          <div className="text-center space-y-1">
            <p className="text-xs font-bold text-[var(--color-ink)]">News feeds temporarily unavailable</p>
            <p className="text-[12px] text-[var(--color-ink-soft)]">News is temporarily unavailable. Here are direct links:</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: 'ET Markets', url: 'https://economictimes.indiatimes.com/markets', color: 'text-orange-700 bg-orange-50 border-orange-200' },
              { label: 'NDTV Profit', url: 'https://www.ndtvprofit.com/markets', color: 'text-red-700 bg-red-50 border-red-200' },
              { label: 'CNBC TV18', url: 'https://www.cnbctv18.com/market/', color: 'text-[#CC0000] bg-red-50 border-red-300' },
              { label: 'Business Standard', url: 'https://www.business-standard.com/markets', color: 'text-blue-700 bg-blue-50 border-blue-200' },
              { label: 'Livemint', url: 'https://www.livemint.com/market', color: 'text-teal-700 bg-teal-50 border-teal-200' },
            ].map(({ label, url, color }) => (
              <a key={label} href={url} target="_blank" rel="noopener noreferrer"
                className={`flex items-center justify-between px-3 py-2 rounded-lg border text-[13px] font-bold hover:opacity-80 transition-opacity ${color}`}>
                {label}
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            ))}
          </div>
          <div className="flex justify-center">
            <button
              onClick={() => setRetryKey(k => k + 1)}
              className="mt-1 text-[12px] font-tape font-bold text-[var(--color-ledger-green)] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Try again
            </button>
          </div>
        </div>
      )}
      {!loading && news.length > 0 && (
        <div className="space-y-4">
          {/* Featured story with image */}
          {featured && (
            <a href={featured.url} target="_blank" rel="noopener noreferrer"
              className="block rounded-xl overflow-hidden border rule-line hover:shadow-lg transition-all group">
              {featured.imageUrl && (
                <div className="w-full h-40 sm:h-48 overflow-hidden bg-[var(--color-rule)]">
                  <img src={featured.imageUrl} alt="" className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    onError={(e) => { (e.target as HTMLImageElement).parentElement!.style.display='none'; }} />
                </div>
              )}
              <div className="p-3 bg-[var(--color-paper)] space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border font-tape uppercase tracking-wide ${NEWS_SOURCE_COLORS[featured.source] || 'text-[var(--color-brass)] bg-[var(--color-brass-soft)] border-[var(--color-brass)]/20'}`}>
                    {featured.source}
                  </span>
                  <span className="text-[11px] text-[var(--color-ink-soft)] font-tape">{featured.time}</span>
                </div>
                <p className="text-sm font-semibold text-[var(--color-ink)] leading-snug group-hover:text-[var(--color-ledger-green)] transition-colors">
                  {featured.title}
                </p>
                {featured.summary && <p className="text-[12px] text-[var(--color-ink-soft)] line-clamp-2">{featured.summary}</p>}
              </div>
            </a>
          )}
          {/* Remaining stories */}
          <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar pr-1">
            {rest.map((item, i) => {
              const srcColor = NEWS_SOURCE_COLORS[item.source] || 'text-[var(--color-brass)] bg-[var(--color-brass-soft)] border-[var(--color-brass)]/20';
              return (
                <a key={i} href={item.url} target="_blank" rel="noopener noreferrer"
                  className="flex items-start gap-2.5 p-2.5 bg-[var(--color-paper)] border rule-line rounded-lg hover:border-[var(--color-ledger-green)]/40 hover:shadow-sm transition-all group">
                  {item.imageUrl && (
                    <div className="w-14 h-14 rounded-lg overflow-hidden bg-[var(--color-rule)] shrink-0">
                      <img src={item.imageUrl} alt="" className="w-full h-full object-cover"
                        onError={(e) => { (e.target as HTMLImageElement).parentElement!.style.display='none'; }} />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1 mb-0.5">
                      <span className={`text-[9px] font-bold px-1 py-0.5 rounded border font-tape uppercase tracking-wide ${srcColor}`}>{item.source}</span>
                      <span className="text-[10px] text-[var(--color-ink-soft)] font-tape">{item.time}</span>
                    </div>
                    <p className="text-[13px] font-semibold text-[var(--color-ink)] leading-snug group-hover:text-[var(--color-ledger-green)] transition-colors line-clamp-2">
                      {item.title}
                    </p>
                  </div>
                </a>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ── WatchlistNews: parallel fetch + progressive render ───────────────────

// Company name aliases: maps NSE ticker → common names used in news headlines.
// This is the key fix — ET Markets/NDTV Profit write "Airtel", not "BHARTIARTL".
const COMPANY_ALIASES: Record<string, string[]> = {
  RELIANCE:       ['Reliance', 'RIL', 'Reliance Industries'],
  BHARTIARTL:     ['Airtel', 'Bharti Airtel', 'Bharti'],
  TCS:            ['TCS', 'Tata Consultancy'],
  INFY:           ['Infosys', 'Infy'],
  HDFCBANK:       ['HDFC Bank', 'HDFCBank'],
  ICICIBANK:      ['ICICI Bank', 'ICICI'],
  SBIN:           ['SBI', 'State Bank'],
  WIPRO:          ['Wipro'],
  AXISBANK:       ['Axis Bank', 'Axis'],
  KOTAKBANK:      ['Kotak', 'Kotak Mahindra Bank'],
  LT:             ['L&T', 'Larsen & Toubro', 'Larsen Toubro'],
  HCLTECH:        ['HCL Tech', 'HCL Technologies'],
  HINDUNILVR:     ['HUL', 'Hindustan Unilever'],
  BAJFINANCE:     ['Bajaj Finance'],
  BAJAJFINSV:     ['Bajaj Finserv'],
  MARUTI:         ['Maruti', 'Maruti Suzuki'],
  ASIANPAINT:     ['Asian Paints'],
  TITAN:          ['Titan'],
  SUNPHARMA:      ['Sun Pharma', 'Sun Pharmaceutical'],
  ONGC:           ['ONGC', 'Oil and Natural Gas'],
  POWERGRID:      ['Power Grid', 'PowerGrid'],
  NTPC:           ['NTPC'],
  ADANIENT:       ['Adani Enterprises', 'Adani Ent'],
  ADANIPORTS:     ['Adani Ports'],
  ADANIGREEN:     ['Adani Green'],
  ADANIPOWER:     ['Adani Power'],
  TATAMOTORS:     ['Tata Motors'],
  TATASTEEL:      ['Tata Steel'],
  JSWSTEEL:       ['JSW Steel'],
  HINDALCO:       ['Hindalco'],
  COALINDIA:      ['Coal India'],
  BPCL:           ['BPCL', 'Bharat Petroleum'],
  IOC:            ['IOC', 'Indian Oil'],
  HPCL:           ['HPCL', 'Hindustan Petroleum'],
  GRASIM:         ['Grasim'],
  ULTRACEMCO:     ['UltraTech', 'Ultra Tech Cement'],
  SHREECEM:       ['Shree Cement'],
  DMART:          ['DMart', 'D-Mart', 'Avenue Supermarts'],
  PIDILITIND:     ['Pidilite'],
  SIEMENS:        ['Siemens'],
  ABB:            ['ABB'],
  HAVELLS:        ['Havells'],
  VOLTAS:         ['Voltas'],
  MUTHOOTFIN:     ['Muthoot Finance', 'Muthoot'],
  CHOLAFIN:       ['Chola Finance', 'Cholamandalam'],
  SHRIRAMFIN:     ['Shriram Finance', 'Shriram'],
  IRFC:           ['IRFC', 'Indian Railway Finance'],
  IRCTC:          ['IRCTC'],
  HAL:            ['HAL', 'Hindustan Aeronautics'],
  BEL:            ['BEL', 'Bharat Electronics'],
  BHEL:           ['BHEL', 'Bharat Heavy'],
  DIVISLAB:       ["Divi's Lab", "Divi's Laboratories"],
  DRREDDY:        ["Dr Reddy", "Dr. Reddy's"],
  CIPLA:          ['Cipla'],
  APOLLOHOSP:     ['Apollo Hospitals', 'Apollo Hospital'],
  FORTIS:         ['Fortis'],
  MAXHEALTH:      ['Max Healthcare', 'Max Health'],
  ZOMATO:         ['Zomato'],
  PAYTM:          ['Paytm', 'One 97'],
  NYKAA:          ['Nykaa', 'FSN E-Commerce'],
  POLICYBZR:      ['PolicyBazaar', 'PB Fintech'],
  INDIGO:         ['IndiGo', 'InterGlobe Aviation'],
  SPICEJET:       ['SpiceJet'],
  AIAENG:         ['AIA Engineering'],
  PERSISTENT:     ['Persistent Systems'],
  COFORGE:        ['Coforge'],
  MPHASIS:        ['Mphasis'],
  LTIM:           ['LTIMindtree', 'LTI Mindtree'],
  TECHM:          ['Tech Mahindra', 'TechM'],
  IDEA:           ['Vodafone Idea', 'Vi '],  // 'Vi ' with trailing space prevents matching 'dividend' etc
  DIXON:          ['Dixon Technologies', 'Dixon Tech'],
  AMBER:          ['Amber Enterprises'],
  KAYNES:         ['Kaynes Technology'],
  TATAPOWER:      ['Tata Power'],
  CESC:           ['CESC'],
  NHPC:           ['NHPC'],
  SJVN:           ['SJVN'],
  RECLTD:         ['REC Limited', 'REC Ltd'],
  PFC:            ['PFC', 'Power Finance'],
  'BAJAJ_AUTO':   ['Bajaj Auto'],
  HEROMOTOCO:     ['Hero Moto', 'Hero MotoCorp'],
  EICHERMOT:      ['Eicher Motors', 'Royal Enfield'],
  'M_M':          ['M&M', 'Mahindra', 'Mahindra & Mahindra'],
  TVSMOTOR:       ['TVS Motor'],
  CUMMINSIND:     ['Cummins India'],
  MOTHERSON:      ['Motherson', 'Samvardhana Motherson'],
  BOSCHLTD:       ['Bosch'],
  APOLLOTYRE:     ['Apollo Tyres'],
  MRF:            ['MRF'],
  BALKRISIND:     ['Balkrishna Industries', 'BKT'],
  ZYDUSLIFE:      ['Zydus Lifesciences', 'Zydus'],
  TORNTPHARM:     ['Torrent Pharma', 'Torrent Pharmaceuticals'],
  LUPIN:          ['Lupin'],
  ALKEM:          ['Alkem'],
  IPCALAB:        ['IPCA Laboratories', 'IPCA'],
  ABBOTINDIA:     ['Abbott India'],
  PFIZER:         ['Pfizer'],
  GLAXO:          ['GSK', 'GlaxoSmithKline'],
  AUROPHARMA:     ['Aurobindo Pharma'],
  NATCO:          ['Natco Pharma'],
  IDEAFORGE:      ['ideaForge', 'ideaForge Technology'],
};

// Words so common they'd cause false positives if matched as a bare substring.
// These terms require word-boundary matching to avoid "IDEA" hitting "idea",
// "LT" hitting "latest", "Vi" hitting "dividend", "IOC" hitting "social" etc.
const REQUIRES_WORD_BOUNDARY = new Set([
  'IDEA', 'LT', 'IOC', 'BEL', 'ABB', 'MRF', 'BKT', 'Vi', 'HAL', 'PFC',
  'TCS', 'RIL', 'SBI', 'HUL', 'M&M', 'Airtel', 'Wipro', 'Titan', 'Cipla',
  'Lupin', 'Voltas', 'Havells', 'Siemens', 'Bosch', 'Pfizer', 'NTPC',
  'NHPC', 'SJVN', 'CESC', 'ONGC', 'BPCL', 'HPCL', 'BHEL', 'Zomato',
  'Paytm', 'IndiGo', 'Nykaa', 'Fortis', 'Coforge', 'Mphasis',
]);

// Get all search terms for a symbol: the symbol itself + any known aliases
function getSearchTerms(sym: string): string[] {
  const clean = sym.replace(/\.(NS|BO|BSE|NSE)$/i, '').replace(/[-_].*$/, '').toUpperCase();
  const aliases = COMPANY_ALIASES[clean] || [];
  return [clean, ...aliases];
}

// Word-boundary aware match: checks \bTERM\b for ambiguous short/common terms,
// plain substring for long unambiguous names like "Reliance Industries".
function termMatchesText(term: string, upperText: string): boolean {
  const upperTerm = term.toUpperCase();
  if (REQUIRES_WORD_BOUNDARY.has(term) || term.length <= 4) {
    // Use word boundary — won't match "IDEA" inside "idea" mid-word in surrounding text
    const re = new RegExp('(?<![A-Z0-9])' + upperTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Z0-9])', 'i');
    return re.test(upperText);
  }
  return upperText.includes(upperTerm);
}

// Match article text against all known terms for a symbol
function matchesSymbol(text: string, sym: string): boolean {
  const upper = text.toUpperCase();
  return getSearchTerms(sym).some(term => termMatchesText(term, upper));
}

function WatchlistNews({ watchlist }: { watchlist: string[] }) {
  const [articles, setArticles] = useState<WatchlistNewsItem[]>([]);
  const [done, setDone]         = useState(false);   // true once all fetches complete
  const [total, setTotal]       = useState(0);        // total tasks launched
  const [finished, setFinished] = useState(0);        // tasks completed
  const [retryKey, setRetryKey] = useState(0);
  const [filterSym, setFilterSym] = useState<string | null>(null); // null = All

  const loading = !done && articles.length === 0;
  const scanning = !done && articles.length > 0;
  const error = done && articles.length === 0;

  useEffect(() => {
    if (watchlist.length === 0) return;

    // Reset
    setArticles([]);
    setDone(false);
    setFinished(0);

    let cancelled = false;
    const syms = watchlist.map(s =>
      s.replace(/\.(NS|BO|BSE|NSE)$/i, '').toUpperCase()
    );

    // Single request to OUR OWN backend instead of fanning out ~70+ requests
    // (12 stocks × 6 sites, plus general feeds) through free public CORS
    // proxies (allorigins.win / corsproxy.io) directly from the browser.
    // Those proxies CORS-block or 503 under that kind of load — and the
    // server already has this exact data via /api/news/watchlist, fetched
    // server-to-server (no CORS issue at all), with the same per-symbol
    // relevance filtering and already cached for 5 minutes.
    const controller = new AbortController();
    const batches = Array.from({length: Math.ceil(syms.length/10)}, (_,i)=>syms.slice(i*10,i*10+10));
    setTotal(batches.length);
    void (async () => {
      const seen = new Set<string>();
      const articles: WatchlistNewsItem[] = [];
      for (const batch of batches) {
        if (cancelled) return;
        const params = new URLSearchParams({symbols:batch.join(','), names:batch.map(sym =>
          (getSearchTerms(sym)[1] || sym).replaceAll(',', ' ')).join(',')});
        try {
          const r = await fetch('/api/news/watchlist?' + params, {signal:controller.signal});
          if (r.ok) {
            const data = await r.json();
            if (cancelled) return;
            for (const item of data.articles || []) {
              if (!/^https?:\/\//i.test(item.url) || seen.has(item.url)) continue;
              seen.add(item.url);
              articles.push({...item,publishedAt:item.publishedAt ?? null});
            }
            setArticles([...articles]);
          }
        } catch { /* continue through independent batches */ }
        if (!cancelled) setFinished(n=>n+1);
      }
      if (!cancelled) setDone(true);
    })();
    return () => { cancelled = true; controller.abort(); };
  }, [watchlist.join(','), retryKey]);

  if (watchlist.length === 0) return null;

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-4">
      <div className="flex justify-between items-center">
        <h5 className="text-[13px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape flex items-center gap-1.5">
          <Bell className="w-3.5 h-3.5 text-[var(--color-ledger-green)]" />
          Your Watchlist in the News
          <span className="text-[10px] ml-1 text-[var(--color-ink-soft)]/70">· {watchlist.length} stocks tracked</span>
        </h5>
        <button
          onClick={() => setRetryKey(k => k + 1)}
          disabled={!done}
          className="text-[11px] font-tape font-bold text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <RefreshCw className={`w-3 h-3 ${!done ? 'animate-spin' : ''}`} />
          {!done ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {/* Initial loading — nothing found yet */}
      {loading && (
        <div className="space-y-3 py-2">
          <div className="flex items-center gap-2 text-[var(--color-ink-soft)]">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="text-[12px] font-tape">Scanning {total} sources simultaneously…</span>
          </div>
          {/* Progress bar */}
          <div className="w-full h-1 bg-[var(--color-rule)] rounded-full overflow-hidden">
            <div
              className="h-full bg-[var(--color-ledger-green)] rounded-full transition-all duration-300"
              style={{ width: total > 0 ? `${Math.round((finished / total) * 100)}%` : '0%' }}
            />
          </div>
          <p className="text-[11px] text-[var(--color-ink-soft)]/60 font-tape">
            {finished}/{total} feeds checked · {watchlist.length} stocks tracked
          </p>
        </div>
      )}

      {/* Still scanning but already have results */}
      {scanning && (
        <div className="flex items-center gap-2 mb-1">
          <Loader2 className="w-3 h-3 animate-spin text-[var(--color-ledger-green)] shrink-0" />
          <div className="flex-1 h-0.5 bg-[var(--color-rule)] rounded-full overflow-hidden">
            <div
              className="h-full bg-[var(--color-ledger-green)] rounded-full transition-all duration-300"
              style={{ width: total > 0 ? `${Math.round((finished / total) * 100)}%` : '0%' }}
            />
          </div>
          <span className="text-[11px] font-tape text-[var(--color-ink-soft)]">{articles.length} found</span>
        </div>
      )}

      {/* Empty error state — only shown when all fetches done and nothing found */}
      {error && (
        <div className="py-3 space-y-3">
          <div className="text-center">
            <p className="text-xs font-bold text-[var(--color-ink)]">No watchlist news found right now</p>
            <p className="text-[12px] text-[var(--color-ink-soft)] mt-0.5">Search for your stocks directly:</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {watchlist.slice(0, 6).map(sym => {
              const short = sym.replace(/\.(NS|BO|BSE|NSE)$/i, '');
              return (
                <a key={sym}
                  href={`https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(short)}`}
                  target="_blank" rel="noopener noreferrer"
                  className="text-[11px] font-bold px-2 py-1 rounded border font-tape uppercase tracking-wide bg-[var(--color-ink)] text-white border-[var(--color-ink)] hover:opacity-80 transition-opacity flex items-center gap-1">
                  {short} <ExternalLink className="w-2.5 h-2.5" />
                </a>
              );
            })}
          </div>
          <button
            onClick={() => setRetryKey(k => k + 1)}
            className="text-[12px] font-tape font-bold text-[var(--color-ledger-green)] hover:underline flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" /> Retry
          </button>
        </div>
      )}

      {/* Stock filter tabs */}
      {articles.length > 0 && watchlist.length > 1 && (() => {
        const symsWithNews = watchlist.filter(s => articles.some(a => a.symbol === s.replace(/\.(NS|BO|BSE|NSE)$/i,'').replace(/[-].*$/,'').toUpperCase()));
        if (symsWithNews.length < 2) return null;
        return (
          <div className="flex flex-wrap gap-1.5">
            <button onClick={() => setFilterSym(null)}
              className={`text-[10px] font-tape font-bold px-2.5 py-1 rounded-lg transition-colors ${filterSym === null ? 'bg-[var(--color-ink)] text-white' : 'bg-[var(--color-paper)] border rule-line text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'}`}>
              All ({articles.length})
            </button>
            {symsWithNews.map(sym => {
              const short = sym.replace(/\.(NS|BO|BSE|NSE)$/i,'').replace(/[-].*$/,'').toUpperCase();
              const count = articles.filter(a => a.symbol === short).length;
              return (
                <button key={sym} onClick={() => setFilterSym(filterSym === short ? null : short)}
                  className={`text-[10px] font-tape font-bold px-2.5 py-1 rounded-lg transition-colors ${filterSym === short ? 'bg-[var(--color-ledger-green)] text-white' : 'bg-[var(--color-paper)] border rule-line text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'}`}>
                  {short} <span className="opacity-70">({count})</span>
                </button>
              );
            })}
          </div>
        );
      })()}

      {/* Articles — stream in as they arrive */}
      {articles.length > 0 && (() => {
        const filtered = filterSym ? articles.filter(a => a.symbol === filterSym) : articles;
        return (
        <div className="space-y-2 max-h-[32rem] overflow-y-auto custom-scrollbar pr-1">
          {filtered.map((item, i) => {
            const srcColor = NEWS_SOURCE_COLORS[item.source] || 'text-[var(--color-brass)] bg-[var(--color-brass-soft)] border-[var(--color-brass)]/20';
            // Placeholder color based on stock symbol (consistent per symbol)
            const placeholderColors = ['bg-blue-100','bg-orange-100','bg-green-100','bg-purple-100','bg-red-100','bg-teal-100','bg-yellow-100'];
            const placeholderBg = placeholderColors[item.symbol.charCodeAt(0) % placeholderColors.length];
            return (
              <a key={item.url + i} href={item.url} target="_blank" rel="noopener noreferrer"
                className="flex items-start gap-2.5 p-2.5 bg-[var(--color-paper)] border rule-line rounded-lg hover:border-[var(--color-ledger-green)]/40 hover:shadow-sm transition-all group">
                {/* Always show image box — real image or symbol placeholder */}
                <div className="w-14 h-14 rounded-lg overflow-hidden shrink-0 bg-[var(--color-rule)]">
                  {item.imageUrl ? (
                    <img src={item.imageUrl} alt="" className="w-full h-full object-cover"
                      onError={(e) => {
                        const el = e.target as HTMLImageElement;
                        el.style.display = 'none';
                        el.parentElement!.classList.add(placeholderBg);
                        el.parentElement!.innerHTML = `<span style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:10px;font-weight:800;font-family:monospace;color:#555;letter-spacing:1px">${item.symbol.slice(0, 4)}</span>`;
                      }} />
                  ) : (
                    <div className={`w-full h-full flex items-center justify-center ${placeholderBg}`}>
                      <span className="text-[11px] font-extrabold font-tape text-[var(--color-ink-soft)] tracking-wider">{item.symbol.slice(0, 4)}</span>
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1 mb-0.5 flex-wrap">
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border font-tape uppercase tracking-wide bg-[var(--color-ink)] text-white border-[var(--color-ink)]">
                      {item.symbol}
                    </span>
                    <span className={`text-[9px] font-bold px-1 py-0.5 rounded border font-tape uppercase tracking-wide ${srcColor}`}>{item.source}</span>
                    <span className="text-[10px] text-[var(--color-ink-soft)] font-tape">{item.time}</span>
                  </div>
                  <p className="text-[13px] font-semibold text-[var(--color-ink)] leading-snug group-hover:text-[var(--color-ledger-green)] transition-colors line-clamp-2">
                    {item.title}
                  </p>
                  {item.summary && (
                    <p className="text-[11px] text-[var(--color-ink-soft)] line-clamp-1 mt-0.5">{item.summary}</p>
                  )}
                </div>
                <ExternalLink className="w-3 h-3 text-[var(--color-ink-soft)]/40 group-hover:text-[var(--color-ledger-green)] shrink-0 mt-0.5 transition-colors" />
              </a>
            );
          })}
        </div>
        );
      })()}
    </div>
  );
}

// ── India VIX + Advance/Decline Summary ─────────────────────────────────────
function IndiaVIXPanel() {
  const [vix, setVix] = useState<{ value: number; pct: number } | null>(null);
  const [advances, setAdvances] = useState<number | null>(null);
  const [declines, setDeclines] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchData = () => {
      Promise.all([
        fetch('/api/indices').then(r => r.json()),
        fetch('/api/market/sectors').then(r => r.json()),
      ]).then(([indicesData, sectorsData]) => {
        const allIndices: any[] = indicesData.indices || [];
        const vixEntry = allIndices.find((x: any) => x.name === 'INDIA VIX');
        if (vixEntry?.success) setVix({ value: vixEntry.value, pct: vixEntry.pct ?? 0 });

        // Sum advance/decline across all sectors
        const sectors: any[] = sectorsData.sectors || [];
        const totalAdv = sectors.reduce((s: number, x: any) => s + (x.advances || 0), 0);
        const totalDec = sectors.reduce((s: number, x: any) => s + (x.declines || 0), 0);
        if (totalAdv > 0 || totalDec > 0) { setAdvances(totalAdv); setDeclines(totalDec); }
        setLoading(false);
      }).catch(() => setLoading(false));
    };
    fetchData();
    const iv = setInterval(fetchData, 75000);
    return () => clearInterval(iv);
  }, []);

  if (loading) return null;
  if (!vix && !advances) return null;

  const total = (advances ?? 0) + (declines ?? 0);
  const advPct = total > 0 ? Math.round(((advances ?? 0) / total) * 100) : 50;

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-4 flex flex-wrap gap-4 items-center">
      {vix && (
        <div className="flex items-center gap-3">
          <div>
            <p className="text-[11px] font-tape font-bold text-[var(--color-ink-soft)] uppercase tracking-wider">India VIX</p>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-lg font-black font-tape text-[var(--color-ink)]">{vix.value.toFixed(2)}</span>
              <span className={`text-[12px] font-bold font-tape ${vix.pct >= 0 ? 'text-[var(--color-brick)]' : 'text-[var(--color-ledger-green)]'}`}>
                {vix.pct >= 0 ? '+' : ''}{vix.pct.toFixed(2)}%
              </span>
            </div>
            <p className="text-[10px] text-[var(--color-ink-soft)] font-tape mt-0.5">
              {vix.value < 15 ? 'Low volatility · calm market' : vix.value < 20 ? 'Moderate volatility' : vix.value < 30 ? 'Elevated fear' : 'Extreme fear'}
            </p>
          </div>
        </div>
      )}
      {advances !== null && declines !== null && (
        <div className="flex-1 min-w-48">
          <p className="text-[11px] font-tape font-bold text-[var(--color-ink-soft)] uppercase tracking-wider mb-2">Advance / Decline</p>
          <div className="flex h-2.5 rounded-full overflow-hidden gap-0.5">
            <div className="h-full bg-[var(--color-ledger-green)] rounded-l-full" style={{ width: `${advPct}%` }} />
            <div className="h-full bg-[var(--color-brick)] rounded-r-full flex-1" />
          </div>
          <div className="flex justify-between mt-1.5 text-[11px] font-tape font-bold">
            <span className="text-[var(--color-ledger-green)]">▲ {advances} Advances</span>
            <span className="text-[var(--color-brick)]">▼ {declines} Declines</span>
          </div>
        </div>
      )}
    </div>
  );
}

type AppTab = 'markets' | 'watchlist' | 'screener';
const VALID_TABS: AppTab[] = ['markets', 'watchlist', 'screener'];

function tabFromHash(hash: string): AppTab | null {
  const cleaned = hash.replace(/^#\/?/, '').toLowerCase() as AppTab;
  return VALID_TABS.includes(cleaned) ? cleaned : null;
}

// ---------------------------------------------------------------------------
// Markets / Watchlist / Screener used to be three panels toggled by a single
// useState — no URL ever changed, so the browser's own history stack had no
// record of "the user was previously on a different tab". That's exactly why
// pressing Back felt like it closed the page instead of going back a tab:
// there was nothing in history TO go back to within the app, so the browser
// fell through to whatever page was open before localhost.
//
// Fix: treat each tab as its own lightweight "page" via the URL hash
// (#markets / #watchlist / #screener) and the History API. Switching tabs
// pushes a new history entry; Back/Forward pop through those entries and
// land on the previous tab, same as real separate pages would. Refreshing
// or sharing a link to #watchlist also opens directly on that tab.
function useTabRouter(defaultTab: AppTab): [AppTab, (tab: AppTab) => void] {
  const [tab, setTab] = useState<AppTab>(() => tabFromHash(window.location.hash) ?? defaultTab);

  // On first mount, make sure the URL actually reflects the tab we're
  // showing (e.g. a fresh visit with no hash at all) without adding an
  // extra history entry for it.
  useEffect(() => {
    if (!tabFromHash(window.location.hash)) {
      window.history.replaceState(null, '', `#${defaultTab}`);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Back/Forward: read whatever tab the browser navigated to and just
  // reflect it in state — do NOT push a new entry here, or Back would
  // re-trigger a push and the user could never leave the tab stack.
  useEffect(() => {
    const onPopState = () => {
      const next = tabFromHash(window.location.hash);
      if (next) setTab(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = (next: AppTab) => {
    if (next === tab) return;
    window.history.pushState(null, '', `#${next}`);
    setTab(next);
  };

  // Distinct titles per tab — makes each one read as its own page in the
  // browser's Back/Forward history menu, not just a hash change.
  useEffect(() => {
    const titles: Record<AppTab, string> = {
      markets: 'Markets — Vault',
      watchlist: 'Watchlist — Vault',
      screener: 'Screener — Vault',
    };
    document.title = titles[tab];
  }, [tab]);

  return [tab, navigate];
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeTab, setActiveTab] = useTabRouter('markets');
  const [theme, toggleTheme] = useTheme();

  // Legal / informational pages — render outside the normal auth flow so
  // they're reachable whether the visitor is signed in or not.
  type LegalPage = 'privacy' | 'terms' | 'glossary' | 'learn' | 'learnhub' | null;
  const [legalPage, setLegalPage] = useState<LegalPage>(null);

  // These pages render as an in-place content swap, not a real route change,
  // so the browser keeps whatever scroll position you were at. Clicking from
  // the footer (bottom of page) would otherwise land you at the bottom of
  // the new page instead of the top.
  useEffect(() => {
    if (legalPage) window.scrollTo(0, 0);
  }, [legalPage]);

  // Keyboard shortcut: Ctrl+K / Cmd+K → open VaultGPT
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        const fab = document.querySelector<HTMLButtonElement>('.vgpt-fab');
        if (fab) fab.click();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [selectedStockSymbol, setSelectedStockSymbol] = useState<string | null>(null);
  const [pushNotification, setPushNotification] = useState<string | null>(null);

  // ---------------------------------------------------------------------
  // WATCHLIST — single page, all symbols, server-side batching
  //
  // FIX: pagination used to exist here because "fetching all 63 symbols
  // in one go" sounded like it would push past Yahoo/NSE's throttle. But
  // the throttle-avoidance actually happens server-side, in
  // fetchQuotesBatched (server.ts) — it already splits any symbol list
  // into YAHOO_QUOTE_BATCH_SIZE-sized chunks and fetches them ONE CHUNK AT
  // A TIME (never concurrently), streaming each symbol back over SSE the
  // instant its chunk resolves. Client-side pagination didn't add any real
  // protection on top of that — it just meant clicking "Next" kicked off
  // an entirely fresh request for the rest of your own watchlist, and
  // going back to page 1 re-fetched symbols that had already loaded
  // seconds earlier.
  //
  // Now: the full watchlist is sent to the server in one request. It still
  // arrives progressively (chunk 1 first, then chunk 2, etc — same pacing
  // as before), but every card is visible immediately in a "Loading…"
  // state instead of being hidden behind a page you haven't clicked to
  // yet, and nothing has to be re-fetched when you'd have flipped pages.
  // ---------------------------------------------------------------------
  const batchedQuotes = useBatchedWatchlistQuotes(watchlist);
  const watchlistLoadedCount = watchlist.filter(sym => batchedQuotes[sym]).length;

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      // Only let the user into the dashboard if they are signed in AND
      // have verified their email. Google sign-in is always verified.
      // Email/password accounts stay on the AuthCard verify-pending screen
      // until emailVerified flips to true.
      if (user && !user.emailVerified) {
        // Unverified email user — don't set currentUser, keep them on landing
        setCurrentUser(null);
      } else {
        setCurrentUser(user);
      }
      setAuthLoading(false);
      if (!user) {
        setWatchlist([]);
        setSelectedStockSymbol(null);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    const watchlistRef = collection(db, 'users', currentUser.uid, 'watchlist');
    // Subscribe to real-time updates — this fires immediately with cached data
    // even if the user is offline, then syncs when online.
    const unsubscribe = onSnapshot(
      watchlistRef,
      { includeMetadataChanges: false },
      (snapshot) => {
        const items = snapshot.docs
          .map(d => (d.data().symbol || '').toUpperCase())
          .filter(Boolean);
        setWatchlist(Array.from(new Set(items)));
      },
      (error) => {
        setWatchlist([]);
        setPushNotification('Watchlist sync failed. Check sign-in and Firestore permissions.');
      }
    );
    return () => unsubscribe();
  }, [currentUser]);

  const handleToggleWatchlist = async (symbol: string) => {
    if (!currentUser) {
      setPushNotification('Please sign in to edit your watchlist');
      setTimeout(() => setPushNotification(null), 3000);
      return;
    }
    const cleanSymbol = symbol.trim().toUpperCase();
    const docPath = `users/${currentUser.uid}/watchlist/${cleanSymbol}`;
    try {
      if (watchlist.includes(cleanSymbol)) {
        await deleteDoc(doc(db, 'users', currentUser.uid, 'watchlist', cleanSymbol));
        setPushNotification(`Removed ${cleanSymbol} from watchlist`);
      } else {
        await setDoc(doc(db, 'users', currentUser.uid, 'watchlist', cleanSymbol), {
          symbol: cleanSymbol,
          userId: currentUser.uid,
          addedAt: new Date().toISOString()
        });
        setPushNotification(`Added ${cleanSymbol} to watchlist`);
      }
      setTimeout(() => setPushNotification(null), 3000);
    } catch (err) {
      console.error('Watchlist Toggle Error:', err);
      setPushNotification('Watchlist change failed. Please retry.');
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setPushNotification('Signed out');
      setTimeout(() => setPushNotification(null), 3000);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  // Legal / educational pages — work regardless of auth state.
  if (legalPage === 'privacy') return <PrivacyPolicy onBack={() => setLegalPage(null)} />;
  if (legalPage === 'terms')   return <TermsOfService onBack={() => setLegalPage(null)} />;
  if (legalPage === 'glossary') return <GlossaryPage onBack={() => setLegalPage(null)} />;
  if (legalPage === 'learn')   return <LearningHub onBack={() => setLegalPage(null)} />;
  if (legalPage === 'learnhub') return (
    <div style={{ minHeight: '100vh', background: 'var(--color-paper)', color: 'var(--color-ink)' }}>
      <header style={{ borderBottom: '1px solid var(--color-rule)', padding: '12px 24px', position: 'sticky', top: 0, background: 'var(--color-paper)', zIndex: 40, display: 'flex', alignItems: 'center', gap: 10 }}>
        <button onClick={() => setLegalPage(null)} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700, color: 'var(--color-ink-soft)', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'var(--font-mono)' }}>
          ← Back
        </button>
        <BookOpen style={{ width: 16, height: 16, color: 'var(--color-brass)' }} />
        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>Learn</span>
      </header>
      <main style={{ maxWidth: 640, margin: '0 auto', padding: '48px 24px' }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 800, marginBottom: 8 }}>Learn Indian Markets</h2>
        <p style={{ fontSize: 13, color: 'var(--color-ink-soft)', lineHeight: 1.6, marginBottom: 40 }}>
          Build your financial intelligence — from core concepts to advanced trading strategies.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <button
            onClick={() => setLegalPage('glossary')}
            style={{ textAlign: 'left', background: 'var(--color-paper-raised)', border: '1px solid var(--color-rule)', borderRadius: 20, padding: '28px 24px', cursor: 'pointer', transition: 'all .15s' }}
            onMouseEnter={e => { const b = e.currentTarget; b.style.borderColor = 'var(--color-brass)'; b.style.transform = 'translateY(-3px)'; b.style.boxShadow = '0 8px 24px rgba(184,147,42,.12)'; }}
            onMouseLeave={e => { const b = e.currentTarget; b.style.borderColor = 'var(--color-rule)'; b.style.transform = 'translateY(0)'; b.style.boxShadow = 'none'; }}
          >
            <div style={{ fontSize: 32, marginBottom: 16 }}>📖</div>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 800, marginBottom: 8, color: 'var(--color-ink)' }}>Glossary</h3>
            <p style={{ fontSize: 12, color: 'var(--color-ink-soft)', lineHeight: 1.6, margin: 0 }}>
              100+ market terms explained — from basics to advanced SMC, ICT, and technical concepts.
            </p>
          </button>
          <button
            onClick={() => setLegalPage('learn')}
            style={{ textAlign: 'left', background: 'var(--color-paper-raised)', border: '1px solid var(--color-rule)', borderRadius: 20, padding: '28px 24px', cursor: 'pointer', transition: 'all .15s' }}
            onMouseEnter={e => { const b = e.currentTarget; b.style.borderColor = 'var(--color-brass)'; b.style.transform = 'translateY(-3px)'; b.style.boxShadow = '0 8px 24px rgba(184,147,42,.12)'; }}
            onMouseLeave={e => { const b = e.currentTarget; b.style.borderColor = 'var(--color-rule)'; b.style.transform = 'translateY(0)'; b.style.boxShadow = 'none'; }}
          >
            <div style={{ fontSize: 32, marginBottom: 16 }}>📚</div>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 800, marginBottom: 8, color: 'var(--color-ink)' }}>Short Reads</h3>
            <p style={{ fontSize: 12, color: 'var(--color-ink-soft)', lineHeight: 1.6, margin: 0 }}>
              In-depth guides on candlesticks, FII/DII flows, RSI, support &amp; resistance, and more.
            </p>
          </button>
        </div>
      </main>
    </div>
  );

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] flex flex-col items-center justify-center gap-4">
        <Loader2 className="w-7 h-7 text-[var(--color-ink)] animate-spin" />
        <p className="text-[var(--color-ink-soft)] text-xs font-semibold uppercase tracking-wider font-tape">Opening Vault…</p>
      </div>
    );
  }

  // ── LOGGED-OUT LANDING ────────────────────────────────────────────────────
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] font-sans antialiased flex flex-col">
        <DisclaimerBanner onLegalPage={setLegalPage} />
        {/* Header */}
        <header className="border-b rule-line py-4 px-6 sm:px-8 sticky top-0 bg-[var(--color-paper)]/95 backdrop-blur-sm z-40">
          <div className="max-w-7xl mx-auto flex justify-between items-center">
            <div className="flex items-center gap-3">
              <div className="coin-glow">
                <img src="/vault-logo.webp" alt="Vault" className="w-10 h-10 rounded-xl object-cover coin-float shadow-lg" />
              </div>
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight leading-none text-[var(--color-ink)]">VAULT</h1>
                <p className="text-[var(--color-ink-soft)] text-[9px] font-bold uppercase tracking-wider font-tape">Become Financially Intelligent</p>
              </div>
            </div>
            <nav className="hidden md:flex items-center gap-6">
              <a href="#features" className="text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-bold font-tape transition-colors">Features</a>
              <a href="#about" className="text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-bold font-tape transition-colors">About</a>
              <button onClick={() => setLegalPage('learnhub')} className="text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-bold font-tape transition-colors">Learn</button>
              <button onClick={() => setLegalPage('glossary')} className="text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-bold font-tape transition-colors">Glossary</button>
              <a href="#contact" className="text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-bold font-tape transition-colors">Contact</a>
            </nav>
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
          </div>
        </header>

        {/* Hero */}
        <main className="flex-1">
          <section className="relative overflow-hidden">
            {/* Dark vault background strip */}
            <div className="absolute inset-0 bg-gradient-to-br from-[#0B0E14] via-[#111520] to-[#0B0E14]" />
            {/* Subtle grid lines */}
            <div className="absolute inset-0 opacity-[0.04]"
              style={{ backgroundImage: 'linear-gradient(#fff 1px,transparent 1px),linear-gradient(90deg,#fff 1px,transparent 1px)', backgroundSize: '48px 48px' }} />

            <div className="relative max-w-7xl mx-auto px-4 sm:px-8 py-16 lg:py-24 grid grid-cols-1 lg:grid-cols-2 gap-16 items-center">

              {/* LEFT — Vault door illustration + copy */}
              <div className="space-y-8 text-white">
                <div className="inline-flex items-center gap-1.5 bg-white/10 text-white/70 text-[11px] font-bold px-3 py-1 rounded-full border border-white/20 font-tape uppercase tracking-wide">
                  <Shield className="w-3.5 h-3.5" /> Real exchange data, honestly labeled
                </div>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-baseline gap-3">
                      <span className="text-5xl sm:text-7xl lg:text-8xl font-display font-bold tracking-tight text-white leading-none">VAULT</span>
                      <span className="text-[10px] font-tape font-bold text-white/40 uppercase tracking-widest border border-white/20 px-2 py-1 rounded-full">v3</span>
                    </div>
                    <h2 className="text-xl sm:text-2xl font-display font-medium text-white/70 tracking-tight leading-snug">
                      Watch your stocks.<br />Trust your numbers.
                    </h2>
                  </div>
                  <p className="text-white/55 text-sm max-w-lg leading-relaxed">
                    Vault tracks live NSE prices, real exchange filings, and a transparent price-momentum
                    Ratometer for your watchlist — built only from real market data.
                  </p>
                </div>

                {/* Vault door SVG */}
                <div className="relative w-full max-w-xs mx-auto lg:mx-0">
                  <svg viewBox="0 0 280 220" xmlns="http://www.w3.org/2000/svg" className="w-full drop-shadow-2xl">
                    {/* Vault wall */}
                    <rect x="0" y="0" width="280" height="220" rx="12" fill="#1a1f2e" />
                    <rect x="0" y="0" width="280" height="220" rx="12" fill="none" stroke="#2a3050" strokeWidth="2" />

                    {/* Vault door frame */}
                    <rect x="30" y="18" width="175" height="184" rx="8" fill="#252c3e" stroke="#3a4260" strokeWidth="2.5" />

                    {/* Door panel (animates open) */}
                    <g className="vault-door-open" style={{ transformOrigin: '30px 110px' }}>
                      <rect x="30" y="18" width="175" height="184" rx="8" fill="url(#doorGrad)" stroke="#4a5580" strokeWidth="2" />
                      {/* Door bolts top */}
                      <circle cx="70" cy="36" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="110" cy="36" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="150" cy="36" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="190" cy="36" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      {/* Door bolts bottom */}
                      <circle cx="70" cy="184" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="110" cy="184" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="150" cy="184" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="190" cy="184" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      {/* Door bolts sides */}
                      <circle cx="40" cy="70" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="40" cy="110" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="40" cy="150" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="200" cy="70" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="200" cy="110" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                      <circle cx="200" cy="150" r="7" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />

                      {/* Inner door panel */}
                      <rect x="55" y="52" width="115" height="116" rx="6" fill="#1e2438" stroke="#3a4570" strokeWidth="1.5" />

                      {/* Gear top */}
                      <g className="vault-gear" style={{ transformOrigin: '112px 78px' }}>
                        {[0,30,60,90,120,150,180,210,240,270,300,330].map(a => (
                          <rect key={a} x="109" y="63" width="6" height="10" rx="2" fill="#4a5580"
                            transform={`rotate(${a} 112 78)`} />
                        ))}
                        <circle cx="112" cy="78" r="12" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                        <circle cx="112" cy="78" r="5" fill="#3a4570" />
                      </g>

                      {/* Gear bottom-right (reverse) */}
                      <g className="vault-gear-rev" style={{ transformOrigin: '148px 118px' }}>
                        {[0,45,90,135,180,225,270,315].map(a => (
                          <rect key={a} x="145" y="106" width="6" height="8" rx="1.5" fill="#4a5580"
                            transform={`rotate(${a} 148 118)`} />
                        ))}
                        <circle cx="148" cy="118" r="9" fill="#2a3050" stroke="#5a6590" strokeWidth="1.5" />
                        <circle cx="148" cy="118" r="3.5" fill="#3a4570" />
                      </g>

                      {/* Handle wheel */}
                      <g className="vault-handle-spin" style={{ transformOrigin: '112px 140px' }}>
                        <circle cx="112" cy="140" r="18" fill="#1a2030" stroke="#6070a0" strokeWidth="2" />
                        <line x1="112" y1="122" x2="112" y2="158" stroke="#6070a0" strokeWidth="2.5" strokeLinecap="round" />
                        <line x1="94" y1="140" x2="130" y2="140" stroke="#6070a0" strokeWidth="2.5" strokeLinecap="round" />
                        <circle cx="112" cy="140" r="5" fill="#6070a0" />
                      </g>

                      {/* Door shine */}
                      <rect x="60" y="25" width="40" height="170" rx="4" fill="white" opacity="0.04" className="vault-shine" />
                    </g>

                    {/* Vault interior glow (visible once door opens) */}
                    <rect x="32" y="20" width="171" height="180" rx="6" fill="url(#vaultInterior)" />
                    {/* ₹ symbol inside vault */}
                    <text x="116" y="118" textAnchor="middle" fontSize="36" fontFamily="'Fraunces',serif" fontWeight="700" fill="#D4A820" opacity="0.9">₹</text>
                    <text x="116" y="145" textAnchor="middle" fontSize="9" fontFamily="'IBM Plex Mono',monospace" fontWeight="700" fill="#D4A820" opacity="0.5" letterSpacing="2">VAULT</text>

                    {/* Right side: combination lock */}
                    <g>
                      <rect x="218" y="55" width="42" height="110" rx="8" fill="#1e2438" stroke="#3a4560" strokeWidth="1.5" />
                      <text x="239" y="78" textAnchor="middle" fontSize="8" fontFamily="'IBM Plex Mono',monospace" fill="#5a6590" fontWeight="700">LOCK</text>
                      {[90, 110, 130, 150].map((y, i) => (
                        <g key={y}>
                          <rect x="224" y={y - 7} width="30" height="14" rx="4" fill="#252c3e" stroke="#4a5580" strokeWidth="1" />
                          <text x="239" y={y + 4} textAnchor="middle" fontSize="9" fontFamily="'IBM Plex Mono',monospace" fill="#7a8aaa" fontWeight="700">{[4,7,2,9][i]}</text>
                        </g>
                      ))}
                    </g>

                    <defs>
                      <linearGradient id="doorGrad" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="#2e3650" />
                        <stop offset="100%" stopColor="#1e2438" />
                      </linearGradient>
                      <radialGradient id="vaultInterior" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="#D4A820" stopOpacity="0.12" />
                        <stop offset="100%" stopColor="#0B0E14" stopOpacity="0" />
                      </radialGradient>
                    </defs>
                  </svg>
                </div>

                {/* Feature pills */}
                <div id="features" className="flex flex-wrap gap-2">
                  {[
                    { icon: Bell, label: 'Live NSE Filings' },
                    { icon: Gauge, label: 'Vault Ratometer' },
                    { icon: Layers, label: 'Stock Screener' },
                  ].map(({ icon: Icon, label }) => (
                    <div key={label} className="flex items-center gap-1.5 bg-white/8 border border-white/10 text-white/70 text-[11px] font-bold px-3 py-1.5 rounded-full font-tape">
                      <Icon className="w-3 h-3" />{label}
                    </div>
                  ))}
                </div>
              </div>

              {/* RIGHT — Coin + Auth */}
              <div className="flex justify-center">
                <AuthCard onAuthSuccess={async () => { const u = auth.currentUser; if (u) { await u.reload(); if (u.emailVerified) setCurrentUser(u); } }} />
              </div>
            </div>
          </section>

          {/* About section */}
          <section id="about" className="bg-[var(--color-ink)] text-white py-16 px-6 sm:px-8">
            <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
              <div className="space-y-5">
                <span className="text-[10px] font-tape font-bold uppercase tracking-wider text-white/40">About Vault</span>
                <h3 className="text-3xl font-display font-semibold leading-tight">
                  Built for investors who demand transparency
                </h3>
                <p className="text-white/60 text-sm leading-relaxed">
                  Vault was born out of frustration with financial platforms that show made-up numbers, 
                  delayed data, and hide their sources. We believe every number you see should be traceable 
                  back to a real exchange filing or a real market feed.
                </p>
                <p className="text-white/60 text-sm leading-relaxed">
                  Our Ratometer score is transparent — we show you exactly how it's calculated. 
                  Our filings stream links to the original NSE PDF, not a summary someone wrote. 
                  Our prices come from live feeds, not end-of-day scrapes.
                </p>
                <div className="grid grid-cols-3 gap-4 pt-2">
                  {[
                    { label: 'NSE Listed Stocks', value: '2000+', href: 'https://www.nseindia.com/market-data/securities-available-for-trading' },
                    { label: 'Real-time Filings', value: '100%', href: 'https://www.nseindia.com/companies-listing/corporate-filings-announcements' },
                    { label: 'Data Sources', value: 'Live', href: 'https://www.nseindia.com/' },
                  ].map(({ label, value, href }) => (
                    <a key={label} href={href} target="_blank" rel="noopener noreferrer" className="space-y-1 group">
                      <p className="text-2xl font-display font-bold text-white group-hover:text-[var(--color-ledger-green)] transition-colors">{value}</p>
                      <p className="text-[10px] text-white/40 group-hover:text-white/60 font-tape font-bold uppercase tracking-wide transition-colors">{label} ↗</p>
                    </a>
                  ))}
                </div>
              </div>
              <div className="space-y-4">
                {[
                  { title: 'No invented data', desc: "If a number can't be verified from the exchange, Vault displays an honest error rather than a guess.", href: 'https://www.sebi.gov.in/legal/regulations.html' },
                  { title: 'Source-linked filings', desc: 'Every corporate announcement links directly to the original NSE PDF — no paraphrasing, no summaries.', href: 'https://www.nseindia.com/companies-listing/corporate-filings-announcements' },
                  { title: 'Transparent scoring', desc: 'The Ratometer formula is shown in full. You can verify every score yourself with the underlying data.', href: '#features' },
                ].map(({ title, desc, href }) => (
                  <a key={title} href={href} target={href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer"
                    className="bg-white/5 border border-white/10 hover:bg-white/10 hover:border-white/20 rounded-xl p-4 space-y-1.5 block transition-all group">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="w-1.5 h-1.5 rounded-full bg-[var(--color-ledger-green)]" />
                        <h4 className="text-xs font-bold text-white">{title}</h4>
                      </div>
                      <span className="text-white/20 group-hover:text-white/50 text-xs transition-colors">↗</span>
                    </div>
                    <p className="text-[11px] text-white/50 leading-relaxed pl-3.5">{desc}</p>
                  </a>
                ))}
              </div>
            </div>
          </section>
        </main>

        <VaultFooter onLegalPage={setLegalPage} />
        <VaultGPT watchlist={[]} />
      </div>
    );
  }

  // ── LOGGED-IN DASHBOARD ───────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] font-sans antialiased flex flex-col">

      <DisclaimerBanner onLegalPage={setLegalPage} />
      {pushNotification && (
        <div className="fixed bottom-4 right-4 z-[100] bg-[var(--color-ink)] text-white px-4 py-2.5 rounded-lg shadow-2xl flex items-center gap-2 animate-fadeIn text-xs">
          <Zap className="w-4 h-4 text-[var(--color-brass)] shrink-0" />
          <span className="font-bold font-tape">{pushNotification}</span>
        </div>
      )}

      <header className="border-b rule-line sticky top-0 z-40 backdrop-blur-sm bg-[var(--color-paper)]/95">
        {/* Top bar with gradient accent */}
        <div className="h-0.5 bg-gradient-to-r from-[var(--color-ledger-green)] via-[var(--color-brass)] to-[var(--color-ledger-green)]" />
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-3 flex justify-between items-center gap-4">
          {/* Brand — VAULT as hero element */}
          <div className="flex items-center gap-3">
            <div className="relative">
              <div className="coin-glow">
                <img src="/vault-logo.webp" alt="Vault" className="w-10 h-10 rounded-xl object-cover coin-float shadow-md" />
              </div>
            </div>
            <div>
              <div className="flex items-baseline gap-2">
                <h1 className="font-display text-xl font-bold tracking-tight text-[var(--color-ink)] leading-none">
                  VAULT
                </h1>
              </div>
              <p className="text-[var(--color-ink-soft)] text-[9px] font-bold font-tape uppercase tracking-wider">
                {currentUser.displayName || currentUser.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Tab switcher — Markets | Watchlist | Screener */}
            <div className="flex bg-[var(--color-ink)] p-1 rounded-xl text-xs shadow-md">
              <a
                href="#markets"
                onClick={(e) => { e.preventDefault(); setActiveTab('markets'); }}
                className={`px-4 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'markets' ? 'bg-white text-[var(--color-ink)]' : 'text-white/60 hover:text-white/90'
                }`}
              >
                <Globe2 className="w-3.5 h-3.5" />
                <span>Markets</span>
              </a>
              <a
                href="#watchlist"
                onClick={(e) => { e.preventDefault(); setActiveTab('watchlist'); }}
                className={`px-4 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'watchlist' ? 'bg-white text-[var(--color-ink)]' : 'text-white/60 hover:text-white/90'
                }`}
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Watchlist</span>
              </a>
              <a
                href="#screener"
                onClick={(e) => { e.preventDefault(); setActiveTab('screener'); }}
                className={`px-4 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'screener' ? 'bg-white text-[var(--color-ink)]' : 'text-white/60 hover:text-white/90'
                }`}
              >
                <Building className="w-3.5 h-3.5" />
                <span>Screener</span>
              </a>
              <button
                type="button"
                onClick={() => setLegalPage('learnhub')}
                className="px-4 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 text-white/60 hover:text-white/90"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Learn</span>
              </button>
            </div>

            <button
              onClick={handleLogout}
              className="p-2 border rule-line rounded-lg hover:bg-[var(--color-paper-raised)] text-[var(--color-ink-soft)] hover:text-[var(--color-brick)] transition-all cursor-pointer"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>

            <ThemeToggle theme={theme} onToggle={toggleTheme} />
          </div>
        </div>
      </header>

      <main className="vault-main w-full flex-1">
        {/* Sub-header context strip */}
        <div className="bg-[var(--color-ink)] border-b border-white/5 px-4 sm:px-8 py-2">
          <div className="max-w-7xl mx-auto flex items-center gap-3">
            <div className={`w-1.5 h-1.5 rounded-full ${activeTab === 'markets' ? 'bg-[var(--color-brass)]' : activeTab === 'watchlist' ? 'bg-[var(--color-ledger-green)]' : 'bg-[var(--color-brass)]'} animate-pulse`} />
            <span className="text-white/50 text-[10px] font-tape font-bold uppercase tracking-widest">
              {activeTab === 'markets' ? 'NSE Market News · Global Indices · Commodities' : activeTab === 'watchlist' ? 'Watchlist & Filings' : 'NSE Screener Terminal'}
            </span>
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 py-6 sm:px-8">
        <section className="space-y-6">
          {/* ── MARKETS TAB ─────────────────────────────────────────────── */}
          <div className={activeTab === 'markets' ? '' : 'hidden'}>
            <div className="space-y-6">
              {/* Full-width NSE news + sidebar with global indices */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* News takes 2/3 width */}
                <div className="lg:col-span-2 space-y-6">
                  <TopNews />
                  <IndianMarketsPanel />
                  <IndiaVIXPanel />
                  <VaultGPTMarketSummary onOpenChat={() => {
                    const fabBtn = document.querySelector<HTMLButtonElement>('.vgpt-fab');
                    if (fabBtn) fabBtn.click();
                  }} />
                </div>
                {/* Global markets sidebar takes 1/3 */}
                <div className="lg:col-span-1 space-y-4">
                  <GlobalMarketsPanel />
                  {/* Stocks to Buy (daily picks) */}
                  <StocksToBuy />
                </div>
              </div>

              {/* Market Pulse — FII/DII, Gainers, Losers, Most Active, 52W, Heatmap */}
              <MarketsDataPanel />

            </div>
          </div>

          {/* ── WATCHLIST TAB ───────────────────────────────────────────── */}
          <div className={activeTab === 'watchlist' ? '' : 'hidden'}>
            <div className="space-y-6">
              {/* Watchlist panel — dark header matching landing page hero */}
              <div className="rounded-2xl overflow-hidden border rule-line shadow-sm">
                <div className="bg-gradient-to-r from-[#0B0E14] to-[#111520] px-6 py-4 flex justify-between items-center">
                  <div>
                    <h3 className="text-base font-display font-semibold text-white">My Watchlist</h3>
                    <p className="text-white/50 text-[10px] font-tape mt-0.5">Live NSE prices · refreshed on every load</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="bg-white/10 text-white/80 font-tape text-[10px] font-bold px-3 py-1 rounded-full border border-white/20">
                      {watchlist.length} tracked
                    </span>
                    <button
                      onClick={() => setActiveTab('screener')}
                      className="bg-[var(--color-ledger-green)] hover:bg-[var(--color-ledger-green)]/90 text-white font-bold py-1.5 px-3 rounded-lg text-[10px] transition-all flex items-center gap-1 cursor-pointer font-tape"
                    >
                      <span>+ Add Stock</span>
                    </button>
                  </div>
                </div>
                {/* Progressive-load status — replaces the old page Prev/Next controls.
                    Quotes still arrive from the server a batch at a time (see
                    fetchQuotesBatched in server.ts), so this just reflects that
                    progress instead of gating which cards are visible at all. */}
                {watchlist.length > 0 && watchlistLoadedCount < watchlist.length && (
                  <div className="bg-[var(--color-paper-raised)] px-6 pt-4 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--color-ink-soft)]" />
                    <span className="text-[10px] font-tape font-bold text-[var(--color-ink-soft)] uppercase tracking-wider">
                      Loading live prices — {watchlistLoadedCount} of {watchlist.length} loaded
                    </span>
                  </div>
                )}
                <div className="bg-[var(--color-paper-raised)] p-6">
                  {watchlist.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {watchlist.map(sym => (
                        <WatchlistCard
                          key={sym}
                          symbol={sym}
                          prefetchedQuote={batchedQuotes[sym] || null}
                          onSelect={() => {
                            setSelectedStockSymbol(sym);
                            setActiveTab('screener');
                          }}
                          onRemove={() => handleToggleWatchlist(sym)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="border border-dashed rule-line rounded-xl p-12 text-center">
                      <div className="w-14 h-14 rounded-2xl bg-[var(--color-ink)] flex items-center justify-center mx-auto mb-4">
                        <AlertCircle className="w-7 h-7 text-white/60" />
                      </div>
                      <p className="text-sm font-bold text-[var(--color-ink)] font-display">Your watchlist is empty</p>
                      <p className="text-[11px] text-[var(--color-ink-soft)] max-w-xs mx-auto mt-2 leading-relaxed">
                        Search for NSE stocks in the Screener and add them here to track live prices and filings.
                      </p>
                      <button
                        onClick={() => setActiveTab('screener')}
                        className="mt-5 bg-[var(--color-ink)] hover:bg-black text-white font-bold py-2 px-5 rounded-xl text-xs transition-all flex items-center gap-1.5 mx-auto cursor-pointer"
                      >
                        <span>Open Screener Terminal</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      {/* Popular tickers quick-add */}
                      <div className="mt-5 pt-5 border-t rule-line">
                        <p className="text-[10px] font-tape font-bold text-[var(--color-ink-soft)] uppercase tracking-wider mb-3">Or quick-add popular stocks</p>
                        <div className="flex flex-wrap gap-2 justify-center">
                          {['RELIANCE', 'HDFCBANK', 'TCS', 'INFY', 'ICICIBANK', 'SBIN', 'BHARTIARTL', 'ADANIENT', 'ZOMATO', 'TATAMOTORS'].map(sym => (
                            <button
                              key={sym}
                              onClick={() => handleToggleWatchlist(sym)}
                              className="text-[11px] font-tape font-bold px-2.5 py-1.5 rounded-lg bg-[var(--color-paper-raised)] border rule-line text-[var(--color-ink)] hover:bg-[var(--color-ink)] hover:text-white hover:border-[var(--color-ink)] transition-all cursor-pointer flex items-center gap-1"
                            >
                              <Plus className="w-3 h-3" /> {sym}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Vault GPT watchlist snapshot — above filings */}
              {watchlist.length > 0 && (
                <VaultGPTWatchlistSummary
                  watchlist={watchlist}
                  onOpenChat={() => {
                    const fabBtn = document.querySelector<HTMLButtonElement>('.vgpt-fab');
                    if (fabBtn) fabBtn.click();
                  }}
                />
              )}

              {/* Watchlist-specific news — belongs here, not in Markets tab */}
              {watchlist.length > 0 && (
                <WatchlistNews watchlist={watchlist} />
              )}

              <AlertsStream
                watchlist={watchlist}
                userName={currentUser.displayName || currentUser.email || 'Trader'}
              />
            </div>
          </div>

          {/* ── SCREENER TAB ────────────────────────────────────────────── */}
          <div className={activeTab === 'screener' ? '' : 'hidden'}>
            <ScreenerSection
              watchlist={watchlist}
              onToggleWatchlist={handleToggleWatchlist}
              selectedStockSymbol={selectedStockSymbol}
              setSelectedStockSymbol={setSelectedStockSymbol}
            />
          </div>
        </section>
        </div>
      </main>

      <VaultFooter onLegalPage={setLegalPage} />
      <VaultGPT watchlist={watchlist} />

      {/* Mobile bottom nav bar — only visible on small screens */}
      <nav className="mobile-bottom-nav" aria-label="Main navigation">
        {(['markets', 'watchlist', 'screener'] as const).map(tab => {
          const icons: Record<string, React.ReactNode> = {
            markets: <Globe2 className="w-5 h-5" />,
            watchlist: <Bell className="w-5 h-5" />,
            screener: <Building className="w-5 h-5" />,
          };
          const labels: Record<string, string> = { markets: 'Markets', watchlist: 'Watchlist', screener: 'Screener' };
          const isActive = activeTab === tab;
          return (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`flex-1 flex flex-col items-center justify-center py-2 gap-0.5 text-[10px] font-bold font-tape transition-colors ${isActive ? 'text-white' : 'text-white/40'}`}
            >
              {icons[tab]}
              <span>{labels[tab]}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}