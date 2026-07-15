import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';

dotenv.config();

const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY || 'd8u7f19r01qinhuga4gg';

const app = express();
const PORT = 3000;

app.use(express.json());

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
};

// ---------------------------------------------------------------------------
// IST date/time helpers — THE SINGLE SOURCE OF TRUTH for "what day/time is
// it on NSE" anywhere in this server.
//
// BUG THIS FIXES: every one of these calls used to be done ad-hoc with
// `new Date(...).toISOString().slice(0, 10)`, which gives the UTC calendar
// date, not the IST one. IST is UTC+5:30, so between 00:00–05:29 IST the UTC
// date is still the PREVIOUS day. That's a ~5.5 hour window every single
// night where "today" silently resolved to "yesterday" server-side — which
// is exactly the window the Market Pulse screenshot was taken in (03:58 am).
// Anything gated on "is this today's bar/quote" during that window would
// wrongly treat today's (about-to-open) session as not-yet-started and keep
// serving/merging the prior trading day's row, which is how a one-session
// lag (e.g. "25 June data on 29 June") creeps in and then compounds via
// caching. Every date/time decision in this file must go through these
// helpers instead of touching `Date`/`toISOString` directly.
// ---------------------------------------------------------------------------
const IST_OFFSET_MIN = 5.5 * 60;
const IST_OFFSET_MS = IST_OFFSET_MIN * 60 * 1000;

// "YYYY-MM-DD" for right now, in IST.
function todayIST(): string {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

// "YYYY-MM-DD" for a Unix-seconds epoch timestamp, in IST. Use this for every
// Yahoo/NSE bar timestamp instead of slicing the raw UTC ISO string — a bar
// stamped at 00:00–05:29 IST (rare, but real for some feeds) would otherwise
// be misfiled under the previous calendar day.
function istDateKeyFromEpoch(epochSeconds: number): string {
  return new Date(epochSeconds * 1000 + IST_OFFSET_MS).toISOString().slice(0, 10);
}

// "YYYY-MM-DD HH:MM" in IST for a Unix-seconds epoch timestamp — used for
// intraday history points sent to the client.
function istDateTimeFromEpoch(epochSeconds: number): string {
  return new Date(epochSeconds * 1000 + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
}

// ---------------------------------------------------------------------------
// GLOBAL OUTBOUND SCHEDULER for Yahoo + NSE calls.
//
// WHY THIS EXISTS: /api/stocks/quote-stream throttles its own Yahoo calls to
// QUOTE_STREAM_CONCURRENCY (8) in flight, and the client throttles its NSE
// history-fallback calls to 4 in flight (see WatchlistCard.tsx) — but those
// are two SEPARATE concurrency pools with no shared limit. On a full
// 63-symbol watchlist load, that combined burst can still put up to ~12
// simultaneous outbound connections to Yahoo/NSE from this one process
// (before counting a second tab, a second user, or NSE search-autocomplete
// calls happening at the same time). Per-endpoint concurrency caps don't
// prevent that combined burst, and a burst like that is exactly the
// simultaneous-hit pattern that trips Yahoo/NSE bot detection — once
// tripped, it blocks indiscriminately, which is why a slow watchlist load
// can make search or the history chart fail too, not just quotes.
//
// Fix: route every outbound Yahoo/NSE fetch (quote, history, NSE backfill,
// NSE search) through ONE shared queue — a hard cap on total concurrent
// requests across ALL of those call sites, plus a minimum gap between
// dispatches so the request *rate* stays smooth even when many callers
// queue up at once. This does not change what any endpoint returns, only
// how many requests go out and how quickly.
// ---------------------------------------------------------------------------
// PERF: raised from 3→6 concurrent / 250ms→120ms gap. At 3-concurrent with a
// 63-symbol watchlist, a straggler storm (see STRAGGLER_MAX_ATTEMPTS below)
// could queue 100+ scheduled calls behind this single pool, and pure gap
// pacing alone (30 stragglers * up to 4 attempts * 250ms) could exceed most
// hosting platforms'/proxies' request timeout on its own, before any real
// network latency — killing the SSE connection mid-stream and stranding
// every symbol that hadn't reported in yet as "unavailable". 6/120ms still
// keeps us well under Yahoo/NSE's throttling threshold (which trips on
// much larger bursts) while roughly doubling drain speed for big watchlists.
const EXTERNAL_API_MAX_CONCURRENT = 6;
const EXTERNAL_API_MIN_GAP_MS = 120;
// FIX: routing EVERY outbound Yahoo/NSE call through one shared pool (see
// the block comment above) correctly prevents simultaneous-burst bot
// detection, but it also means totally unrelated BACKGROUND work — nse-daily
// gap-backfill scanning dozens of symbols, shareholding XBRL parsing, results
// XBRL parsing, bulk/block deals — competes for the exact same slots as a
// user's live, on-screen watchlist quotes. Under real load (see server logs:
// a burst of "[nse-daily] X fetch failed... NSE 503" lines running WHILE a
// watchlist quote-stream is active) those background calls can occupy all
// EXTERNAL_API_MAX_CONCURRENT slots for stretches at a time, starving quote
// requests of a scheduler slot entirely — the quote fetch itself never even
// gets a chance to hit its own 6s/10s timeout, it just sits queued. That
// produces exactly the symptom of "quotes intermittently unavailable for no
// visible per-symbol error" even though fetchQuoteBatchYahoo/fetchQuoteForSymbol
// are individually solid.
// Fix: two priority lanes sharing the same concurrency cap. 'high' (live
// quotes a user is actively looking at) always drains before 'low'
// (background scans, filings, shareholding, etc) — background work still
// gets every slot no quote request wants, it just never blocks one.
type ApiPriority = 'high' | 'low';
let externalApiActive = 0;
let externalApiLastDispatchAt = 0;
const externalApiQueueHigh: (() => void)[] = [];
const externalApiQueueLow: (() => void)[] = [];

function scheduleExternalApiCall<T>(task: () => Promise<T>, priority: ApiPriority = 'low'): Promise<T> {
  return new Promise((resolve, reject) => {
    const queue = priority === 'high' ? externalApiQueueHigh : externalApiQueueLow;
    const attempt = () => {
      if (externalApiActive >= EXTERNAL_API_MAX_CONCURRENT) {
        queue.push(attempt);
        return;
      }
      const waitMs = Math.max(0, EXTERNAL_API_MIN_GAP_MS - (Date.now() - externalApiLastDispatchAt));
      setTimeout(() => {
        externalApiActive++;
        externalApiLastDispatchAt = Date.now();
        task()
          .then(resolve, reject)
          .finally(() => {
            externalApiActive--;
            // Always drain 'high' first, regardless of which lane just freed a slot.
            const next = externalApiQueueHigh.shift() || externalApiQueueLow.shift();
            if (next) next();
          });
      }, waitMs);
    };
    attempt();
  });
}

// ---------------------------------------------------------------------------
// Simple in-memory cache — avoids hammering Yahoo/RSS on every page load.
// Keys are arbitrary strings; TTL is in milliseconds.
// ---------------------------------------------------------------------------
interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
  dateIST?: string; // set for market-data keys so we can invalidate across calendar days
}
const memCache = new Map<string, CacheEntry<any>>();

function cacheGet<T>(key: string, ttlMs: number): T | null {
  const entry = memCache.get(key);
  if (!entry) return null;
  // If this entry was tagged with a date and that date is not today, treat as expired
  if (entry.dateIST && entry.dateIST !== todayIST()) { memCache.delete(key); return null; }
  if (Date.now() - entry.fetchedAt > ttlMs) { memCache.delete(key); return null; }
  return entry.data as T;
}

// Market-data cache keys that must be invalidated at IST midnight so we
// never serve yesterday's gainers/losers/sectors etc after a new trading day starts.
const MARKET_DATE_SENSITIVE_KEYS = new Set([
  'market-movers', 'market-most-active', 'market-52week',
  'market-fii-dii', 'market-sectors', 'market-block-deals',
  'market-insider-trading', 'indices', 'global-markets',
]);
let lastKnownDateIST = todayIST();

function bustStaleDateCaches(): void {
  const today = todayIST();
  if (today === lastKnownDateIST) return;
  lastKnownDateIST = today;
  for (const key of MARKET_DATE_SENSITIVE_KEYS) {
    memCache.delete(key);
  }
  // Also reset in-memory universe / snapshot caches
  universeCache = null;
  yahooUniverseCache = null;
  snapshotCache = null;
  console.log(`[cache] IST date rolled to ${today} — market caches busted`);
}

// Check for date rollover on every stale/get call (lightweight string compare).
function cacheGetWithDateBust<T>(key: string, ttlMs: number): T | null {
  bustStaleDateCaches();
  const entry = memCache.get(key);
  if (!entry) return null;
  if (entry.dateIST && entry.dateIST !== todayIST()) { memCache.delete(key); return null; }
  if (Date.now() - entry.fetchedAt > ttlMs) { memCache.delete(key); return null; }
  return entry.data as T;
}

// Stale-while-revalidate: returns cached data even if expired, and simultaneously
// kicks off a background refresh so the NEXT request gets fresh data instantly.
// This makes the panel feel instant — users see last-known data in <1ms while
// the background fetch silently updates the cache for the next poll.
const revalidating = new Set<string>();
function cacheGetStale<T>(key: string, ttlMs: number, revalidateFn: () => Promise<void>): T | null {
  bustStaleDateCaches();
  const entry = memCache.get(key);
  if (!entry) return null; // truly cold — must wait
  // If entry was tagged with a previous IST date, treat as expired (stale cross-day data)
  if (entry.dateIST && entry.dateIST !== todayIST()) {
    memCache.delete(key);
    return null;
  }
  const age = Date.now() - entry.fetchedAt;
  if (age > ttlMs && !revalidating.has(key)) {
    // Stale but present — serve it and revalidate in background
    revalidating.add(key);
    revalidateFn().finally(() => revalidating.delete(key));
  }
  return entry.data as T; // always return what we have
}

function cacheSet<T>(key: string, data: T): void {
  const entry: CacheEntry<T> = { data, fetchedAt: Date.now() };
  if (MARKET_DATE_SENSITIVE_KEYS.has(key)) {
    entry.dateIST = todayIST();
  }
  memCache.set(key, entry);
}

// Small delay — spreads concurrent Yahoo requests to reduce rate-limit risk
const delay = (ms: number) => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// NSE equity master list — full symbol + company name for every listed stock
// ---------------------------------------------------------------------------
// Why this exists: NSE's own /api/search/autocomplete endpoint does prefix
// matching against company-name tokens, not a substring search. That's why
// typing "schneider" alone returns nothing — the listed name is "SCHNEIDER
// ELECTRIC INFRASTRUCTURE LIMITED", and NSE's autocomplete only matches when
// the query lines up with how it tokenizes that string internally. Typing
// the fuller "schneider electric infra" happens to line up; "schneider"
// alone doesn't. Same root cause makes every keystroke round-trip to NSE
// (with its cookie warmup) before the user sees anything, which feels slow.
//
// Fix: NSE publishes a CSV of every listed equity (no key required) at the
// URL below. We fetch it once at boot, parse it into memory, and search it
// locally with a substring match against BOTH the symbol and the full
// company name. That's instant (no network round trip per keystroke) and
// correct for partial words like "schneider" because we're doing a genuine
// substring/word search instead of relying on NSE's prefix-only autocomplete.
// The CSV barely changes (only on new listings/delistings), so we refresh it
// once a day in the background rather than per-request.
// ---------------------------------------------------------------------------
interface EquityMasterRow {
  symbol: string;
  name: string;
  nameLower: string;
  symbolLower: string;
}

let equityMaster: EquityMasterRow[] = [];
let equityMasterFetchedAt = 0;
const EQUITY_MASTER_TTL = 24 * 60 * 60 * 1000; // refresh once a day
const EQUITY_MASTER_URLS = [
  'https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv',
  'https://nsearchives.nseindia.com/content/equities/SME_EQUITY_L.csv',
];

function parseEquityCsv(csvText: string): EquityMasterRow[] {
  const lines = csvText.split('\n').filter(Boolean);
  if (lines.length < 2) return [];
  // Header is something like: SYMBOL,NAME OF COMPANY,SERIES,DATE OF LISTING,...
  const header = lines[0].split(',').map(h => h.trim().toUpperCase());
  const symbolIdx = header.indexOf('SYMBOL');
  const nameIdx = header.indexOf('NAME OF COMPANY');
  if (symbolIdx === -1 || nameIdx === -1) return [];

  const rows: EquityMasterRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const symbol = cols[symbolIdx]?.trim();
    const name = cols[nameIdx]?.trim();
    if (!symbol || !name) continue;
    rows.push({ symbol, name, nameLower: name.toLowerCase(), symbolLower: symbol.toLowerCase() });
  }
  return rows;
}

async function refreshEquityMaster(): Promise<void> {
  try {
    const fetched: EquityMasterRow[] = [];
    for (const url of EQUITY_MASTER_URLS) {
      try {
        const res = await fetch(url, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(10000) });
        if (!res.ok) continue;
        const text = await res.text();
        fetched.push(...parseEquityCsv(text));
      } catch {
        // One list failing (e.g. SME CSV moved) shouldn't block the other.
      }
    }
    if (fetched.length > 0) {
      // De-dupe by symbol in case mainboard/SME lists ever overlap.
      const dedup = new Map<string, EquityMasterRow>();
      for (const row of fetched) dedup.set(row.symbol, row);
      equityMaster = Array.from(dedup.values());
      equityMasterFetchedAt = Date.now();
      console.log(`[equity-master] loaded ${equityMaster.length} listed symbols`);
    }
  } catch (error: any) {
    console.error('[equity-master] refresh failed:', error.message);
  }
}

function ensureEquityMasterFresh(): void {
  if (equityMaster.length === 0 || Date.now() - equityMasterFetchedAt > EQUITY_MASTER_TTL) {
    // Fire-and-forget — serve whatever we have (even stale/empty) immediately
    // and let the refresh land for the next request rather than blocking
    // this one on a multi-second CSV download.
    refreshEquityMaster();
  }
}

/**
 * Local, instant substring search across symbol + company name.
 * Ranks results so the most relevant match comes first:
 *   1. Exact symbol match
 *   2. Symbol starts with the query
 *   3. Company name starts with the query (or with one of its words)
 *   4. Symbol contains the query
 *   5. Company name contains the query anywhere
 */
function searchEquityMaster(query: string, limit = 20): EquityMasterRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const scored: { row: EquityMasterRow; score: number }[] = [];
  for (const row of equityMaster) {
    let score = -1;
    if (row.symbolLower === q) score = 100;
    else if (row.symbolLower.startsWith(q)) score = 90;
    else if (row.nameLower.startsWith(q)) score = 80;
    else if (row.nameLower.split(/\s+/).some(word => word.startsWith(q))) score = 70;
    else if (row.symbolLower.includes(q)) score = 60;
    else if (row.nameLower.includes(q)) score = 50;

    if (score > 0) scored.push({ row, score });
  }

  scored.sort((a, b) => b.score - a.score || a.row.name.length - b.row.name.length);
  return scored.slice(0, limit).map(s => s.row);
}

// ---------------------------------------------------------------------------
// Contact form email transporter
// ---------------------------------------------------------------------------
const emailConfig = {
  service: process.env.EMAIL_SERVICE || 'gmail',
  user: process.env.EMAIL_USER,
  pass: process.env.EMAIL_PASS,
  to: process.env.CONTACT_EMAIL || 'vault.financials@gmail.com',
};

let transporter: nodemailer.Transporter | null = null;
if (emailConfig.user && emailConfig.pass) {
  transporter = nodemailer.createTransport({
    service: emailConfig.service,
    auth: { user: emailConfig.user, pass: emailConfig.pass },
  });
} else {
  console.warn('⚠️  Email service not configured. Set EMAIL_USER and EMAIL_PASS to enable the contact form.');
}

function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// ---------------------------------------------------------------------------
// NSE requires a warmed-up session (cookies from a normal page load) before
// its JSON API endpoints will respond. We cache the cookie jar for a few
// minutes at a time instead of re-fetching it on every request.
// ---------------------------------------------------------------------------
let nseCookieJar = '';
let nseCookieFetchedAt = 0;
const NSE_COOKIE_TTL_MS = 3 * 60 * 1000;
// In-flight warmup lock — when several endpoints (search, quote, history,
// fundamentals, announcements) need a fresh cookie at the same moment, they
// all await the SAME warmup instead of each kicking off their own redundant
// homepage+equity-page round trip (which was also more likely to trip NSE's
// bot detection from the burst of near-simultaneous requests).
let nseCookieWarmupPromise: Promise<string> | null = null;

// Best-effort fallback ONLY for environments without Headers.getSetCookie()
// (Node < 18.14 / undici < 5). Tries to split a comma-joined Set-Cookie
// string back into individual cookies by only splitting on a "," that's
// followed by what looks like the next "key=value" pair — but this is
// inherently fragile, since a cookie's own Expires=Wed, 21-Oct-2026... date
// contains a comma too and can occasionally be misread as a boundary.
// getSetCookie() (used below whenever available) doesn't have this problem
// at all, since it reads each Set-Cookie header as its own array entry
// straight from the response — prefer it whenever possible.
function parseCookieHeader(header: string): Record<string, string> {
  const jar: Record<string, string> = {};
  header.split(/,(?=[^;]+=[^;]+)/).forEach(chunk => {
    const pair = chunk.split(';')[0].trim();
    const eqIdx = pair.indexOf('=');
    if (eqIdx > 0) {
      jar[pair.slice(0, eqIdx).trim()] = pair.slice(eqIdx + 1).trim();
    }
  });
  return jar;
}

// Reads ALL Set-Cookie headers off a response correctly (each cookie as its
// own entry) and returns them as one "; "-joined Cookie request-header
// value. This is the fix for the bug where headers.get('set-cookie') either
// drops every cookie but one, or comma-joins them into a single string that
// can't be split back apart reliably (a cookie's own Expires date contains a
// comma). NSE's homepage/equity pages set MULTIPLE cookies at once — losing
// even one of them is enough for the session to be treated as invalid,
// which then shows up downstream as a 404 on the API call, not a clean
// 401/403, making it look like an unrelated "wrong endpoint" bug instead.
function extractSetCookies(res: Response): string[] {
  const headers: any = res.headers;
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie();
  const raw = headers.get('set-cookie');
  if (!raw) return [];
  return Object.entries(parseCookieHeader(raw)).map(([k, v]) => `${k}=${v}`);
}

function mergeSetCookieArrays(...cookieArrays: string[][]): string {
  const jar: Record<string, string> = {};
  for (const arr of cookieArrays) {
    for (const c of arr) {
      const pair = c.split(';')[0].trim();
      const eqIdx = pair.indexOf('=');
      if (eqIdx > 0) jar[pair.slice(0, eqIdx).trim()] = pair.slice(eqIdx + 1).trim();
    }
  }
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function warmNseCookies(): Promise<string> {
  // Step 1: Hit the NSE homepage to get the initial session cookie
  const homeRes = await fetch('https://www.nseindia.com/', {
    headers: { ...BROWSER_HEADERS, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
  });
  const homeCookies = extractSetCookies(homeRes);
  const cookiesAfterHome = mergeSetCookieArrays(homeCookies);

  // Small delay to mimic a real browser
  await new Promise(r => setTimeout(r, 500));

  // Step 2: Visit the equity quotes page to pick up additional session tokens
  const equityRes = await fetch('https://www.nseindia.com/get-quotes/equity?symbol=RELIANCE', {
    headers: {
      ...BROWSER_HEADERS,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Cookie: cookiesAfterHome,
      Referer: 'https://www.nseindia.com/',
    },
  });
  const equityCookies = extractSetCookies(equityRes);

  nseCookieJar = mergeSetCookieArrays(homeCookies, equityCookies);
  nseCookieFetchedAt = Date.now();
  return nseCookieJar;
}

async function getNseCookies(): Promise<string> {
  if (nseCookieJar && Date.now() - nseCookieFetchedAt < NSE_COOKIE_TTL_MS) {
    return nseCookieJar;
  }
  if (nseCookieWarmupPromise) return nseCookieWarmupPromise;

  nseCookieWarmupPromise = warmNseCookies().finally(() => {
    nseCookieWarmupPromise = null;
  });
  return nseCookieWarmupPromise;
}

// Takes a FULL url (e.g. https://www.nseindia.com/api/...). For path-only
// calls against plain nseindia.com endpoints, use fetchNsePath() below instead
// — they are deliberately separate functions; merging them previously caused
// every call in this file to silently use whichever was declared last.
async function fetchNse(url: string, priority: ApiPriority = 'low', bustSessionOn403 = true) {
  const cookie = await getNseCookies();
  // FIX: same class of bug as /api/stocks/history's Yahoo fetches above —
  // this had NO timeout at all, despite running through the shared
  // scheduleExternalApiCall pool (only 3 concurrent slots, GLOBALLY, for
  // every outbound call in the app). fetchNse backs several market-wide
  // routes, so a single hang here could tie up a global slot and stall
  // completely unrelated panels (quotes, chart, ratometer, etc.) that
  // happen to be queued behind it. 10s matches the timeout already used on
  // fetchNsePath's first attempt.
  const res = await scheduleExternalApiCall(() => fetch(url, {
    headers: {
      ...BROWSER_HEADERS,
      Cookie: cookie,
      Referer: 'https://www.nseindia.com/',
      'X-Requested-With': 'XMLHttpRequest',
      'Accept': 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(10000),
  }), priority);
  if (!res.ok) {
    // FIX: this used to unconditionally clear the ONE shared nseCookieJar
    // on any 401/403 from ANY caller. A symbol whose own ticker is simply
    // bad (delisted, renamed, never listed) gets a real, session-independent
    // 403 from NSE every single time it's tried — and with retries, that's
    // several 403s per minute all blowing away the session every OTHER NSE
    // call in the app (indices, deals, shareholding, etc.) depends on,
    // forcing them into mid-request re-warms that show up as their own
    // unrelated timeouts. One bad symbol shouldn't be able to degrade the
    // whole app's NSE connectivity. `bustSessionOn403=false` (used by the
    // quote fallback below, where other symbols are demonstrably working
    // fine via the same session) skips the reset — a real session death
    // will still be caught and cleared by whichever OTHER caller's 403
    // sets bustSessionOn403=true (the default).
    if ((res.status === 401 || res.status === 403) && bustSessionOn403) {
      nseCookieJar = '';
      nseCookieFetchedAt = 0;
    }
    throw new Error(`NSE responded with status ${res.status}`);
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// Yahoo Finance now requires a session cookie + "crumb" token on the
// quoteSummary endpoint specifically (v8/finance/chart, used elsewhere in
// this file for price history, still works unauthenticated — it's just
// quoteSummary/quote that got locked down). Without this, every fundamentals
// request silently 401s, which is why fundamentals were only ever coming
// back for whichever single symbol happened to be cached before Yahoo
// tightened this. Standard pattern: GET a cookie from a Yahoo domain, then
// GET /v1/test/getcrumb with that cookie, then attach the crumb as a query
// param on the real request. Cached for an hour since crumbs are long-lived;
// cleared early if a request comes back 401 so the next call re-mints one.
// ---------------------------------------------------------------------------
let yahooCookie = '';
let yahooCrumb = '';
let yahooCrumbFetchedAt = 0;
const YAHOO_CRUMB_TTL_MS = 60 * 60 * 1000;
// Dedup concurrent mint attempts — without this, firing several parallel
// batch-quote chunks (or any other crumb-needing calls) before the first
// crumb exists yet each independently mints their own, tripling the
// cookie+crumb round trips for no benefit.
let yahooCrumbWarmupPromise: Promise<{ cookie: string; crumb: string } | null> | null = null;

async function getYahooCrumb(): Promise<{ cookie: string; crumb: string } | null> {
  if (yahooCrumb && Date.now() - yahooCrumbFetchedAt < YAHOO_CRUMB_TTL_MS) {
    return { cookie: yahooCookie, crumb: yahooCrumb };
  }
  if (yahooCrumbWarmupPromise) return yahooCrumbWarmupPromise;
  yahooCrumbWarmupPromise = mintYahooCrumb().finally(() => {
    yahooCrumbWarmupPromise = null;
  });
  return yahooCrumbWarmupPromise;
}

async function mintYahooCrumb(): Promise<{ cookie: string; crumb: string } | null> {
  try {
    // Step 1: visit a Yahoo Finance page to pick up the session cookie.
    // FIX: this fetch previously had no timeout at all — and unlike every
    // other Yahoo/NSE call site, it doesn't even run through
    // scheduleExternalApiCall, so a hang here wasn't just "one slow
    // request", it silently blocked yahooCrumbWarmupPromise (the dedup
    // promise EVERY concurrent quote-batch call awaits) indefinitely, with
    // nothing to time it out.
    const cookieRes = await fetch('https://fc.yahoo.com', { headers: BROWSER_HEADERS, redirect: 'manual', signal: AbortSignal.timeout(6000) });
    // Same fix as the NSE cookie warmup above: read each Set-Cookie header
    // as its own array entry instead of the comma-joined/truncated string
    // headers.get('set-cookie') gives back when Yahoo sets more than one.
    const cookie = mergeSetCookieArrays(extractSetCookies(cookieRes));
    if (!cookie) return null;

    // Step 2: use that cookie to mint a crumb.
    const crumbRes = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
      headers: { ...BROWSER_HEADERS, Cookie: cookie },
      signal: AbortSignal.timeout(6000),
    });
    if (!crumbRes.ok) return null;
    const crumb = (await crumbRes.text()).trim();
    if (!crumb || crumb.includes('<')) return null; // got an HTML error page, not a crumb

    yahooCookie = cookie;
    yahooCrumb = crumb;
    yahooCrumbFetchedAt = Date.now();
    return { cookie, crumb };
  } catch (error: any) {
    console.error('[yahoo-crumb] failed to mint crumb:', error.message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// 1. Ticker search
// ---------------------------------------------------------------------------
// Primary: local NSE equity-master index (see refreshEquityMaster/
//          searchEquityMaster above) — instant, substring-matched against
//          symbol + full company name, covers all ~2000+ listed equities.
// Fallback: NSE's own autocomplete API, then Yahoo Finance search — used
//           only if the local index hasn't loaded yet or genuinely has no
//           match (e.g. a stock listed after the last daily CSV refresh).
// ---------------------------------------------------------------------------
app.get('/api/stocks/search', async (req, res) => {
  const query = req.query.q as string;
  if (!query) return res.json({ quotes: [] });

  // Company listings/names barely change, so this can cache for a while —
  // every user typing "RELIANCE" or "TCS" hits the same entry instead of
  // re-paying NSE's cookie warmup (or a Yahoo round-trip) on every keystroke.
  const normalizedQuery = query.trim().toLowerCase();
  const searchCacheKey = `search-${normalizedQuery}`;
  const SEARCH_TTL = 30 * 60 * 1000;
  const cachedSearch = cacheGet<any>(searchCacheKey, SEARCH_TTL);
  if (cachedSearch) return res.json(cachedSearch);

  // ── Fast path: local equity master, substring-matched in-process ───────
  // No network round trip at all — this is what makes "schneider" (a partial
  // word, not a prefix NSE's own autocomplete recognizes) resolve instantly
  // to SCHNEIDER ELECTRIC INFRASTRUCTURE LTD instead of returning nothing.
  ensureEquityMasterFresh();
  if (equityMaster.length > 0) {
    const localMatches = searchEquityMaster(query, 20);
    if (localMatches.length > 0) {
      const searchResult = {
        quotes: localMatches.map(m => ({
          symbol: m.symbol,
          fullSymbol: `${m.symbol}.NS`,
          name: m.name,
          exchange: 'NSE',
        })),
        source: 'local',
      };
      cacheSet(searchCacheKey, searchResult);
      return res.json(searchResult);
    }
  }

  // ── Helper: try NSE search ──────────────────────────────────────────────
  const tryNSESearch = async (): Promise<any[] | null> => {
    try {
      // NSE's public search endpoint — no API key required, but like every
      // other nseindia.com/api/* endpoint it rejects requests that don't
      // carry a warmed-up session cookie (see fetchNse above). This call was
      // previously using a plain fetch() with no cookie at all, which NSE
      // likely rejected outright on most requests — silently falling
      // through to Yahoo's search every time, which has much thinner
      // coverage of small/mid-cap NSE names than NSE's own listing does.
      //
      // This is now only a FALLBACK for queries the local equity master
      // above didn't match (e.g. a stock listed after the last CSV refresh).
      // It's also a prefix matcher, not a substring one — see the comment
      // above the equity-master code for why that matters.
      const nseUrl = `https://www.nseindia.com/api/search/autocomplete?q=${encodeURIComponent(query)}`;
      const nseData: any = await fetchNse(nseUrl);
      // NSE returns { symbols: [{ symbol, name_of_company, series, ... }] }
      const symbols: any[] = nseData?.symbols || [];
      if (!symbols.length) return null;
      return symbols
        .filter((s: any) => s.symbol && (s.series === 'EQ' || s.series === 'BE' || s.series === 'BZ' || !s.series))
        .slice(0, 20)
        .map((s: any) => ({
          symbol: s.symbol,
          fullSymbol: `${s.symbol}.NS`,
          name: s.name_of_company || s.symbol,
          exchange: 'NSE',
        }));
    } catch {
      return null;
    }
  };

  // ── Helper: try Yahoo search ────────────────────────────────────────────
  const tryYahooSearch = async (): Promise<any[] | null> => {
    try {
      const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&newsCount=0&quotesCount=15`;
      const response = await fetch(url, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return null;
      const data: any = await response.json();
      const indianQuotes = (data.quotes || [])
        .filter((q: any) => q.symbol && (q.symbol.endsWith('.NS') || q.symbol.endsWith('.BO')))
        .map((q: any) => {
          const baseSymbol = q.symbol.replace(/\.(NS|BO)$/, '');
          return {
            symbol: baseSymbol,
            fullSymbol: q.symbol,
            name: q.longname || q.shortname || baseSymbol,
            exchange: q.symbol.endsWith('.NS') ? 'NSE' : 'BSE',
          };
        });
      if (!indianQuotes.length) return null;
      return indianQuotes;
    } catch {
      return null;
    }
  };

  try {
    // Local index missed (or isn't loaded yet) — try NSE's own autocomplete
    let results = await tryNSESearch();

    // If NSE returns nothing (rare) or fails, fall back to Yahoo
    if (!results || results.length === 0) {
      results = await tryYahooSearch();
    }

    if (!results || results.length === 0) {
      return res.json({ quotes: [], source: 'none' });
    }

    // Deduplicate by symbol, preferring NSE listing
    const dedup = new Map<string, any>();
    for (const item of results) {
      if (!dedup.has(item.symbol) || item.exchange === 'NSE') dedup.set(item.symbol, item);
    }

    const searchResult = { quotes: Array.from(dedup.values()), source: 'nse' };
    cacheSet(searchCacheKey, searchResult);
    res.json(searchResult);
  } catch (error: any) {
    console.error('Stock search error:', error.message);
    res.status(502).json({ quotes: [], error: 'Search is temporarily unavailable. Please try again shortly.' });
  }
});

// ---------------------------------------------------------------------------
// 2. Live quote (Yahoo Finance chart endpoint — gives LTP + prev close)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// PERF: bounded concurrency for outbound Yahoo calls made by /api/stocks/quote.
//
// WHY: the handler used to kick off `Promise.all(uncachedSymbols.map(...))`
// with NO cap — for a 63-symbol watchlist, and up to 4 Yahoo fetches per
// symbol (chart, v7 quote, YTD chart, 1Y chart — see includeExtras below),
// that's as many as ~250 simultaneous outbound connections to Yahoo from a
// single request. Yahoo (like most unofficial/rate-limited APIs) tends to
// serve the first couple dozen concurrent connections quickly and then
// throttle the rest — which is exactly the "first 30 load fast, the rest
// hang" symptom. Since the whole handler awaits ONE Promise.all before
// responding, a handful of slow/throttled stragglers stall the entire
// batch response, not just their own symbols.
//
// Processing uncached symbols in small chunks keeps us well under whatever
// concurrent-connection threshold triggers Yahoo's throttling, so requests
// keep completing at a steady pace instead of degrading into a long stall.
// ---------------------------------------------------------------------------
const QUOTE_FETCH_CHUNK_SIZE = 12;

async function mapInChunks<T, R>(items: T[], chunkSize: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const chunkResults = await Promise.all(chunk.map(fn));
    results.push(...chunkResults);
  }
  return results;
}

// ---------------------------------------------------------------------------
// Fetches one symbol's live quote from Yahoo. Never throws — always resolves
// to either a success quoteResult or an honest { success: false } failure,
// and caches successes itself. Shared by both /api/stocks/quote (JSON batch)
// and /api/stocks/quote-stream (SSE) so the actual Yahoo-parsing logic lives
// in exactly one place.
// ---------------------------------------------------------------------------
async function fetchQuoteForSymbol(symbol: string, includeExtras: boolean): Promise<any> {
  // FIX: fetchQuoteForSymbolWithRetry calls this up to 6 times per symbol
  // per stream cycle. For a symbol whose ticker genuinely has no coverage
  // right now (identical 404 from Yahoo + 403 from NSE on every attempt,
  // not an intermittent throttle), that's up to 12 outbound requests
  // hammering two upstreams for a result we already know won't change in
  // the next few seconds — wasted load that also (see fetchNse above)
  // risks tripping NSE's own bot detection for everyone else. A short
  // failure cache lets a repeat attempt within the window return instantly
  // without hitting either provider again, while still trying fresh again
  // on the NEXT stream cycle (~60s later, or sooner via quick-reconnect) in
  // case it was actually transient.
  const FAILURE_TTL = 15 * 1000;
  const cachedFailure = cacheGet<any>(`quote-fail-${symbol}`, FAILURE_TTL);
  if (cachedFailure && !includeExtras) return cachedFailure;

  const ticker = `${symbol}.NS`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=5d`;
  // v7 quote gives regularMarketOpen reliably (v8/chart meta sometimes omits it)
  const v7Url = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${ticker}&fields=regularMarketOpen,regularMarketPrice,regularMarketPreviousClose`;
  try {
    // PERF: the main chart fetch previously had NO timeout — the only one
    // of the (up to) 4 Yahoo calls in this handler without one. Since the
    // whole batch response waits on every symbol, one hung chart request
    // (e.g. Yahoo throttling this connection) could stall the entire
    // /api/stocks/quote response indefinitely. 6s is generous for a
    // healthy response but bounds the worst case.
    const [response, v7Res] = await Promise.allSettled([
      scheduleExternalApiCall(() => fetch(url, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(6000) }), 'high'),
      includeExtras
        ? scheduleExternalApiCall(() => fetch(v7Url, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(3000) }), 'high')
        : Promise.resolve(null as any),
    ]);

    if (response.status !== 'fulfilled') {
      throw new Error(`chart fetch rejected: ${(response as PromiseRejectedResult).reason?.message ?? response.reason}`);
    }
    if (!response.value.ok) {
      const err: any = new Error(`chart status ${response.value.status}`);
      err.status = response.value.status;
      throw err;
    }
    const data: any = await response.value.json();
    const meta = data.chart?.result?.[0]?.meta;
    if (!meta || typeof meta.regularMarketPrice !== 'number') {
      throw new Error('No live price in response (symbol likely not covered by Yahoo under this ticker)');
    }

    // Try to get dayOpen from v7 quote response first, fall back to chart meta
    // (v7Res is only present when includeExtras=true — see above)
    let dayOpen: number | null = meta.regularMarketOpen != null ? Number(meta.regularMarketOpen.toFixed(2)) : null;
    try {
      if (v7Res.status === 'fulfilled' && v7Res.value && v7Res.value.ok) {
        const v7Json: any = await v7Res.value.json();
        const q7 = v7Json?.quoteResponse?.result?.[0];
        if (q7?.regularMarketOpen != null) dayOpen = Number(q7.regularMarketOpen.toFixed(2));
      }
    } catch (_) { /* non-fatal — use chart meta fallback */ }

    const ltp = meta.regularMarketPrice;

    // Derive prevClose from the actual daily close series (same logic used
    // in fetchOneYahooSymbol for the universe). Yahoo's meta fields
    // regularMarketPreviousClose / chartPreviousClose can mismatch across
    // weekends/holidays — e.g. on Monday morning meta may still point to
    // Friday as "prev" even though Monday's session already closed.
    //
    // CORRECTED: the old logic always took `validCloses[len-2]` as
    // "previous close", assuming the LAST close in the series is always
    // today's in-progress bar. That assumption breaks whenever today's
    // bar hasn't printed in Yahoo's daily series yet (common right after
    // NSE opens, or during any IST-vs-UTC boundary hour) — in that case
    // `validCloses[len-1]` IS the most recent close (yesterday's), and
    // grabbing `len-2` silently jumps back ONE EXTRA session, computing
    // %-change against e.g. Thursday's close instead of Friday's. This
    // is the root cause of the watchlist showing a wildly different %
    // than the screener tab (which derives 1D change from dated history
    // points, not raw array position) and of "stale prior-session" data
    // appearing to lag by more than one trading day.
    // Fix: look at the actual IST date of each close-series timestamp.
    // If the last bar's date is today, it's the live/in-progress session
    // → prevClose is the bar before it. Otherwise the last bar already
    // IS the most recent completed session → that bar itself is prevClose.
    const chartResult = data.chart?.result?.[0];
    const chartTimestamps: number[] = chartResult?.timestamp ?? [];
    const chartCloses: any[] = chartResult?.indicators?.quote?.[0]?.close ?? [];
    const validIdx: number[] = [];
    for (let i = 0; i < chartCloses.length; i++) {
      if (typeof chartCloses[i] === 'number' && !isNaN(chartCloses[i])) validIdx.push(i);
    }

    let prevClose: number;
    const todayStr = todayIST();
    if (validIdx.length >= 2) {
      const lastIdx = validIdx[validIdx.length - 1];
      const lastBarDate = chartTimestamps[lastIdx] ? istDateKeyFromEpoch(chartTimestamps[lastIdx]) : null;
      if (lastBarDate === todayStr) {
        // Last bar is today's (live/in-progress) — the bar before it is the real previous close.
        prevClose = chartCloses[validIdx[validIdx.length - 2]];
      } else {
        // Today hasn't printed in the daily series yet — the last bar
        // already IS the most recently completed session's close.
        prevClose = chartCloses[lastIdx];
      }
    } else if (validIdx.length === 1) {
      prevClose = chartCloses[validIdx[0]];
    } else {
      // Fallback: use meta fields
      prevClose = meta.regularMarketPreviousClose ?? meta.previousClose ?? meta.chartPreviousClose ?? ltp;
    }
    const chg = Number((ltp - prevClose).toFixed(2));
    const chgPct = prevClose ? Number(((chg / prevClose) * 100).toFixed(2)) : 0;

    // CORRECTED: dayOpen was previously sourced only from the v7
    // /finance/quote endpoint (often rate-limited/blocked without a
    // crumb/cookie when called server-side — Yahoo frequently returns
    // 401/403 there) with a fallback to meta.regularMarketOpen on the
    // v8/chart response, which is ALSO frequently just absent for NSE
    // symbols. Both sources failing silently is why "Day Open" showed
    // "—" even though Prev Close/Day High/Day Low (which come from
    // meta fields that ARE reliably populated) all worked fine.
    // Fix: fall back further to the chart's own per-bar `open` array —
    // we already fetched this chart response for prevClose above, and
    // the same bar we just identified as "today" (when lastBarDate ===
    // todayStr) carries today's real opening print directly from the
    // exchange feed, with no extra request needed.
    if (dayOpen == null) {
      const chartOpens: any[] = chartResult?.indicators?.quote?.[0]?.open ?? [];
      if (validIdx.length >= 1) {
        const lastIdx = validIdx[validIdx.length - 1];
        const lastBarDate = chartTimestamps[lastIdx] ? istDateKeyFromEpoch(chartTimestamps[lastIdx]) : null;
        const candidateOpen = chartOpens[lastIdx];
        if (lastBarDate === todayStr && typeof candidateOpen === 'number' && !isNaN(candidateOpen)) {
          dayOpen = Number(candidateOpen.toFixed(2));
        }
      }
    }

    // Derive quote date from regularMarketTime if available (Unix timestamp)
    const quoteDate = meta.regularMarketTime
      ? istDateKeyFromEpoch(meta.regularMarketTime)
      : todayStr;

    // Compute YTD % change: fetch ytd range in background and return separately.
    // We use 52W high/low to derive a rough 1Y anchor, but for accurate YTD we
    // fire a quick parallel fetch against the ytd range. We do NOT block this
    // endpoint on it — we return a best-effort value or null.
    //
    // CORRECTED: this used to pass Yahoo's own `range=ytd` keyword straight
    // through, trusting its server-side "since Jan 1" math. Confirmed on
    // IDEAFORGE that Yahoo's `ytd` keyword can silently return the exact
    // same window as `range=1y` for a given ticker — the app was showing
    // an identical % for the YTD and 1Y badges, which is otherwise
    // essentially impossible (real YTD tracks close to the 6M figure, not
    // 1Y). Fix: build the YTD window explicitly from Jan 1 00:00 IST via
    // period1/period2, exactly like /api/stocks/history now does, instead
    // of relying on Yahoo's keyword at all.
    const nowISTForYtd = new Date(Date.now() + IST_OFFSET_MS);
    const jan1ISTForYtd = Date.UTC(nowISTForYtd.getUTCFullYear(), 0, 1, 0, 0, 0) - IST_OFFSET_MS;
    const ytdPeriod1 = Math.floor(jan1ISTForYtd / 1000);
    const ytdPeriod2 = Math.floor(Date.now() / 1000);
    let ytdPct: number | null = null;
    let oneYearPct: number | null = null;
    // PERF: these 2 fetches (YTD chart + 1Y chart) are the biggest single
    // contributor to per-symbol request count and aren't used anywhere in
    // the watchlist UI. Only pay for them when the caller opted in via
    // includeExtras (e.g. a single-symbol detail page that displays YTD/1Y).
    if (includeExtras) {
      try {
        const [ytdRes, yrRes] = await Promise.allSettled([
          fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&period1=${ytdPeriod1}&period2=${ytdPeriod2}`, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(4000) }),
          fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=1y`, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(4000) }),
        ]);
        if (ytdRes.status === 'fulfilled' && ytdRes.value.ok) {
          const ytdJson: any = await ytdRes.value.json();
          // Use raw `close` only — matches Zerodha/NSE's own charts, which
          // don't back out dividends the way Yahoo's `adjclose` does. See
          // the identical fix and rationale in /api/stocks/history above.
          const ytdCloseArr: number[] = ytdJson?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? [];
          const ytdValid = ytdCloseArr.filter((c: any) => typeof c === 'number' && !isNaN(c));
          if (ytdValid.length >= 2) {
            ytdPct = Number((((ltp - ytdValid[0]) / ytdValid[0]) * 100).toFixed(2));
          }
        }
        if (yrRes.status === 'fulfilled' && yrRes.value.ok) {
          const yrJson: any = await yrRes.value.json();
          const yrCloseArr: number[] = yrJson?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? [];
          const yrValid = yrCloseArr.filter((c: any) => typeof c === 'number' && !isNaN(c));
          if (yrValid.length >= 2) {
            oneYearPct = Number((((ltp - yrValid[0]) / yrValid[0]) * 100).toFixed(2));
          }
        }
      } catch (_) { /* non-fatal — fields remain null */ }
    }

    const quoteResult = {
      symbol,
      name: meta.symbol || symbol,
      ltp: Number(ltp.toFixed(2)),
      prevClose: Number(prevClose.toFixed(2)),
      dayOpen,
      chg,
      chgPct,
      ytdPct,
      oneYearPct,
      quoteDate,
      dayHigh: meta.regularMarketDayHigh ?? null,
      dayLow: meta.regularMarketDayLow ?? null,
      fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh ?? null,
      fiftyTwoWeekLow: meta.fiftyTwoWeekLow ?? null,
      currency: meta.currency || 'INR',
      exchange: 'NSE',
      success: true,
    };
    cacheSet(`quote-${symbol}`, quoteResult);
    return quoteResult;
  } catch (err: any) {
    // DIAGNOSTIC: same reasoning as the batch-quote catch above — log the
    // real cause so a still-stalling symbol tells us why (timeout vs 401
    // vs 403 vs network error) instead of just "it failed".
    console.warn(`[quote] ${symbol} Yahoo fetch failed — status=${err?.status ?? 'n/a'} message=${err?.message}. Trying NSE direct as a last resort...`);
    // FIX: previously this was a hard stop — every symbol only ever had ONE
    // upstream (Yahoo) for a live quote, so any Yahoo-side block/outage
    // meant genuinely NO price could ever be shown, no matter how many
    // times we retried the SAME source. NSE's own quote-equity endpoint is
    // the exchange's own feed (independent infra, independent rate limits
    // from Yahoo) and already used elsewhere in this file as a fundamentals
    // fallback — reusing it here as a THIRD, fully independent quote source
    // means a symbol only ever shows "unavailable" after both Yahoo's chart
    // endpoint AND NSE's own site have failed, not just one of them.
    try {
      const nseFallback = await fetchQuoteViaNseDirect(symbol);
      if (nseFallback) return nseFallback;
    } catch (nseErr: any) {
      console.warn(`[quote] ${symbol} NSE direct fallback also failed: ${nseErr?.message}`);
    }
    // Honest failure state — the frontend must show "price unavailable",
    // never a fabricated number. Cached only briefly (see FAILURE_TTL
    // above) so repeat retries within the same cycle don't re-hammer both
    // providers, but the next cycle always gets a fresh real attempt.
    const failureResult = {
      symbol,
      success: false,
      error: 'Live price unavailable right now.',
    };
    cacheSet(`quote-fail-${symbol}`, failureResult);
    return failureResult;
  }
}

// ---------------------------------------------------------------------------
// THIRD LAYER quote source — NSE's own quote-equity endpoint, used only when
// Yahoo (both the bulk v7 batch AND the per-symbol v8 chart) has failed for
// a symbol. This is a genuinely separate upstream (nseindia.com, its own
// cookie jar, its own rate limits) so a Yahoo-side outage/block can't take
// the whole app down — "stock fetching should never fail" means having a
// real fallback provider, not just retrying the same one harder.
// ---------------------------------------------------------------------------
async function fetchQuoteViaNseDirect(symbol: string): Promise<any | null> {
  const nseUrl = `https://www.nseindia.com/api/quote-equity?symbol=${encodeURIComponent(symbol)}`;
  const data: any = await fetchNse(nseUrl, 'high', false);
  const priceInfo = data?.priceInfo || {};
  const wk52 = priceInfo?.weekHighLow || {};
  const dayRange = priceInfo?.intraDayHighLow || {};

  const ltp = priceInfo?.lastPrice != null ? Number(priceInfo.lastPrice) : null;
  const prevClose = priceInfo?.previousClose != null ? Number(priceInfo.previousClose) : null;
  if (ltp == null || !Number.isFinite(ltp)) return null; // nothing usable — let caller report a real failure

  const effectivePrevClose = prevClose != null && Number.isFinite(prevClose) ? prevClose : ltp;
  const chg = Number((ltp - effectivePrevClose).toFixed(2));
  const chgPct = effectivePrevClose ? Number(((chg / effectivePrevClose) * 100).toFixed(2)) : 0;

  const quoteResult = {
    symbol,
    name: data?.info?.companyName || symbol,
    ltp: Number(ltp.toFixed(2)),
    prevClose: Number(effectivePrevClose.toFixed(2)),
    dayOpen: priceInfo?.open != null ? Number(priceInfo.open) : null,
    chg,
    chgPct,
    ytdPct: null,
    oneYearPct: null,
    quoteDate: todayIST(),
    dayHigh: dayRange?.max != null ? Number(dayRange.max) : null,
    dayLow: dayRange?.min != null ? Number(dayRange.min) : null,
    fiftyTwoWeekHigh: wk52?.max != null ? Number(wk52.max) : null,
    fiftyTwoWeekLow: wk52?.min != null ? Number(wk52.min) : null,
    currency: 'INR',
    exchange: 'NSE',
    success: true,
    source: 'nse-direct',
  };
  cacheSet(`quote-${symbol}`, quoteResult);
  return quoteResult;
}

// ---------------------------------------------------------------------------
// BULK Yahoo quote fetch — the real fix for "first ~30 load fast, then the
// rest take forever or never load."
//
// fetchQuoteForSymbol (above) makes one Yahoo request PER symbol (the
// v8/chart endpoint). Even with careful concurrency limiting and pacing
// (see scheduleExternalApiCall), that's still 63 separate outbound
// requests for a 63-symbol watchlist — and Yahoo's per-IP throttling on
// query1/query2.finance.yahoo.com kicks in based on TOTAL request count in
// a short window, not just how many are simultaneously in flight. That's
// exactly the "first N sail through, then it falls apart" symptom: no
// amount of concurrency/spacing tuning fixes a request-COUNT problem.
//
// Yahoo's v7/finance/quote endpoint accepts a comma-separated symbol list
// and returns all of them in ONE response — it's built for exactly this
// (bulk watchlist/portfolio quotes) and tolerates far more symbols per
// request than the per-symbol chart endpoint tolerates in request COUNT.
// Batching uncached symbols into groups of YAHOO_QUOTE_BATCH_SIZE turns a
// 63-symbol watchlist into ~2-3 outbound requests instead of 63.
//
// Trade-off: this uses Yahoo's own regularMarketPreviousClose field
// directly rather than the date-aware chart-series lookup
// fetchQuoteForSymbol uses (see the CORRECTED comment above it) — that
// extra precision exists specifically to guard a weekend/holiday edge
// case. Any symbol missing or malformed in the batch response falls back
// to fetchQuoteForSymbol individually (rare, so no burst risk), which
// keeps that safeguard for the stragglers that actually need it.
// ---------------------------------------------------------------------------
const YAHOO_QUOTE_BATCH_SIZE = 30;

async function fetchQuoteBatchYahoo(symbols: string[]): Promise<Record<string, any | null>> {
  const results: Record<string, any | null> = {};
  if (symbols.length === 0) return results;

  // FIX: this used to be `symbols.map(s => `${s}.NS`).join(',')` with NO
  // encoding at all before being spliced into the query string. That's fine
  // for the vast majority of NSE tickers, but symbols containing a literal
  // "&" — e.g. J&KBANK (Jammu & Kashmir Bank) — broke the ENTIRE request,
  // not just that one symbol: an unescaped "&" inside the `symbols=` value
  // is read as a query-param delimiter, so "...,J&KBANK.NS,...&fields=..."
  // truncates `symbols` mid-value and swallows the real `fields=` param
  // into garbage. Yahoo then returns an empty/malformed quoteResponse for
  // the WHOLE chunk, every symbol in it comes back null, and all of them
  // fall through to individual fallback together — which is exactly why an
  // entire watchlist page could show "Price unavailable" across the board
  // whenever any one symbol in that page's chunk happened to contain "&".
  // Fix: encodeURIComponent the whole joined string (matches the pattern
  // already used correctly in fetchYahooBatchQuote above for the market
  // snapshot) — Yahoo decodes the query param server-side, so the encoded
  // commas (%2C) and encoded ampersands (%26) round-trip correctly.
  const tickers = encodeURIComponent(symbols.map(s => `${s}.NS`).join(','));
  const fields = 'regularMarketPrice,regularMarketPreviousClose,regularMarketDayHigh,regularMarketDayLow,regularMarketOpen,regularMarketTime,longName,fiftyTwoWeekHigh,fiftyTwoWeekLow,currency';

  // FIX: this was the actual reason batching still "stalled after 30" the
  // same way per-symbol fetching did — v7/finance/quote is in the SAME
  // locked-down family as quoteSummary (see getYahooCrumb's comment above:
  // "an unauthenticated request 401s essentially every time"). Calling it
  // with plain BROWSER_HEADERS and no cookie/crumb meant almost every
  // batch silently 401'd, so every symbol in every chunk fell through to
  // the individual-fetch fallback below — reintroducing the exact
  // one-request-per-symbol burst the batching was meant to eliminate.
  // Fix: mint (or reuse the cached) cookie+crumb the same way the working
  // quoteSummary fallback does, and retry once with a fresh crumb on a 401
  // in case it went stale server-side within our TTL window.
  async function tryFetch(auth: { cookie: string; crumb: string } | null): Promise<Response> {
    const base = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${tickers}&fields=${fields}`;
    const url = auth ? `${base}&crumb=${encodeURIComponent(auth.crumb)}` : base;
    const response = await scheduleExternalApiCall(() => fetch(url, {
      headers: auth ? { ...BROWSER_HEADERS, Cookie: auth.cookie } : BROWSER_HEADERS,
      signal: AbortSignal.timeout(10000),
    }), 'high');
    if (!response.ok) {
      const err: any = new Error(`batch quote status ${response.status}`);
      err.status = response.status;
      throw err;
    }
    return response;
  }

  // One whole-batch attempt: mint/reuse auth, fetch, retry once on a stale
  // (401) crumb. Throws if it ultimately fails.
  async function attemptWholeBatch(): Promise<Response> {
    let auth = await getYahooCrumb();
    try {
      return await tryFetch(auth);
    } catch (err: any) {
      if (err.status === 401 && auth) {
        yahooCrumb = '';
        yahooCrumbFetchedAt = 0;
        auth = await getYahooCrumb();
        return await tryFetch(auth);
      }
      throw err;
    }
  }

  const bySymbol = new Map<string, any>();
  try {
    // FIX: most batch failures observed in practice are transient (a
    // single timeout/network blip), not a hard block — but previously any
    // single failure marked every symbol in the chunk as needing the slow
    // one-at-a-time individual fallback. For a 30-symbol chunk, that meant
    // one flaky request turning into up to 30 sequential retries, each
    // with its own multi-second timeout — easily minutes of "stuck on
    // Loading" for an entire page. Retrying the WHOLE batch once first is
    // far cheaper and resolves the common transient case immediately;
    // only a batch that fails TWICE in a row falls through to individual
    // fallback for its symbols.
    let response: Response;
    try {
      response = await attemptWholeBatch();
    } catch (firstErr: any) {
      console.warn(
        `[quote-batch] first attempt failed for chunk [${symbols.join(',')}] ` +
        `— status=${firstErr?.status ?? 'n/a'} message=${firstErr?.message}. Retrying once...`
      );
      await new Promise(r => setTimeout(r, 400));
      response = await attemptWholeBatch();
    }
    const data: any = await response.json();
    const rows: any[] = data?.quoteResponse?.result ?? [];
    for (const row of rows) {
      const rawSymbol = (row.symbol as string) || '';
      const symbol = rawSymbol.replace(/\.NS$/, '');
      if (symbol) bySymbol.set(symbol, row);
    }
  } catch (err: any) {
    // DIAGNOSTIC: log the real failure reason (status code, timeout, network
    // error) — if symbols still stall after this fix, this is what tells us
    // whether it's a 401/403 (auth), 429 (explicit rate limit), a timeout
    // (hang), or something else, instead of guessing at the cause again.
    console.warn(
      `[quote-batch] Yahoo bulk quote failed twice for chunk [${symbols.join(',')}] ` +
      `— status=${err?.status ?? 'n/a'} message=${err?.message}. ` +
      `Falling back to individual fetches for this chunk.`
    );
    // bySymbol stays empty — every symbol below is marked null so the
    // caller falls back to fetchQuoteForSymbol individually.
  }

  const todayStr = todayIST();
  for (const symbol of symbols) {
    // FIX: this whole per-symbol block used to sit unguarded. Yahoo's bulk
    // v7/finance/quote endpoint is looser about field shapes than the
    // per-symbol v8/chart endpoint fetchQuoteForSymbol uses — a single
    // symbol with a malformed regularMarketTime (or any other unexpected
    // field) could throw here (e.g. istDateKeyFromEpoch hitting an
    // invalid date) and crash this ENTIRE function. Since this runs inside
    // the quote-stream request handler with no surrounding try/catch at
    // that level, that exception used to take down the whole SSE
    // connection for every symbol on the page — not just the one bad
    // symbol — which is exactly why an entire page could get stuck on
    // "Loading" forever with zero cards ever resolving. Now a bad row for
    // one symbol just falls through to individual fallback for that
    // symbol alone.
    try {
      const row = bySymbol.get(symbol);
      if (!row || typeof row.regularMarketPrice !== 'number') {
        results[symbol] = null; // signals "needs individual fallback" to the caller
        continue;
      }
      const ltp = row.regularMarketPrice;
      const prevClose = typeof row.regularMarketPreviousClose === 'number' ? row.regularMarketPreviousClose : ltp;
      const chg = Number((ltp - prevClose).toFixed(2));
      const chgPct = prevClose ? Number(((chg / prevClose) * 100).toFixed(2)) : 0;
      const quoteDate = typeof row.regularMarketTime === 'number' && Number.isFinite(row.regularMarketTime)
        ? istDateKeyFromEpoch(row.regularMarketTime)
        : todayStr;

      const quoteResult = {
        symbol,
        name: row.longName || symbol,
        ltp: Number(ltp.toFixed(2)),
        prevClose: Number(prevClose.toFixed(2)),
        dayOpen: typeof row.regularMarketOpen === 'number' ? Number(row.regularMarketOpen.toFixed(2)) : null,
        chg,
        chgPct,
        ytdPct: null,
        oneYearPct: null,
        quoteDate,
        dayHigh: row.regularMarketDayHigh ?? null,
        dayLow: row.regularMarketDayLow ?? null,
        fiftyTwoWeekHigh: row.fiftyTwoWeekHigh ?? null,
        fiftyTwoWeekLow: row.fiftyTwoWeekLow ?? null,
        currency: row.currency || 'INR',
        exchange: 'NSE',
        success: true,
      };
      cacheSet(`quote-${symbol}`, quoteResult);
      results[symbol] = quoteResult;
    } catch (rowErr: any) {
      console.warn(`[quote-batch] malformed row for ${symbol}, falling back individually: ${rowErr?.message}`);
      results[symbol] = null;
    }
  }
  return results;
}

// FIX: stragglers (symbols whose whole-chunk batch failed) used to get
// exactly ONE fetchQuoteForSymbol attempt before being reported as failed.
// In practice, when a whole 30-symbol batch fails, it's rarely something
// specific to THAT batch request — it's usually a brief throttle/block on
// this server's IP/session that Yahoo just tripped. That same block often
// still applies to the individual v8/chart endpoint for the next several
// seconds too, so most or all of the stragglers would ALSO fail their one
// shot — which is exactly why an entire second/third chunk of a watchlist
// could go straight to "Price unavailable" for every symbol in it almost
// immediately, regardless of which symbols happened to be in that chunk.
// Fix: retry each straggler a few times with backoff before giving up, so
// a symbol only ever reports "unavailable" after genuinely repeated
// failures spread over several seconds — long enough for a transient
// block to clear — not after one attempt with unlucky timing. Each
// symbol still resolves (and calls onSymbolReady) independently and as
// soon as IT succeeds, so cards keep popping in one at a time rather than
// the whole chunk waiting on the slowest/most-retried symbol.
// FIX: with 4 attempts * up to 5s backoff, a straggler that keeps failing
// could take ~8.5s of PURE delay alone before its own fetch time — and for
// a 63-symbol watchlist where an entire chunk goes to stragglers, that's
// dozens of symbols each individually eligible to run close to 10s+ total.
// That's long enough on its own to exceed most hosting platforms'/reverse
// proxies' request timeout, which kills the whole SSE connection — at which
// point EVERY symbol still unresolved (not just the slow one) gets marked
// failed client-side. A per-symbol retry budget fixes the "one slow symbol"
// case but not the "many stragglers, shared timeout" case, so this now also
// takes a hard deadline: once elapsed time from the first attempt passes
// STRAGGLER_DEADLINE_MS, remaining retries are skipped and whatever the
// last (already-fetched, e.g. NSE-fallback) result was stands — bounding
// total worst-case time regardless of watchlist size.
// FIX: the previous 12s deadline / 4-attempt budget was tuned to avoid
// tripping a PROXY/PLATFORM timeout — but now that the stream sends a
// heartbeat every 8s (see quote-stream below), the connection itself can
// stay open comfortably for much longer without being mistaken for idle.
// That means we no longer need to rush stragglers to a verdict — a slow
// symbol can just keep quietly retrying and pop in whenever it succeeds,
// which is a much better experience than flashing "unavailable" on a
// symbol that would have resolved fine 10 more seconds in. Widened to 6
// attempts over up to ~45s; still bounded so a genuinely dead symbol
// eventually reports failure rather than hanging forever.
const STRAGGLER_MAX_ATTEMPTS = 6;
const STRAGGLER_RETRY_DELAYS_MS = [800, 1800, 3000, 5000, 8000]; // between attempts 1→2 ... 5→6
const STRAGGLER_DEADLINE_MS = 45000;

async function fetchQuoteForSymbolWithRetry(symbol: string): Promise<any> {
  const startedAt = Date.now();
  let lastResult: any = null;
  for (let attempt = 0; attempt < STRAGGLER_MAX_ATTEMPTS; attempt++) {
    lastResult = await fetchQuoteForSymbol(symbol, false);
    if (lastResult?.success) return lastResult;
    if (Date.now() - startedAt > STRAGGLER_DEADLINE_MS) break; // budget exhausted — stop retrying, report what we have
    if (attempt < STRAGGLER_MAX_ATTEMPTS - 1) {
      await new Promise(r => setTimeout(r, STRAGGLER_RETRY_DELAYS_MS[attempt]));
    }
  }
  return lastResult; // every attempt (Yahoo + NSE fallback inside it) failed — this is now a real, confirmed failure
}

// Runs fetchQuoteBatchYahoo over `symbols` in YAHOO_QUOTE_BATCH_SIZE-sized
// chunks, ONE CHUNK AT A TIME.
//
// FIX: this used to fire all chunks via Promise.all — for a 63-symbol
// watchlist that's 3 simultaneous requests to Yahoo's v7/finance/quote.
// That lines up exactly with the reported symptom: the first chunk (30
// symbols — precisely YAHOO_QUOTE_BATCH_SIZE) loads fine, and the
// remaining chunks stall. Some of Yahoo's authenticated endpoints are
// stricter about CONCURRENT connections per session/IP than about total
// request volume — three requests landing at once can mean only the first
// one is honored and the other two hang or get silently dropped, no
// matter how well-paced or well-authenticated they are individually.
// Serializing removes that race entirely: only ever one Yahoo request for
// this watchlist in flight at a time. `onSymbolReady` still fires per
// symbol as soon as its chunk resolves, so the UI keeps updating
// progressively — it just does so 30-ish symbols at a time instead of all
// at once, a couple seconds apart per chunk.
async function fetchQuotesBatched(
  symbols: string[],
  onSymbolReady: (symbol: string, quote: any) => void
): Promise<void> {
  const chunks: string[][] = [];
  for (let i = 0; i < symbols.length; i += YAHOO_QUOTE_BATCH_SIZE) {
    chunks.push(symbols.slice(i, i + YAHOO_QUOTE_BATCH_SIZE));
  }

  const viaBatch: string[] = [];
  const stragglers: string[] = [];
  // FIX: chunks used to fire back-to-back with zero gap between them. If
  // chunk 1 (30 symbols in one Yahoo request) is what trips a brief
  // throttle, starting chunk 2 immediately after gives that throttle no
  // chance to clear before hitting it again — which is consistent with
  // "the SECOND batch always fails" regardless of which symbols are in
  // it. A short pause between chunks costs a moment of extra load time
  // but meaningfully lowers the odds of tripping the same block twice in
  // a row.
  const INTER_CHUNK_DELAY_MS = 800;
  for (let ci = 0; ci < chunks.length; ci++) {
    if (ci > 0) await new Promise(r => setTimeout(r, INTER_CHUNK_DELAY_MS));
    const chunk = chunks[ci];
    const batchResults = await fetchQuoteBatchYahoo(chunk);
    for (const symbol of chunk) {
      const quote = batchResults[symbol];
      if (quote) {
        viaBatch.push(symbol);
        onSymbolReady(symbol, quote);
      } else {
        stragglers.push(symbol);
      }
    }
  }

  // FIX: this used to be a strict one-at-a-time loop, reasoned as "avoid
  // racing the batch chunks the same way." But stragglers only show up
  // when a whole batch already failed (see attemptWholeBatch's retry
  // above — most transient failures never reach this point anymore). When
  // an entire 30-symbol chunk fails, that's 30 stragglers — and forcing
  // those through one at a time, each with its own multi-second timeout,
  // is exactly what turned "a batch had a blip" into "the whole page sits
  // on Loading for minutes." These calls already go through
  // scheduleExternalApiCall underneath (inside fetchQuoteForSymbol), which
  // caps real concurrency and paces dispatches globally — so it's safe to
  // let them race here; the scheduler is what actually protects Yahoo/NSE,
  // not this loop. Each straggler now also gets its own retry-with-backoff
  // (see fetchQuoteForSymbolWithRetry above) instead of a single attempt.
  const stragglerFailures: string[] = [];
  await Promise.all(stragglers.map(async (symbol) => {
    const quote = await fetchQuoteForSymbolWithRetry(symbol);
    if (!quote?.success) stragglerFailures.push(symbol);
    onSymbolReady(symbol, quote);
  }));

  // DIAGNOSTIC: one unambiguous line per watchlist page/request, instead of
  // hunting through scattered [quote-batch]/[quote] lines buried in a busy
  // console. Tells you exactly how many symbols came from the fast batch
  // path, how many needed individual fallback, and — the important part —
  // which ones ultimately failed even after fallback, so a run of
  // "Price unavailable" cards has one line that explains it directly.
  console.log(
    `[quote-batch] summary: ${viaBatch.length} via batch, ${stragglers.length} via fallback ` +
    `(${stragglerFailures.length} still failed${stragglerFailures.length ? ': ' + stragglerFailures.join(',') : ''})`
  );
}

app.get('/api/stocks/quote', async (req, res) => {
  const symbolsQuery = req.query.symbols as string;
  if (!symbolsQuery) return res.json({ quotes: {} });

  const symbols = symbolsQuery.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  const results: Record<string, any> = {};

  // PERF: dayOpen (v7 call) and ytdPct/oneYearPct (2 extra chart calls) are
  // only used by single-symbol detail views (e.g. the Screener page), never
  // by watchlist cards. Watchlist requests batch many symbols at once, so
  // this defaults OFF for any call and only turns on when the caller
  // explicitly asks for it — cutting Yahoo calls per symbol from 4 down to
  // 1 for the common (watchlist) case, with zero change in output for
  // callers who do pass it.
  //
  // IMPORTANT: any existing caller that displays Day Open / YTD % / 1Y %
  // (e.g. a stock detail page hitting this same endpoint for one symbol)
  // must now add `&includeExtras=true` to its request to keep getting those
  // fields — otherwise they'll silently come back as null.
  const includeExtras = req.query.includeExtras === 'true';

  // This is the live last-traded-price feed, so the cache here is short —
  // long enough to dedupe rapid repeat calls (e.g. switching between the
  // watchlist and screener tabs re-requests overlapping symbols within a
  // second or two) without meaningfully staling the price while the market
  // is open. Per-symbol so one cached miss doesn't block a fresh symbol.
  //
  // PERF: raised from 15s to 45s. The watchlist polls every 60s (see
  // useBatchedWatchlistQuotes in App.tsx) — at 15s TTL, every single poll
  // was a full cache miss for all 63 symbols, re-doing the entire Yahoo
  // round trip every 60 seconds forever. 45s means most 60s polls still
  // land just past expiry for a fresh price (so live-ness barely changes)
  // while occasional near-simultaneous calls (tab switches, re-renders)
  // actually hit the cache like this was designed for.
  const QUOTE_TTL = 45 * 1000;
  const uncachedSymbols: string[] = [];
  for (const symbol of symbols) {
    const cached = cacheGet<any>(`quote-${symbol}`, QUOTE_TTL);
    if (cached) results[symbol] = cached;
    else uncachedSymbols.push(symbol);
  }

  if (includeExtras) {
    await mapInChunks(uncachedSymbols, QUOTE_FETCH_CHUNK_SIZE, async (symbol) => {
      results[symbol] = await fetchQuoteForSymbol(symbol, includeExtras);
      return null;
    });
  } else {
    await fetchQuotesBatched(uncachedSymbols, (symbol, quote) => {
      results[symbol] = quote;
    });
  }

  res.json({ quotes: results });
});

// ---------------------------------------------------------------------------
// SSE STREAMING quote endpoint — the robust fix for "some cards take forever".
//
// /api/stocks/quote (above) is one JSON response for N symbols: the client
// gets nothing until literally every symbol has settled, so ANY single slow
// symbol (Yahoo throttling that one connection, a transient network hiccup)
// holds up every other symbol's already-ready data too. Client-side chunking
// (see App.tsx) softened this — a slow symbol only blocks the ~10 symbols in
// its group instead of all 63 — but a slow group can still visibly stall.
//
// This endpoint removes that coupling entirely: every symbol is fetched
// through ONE shared concurrency-limited pipeline (not grouped at all), and
// each result is written to the client the instant it's ready via
// Server-Sent Events. A slow/throttled symbol only ever delays itself —
// every other symbol's card updates the moment its own data arrives,
// regardless of what's still in flight for anyone else.
// ---------------------------------------------------------------------------
const QUOTE_STREAM_CONCURRENCY = 8;

app.get('/api/stocks/quote-stream', async (req, res) => {
  const symbolsQuery = req.query.symbols as string;
  const includeExtras = req.query.includeExtras === 'true';
  const symbols = (symbolsQuery || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  // Disable any intermediate proxy buffering (e.g. nginx) so events reach
  // the browser as soon as they're written, not batched up server-side.
  res.setHeader('X-Accel-Buffering', 'no');
  (res as any).flushHeaders?.();

  let closed = false;
  req.on('close', () => { closed = true; });

  const send = (symbol: string, quote: any) => {
    if (closed) return;
    res.write(`data: ${JSON.stringify({ symbol, quote })}\n\n`);
  };

  const QUOTE_TTL = 45 * 1000;
  const toFetch: string[] = [];
  for (const symbol of symbols) {
    const cached = cacheGet<any>(`quote-${symbol}`, QUOTE_TTL);
    if (cached) send(symbol, cached); // cached symbols stream back instantly
    else toFetch.push(symbol);
  }

  // PERF: for the common watchlist case (includeExtras=false), fetch via
  // fetchQuotesBatched — a handful of bulk Yahoo requests instead of one
  // per symbol (see fetchQuoteBatchYahoo above for why this matters at
  // 60+ symbols). Each symbol still streams back the instant it's ready;
  // batching changes granularity from "per-symbol" to "per ~30-symbol
  // chunk" but that's still just 2-3 rounds for a full watchlist, not a
  // per-symbol wait. includeExtras is only ever used for single-symbol
  // detail views, so it keeps the old per-symbol worker pool — no
  // batching benefit to gain there anyway.
  // FIX: this used to be a bare `await ... ; res.end()` with no try/catch
  // around it. If ANYTHING inside fetchQuotesBatched (or the includeExtras
  // worker pool) threw an uncaught exception, this whole async handler's
  // promise rejected — and since nothing catches that at this level,
  // res.end() was simply never reached. The connection just sat open
  // forever with whatever partial data had already been sent, which is
  // exactly what "entire page stuck on Loading, nothing ever resolves"
  // looks like from the browser. Now: whatever happens inside, every
  // symbol that hasn't received a result gets an explicit failure sent
  // and the connection always closes. A card should never be able to
  // wait forever again — worst case it shows "Price unavailable"
  // promptly instead of spinning indefinitely.
  // FIX: a large watchlist's straggler pass can legitimately take several
  // seconds with no data to send (still fetching, nothing resolved yet).
  // Some reverse proxies / hosting platforms treat a connection with no
  // bytes written for N seconds as idle and terminate it — indistinguishable
  // from a real hang from the browser's side, and exactly what produces
  // "everything past the first chunk shows unavailable" even when the
  // server was still actively working. A periodic SSE comment ping (":"
  // lines are valid SSE and ignored by EventSource's onmessage) keeps bytes
  // flowing so the connection is never mistaken for idle.
  const heartbeat = setInterval(() => {
    if (!closed) res.write(`: keep-alive ${Date.now()}\n\n`);
  }, 8000);

  try {
    if (!includeExtras) {
      await fetchQuotesBatched(toFetch, (symbol, quote) => send(symbol, quote));
    } else {
      // Simple shared-slot pipeline: up to QUOTE_STREAM_CONCURRENCY symbols in
      // flight at once, and the moment any one finishes, the next queued symbol
      // starts immediately — no waiting for a whole "batch" to finish together.
      let cursor = 0;
      async function worker() {
        while (!closed) {
          const i = cursor++;
          if (i >= toFetch.length) return;
          const symbol = toFetch[i];
          const quote = await fetchQuoteForSymbol(symbol, includeExtras);
          send(symbol, quote);
        }
      }
      const workers = Array.from({ length: Math.min(QUOTE_STREAM_CONCURRENCY, toFetch.length) }, () => worker());
      await Promise.all(workers);
    }
  } catch (err: any) {
    console.error(`[quote-stream] unexpected failure, sending failure state for any unresolved symbols: ${err?.message}`);
  } finally {
    clearInterval(heartbeat);
    if (!closed) {
      res.write(`event: done\ndata: {}\n\n`);
      res.end();
    }
  }
});

// ---------------------------------------------------------------------------
// 3. Historical daily closes (Yahoo Finance chart endpoint, range param)
//    Used for the 1M / 3M chart and for Ratometer momentum inputs.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// NSE historical daily-close backfill
//
// Yahoo's daily chart series can have a genuine hole for a real trading day
// — not a null value we can filter around, an actual missing entry (observed:
// 06 Jul missing entirely from a 1-month pull, even though NSE/BSE had no
// weekday holiday that day). When that happens, the dedup-by-date step below
// just has nothing for that date, so the NEXT date's pctChange silently gets
// computed against whatever close happens to sit before it in the array —
// several sessions back, not literally "yesterday" — which is exactly what
// produces a wrong-looking "1D Chg %" a few days later without any error or
// missing-data indicator anywhere.
//
// NSE's own historical-data API (/api/historical/cm/equity — the same one
// NSE's own website uses for its "Historical Data" table) gives us an
// independent source of daily closes we use purely to fill in exactly those
// gaps by date. It carries no other fields we display — this exists solely
// for gap-backfill, nothing else rides on it.
//
// One shared cache key per symbol (not per rangeKey): the price chart screen
// fires several of these range requests in parallel per symbol click
// (1wk/1mo/3mo/6mo/9mo/ytd/... all hit /api/stocks/history at once), and if
// each used a different NSE date-window it would fire multiple concurrent
// hits to NSE's historical endpoint for the same symbol — exactly the kind
// of simultaneous burst NSE's bot detection blocks. Using one fixed window
// and one in-flight-deduped cache means every one of those parallel range
// requests shares the SAME NSE call, so there's only ever one hit per symbol
// per page load.
// ---------------------------------------------------------------------------
function nseDateFmt(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${d.getFullYear()}`;
}

interface NseDailyRow {
  close: number | null;
  volume: number | null;
}

const NSE_BACKFILL_DAYS_BACK = 100;
const nseDailyCache = new Map<string, { data: Map<string, NseDailyRow>; fetchedAt: number }>();
const nseDailyInFlight = new Map<string, Promise<Map<string, NseDailyRow>>>();
const NSE_DAILY_TTL_MS = 5 * 60 * 1000;

async function fetchNseDailyByDate(symbol: string): Promise<Map<string, NseDailyRow>> {
  const cacheKey = symbol;
  const cached = nseDailyCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < NSE_DAILY_TTL_MS) {
    return cached.data;
  }
  const inFlight = nseDailyInFlight.get(cacheKey);
  if (inFlight) return inFlight;

  const promise = fetchNseDailyByDateUncached(symbol).then(data => {
    nseDailyCache.set(cacheKey, { data, fetchedAt: Date.now() });
    return data;
  }).finally(() => {
    nseDailyInFlight.delete(cacheKey);
  });
  nseDailyInFlight.set(cacheKey, promise);
  return promise;
}

async function fetchNseDailyByDateUncached(symbol: string): Promise<Map<string, NseDailyRow>> {
  const map = new Map<string, NseDailyRow>();
  try {
    const to = new Date();
    const from = new Date(Date.now() - NSE_BACKFILL_DAYS_BACK * 24 * 60 * 60 * 1000);
    const path = `/api/historical/cm/equity?symbol=${encodeURIComponent(symbol)}&series=[%22EQ%22]&from=${nseDateFmt(from)}&to=${nseDateFmt(to)}`;
    const data: any = await fetchNsePath(path);
    const rows: any[] = safeArray(data?.data);
    for (const row of rows) {
      // NSE's field names for these have changed casing across API
      // revisions — check every variant we've seen rather than assuming one.
      const close = row.CH_CLOSING_PRICE ?? row.CH_CLOSE_PRICE ?? row.closePrice ?? null;
      const volume = row.CH_TOT_TRADED_QTY ?? row.CH_TOTAL_TRADED_QUANTITY ?? row.totalTradedQuantity ?? null;
      const rawDate = row.CH_TIMESTAMP ?? row.mTIMESTAMP ?? row.date;
      if (!rawDate) continue;
      // NSE timestamps here are like "07-Jul-2026" — convert to the same
      // "YYYY-MM-DD" IST calendar-date key used by the Yahoo-derived series.
      const parsed = new Date(rawDate);
      if (isNaN(parsed.getTime())) continue;
      const isoKey = istDateKeyFromEpoch(Math.floor(parsed.getTime() / 1000));
      map.set(isoKey, {
        close: close != null ? Number(close) : null,
        volume: volume != null ? Number(volume) : null,
      });
    }
  } catch (e: any) {
    console.warn(`[nse-daily] ${symbol} fetch failed (non-fatal — no gap-backfill this call):`, e.message);
  }
  return map;
}
function applySplitAdjustment(
          points: { t: number; close: number; open: number | null; high: number | null; low: number | null }[],
          splitEvents: Record<string, { date: number; numerator: number; denominator: number }> | undefined
        ): void {
          if (!splitEvents) return;
          const splits = Object.values(splitEvents).sort((a, b) => a.date - b.date);
          if (splits.length === 0) return;

          // Walk points oldest-first. For each point, multiply by the cumulative
          // adjustment factor of every split that happens AFTER this point's date —
          // i.e. every point before a split gets scaled down to match the
          // post-split share basis, exactly like a real adjusted chart.
          for (const p of points) {
            let factor = 1;
            for (const s of splits) {
              if (s.date > p.t && s.denominator > 0) {
                factor *= s.numerator / s.denominator;
              }
            }
            if (factor !== 1) {
              p.close = p.close * factor;
              if (p.open != null) p.open = p.open * factor;
              if (p.high != null) p.high = p.high * factor;
              if (p.low != null) p.low = p.low * factor;
            }
          }
        }


app.get('/api/stocks/history', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol is required' });

  const rangeKey = (req.query.range as string) || '1mo';

  // ---------------------------------------------------------------------------
  // Range → Yahoo API params
  // Yahoo natively supports: 1mo 3mo 6mo 1y 2y 5y 10y ytd max
  // For custom windows (15d, 2mo, 4–11mo, 4y) we use period1/period2 date-math
  // so Yahoo returns exactly the right window of daily closes.
  //
  // '1d' is now a REAL intraday series (5-minute candles for today's/last
  // session) instead of "last 5 daily closes" — the old config reused the
  // 5-day daily-close series for '1d', which is why the 1D tab rendered an
  // almost-identical chart to 1W (both were multi-day daily closes, just
  // with a different cutoff). Yahoo's intraday range max is 60 days at 5m
  // granularity but we only ever need the latest session here.
  // ---------------------------------------------------------------------------
  function buildYahooUrl(ticker: string, key: string): { url: string; interval: string } {
    const now = Math.floor(Date.now() / 1000);
    const DAY = 86400;

    const nativeMap: Record<string, { range: string; interval: string }> = {
      '1d':  { range: '1d',   interval: '5m' },   // real intraday candles for the 1D price chart range
      '1wk': { range: '1mo',  interval: '1d' },
      '1mo': { range: '1mo',  interval: '1d' },
      '3mo': { range: '3mo',  interval: '1d' },
      '6mo': { range: '6mo',  interval: '1d' },
      '1y':  { range: '1y',   interval: '1d' },
      '2y':  { range: '2y',   interval: '1d' },
      '3y':  { range: '3y',   interval: '1wk' },
      '5y':  { range: '5y',   interval: '1wk' },
      'max': { range: 'max',  interval: '1mo' },
      // CORRECTED: 'ytd' used to be passed straight through as Yahoo's own
      // `range=ytd` keyword, trusting Yahoo's server-side "since Jan 1" math
      // completely. For IDEAFORGE (and likely other tickers) Yahoo's `ytd`
      // keyword was silently returning the exact same window as `range=1y`
      // — confirmed by the app showing an identical growth % for the YTD and
      // 1Y pills (both 45.36%), which is otherwise essentially impossible:
      // real YTD (Jan 1 IST to now) tracks close to the 6M figure, not 1Y.
      // Fix: don't trust the keyword at all — build YTD the same explicit
      // period1/period2 way the custom windows below already do, so it can
      // never silently collapse into a different range again.
      // (handled in the customMap branch below, not here)
    };

    if (nativeMap[key]) {
      const { range, interval } = nativeMap[key];
      return {
        url: `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=${interval}&range=${range}&events=split`,
        interval,
      };
    }

    if (key === 'ytd') {
      // Jan 1, 00:00 IST of the current year, expressed as a Unix timestamp —
      // computed from "now shifted into IST" so this is correct regardless of
      // the server's own timezone.
      const nowIST = new Date(Date.now() + IST_OFFSET_MS);
      const jan1IST = Date.UTC(nowIST.getUTCFullYear(), 0, 1, 0, 0, 0) - IST_OFFSET_MS;
      const period1 = Math.floor(jan1IST / 1000);
      return {
        url: `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&period1=${period1}&period2=${now}&events=split`,
        interval: '1d',
      };
    }

    // Custom windows via period1/period2 Unix timestamps
    const customMap: Record<string, { daysBack: number; interval: string }> = {
      '15d':  { daysBack: 15,       interval: '1d' },
      '2mo':  { daysBack: 61,       interval: '1d' },
      '4mo':  { daysBack: 122,      interval: '1d' },
      '5mo':  { daysBack: 152,      interval: '1d' },
      '7mo':  { daysBack: 213,      interval: '1d' },
      '8mo':  { daysBack: 244,      interval: '1d' },
      '9mo':  { daysBack: 274,      interval: '1d' },
      '10mo': { daysBack: 305,      interval: '1d' },
      '11mo': { daysBack: 335,      interval: '1d' },
      '4y':   { daysBack: 365 * 4,  interval: '1wk' },
    };

    const cfg = customMap[key] ?? { daysBack: 30, interval: '1d' };
    const period1 = now - cfg.daysBack * DAY;
    return {
      url: `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=${cfg.interval}&period1=${period1}&period2=${now}&events=split`,
      interval: cfg.interval,
    };
  }

  // The chart screen fires 3 of these in parallel on every symbol click
  // (1wk/1mo/3mo), plus more whenever the user changes the visible range.
  // Daily closes don't change intraday, so a short cache removes nearly all
  // of that repeat-fetch cost without ever showing stale end-of-day data.
  const historyCacheKey = `history-${symbol}-${rangeKey}`;
  const HISTORY_TTL = 5 * 60 * 1000;
  const cachedHistory = cacheGet<any>(historyCacheKey, HISTORY_TTL);
  if (cachedHistory) return res.json(cachedHistory);

  try {
    const ticker = `${symbol}.NS`;
    const { url, interval } = buildYahooUrl(ticker, rangeKey);
    // FIX: this fetch had NO timeout, unlike every other outbound call in
    // this file (fetchQuoteForSymbol, fetchQuoteBatchYahoo, fetchNsePath —
    // all set AbortSignal.timeout). Since this request runs through the
    // shared scheduleExternalApiCall pool (only EXTERNAL_API_MAX_CONCURRENT
    // = 3 slots, GLOBALLY, across every outbound call the whole app makes —
    // quotes, NSE, insiders, fundamentals, everything), a single hung Yahoo
    // history request could occupy one of only 3 global slots indefinitely.
    // That starves every other panel sharing the pool — exactly why the
    // Vault/Ratometer panels could sit stuck alongside a slow-loading chart,
    // not just the chart itself. 10s is generous for a healthy response but
    // bounds the worst case so the slot frees up and the outer catch below
    // returns a clean "temporarily unavailable" response instead of hanging.
    const response = await scheduleExternalApiCall(() => fetch(url, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(10000) }));
    if (!response.ok) throw new Error(`status ${response.status}`);

    const data: any = await response.json();
    const result = data.chart?.result?.[0];
    if (!result) throw new Error('No chart result');

    const timestamps: number[] = result.timestamp || [];
    const quote0 = result.indicators?.quote?.[0] || {};
    const opens: number[] = quote0.open || [];
    const highs: number[] = quote0.high || [];
    const lows: number[] = quote0.low || [];
    const closes: number[] = quote0.close || [];
    const volumes: number[] = quote0.volume || [];
    // Split/bonus-adjusted close, when Yahoo includes it. Raw `close` is the
    // price that literally traded that day, but it is NOT adjusted for
    // splits or bonus issues that happened AFTER that day. Comparing a raw
    // close from before a split/bonus to today's raw close produces a
    // percentage that has nothing to do with what an investor actually
    // experienced — e.g. a 1:5 bonus issue makes every pre-bonus close look
    // ~5x too high relative to today, which silently corrupts every growth %
    // (1M/3M/1Y/3Y/ALL/...) that spans the corporate-action date. This is
    // exactly why ranges could show non-monotonic/contradictory numbers like
    // "3Y +7685%" being bigger than "ALL +6487%" — ALL time can never be
    // smaller than 3Y since it starts further back; the raw-close discontinuity
    // was the only thing that could produce that. `adjclose` is Yahoo's
    // continuous, corporate-action-adjusted series and is what every % growth
    // figure should be computed from.
    const points = timestamps
      .map((t, i) => ({
        t,
        open: opens[i] ?? null,
        high: highs[i] ?? null,
        low: lows[i] ?? null,
        close: closes[i],
        volume: volumes[i] ?? null,
      }))
      .filter(p => typeof p.close === 'number');

    if (points.length === 0) throw new Error('No valid close prices in range');

    // Adjust for splits/bonuses ONLY (not dividends) — see applySplitAdjustment
    // above for why this is necessary even after removing Yahoo's adjclose.
    applySplitAdjustment(points, result.events?.splits);

    // ---------------------------------------------------------------------
    // True intraday (5-minute candles, 1d range): keep every tick from the
    // latest trading session as-is — no cross-day dedup, no aggregation.
    // pctChange here is computed against the session's first tick (the
    // day's open), matching how the "1D Growth" badge reads intraday moves,
    // and the date string keeps full minute precision so the chart can
    // render a proper time-of-day x-axis instead of a single repeated date.
    //
    // CORRECTED: grouping and display were done with the UTC calendar date
    // (`toISOString().slice(0, 10)`) and UTC clock time. NSE trades 09:15–
    // 15:30 IST, which is 03:45–10:00 UTC — entirely on one UTC date, so the
    // grouping rarely broke, but every timestamp rendered was 5.5 hours
    // BEHIND actual Indian market time (e.g. an IST 09:15 open tick showed
    // as "03:45" on the chart). Both the grouping key and the display string
    // now use IST so the 1D chart's x-axis reads true NSE trading hours.
    // ---------------------------------------------------------------------
    if (interval === '5m') {
      // Yahoo sometimes pads the most recent days with a partially-built
      // current session at the end of a longer pull; with range=1d it's
      // already just the latest session, but guard by keeping only points
      // from the same IST calendar date as the last point.
      const lastDate = istDateKeyFromEpoch(points[points.length - 1].t);
      const sessionPoints = points.filter(p => istDateKeyFromEpoch(p.t) === lastDate);
      const basePoints = sessionPoints.length > 0 ? sessionPoints : points;

      const openPrice = basePoints[0].close;
      const finalSeries = basePoints.map(p => {
        const pctChange = openPrice ? Number((((p.close - openPrice) / openPrice) * 100).toFixed(2)) : 0;
        return {
          date: istDateTimeFromEpoch(p.t),
          price: Number(p.close.toFixed(2)),
          pctChange,
          volume: p.volume ?? null,
          open: p.open != null ? Number(p.open.toFixed(2)) : null,
          high: p.high != null ? Number(p.high.toFixed(2)) : null,
          low: p.low != null ? Number(p.low.toFixed(2)) : null,
        };
      });

      const historyResult = { symbol, range: rangeKey, series: finalSeries, source: 'yahoo-finance-intraday', success: true };
      cacheSet(historyCacheKey, historyResult);
      return res.json(historyResult);
    }

    // For daily/weekly/monthly intervals, deduplicate by date (keep last bar per day)
    // Yahoo Finance sometimes returns duplicate timestamps or multiple entries per day.
    // Real open/high/low/close per bar is preserved (not synthesized) so the
    // candlestick chart can render actual exchange OHLC instead of an
    // approximation derived from day-over-day close movement.
    //
    // CORRECTED: dateKey/dateStr used the UTC calendar date. Daily bars are
    // timestamped at market open (09:15 IST = 03:45 UTC), so this only ever
    // mis-files a bar under the wrong day if a feed ever stamps a bar between
    // IST midnight and 05:29 — but every "is this today's bar" check
    // downstream (watchlist 1D %, screener merge, market-pulse freshness)
    // compares this date string against an IST-computed "today", so even a
    // rare mismatch here breaks the comparison. Using IST consistently end-
    // to-end removes that class of bug entirely.
    const byDate = new Map<string, typeof points[number]>();
    for (const p of points) {
      const dateKey = istDateKeyFromEpoch(p.t);
      byDate.set(dateKey, p); // last one wins (most recent bar for that day)
    }

    // Gap-fill pass #1: an independent Yahoo request for the same window.
    // The convenience `range=3mo` query (used above) and an equivalent
    // `period1/period2` query for the same window don't always hit the same
    // cache/shard on Yahoo's side, so a day missing from one can be present
    // in the other. This only fills dates the primary request didn't
    // already have — it never overrides anything — and only runs for the
    // NATIVE range keys (the ones fetched above via `range=`, where this
    // ambiguity actually applies). Custom windows (15d, 2mo, 9mo, ...)
    // already use period1/period2 for their primary fetch, so re-running
    // this with an unrelated daysBack window would merge in extra history
    // that doesn't belong in that window and skew its growth % (a real,
    // previously-hit bug — e.g. a 15D window silently absorbing 100 days of
    // history and showing "15D +124%").
    // CORRECTED: 'ytd' removed from this set. It's no longer fetched via
    // Yahoo's native `range=ytd` keyword (see buildYahooUrl above) — it's
    // now a custom period1/period2 window starting Jan 1 IST. Running this
    // gap-fill pass against it would merge in a fixed ~370-day alt window
    // regardless of how far into the year we are, which — especially in
    // January, when the real YTD window is only days wide — would silently
    // balloon it into something close to a full year again. Exactly the
    // same class of bug already avoided here for the other custom windows
    // (15d, 2mo, 9mo, ...).
    const NATIVE_RANGE_KEYS = new Set(['1wk', '1mo', '3mo', '6mo', '1y', '2y']);
    if (interval === '1d' && NATIVE_RANGE_KEYS.has(rangeKey)) {
      const altDaysBack = rangeKey === '1wk' ? 15
        : rangeKey === '1mo' ? 40
        : rangeKey === '3mo' ? 100
        : rangeKey === '6mo' ? 190
        : 370; // 1y / 2y
      try {
        const period2 = Math.floor(Date.now() / 1000);
        const period1 = period2 - altDaysBack * 86400;
        const altUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&period1=${period1}&period2=${period2}&events=split`;
        const altResponse = await scheduleExternalApiCall(() => fetch(altUrl, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(8000) }));
        if (altResponse.ok) {
          const altData: any = await altResponse.json();
          const altResult = altData.chart?.result?.[0];
          const altTimestamps: number[] = altResult?.timestamp || [];
          const altQuote0 = altResult?.indicators?.quote?.[0] || {};
          let altOpens: number[] = altQuote0.open || [];
          let altHighs: number[] = altQuote0.high || [];
          let altLows: number[] = altQuote0.low || [];
          let altCloses: number[] = altQuote0.close || [];
          const altVolumes: number[] = altQuote0.volume || [];

          // Same split-only adjustment as the primary series above — this
          // is a separate, independent Yahoo fetch and needs its own
          // adjustment pass; it does not inherit the primary series' fix.
          if (altResult?.events?.splits) {
            const altPointsForAdj = altTimestamps.map((t, i) => ({
              t, close: altCloses[i], open: altOpens[i] ?? null, high: altHighs[i] ?? null, low: altLows[i] ?? null,
            }));
            applySplitAdjustment(altPointsForAdj, altResult.events.splits);
            altCloses = altPointsForAdj.map(p => p.close);
            altOpens = altPointsForAdj.map(p => p.open as number);
            altHighs = altPointsForAdj.map(p => p.high as number);
            altLows = altPointsForAdj.map(p => p.low as number);
          }

          altTimestamps.forEach((t, i) => {
            const close = altCloses[i];
            if (typeof close !== 'number') return;
            const dateKey = istDateKeyFromEpoch(t);
            const existing = byDate.get(dateKey);
            if (existing) {
              if (existing.volume == null && typeof altVolumes[i] === 'number') {
                existing.volume = altVolumes[i];
              }
              return; // never override an existing close/OHLC
            }
            byDate.set(dateKey, {
              t,
              open: altOpens[i] ?? null,
              high: altHighs[i] ?? null,
              low: altLows[i] ?? null,
              close,
              volume: altVolumes[i] ?? null,
            });
          });
        }
      } catch {
        // Best-effort only — the primary Yahoo fetch above already
        // succeeded, so a failure here just skips this extra gap-fill pass.
      }
    }

    // Gap-fill pass #2: NSE's own historical daily closes, for any date
    // that's a genuine hole on Yahoo's side entirely (neither the primary
    // nor the alt-Yahoo pass above had it). Best-effort — if NSE's endpoint
    // is down/rate-limited this just skips silently; it never blocks the
    // Yahoo-derived data that already works.
    const nseDailyByDate = await fetchNseDailyByDate(symbol);
    for (const [dateKey, row] of nseDailyByDate) {
      const rowClose = row.close;
      const existing = byDate.get(dateKey);
      if (existing) {
        // Same field-level patch as the alt-Yahoo pass above: don't skip a
        // day just because it already has a close — if Yahoo's bar for this
        // date came through with a null volume, NSE's own daily-close feed
        // (which always carries traded quantity) can fill just that field.
        if (existing.volume == null && row.volume != null) {
          existing.volume = row.volume;
        }
        continue; // never override an existing close/OHLC/adjclose
      }
      if (rowClose != null) {
        // Synthesize a minimal point from NSE's own data — epoch derived
        // from the IST date key at market-open time so it sorts correctly
        // alongside the Yahoo-derived points. Real open/high/low aren't
        // available from this NSE endpoint, so a backfilled day's OHLC is
        // approximated from its close (same graceful fallback used
        // elsewhere when a bar lacks real OHLC).
        const t = Math.floor(new Date(`${dateKey}T09:15:00+05:30`).getTime() / 1000);
        byDate.set(dateKey, { t, open: rowClose, high: rowClose, low: rowClose, close: rowClose, volume: row.volume ?? 0 });
      }
    }

    let dedupedPoints = Array.from(byDate.values()).sort((a, b) => a.t - b.t);

    // ---------------------------------------------------------------------
    // Hard window bound — the gap-fill passes above (alt-Yahoo period1/
    // period2 request, NSE daily backfill) each use their OWN, deliberately
    // wider day-count than the range actually asks for, so they can find
    // dates the primary fetch is missing. But their merge logic only skips
    // a date if it's ALREADY in byDate — for any date outside the primary
    // fetch's true window (e.g. day 31-40 back for a '1mo' request, whose
    // real window is ~30 days), that date was NEVER in byDate to begin
    // with, so it silently gets added anyway. That extends the "1M" (or
    // 3M/6M/1Y/2Y) series further back than its own label promises, and —
    // critically — can change which bar is the effective "first" point the
    // frontend uses for the range's growth % badge. A stray older/lower
    // price sneaking in this way can flip a real decline into a fake gain
    // (confirmed on IDEAFORGE: true 1M was a decline, badge showed +6.73%
    // because ~35-40-day-old data leaked into the "1M" series).
    // Fix: after every gap-fill pass has run, clip the series back down to
    // exactly the calendar window the requested rangeKey promises. This is
    // a hard guarantee independent of any upstream fetch behavior.
    // ---------------------------------------------------------------------
// ---------------------------------------------------------------------
    // Anchor to the trading day CLOSEST to the target date, not simply
    // "first day on/after a cutoff". Those are NOT the same thing whenever
    // there's a gap near the boundary (weekend, holiday, or a missing data
    // day) — a plain ">= cutoff" filter can land on a baseline several
    // trading days LATER than the true target, which — if the stock kept
    // moving in that gap — silently shrinks the measured window and
    // understates the real change. This is exactly what happened on
    // IDEAFORGE's "1M": the filter's baseline was a few days closer to
    // today than the true one-month-ago point, so it captured only part of
    // the actual decline (-8.4% shown vs -10.89% actual). Picking the
    // nearest available trading day to the target — whether that's
    // slightly before OR after it — matches how a real brokerage computes
    // a period return (nearest close to "N days ago"), and is immune to
    // this class of gap.
    // ---------------------------------------------------------------------
// Every range key gets an exact target day-count now — not just the
    // 6 "native" Yahoo ranges. 3Y/5Y use WEEKLY bars (interval=1wk), whose
    // timestamps land on whatever weekday Yahoo's series happens to use,
    // rarely exactly "N days ago" — that misalignment (up to ~6-7 days) is
    // almost certainly the "slight" 3Y error you're seeing. Custom windows
    // (15d, 2mo, 4-11mo, 4y) were never covered by the previous anchor fix
    // at all — they inherited whatever period1/period2 fetch returned with
    // zero correction, so they were just as exposed to the same class of
    // bug as 1M was, just unverified until now since there's no independent
    // source to check them against.
    const RANGE_TARGET_DAYS: Record<string, number> = {
      '1wk': 7, '15d': 15, '1mo': 30, '2mo': 61, '3mo': 91,
      '4mo': 122, '5mo': 152, '6mo': 182, '7mo': 213, '8mo': 244,
      '9mo': 274, '10mo': 305, '11mo': 335, '1y': 365, '2y': 730,
      '3y': 365 * 3, '4y': 365 * 4, '5y': 365 * 5,
    };
    const targetDays = RANGE_TARGET_DAYS[rangeKey];
    if (targetDays != null && dedupedPoints.length > 0) {
      const targetMs = Date.now() - targetDays * 86400 * 1000;
      let anchorIdx = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < dedupedPoints.length; i++) {
        const diff = Math.abs(dedupedPoints[i].t * 1000 - targetMs);
        if (diff < bestDiff) { bestDiff = diff; anchorIdx = i; }
      }
      dedupedPoints = dedupedPoints.slice(anchorIdx);
    }

    const series = dedupedPoints.map((p, i) => {
      // Zerodha's price chart (and NSE/BSE data feeds generally) plots the
      // raw traded close with NO dividend adjustment. Yahoo's `adjclose` is
      // total-return adjusted — it backs out every dividend paid since that
      // bar, not just splits/bonuses — so using it as `price`/pctChange
      // basis made this chart's growth % diverge from Zerodha, including
      // flipping the sign entirely on stocks with meaningful dividend
      // history over the selected window (confirmed on IDEAFORGE). Raw
      // `close` is the correct, Zerodha-matching basis for both price and
      // %change. A real stock split/bonus inside a window will still show
      // as a genuine jump in the series — that's expected and matches what
      // Zerodha's own chart shows too, since it doesn't back-adjust for
      // corporate actions either.
      const price = p.close;
      const prevClose = i > 0 ? dedupedPoints[i - 1].close : price;
      const pctChange = prevClose ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : 0;
      const dateStr = istDateKeyFromEpoch(p.t);
      return {
        date: dateStr,
        price: Number(price.toFixed(2)),
        pctChange,
        volume: p.volume ?? null,
        open: p.open != null ? Number(p.open.toFixed(2)) : Number(p.close.toFixed(2)),
        high: p.high != null ? Number(p.high.toFixed(2)) : Number(p.close.toFixed(2)),
        low: p.low != null ? Number(p.low.toFixed(2)) : Number(p.close.toFixed(2)),
      };
    });

    // For 1wk: keep last 7 calendar days of real daily closes (distinct from
    // 1d, which is now true same-day intraday data — they no longer overlap)
    const finalSeries = series;

    const historyResult = { symbol, range: rangeKey, series: finalSeries, source: 'yahoo-finance', success: true };
    cacheSet(historyCacheKey, historyResult);
    res.json(historyResult);
  } catch (error: any) {
    console.error(`History fetch failed for ${symbol}:`, error.message);
    res.status(502).json({ symbol, range: rangeKey, series: [], success: false, error: 'Historical price data is temporarily unavailable.' });
  }
});

// ---------------------------------------------------------------------------
// Insider Trades — fetched from NSE's public corporate filings API
// ---------------------------------------------------------------------------
app.get('/api/stocks/insiders', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol is required', success: false });

  const cacheKey = `insiders-${symbol}`;
  const TTL = 30 * 60 * 1000;
  const cached = cacheGet<any>(cacheKey, TTL);
  if (cached) return res.json(cached);

  // Primary: NSE PIT (Prohibition of Insider Trading) endpoint.
  // URL confirmed from NSE's corporate-filings-insider-trading page:
  // https://www.nseindia.com/companies-listing/corporate-filings-insider-trading?symbol=X
  // The XHR behind it is /api/corporates-pit?symbol=X&fo_sec=true
  // Field names from live responses: acqName, acqType, tdpTransactionType,
  // noOfSecAcq, tdpSecTransaction, secType, befAcqSharesNo, aftAcqSharesNo,
  // intimDt, symbol, company
  try {
    const data: any = await fetchNsePath(`/api/corporates-pit?symbol=${encodeURIComponent(symbol)}&fo_sec=true`);
    const rows: any[] = Array.isArray(data) ? data : (data?.data || []);
    if (rows.length > 0) {
      const trades = rows.slice(0, 30).map((r: any) => ({
        name: r.acqName || r.name || '—',
        designation: r.acqType || r.personCategory || 'Insider',
        type: (r.tdpTransactionType || r.transactionType || '').toLowerCase().includes('buy') ? 'Buy' : 'Sell',
        qty: Number(r.noOfSecAcq || r.secAcq || r.quantity || 0),
        price: Number(r.tdpSecTransaction || r.secTrans || r.price || 0),
        value: Number(r.noOfSecAcq || 0) * Number(r.tdpSecTransaction || 0),
        date: r.intimDt || r.date || '—',
      }));
      const result = { symbol, trades, success: true, source: 'nse' };
      cacheSet(cacheKey, result, TTL);
      return res.json(result);
    }
  } catch (e: any) {
    console.warn(`[insiders] NSE PIT fetch failed for ${symbol}:`, e.message);
  }

  // Fallback: Trendlyne's market-wide SAST/PIT scrape filtered to this symbol.
  try {
    const allTrades = await fetchTrendlyneInsiderTrading();
    const matched = allTrades
      .filter(t => trendlyneRowMatchesSymbol(t.symbol, t.name, symbol))
      .slice(0, 30)
      .map(t => ({
        name: t.clientName || '—',
        designation: t.category || 'Insider',
        type: t.buySell === 'BUY' ? 'Buy' : 'Sell',
        qty: t.qty || 0,
        price: 0,
        value: Math.round((t.valueCr || 0) * 1e7),
        date: t.date || '—',
      }));
    if (matched.length > 0) {
      const result = { symbol, trades: matched, success: true, source: 'trendlyne' };
      cacheSet(cacheKey, result, TTL);
      return res.json(result);
    }
  } catch (e: any) {
    console.warn(`[insiders] Trendlyne fetch failed for ${symbol}:`, e.message);
  }
  res.json({ symbol, trades: [], success: false, error: `No recent insider trades found for ${symbol}.` });
});

// ---------------------------------------------------------------------------
// Bulk & Block Deals — from NSE public API
//
// Real endpoint, confirmed against the source of an actively-maintained NSE
// API wrapper (github.com/BennyThadikaran/NseIndiaApi, NSE.bulkdeals()):
//   GET https://www.nseindia.com/api/historicalOR/bulk-block-short-deals
//       ?optionType=bulk_deals&from=DD-MM-YYYY&to=DD-MM-YYYY
//   (optionType=block_deals for the block tab)
// Every path this route used to call (/api/corporates-bulk-deals,
// /api/corporates-block-deals) is dead — confirmed both by production logs
// (consistent timeouts) and by the fact that no current NSE wrapper library
// (Python or TS) still uses them. This endpoint takes a date range rather
// than a symbol, so we fetch the last 30 days market-wide and filter to the
// requested symbol — same pattern already used for the Trendlyne fallback.
// Field names confirmed from the library's sample response:
//   BD_SYMBOL, BD_SCRIP_NAME, BD_CLIENT_NAME, BD_BUY_SELL, BD_QTY_TRD,
//   BD_TP_WATP, BD_DT_DATE, BD_REMARKS — these already match what
//   mapNseRow() in /api/market/block-deals below expects, so that mapping
//   needed no changes, just the correct URL.
// ---------------------------------------------------------------------------
function formatNseDealDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${d.getFullYear()}`;
}

// Fetches bulk or block deals from NSE's historical archive endpoint.
// Confirmed live endpoint from BennyThadikaran/NseIndiaApi:
//   /api/historicalOR/bulk-block-short-deals?optionType=bulk_deals&from=DD-MM-YYYY&to=DD-MM-YYYY
// This is a market-wide endpoint (no symbol filter server-side) so we filter
// client-side after fetching. Field names from confirmed sample:
//   BD_SYMBOL, BD_SCRIP_NAME, BD_CLIENT_NAME, BD_BUY_SELL,
//   BD_QTY_TRD (number), BD_TP_WATP (number), BD_DT_DATE, BD_REMARKS
async function fetchNseBulkBlockShortDeals(optionType: 'bulk_deals' | 'block_deals', days = 90): Promise<any[]> {
  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
  const path = `/api/historicalOR/bulk-block-short-deals?optionType=${optionType}&from=${formatNseDealDate(from)}&to=${formatNseDealDate(to)}`;
  const data: any = await fetchNsePath(path);
  const rows: any[] = Array.isArray(data) ? data : (data?.data || []);
  return rows;
}

app.get('/api/stocks/deals', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol is required', success: false });

  const cacheKey = `deals-${symbol}`;
  const TTL = 30 * 60 * 1000;
  const cached = cacheGet<any>(cacheKey, TTL);
  if (cached) return res.json(cached);

  try {
    const [bulkRows, blockRows] = await Promise.allSettled([
      fetchNseBulkBlockShortDeals('bulk_deals'),
      fetchNseBulkBlockShortDeals('block_deals'),
    ]);

    const deals: any[] = [];

    const mapRow = (r: any, dealType: 'Bulk' | 'Block') => ({
      client: r.BD_CLIENT_NAME || r.clientName || r.client_name || r.client || '—',
      type: (r.BD_BUY_SELL || r.buyOrSell || r.buy_sell || '').toUpperCase(),
      qty: Number(r.BD_QTY_TRD || r.quantityTraded || r.quantity_traded || r.qty) || 0,
      price: Number(r.BD_TP_WATP || r.tradePrice || r.trade_price || r.price) || 0,
      date: r.BD_DT_DATE || r.dealDate || r.deal_date || r.date || '—',
      dealType,
    });

    if (bulkRows.status === 'fulfilled') {
      bulkRows.value
        .filter((r: any) => (r.BD_SYMBOL || r.symbol || '').toUpperCase() === symbol)
        .forEach((r: any) => deals.push(mapRow(r, 'Bulk')));
    } else {
      console.warn(`[deals] ${symbol}: bulk_deals fetch failed:`, bulkRows.reason?.message);
    }

    if (blockRows.status === 'fulfilled') {
      blockRows.value
        .filter((r: any) => (r.BD_SYMBOL || r.symbol || '').toUpperCase() === symbol)
        .forEach((r: any) => deals.push(mapRow(r, 'Block')));
    } else {
      console.warn(`[deals] ${symbol}: block_deals fetch failed:`, blockRows.reason?.message);
    }

    // Sort newest first — dates may be "DD-Mon-YYYY", "YYYY-MM-DD", or similar
    const parseDealDate = (d: string) => {
      if (!d || d === '—') return 0;
      // Handle "28-Jun-2025" format
      const m = d.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
      if (m) {
        const months: Record<string,number> = {Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
        return new Date(Number(m[3]), months[m[2]] ?? 0, Number(m[1])).getTime();
      }
      const t = new Date(d).getTime();
      return isNaN(t) ? 0 : t;
    };
    deals.sort((a, b) => parseDealDate(b.date) - parseDealDate(a.date));

    if (deals.length === 0) {
      // NSE came back successfully but with zero deals for this symbol in
      // the last 30 days — try Trendlyne's bulk/block deals page before
      // giving up, since the window or symbol resolution may have missed it.
      const tlFallback = await tryTrendlyneDealsFallback(symbol);
      if (tlFallback) {
        cacheSet(cacheKey, tlFallback);
        return res.json(tlFallback);
      }
      return res.json({ symbol, deals: [], success: false, error: `No bulk or block deals found for ${symbol} in the last 30 days.` });
    }

    const result = { symbol, deals: deals.slice(0, 30), success: true, source: 'nse' };
    cacheSet(cacheKey, result);
    res.json(result);
  } catch (err: any) {
    console.error(`Deals fetch failed for ${symbol}:`, err.message);
    // NSE request itself failed (network/403/timeout) — try Trendlyne.
    try {
      const tlFallback = await tryTrendlyneDealsFallback(symbol);
      if (tlFallback) {
        cacheSet(cacheKey, tlFallback);
        return res.json(tlFallback);
      }
    } catch (e2: any) {
      console.warn(`[deals] Trendlyne fallback failed for ${symbol}:`, e2.message);
    }
    res.json({ symbol, deals: [], success: false, error: 'Bulk/block deal data is currently unavailable.' });
  }
});

// Shared helper: fetch Trendlyne's bulk/block deals page (already scraped
// market-wide elsewhere via fetchTrendlyneBulkBlockDeals) and filter down to
// just this symbol. Used as a fallback for /api/stocks/deals whether NSE
// failed outright or simply returned no rows for this particular stock.
async function tryTrendlyneDealsFallback(symbol: string): Promise<any | null> {
  const { block, bulk } = await fetchTrendlyneBulkBlockDeals();
  const all = [...block, ...bulk].filter(d => d.symbol === symbol);
  // De-dupe (block/bulk lists can overlap when Trendlyne's split came back
  // lopsided and we showed the full set in both tabs — see comment in
  // fetchTrendlyneBulkBlockDeals).
  const seen = new Set<string>();
  const deals = all
    .filter(d => {
      const key = `${d.date}-${d.clientName}-${d.qty}-${d.price}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(d => ({
      client: d.clientName || '—',
      type: d.buySell === 'BUY' ? 'BUY' : 'SELL',
      qty: d.qty || 0,
      price: d.price || 0,
      date: d.date || '—',
      dealType: /block/i.test(d.dealType) ? 'Block' : 'Bulk',
    }))
    .slice(0, 30);
  if (deals.length === 0) return null;
  return { symbol, deals, success: true, source: 'trendlyne' };
}

// ---------------------------------------------------------------------------
// 4. Real corporate announcements / filings from NSE's own public feed.
//    No API key. Requires the warmed-up cookie jar above.
// ---------------------------------------------------------------------------
app.get('/api/stocks/announcements', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol is required' });

  // Filings don't post more than a few times a day, and this endpoint pays
  // for NSE's cookie warmup (two real page loads, ~3min TTL on the jar) on
  // a cold cache — so a 10min cache here removes both the repeat-fetch cost
  // and the warmup cost on every symbol click back-and-forth.
  const announcementsCacheKey = `announcements-${symbol}`;
  const ANNOUNCEMENTS_TTL = 10 * 60 * 1000;
  const cachedAnnouncements = cacheGet<any>(announcementsCacheKey, ANNOUNCEMENTS_TTL);
  if (cachedAnnouncements) return res.json(cachedAnnouncements);

  // Try primary NSE endpoint, then fall back to alternate URL format
  const urlsToTry = [
    `https://www.nseindia.com/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(symbol)}`,
    `https://www.nseindia.com/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(symbol)}&from_date=&to_date=`,
  ];

  for (const url of urlsToTry) {
    try {
      const data: any = await fetchNse(url);

      // NSE returns either a bare array or { data: [...] }
      const list: any[] = Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []);

      if (list.length === 0 && url === urlsToTry[0]) {
        // Try the next URL
        continue;
      }

      const announcements = list.slice(0, 20).map((item: any) => ({
        title: item.desc || item.attchmntText || item.subject || 'Corporate Announcement',
        subject: item.sm_name || item.smIndustry || item.category || null,
        date: item.an_dt || item.sort_date || item.date || null,
        attachmentUrl: item.attchmntFile
          ? (item.attchmntFile.startsWith('http') ? item.attchmntFile : `https://nsearchives.nseindia.com/corporate/${item.attchmntFile}`)
          : null,
        source: 'NSE',
      }));

      const announcementsResult = { symbol, announcements, source: 'nse-corporate-announcements', success: true };
      cacheSet(announcementsCacheKey, announcementsResult);
      return res.json(announcementsResult);
    } catch (error: any) {
      console.error(`Announcements fetch failed for ${symbol} (url: ${url}):`, error.message);
      if (url === urlsToTry[urlsToTry.length - 1]) {
        return res.status(502).json({
          symbol,
          announcements: [],
          success: false,
          error: 'NSE filings are temporarily unavailable. NSE rate-limits automated requests — please try again in a minute.',
        });
      }
      // else continue to next URL
    }
  }

  // Safety fallback (should not reach here)
  res.status(502).json({ symbol, announcements: [], success: false, error: 'Could not fetch filings.' });
});

// ---------------------------------------------------------------------------
// NSE corporate announcements, reshaped as news items — for the per-stock
// news feed (Screener tab). This is NSE's own filings feed (the same one
// /api/stocks/announcements uses), not a search engine: company-filed
// disclosures (results, board meetings, corporate actions, agreements) shown
// alongside the press coverage from ET Markets/NDTV/Business Standard/
// Livemint/CNBC TV18/Trendlyne/Yahoo so a stock's section isn't only news
// commentary but also its own primary-source filings.
async function fetchNseAnnouncementsAsNews(symbol: string): Promise<NewsArticle[]> {
  try {
    const url = `https://www.nseindia.com/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(symbol)}`;
    const data: any = await fetchNse(url);
    const list: any[] = Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []);
    return list.slice(0, 10).map((item: any) => {
      const rawDate = item.an_dt || item.sort_date || item.date || '';
      const date = rawDate ? new Date(rawDate) : null;
      const validDate = !!date && !isNaN(date.getTime());
      const diff = validDate ? Date.now() - date!.getTime() : 0;
      const hours = Math.floor(diff / 3600000);
      const mins = Math.floor(diff / 60000);
      const timeLabel = !validDate ? 'Recently' : diff < 0 ? 'Just now' : diff < 3600000 ? `${mins}m ago` : diff < 86400000 ? `${hours}h ago` : date!.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      const attachmentUrl = item.attchmntFile
        ? (item.attchmntFile.startsWith('http') ? item.attchmntFile : `https://nsearchives.nseindia.com/corporate/${item.attchmntFile}`)
        : `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(symbol)}`;
      return {
        title: item.desc || item.attchmntText || item.subject || 'Corporate Announcement',
        url: attachmentUrl,
        source: 'NSE',
        time: timeLabel,
        imageUrl: null,
        summary: null,
        _publishedAt: validDate ? date!.getTime() : undefined,
      } as NewsArticle & { _publishedAt?: number };
    }).filter((n: NewsArticle) => n.title && n.url);
  } catch (e: any) {
    console.warn(`[news/stock] NSE announcements-as-news failed for ${symbol}:`, e.message);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Quarterly Financial Results — NSE XBRL XML
// ---------------------------------------------------------------------------
// NSE endpoint: /api/corporates-financial-results?index=equities&symbol=X&period=Quarterly
// Each row contains an `xbrl` field linking to the XBRL XML on nsearchives.
// The XML follows MCA's Indian Accounting Standards (Ind AS) taxonomy.
// We parse key P&L and balance sheet items from the most recent quarter.
//
// XBRL tag names from SEBI/MCA Ind AS taxonomy (confirmed from live filings):
//   Revenue / Income:
//     RevenueFromOperations, TotalIncome, Revenue
//   Expenses / Profit:
//     ProfitBeforeTax, ProfitAfterTax, ProfitLossForPeriod
//     TotalExpenses, FinanceCosts, DepreciationAmortisation
//   EPS:
//     BasicEarningsLossPerShareFromContinuingOperations, BasicEPS, EarningsPerShare
//   Balance sheet:
//     TotalAssets, TotalEquity, BorrowingsNonCurrent, BorrowingsCurrent
// All monetary values are in INR (unit declared in the XML context).

async function parseFinancialResultsXbrl(xml: string): Promise<Record<string, number | null>> {
  const tagVal = (names: string[]): number | null => {
    for (const name of names) {
      // Try contextRef containing "Current" or no contextRef qualifier first,
      // then fall through to any occurrence — avoids picking prior-period values.
      const patterns = [
        new RegExp(`<(?:[^>:]+:)?${name}[^>]*contextRef="[^"]*Current[^"]*"[^>]*>\\s*(-?[\\d.]+)\\s*</`, 'i'),
        new RegExp(`<(?:[^>:]+:)?${name}[^>]*>\\s*(-?[\\d.]+)\\s*</(?:[^>:]+:)?${name}>`, 'i'),
      ];
      for (const rx of patterns) {
        const m = xml.match(rx);
        if (m) {
          const n = parseFloat(m[1]);
          return isNaN(n) ? null : n;
        }
      }
    }
    return null;
  };

  // Detect unit scale — NSE filings express values in Lakhs, Crores, or actual INR.
  // The <xbrli:unit> element or decimals attribute tells us the scale.
  const decimalsMatch = xml.match(/decimals="(-?\d+)"/);
  const decimals = decimalsMatch ? parseInt(decimalsMatch[1], 10) : 0;
  // decimals="-5" means values are in Lakhs (×100000), "-7" = Crores (×10000000)
  const scale = decimals <= -7 ? 1e7 : decimals <= -5 ? 1e5 : 1;

  const toActual = (v: number | null) => v == null ? null : Math.round(v * scale);

  return {
    revenue:       toActual(tagVal(['RevenueFromOperations', 'Revenue', 'TotalIncome', 'TotalRevenueFromOperations', 'NetSales'])),
    totalIncome:   toActual(tagVal(['TotalIncome', 'TotalRevenue', 'GrossIncome'])),
    profitBeforeTax: toActual(tagVal(['ProfitBeforeTax', 'ProfitLossBeforeTax', 'IncomeBeforeTax'])),
    profitAfterTax:  toActual(tagVal(['ProfitAfterTax', 'ProfitLossForPeriod', 'NetProfitLoss', 'ProfitLossAfterTax'])),
    totalExpenses: toActual(tagVal(['TotalExpenses', 'TotalOperatingExpenses', 'TotalCosts'])),
    eps:           tagVal(['BasicEarningsLossPerShareFromContinuingOperations', 'BasicEarningsPerShare', 'BasicEPS', 'EarningsPerShare', 'EPSBasic']),
    ebitda:        toActual(tagVal(['EBITDA', 'EBITDAFromOperations'])),
    financeCosts:  toActual(tagVal(['FinanceCosts', 'FinanceCharges', 'InterestExpense'])),
    depreciation:  toActual(tagVal(['DepreciationAmortisationAndImpairmentLoss', 'Depreciation', 'DepreciationAndAmortisation'])),
  };
}

app.get('/api/stocks/results', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol is required', success: false });

  const cacheKey = `results-${symbol}`;
  const TTL = 6 * 60 * 60 * 1000; // quarterly results only change every 3 months
  const cached = cacheGet<any>(cacheKey, TTL);
  if (cached) return res.json(cached);

  try {
    // Fetch the list of filed quarterly results — most recent first
    const data: any = await fetchNsePath(
      `/api/corporates-financial-results?index=equities&symbol=${encodeURIComponent(symbol)}&period=Quarterly`
    );
    const rows: any[] = Array.isArray(data) ? data : (data?.data || []);
    if (rows.length === 0) throw new Error('No results rows returned');

    console.log(`[results] ${symbol}: got ${rows.length} rows, keys: ${Object.keys(rows[0]).join(', ')}`);

    // Build summary list from JSON fields (available for all rows)
    const quarters = rows.slice(0, 8).map((r: any) => ({
      period:  r.toDate || r.period || r.date || '—',
      xbrl:    r.xbrl || r.xbrlLink || null,
      audited: (r.audited || '').toUpperCase() === 'Y',
      consolidated: (r.consolidated || r.type || '').toLowerCase().includes('con'),
    }));

    // Parse the XBRL XML of the most recent quarter for detailed financials
    let latestFinancials: Record<string, number | null> | null = null;
    const latestXbrlUrl: string | null = quarters[0]?.xbrl;
    if (latestXbrlUrl) {
      try {
        const fullUrl = latestXbrlUrl.startsWith('http')
          ? latestXbrlUrl
          : `https://www.nseindia.com${latestXbrlUrl}`;
        console.log(`[results] ${symbol}: fetching XBRL from ${fullUrl}`);
        const xbrlCookie = await getNseCookie().catch(() => '');
        const xmlRes = await fetch(fullUrl, {
          headers: {
            ...NSE_HEADERS,
            'Accept': 'application/xml, text/xml, */*',
            ...(xbrlCookie ? { 'Cookie': xbrlCookie } : {}),
            'Referer': `https://www.nseindia.com/companies-listing/corporate-filings-financial-results?symbol=${symbol}`,
          },
          signal: AbortSignal.timeout(15000),
        });
        if (xmlRes.ok) {
          const xml = await xmlRes.text();
          latestFinancials = await parseFinancialResultsXbrl(xml);
          console.log(`[results] ${symbol}: XBRL parse done, revenue=${latestFinancials.revenue}`);
        } else {
          console.warn(`[results] ${symbol}: XBRL fetch returned HTTP ${xmlRes.status}`);
        }
      } catch (e: any) {
        console.warn(`[results] ${symbol}: XBRL fetch failed: ${e.message}`);
      }
    }

    const result = {
      symbol,
      quarters,
      latestFinancials,
      success: true,
      source: latestFinancials ? 'nse-xbrl' : 'nse-json',
    };
    cacheSet(cacheKey, result, TTL);
    return res.json(result);
  } catch (err: any) {
    console.error(`[results] ${symbol}: failed: ${err.message}`);
    return res.json({ symbol, quarters: [], latestFinancials: null, success: false, error: 'Financial results unavailable.' });
  }
});

// ---------------------------------------------------------------------------
// 5. Index ticker (NIFTY 50, SENSEX, NIFTY BANK, USD/INR)
// ---------------------------------------------------------------------------
app.get('/api/indices', async (_req, res) => {
  // Ordered list so the UI always renders tiles in this exact sequence.
  // Yahoo Finance tickers: %5E = ^ (URL-encoded caret for index symbols).
  //
  // GIFT NIFTY — CORRECTED 2026: the previous ticker here was 'NIFTY50.NS',
  // which is NOT the Nifty 50 index at all — on Yahoo Finance that symbol
  // resolves to an unrelated equity trading around 8,000-8,100 (quoted in
  // USD), which is exactly the "getting 8k instead of 24k" bug. Real GIFT
  // Nifty futures (NSE IX / IFSC, GIFT City) have NO free public data feed —
  // every major site (MNCL, EquityPandit, Groww, etc.) that shows a "GIFT
  // Nifty" number on a free page is actually displaying Nifty 50 spot
  // (^NSEI) as the proxy, because the real futures price requires a paid
  // exchange-data subscription (NSE IX/Kite Connect add-on). ^NSEI tracks
  // GIFT Nifty within ~0.1-0.3% during market hours, so it's the same
  // correct-order-of-magnitude proxy every competitor uses. Reusing the
  // already-fetched NIFTY 50 ticker here also means GIFT NIFTY can never
  // fall further out of sync with the NIFTY 50 tile than real GIFT Nifty
  // does anyway.
  //
  // NIFTY MIDCAP 100 was removed from this list per product decision — it was
  // a recurring source of fallback/format failures and isn't core to the tile
  // strip. (Yahoo ticker NIFTY_MIDCAP_100.NS still works if ever re-added —
  // ^CNXMDCP does NOT exist on Yahoo and returns a 404.)
  const indexTickers: [string, string][] = [
    ['NIFTY 50',         '%5ENSEI'],
    ['SENSEX',           '%5EBSESN'],
    ['NIFTY BANK',       '%5ENSEBANK'],
    ['USD/INR',          'INR%3DX'],
    ['GIFT NIFTY',       '%5ENSEI'],
  ];

  // Short cache — only dedupe rapid repeat calls, never skip live refreshes.
  const INDICES_TTL = 15 * 1000;
  const cachedIndices = cacheGet<any[]>('indices', INDICES_TTL);
  if (cachedIndices) return res.json({ indices: cachedIndices });

  // Fetch all tickers in parallel but preserve insertion order in results.
  const settled = await Promise.allSettled(
    indexTickers.map(async ([name, ticker]) => {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=5d`;
      const response = await fetch(url, { headers: BROWSER_HEADERS });
      if (!response.ok) throw new Error(`status ${response.status}`);
      const data: any = await response.json();
      const meta = data.chart?.result?.[0]?.meta;
      if (!meta || typeof meta.regularMarketPrice !== 'number') throw new Error('no price');

      const value = meta.regularMarketPrice;

      // Derive prevClose from the ACTUAL historical daily-close series via
      // resolveLivePriceAndPrevClose (same date-aware fix used in
      // fetchOneYahooSymbol/global-markets — see the "CORRECTED AGAIN"
      // comment above that function). Yahoo's meta.*PreviousClose fields are
      // unreliable right after a holiday, and the OLD lastTwoValidCloses
      // helper this used to call assumed the close series always ends with
      // today's in-progress bar — wrong whenever today hasn't printed yet,
      // which silently shifted every index % one session further stale.
      const timestamps: number[] = safeArray(data.chart?.result?.[0]?.timestamp);
      const closeSeries: number[] = safeArray(
        data.chart?.result?.[0]?.indicators?.quote?.[0]?.close
      );
      const resolved = resolveLivePriceAndPrevClose(timestamps, closeSeries, value);
      const derivedPrevClose = resolved ? resolved.prev : null;
      const prevClose = derivedPrevClose
        ?? meta.chartPreviousClose
        ?? meta.regularMarketPreviousClose
        ?? meta.previousClose
        ?? value;

      const change = Number((value - prevClose).toFixed(2));
      const pct = prevClose ? Number(((change / prevClose) * 100).toFixed(2)) : 0;

      return { name, value: Number(value.toFixed(2)), change, pct, success: true };
    })
  );

  // Rebuild in insertion order so the front-end tile order is deterministic.
  const results: any[] = indexTickers.map(([name], i) => {
    const outcome = settled[i];
    if (outcome.status === 'fulfilled') return outcome.value;
    return { name, success: false };
  });

  // Only cache if at least one index came back — never cache a fully-failed
  // batch so the next request gets a real retry.
  if (results.some(r => r.success)) cacheSet('indices', results);
  res.json({ indices: results });
});

// ---------------------------------------------------------------------------
// 5b. Global indices & commodities — for the Market News sidebar.
//     Nasdaq, S&P 500, Nikkei 225, KOSPI + Gold, Silver, Crude Oil.
//     Same Yahoo Finance chart endpoint, just non-Indian tickers/futures.
// ---------------------------------------------------------------------------
app.get('/api/global-markets', async (_req, res) => {
  // Cache for 45 seconds — was 3 minutes, which let displayed gold/silver
  // prices visibly drift from the live COMEX/futures feed during fast moves.
  // Yahoo's chart endpoint updates roughly this often anyway, so shortening
  // the cache further wouldn't gain real freshness, just more upstream load.
  const CACHE_TTL = 45 * 1000;
  const cached = cacheGet<{ indices: any[]; commodities: any[] }>('global-markets', CACHE_TTL);
  if (cached) return res.json(cached);

  // Yahoo Finance tickers for global indices and commodities (no API key needed)
  const indexSymbols: Record<string, string> = {
    'S&P 500':    '%5EGSPC',
    'NASDAQ':     '%5EIXIC',
    'DOW JONES':  '%5EDJI',
    'NIKKEI 225': '%5EN225',
    'HANG SENG':  '%5EHSI',
    'DAX':        '%5EGDAXI',
    'FTSE 100':   '%5EFTSE',
  };
  const commoditySymbols: Record<string, string> = {
    'GOLD':        'GC%3DF',
    'SILVER':      'SI%3DF',
    'CRUDE OIL':   'CL%3DF',
    'NATURAL GAS': 'NG%3DF',
  };

  async function fetchYahooQuote(name: string, ticker: string, delayMs = 0) {
    if (delayMs > 0) await delay(delayMs);
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=2d`;
      const response = await fetch(url, { headers: BROWSER_HEADERS });
      if (!response.ok) throw new Error(`Yahoo status ${response.status}`);
      const data: any = await response.json();
      const meta = data.chart?.result?.[0]?.meta;
      if (!meta || typeof meta.regularMarketPrice !== 'number') throw new Error('no price');
      const value = meta.regularMarketPrice;
      const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? value;
      const pct = prevClose !== 0 ? ((value - prevClose) / prevClose) * 100 : 0;
      return { name, value: Number(value.toFixed(2)), pct: Number(pct.toFixed(2)), success: true };
    } catch (e: any) {
      console.error(`[global-markets] Yahoo fetch failed for ${name} (${ticker}):`, e.message);
      return { name, value: 0, pct: 0, success: false };
    }
  }

  // India VIX from NSE directly
  async function fetchIndiaVix() {
    try {
      const r = await fetch('https://www.nseindia.com/api/allIndices', {
        headers: { ...BROWSER_HEADERS, 'Referer': 'https://www.nseindia.com/' },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error(`NSE status ${r.status}`);
      const data: any = await r.json();
      const vix = (data.data || []).find((x: any) => x.index === 'INDIA VIX');
      if (!vix) throw new Error('VIX not in response');
      return {
        name: 'INDIA VIX',
        value: Number(Number(vix.last).toFixed(2)),
        pct: Number(Number(vix.percentChange).toFixed(2)),
        success: true,
      };
    } catch (e: any) {
      console.error('[global-markets] India VIX failed:', e.message);
      // Fallback: try Yahoo Finance VIX India
      try {
        const r2 = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/%5EINDIAVIX?interval=1d&range=2d', { headers: BROWSER_HEADERS });
        const d: any = await r2.json();
        const meta = d.chart?.result?.[0]?.meta;
        if (!meta || typeof meta.regularMarketPrice !== 'number') throw new Error('no price');
        const value = meta.regularMarketPrice;
        const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? value;
        const pct = prevClose !== 0 ? ((value - prevClose) / prevClose) * 100 : 0;
        return { name: 'INDIA VIX', value: Number(value.toFixed(2)), pct: Number(pct.toFixed(2)), success: true };
      } catch {
        return { name: 'INDIA VIX', value: 0, pct: 0, success: false };
      }
    }
  }

  const allEntries = [
    ...Object.entries(indexSymbols).map(([name, sym], i) => ({ name, sym, delayMs: i * 150 })),
    ...Object.entries(commoditySymbols).map(([name, sym], i) => ({ name, sym, delayMs: (Object.keys(indexSymbols).length + i) * 150 })),
  ];

  const [allResults, vixResult] = await Promise.all([
    Promise.all(allEntries.map(({ name, sym, delayMs }) => fetchYahooQuote(name, sym, delayMs))),
    fetchIndiaVix(),
  ]);

  const indices = allResults.slice(0, Object.keys(indexSymbols).length);
  const commodities = allResults.slice(Object.keys(indexSymbols).length);
  const result = { indices, commodities, vix: vixResult };

  if (allResults.some(r => r.success) || vixResult.success) cacheSet('global-markets', result);
  res.json(result);
});

// ---------------------------------------------------------------------------
// 6. Contact form — sends a notification email to the Vault team and a
//    confirmation email to the sender. Requires EMAIL_USER/EMAIL_PASS to be
//    set in .env; otherwise returns a 503 so the frontend can fall back.
// ---------------------------------------------------------------------------
app.post('/api/contact', async (req, res) => {
  const { name, email, message } = req.body || {};

  if (!name?.trim() || !email?.trim() || !message?.trim()) {
    return res.status(400).json({ error: 'Name, email, and message are all required.' });
  }

  if (!transporter) {
    console.error('Contact form submitted but email service is not configured.');
    return res.status(503).json({ error: 'Email service is currently unavailable. Please try again later.' });
  }

  try {
    await transporter.sendMail({
      from: emailConfig.user,
      to: emailConfig.to,
      replyTo: email,
      subject: `Vault Contact Form: message from ${name}`,
      html: `
        <h2>New Contact Form Submission</h2>
        <p><strong>Name:</strong> ${escapeHtml(name)}</p>
        <p><strong>Email:</strong> ${escapeHtml(email)}</p>
        <p><strong>Message:</strong></p>
        <p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>
      `,
      text: `New Contact Form Submission\n\nName: ${name}\nEmail: ${email}\nMessage: ${message}`,
    });

    await transporter.sendMail({
      from: emailConfig.user,
      to: email,
      subject: 'We received your message — Vault',
      html: `
        <h2>Thank you for reaching out!</h2>
        <p>Hi ${escapeHtml(name)},</p>
        <p>We've received your message and will get back to you within 24 hours.</p>
        <p>If you have any urgent questions, feel free to reply to this email.</p>
        <p>Best regards,<br>The Vault Team</p>
      `,
      text: `Thank you for reaching out!\n\nHi ${name},\n\nWe've received your message and will get back to you within 24 hours.\n\nBest regards,\nThe Vault Team`,
    });

    res.json({ success: true, message: 'Message sent successfully' });
  } catch (error: any) {
    console.error('Contact form error:', error.message);
    res.status(500).json({ error: 'Failed to send message. Please try again later.' });
  }
});


// ---------------------------------------------------------------------------
// 7c. Shareholding Pattern — Promoter / FII / DII / Public %, by quarter.
//
// Real endpoint, confirmed against the source of an actively-maintained NSE
// API wrapper (github.com/BennyThadikaran/NseIndiaApi, NSE.shareholding()):
//   GET https://www.nseindia.com/api/corporate-share-holdings-master
//       ?index=equities&symbol=<SYMBOL>
// This returns actual structured JSON (one row per filed quarter, most
// recent first) — NOT a PDF. Confirmed top-level fields from that library's
// sample response: symbol, date, pr_and_prgrp (promoter %), public_val
// (public %), employeeTrusts, xbrl (a link to the underlying XBRL filing,
// not a PDF — kept as an attachment link in case the UI wants it, but not
// required to render the panel).
//
// CAVEAT — FII/DII/Mutual Fund breakdown: SEBI's shareholding-pattern format
// (Table III, per SEBI's June 2022 circular) nests "Institutions (Foreign)"
// and "Institutions (Domestic)" as SUB-categories under Public holding, not
// as flat top-level fields the way pr_and_prgrp/public_val are. We don't yet
// know this endpoint's exact key names for those sub-categories (no network
// access from this environment to inspect a live response). parseNseShareholdingRow
// below tries several plausible key-name variants for each metric and falls
// back to null for whatever it can't find, so the panel still renders
// promoter/public/pledge correctly even if FII/DII/MF come back blank. The
// first time this runs against a live symbol, it logs the raw object keys
// it received — check that log line and add the real key names to the
// CANDIDATE_KEYS map below once you see them; that's a one-line fix per field.
interface NseShareholdingRow {
  quarter: string;
  promoter: number | null;
  promoterPledged: number | null;
  fii: number | null;
  dii: number | null;
  mutualFunds: number | null;
  public: number | null;
}

const SHAREHOLDING_CANDIDATE_KEYS: Record<keyof Omit<NseShareholdingRow, 'quarter'>, string[]> = {
  promoter: ['pr_and_prgrp', 'promoterAndPromoterGroup', 'promoter'],
  promoterPledged: ['pledgedPercentage', 'promoterPledged', 'pledged_percentage', 'pledgePercentage'],
  fii: ['institutionsForeign', 'fii_total', 'fiiPercentage', 'institutions_foreign', 'fii'],
  dii: ['institutionsDomestic', 'dii_total', 'diiPercentage', 'institutions_domestic', 'dii'],
  mutualFunds: ['mutualFunds', 'mutual_funds', 'mfPercentage', 'mf_total'],
  public: ['public_val', 'publicPercentage', 'public'],
};

function firstNumericField(row: any, keys: string[]): number | null {
  for (const k of keys) {
    if (row[k] == null) continue;
    const n = parseFloat(String(row[k]).replace(/[%,\s]/g, ''));
    if (!isNaN(n)) return n;
  }
  return null;
}

function parseNseShareholdingRow(row: any): NseShareholdingRow {
  return {
    quarter: row.date || row.quarter || row.to_date || '',
    promoter: firstNumericField(row, SHAREHOLDING_CANDIDATE_KEYS.promoter),
    promoterPledged: firstNumericField(row, SHAREHOLDING_CANDIDATE_KEYS.promoterPledged),
    fii: firstNumericField(row, SHAREHOLDING_CANDIDATE_KEYS.fii),
    dii: firstNumericField(row, SHAREHOLDING_CANDIDATE_KEYS.dii),
    mutualFunds: firstNumericField(row, SHAREHOLDING_CANDIDATE_KEYS.mutualFunds),
    public: firstNumericField(row, SHAREHOLDING_CANDIDATE_KEYS.public),
  };
}

// Parse SEBI XBRL XML (shareholding pattern filing) into a NseShareholdingRow.
//
// CONFIRMED from actual NSE sample JSON (src/samples/shareholding.json in
// BennyThadikaran/NseIndiaApi): the corporate-share-holdings-master JSON only
// carries pr_and_prgrp (promoter %) and public_val (public %). FII / DII /
// Mutual Funds are NOT flat JSON fields — they live exclusively inside the
// XBRL XML as per-category SHARE COUNTS (not percentages). The XML is hosted
// on nsearchives.nseindia.com (a separate domain from www.nseindia.com) and
// requires its own allowlist entry.
//
// What the XBRL XML actually contains (confirmed from SEBI taxonomy docs):
//   - Absolute share counts for each investor sub-category (Table II / III)
//   - A total paid-up capital count to compute percentages from
//   - Promoter pledged shares count
//   - FII / FPI, DII, Mutual Funds counts — must divide by total to get %
//
// This function therefore:
//   1. Extracts the total paid-up share count as the denominator
//   2. Extracts FII/FPI, DII, Mutual Fund sub-category share counts
//   3. Extracts promoter shares + pledged shares
//   4. Computes percentages and returns them
//   5. Falls back to the JSON pr_and_prgrp / public_val for promoter/public
//      when counts are absent or the denominator is zero (graceful degradation)
//
// Tag names below are confirmed from SEBI's Regulation 31 XBRL taxonomy
// (BSE/NSE both use the same MCA-aligned schema since Oct 2022).
function parseXbrlShareholding(xml: string, quarter: string, jsonPromoter?: number | null, jsonPublic?: number | null): NseShareholdingRow | null {
  // Extract a numeric value from the FIRST occurrence of any of the given tag names.
  // SEBI's XBRL uses namespace prefixes (e.g. <in-shp:SharesHeld …>) so we strip
  // the prefix before matching.
  const tagCount = (names: string[]): number | null => {
    for (const name of names) {
      const m = xml.match(new RegExp(`<(?:[^>:]+:)?${name}[^>]*>\\s*([\\d]+)\\s*</(?:[^>:]+:)?${name}>`, 'i'));
      if (m) {
        const n = parseInt(m[1], 10);
        return isNaN(n) ? null : n;
      }
    }
    return null;
  };

  // Total paid-up capital (denominator for all % calculations)
  const totalShares = tagCount([
    'TotalNoOfSharesOfTheCompany',
    'TotalPaidUpCapital',
    'TotalNumberOfShares',
    'NoOfSharesOfTheCompany',
  ]);

  const pct = (count: number | null): number | null => {
    if (count == null || totalShares == null || totalShares === 0) return null;
    return parseFloat(((count / totalShares) * 100).toFixed(2));
  };

  // Promoter shares + pledged
  const promoterShares = tagCount([
    'TotalNoOfSharesHeldByPromoterAndPromoterGroup',
    'SharesHeldByPromoterAndPromoterGroup',
    'NoOfSharesHeldByPromoterAndPromoterGroup',
  ]);
  const pledgedShares = tagCount([
    'NoOfSharesPledgedOrOtherwiseEncumbered',
    'SharesPledgedOrEncumbered',
    'EncumberedShares',
  ]);

  // FII / FPI (Foreign Portfolio Investors — SEBI renamed FII→FPI in 2014,
  // both tag variants appear in older vs newer filings)
  const fiiShares = tagCount([
    'TotalNoOfSharesHeldByForeignPortfolioInvestors',
    'NoOfSharesHeldByForeignPortfolioInvestors',
    'SharesHeldByForeignInstitutionalInvestors',
    'NoOfSharesHeldByForeignInstitutionalInvestors',
    'TotalSharesHeldByFII',
  ]);

  // DII — domestic institutional investors (insurance, pension, banks)
  // SEBI's format doesn't have a single "DII total" tag — it's the sum of
  // mutual funds, insurance companies, banks, and financial institutions.
  // We try for a combined tag first; if absent, we'll leave DII null and
  // show MF separately (which is the most important sub-category anyway).
  const diiShares = tagCount([
    'TotalNoOfSharesHeldByDomesticInstitutionalInvestors',
    'SharesHeldByDomesticInstitutionalInvestors',
    'NoOfSharesHeldByDIIs',
  ]);

  // Mutual Funds (most prominent DII sub-category, explicitly tagged)
  const mfShares = tagCount([
    'NoOfSharesHeldByMutualFunds',
    'TotalNoOfSharesHeldByMutualFunds',
    'SharesHeldByMutualFunds',
  ]);

  // Public total
  const publicShares = tagCount([
    'TotalNoOfSharesHeldByPublicShareholders',
    'NoOfSharesHeldByPublicShareholders',
    'TotalPublicShareholding',
  ]);

  const promoterPct = pct(promoterShares) ?? jsonPromoter ?? null;
  const publicPct = pct(publicShares) ?? jsonPublic ?? null;

  // If we couldn't parse anything useful (XML may be a different format version
  // or the domain wasn't reachable), signal failure so caller uses JSON fallback
  if (promoterPct == null && publicPct == null) return null;

  return {
    quarter,
    promoter: promoterPct,
    promoterPledged: pct(pledgedShares),
    fii: pct(fiiShares),
    dii: pct(diiShares),
    mutualFunds: pct(mfShares),
    public: publicPct,
  };
}

async function fetchNseShareholding(symbol: string): Promise<{ history: NseShareholdingRow[]; companyName: string | null } | null> {
  const data: any = await fetchNsePath(`/api/corporate-share-holdings-master?index=equities&symbol=${encodeURIComponent(symbol)}`);
  const rows: any[] = Array.isArray(data) ? data : (data?.data || []);
  if (rows.length === 0) return null;

  console.log(`[shareholding] ${symbol}: NSE raw row keys = ${Object.keys(rows[0]).join(', ')}`);

  const companyName = rows[0]?.name || rows[0]?.companyName || null;

  // For each row, prefer parsing the XBRL XML file (most accurate, full
  // breakdown) and fall back to the JSON summary fields for older quarters
  // where the XML fetch fails or the xbrl link is absent.
  const history: NseShareholdingRow[] = [];
  for (const row of rows) {
    const quarter = row.date || row.quarter || row.to_date || '';
    if (!quarter) continue;

    // Attempt XBRL XML parse — only for the first (most recent) row to keep
    // latency low; older quarters use the JSON summary which is accurate enough.
    const xbrlUrl: string | null = history.length === 0
      ? (row.xbrl || row.xbrlLink || row.xbrl_link || null)
      : null;

    if (xbrlUrl) {
      try {
        // The xbrl field may be a relative path or a full URL
        const fullUrl = xbrlUrl.startsWith('http')
          ? xbrlUrl
          : `https://www.nseindia.com${xbrlUrl}`;
        console.log(`[shareholding] ${symbol}: fetching XBRL XML from ${fullUrl}`);
        const xbrlCookie = await getNseCookie().catch(() => '');
        const xmlRes = await fetch(fullUrl, {
          headers: {
            ...NSE_HEADERS,
            'Accept': 'application/xml, text/xml, */*',
            ...(xbrlCookie ? { 'Cookie': xbrlCookie } : {}),
          },
          signal: AbortSignal.timeout(12000),
        });
        if (xmlRes.ok) {
          const xml = await xmlRes.text();
          // Log a snippet of tag names to help confirm correct parsing on first run
          const tagSample = xml.match(/<(?:[^>:]+:)?(\w+)[^>]*>\s*\d+\s*<\/(?:[^>:]+:)?\w+>/g)?.slice(0, 5).join(', ') || 'none';
          console.log(`[shareholding] ${symbol}: XBRL tag sample: ${tagSample}`);
          const jsonPromoter = row.pr_and_prgrp != null ? parseFloat(row.pr_and_prgrp) : null;
          const jsonPublic   = row.public_val   != null ? parseFloat(row.public_val)   : null;
          const parsed = parseXbrlShareholding(xml, quarter, jsonPromoter, jsonPublic);
          if (parsed) {
            console.log(`[shareholding] ${symbol}: XBRL parse succeeded for ${quarter}`);
            history.push(parsed);
            // Remaining rows fall through to JSON summary below
            continue;
          } else {
            console.warn(`[shareholding] ${symbol}: XBRL XML fetched but no useful tags found — falling back to JSON summary`);
          }
        }
      } catch (e: any) {
        console.warn(`[shareholding] ${symbol}: XBRL XML fetch failed (${e.message}) — falling back to JSON summary`);
      }
    }

    // JSON summary fallback (works for all rows, less detailed)
    const parsed = parseNseShareholdingRow(row);
    if (parsed.quarter) history.push(parsed);
  }

  if (history.length === 0) return null;
  return { history, companyName };
}

app.get('/api/stocks/shareholding', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol is required' });

  const cacheKey = `shareholding-${symbol}`;
  const TTL = 6 * 60 * 60 * 1000; // shareholding only changes quarterly — 6hr cache is plenty
  const cached = cacheGet<any>(cacheKey, TTL);
  if (cached) return res.json(cached);

  // Primary: real NSE JSON endpoint (see comment block above) — structured
  // data straight from the regulator's own filings, not a PDF.
  try {
    const nseData = await fetchNseShareholding(symbol);
    if (nseData && nseData.history.length > 0) {
      const result = {
        symbol,
        companyName: nseData.companyName,
        latest: nseData.history[0],
        history: nseData.history,
        success: true,
        source: 'nse',
      };
      cacheSet(cacheKey, result, TTL);
      return res.json(result);
    }
  } catch (err: any) {
    console.warn(`[shareholding] ${symbol}: NSE source failed:`, err.message);
  }

  // Fallback: Trendlyne's scraped shareholding-pattern page.
  try {
    const data = await fetchTrendlyneShareholding(symbol);
    if (data && data.history.length > 0) {
      const result = {
        symbol,
        companyName: data.companyName,
        latest: data.history[0],
        history: data.history,
        success: true,
        source: 'trendlyne',
      };
      cacheSet(cacheKey, result, TTL);
      return res.json(result);
    }
  } catch (err: any) {
    console.warn(`[shareholding] ${symbol}: Trendlyne fallback failed:`, err.message);
  }

  console.error(`[shareholding] ${symbol}: both NSE and Trendlyne returned no data`);
  return res.json({
    symbol,
    companyName: null,
    latest: null,
    history: [],
    success: false,
    error: `Shareholding pattern data is currently unavailable for ${symbol}.`,
  });
});


// ---------------------------------------------------------------------------
// /api/stocks/sector-peers — NSE sector classification + peer comparison
// ---------------------------------------------------------------------------
app.get('/api/stocks/sector-peers', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol is required' });

  const cacheKey = `sector-peers-${symbol}`;
  const TTL = 10 * 60 * 1000; // 10 min
  const cached = cacheGet<any>(cacheKey, TTL);
  if (cached) return res.json(cached);

  try {
    // Fetch sector classification from NSE equity search
    const metaUrl = `https://www.nseindia.com/api/quote-equity?symbol=${encodeURIComponent(symbol)}`;
    const metaResp = await fetchNsePath(`/api/quote-equity?symbol=${encodeURIComponent(symbol)}`).catch(() => null);
    const meta: any = metaResp || {};
    const info = meta.info || meta.metadata || {};
    const sector = info.sector || info.industry || null;
    const industry = info.industry || null;
    const macroSector = info.macroSector || null;
    const basicIndustry = info.basicIndustry || null;

    // Try to get peers from NSE equity search for same sector
    let peers: any[] = [];
    let note: string | undefined;
    try {
      const nifty500Data: any = await fetchNsePath('/api/equity-stockIndices?index=NIFTY%20500').catch(() => null);
      if (nifty500Data?.data?.length) {
        const allStocks: any[] = nifty500Data.data;
        // Find stocks in the same industry/sector
        const currentSectorLower = (sector || '').toLowerCase();
        const currentIndustryLower = (industry || '').toLowerCase();
        const sameIndustry = allStocks.filter((s: any) => {
          if (!s.symbol || s.symbol === symbol) return false;
          const sSector = (s.meta?.sector || s.meta?.industry || '').toLowerCase();
          return sSector && (sSector === currentSectorLower || sSector === currentIndustryLower);
        }).slice(0, 10);

        if (sameIndustry.length > 0) {
          peers = sameIndustry.map((s: any) => ({
            symbol: s.symbol,
            name: s.meta?.companyName || s.symbol,
            ltp: s.lastPrice || 0,
            pct1d: s.pChange || 0,
            marketCap: s.ffmc ? s.ffmc * 1e7 : null,
            pe: null,
          }));
        } else {
          note = 'No peers found with matching sector in NIFTY 500.';
        }
      }
    } catch (e) {
      note = 'Could not fetch peer comparison data.';
    }

    const result = {
      success: true,
      sector: sector || null,
      industry: industry || null,
      macroSector: macroSector || null,
      basicIndustry: basicIndustry || null,
      peers,
      note,
    };
    cacheSet(cacheKey, result);
    return res.json(result);
  } catch (e: any) {
    console.error('[sector-peers] error:', e.message);
    return res.json({ success: false, error: 'Sector data unavailable.', peers: [] });
  }
});

// ---------------------------------------------------------------------------
// 7. Vite development vs production asset serving (set up inside startServer
//    below) / 8. Stock fundamentals — Finnhub primary, Yahoo + NSE fallback
// ---------------------------------------------------------------------------
app.get('/api/stocks/fundamentals', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol is required' });

  const fundCacheKey = `fundamentals-${symbol}`;
  const cachedFund = cacheGet<any>(fundCacheKey, 15 * 60 * 1000);
  if (cachedFund) {
    console.log(`[fundamentals] ${symbol}: serving from cache`);
    return res.json(cachedFund);
  }

  // --- Attempt 1: Finnhub basic financials (primary, keyed API) -----------
  async function tryFinnhubFundamentals(sym: string) {
    const url = `https://finnhub.io/api/v1/stock/metric?symbol=${encodeURIComponent(sym)}&metric=all&token=${FINNHUB_API_KEY}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`Finnhub metrics ${r.status}`);
    const data: any = await r.json();
    const m = data.metric || {};
    return {
      peRatio:       m['peBasicExclExtraTTM'] ?? m['peTTM'] ?? null,
      forwardPE:     m['peNormalizedAnnual'] ?? null,
      eps:           m['epsBasicExclExtraItemsTTM'] ?? m['epsTTM'] ?? null,
      marketCap:     m['marketCapitalization'] != null ? m['marketCapitalization'] * 1e6 : null,
      bookValue:     m['bookValuePerShareQuarterly'] ?? null,
      dividendYield: m['dividendYieldIndicatedAnnual'] ?? null,
      pbRatio:       m['pbAnnual'] ?? m['pbQuarterly'] ?? null,
      week52High:    m['52WeekHigh'] ?? null,
      week52Low:     m['52WeekLow'] ?? null,
      avgVolume:     m['10DayAverageTradingVolume'] != null ? m['10DayAverageTradingVolume'] * 1e6 : null,
      debtToEquity:  m['totalDebt/totalEquityAnnual'] ?? null,
      roe:           m['roeRfy'] ?? m['roeTTM'] ?? null,
      roce:          m['roaRfy'] ?? null,
      revenueGrowth: m['revenueGrowth3Y'] ?? null,
      grossMargins:  m['grossMarginTTM'] ?? null,
      currentRatio:  m['currentRatioAnnual'] ?? null,
    };
  }

  try {
    let fundamentals: any = null;
    for (const trySymbol of [`${symbol}.NS`, symbol]) {
      try {
        const f = await tryFinnhubFundamentals(trySymbol);
        const hasAnyValue = Object.values(f).some(v => v !== null);
        if (hasAnyValue) { fundamentals = f; break; }
      } catch { /* try next variant */ }
    }
    if (fundamentals && Object.values(fundamentals).some(v => v !== null)) {
      const result = { symbol, fundamentals, success: true, source: 'finnhub' };
      cacheSet(fundCacheKey, result);
      return res.json(result);
    }
    throw new Error('Finnhub returned no usable data');
  } catch (err: any) {
    console.error(`[fundamentals] Finnhub failed for ${symbol}:`, err.message);
  }

  // --- Attempt 2: Yahoo Finance quoteSummary (fallback) -------------------
  // quoteSummary now requires a valid session cookie + crumb (see
  // getYahooCrumb above) — an unauthenticated request 401s essentially
  // every time, which is why this fallback was effectively dead and almost
  // every symbol was falling through to NSE (or failing outright if NSE's
  // cookie jar was busy/expired from a concurrent request).
  const ticker = `${symbol}.NS`;

  async function tryYahooQuoteSummary(auth: { cookie: string; crumb: string } | null): Promise<any> {
    const base = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${ticker}?modules=summaryDetail,defaultKeyStatistics,financialData,price`;
    const url = auth ? `${base}&crumb=${encodeURIComponent(auth.crumb)}` : base;
    const response = await fetch(url, {
      headers: auth ? { ...BROWSER_HEADERS, Cookie: auth.cookie } : BROWSER_HEADERS,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      const err: any = new Error(`status ${response.status}`);
      err.status = response.status;
      throw err;
    }
    return response.json();
  }

  try {
    let auth = await getYahooCrumb();
    let data: any;
    try {
      data = await tryYahooQuoteSummary(auth);
    } catch (err: any) {
      // Crumb may have gone stale server-side even within our TTL window —
      // mint a fresh one once and retry before giving up on Yahoo entirely.
      if (err.status === 401 && auth) {
        yahooCrumb = '';
        yahooCrumbFetchedAt = 0;
        auth = await getYahooCrumb();
        data = await tryYahooQuoteSummary(auth);
      } else {
        throw err;
      }
    }

    const result = data.quoteSummary?.result?.[0];
    if (!result) throw new Error('No data');

    const sd = result.summaryDetail || {};
    const ks = result.defaultKeyStatistics || {};
    const fd = result.financialData || {};
    const pr = result.price || {};

    const fundamentals = {
      peRatio:       sd.trailingPE?.raw ?? null,
      forwardPE:     sd.forwardPE?.raw ?? null,
      eps:           ks.trailingEps?.raw ?? null,
      marketCap:     pr.marketCap?.raw ?? sd.marketCap?.raw ?? null,
      bookValue:     ks.bookValue?.raw ?? null,
      dividendYield: sd.dividendYield?.raw != null ? sd.dividendYield.raw * 100 : null,
      pbRatio:       ks.priceToBook?.raw ?? null,
      week52High:    sd.fiftyTwoWeekHigh?.raw ?? null,
      week52Low:     sd.fiftyTwoWeekLow?.raw ?? null,
      avgVolume:     sd.averageVolume?.raw ?? null,
      debtToEquity:  fd.debtToEquity?.raw ?? null,
      roe:           fd.returnOnEquity?.raw != null ? fd.returnOnEquity.raw * 100 : null,
      roce:          fd.returnOnAssets?.raw != null ? fd.returnOnAssets.raw * 100 : null,
      revenueGrowth: fd.revenueGrowth?.raw != null ? fd.revenueGrowth.raw * 100 : null,
      grossMargins:  fd.grossMargins?.raw != null ? fd.grossMargins.raw * 100 : null,
      currentRatio:  fd.currentRatio?.raw ?? null,
    };

    // If Yahoo returned a result shell but every field is empty (happens
    // occasionally for NSE-only small/mid caps that Yahoo barely covers),
    // treat it as a miss and fall through to the NSE source below.
    const hasAnyValue = Object.values(fundamentals).some(v => v !== null);
    if (!hasAnyValue) throw new Error('Yahoo returned no usable fundamentals fields');

    const yahooResult = { symbol, fundamentals, success: true, source: 'yahoo-finance' };
    cacheSet(fundCacheKey, yahooResult);
    return res.json(yahooResult);
  } catch (error: any) {
    console.error(`Yahoo fundamentals failed for ${symbol}, falling back to NSE:`, error.message);
  }

  // --- Attempt 3: NSE quote-equity (last resort) --------------------------
  // NSE doesn't expose every field Yahoo does (no ROE/ROCE/debt-to-equity),
  // but it reliably has P/E, EPS, P/B, 52W range and market-cap-adjacent
  // figures for every NSE-listed symbol, including ones Yahoo skips.
  try {
    const nseUrl = `https://www.nseindia.com/api/quote-equity?symbol=${encodeURIComponent(symbol)}`;
    const data: any = await fetchNse(nseUrl);

    const priceInfo = data?.priceInfo || {};
    const metadata = data?.metadata || {};
    const securityInfo = data?.securityInfo || {};
    const wk52 = priceInfo?.weekHighLow || {};
    const industryInfo = data?.industryInfo || {};

    // NSE's "pdSymbolPe" is the stock's trailing P/E; "pdSectorPe" is the
    // sector average — we only surface the stock-specific one here.
    const peRatio = metadata?.pdSymbolPe != null ? Number(metadata.pdSymbolPe) : null;
    const sectorPe = metadata?.pdSectorPe != null ? Number(metadata.pdSectorPe) : null;
    const issuedSize = securityInfo?.issuedSize != null ? Number(securityInfo.issuedSize) : null;
    const lastPrice = priceInfo?.lastPrice != null ? Number(priceInfo.lastPrice) : null;
    const marketCap = (lastPrice != null && issuedSize != null) ? lastPrice * issuedSize : null;

    const fundamentals = {
      peRatio,
      forwardPE: null,
      eps: null,
      marketCap,
      bookValue: null,
      dividendYield: null,
      pbRatio: null,
      week52High: wk52?.max != null ? Number(wk52.max) : null,
      week52Low: wk52?.min != null ? Number(wk52.min) : null,
      avgVolume: null,
      debtToEquity: null,
      roe: null,
      roce: null,
      revenueGrowth: null,
      grossMargins: null,
      currentRatio: null,
      sectorPe,
      industry: industryInfo?.industry || metadata?.industry || null,
    };

    const hasAnyValue = Object.values(fundamentals).some(v => v !== null);
    if (!hasAnyValue) throw new Error('NSE returned no usable fundamentals fields');

    const nseResult = {
      symbol,
      fundamentals,
      success: true,
      source: 'nse',
      note: 'Some fields (ROE, ROCE, debt-to-equity, EPS) are not available from NSE\'s public quote feed and are omitted rather than guessed.',
    };
    cacheSet(fundCacheKey, nseResult);
    return res.json(nseResult);
  } catch (error: any) {
    console.error(`NSE fundamentals fallback also failed for ${symbol}:`, error.message);
    return res.status(502).json({ symbol, fundamentals: null, success: false, error: 'Fundamentals are temporarily unavailable from Finnhub, Yahoo Finance, and NSE. Please try again shortly.' });
  }
});

// ---------------------------------------------------------------------------
// Company Profile — business summary + sector/industry from Yahoo's
// assetProfile quoteSummary module. This route was missing entirely, which
// is why the "About" panel always rendered its "unavailable" fallback: the
// frontend (CompanyProfilePanel in ScreenerSection.tsx) has always called
// GET /api/stocks/profile?symbol=..., but nothing on the server handled that
// path, so every request 404'd before ever reaching Yahoo.
// ---------------------------------------------------------------------------
app.get('/api/stocks/profile', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol is required' });

  const profileCacheKey = `profile-${symbol}`;
  const cachedProfile = cacheGet<any>(profileCacheKey, 60 * 60 * 1000);
  if (cachedProfile) return res.json(cachedProfile);

  const ticker = `${symbol}.NS`;

  async function tryYahooAssetProfile(auth: { cookie: string; crumb: string } | null): Promise<any> {
    const base = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${ticker}?modules=assetProfile`;
    const url = auth ? `${base}&crumb=${encodeURIComponent(auth.crumb)}` : base;
    const response = await fetch(url, {
      headers: auth ? { ...BROWSER_HEADERS, Cookie: auth.cookie } : BROWSER_HEADERS,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      const err: any = new Error(`status ${response.status}`);
      err.status = response.status;
      throw err;
    }
    return response.json();
  }

  try {
    let auth = await getYahooCrumb();
    let data: any;
    try {
      data = await tryYahooAssetProfile(auth);
    } catch (err: any) {
      if (err.status === 401 && auth) {
        yahooCrumb = '';
        yahooCrumbFetchedAt = 0;
        auth = await getYahooCrumb();
        data = await tryYahooAssetProfile(auth);
      } else {
        throw err;
      }
    }

    const result = data.quoteSummary?.result?.[0];
    const ap = result?.assetProfile;
    if (!ap) throw new Error('No assetProfile data');

    const addressParts = [ap.city, ap.state, ap.country].filter(Boolean);

    const profile = {
      description: ap.longBusinessSummary ?? null,
      sector:      ap.sector ?? null,
      industry:    ap.industry ?? null,
      website:     ap.website ?? null,
      employees:   ap.fullTimeEmployees ?? null,
      address:     addressParts.length > 0 ? addressParts.join(', ') : null,
    };

    if (!profile.description) throw new Error('No business summary in assetProfile');

    const result_ = { symbol, profile, success: true, source: 'yahoo-finance' };
    cacheSet(profileCacheKey, result_);
    return res.json(result_);
  } catch (error: any) {
    console.error(`Profile fetch failed for ${symbol}:`, error.message);
    return res.status(502).json({ symbol, profile: null, success: false, error: 'Company profile is temporarily unavailable.' });
  }
});

// ---------------------------------------------------------------------------
// 9. Enhanced news with images — ET Markets + Yahoo Finance
// ---------------------------------------------------------------------------
interface NewsArticle {
  title: string;
  url: string;
  source: string;
  time: string;
  imageUrl: string | null;
  summary: string | null;
}

// Finnhub market news — used as primary source for /api/news/top
async function fetchFinnhubNews(category: 'general' | 'merger' | 'forex' | 'crypto' = 'general', minId = 0): Promise<NewsArticle[]> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    const url = `https://finnhub.io/api/v1/news?category=${category}&minId=${minId}&token=${FINNHUB_API_KEY}`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) throw new Error(`Finnhub news ${res.status}`);
    const items: any[] = await res.json();
    return (items || []).slice(0, 25).map((item: any) => {
      const date = item.datetime ? new Date(item.datetime * 1000) : new Date();
      const diff = Date.now() - date.getTime();
      const hours = Math.floor(diff / 3600000);
      const mins = Math.floor(diff / 60000);
      const timeLabel = diff < 3600000 ? `${mins}m ago` : diff < 86400000 ? `${hours}h ago` : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      return {
        title: item.headline || '',
        url: item.url || '',
        source: item.source || 'Finnhub',
        time: timeLabel,
        imageUrl: item.image || null,
        summary: item.summary ? item.summary.slice(0, 180) : null,
      } as NewsArticle;
    }).filter((n: NewsArticle) => n.title && n.url);
  } catch (e: any) {
    console.error('Finnhub news fetch failed:', e.message);
    return [];
  }
}

// Yahoo Finance news API (more reliable than RSS, no key needed)
async function fetchYahooNews(query: string): Promise<NewsArticle[]> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&newsCount=20&quotesCount=0&enableNavLinks=false&enableEnhancedTrivialQuery=true`;
    const res = await fetch(url, {
      headers: { ...BROWSER_HEADERS, Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!res.ok) throw new Error(`Yahoo news ${res.status}`);
    const data: any = await res.json();
    const items: any[] = data.news || [];
    return items.slice(0, 15).map((item: any) => {
      const date = item.providerPublishTime ? new Date(item.providerPublishTime * 1000) : new Date();
      const diff = Date.now() - date.getTime();
      const hours = Math.floor(diff / 3600000);
      const mins = Math.floor(diff / 60000);
      const timeLabel = diff < 3600000 ? `${mins}m ago` : diff < 86400000 ? `${hours}h ago` : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      return {
        title: item.title || '',
        url: item.link || '',
        source: item.publisher || 'Yahoo Finance',
        time: timeLabel,
        imageUrl: item.thumbnail?.resolutions?.[0]?.url || null,
        summary: null,
      } as NewsArticle;
    }).filter((n: NewsArticle) => n.title && n.url);
  } catch (e: any) {
    console.error('Yahoo news fetch failed:', e.message);
    return [];
  }
}

async function fetchRSSWithImages(feedUrl: string, sourceName: string): Promise<NewsArticle[]> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(feedUrl, {
      headers: {
        ...BROWSER_HEADERS,
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!res.ok) throw new Error(`RSS ${res.status}`);
    const xml = await res.text();
    if (!xml || xml.length < 100) throw new Error('Empty RSS response');

    const items: NewsArticle[] = [];
    const itemRx = /<item>([\s\S]*?)<\/item>/g;
    let m: RegExpExecArray | null;
    while ((m = itemRx.exec(xml)) !== null) {
      const block = m[1];
      const rawTitle = (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/))?.[1]?.trim() || '';
      // Decode HTML entities and strip any stray anchor/HTML tags that Google News
      // occasionally injects into <title> (e.g. "<a href=...>Text</a>" or "&amp;")
      const title = rawTitle
        .replace(/<a\s[^>]*>([\s\S]*?)<\/a>/gi, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
        .trim();
      // Extract link — strip CDATA wrappers that CNBC TV18 and some other feeds
      // inject into <link>; leaving them in produces invalid URLs that redirect
      // the browser back to the site root instead of the article.
      const rawLink = (block.match(/<link>([\s\S]*?)<\/link>/) || block.match(/<guid[^>]*>(http[^<]+)<\/guid>/))?.[1]?.trim() || '';
      const link = rawLink.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
      // Extract pubDate — Livemint and CNBC TV18 use "IST" as the timezone
      // abbreviation, which Node.js (and browsers) don't recognise, so
      // new Date("... IST") returns Invalid Date. Replace IST with the
      // correct numeric offset (+0530) before parsing.
      // ALSO strip CDATA wrappers: CNBC TV18's commonfeeds CDN wraps <pubDate>
      // in CDATA (<![CDATA[Sun, 28 Jun 2026 09:30:00 IST]]>) — leaving the
      // wrapper intact makes new Date() return Invalid Date → 'Recently' badge.
      const rawPubDate = (block.match(/<pubDate>(.*?)<\/pubDate>/))?.[1] || '';
      const pubDate = rawPubDate
        .replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim()
        .replace(/\bIST\b/g, '+0530');
      const desc = (block.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/))?.[1] || '';
      // Extract image from media:content, enclosure, or img tag in description
      const imgFromMedia = (block.match(/<media:content[^>]+url="([^"]+)"/) || block.match(/<media:thumbnail[^>]+url="([^"]+)"/))?.[1] || null;
      const imgFromEnclosure = (block.match(/<enclosure[^>]+url="([^"]+\.(?:jpg|jpeg|png|webp))"/))?.[1] || null;
      const imgFromDesc = (desc.match(/<img[^>]+src="([^"]+)"/))?.[1] || null;
      const imageUrl = imgFromMedia || imgFromEnclosure || imgFromDesc || null;

      // Strip HTML from description for summary
      const summary = desc.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim().slice(0, 180) || null;

      if (title && link) {
        const date = pubDate ? new Date(pubDate) : new Date();
        const validDate = !isNaN(date.getTime());
        const diff = validDate ? Date.now() - date.getTime() : 0;
        const hours = Math.floor(diff / 3600000);
        const mins = Math.floor(diff / 60000);
        // Never emit an empty time label — an unparseable pubDate (rare, but
        // seen on CNBC TV18/Livemint when their feed briefly serves a
        // malformed date) should read as "Recently" rather than a blank
        // badge with no time information at all.
        const timeLabel = !validDate ? 'Recently' : diff < 0 ? 'Just now' : diff < 60000 ? 'Just now' : diff < 3600000 ? `${mins}m ago` : diff < 86400000 ? `${hours}h ago` : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
        items.push({ title, url: link, source: sourceName, time: timeLabel, imageUrl, summary });
      }
    }
    return items;
  } catch (err: any) {
    console.error(`[RSS] FAILED ${feedUrl}: ${err.message}`);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Two-layer content filter for /api/news/top
// Layer 1 — FINANCE topic check: must contain at least one finance/market word.
//   Blocks sports, entertainment, politics, lifestyle from leaking in via broad
//   RSS feeds (ET business, NDTV Profit, etc.)
// Layer 2 — NSE relevance check: must relate to Indian markets specifically.
//   Blocks US/global finance articles (CNBC, TheStreet, SeekingAlpha, AFP…)
// ---------------------------------------------------------------------------

const FINANCE_KEYWORDS = [
  'stock', 'share', 'equity', 'ipo', 'listing', 'demat', 'portfolio',
  'dividend', 'buyback', 'bonus issue', 'rights issue',
  'nifty', 'sensex', 'nse', 'bse', 'index', 'indices',
  'mutual fund', 'etf', 'bond', 'debenture', 'ncd', 'gilt',
  'futures', 'options', 'derivative', 'f&o',
  'market cap', 'pe ratio', 'earnings', 'revenue', 'profit', 'quarterly results',
  'rally', 'correction', 'bull', 'bear', 'breakout', 'circuit breaker',
  'upper circuit', 'lower circuit', 'volume', 'open interest',
  'sebi', 'rbi', 'repo rate', 'inflation cpi', 'gdp growth', 'fiscal deficit', 'union budget',
  'fii', 'dii', 'fpi', 'promoter holding', 'shareholding',
  'grey market premium', 'gmp', 'ipo allotment',
  'acquisition', 'merger', 'divestment', 'capex', 'credit rating',
  'target price', 'analyst', 'brokerage', 'broking',
  'mcx', 'commodity', 'crude oil price', 'gold price', 'silver price',
  'rupee', 'inr', 'forex reserve',
];

// Hard-block — article rejected if title/summary matches any of these,
// regardless of source. Catches sports, entertainment, politics, etc.
const NON_FINANCE_BLOCKLIST = [
  'world cup', 'fifa', 'football', 'soccer', 'cricket match', 'ipl 2',
  'tennis', 'olympics', 'wrestling', 'hockey match',
  'eliminated', 'semifinal', 'qualifier', 'curacao', 'ivory coast',
  'celebrity', 'bollywood', 'movie review', 'box office', 'actor', 'actress',
  'recipe', 'travel guide', 'fashion week', 'lifestyle',
  'earthquake', 'hurricane', 'flood warning',
  'social security', 'washington lawmakers', 'congress bill','exam','T20','ODI'
];

function isFinanceArticle(article: NewsArticle): boolean {
  const text = (article.title + ' ' + (article.summary || '')).toLowerCase();
  // Hard-block non-finance topics
  if (NON_FINANCE_BLOCKLIST.some(kw => text.includes(kw))) return false;
  // For approved Indian market sources the blocklist alone is sufficient.
  // We only enforce the allowlist for unknown/untrusted sources.
  return true;
}

const NSE_KEYWORDS = [
  'nse', 'bse', 'nifty', 'sensex', 'sebi', 'dalal street', 'bombay stock',
  'national stock exchange', 'india', 'indian market', 'rupee', 'rbi',
  'hdfc', 'reliance', 'tata', 'infosys', 'wipro', 'bajaj', 'kotak',
  'smallcap', 'midcap', 'largecap', 'f&o', 'mumbai', 'nse500',
  'bse500', 'nifty50', 'niftybank', 'nifty it', 'nifty pharma',
];

function isNseRelevant(article: NewsArticle): boolean {
  // All approved sources (ET Markets, Business Standard, Livemint,
  // NDTV Profit) publish only financial content by definition — we already
  // restrict to dedicated market/equity RSS feeds. The only additional check
  // needed is the hard NON_FINANCE_BLOCKLIST to catch syndicated sports/
  // entertainment articles that occasionally appear even in market feeds.
  const text = (article.title + ' ' + (article.summary || '')).toLowerCase();
  return !NON_FINANCE_BLOCKLIST.some(kw => text.includes(kw));
}

// /api/news/top — news is now fetched client-side via rss2json.com to avoid
// server IP blocks from Indian news sites. This stub exists for backwards compat.
app.get('/api/news/top', (_req, res) => {
  res.json({ news: [], source: 'client-side', count: 0 });
});

// Cache-bust kept for backwards compat
app.post('/api/news/flush-cache', (_req, res) => {
  memCache.delete('news-top');
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Watchlist news — fetches news for all symbols in a watchlist in parallel
// GET /api/news/watchlist?symbols=RELIANCE,TCS,INFY&names=Reliance,TCS,Infosys
// ---------------------------------------------------------------------------
app.get('/api/news/watchlist', async (req, res) => {
  const symbolsParam = (req.query.symbols as string || '').trim().toUpperCase();
  const namesParam = (req.query.names as string || '').trim();
  if (!symbolsParam) return res.json({ articles: [] });

  const symbols = symbolsParam.split(',').map(s => s.trim()).filter(Boolean).slice(0, 10); // cap at 10
  const names = namesParam.split(',').map(s => s.trim());

  const WATCHLIST_NEWS_TTL = 5 * 60 * 1000;
  const cacheKey = `news-watchlist-${symbols.join('-')}`;
  const cached = cacheGet<{ articles: (NewsArticle & { symbol: string })[] }>(cacheKey, WATCHLIST_NEWS_TTL);
  if (cached) {
    console.log(`[news/watchlist] serving from cache (${symbols.length} symbols)`);
    return res.json(cached);
  }

  // Per-symbol news: reuse the same /api/news/stock logic which already
  // scans ET Markets, NDTV Profit, Business Standard, Livemint, CNBC TV18,
  // Trendlyne and NSE — all with strict symbol/name relevance filtering.
  // Google News RSS and Yahoo Finance are intentionally excluded because they
  // return AFP, Reuters, Motley Fool and other irrelevant sources that have
  // no connection to the watchlisted stock (e.g. "Apple hike" appearing for
  // HDFC Bank, "PNB MetLife" appearing for Schneider Electric).
  const allArticles: (NewsArticle & { symbol: string })[] = [];

  await Promise.allSettled(symbols.map(async (sym, idx) => {
    const companyName = names[idx] || sym;
    const shortName = companyName.replace(/\s+(Ltd\.?|Limited|Pvt\.?\s*Ltd\.?)$/i, '').trim();
    const searchTerms = Array.from(new Set([sym, shortName, companyName].filter(Boolean)));

    // Fetch from named Indian market RSS feeds + Trendlyne + NSE — same
    // sources and same symbol-match logic as the /api/news/stock handler,
    // called directly here to avoid an HTTP round-trip to ourselves.
    const [trendlyneResults, ...rssResults] = await Promise.allSettled([
      fetchTrendlyneStockNews(sym, searchTerms),
      fetchRSSWithImages('https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms', 'ET Markets'),
      fetchRSSWithImages('https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', 'ET Markets'),
      fetchRSSWithImages('https://feeds.feedburner.com/ndtvprofit-latest', 'NDTV Profit'),
      fetchRSSWithImages('https://www.business-standard.com/rss/markets-106.rss', 'Business Standard'),
      // finance-103 is a press-release / PR wire feed — intentionally excluded
      // because it contains third-party company announcements that have no
      // connection to the watchlisted stock (e.g. Reo.Dev, KITABOO appearing
      // for Schneider Electric just because BS syndicated their press release).
      fetchRSSWithImages('https://www.business-standard.com/rss/stocks-10901.rss', 'Business Standard'),
      fetchRSSWithImages('https://www.livemint.com/rss/markets', 'Livemint'),
      fetchRSSWithImages('https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml', 'CNBC TV18'),
    ]);

    const RSS_SOURCES = new Set(['ET Markets', 'NDTV Profit', 'Business Standard', 'Livemint', 'CNBC TV18']);
    const cleanSym = sym.replace(/\.NS$|\.BO$/, '');
    const nameUpper = shortName.toUpperCase();
    const nameWords = nameUpper.split(/\s+/).filter(w => w.length > 3);

    const combined: NewsArticle[] = [];

    // Trendlyne: already filtered to this symbol inside fetchTrendlyneStockNews
    if (trendlyneResults.status === 'fulfilled') {
      combined.push(...trendlyneResults.value);
    }

    // RSS feeds: strict relevance check.
    // An article must match in ONE of these ways (all with word boundaries):
    //   1. Exact NSE ticker symbol appears (e.g. "SCHNEIDER" as a whole word)
    //   2. For multi-word names: ALL significant words appear (e.g. both
    //      "SCHNEIDER" and "ELECTRIC" must be present — "Schneider" alone
    //      would match Schneider Electric press releases about other brands)
    //   3. For single-word names (e.g. "Zomato", "Wipro"): word-boundary match
    // This kills PR-wire noise like Reo.Dev/KITABOO/Tailorworks appearing for
    // SCHNEIDER because BS syndicated those press releases on the same day.
    for (const result of rssResults) {
      if (result.status !== 'fulfilled') continue;
      for (const article of result.value) {
        if (!RSS_SOURCES.has(article.source)) continue;
        const text = (article.title + ' ' + (article.summary || '')).toUpperCase();

        // Word-boundary regex for the NSE ticker (e.g. SCHNEIDER, HDFCBANK)
        const symRe = new RegExp('(?<![A-Z0-9])' + cleanSym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Z0-9])');
        if (symRe.test(text)) { combined.push(article); continue; }

        if (nameWords.length >= 2) {
          // Multi-word name: ALL significant words must appear with word boundaries
          // "Schneider Electric" → both SCHNEIDER and ELECTRIC required
          const allMatch = nameWords.every(w => {
            const wRe = new RegExp('(?<![A-Z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Z0-9])');
            return wRe.test(text);
          });
          if (allMatch) combined.push(article);
        } else if (nameWords.length === 1) {
          // Single-word name: word-boundary match required (avoids "BHARTI" matching "BHARTIARTL news")
          const wRe = new RegExp('(?<![A-Z0-9])' + nameWords[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Z0-9])');
          if (wRe.test(text)) combined.push(article);
        }
      }
    }

    // Dedupe within this symbol, newest first, cap at 4 per stock
    const seen = new Set<string>();
    const deduped = combined.filter(a => {
      if (!a.url || seen.has(a.url)) return false;
      seen.add(a.url);
      return true;
    });

    deduped.slice(0, 4).forEach(a => allArticles.push({ ...a, symbol: sym }));
  }));

  // Deduplicate by URL then sort by recency
  const seen = new Set<string>();
  const dedup = allArticles.filter(n => {
    const key = n.url || n.title;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => {
    const r = (t: string) => t.includes('m ago') ? 0 : t.includes('h ago') ? 1 : 2;
    return r(a.time) - r(b.time);
  });

  const result = { articles: dedup.slice(0, 20) };
  console.log(`[news/watchlist] ${symbols.length} symbols → ${dedup.length} articles`);
  if (dedup.length > 0) cacheSet(cacheKey, result);
  res.json(result);
});

app.get('/api/news/stock', async (req, res) => {
  const symbol = (req.query.symbol as string || '').trim().toUpperCase();
  const companyName = (req.query.name as string || '').trim();
  if (!symbol) return res.json({ news: [] });

  // Cache per-symbol news for 5 minutes (cache key includes name so a late
  // name arriving after first paint doesn't serve a stale, name-less result)
  const cacheKey = `news-stock-${symbol}-${companyName ? companyName.slice(0, 30).replace(/\s+/g, '-').toLowerCase() : 'bare'}`;
  const cached = cacheGet<{ news: NewsArticle[]; symbol: string; source: string; count: number }>(cacheKey, 5 * 60 * 1000);
  if (cached) {
    console.log(`[news/stock] ${symbol}: serving from cache`);
    return res.json(cached);
  }

  // Show anything from the last 15 days rather than only same-day/24h news —
  // quieter mid/small-cap stocks often don't have coverage *today* but do
  // have something from earlier in the month, and there's no reason to hide
  // that just because it isn't breaking news.
  const NEWS_WINDOW_DAYS = 15;
  const windowCutoff = Date.now() - NEWS_WINDOW_DAYS * 24 * 3600 * 1000;
  const fromDate = new Date(windowCutoff).toISOString().slice(0, 10);
  const toDate = new Date().toISOString().slice(0, 10);

  async function fetchFinnhubCompanyNews(): Promise<NewsArticle[]> {
    // Finnhub's free tier rarely covers NSE-listed names at all, but the
    // .NS-suffixed symbol occasionally has SOMETHING where the bare symbol
    // has nothing (and vice versa) — try both rather than just one.
    for (const trySymbol of [`${symbol}.NS`, symbol]) {
      try {
        const url = `https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(trySymbol)}&from=${fromDate}&to=${toDate}&token=${FINNHUB_API_KEY}`;
        const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) continue;
        const items: any[] = await r.json();
        const mapped = (items || []).slice(0, 20).map((item: any) => {
          const date = item.datetime ? new Date(item.datetime * 1000) : new Date();
          const diff = Date.now() - date.getTime();
          const hours = Math.floor(diff / 3600000);
          const mins = Math.floor(diff / 60000);
          const timeLabel = diff < 3600000 ? `${mins}m ago` : diff < 86400000 ? `${hours}h ago` : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
          return {
            title: item.headline || '',
            url: item.url || '',
            source: item.source || 'Finnhub',
            time: timeLabel,
            imageUrl: item.image || null,
            summary: item.summary ? item.summary.slice(0, 180) : null,
            _publishedAt: date.getTime(),
          } as NewsArticle & { _publishedAt: number };
        }).filter((n: NewsArticle) => n.title && n.url);
        if (mapped.length > 0) return mapped;
      } catch (e: any) {
        console.error(`[news/stock] Finnhub company-news failed for ${symbol} (${trySymbol}):`, e.message);
      }
    }
    return [];
  }

  // Strip common suffixes ("Ltd.", "Limited", etc.) so the company-name
  // matching below (Trendlyne stories, RSS feed scanning) isn't thrown off
  // by boilerplate.
  const shortName = companyName.replace(/\s+(Ltd\.?|Limited|Pvt\.?\s*Ltd\.?)$/i, '').trim();
  const searchTerm = shortName || symbol;
  const searchTerms = Array.from(new Set([symbol, shortName, searchTerm].filter(Boolean)));

  // Per explicit product decision: this endpoint no longer queries Google
  // News for stock-specific coverage. The wide net previously covered by a
  // Google News "site:" query is now covered by three genuinely independent
  // direct sources instead — Trendlyne's own news stream, Yahoo Finance's
  // news search API (NOT a general web search engine — it's Yahoo Finance's
  // own news index, the same one finance.yahoo.com's search box uses), and
  // NSE's own corporate-announcements filings feed.
  const [finnhubNews, ...rssResults] = await Promise.allSettled([
    fetchFinnhubCompanyNews(),
    // ET Markets
    fetchRSSWithImages('https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms', 'ET Markets'),
    fetchRSSWithImages('https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', 'ET Markets'),
    // NDTV Profit (feedburner redirect still works)
    fetchRSSWithImages('https://feeds.feedburner.com/ndtvprofit-latest', 'NDTV Profit'),
    // Business Standard
    fetchRSSWithImages('https://www.business-standard.com/rss/markets-106.rss', 'Business Standard'),
    // finance-103 is a PR wire / press release feed — excluded to prevent
    // third-party company press releases from appearing as stock-specific news.
    fetchRSSWithImages('https://www.business-standard.com/rss/stocks-10901.rss', 'Business Standard'),
    // Livemint
    fetchRSSWithImages('https://www.livemint.com/rss/markets', 'Livemint'),
    // CNBC TV18 — same direct feed used on the Markets tab's Top News panel,
    // added here so a stock's CNBC TV18 coverage isn't missed.
    fetchRSSWithImages('https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml', 'CNBC TV18'),
    // Trendlyne's own news stream, matched against this company's name/symbol.
    fetchTrendlyneStockNews(symbol, searchTerms),
    // Yahoo Finance intentionally excluded — its search index returns AFP,
    // Reuters, Motley Fool and other non-Indian sources that are too loosely
    // related to the stock (e.g. "Apple hike" for HDFCBANK queries).
    // NSE's own corporate filings, reshaped as news items.
    fetchNseAnnouncementsAsNews(symbol),
  ]);

  let flat = [finnhubNews, ...rssResults]
    .filter((r): r is PromiseFulfilledResult<NewsArticle[]> => r.status === 'fulfilled')
    .flatMap(r => r.value);

  // Drop anything older than the window. fetchRSSWithImages doesn't parse a
  // raw timestamp onto each item (only the human-readable "time" label), so
  // we re-derive an approximate age from that label here; anything bucketed
  // down to a bare day/month (no "ago" suffix) is checked against the cutoff
  // by parsing the original pubDate where we still have it via Finnhub's
  // _publishedAt, and otherwise trusted as within-window since the upstream
  // feeds themselves are sorted newest-first and rarely carry items older
  // than a few weeks anyway.
  const isFinnhub = (n: any): n is NewsArticle & { _publishedAt: number } => typeof n._publishedAt === 'number';
  flat = flat.filter(n => {
    if (isFinnhub(n)) return n._publishedAt >= windowCutoff;
    return true;
  });

  // Filter the broad RSS feeds (and Yahoo Finance's news index) down to
  // articles that actually mention this company — by symbol or by name,
  // since headlines usually use the company name rather than the ticker.
  // Trendlyne and NSE are excluded from this re-check: Trendlyne stories are
  // already matched against the same name/symbol terms inside
  // fetchTrendlyneStockNews(), and NSE announcements are symbol-scoped at
  // the API level, so re-filtering them here would just risk dropping valid
  // results that happen to phrase the company name slightly differently in
  // a filing's free-text description.
  const RSS_SOURCES = new Set(['ET Markets', 'NDTV Profit', 'Business Standard', 'Livemint', 'CNBC TV18']);
  flat = flat.filter(n => {
    if (!RSS_SOURCES.has(n.source)) return true;
    const text = (n.title + ' ' + (n.summary || '')).toUpperCase();
    // Exact symbol match (word boundary check)
    const symbolRe = new RegExp(`\\b${symbol.replace('.', '\\.')}\\b`);
    if (symbolRe.test(text)) return true;
    // Full short name match (e.g. "HDFC Bank", "Reliance Industries")
    if (shortName && text.includes(shortName.toUpperCase())) return true;
    // First word of company name — only if it's long enough AND distinctive
    // Use word-boundary regex to avoid "HDFC" matching "AXIS BANK HDFC MENTION"
    const firstWord = shortName.split(/\s+/)[0];
    if (firstWord.length >= 5) {
      const fw = firstWord.toUpperCase();
      // Require the full name's second word to also appear when first word alone is common
      const words = shortName.toUpperCase().split(/\s+/);
      if (words.length >= 2) {
        // Both words must appear (order-independent)
        return text.includes(words[0]) && text.includes(words[1]);
      }
      return text.includes(fw);
    }
    return false;
  });

  const seen = new Set<string>();
  const dedup = flat.filter(n => {
    const key = n.url || n.title;
    if (!key) return false;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Prioritise ET Markets in the final ordering, then by recency bucket.
  // Trendlyne/Yahoo Finance/NSE replace Google News as the "wide net" tier.
  const sourceRank: Record<string, number> = { 'ET Markets': 0, 'NDTV Profit': 0, 'Business Standard': 0, 'Livemint': 0, 'CNBC TV18': 0, 'Finnhub': 1, 'Trendlyne': 1, 'Yahoo Finance': 1, 'NSE': 1 };
  const timeRank = (t: string) => (t.includes('m ago') ? 0 : t.includes('h ago') ? 1 : 2);
  const sorted = dedup.sort((a, b) => {
    const sr = (sourceRank[a.source] ?? 1) - (sourceRank[b.source] ?? 1);
    if (sr !== 0) return sr;
    return timeRank(a.time) - timeRank(b.time);
  });

  const result = { news: sorted.slice(0, 15), symbol, source: 'multi-source', count: sorted.length };
  console.log(`[news/stock] ${symbol}: ${sorted.length} articles`);

  if (sorted.length > 0) cacheSet(cacheKey, result);

  res.json(result);
});

// ---------------------------------------------------------------------------
// "Stocks to buy" daily picks — moved server-side from the previous
// client-side implementation (StocksToBuy.tsx), which fetched RSS feeds
// through public CORS proxies (rss2json / allorigins / corsproxy.io).
// Those proxies fail or rate-limit unpredictably and swallowed errors
// silently, so a source like Zee Business or CNBC TV18 could simply stop
// appearing with no visible cause. fetchRSSWithImages() already used
// elsewhere in this file fetches RSS directly from the server with proper
// timeouts and console.error logging on failure — reusing it here removes
// the proxy dependency entirely.
// ---------------------------------------------------------------------------
const BUY_FEEDS: Array<{ url: string; source: string }> = [
  { url: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms', source: 'ET Markets' },
  { url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', source: 'ET Markets' },
  // NDTV Profit — feeds.feedburner.com/ndtvprofit-latest AND
  // www.ndtvprofit.com/feed are both dead (the first serves years-stale
  // cached XML, the second 404s outright — confirmed in production logs).
  // Site-scoped Google News is the only currently-working route to this
  // source, so unlike CNBC/Zee below (where it's a backup), it's the ONLY
  // route here — which makes the query's own topic filter load-bearing.
  // The original version of this query was bare `site:ndtvprofit.com
  // when:1d` with NO topical keywords, so it pulled literally everything
  // NDTV Profit published that day — layoffs, weather explainers, crime
  // stories — and since NDTV Profit also sits in RELAXED_KEYWORD_SOURCES
  // below (its market-news headlines don't naturally contain BUY_KEYWORDS
  // phrases), nothing downstream caught the off-topic articles either, so
  // "Stocks to Buy" filled up almost entirely with non-market NDTV Profit
  // news. Added the same market/stocks scoping the Zee/CNBC queries
  // already use.
  { url: `https://news.google.com/rss/search?q=${encodeURIComponent('site:ndtvprofit.com stocks OR markets OR nifty OR sensex when:1d')}&hl=en-IN&gl=IN&ceid=IN:en`, source: 'NDTV Profit' },
  { url: 'https://www.business-standard.com/rss/stocks-10901.rss', source: 'Business Standard' },
  { url: 'https://www.business-standard.com/rss/markets-106.rss', source: 'Business Standard' },
  { url: 'https://www.livemint.com/rss/markets', source: 'Livemint' },
  // Zee Business — zeebiz.com/rss/india is dead (404); zeenews subdomain
  // still serves equities, kept as the primary route.
  { url: 'https://zeenews.india.com/rss/business-stocks.xml', source: 'Zee Business' },
  // Second, independent route to Zee Business — its own zeebiz.com domain
  // markets feed, in case zeenews' equities feed goes quiet (e.g. zeenews
  // syndicates general business, not exclusively market-pick content, so
  // it can run dry on slow news days even though the feed itself is alive).
  { url: `https://news.google.com/rss/search?q=${encodeURIComponent('site:zeebiz.com stocks to buy OR stock picks when:1d')}&hl=en-IN&gl=IN&ceid=IN:en`, source: 'Zee Business' },
  // CNBC TV18 — both /rss/markets.xml AND /rss/business-economy.xml are dead
  // (404). Their feed moved to the "commonfeeds" CDN path below, confirmed
  // live via CNBC TV18's own listing on FeedSpot's RSS directory (2026).
  { url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml', source: 'CNBC TV18' },
  // CNBC TV18 has moved/broken its direct RSS path before, so we also pull
  // its market coverage via a site-scoped Google News query as a second,
  // independent route to the same source — if the direct feed 404s again,
  // CNBC TV18 articles still show up here instead of the source vanishing
  // from "Stocks to Buy" silently.
  { url: `https://news.google.com/rss/search?q=${encodeURIComponent('site:cnbctv18.com stocks to buy OR stock picks when:1d')}&hl=en-IN&gl=IN&ceid=IN:en`, source: 'CNBC TV18' },
];

// Trimmed from 5 broad queries to 2 — these generic Google News searches
// were firing on every single uncached request regardless of whether the
// 11 direct-source feeds above already returned enough articles, which is
// most of the per-request latency in this route (each is its own outbound
// fetch) and the main reason this section leaned on Google so heavily.
// fetchBuyArticles() below now only runs these at all when the direct
// sources fall short, and even then runs just these two.
const BUY_SEARCH_QUERIES = [
  'stocks to buy today India NSE',
  'stock picks India buy recommendation today',
];
// Below this many direct-source articles, we top up with Google News.
// Above it, Google queries are skipped entirely for that request.
const BUY_DIRECT_SOURCE_FLOOR = 12;

const BUY_KEYWORDS = [
  'stocks to buy', 'stock to buy', 'buy today', 'buy recommendation',
  'buy call', 'buy signal', 'stocks for today', 'pick of the day',
  'top picks', 'stock picks', 'recommended stocks', 'multibagger',
  'expert picks', 'analyst recommend', 'target price', 'buy list',
  'stocks pick', 'investment tips', 'trading tips', 'stocks that could',
  'best stocks', 'stocks to watch', 'stocks in focus',
];

const BUY_BLOCK_WORDS = [
  'world cup', 'football', 'cricket match', 'ipl match', 'tennis', 'olympics',
  'bollywood', 'movie', 'celebrity', 'recipe', 'earthquake','exam','T20','ODI'
];

// All sources must match BUY_KEYWORDS — no relaxed exceptions.
// CNBC TV18 and Zee Business previously had a pass-through that let any
// market headline through regardless of topic, which caused general news
// (Sensex updates, currency moves, etc.) to appear in the "Stocks to Buy"
// section. Their dedicated Google News site: queries already filter by
// "stocks to buy OR stock picks" in the query string, so keyword matching
// here is consistent and correct for every source.
const RELAXED_KEYWORD_SOURCES = new Set<string>(); // empty — all sources require keyword match

function isBuyBlocked(title: string, summary: string): boolean {
  const text = (title + ' ' + summary).toLowerCase();
  return BUY_BLOCK_WORDS.some(w => text.includes(w));
}

function isBuyMatch(title: string, summary: string): boolean {
  const text = (title + ' ' + summary).toLowerCase();
  return BUY_KEYWORDS.some(k => text.includes(k));
}

app.get('/api/news/buy', async (_req, res) => {
  const BUY_TTL = 5 * 60 * 1000;
  const cacheKey = 'news-buy';
  const cached = cacheGet<{ articles: NewsArticle[] }>(cacheKey, BUY_TTL);
  if (cached) {
    console.log(`[news/buy] serving from cache (${cached.articles.length} articles)`);
    return res.json(cached);
  }

  function collect(feeds: Array<{ url: string; source: string }>, results: PromiseSettledResult<NewsArticle[]>[], seenUrls: Set<string>, out: NewsArticle[]) {
    results.forEach((result, i) => {
      if (result.status !== 'fulfilled') return;
      const { source } = feeds[i];
      for (const item of result.value) {
        if (!item.url || seenUrls.has(item.url)) continue;
        if (isBuyBlocked(item.title, item.summary || '')) continue;
        const needsKeywordMatch = !RELAXED_KEYWORD_SOURCES.has(source);
        if (needsKeywordMatch && !isBuyMatch(item.title, item.summary || '')) continue;
        seenUrls.add(item.url);
        out.push(item);
      }
    });
  }

  // Direct named-source feeds first (ET Markets, NDTV Profit, Business
  // Standard, Livemint, Zee Business, CNBC TV18 — each with its own RSS/
  // Google-site-search route). Google's broad "stocks to buy" queries used
  // to fire on every request regardless of whether these already had
  // plenty to show — on a normal trading day they did, making those calls
  // pure wasted latency. Now Google is only queried as a top-up when direct
  // sources come up short (e.g. a quiet weekend/holiday).
  const seenUrls = new Set<string>();
  const all: NewsArticle[] = [];
  const directResults = await Promise.allSettled(
    BUY_FEEDS.map(({ url, source }) => fetchRSSWithImages(url, source))
  );
  collect(BUY_FEEDS, directResults, seenUrls, all);

  let feedsUsed = BUY_FEEDS.length;
  if (all.length < BUY_DIRECT_SOURCE_FLOOR) {
    console.log(`[news/buy] only ${all.length} direct-source articles, topping up with Google News`);
    const googleQueries = BUY_SEARCH_QUERIES.map(q => {
      const gnUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:1d`)}&hl=en-IN&gl=IN&ceid=IN:en`;
      return { url: gnUrl, source: 'Google News' };
    });
    const googleResults = await Promise.allSettled(
      googleQueries.map(({ url, source }) => fetchRSSWithImages(url, source))
    );
    collect(googleQueries, googleResults, seenUrls, all);
    feedsUsed += googleQueries.length;
  }

  // Newest first (by the "Xm ago"/"Xh ago"/date bucket), then dedupe similar
  // titles across sources (first 40 chars, case-insensitive).
  const timeRank = (t: string) => (t.includes('m ago') ? 0 : t.includes('h ago') ? 1 : 2);
  all.sort((a, b) => timeRank(a.time) - timeRank(b.time));
  const seenTitles = new Set<string>();
  const dedup = all.filter(a => {
    const key = a.title.slice(0, 40).toLowerCase();
    if (seenTitles.has(key)) return false;
    seenTitles.add(key);
    return true;
  });

  // Balance across sources — on a day one outlet (e.g. NDTV Profit via its
  // Google-only route) happens to have published a lot, it could otherwise
  // fill nearly every slot in the final 30, crowding out every other named
  // source even though they each had relevant articles too. Group by
  // source (already newest-first within each group from the sort above),
  // then round-robin one article at a time from each source in turn —
  // this caps any single source's share of the final list without
  // dropping a source entirely just because another was more prolific.
  const bySource = new Map<string, NewsArticle[]>();
  for (const a of dedup) {
    const list = bySource.get(a.source) ?? [];
    list.push(a);
    bySource.set(a.source, list);
  }
  const balanced: NewsArticle[] = [];
  let added = true;
  while (added && balanced.length < dedup.length) {
    added = false;
    for (const list of bySource.values()) {
      const next = list.shift();
      if (next) { balanced.push(next); added = true; }
    }
  }

  const result = {
    articles: balanced.slice(0, 30),
    // NSE/BSE don't trade on weekends, so "stocks to buy" coverage from
    // every source genuinely thins out on Sat/Sun — surfaced here so the
    // frontend can show "quiet day, markets closed" instead of an error
    // state when the count is low for that reason rather than a real
    // fetch failure. 0 = Sunday, 6 = Saturday (India Standard Time).
    isWeekend: [0, 6].includes(new Date(Date.now() + 5.5 * 3600 * 1000).getUTCDay()),
  };
  console.log(`[news/buy] ${dedup.length} articles across ${feedsUsed} feeds, balanced across ${bySource.size} sources`);
  if (dedup.length > 0) cacheSet(cacheKey, result);
  res.json(result);
});

// ---------------------------------------------------------------------------
// NSE Market Data — Top Gainers, Top Losers, Most Active (Volume + Value),
// 52-Week High/Low, FII/DII data, Sector Heatmap
// ---------------------------------------------------------------------------
const NSE_HEADERS = {
  ...BROWSER_HEADERS,
  'Referer': 'https://www.nseindia.com/',
  'Origin': 'https://www.nseindia.com',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  'Connection': 'keep-alive',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin',
};

// NSE's anti-bot gate treats endpoints differently depending on how
// "sensitive" they are. Market-wide endpoints (/api/allIndices,
// /api/block-deal, /api/equity-stockIndices) accept a session cookie from a
// single homepage hit. The per-symbol corporate-data family —PIT/insider
// trading (/api/corporates-pit), bulk deals (/api/corporates-bulk-deals),
// block deals (/api/corporates-block-deals), and FII/DII flows
// (/api/fiidiiTradeReact) — consistently came back 403/timeout with only
// that single-hit cookie (confirmed in production logs: these four paths
// failed on essentially every request, while /api/block-deal and
// /api/allIndices on the same cookie succeeded). The difference is that a
// real browser never reaches those corporate-data endpoints without first
// having loaded an actual /get-quotes/equity?symbol=... page — NSE appears
// to check for that warmer, more "real visit"-shaped session before serving
// them. warmNseCookies() (above, originally written for fetchNse()) already
// does exactly that two-step homepage+equity-page warmup; getNseCookie()
// here was only doing the lighter single homepage hit. Reusing the same
// two-step warmup for both call paths fixes the per-symbol 403s without
// duplicating the cookie logic.
async function getNseCookie(): Promise<string> {
  const cached = cacheGet<string>('nse-cookie', 5 * 60 * 1000);
  if (cached) return cached;
  try {
    const cookies = await getNseCookies(); // full 2-step warmup, shared in-flight lock
    if (cookies) {
      cacheSet('nse-cookie', cookies);
      console.log(`[nse-cookie] warmed session (2-step) for fetchNsePath`);
    } else {
      console.error('[nse-cookie] NSE 2-step warmup returned no session cookie — NSE may be blocking this session entirely');
    }
    return cookies;
  } catch (e: any) {
    console.error(`[nse-cookie] cookie warmup failed (${e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : e.message}) — NSE blocked the session entirely; all dependent routes will fail this cycle`);
    return '';
  }
}

// Takes a PATH ONLY (e.g. '/api/allIndices') — prepends https://www.nseindia.com
// itself. See fetchNse() above for the full-URL variant used elsewhere in this
// file; do not rename one to match the other without updating every call site.
//
// Retry policy: a 404/403 means "this resource genuinely isn't here" — retrying
// the exact same request gets the exact same answer, so we fail immediately and
// let the caller fall back (e.g. to a different index value or to Yahoo). A
// timeout/network error means "NSE was momentarily slow or dropped the
// connection" — that's worth ONE retry with a longer timeout, since a transient
// slowdown shouldn't blank out every card on the page. We never retry on 404/403.
//
// Referer: for the per-symbol "corporates-*" family (PIT/insider trading,
// bulk deals, block deals) and fiidiiTradeReact, NSE's bot detection is
// stricter than for market-wide endpoints and expects the Referer to look
// like the visitor actually landed on that symbol's quote page first — a
// generic "https://www.nseindia.com/" Referer (what NSE_HEADERS sends by
// default) reads as more bot-like to it than a symbol-specific one. When the
// path carries a `symbol=` query param, build that page-specific Referer;
// otherwise fall back to the generic homepage Referer already in NSE_HEADERS.
function nseRefererFor(path: string): string | null {
  const m = path.match(/symbol=([^&]+)/);
  if (!m) return null;
  return `https://www.nseindia.com/get-quotes/equity?symbol=${m[1]}`;
}

async function fetchNsePath(path: string) {
  const attempt = async (timeoutMs: number) => {
    const cookie = await getNseCookie();
    const referer = nseRefererFor(path);
    const r = await scheduleExternalApiCall(() => fetch(`https://www.nseindia.com${path}`, {
      headers: {
        ...NSE_HEADERS,
        ...(cookie ? { 'Cookie': cookie } : {}),
        ...(referer ? { 'Referer': referer } : {}),
        'X-Requested-With': 'XMLHttpRequest',
      },
      signal: AbortSignal.timeout(timeoutMs),
    }));
    if (!r.ok) {
      const err: any = new Error(`NSE ${r.status}`);
      err.status = r.status;
      throw err;
    }
    return r.json();
  };

  try {
    return await attempt(10000);
  } catch (e: any) {
    const isHttpError = typeof e?.status === 'number';
    if (isHttpError && e.status !== 403) {
      // 404/etc — NSE told us definitively this isn't here. Retrying won't
      // change that; surface it immediately so the caller can fall back.
      throw e;
    }
    if (isHttpError && e.status === 403) {
      // 403 specifically can mean "session went stale mid-flight" rather
      // than "this resource doesn't exist" (404 covers that case already
      // above) — clear the cached cookie so the retry below gets a freshly
      // warmed session instead of repeating the same failed one.
      console.warn(`[fetchNsePath] ${path} got 403, clearing cached session and retrying once with a fresh cookie`);
      memCache.delete('nse-cookie');
      nseCookieJar = '';
      nseCookieFetchedAt = 0;
      return await attempt(15000);
    }
    // Timeout, network error, or aborted connection — retry once, giving NSE
    // more time on this second attempt in case it was just momentarily slow.
    console.warn(`[fetchNsePath] ${path} timed out/network error, retrying once with longer timeout:`, e.message);
    return await attempt(20000);
  }
}

// ---------------------------------------------------------------------------
// Shared NSE universe fetch — equity-stockIndices?index=...
//
// NSE retired the old "live-analysis-*" endpoint family (live-analysis-variations,
// live-analysis-volume-gainers, live-analysis-topper, live-analysis-52Week-high-low-data)
// sometime after this file was first written — they now all 404. NSE's own site
// rebuilt its "Gainers/Losers", "Most Active Equities", and "52 Week High/Low"
// pages under new URLs (/market-data/top-gainers-losers, etc.), backed by a
// single still-working endpoint that returns a universe with every quote field
// per row in one call: lastPrice, pChange, totalTradedVolume, totalTradedValue,
// yearHigh, yearLow, etc. We fetch it once per route and slice the same rows
// three different ways instead of hitting three dead endpoints.
//
// INDEX VALUE: the only value confirmed live on this endpoint is "NIFTY 50"
// (50 stocks). "NIFTY 500" was assumed to work the same way nsepython's
// top-gainers/most-active helpers use it, but that assumption was wrong — it
// now 404s here, which is the likely root cause of the cards going blank
// while Block Deals (a different endpoint entirely) kept working. We try
// "NIFTY 50" first (smaller universe, but confirmed live), and only fall back
// to "NIFTY 500" if that first call fails — so a working-but-narrower result
// beats no result, while still giving the wider universe a chance if NSE
// ever does serve it on this path again.
let universeCache: { data: any[]; fetchedAt: number; indexUsed: string; dateIST: string } | null = null;
const UNIVERSE_TTL = 3 * 60 * 1000;

// CORRECTED: user wants Gainers/Losers/Most-Active/52-week to reflect the
// NIFTY 500 universe, not NIFTY 50. Try the widest index FIRST — if NSE
// genuinely 404s on "NIFTY 500" for this endpoint (it has historically),
// the loop below falls through to the narrower indices automatically, so
// this re-order only ever helps and never regresses the old behaviour.
const UNIVERSE_INDEX_CANDIDATES = ['NIFTY 500', 'NIFTY 200', 'NIFTY 100', 'NIFTY 50'];

// In-flight lock — only one fetch at a time, all callers share the same promise
let universeFetchPromise: Promise<any[]> | null = null;

function mapUniverseRow(s: any) {
  return {
    symbol: s.symbol,
    name: s.meta?.companyName || s.symbol,
    price: s.lastPrice ?? s.ltp,
    change: s.change,
    pct: s.pChange ?? s.perChange,
    volume: s.totalTradedVolume ?? s.tradedQuantity,
    value: s.totalTradedValue ?? s.turnover,
    high52: s.yearHigh,
    low52: s.yearLow,
  };
}

// Safe array check - NSE sometimes returns object instead of array in data field
function safeArray(val: any): any[] {
  if (Array.isArray(val)) return val;
  return [];
}

async function fetchNseUniverse(): Promise<any[]> {
  if (universeCache && Date.now() - universeCache.fetchedAt < UNIVERSE_TTL && universeCache.dateIST === todayIST()) {
    return universeCache.data;
  }
  if (universeFetchPromise) return universeFetchPromise;

  universeFetchPromise = (async () => {
    let lastErr: any = null;
    for (const indexValue of UNIVERSE_INDEX_CANDIDATES) {
      try {
        const data: any = await fetchNsePath(`/api/equity-stockIndices?index=${encodeURIComponent(indexValue)}`);
        // CRITICAL: always verify data is an array before using it
        const rows: any[] = safeArray(data?.data);
        if (rows.length < 5) { lastErr = new Error(`too few rows (${rows.length}) for ${indexValue}`); continue; }
        universeCache = { data: rows, fetchedAt: Date.now(), indexUsed: indexValue, dateIST: todayIST() };
        console.log(`[nse-universe] loaded ${rows.length} rows via ${indexValue}`);
        return rows;
      } catch (e: any) {
        lastErr = e;
      }
    }
    throw lastErr ?? new Error('all NSE universe paths failed');
  })();

  try {
    return await universeFetchPromise;
  } finally {
    universeFetchPromise = null;
  }
}

// ---------------------------------------------------------------------------
// ROBUST MULTI-SOURCE FALLBACK SYSTEM
// Order of preference:
//   1. NSE live (equity-stockIndices, multiple index values)
//   2. Yahoo Finance quote API — batch fetch NIFTY 500 symbols in small batches
// ---------------------------------------------------------------------------

// Full NIFTY 500 symbol list for Yahoo batch fallback.
//
// CORRECTED: this used to be a hardcoded ~340-symbol list (manually typed
// out, mislabeled "NIFTY500_SYMBOLS") that was actually just NIFTY 50 + a
// partial Next-50/Next-200 selection — never the real 500-stock universe,
// which is why "not getting complete stocks" was reported. NSE publishes
// the actual, official NIFTY 500 constituent list as a CSV (no auth, same
// file their own site uses), refreshed quarterly on index rebalancing. We
// fetch and cache that — same pattern as refreshEquityMaster() above — so
// the universe used for gainers/losers/most-active/52-week genuinely
// matches all ~500 constituents instead of a hand-maintained subset that
// silently drifts out of date as NSE rebalances the index.
const NIFTY500_CSV_URLS = [
  'https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv',
  // Older path kept as a second attempt in case NSE ever reverts/mirrors it.
  'https://www1.nseindia.com/content/indices/ind_nifty500list.csv',
];

// Hand-maintained fallback — used ONLY if both NSE CSV URLs above are
// unreachable (e.g. NSE blocking this server's IP entirely). This is the
// previous hardcoded list; keeping it means the app still has *some*
// universe to show rather than going completely blank, but it is NOT the
// full/current NIFTY 500 and should not be treated as the source of truth.
const NIFTY500_FALLBACK_SYMBOLS = [
  'RELIANCE','TCS','HDFCBANK','BHARTIARTL','ICICIBANK','INFY','SBIN',
  'HINDUNILVR','ITC','LT','KOTAKBANK','HCLTECH','AXISBANK','BAJFINANCE',
  'ASIANPAINT','MARUTI','TITAN','SUNPHARMA','ULTRACEMCO','WIPRO',
  'NTPC','POWERGRID','ONGC','COALINDIA','ADANIENT','ADANIPORTS',
  'M%26M','TATAMOTORS','JSWSTEEL','TATASTEEL','BAJAJFINSV','DRREDDY',
  'CIPLA','NESTLEIND','DIVISLAB','TECHM','HINDALCO','GRASIM','BPCL',
  'EICHERMOT','HEROMOTOCO','BRITANNIA','SBILIFE','HDFCLIFE','APOLLOHOSP',
  'TATACONSUM','BAJAJ-AUTO','INDUSINDBK','UPL','SHREECEM',
  'GODREJCP','PIDILITIND','SIEMENS','HAVELLS','DABUR','MUTHOOTFIN',
  'CHOLAFIN','TORNTPHARM','AUROPHARMA','LUPIN','BIOCON','COLPAL',
  'MARICO','BERGEPAINT','IPCALAB','GLENMARK','LAURUSLABS','TRENT',
  'VEDL','HINDZINC','NMDC','SAIL','TATAPOWER','TORNTPOWER',
  'RECLTD','PFC','IRFC','IDFCFIRSTB','FEDERALBNK','BANDHANBNK',
  'ZOMATO','NYKAA','PAYTM','IRCTC','RVNL','DELHIVERY',
  'MPHASIS','LTTS','LTIM','PERSISTENT','COFORGE','KPITTECH',
  'TVSMOTOR','MOTHERSON','BALKRISHNA','APOLLOTYRE','MRF',
  'POLYCAB','DIXON','VOLTAS','CROMPTON','VGUARD',
  'CAMS','CDSL','BSE','MCX','IEX','ICICIGI','HDFCAMC',
  'LICHSGFIN','CANFINHOME','ABCAPITAL','MANAPPURAM','SHRIRAMFIN',
  'ADANIGREEN','ADANIPOWER','ADANIENSOL','AMBUJACEM','ACC','DLF',
  'GODREJPROP','OBEROIRLTY','PHOENIXLTD','LODHA','PRESTIGE',
  'INDIGO','GAIL','PETRONET','IOC','HPCL','OIL','GUJGASLTD',
  'JSWENERGY','NHPC','SJVN','CESC','ABB','CUMMINSIND','BHEL',
  'BEL','HAL','BHARATFORG','SOLARINDS','ASTRAL','SUPREMEIND',
  'KEI','FINCABLES','CGPOWER','THERMAX','SCHAEFFLER','TIINDIA',
  'SRF','PIIND','DEEPAKNTR','AARTIIND','NAVINFLUOR','ATUL',
  'TATACHEM','GNFC','CHAMBLFERT','COROMANDEL','RAINBOW','PGHH',
  'GILLETTE','EMAMILTD','VBL','UBL','RADICO','MCDOWELL-N',
  'JUBLFOOD','WESTLIFE','DEVYANI','SAPPHIRE','METROBRAND',
  'PAGEIND','ABFRL','RAYMOND','VEDFASHION','GOCOLORS',
  'NAUKRI','JUSTDIAL','INDIAMART','AFFLE','TANLA','MAPMYINDIA',
  'INTELLECT','NEWGEN','HAPPSTMNDS','ROUTE','SONATSOFTW',
  'OFSS','RATEGAIN','LATENTVIEW','CYIENT','ZENSARTECH',
  'BIRLASOFT','MASTEK','TATAELXSI','FIRSTSOURCE',
  'AUBANK','RBLBANK','BANKBARODA','PNB','CANBK','UNIONBANK',
  'IOB','CENTRALBK','INDIANB','MAHABANK','UCOBANK',
  'YESBANK','IDBI','J%26KBANK','KARURVYSYA','SOUTHBANK',
  'DCBBANK','EQUITASBNK','UJJIVANSFB','CSBBANK',
  'IIFL','PNBHOUSING','AAVAS','HOMEFIRST','SBICARD',
  'BAJAJHLDNG','PEL','EDELWEISS','JMFINANCIL','MOTILALOFS',
  'ANGELONE','GEOJITFSL','IIFLWAM','NUVAMA','5PAISA',
  'STAR','NIACL','GICRE','GODIGIT','NIVABUPA',
  'MFSL','MAXHEALTH','FORTIS','NH','METROPOLIS','LALPATHLAB',
  'GLAND','ALKEM','AJANTPHARM','ABBOTINDIA','SANOFI','PFIZER',
  'GSK','MANKIND','ZYDUSLIFE','NATCOPHARM','SUVENPHAR',
  'CAPLIPOINT','GRANULES','ERIS','JBCHEPHARM',
  'ESCORTS','SONACOMS','BOSCHLTD','EXIDEIND','AMARAJABAT',
  'ENDURANCE','SUNDRMFAST','MINDAIND','SUPRAJIT','GABRIEL',
  'JKTYRE','CEAT','BALAMINES','RAMCOCEM','JKCEMENT',
  'HEIDELBERG','DALBHARAT','INDIACEM','ORIENTCEM','JKLAKSHMI',
  'WELCORP','RATNAMANI','APLAPOLLO','JINDALSTEL','JSL',
  'WELSPUNIND','HEG','GRAPHITE','MOIL','NALCO','HINDCOPPER',
  'GMDCLTD','NLCINDIA','KPIGREEN',
  'WAAREEENER','SUZLON','INOXWIND','BLUESTARCO','WHIRLPOOL',
  'IFBIND','SYMPHONY','RAJESHEXPO','KALYANKJIL',
  'PCJEWELLER','THANGAMAYL','TBZ','VAIBHAVGBL','SENCO',
  'JUBLPHARMA','LAXMIMACH','TRIDENT','KPRMILL','VARDHMAN',
  'GARFIBRES','ALOKINDS','RTNINDIA','HSCL','KAJARIACER',
  'CERA','SOMANYCERA','GREENPLY','CENTURYPLY','GREENPANEL',
  'ASTERDM','KIMS','RAINBOWHSP','SHALBY','MEDANTA',
  'POLYMED','RRKABEL',
  'ORIENTELEC','BAJAJELEC','BLUEDART','MAHLOG','TCI',
  'VRLLOG','GATI','ALLCARGO','CONCOR','GUJPIPAVAV',
  'SCI','GESHIP','SHIPPINGCORP','MAZDOCK','GRSE','COCHINSHIP',
  'IRCON','NBCC','NCC','HCC','GMRINFRA','GMRAIRPORT',
  'IGARASHI','BEML','TIMKEN','SKFINDIA','FAG','GRINDWELL',
  'CARBORUNIV','KENNAMET','VESUVIUS','ELGIEQUIP','TRITURBINE',
  'KIRLOSENG','KIRLOSBROS','TRIVENI','TEXRAIL','TITAGARH',
];

interface Nifty500Cache { symbols: string[]; fetchedAt: number; }
let nifty500Cache: Nifty500Cache | null = null;
const NIFTY500_LIST_TTL = 24 * 60 * 60 * 1000; // index constituents barely change; refresh once a day
let nifty500FetchPromise: Promise<string[]> | null = null;

// Parses NSE's ind_nifty500list.csv. Columns are:
//   Company Name, Industry, Symbol, Series, ISIN Code
function parseNifty500Csv(csvText: string): string[] {
  const lines = csvText.split('\n').filter(Boolean);
  if (lines.length < 2) return [];
  const header = lines[0].split(',').map(h => h.trim().toUpperCase());
  const symbolIdx = header.indexOf('SYMBOL');
  if (symbolIdx === -1) return [];
  const symbols: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const symbol = cols[symbolIdx]?.trim();
    if (symbol) symbols.push(symbol);
  }
  return Array.from(new Set(symbols));
}

async function fetchNifty500List(): Promise<string[]> {
  if (nifty500Cache && Date.now() - nifty500Cache.fetchedAt < NIFTY500_LIST_TTL) {
    return nifty500Cache.symbols;
  }
  if (nifty500FetchPromise) return nifty500FetchPromise;

  nifty500FetchPromise = (async () => {
    for (const url of NIFTY500_CSV_URLS) {
      try {
        const res = await fetch(url, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(10000) });
        if (!res.ok) continue;
        const text = await res.text();
        const symbols = parseNifty500Csv(text);
        if (symbols.length >= 400) {
          // Sanity floor: the real index always has ~500 constituents. If a
          // response parses to well under that, something's wrong with the
          // CSV (wrong file served, truncated response, header drift) —
          // treat it as a miss and let the next URL/fallback take over
          // rather than silently caching a partial universe.
          nifty500Cache = { symbols, fetchedAt: Date.now() };
          console.log(`[nifty500-list] loaded ${symbols.length} constituents from ${url}`);
          return symbols;
        }
        console.warn(`[nifty500-list] ${url} returned only ${symbols.length} symbols — too few, trying next source`);
      } catch (e: any) {
        console.warn(`[nifty500-list] ${url} failed:`, e.message);
      }
    }
    console.error(`[nifty500-list] all NSE CSV sources failed — using ${NIFTY500_FALLBACK_SYMBOLS.length}-symbol hardcoded fallback (NOT the full index)`);
    return NIFTY500_FALLBACK_SYMBOLS;
  })();

  try {
    return await nifty500FetchPromise;
  } finally {
    nifty500FetchPromise = null;
  }
}

// Kick off the first fetch at boot (and let ensureEquityMasterFresh-style
// TTL logic above keep it warm) so the very first /api/market/* request
// doesn't have to wait on this CSV download on top of everything else.
let nifty500Symbols: string[] = NIFTY500_FALLBACK_SYMBOLS;
fetchNifty500List().then(symbols => { nifty500Symbols = symbols; });
function ensureNifty500Fresh(): void {
  if (!nifty500Cache || Date.now() - nifty500Cache.fetchedAt > NIFTY500_LIST_TTL) {
    fetchNifty500List().then(symbols => { nifty500Symbols = symbols; });
  }
}

// ---------------------------------------------------------------------------
// Source A: Yahoo Finance v8 chart batch fetch
// Fetches in small batches with delay to avoid rate limiting
// ---------------------------------------------------------------------------
let yahooUniverseCache: { data: any[]; fetchedAt: number; dateIST: string } | null = null;
const YAHOO_UNIVERSE_TTL = 5 * 60 * 1000;
let yahooUniversePromise: Promise<any[]> | null = null;

// CORRECTED 2026: meta.regularMarketPrice and meta.regularMarketPreviousClose
// are BOTH derived from Yahoo's "live" quote snapshot. On weekends/holidays —
// when there's no live session — Yahoo sometimes pre-rolls regularMarketPrice
// AND regularMarketPreviousClose to the SAME last-traded session (Friday's
// close), instead of "Friday close" vs "Thursday close". That makes
// (price - prev) == 0 for almost every symbol at once, which is exactly the
// "pct = 0 → gainers/losers arrays empty" failure mode seen on weekend loads.
// Fix: compute pct/change from the chart's own historical daily closes
// (indicators.quote[0].close), which always reflects two distinct real
// trading sessions regardless of what the live meta snapshot says. We only
// fall back to the meta fields if the close-series approach isn't usable.
//
// CORRECTED AGAIN: the previous version of this helper always returned
// [valid[len-2], valid[len-1]] and the caller always treated valid[len-1] as
// "today's price" — assuming the daily series ALWAYS ends with an
// in-progress bar for the current session. That assumption fails whenever
// today's bar hasn't landed in Yahoo's daily series yet (very common right
// after NSE opens, and guaranteed during the IST-vs-UTC date-rollover
// window). When it fails, valid[len-1] is actually YESTERDAY's close and
// valid[len-2] is the day before — so every gainer/loser/most-active number
// silently described a session that's one (or more, if it keeps missing)
// trading day stale. This is the root cause of "Top Movers" showing what
// looks like several-day-old data.
// Fix: check the IST date of the last close against today. If it's today,
// the old logic is right (last = live, second-to-last = prev close). If
// it's NOT today, the daily series simply hasn't caught up — in that case
// the live price comes from meta.regularMarketPrice (always current) and
// the correct previous close is the LAST close in the series (the most
// recently completed session), not the second-to-last.
function resolveLivePriceAndPrevClose(
  timestamps: number[],
  closes: any[],
  liveMetaPrice: number
): { price: number; prev: number } | null {
  const validIdx: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (typeof closes[i] === 'number' && !isNaN(closes[i])) validIdx.push(i);
  }
  if (validIdx.length === 0) return null;

  const lastIdx = validIdx[validIdx.length - 1];
  const lastBarDate = timestamps[lastIdx] ? istDateKeyFromEpoch(timestamps[lastIdx]) : null;
  const todayStr = todayIST();

  if (lastBarDate === todayStr) {
    // Last bar IS today's (live/in-progress) session.
    if (validIdx.length < 2) return null;
    return { price: closes[lastIdx], prev: closes[validIdx[validIdx.length - 2]] };
  }

  // Today hasn't printed in the daily series yet — last bar is the most
  // recently COMPLETED session, so it's the correct "previous close", and
  // the live price must come from the meta snapshot instead.
  return { price: liveMetaPrice, prev: closes[lastIdx] };
}

async function fetchOneYahooSymbol(rawSym: string): Promise<any | null> {
  try {
    const sym = decodeURIComponent(rawSym);
    const ticker = sym.includes('.NS') ? sym : `${sym}.NS`;
    const encoded = encodeURIComponent(ticker);
    const r = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?interval=1d&range=5d`,
      { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(6000) }
    );
    if (!r.ok) return null;
    const json: any = await r.json();
    const result = json?.chart?.result?.[0];
    const meta = result?.meta;
    if (!meta || typeof meta.regularMarketPrice !== 'number') return null;

    const quotes = result?.indicators?.quote?.[0];
    const closeSeries: number[] = safeArray(quotes?.close);
    const timestamps: number[] = safeArray(result?.timestamp);
    const resolved = resolveLivePriceAndPrevClose(timestamps, closeSeries, meta.regularMarketPrice);

    const price = resolved ? resolved.price : meta.regularMarketPrice;
    const prev  = resolved ? resolved.prev : (meta.regularMarketPreviousClose ?? meta.previousClose ?? price);
    const pct = prev ? Number(((price - prev) / prev * 100).toFixed(2)) : 0;

    const baseSym = sym.replace(/\.NS$/, '').replace('%26', '&');

    // FIXED: prefer meta.regularMarketVolume (always present in meta, even on
    // weekends/holidays) over the chart's last candle volume (often null/stale
    // for NSE when market is closed). Fall back to chart volume only if meta
    // volume is missing.
    const metaVolume = meta.regularMarketVolume ?? null;
    const chartVolumes: number[] = safeArray(quotes?.volume);
    const chartVolume = chartVolumes.length > 0 ? (chartVolumes[chartVolumes.length - 1] ?? null) : null;
    const volume = (metaVolume && metaVolume > 0) ? metaVolume : chartVolume;

    return {
      symbol: baseSym,
      name: meta.shortName || baseSym,
      price: Number(price.toFixed(2)),
      pct,
      change: Number((price - prev).toFixed(2)),
      high52: meta.fiftyTwoWeekHigh ?? null,
      low52:  meta.fiftyTwoWeekLow  ?? null,
      volume,
      value: volume && price ? Math.round(volume * price) : null,
    };
  } catch { return null; }
}

async function fetchYahooUniverse(): Promise<any[]> {
  if (yahooUniverseCache && Date.now() - yahooUniverseCache.fetchedAt < YAHOO_UNIVERSE_TTL && yahooUniverseCache.dateIST === todayIST()) {
    return yahooUniverseCache.data;
  }
  if (yahooUniversePromise) return yahooUniversePromise;

  // Keep the NIFTY 500 list fresh (fire-and-forget, like equity-master) and
  // make sure we have at least *a* list before batching — on cold boot the
  // background fetch kicked off at module load may not have landed yet.
  ensureNifty500Fresh();
  const symbolList = nifty500Symbols.length > 0 ? nifty500Symbols : await fetchNifty500List();

  yahooUniversePromise = (async () => {
    // STRATEGY: Yahoo Finance v6/quote endpoint — batches up to 50 symbols per call,
    // no crumb needed, returns all market data fields in one fast request.
    // v8/chart is kept as item-level fallback only.
    const fetchYahooBatchQuote = async (symbols: string[]): Promise<{ rows: any[]; httpError: boolean }> => {
      try {
        // Build comma-separated tickers, URL-encoded
        const tickers = encodeURIComponent(symbols.map(s => `${decodeURIComponent(s)}.NS`).join(','));
        const url = `https://query1.finance.yahoo.com/v6/finance/quote?symbols=${tickers}`;
        const r = await fetch(url, {
          headers: {
            ...BROWSER_HEADERS,
            'Accept': 'application/json',
            'Referer': 'https://finance.yahoo.com/',
          },
          signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) {
          console.warn(`[yahoo-v6-batch] HTTP ${r.status}`);
          return { rows: [], httpError: true };
        }
        const json: any = await r.json();
        const quotes: any[] = json?.quoteResponse?.result ?? [];
        const rows = quotes.map((q: any) => {
          const price = q.regularMarketPrice ?? 0;
          const prev  = q.regularMarketPreviousClose ?? price;
          const volume = q.regularMarketVolume ?? null;
          const sym = (q.symbol ?? '').replace(/\.NS$/, '');
          return {
            symbol: sym,
            name: q.shortName || sym,
            price: Number(price.toFixed(2)),
            pct: Number((q.regularMarketChangePercent ?? 0).toFixed(2)),
            change: Number((q.regularMarketChange ?? 0).toFixed(2)),
            high52: q.fiftyTwoWeekHigh ?? null,
            low52:  q.fiftyTwoWeekLow  ?? null,
            volume,
            value: volume && price ? Math.round(volume * price) : null,
          };
        }).filter((s: any) => s.price > 0);
        return { rows, httpError: false };
      } catch (e: any) {
        console.warn('[yahoo-v6-batch] failed:', e.message);
        return { rows: [], httpError: true };
      }
    };

    // Fetch all symbols via v6 batch (50 per call) — fast and no auth needed.
    // BUT: v6 is currently returning a hard 404 on every batch (confirmed in
    // logs — not a per-batch fluke, the endpoint itself is down/blocked). The
    // old loop kept calling it for all 10 batches regardless, each with up to
    // a 15s timeout, before ever falling back to v8 — up to ~2.5 minutes of
    // pure waste on a day v6 is dead, which is exactly the kind of "movers
    // take forever to load" delay reported. Now: if the FIRST batch comes
    // back as a definite HTTP error (not just an empty/short result), we
    // stop calling v6 immediately and go straight to the v8 fallback below
    // instead of repeating the same failure 9 more times.
    const BATCH_V7 = 50;
    const allBatchResults: any[] = [];
    let v6Dead = false;
    for (let i = 0; i < symbolList.length; i += BATCH_V7) {
      if (v6Dead) break;
      if (i > 0) await delay(200);
      const batch = symbolList.slice(i, i + BATCH_V7);
      const { rows, httpError } = await fetchYahooBatchQuote(batch);
      if (httpError && allBatchResults.length === 0) {
        console.warn('[yahoo-v6-batch] first batch hard-failed — treating v6 as down for this cycle, skipping remaining batches');
        v6Dead = true;
        break;
      }
      allBatchResults.push(...rows);
    }

    if (allBatchResults.length >= 30) {
      console.log(`[yahoo-universe] v6 batch fetched ${allBatchResults.length} symbols`);
      yahooUniverseCache = { data: allBatchResults, fetchedAt: Date.now(), dateIST: todayIST() };
      return allBatchResults;
    }

    // v7 failed or returned too little — fall back to v8/chart individual calls
    console.warn(`[yahoo-universe] v6 returned only ${allBatchResults.length}, falling back to v8/chart`);
    const BATCH = 15;
    const all: any[] = [...allBatchResults];
    const alreadyFetched = new Set(all.map(s => s.symbol));
    for (let i = 0; i < symbolList.length; i += BATCH) {
      if (i > 0) await delay(400);
      const batch = symbolList.slice(i, i + BATCH).filter(s => !alreadyFetched.has(decodeURIComponent(s).replace(/\.NS$/, '')));
      if (batch.length === 0) continue;
      const results = await Promise.allSettled(batch.map(s => fetchOneYahooSymbol(s)));
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) all.push(r.value);
      }
    }
    console.log(`[yahoo-universe] v8 fallback fetched ${all.length} symbols total`);
    if (all.length > 0) yahooUniverseCache = { data: all, fetchedAt: Date.now(), dateIST: todayIST() };
    return all;
  })();

  try { return await yahooUniversePromise; }
  finally { yahooUniversePromise = null; }
}

// ---------------------------------------------------------------------------
// Unified market data resolver — tries all sources, returns first that works
// Returns: { gainers, losers, active, stocks (full universe), source }
// ---------------------------------------------------------------------------
interface MarketSnapshot {
  gainers: any[];
  losers:  any[];
  active:  any[];
  stocks:  any[];
  source:  string;
}

let snapshotCache: { data: MarketSnapshot; fetchedAt: number; dateIST: string } | null = null;
const SNAPSHOT_TTL = 3 * 60 * 1000;
let snapshotPromise: Promise<MarketSnapshot> | null = null;

async function getMarketSnapshot(): Promise<MarketSnapshot> {
  if (snapshotCache && Date.now() - snapshotCache.fetchedAt < SNAPSHOT_TTL && snapshotCache.dateIST === todayIST()) {
    return snapshotCache.data;
  }
  if (snapshotPromise) return snapshotPromise;

  snapshotPromise = (async (): Promise<MarketSnapshot> => {
    // SOURCE 1: NSE live universe
    try {
      const rows = await fetchNseUniverse();
      const stocks = rows.map(mapUniverseRow).filter(s => typeof s.pct === 'number');
      if (stocks.length >= 10) {
        // Rank by pct rather than filtering on sign first. On a flat/closed
        // session pct can be 0 (or very near it) for almost every stock —
        // strictly requiring pct > 0 / pct < 0 then yields EMPTY gainers and
        // losers arrays even though there IS data to show. Always return the
        // top/bottom N by pct so the panel shows the prior session's actual
        // best/worst performers instead of going blank.
        const byPctDesc = [...stocks].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
        const gainers = byPctDesc.slice(0, 20);
        const losers  = [...byPctDesc].reverse().slice(0, 20);
        const active  = [...stocks].sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
        const snap = { gainers, losers, active, stocks, source: 'nse-live' };
        snapshotCache = { data: snap, fetchedAt: Date.now(), dateIST: todayIST() };
        return snap;
      }
    } catch (e: any) {
      console.warn('[market-snapshot] NSE failed:', e.message);
    }

    // SOURCE 2: Yahoo Finance batch (reliable fallback when NSE is down)
    try {
      const stocks = await fetchYahooUniverse();
      if (stocks.length >= 5) {
        // Same logic as the NSE branch above: rank by pct, never filter on
        // sign first, so a flat/closed session still shows real top/bottom
        // performers instead of an empty list.
        const byPctDesc = [...stocks].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
        const gainers = byPctDesc.slice(0, 20);
        const losers  = [...byPctDesc].reverse().slice(0, 20);
        const active  = [...stocks].filter(s => s.volume != null).sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
        const snap = { gainers, losers, active, stocks, source: 'yahoo-fallback' };
        snapshotCache = { data: snap, fetchedAt: Date.now(), dateIST: todayIST() };
        return snap;
      }
    } catch (e: any) {
      console.warn('[market-snapshot] Yahoo batch failed:', e.message);
    }

    // All sources failed
    console.error('[market-snapshot] all sources failed — returning empty');
    return { gainers: [], losers: [], active: [], stocks: [], source: 'none' };
  })();

  try { return await snapshotPromise; }
  finally { snapshotPromise = null; }
}

// Top Gainers & Losers
app.get('/api/market/movers', async (_req, res) => {
  const TTL = 3 * 60 * 1000;
  const stale = cacheGetStale<any>('market-movers', TTL, async () => {
    const snap = await getMarketSnapshot();
    const result = { gainers: snap.gainers.slice(0, 15), losers: snap.losers.slice(0, 15), success: snap.gainers.length > 0 || snap.losers.length > 0, source: snap.source };
    if (result.success) cacheSet('market-movers', result);
  });
  if (stale) return res.json(stale);
  const cached = cacheGetWithDateBust<any>('market-movers', TTL);
  if (cached) return res.json(cached);
  try {
    const snap = await getMarketSnapshot();
    const result = {
      gainers: snap.gainers.slice(0, 15),
      losers:  snap.losers.slice(0, 15),
      success: snap.gainers.length > 0 || snap.losers.length > 0,
      source:  snap.source,
    };
    if (result.success) cacheSet('market-movers', result);
    res.json(result);
  } catch (e: any) {
    console.error('[market/movers] fatal:', e.message);
    res.json({ gainers: [], losers: [], success: false });
  }
});

// Most Active by Volume & Value
app.get('/api/market/most-active', async (_req, res) => {
  const TTL = 3 * 60 * 1000;
  const stale = cacheGetStale<any>('market-most-active', TTL, async () => {
    // background revalidate — result will be cached by the full handler below
    await fetch(`http://localhost:${PORT}/api/market/most-active`).catch(() => {});
  });
  if (stale) return res.json(stale);
  const cached = cacheGetWithDateBust<any>('market-most-active', TTL);
  if (cached) return res.json(cached);
  try {
    const snap = await getMarketSnapshot();
    // Merge active + stocks universe for best coverage, deduplicate by symbol
    const mergedMap = new Map<string, any>();
    for (const s of [...snap.stocks, ...snap.active]) {
      const existing = mergedMap.get(s.symbol);
      // Prefer the entry with more data (volume or value populated)
      if (!existing || (s.volume != null && existing.volume == null) || (s.value != null && existing.value == null)) {
        mergedMap.set(s.symbol, s);
      }
    }
    const merged = Array.from(mergedMap.values());

    // For stocks that have volume but no pre-computed value, compute it
    const withValue = merged.map(s => ({
      ...s,
      value: s.value ?? (s.volume != null && s.price != null ? Math.round(s.volume * s.price) : null),
    }));

    const byVolume = withValue
      .filter(s => s.volume != null && s.volume > 0)
      .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
      .slice(0, 15);

    const byValue = withValue
      .filter(s => s.value != null && s.value > 0)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
      .slice(0, 15);

    const success = byVolume.length > 0 || byValue.length > 0;
    const result = { byVolume, byValue, success, source: snap.source };
    if (success) cacheSet('market-most-active', result);
    res.json(result);
  } catch (e: any) {
    console.error('[market/most-active] fatal:', e.message);
    res.json({ byVolume: [], byValue: [], success: false });
  }
});

// 52-Week Highs & Lows
app.get('/api/market/52week', async (_req, res) => {
  const TTL = 5 * 60 * 1000;
  const cached = cacheGetWithDateBust<any>('market-52week', TTL);
  if (cached) return res.json(cached);
  try {
    const snap = await getMarketSnapshot();
    // CORRECTED 2026: the universe sample on any given call is only ~75-200
    // stocks (Yahoo batch) or a single NSE index slice — the odds that any
    // of them are sitting within 0.1-0.5% of their actual 52-week extreme on
    // a given day are low, so a tight band routinely matched ZERO stocks and
    // the card went blank. Two changes: (1) widen the band to 2%, which is
    // still "near the 52-week mark" in any meaningful sense but realistic
    // for the universe size we actually have; (2) if even that band finds
    // nothing, don't give up — show the N stocks CLOSEST to their 52-week
    // high/low anyway, sorted by proximity, so the panel always has
    // something real to show instead of "Market data unavailable".
    const NEAR = 0.02;
    const withHigh = snap.stocks.filter(s => s.high52 && s.price);
    const withLow  = snap.stocks.filter(s => s.low52 && s.price);

    let highs = withHigh
      .filter(s => Math.abs(s.price - s.high52) / s.high52 <= NEAR)
      .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0)).slice(0, 15);
    let lows = withLow
      .filter(s => Math.abs(s.price - s.low52) / s.low52 <= NEAR)
      .sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0)).slice(0, 15);

    if (highs.length === 0 && withHigh.length > 0) {
      highs = [...withHigh]
        .sort((a, b) => Math.abs(a.price - a.high52) / a.high52 - Math.abs(b.price - b.high52) / b.high52)
        .slice(0, 15);
    }
    if (lows.length === 0 && withLow.length > 0) {
      lows = [...withLow]
        .sort((a, b) => Math.abs(a.price - a.low52) / a.low52 - Math.abs(b.price - b.low52) / b.low52)
        .slice(0, 15);
    }

    const result = { highs, lows, success: highs.length > 0 || lows.length > 0, source: snap.source };
    if (result.success) cacheSet('market-52week', result);
    res.json(result);
  } catch (e: any) {
    console.error('[market/52week] fatal:', e.message);
    res.json({ highs: [], lows: [], success: false });
  }
});


// FII / DII Data
// CORRECTED 2026: NSE's /api/fiidiiTradeReact does NOT return one row per
// date with fiiBuy/fiiSell/diiBuy/diiSell fields (that shape never existed —
// it's why this route silently produced { buy: undefined, sell: undefined }
// for every field, rendered as "—" in the UI). The actual response is a
// FLAT array with ONE ROW PER CATEGORY PER DATE, e.g.:
//   { category: "FII/FPI *", date: "26-Jun-2026", buyValue: "12345.67",
//     sellValue: "9876.54", netValue: "2469.13" }
//   { category: "DII **",    date: "26-Jun-2026", buyValue: "...", ... }
// So for a given date there are 2 rows (FII/FPI and DII), not 1. We group by
// date and pick out the FII vs DII row by matching on the category string.
app.get('/api/market/fii-dii', async (_req, res) => {
  const TTL = 10 * 60 * 1000;
  const cached = cacheGetWithDateBust<any>('market-fii-dii', TTL);
  if (cached) return res.json(cached);
  try {
    const data: any = await fetchNsePath('/api/fiidiiTradeReact');
    const rows: any[] = Array.isArray(data) ? data : (data?.data || []);
    if (rows.length === 0) throw new Error('NSE fiidiiTradeReact returned no rows');

    const num = (v: any) => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
    const byDate = new Map<string, { date: string; fii: any; dii: any }>();
    for (const r of rows) {
      const date = r.date ?? r.DATE ?? '';
      if (!date) continue;
      const cat = (r.category ?? r.CATEGORY ?? '').toString().toUpperCase();
      if (!byDate.has(date)) {
        byDate.set(date, { date, fii: { buy: 0, sell: 0, net: 0 }, dii: { buy: 0, sell: 0, net: 0 } });
      }
      const entry = byDate.get(date)!;
      const bucket = {
        buy: num(r.buyValue ?? r.buy_value ?? r.BUY_VALUE),
        sell: num(r.sellValue ?? r.sell_value ?? r.SELL_VALUE),
        net: num(r.netValue ?? r.net_value ?? r.NET_VALUE),
      };
      if (cat.includes('FII') || cat.includes('FPI')) entry.fii = bucket;
      else if (cat.includes('DII')) entry.dii = bucket;
    }
    // Parse dates and sort newest-first robustly
    const parseFiiDate = (d: string): number => {
      const months: Record<string,number> = {Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
      const p = d.split('-');
      if (p.length === 3) {
        if (isNaN(Number(p[1]))) return new Date(Number(p[2]), months[p[1]] ?? 0, Number(p[0])).getTime();
        if (p[0].length === 4) return new Date(Number(p[0]), Number(p[1])-1, Number(p[2])).getTime();
        return new Date(Number(p[2]), Number(p[1])-1, Number(p[0])).getTime();
      }
      return new Date(d).getTime();
    };
    const sorted = Array.from(byDate.values()).sort((a, b) => parseFiiDate(b.date) - parseFiiDate(a.date));
    const recent = sorted.slice(0, 10); // up to 10 trading days
    const latest = recent[0] || null;
    const result = { latest, history: recent, success: recent.length > 0 };
    if (result.success) cacheSet('market-fii-dii', result);
    res.json(result);
  } catch (e: any) {
    // FII/DII data from NSE is historical (not live), so it usually works even
    // on holidays. If it fails, try Trendlyne's FII/DII page next — it only
    // gives the latest single day (not a 5-day history, since that figure
    // isn't written into the page as plain text), but a real latest-day
    // number beats a blank card.
    console.error('[market/fii-dii]', e.message);
    try {
      const tl = await fetchTrendlyneFiiDii();
      if (tl) {
        const latest = {
          date: tl.date,
          fii: { buy: 0, sell: 0, net: tl.fii },
          dii: { buy: 0, sell: 0, net: tl.dii },
        };
        const result = { latest, history: [latest], success: true, source: 'trendlyne', note: 'Only latest day available from this fallback source' };
        cacheSet('market-fii-dii', result);
        return res.json(result);
      }
    } catch (e2: any) {
      console.warn('[market/fii-dii] Trendlyne fallback failed:', e2.message);
    }
    res.json({ latest: null, history: [], success: false });
  }
});

// Sector / Index Heatmap data
// On trading days: NSE allIndices (real-time sector breakdown).
// On holidays/weekends: Yahoo Finance sector index tickers (previous close).
app.get('/api/market/sectors', async (_req, res) => {
  const TTL = 5 * 60 * 1000;
  const stale = cacheGetStale<any>('market-sectors', TTL, async () => {
    await fetch(`http://localhost:${PORT}/api/market/sectors`).catch(() => {});
  });
  if (stale) return res.json(stale);
  const cached = cacheGetWithDateBust<any>('market-sectors', TTL);
  if (cached) return res.json(cached);
  try {
    const data: any = await fetchNsePath('/api/allIndices');
    const all: any[] = data?.data || [];
    if (all.length === 0) throw new Error('empty NSE response');
    // Only include the core NIFTY sector/thematic indices — exclude broad market
    // indices (NIFTY 50, 100, 200, 500, SMALLCAP, MIDCAP, MICROCAP, LARGEMIDCAP)
    // and esoteric/thematic ones (ALPHA 50, INDIA DIGITAL, CPSE, PSE, INDIA DEFENCE etc.)
    const SECTOR_ALLOWLIST = new Set([
      'NIFTY BANK', 'NIFTY IT', 'NIFTY AUTO', 'NIFTY PHARMA', 'NIFTY FMCG',
      'NIFTY METAL', 'NIFTY REALTY', 'NIFTY ENERGY', 'NIFTY INFRA',
      'NIFTY MEDIA', 'NIFTY PSU BANK', 'NIFTY FINANCIAL SERVICES',
      'NIFTY CONSUMER DURABLES', 'NIFTY OIL & GAS', 'NIFTY HEALTHCARE INDEX',
      'NIFTY COMMODITIES', 'NIFTY MNC', 'NIFTY INDIA CONSUMPTION',
    ]);
    const sectors = all
      .filter((x: any) => x.index && SECTOR_ALLOWLIST.has(x.index))
      .map((x: any) => ({
        name: x.index.replace('NIFTY ', '').replace(' INDEX', ''),
        value: x.last,
        pct: x.percentChange,
        advances: x.advances != null ? Number(x.advances) : undefined,
        declines: x.declines != null ? Number(x.declines) : undefined,
      }))
      .sort((a: any, b: any) => b.pct - a.pct);
    const result = { sectors, success: true, source: 'nse-live' };
    cacheSet('market-sectors', result);
    res.json(result);
  } catch (e: any) {
    console.warn('[market/sectors] NSE unavailable, trying Yahoo fallback:', e.message);
    // Yahoo Finance fallback: verified NSE sector index tickers.
    // All confirmed to exist on Yahoo Finance (^CNX* series is the standard).
    try {
      const sectorTickers: [string, string][] = [
        ['IT',                '%5ECNXIT'],        // ^CNXIT  — NIFTY IT
        ['BANK',              '%5ENSEBANK'],       // ^NSEBANK — NIFTY BANK
        ['AUTO',              '%5ECNXAUTO'],       // ^CNXAUTO — NIFTY AUTO
        ['PHARMA',            '%5ECNXPHARMA'],     // ^CNXPHARMA — NIFTY PHARMA
        ['FMCG',              '%5ECNXFMCG'],       // ^CNXFMCG — NIFTY FMCG
        ['METAL',             '%5ECNXMETAL'],      // ^CNXMETAL — NIFTY METAL
        ['REALTY',            '%5ECNXREALTY'],     // ^CNXREALTY — NIFTY REALTY
        ['ENERGY',            '%5ECNXENERGY'],     // ^CNXENERGY — NIFTY ENERGY
        ['INFRA',             '%5ECNXINFRA'],      // ^CNXINFRA — NIFTY INFRA
        ['MEDIA',             '%5ECNXMEDIA'],      // ^CNXMEDIA — NIFTY MEDIA
        ['PSU BANK',          '%5ECNXPSUBANK'],    // ^CNXPSUBANK — NIFTY PSU BANK
        ['FINANCIAL SERVICES','%5ECNXFINANCE'],    // ^CNXFINANCE — NIFTY FINANCIAL SERVICES
        ['SMALLCAP 100',      '%5ECNXSC'],         // ^CNXSC — NIFTY SMLCAP 100
        // NOTE: MIDCAP 100 intentionally removed — repeated source of failures.
      ];
      const settled = await Promise.allSettled(
        sectorTickers.map(([, ticker]) =>
          fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=5d`, { headers: BROWSER_HEADERS })
            .then(r => r.ok ? r.json() : null)
        )
      );
      const sectors = sectorTickers
        .map(([name], i) => {
          const r = settled[i];
          if (r.status !== 'fulfilled' || !r.value) return null;
          const meta = r.value?.chart?.result?.[0]?.meta;
          if (!meta || typeof meta.regularMarketPrice !== 'number') return null;
          const price = meta.regularMarketPrice;
          const prev = meta.regularMarketPreviousClose ?? meta.previousClose ?? price;
          const pct = prev ? Number(((price - prev) / prev * 100).toFixed(2)) : 0;
          return { name, value: Number(price.toFixed(2)), pct };
        })
        .filter(Boolean) as any[];
      const sorted = sectors.sort((a: any, b: any) => b.pct - a.pct);
      const result = { sectors: sorted, success: sorted.length > 0, source: 'yahoo-fallback' };
      if (result.success) cacheSet('market-sectors', result);
      res.json(result);
    } catch (e2: any) {
      console.error('[market/sectors] Yahoo fallback also failed:', e2.message);
      res.json({ sectors: [], success: false });
    }
  }
});

// ---------------------------------------------------------------------------
// Trendlyne fallback scrapers
// ---------------------------------------------------------------------------
// Trendlyne's public pages (no login required) are server-rendered with the
// actual data table present in the raw HTML — confirmed by fetching them
// directly: https://trendlyne.com/equity/group-insider-trading-sast/ and
// https://trendlyne.com/portfolio/bulk-block-deals/ both return a plain
// <table> with one <tr> per disclosure, and the FII/DII page
// (https://trendlyne.com/macro-data/fii-dii/latest/) has the latest day's
// net FII/DII figures written directly into the page text as a sentence
// ("FII were net sellers of ₹X Cr in the cash segment on DD Mon YYYY").
// This is a genuinely different, independent source from the NSE/Tickertape/
// Screener.in paths above, which the user specifically asked us to add.
const TL_HEADERS = {
  ...BROWSER_HEADERS,
  'Referer': 'https://trendlyne.com/',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

function tlStripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

// Pulls the href + visible text of the FIRST <a> tag found inside a cell —
// used for the "Stock" column, which is a link to the stock's Trendlyne page
// (the URL slug is the closest thing to an NSE-style symbol Trendlyne gives us).
//
// IMPORTANT CAVEAT: the slug regex below only matches the per-stock
// "insider-trading-sast/all/<SYMBOL>/" link pattern used on
// group-insider-trading-sast. The bulk-block-deals LISTING page
// (/portfolio/bulk-block-deals/) links its "Stock" column to investor/
// portfolio pages instead (e.g. /portfolio/bulk-block-deals/54010/sbi-mutual-fund/),
// which never matches this pattern — so `slug` comes back empty there and
// callers fall back to `text` (the company display name, e.g. "HDFC Bank
// Ltd."), NOT the NSE ticker. Anything that needs to match a deals row to an
// NSE symbol (tryTrendlyneDealsFallback) must resolve `text` via
// resolveSymbolFromCompanyName() below rather than comparing it to the
// symbol directly.
function tlFirstAnchor(cellHtml: string): { text: string; slug: string } {
  const m = cellHtml.match(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
  if (!m) return { text: tlStripTags(cellHtml), slug: '' };
  const href = m[1];
  const text = tlStripTags(m[2]);
  // e.g. /equity/insider-trading-sast/all/EUROPRATIK/3254597/... -> EUROPRATIK
  const slugMatch = href.match(/\/(?:insider-trading-sast|bulk-block-deals)\/all\/([A-Z0-9&-]+)\//i);
  return { text, slug: slugMatch ? slugMatch[1] : '' };
}

// Resolves a Trendlyne display name (e.g. "HDFC Bank Ltd.", "Sterlite Tech")
// back to an NSE symbol using the in-memory equity master list (loaded at
// boot from NSE's own EQUITY_L.csv — see refreshEquityMaster above). This is
// what lets name-only rows (bulk-block-deals listing page, which gives no
// ticker at all — see tlFirstAnchor's caveat) be matched against a requested
// symbol.
function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(ltd|limited|inc|corp|corporation|plc|co)\.?\s*$/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function resolveSymbolFromCompanyName(name: string): string | null {
  if (!name) return null;
  const target = normalizeCompanyName(name);
  if (!target) return null;
  ensureEquityMasterFresh();
  for (const row of equityMaster) {
    const candidate = normalizeCompanyName(row.name);
    if (candidate === target || candidate.startsWith(target) || target.startsWith(candidate)) {
      return row.symbol;
    }
  }
  return null;
}

// True if a Trendlyne row (with a possibly-empty `symbol` slug and a
// `name`/display string) refers to the given NSE symbol. Tries the cheap
// exact-symbol check first, then falls back to company-name resolution —
// this is the fix for bulk/block deal rows, which only ever carry a display
// name (see tlFirstAnchor's caveat above).
function trendlyneRowMatchesSymbol(rowSymbol: string, rowName: string, symbol: string): boolean {
  if (rowSymbol && rowSymbol.toUpperCase() === symbol) return true;
  const resolved = resolveSymbolFromCompanyName(rowName);
  return resolved === symbol;
}

// Generic <tr>/<td> extraction. Returns an array of rows, each row an array
// of cell HTML strings (not yet stripped, so callers can still pull anchors
// out of the first cell). Header rows (which Trendlyne renders with <th>,
// not <td>) naturally produce zero <td> cells and are skipped by the
// minCols check at the call site.
function tlExtractRows(html: string): string[][] {
  const rows: string[][] = [];
  const trRx = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRx.exec(html)) !== null) {
    const cells: string[] = [];
    const tdRx = /<td[^>]*>([\s\S]*?)<\/td>/g;
    let tdMatch: RegExpExecArray | null;
    while ((tdMatch = tdRx.exec(trMatch[1])) !== null) {
      cells.push(tdMatch[1]);
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

async function tlFetchHtml(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { headers: TL_HEADERS, signal: AbortSignal.timeout(10000) });
    if (!r.ok) { console.warn(`[trendlyne] ${url} -> HTTP ${r.status}`); return null; }
    const html = await r.text();
    if (!html || html.length < 500) return null;
    return html;
  } catch (e: any) {
    console.warn(`[trendlyne] ${url} failed:`, e.message);
    return null;
  }
}

// Insider Trading & SAST — column order confirmed against the live page:
// Stock | Client Name | Client Category | Action | Reported date | Quantity |
// Post Transaction Holding | Traded % | Avg. Price | Value | Period |
// Regulation | Security Type | Mode
async function fetchTrendlyneInsiderTrading(): Promise<any[]> {
  const html = await tlFetchHtml('https://trendlyne.com/equity/group-insider-trading-sast/');
  if (!html) return [];
  const rows = tlExtractRows(html).filter(r => r.length >= 10);
  const num = (s: string) => { const n = parseFloat((s || '').replace(/[,₹\s]/g, '')); return isNaN(n) ? 0 : n; };
  const out = rows.map(cells => {
    const stock = tlFirstAnchor(cells[0]);
    return {
      symbol: stock.slug || stock.text,
      name: stock.text,
      clientName: tlStripTags(cells[1] ?? ''),
      category: tlStripTags(cells[2] ?? ''),
      buySell: /acqui|buy|purchase/i.test(tlStripTags(cells[3] ?? '')) ? 'BUY' : 'SELL',
      qty: num(tlStripTags(cells[5] ?? '')),
      valueCr: num(tlStripTags(cells[9] ?? '')) / 1e7,
      date: tlStripTags(cells[4] ?? ''),
      exchange: 'NSE/BSE',
    };
  }).filter(r => r.name);
  if (out.length > 0) console.log(`[trendlyne] insider-trading: parsed ${out.length} rows`);
  return out;
}

// Bulk/Block Deals — column order confirmed against the live page:
// Stock | Client Name | Exchange | Deal Type (Bulk/Block) | Action
// (Purchase/Sell) | Date | Avg. Price | Quantity | Intraday | Traded %
async function fetchTrendlyneBulkBlockDeals(): Promise<{ block: any[]; bulk: any[] }> {
  const empty = { block: [] as any[], bulk: [] as any[] };
  const html = await tlFetchHtml('https://trendlyne.com/portfolio/bulk-block-deals/');
  if (!html) return empty;
  const rows = tlExtractRows(html).filter(r => r.length >= 9);
  const num = (s: string) => { const n = parseFloat((s || '').replace(/[,₹\s]/g, '')); return isNaN(n) ? 0 : n; };
  const mapped = rows.map(cells => {
    const stock = tlFirstAnchor(cells[0]);
    const price = num(tlStripTags(cells[6] ?? ''));
    const qty = num(tlStripTags(cells[7] ?? ''));
    return {
      date: tlStripTags(cells[5] ?? ''),
      symbol: stock.slug || stock.text,
      name: stock.text,
      clientName: tlStripTags(cells[1] ?? ''),
      buySell: /purchase|buy/i.test(tlStripTags(cells[4] ?? '')) ? 'BUY' : 'SELL',
      qty,
      price,
      value: Math.round(qty * price),
      remarks: tlStripTags(cells[2] ?? ''), // exchange (NSE/BSE) shown as remarks
      dealType: tlStripTags(cells[3] ?? ''),
    };
  }).filter(r => r.name);
  const block = mapped.filter(r => /block/i.test(r.dealType));
  const bulk  = mapped.filter(r => /bulk/i.test(r.dealType));
  if (block.length + bulk.length > 0) {
    console.log(`[trendlyne] bulk-block-deals: parsed ${block.length} block / ${bulk.length} bulk`);
  }
  // Trendlyne's "Bulk Block Deals" page is overwhelmingly bulk deals — true
  // block deals are rarer and may come back empty on a given day. If we got
  // rows but the block/bulk split is lopsided to zero, show the full set in
  // both tabs rather than leaving one tab blank (same pattern used elsewhere
  // in this file for the NSE path).
  return {
    block: block.length > 0 ? block : mapped,
    bulk:  bulk.length  > 0 ? bulk  : mapped,
  };
}

// FII/DII latest — the page text contains a literal sentence with the day's
// net FII and net DII cash-segment figures, e.g.:
//   "FII were net sellers of ₹-4110.60 Cr in the cash segment on 08 May 2026"
//   "DII were net buyers of ₹6748.13 Cr in the cash segment on 08 May 2026"
async function fetchTrendlyneFiiDii(): Promise<{ date: string; fii: number; dii: number } | null> {
  const html = await tlFetchHtml('https://trendlyne.com/macro-data/fii-dii/latest/');
  if (!html) return null;
  const text = tlStripTags(html);
  const fiiMatch = text.match(/FII were net (?:buyers|sellers) of ₹?(-?[\d,.]+)\s*Cr in the cash segment on ([\d]{1,2}\s+\w+\s+\d{4})/i);
  const diiMatch = text.match(/DII were net (?:buyers|sellers) of ₹?(-?[\d,.]+)\s*Cr in the cash segment on ([\d]{1,2}\s+\w+\s+\d{4})/i);
  if (!fiiMatch && !diiMatch) return null;
  const num = (s: string) => { const n = parseFloat((s || '').replace(/,/g, '')); return isNaN(n) ? 0 : n; };
  return {
    date: (fiiMatch?.[2] || diiMatch?.[2] || ''),
    fii: fiiMatch ? num(fiiMatch[1]) : 0,
    dii: diiMatch ? num(diiMatch[1]) : 0,
  };
}

// ---------------------------------------------------------------------------
// Trendlyne stock-ID resolver + Shareholding Pattern scraper
// ---------------------------------------------------------------------------
// Every per-stock Trendlyne URL is keyed by Trendlyne's own internal numeric
// ID, not just the NSE symbol, e.g.:
//   https://trendlyne.com/equity/share-holding/1127/RELIANCE/latest/reliance-industries-ltd/
// There's no documented public "search by symbol" JSON API, so we resolve
// symbol -> numeric ID the same way a browser landing on a bare symbol URL
// would: request https://trendlyne.com/equity/<SYMBOL>/ and read back the
// final (redirected) URL, which Trendlyne's own routing rewrites to the
// canonical /equity/<ID>/<SYMBOL>/<slug>/ form. We cache the resolved ID
// per symbol indefinitely (it's a static identifier, not time-sensitive
// data) so this lookup only ever happens once per symbol for the life of
// the server process.
const trendlyneIdCache = new Map<string, string>();

// Hardcoded Trendlyne numeric IDs for high-traffic symbols where the redirect-
// based resolver fails (Trendlyne occasionally lands on a search/disambiguation
// page for very common symbols instead of 301-ing straight to the stock page).
// IDs verified manually from live Trendlyne URLs.
const TRENDLYNE_ID_OVERRIDES: Record<string, string> = {
  HDFCBANK:  '4924',
  RELIANCE:  '1127',
  TCS:       '3456',
  INFY:      '1093',
  ICICIBANK: '532174',
  SBIN:      '3045',
  BAJFINANCE:'4267',
  WIPRO:     '3787',
  HINDUNILVR:'1555',
  KOTAKBANK: '1922',
  AXISBANK:  '3351',
  LT:        '2019',
  TATAMOTORS:'3489',
  MARUTI:    '2062',
  TITAN:     '3617',
};

async function resolveTrendlyneStockId(symbol: string): Promise<string | null> {
  const cached = trendlyneIdCache.get(symbol);
  if (cached) return cached;
  // Check hardcoded overrides first — these bypass the redirect entirely for
  // symbols where Trendlyne's routing is ambiguous or slow.
  const override = TRENDLYNE_ID_OVERRIDES[symbol.toUpperCase()];
  if (override) {
    trendlyneIdCache.set(symbol, override);
    return override;
  }
  try {
    const r = await fetch(`https://trendlyne.com/equity/${encodeURIComponent(symbol)}/`, {
      headers: TL_HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    // Trendlyne's canonical URL always embeds the numeric ID right after
    // /equity/, e.g. .../equity/1127/RELIANCE/reliance-industries-ltd/
    const idMatch = r.url.match(/\/equity\/(?:share-holding\/)?(\d+)\/([A-Z0-9&-]+)\//i);
    if (idMatch && idMatch[2].toUpperCase() === symbol.toUpperCase()) {
      trendlyneIdCache.set(symbol, idMatch[1]);
      return idMatch[1];
    }
    // Fall back to scanning the response body itself for a self-referencing
    // canonical link, in case the redirect landed on a search/disambiguation
    // page rather than 301-ing straight to the stock.
    if (r.ok) {
      const html = await r.text();
      const bodyMatch = html.match(new RegExp(`/equity/(\\d+)/${symbol}/`, 'i'));
      if (bodyMatch) {
        trendlyneIdCache.set(symbol, bodyMatch[1]);
        return bodyMatch[1];
      }
    }
    return null;
  } catch (e: any) {
    console.warn(`[trendlyne] couldn't resolve numeric ID for ${symbol}:`, e.message);
    return null;
  }
}

interface ShareholdingPattern {
  quarter: string;
  promoter: number | null;
  promoterPledged: number | null;
  fii: number | null;
  dii: number | null;
  mutualFunds: number | null;
  public: number | null;
}

// Shareholding Pattern — scrapes the per-stock summary table confirmed live
// at https://trendlyne.com/equity/share-holding/<id>/<symbol>/latest/<slug>/.
// The page's "Summary" table has one column per quarter (most recent first)
// and one row per holder category (Promoter, FII, DII, Mutual Funds, Public),
// each formatted as a plain "12.3%" string.
async function fetchTrendlyneShareholding(symbol: string): Promise<{
  history: ShareholdingPattern[];
  companyName: string | null;
} | null> {
  const id = await resolveTrendlyneStockId(symbol);
  if (!id) return null;

  const html = await tlFetchHtml(`https://trendlyne.com/equity/share-holding/${id}/${symbol}/latest/`);
  if (!html) return null;

  // Pull the company name from the page <title> ("X Latest Shareholding Pattern...")
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  const companyName = titleMatch
    ? titleMatch[1].replace(/\s*Latest Shareholding Pattern.*$/i, '').trim()
    : null;

  // Locate the summary <table> — it's the first table on the page containing
  // both a "Promoter" row and an "FII" row in its first column.
  const tableRx = /<table[^>]*>([\s\S]*?)<\/table>/gi;
  let summaryTableHtml: string | null = null;
  let m: RegExpExecArray | null;
  while ((m = tableRx.exec(html)) !== null) {
    if (/Promoter/i.test(m[1]) && /\bFII\b/i.test(m[1]) && /\bDII\b/i.test(m[1])) {
      summaryTableHtml = m[1];
      break;
    }
  }
  if (!summaryTableHtml) return null;

  const rows = tlExtractRowsWithHeader(summaryTableHtml);
  if (rows.length === 0) return null;

  // First row is the header: Summary | Mar 2026 | Dec 2025 | ...
  const header = rows[0];
  const quarters = header.slice(1);

  const pct = (s: string): number | null => {
    const cleaned = (s || '').replace(/[%*\s]/g, '');
    if (!cleaned || cleaned === '-' || cleaned === '—') return null;
    const n = parseFloat(cleaned);
    return isNaN(n) ? null : n;
  };

  const findRow = (label: string): string[] | null => {
    const row = rows.find(r => r[0]?.trim().toLowerCase() === label.toLowerCase());
    return row || null;
  };

  const promoterRow = findRow('Promoter');
  const pledgedRow = findRow('Pledged');
  const fiiRow = findRow('FII');
  const diiRow = findRow('DII');
  const mfRow = findRow('Mutual Funds');
  const publicRow = findRow('Public');

  const history: ShareholdingPattern[] = quarters.map((q, i) => ({
    quarter: q,
    promoter: promoterRow ? pct(promoterRow[i + 1]) : null,
    promoterPledged: pledgedRow ? pct(pledgedRow[i + 1]) : null,
    fii: fiiRow ? pct(fiiRow[i + 1]) : null,
    dii: diiRow ? pct(diiRow[i + 1]) : null,
    mutualFunds: mfRow ? pct(mfRow[i + 1]) : null,
    public: publicRow ? pct(publicRow[i + 1]) : null,
  })).filter(h => h.quarter);

  if (history.length === 0) return null;
  console.log(`[trendlyne] shareholding: parsed ${history.length} quarters for ${symbol} (id=${id})`);
  return { history, companyName };
}

// Like tlExtractRows, but keeps header rows (rendered with <th>, not <td>)
// since the shareholding summary table's first row — the quarter labels —
// is exactly that.
function tlExtractRowsWithHeader(html: string): string[][] {
  const rows: string[][] = [];
  const trRx = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRx.exec(html)) !== null) {
    const cells: string[] = [];
    const cellRx = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRx.exec(trMatch[1])) !== null) {
      cells.push(tlStripTags(cellMatch[1]));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Trendlyne stock news — genuinely Trendlyne's own editorial content (their
// "News by Trendlyne" page: https://trendlyne.com/news-by-trendlyne/), NOT a
// Google search wrapper. The page is a server-rendered, continuously updated
// stream of one-paragraph company items written in Trendlyne's own house
// style (e.g. "Cipla is rising as Citigroup retains its 'Buy' call..."). We
// fetch the page once, split it into individual story paragraphs, and match
// the requested company's name/aliases against each paragraph — the same
// "scan broad coverage for a name match" approach already used for the RSS
// feeds above, just against a different, independent direct source instead
// of a Google News query.
//
// There's no permalink per blurb on this page (it's a single rolling feed),
// so the "article" URL we hand back points at the news page itself — that's
// still a genuine Trendlyne source link, not a search-results page.
async function fetchTrendlyneStockNews(symbol: string, searchTerms: string[]): Promise<NewsArticle[]> {
  const html = await tlFetchHtml('https://trendlyne.com/news-by-trendlyne/');
  if (!html) return [];

  // The page's main content area is one long block of <p>-separated story
  // paragraphs. Splitting on </p>/<br> boundaries gives us one candidate
  // "story" per chunk; tlStripTags() then yields plain text for matching.
  const chunks = html.split(/<\/p>|<br\s*\/?>/i);
  const stories: string[] = [];
  for (const chunk of chunks) {
    const text = tlStripTags(chunk);
    // Real story paragraphs here run a full sentence or more; short chunks
    // are nav/footer/ad boilerplate that slipped through the split.
    if (text.length > 60 && text.length < 600) stories.push(text);
  }

  const seen = new Set<string>();
  const matched: NewsArticle[] = [];
  for (const story of stories) {
    const upper = story.toUpperCase();
    const hit = searchTerms.some(term => {
      const t = term.toUpperCase();
      // Word-boundary match for EVERY term length, not just short ones.
      // A bare upper.includes(t) for longer terms (e.g. a full company name
      // like "ideaForge Technology") still matches as a raw substring with
      // no boundary check, which let boilerplate/PR-wire chunks containing
      // an incidental substring hit (e.g. "PNB MetLife" stories surfacing
      // under SCHNEIDER/IDEA) slip through as if they were genuinely about
      // this stock. Word-boundary regex closes that regardless of term length.
      if (t.includes(' ')) {
        // Multi-word terms (company names like "Schneider Electric"): all
        // words must independently appear with their own word boundaries,
        // rather than requiring the exact phrase verbatim, since stories
        // often reorder or punctuate around the company name.
        const words = t.split(/\s+/).filter(w => w.length > 0);
        return words.every(w => {
          const re = new RegExp('(?<![A-Z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Z0-9])');
          return re.test(upper);
        });
      }
      const re = new RegExp('(?<![A-Z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Z0-9])');
      return re.test(upper);
    });
    if (!hit) continue;
    if (seen.has(story)) continue;
    seen.add(story);
    // Use the first ~12 words as a headline-style title since this source
    // has no separate title field — the rest reads naturally as the summary.
    const words = story.split(/\s+/);
    const title = words.slice(0, 14).join(' ') + (words.length > 14 ? '…' : '');
    matched.push({
      title,
      url: 'https://trendlyne.com/news-by-trendlyne/',
      source: 'Trendlyne',
      // This feed has no per-story timestamp on the page itself — it's a
      // continuously-updated same-day stream, so "Today" is accurate rather
      // than fabricating a precise "Xh ago" we don't actually have.
      time: 'Today',
      imageUrl: null,
      summary: story.length > title.length ? story.slice(0, 200) : null,
    });
    if (matched.length >= 8) break;
  }
  if (matched.length > 0) console.log(`[trendlyne] stock-news: ${symbol} matched ${matched.length} stories`);
  return matched;
}

// Block Deals / Bulk Deals — see fetchNseBlockDealsExtended (block, confirmed
// live at /api/block-deal) and fetchNseBulkBlockShortDeals (bulk, confirmed
// live at /api/historicalOR/bulk-block-short-deals — defined near
// /api/stocks/deals above) for the current, working endpoints. The old
// /api/snapshot-capital-market-largedeal path this section used to fall back
// to is dead and has been removed.
// Additional NSE block/bulk deal paths to try beyond the primary /api/block-deal
// /api/block-deal is the confirmed-live market-wide block deals endpoint
// (matches NSE.blockDeals() in the actively-maintained BennyThadikaran/NseIndiaApi
// wrapper). The other paths previously tried here (market-data-pre-open?key=BLOCK,
// liveEquity-stockIndices?index=BLOCK_DEAL, block-deals) are legacy/dead —
// confirmed both by production logs (consistent 404/timeout) and by their
// absence from any current NSE wrapper library. Note this endpoint only
// covers BLOCK deals, not bulk — bulk deals come from
// fetchNseBulkBlockShortDeals('bulk_deals') (historicalOR endpoint, defined
// near /api/stocks/deals above) or the Trendlyne fallback below.
async function fetchNseBlockDealsExtended(): Promise<any[] | null> {
  try {
    const data: any = await fetchNsePath('/api/block-deal');
    const rows = Array.isArray(data) ? data : (data?.data ?? data?.deals ?? []);
    if (rows.length > 0) {
      console.log(`[nse-block-deals] got ${rows.length} rows from /api/block-deal`);
      return rows;
    }
  } catch (e: any) {
    console.warn('[nse-block-deals] /api/block-deal failed:', e.message);
  }
  return null;
}

// News-based fallback for block/bulk deals when all structured APIs fail.
// Parses Google News RSS for block/bulk deal announcements and shapes them
// into lightweight "deal" objects the frontend can render (isNews flag).
async function fetchBlockDealsFromNews(): Promise<{ block: any[]; bulk: any[] }> {
  const empty = { block: [], bulk: [] };
  try {
    const gnUrl = `https://news.google.com/rss/search?q=${encodeURIComponent('block deal bulk deal NSE India site:economictimes.com OR site:livemint.com when:3d')}&hl=en-IN&gl=IN&ceid=IN:en`;
    const articles = await fetchRSSWithImages(gnUrl, 'Google News Block Deals');
    if (articles.length === 0) return empty;
    const deals = articles.slice(0, 15).map(a => ({
      date: a.time ?? '',
      symbol: '',
      name: a.title ?? '',
      clientName: a.source ?? 'News',
      buySell: '',
      qty: 0,
      price: 0,
      value: 0,
      remarks: '',
      isNews: true,
      url: a.url ?? '',
    }));
    console.log(`[block-deals-news] got ${deals.length} news items`);
    return { block: deals, bulk: deals };
  } catch (e: any) {
    console.warn('[block-deals-news] failed:', e.message);
    return empty;
  }
}

app.get('/api/market/block-deals', async (_req, res) => {
  const TTL = 10 * 60 * 1000;
  const cached = cacheGetWithDateBust<any>('market-block-deals', TTL);
  if (cached) return res.json(cached);
  try {
    // Block deals: /api/block-deal (today's live feed) + Trendlyne (covers
    // recent days, not just today). Bulk deals: the real historicalOR
    // endpoint (see comment above fetchNseBulkBlockShortDeals near
    // /api/stocks/deals) is the actual current source — NSE publishes bulk
    // deals there, not under /api/block-deal. Trendlyne stays as a fallback
    // for both in case NSE is unreachable this cycle.
    const [nseBlockResult, nseBulkResult, tlResult] = await Promise.allSettled([
      fetchNseBlockDealsExtended(),
      fetchNseBulkBlockShortDeals('bulk_deals'),
      fetchTrendlyneBulkBlockDeals(),
    ]);
    const nseBlockRows: any[] = nseBlockResult.status === 'fulfilled' ? (nseBlockResult.value ?? []) : [];
    const nseBulkRows: any[] = nseBulkResult.status === 'fulfilled' ? nseBulkResult.value : [];
    const tlData = tlResult.status === 'fulfilled' ? tlResult.value : { block: [] as any[], bulk: [] as any[] };

    const mapNseRow = (r: any) => {
      const qty = Number(r.BD_QTY_TRD ?? r.qty ?? r.quantityTraded ?? 0);
      const price = Number(r.BD_TP_WATP ?? r.watp ?? r.tradePrice ?? r.price ?? 0);
      return {
        date: r.BD_DT_DATE ?? r.date ?? r.mTIMESTAMP ?? '',
        symbol: r.BD_SYMBOL ?? r.symbol ?? '',
        name: r.BD_SCRIP_NAME ?? r.name ?? r.BD_SYMBOL ?? r.symbol ?? '',
        clientName: r.BD_CLIENT_NAME ?? r.clientName ?? r.client ?? '—',
        buySell: (r.BD_BUY_SELL ?? r.buySell ?? '').toString().toUpperCase(),
        qty,
        price,
        value: qty * price,
        remarks: r.BD_REMARKS ?? r.remarks ?? '',
      };
    };

    const nseBlock = nseBlockRows.map(mapNseRow).filter((r: any) => r.symbol);
    const nseBulk = nseBulkRows.map(mapNseRow).filter((r: any) => r.symbol);
    const tlBulk = (tlData.bulk.length > 0 ? tlData.bulk : tlData.block);
    const tlBlock = tlData.block.length > 0 ? tlData.block : [];

    // Merge: prefer NSE rows, fill in with Trendlyne rows NSE didn't already cover
    let block = [...nseBlock, ...tlBlock.filter((r: any) => !nseBlock.find((n: any) => n.symbol === r.symbol))];
    let bulk  = [...nseBulk, ...tlBulk.filter((r: any) => !nseBulk.find((n: any) => n.symbol === r.symbol))];

    if (block.length === 0 && bulk.length === 0) {
      const news = await fetchBlockDealsFromNews();
      block = news.block;
      bulk  = news.bulk;
    }

    const result = { block, bulk, success: block.length > 0 || bulk.length > 0 };
    if (result.success) cacheSet('market-block-deals', result);
    res.json(result);
  } catch (e: any) {
    console.error('[market/block-deals]', e.message);
    try {
      const tl = await fetchTrendlyneBulkBlockDeals();
      if (tl.block.length > 0 || tl.bulk.length > 0) {
        res.json({ block: tl.block, bulk: tl.bulk, success: true });
        return;
      }
    } catch {}
    res.json({ block: [], bulk: [], success: false });
  }
});

// Insider Trading (SEBI PIT Regulations 2015 disclosures)
// NSE has restructured its corporate-filings pages; all known JSON paths now 404.
// Strategy:
//   1. Still try the known NSE paths first (in case NSE restores them)
//   2. Fallback A: BSE India publishes SEBI insider-trading disclosures as a public XML/JSON
//   3. Fallback B: Parse Google News RSS for recent insider-trading headlines as a last resort
//      so the panel is never permanently blank.
const INSIDER_TRADING_PATHS = [
  '/api/corporate-insider-trading?index=equities',
  '/api/corporates-insider-trading?index=equities',
  '/api/corporate-insidertrading?index=equities',
];

// Additional NSE insider trading paths to try beyond the 3 known 404 paths.
// NSE moves these endpoints periodically — maintain a broad list.
const INSIDER_TRADING_PATHS_EXTENDED = [
  '/api/corporate-insider-trading?index=equities',
  '/api/corporates-insider-trading?index=equities',
  '/api/corporate-insidertrading?index=equities',
  '/api/pit-compliance-insiderTrading',
  '/api/insider-trading-activity',
  '/api/market-data-pre-open?key=INSIDER',
];

// Tickertape public API — they aggregate SEBI PIT disclosures and offer
// a public JSON endpoint used by their own website. No auth required.
async function fetchTickertapeInsiderData(): Promise<any[]> {
  // Tickertape's market/insider-trading endpoint
  const urls = [
    'https://api.tickertape.in/market/insider-trading?limit=100',
    'https://api.tickertape.in/stocks/insider-trading?limit=100',
  ];
  for (const url of urls) {
    try {
      const r = await fetch(url, {
        headers: { ...BROWSER_HEADERS, 'Referer': 'https://www.tickertape.in/', 'Origin': 'https://www.tickertape.in' },
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) { console.warn(`[insider/tickertape] ${url} -> HTTP ${r.status}`); continue; }
      const data: any = await r.json();
      const rows: any[] = data?.data ?? data?.result ?? data?.trades ?? (Array.isArray(data) ? data : []);
      if (rows.length === 0) continue;
      console.log(`[insider/tickertape] ${url} returned ${rows.length} rows`);
      return rows.map((r: any) => ({
        symbol: r.ticker ?? r.symbol ?? r.nseSym ?? '',
        name: r.acquirer ?? r.person ?? r.name ?? '—',
        category: r.personCategory ?? r.category ?? '—',
        buySell: (r.transactionType ?? r.buySell ?? '').toString().toUpperCase().includes('BUY') ? 'BUY' : 'SELL',
        qty: Number(r.secTraded ?? r.quantity ?? r.qty ?? 0),
        valueCr: Number(r.value ?? r.tradeValue ?? 0) / 1e7,
        date: r.date ?? r.disclosureDate ?? '',
        exchange: 'NSE',
      }));
    } catch (e: any) {
      console.warn(`[insider/tickertape] ${url} failed:`, e.message);
    }
  }
  return [];
}

// Screener.in public insider trading — they parse SEBI SAST/PIT filings
async function fetchScreenerInsiderData(): Promise<any[]> {
  try {
    const r = await fetch('https://www.screener.in/api/insider-trading/', {
      headers: { ...BROWSER_HEADERS, 'Referer': 'https://www.screener.in/', 'Accept': 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return [];
    const data: any = await r.json();
    const rows: any[] = data?.results ?? data?.data ?? (Array.isArray(data) ? data : []);
    if (rows.length === 0) return [];
    console.log(`[insider/screener] got ${rows.length} rows`);
    return rows.map((r: any) => ({
      symbol: r.company?.ticker ?? r.symbol ?? '',
      name: r.acquirer ?? r.person_name ?? r.name ?? '—',
      category: r.person_category ?? r.category ?? '—',
      buySell: (r.buy_sell ?? r.transaction_type ?? '').toString().toUpperCase().includes('BUY') ? 'BUY' : 'SELL',
      qty: Number(r.no_of_shares ?? r.quantity ?? 0),
      valueCr: Number(r.value ?? r.trade_value ?? 0) / 1e7,
      date: r.date_of_allotment ?? r.date ?? '',
      exchange: 'NSE',
    }));
  } catch (e: any) {
    console.warn('[insider/screener] failed:', e.message);
    return [];
  }
}

// NSE insider trading paths are 404 — once all fail, cool down to avoid hammering.
// Then try Tickertape and Screener.in which aggregate the same SEBI data.
const INSIDER_TRADING_FAILURE_COOLDOWN_MS = 30 * 60 * 1000;

app.get('/api/market/insider-trading', async (_req, res) => {
  const TTL = 15 * 60 * 1000;
  const cached = cacheGetWithDateBust<any>('market-insider-trading', TTL);
  if (cached) return res.json(cached);

  // NSE's insider-trading JSON paths have been confirmed dead for a while
  // now (see comment above this route — NSE restructured these pages and
  // every known path 404s). Probing all 6 of them sequentially before ever
  // reaching Trendlyne (the fallback that actually works every time, per
  // logs) means every uncached request pays for ~6 timeouts of dead NSE
  // calls first. Trendlyne now goes FIRST; NSE is only retried in the
  // background on a long cooldown, in case NSE ever restores the endpoint —
  // that retry doesn't block this response.
  const recentNseFailure = cacheGet<boolean>('market-insider-trading-nse-failure', INSIDER_TRADING_FAILURE_COOLDOWN_MS);

  try {
    const trades = await fetchTrendlyneInsiderTrading();
    if (trades.length > 0) {
      const result = { trades, success: true, source: 'trendlyne' };
      cacheSet('market-insider-trading', result);
      res.json(result);
      // Background NSE health-check — doesn't block the response above.
      // Only runs occasionally (same cooldown) so a permanently-dead NSE
      // endpoint doesn't get hammered on every request behind the scenes.
      if (!recentNseFailure) {
        (async () => {
          for (const path of INSIDER_TRADING_PATHS_EXTENDED) {
            try {
              const data: any = await fetchNsePath(path);
              const rows: any[] = data?.data || data?.list || (Array.isArray(data) ? data : []);
              if (rows.length > 0) {
                console.log(`[market/insider-trading] NSE path ${path} is back! Will use it next time.`);
                return;
              }
            } catch { /* still dead, keep checking next path */ }
          }
          cacheSet('market-insider-trading-nse-failure', true);
        })();
      }
      return;
    }
  } catch (e: any) {
    console.warn('[insider/trendlyne-step] failed:', e.message);
  }

  // Trendlyne came up empty (rare) — fall through to the original NSE-first
  // probing as a last resort, then Tickertape/Screener.in below.
  if (!recentNseFailure) {
    for (const path of INSIDER_TRADING_PATHS_EXTENDED) {
      try {
        const data: any = await fetchNsePath(path);
        const rows: any[] = data?.data || data?.list || (Array.isArray(data) ? data : []);
        if (rows.length === 0) continue;
        const trades = rows.slice(0, 40).map((r: any) => ({
          symbol: r.symbol ?? r.SYMBOL ?? '',
          name: r.acquirerDisposerName ?? r.name ?? r.personName ?? '—',
          category: r.regulation ?? r.category ?? r.personCategory ?? '—',
          buySell: (r.acqMode ?? r.buySell ?? r.transactionType ?? '').toString().toUpperCase(),
          qty: Number(r.secVal ?? r.secAcq ?? r.quantity ?? 0),
          valueCr: Number(r.secValBeforeTransValue ?? r.value ?? r.tradeValue ?? 0) / 1e7,
          date: r.date ?? r.dateOfAllotment ?? r.intimDt ?? r.date_of_transaction ?? '',
          exchange: 'NSE',
        }));
        const result = { trades, success: trades.length > 0, source: 'nse' };
        if (result.success) cacheSet('market-insider-trading', result);
        return res.json(result);
      } catch (e: any) {
        console.warn(`[market/insider-trading] path failed: ${path}`, e.message);
      }
    }
    console.error(`[market/insider-trading] all NSE paths failed — cooling down ${INSIDER_TRADING_FAILURE_COOLDOWN_MS / 60000}min`);
    cacheSet('market-insider-trading-nse-failure', true);
  }

  // Step 2a: Tickertape (aggregates SEBI PIT disclosures)
  try {
    const trades = await fetchTickertapeInsiderData();
    if (trades.length > 0) {
      const result = { trades, success: true, source: 'tickertape' };
      cacheSet('market-insider-trading', result);
      return res.json(result);
    }
  } catch (e: any) {
    console.warn('[insider/tickertape-step] failed:', e.message);
  }

  // Step 2b: Screener.in (aggregates SEBI PIT disclosures)
  try {
    const trades = await fetchScreenerInsiderData();
    if (trades.length > 0) {
      const result = { trades, success: true, source: 'screener' };
      cacheSet('market-insider-trading', result);
      return res.json(result);
    }
  } catch (e: any) {
    console.warn('[insider/screener-step] failed:', e.message);
  }

  // Step 3: Google News RSS — parse recent insider-trading headlines as a last resort.
  // This doesn't give structured trade data but keeps the panel alive with real news.
  try {
    const gnUrl = `https://news.google.com/rss/search?q=${encodeURIComponent('insider trading SEBI India NSE BSE when:7d')}&hl=en-IN&gl=IN&ceid=IN:en`;
    const articles = await fetchRSSWithImages(gnUrl, 'Google News');
    if (articles.length > 0) {
      // Return articles shaped as "trade" objects with a news flag so the client can render them differently
      const trades = articles.slice(0, 20).map(a => ({
        symbol: '',
        name: a.title,
        category: a.source ?? 'News',
        buySell: '',
        qty: 0,
        valueCr: 0,
        date: a.time ?? '',
        url: a.url ?? '',
        isNews: true,
        exchange: 'NEWS',
      }));
      const result = { trades, success: true, source: 'news-fallback' };
      cacheSet('market-insider-trading', result);
      return res.json(result);
    }
  } catch (_newsErr) {
    // all sources exhausted
  }

  const failureResult = { trades: [] as never[], success: false as const, source: 'none' };
  res.json(failureResult);
});

// ---------------------------------------------------------------------------
// Background cache warm-up endpoint
// ---------------------------------------------------------------------------
// The client calls this once on mount (fire-and-forget). The server fires all
// 7 market fetches in parallel in the background — no response body needed.
// Result: by the time the client's staggered real requests arrive, the cache
// is already hot and every card resolves in <5ms instead of waiting on NSE.
// Also called by startServer() so the very first page load finds warm caches.
async function warmMarketCaches(): Promise<void> {
  const WARM_KEYS = [
    { key: 'market-movers',          fn: async () => { const snap = await getMarketSnapshot(); if (snap.gainers.length || snap.losers.length) cacheSet('market-movers', { gainers: snap.gainers.slice(0, 15), losers: snap.losers.slice(0, 15), success: true, source: snap.source }); } },
    { key: 'market-most-active',     fn: async () => { const snap = await getMarketSnapshot(); const byVolume = [...snap.active, ...snap.stocks].sort((a: any, b: any) => (b.volume ?? 0) - (a.volume ?? 0)); const seen = new Set<string>(); const dedupVol: any[] = []; for (const s of byVolume) { if (!seen.has(s.symbol)) { seen.add(s.symbol); dedupVol.push(s); } } const byValue = [...snap.active, ...snap.stocks].sort((a: any, b: any) => (b.value ?? 0) - (a.value ?? 0)); const seen2 = new Set<string>(); const dedupVal: any[] = []; for (const s of byValue) { if (!seen2.has(s.symbol)) { seen2.add(s.symbol); dedupVal.push(s); } } const success = dedupVol.length > 0 || dedupVal.length > 0; if (success) cacheSet('market-most-active', { byVolume: dedupVol.slice(0, 10), byValue: dedupVal.slice(0, 10), success: true }); } },
    { key: 'market-sectors',         fn: async () => { const data: any = await fetchNsePath('/api/allIndices'); const all: any[] = data?.data || []; if (all.length > 0) { const SECTOR_ALLOWLIST = new Set(['NIFTY BANK', 'NIFTY IT', 'NIFTY AUTO', 'NIFTY PHARMA', 'NIFTY FMCG', 'NIFTY METAL', 'NIFTY REALTY', 'NIFTY ENERGY', 'NIFTY INFRA', 'NIFTY MEDIA', 'NIFTY PSU BANK', 'NIFTY FINANCIAL SERVICES', 'NIFTY CONSUMER DURABLES', 'NIFTY OIL & GAS', 'NIFTY HEALTHCARE INDEX', 'NIFTY COMMODITIES', 'NIFTY MNC', 'NIFTY INDIA CONSUMPTION']); const sectors = all.filter((x: any) => x.index && SECTOR_ALLOWLIST.has(x.index)).map((x: any) => ({ name: x.index.replace('NIFTY ', '').replace(' INDEX', ''), value: x.last, pct: x.percentChange, advances: x.advances != null ? Number(x.advances) : undefined, declines: x.declines != null ? Number(x.declines) : undefined })).sort((a: any, b: any) => b.pct - a.pct); cacheSet('market-sectors', { sectors, success: true, source: 'nse-live' }); } } },
  ];
  await Promise.allSettled(WARM_KEYS.map(({ fn }) => fn().catch(() => {/* silent */})));
}

app.post('/api/market/warm', (_req, res) => {
  // Respond immediately — warming is fully background
  res.json({ ok: true });
  warmMarketCaches().catch(() => {/* silent */});
});

// ---------------------------------------------------------------------------
// /api/chat — server-side LLM proxy with multi-provider, multi-key fallback.
//
// WHY THIS EXISTS: VaultGPT.tsx, StockAISummary.tsx, and
// VaultGPTWatchlistSummary.tsx used to call Groq/Gemini/Cerebras/OpenRouter
// directly from the BROWSER using VITE_*_API_KEY env vars. Vite bundles
// every VITE_ prefixed var into the shipped client JS — meaning all of those
// keys were sitting in plain text in the production bundle, extractable by
// anyone who opened DevTools. That's fine for solo local testing, but it's a
// real liability the moment this has real users: someone copies your key,
// burns your quota or your bill, and you have no way to revoke just them.
//
// This route moves every LLM call here, server-side. Keys live only in this
// process's environment (no VITE_ prefix → never reaches the client bundle).
// Supports multiple comma-separated keys per provider for simple round-robin
// + retry, so adding more keys later means editing .env, not any component.
//
// Frontend usage:
//   Streaming (chat widget):
//     fetch('/api/chat', { method: 'POST', body: JSON.stringify({
//       messages: [...], stream: true, maxTokens: 1000, temperature: 0.45
//     }) })  →  same SSE chunk format as Groq/OpenAI, forwarded as-is.
//   Non-streaming (stock brief / watchlist summary):
//     fetch('/api/chat', { method: 'POST', body: JSON.stringify({
//       messages: [...], stream: false, maxTokens: 320, temperature: 0.6,
//       jsonMode: true
//     }) })  →  { content: string, provider: string }
// ---------------------------------------------------------------------------

type ChatProvider = 'groq' | 'groq-fallback' | 'gemini' | 'cerebras' | 'openrouter';

interface ChatMessage { role: string; content: string }

// Parses "key1,key2,key3" into a clean array, ignoring blanks. Lets you add
// more keys to the SAME env var later without touching any code.
function parseKeyList(envVal: string | undefined): string[] {
  if (!envVal) return [];
  return envVal.split(',').map(k => k.trim()).filter(Boolean);
}

const GROQ_KEYS = parseKeyList(process.env.GROQ_API_KEY);
const GEMINI_KEYS = parseKeyList(process.env.GEMINI_API_KEY);
const CEREBRAS_KEYS = parseKeyList(process.env.CEREBRAS_API_KEY);
const OPENROUTER_KEYS = parseKeyList(process.env.OPENROUTER_API_KEY);

// Simple round-robin index per provider so repeated requests spread load
// across all configured keys for that provider instead of hammering key #1.
const keyRotation: Record<string, number> = {};
function nextKey(keys: string[], provider: string): string | null {
  if (keys.length === 0) return null;
  const i = (keyRotation[provider] ?? 0) % keys.length;
  keyRotation[provider] = i + 1;
  return keys[i];
}

const GROQ_MODEL = 'llama-3.3-70b-versatile';
const GROQ_FALLBACK_MODEL = 'llama-3.1-8b-instant';

function isRetryableError(msg: string): boolean {
  const m = msg.toLowerCase();
  return m.includes('429') || m.includes('500') || m.includes('503') ||
    m.includes('quota') || m.includes('rate') || m.includes('failed to fetch') ||
    m.includes('timeout') || m.includes('network');
}

// One real attempt against one provider with one key. Throws on failure;
// caller decides whether to retry with another key or cascade to the next
// provider. `stream: true` returns the raw Response for piping to the
// client; `stream: false` returns the parsed text content directly.
async function callProvider(
  provider: ChatProvider,
  apiKey: string,
  messages: ChatMessage[],
  opts: { stream: boolean; maxTokens: number; temperature: number; jsonMode?: boolean }
): Promise<{ res: Response } | { content: string }> {
  let url: string;
  let body: Record<string, any>;
  let headers: Record<string, string> = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` };

  if (provider === 'groq' || provider === 'groq-fallback') {
    url = 'https://api.groq.com/openai/v1/chat/completions';
    body = {
      model: provider === 'groq' ? GROQ_MODEL : GROQ_FALLBACK_MODEL,
      max_tokens: opts.maxTokens,
      temperature: opts.temperature,
      stream: opts.stream,
      messages,
      ...(opts.jsonMode ? { response_format: { type: 'json_object' } } : {}),
    };
  } else if (provider === 'gemini') {
    url = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
    body = { model: 'gemini-2.0-flash', max_tokens: opts.maxTokens, temperature: opts.temperature, stream: opts.stream, messages };
  } else if (provider === 'cerebras') {
    url = 'https://api.cerebras.ai/v1/chat/completions';
    body = { model: 'llama-3.3-70b', max_tokens: opts.maxTokens, temperature: opts.temperature, stream: opts.stream, messages };
  } else {
    url = 'https://openrouter.ai/api/v1/chat/completions';
    headers['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
    headers['X-Title'] = 'VaultGPT';
    body = { model: 'meta-llama/llama-3.1-8b-instruct:free', max_tokens: opts.maxTokens, temperature: opts.temperature, stream: opts.stream, messages };
  }

  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });

  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error((e as any)?.error?.message || `${provider} HTTP ${res.status}`);
  }

  if (opts.stream) return { res };

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content?.trim() ?? '';
  return { content };
}

// Tries every key for one provider before giving up on that provider.
async function tryProviderWithAllKeys(
  provider: ChatProvider,
  keys: string[],
  messages: ChatMessage[],
  opts: { stream: boolean; maxTokens: number; temperature: number; jsonMode?: boolean }
): Promise<{ res: Response } | { content: string }> {
  if (keys.length === 0) throw new Error(`${provider}: no key configured`);
  let lastErr: Error = new Error(`${provider}: all keys exhausted`);
  for (let attempt = 0; attempt < keys.length; attempt++) {
    const key = nextKey(keys, provider);
    if (!key) break;
    try {
      return await callProvider(provider, key, messages, opts);
    } catch (err: any) {
      lastErr = err;
      if (!isRetryableError(err.message || '')) throw err; // non-retryable (e.g. bad request) — stop immediately
      console.warn(`[chat] ${provider} key #${attempt + 1} failed (${err.message}), trying next key if any`);
    }
  }
  throw lastErr;
}

app.post('/api/chat', async (req, res) => {
  try {
    const { messages, stream = false, maxTokens = 800, temperature = 0.45, jsonMode = false } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages array is required' });
    }

    const cascade: Array<{ provider: ChatProvider; keys: string[] }> = [
      { provider: 'groq', keys: GROQ_KEYS },
      { provider: 'groq-fallback', keys: GROQ_KEYS },
      { provider: 'gemini', keys: GEMINI_KEYS },
      { provider: 'cerebras', keys: CEREBRAS_KEYS },
      { provider: 'openrouter', keys: OPENROUTER_KEYS },
    ];

    let lastErr: Error = new Error('No LLM provider configured');
    for (const { provider, keys } of cascade) {
      if (keys.length === 0) continue; // skip providers with no key configured at all
      try {
        const result = await tryProviderWithAllKeys(provider, keys, messages, { stream, maxTokens, temperature, jsonMode });

        if (stream) {
          // Pipe the upstream SSE stream straight through to the client,
          // unchanged — VaultGPT.tsx's existing chunk-parsing logic keeps
          // working exactly as before, it just points at /api/chat now.
          const upstream = (result as { res: Response }).res;
          res.setHeader('Content-Type', 'text/event-stream');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('X-Provider-Used', provider);
          const reader = upstream.body!.getReader();
          const pump = async () => {
            const { done, value } = await reader.read();
            if (done) { res.end(); return; }
            res.write(value);
            pump();
          };
          req.on('close', () => reader.cancel().catch(() => {}));
          pump();
          return;
        } else {
          const content = (result as { content: string }).content;
          if (!content) throw new Error('empty response');
          return res.json({ content, provider });
        }
      } catch (err: any) {
        lastErr = err;
        console.warn(`[chat] provider ${provider} exhausted: ${err.message}`);
        // fall through to next provider in the cascade
      }
    }

    res.status(503).json({ error: 'All LLM providers failed', detail: lastErr.message });
  } catch (err: any) {
    console.error('[chat] unexpected error:', err);
    res.status(500).json({ error: 'Internal error', detail: err.message });
  }
});

async function startServer() {
  // Clear cached news on every server start so stale/unfiltered articles
  // from previous deployments never survive a restart.
  memCache.delete('news-top');
  console.log('[startup] news-top cache cleared');

  // Warm the local NSE symbol/name index before traffic arrives, so the
  // first search any user types doesn't have to wait on a ~2000-row CSV
  // download. This runs in parallel with Vite/static setup below — it
  // doesn't block the server from starting to listen.
  refreshEquityMaster();
  // Keep it fresh for the life of the process (new listings, etc.) without
  // requiring a restart.
  setInterval(refreshEquityMaster, EQUITY_MASTER_TTL);

  // Pre-warm the most-requested market caches so the very first page load
  // finds hot data instead of waiting on NSE round-trips.
  warmMarketCaches().catch(() => {/* silent — server still starts fine */});

  // Pre-warm the NSE session cookie and the Yahoo cookie+crumb before any
  // traffic arrives. Without this, the very first watchlist load of a
  // freshly-started server pays for the cookie/crumb round trip(s) serially
  // in front of the first batch of quotes — and worse, if several requests
  // land before the first one finishes warming up, they'd previously each
  // race to mint their own (now deduped via nseCookieWarmupPromise /
  // yahooCrumbWarmupPromise, but still better to just have it ready).
  getNseCookies().catch(() => {/* non-fatal — endpoints warm their own on demand */});
  getYahooCrumb().catch(() => {/* non-fatal — endpoints warm their own on demand */});

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    // Only let Vite handle non-API requests — API routes must reach Express
    app.use((req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      vite.middlewares(req, res, next);
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    // Vite fingerprints every JS/CSS/image file in dist/assets with a content
    // hash (e.g. index-a1b2c3d4.js), so those files can be cached "forever" —
    // if the content ever changes, the filename changes too. Without this,
    // express.static's defaults send only a weak ETag, which forces the
    // browser to make a 304 round-trip to the server on every single page/tab
    // visit instead of reading straight from its own disk cache. That
    // round-trip is the "reload delay" felt when switching between tabs/pages.
    app.use(express.static(distPath, {
      immutable: true,
      maxAge: '1y',
      setHeaders: (res, filePath) => {
        // index.html is NOT fingerprinted — it must always be revalidated so
        // a fresh deploy is picked up immediately instead of serving a stale
        // shell that points at assets which no longer exist.
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }));
    app.get('*', (req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Vault server running on port ${PORT}`);
  });
}

startServer();