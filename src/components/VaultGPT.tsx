import React, { useState, useRef, useEffect, useCallback } from 'react';
import { X, Send, RotateCcw, ChevronDown, Search } from 'lucide-react';
import DOMPurify from 'dompurify';

// ─── Types ────────────────────────────────────────────────────────────────────
interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  ts: Date;
  liveSymbol?: string | null; // symbol whose live data was fetched for this response
}

// ─── LLM calls ───────────────────────────────────────────────────────────────
// All provider calls (Groq, Gemini, Cerebras, OpenRouter, with fallback
// cascade) now happen server-side in /api/chat (see server.ts). No provider
// key lives in this file — VITE_ env vars get bundled straight into the
// shipped client JS, which is a real liability once this has real users.

// ─── Model config ────────────────────────────────────────────────────────────
// llama-3.3-70b-versatile — best quality on Groq free tier, 128K context
// Falls back to llama-3.1-8b-instant (lighter, almost never rate-limited)
// Model selection (Groq primary/fallback, Gemini, Cerebras, OpenRouter) and
// the full retry cascade now live server-side in /api/chat — see server.ts.

// ─── Name → NSE Symbol map ───────────────────────────────────────────────────
// Handles casual names users type: "reliance", "tata motors", "sbi", "hdfc bank"
const NAME_TO_SYMBOL: Record<string, string> = {
  // Banks
  'SBI': 'SBIN', 'STATE BANK': 'SBIN', 'STATE BANK OF INDIA': 'SBIN',
  'HDFC BANK': 'HDFCBANK', 'ICICI BANK': 'ICICIBANK', 'ICICI': 'ICICIBANK',
  'AXIS BANK': 'AXISBANK', 'KOTAK BANK': 'KOTAKBANK', 'KOTAK': 'KOTAKBANK',
  'YES BANK': 'YESBANK', 'INDUSIND': 'INDUSINDBK', 'INDUSIND BANK': 'INDUSINDBK',
  'PNB': 'PNB', 'PUNJAB NATIONAL': 'PNB', 'BANK OF BARODA': 'BANKBARODA', 'BOB': 'BANKBARODA',
  'CANARA': 'CANARABANK', 'CANARA BANK': 'CANARABANK', 'UNION BANK': 'UNIONBANK',
  'FEDERAL BANK': 'FEDERALBNK', 'FEDERAL': 'FEDERALBNK',
  'IDFC BANK': 'IDFCFIRSTB', 'IDFC FIRST': 'IDFCFIRSTB',
  // IT
  'TCS': 'TCS', 'TATA CONSULTANCY': 'TCS',
  'INFOSYS': 'INFY', 'INFY': 'INFY',
  'WIPRO': 'WIPRO', 'HCL': 'HCLTECH', 'HCL TECH': 'HCLTECH',
  'TECH MAHINDRA': 'TECHM', 'TECHM': 'TECHM',
  'MPHASIS': 'MPHASIS', 'LTIMINDTREE': 'LTIM', 'LTI': 'LTIM',
  'PERSISTENT': 'PERSISTENT', 'COFORGE': 'COFORGE',
  // Auto
  'TATA MOTORS': 'TATAMOTORS', 'MARUTI': 'MARUTI', 'MARUTI SUZUKI': 'MARUTI',
  'MAHINDRA': 'M&M', 'HERO MOTO': 'HEROMOTOCO', 'HERO': 'HEROMOTOCO',
  'BAJAJ AUTO': 'BAJAJ-AUTO', 'TVS': 'TVSMOTOR', 'TVS MOTOR': 'TVSMOTOR',
  'ASHOK LEYLAND': 'ASHOKLEY', 'EICHER': 'EICHERMOT', 'ROYAL ENFIELD': 'EICHERMOT',
  // Energy / Oil
  'RELIANCE': 'RELIANCE', 'RIL': 'RELIANCE',
  'ONGC': 'ONGC', 'OIL INDIA': 'OIL', 'IOC': 'IOC', 'INDIAN OIL': 'IOC',
  'BPCL': 'BPCL', 'HPCL': 'HPCL', 'PETRONET': 'PETRONET', 'GAIL': 'GAIL',
  'IGL': 'IGL', 'INDRAPRASTHA GAS': 'IGL', 'MGL': 'MGL',
  // Pharma
  'SUN PHARMA': 'SUNPHARMA', 'SUN': 'SUNPHARMA',
  'DR REDDY': 'DRREDDY', "DR REDDY'S": 'DRREDDY',
  'CIPLA': 'CIPLA', 'DIVIS': 'DIVISLAB', 'DIVI': 'DIVISLAB',
  'AUROBINDO': 'AUROPHARMA', 'LUPIN': 'LUPIN', 'TORRENT PHARMA': 'TORNTPHARM',
  'ALKEM': 'ALKEM', 'IPCA': 'IPCALAB', 'MANKIND': 'MANKIND',
  // FMCG
  'HUL': 'HINDUNILVR', 'HINDUSTAN UNILEVER': 'HINDUNILVR',
  'ITC': 'ITC', 'NESTLE': 'NESTLEIND', 'BRITANNIA': 'BRITANNIA',
  'DABUR': 'DABUR', 'GODREJ CONSUMER': 'GODREJCP', 'MARICO': 'MARICO',
  'COLGATE': 'COLPAL', 'EMAMI': 'EMAMILTD', 'TATA CONSUMER': 'TATACONSUM',
  // Metals
  'TATA STEEL': 'TATASTEEL', 'JSPL': 'JINDALSTEL', 'JINDAL STEEL': 'JINDALSTEL',
  'SAIL': 'SAIL', 'HINDALCO': 'HINDALCO', 'NALCO': 'NALCO',
  'VEDANTA': 'VEDL', 'NMDC': 'NMDC', 'COAL INDIA': 'COALINDIA',
  // Finance / NBFC
  'BAJAJ FINANCE': 'BAJFINANCE', 'BAJAJ FIN': 'BAJFINANCE',
  'BAJAJ FINSERV': 'BAJAJFINSV', 'MUTHOOT': 'MUTHOOTFIN', 'MANAPPURAM': 'MANAPPURAM',
  'SHRIRAM': 'SHRIRAMFIN', 'CHOLAMANDALAM': 'CHOLAFIN', 'CHOLA': 'CHOLAFIN',
  'L&T FINANCE': 'LTF', 'PIRAMAL': 'PEL',
  // Infra / Capital Goods
  'L&T': 'LT', 'LARSEN': 'LT', 'LARSEN AND TOUBRO': 'LT',
  'ABB': 'ABB', 'SIEMENS': 'SIEMENS', 'BHEL': 'BHEL',
  'ADANI PORTS': 'ADANIPORTS', 'ADANI GREEN': 'ADANIGREEN',
  'ADANI ENTERPRISES': 'ADANIENT', 'ADANI': 'ADANIENT',
  'ADANI POWER': 'ADANIPOWER',
  // Telecom
  'IDEA': 'IDEA', 'VODAFONE IDEA': 'IDEA', 'VI': 'IDEA',
  'AIRTEL': 'BHARTIARTL', 'BHARTI AIRTEL': 'BHARTIARTL', 'BHARTI': 'BHARTIARTL',
  'INDUS TOWERS': 'INDUSTOWER',
  // Consumer / Retail
  'ZOMATO': 'ZOMATO', 'PAYTM': 'PAYTM', 'NYKAA': 'FSN', 'POLICYBAZAAR': 'POLICYBZR',
  'DMART': 'DMART', 'AVENUE SUPERMARTS': 'DMART',
  'TITAN': 'TITAN', 'TRENT': 'TRENT',
  // Insurance
  'HDFC LIFE': 'HDFCLIFE', 'SBI LIFE': 'SBILIFE', 'ICICI PRU': 'ICICIPRULI',
  'STAR HEALTH': 'STARHEALTH',
  // Real Estate
  'DLF': 'DLF', 'GODREJ PROPERTIES': 'GODREJPROP', 'PRESTIGE': 'PRESTIGE',
  // Paints / Chemicals
  'PIDILITE': 'PIDILITIND', 'ASIAN PAINTS': 'ASIANPAINT', 'BERGER': 'BERGEPAINT',
  // Cement
  'ULTRATECH': 'ULTRACEMCO', 'ULTRACEMCO': 'ULTRACEMCO',
  'SHREE CEMENT': 'SHREECEM', 'AMBUJA': 'AMBUJACEMENT', 'ACC': 'ACC',
  // Power / Utilities
  'POWER GRID': 'POWERGRID', 'NTPC': 'NTPC', 'TATA POWER': 'TATAPOWER',
  // Defence / PSU
  'IRCTC': 'IRCTC', 'HAL': 'HAL', 'BEL': 'BEL', 'MAZAGON': 'MAZDOCK',
  // Electronics
  'DIXON': 'DIXON', 'AMBER': 'AMBER', 'VOLTAS': 'VOLTAS', 'BLUE STAR': 'BLUESTARCO',
  // Drone
  'IDEAFORGE': 'IDEAFORGE',
};

// Resolve casual name → NSE symbol. Longest match wins to avoid partial collisions.
function nameToSymbol(text: string): string | null {
  const upper = text.toUpperCase().trim();
  const entries = Object.entries(NAME_TO_SYMBOL).sort((a, b) => b[0].length - a[0].length);
  for (const [name, sym] of entries) {
    if (upper.includes(name)) return sym;
  }
  return null;
}

// ─── Conceptual question detector ────────────────────────────────────────────
// Returns true for educational/generic questions — no live data needed.
// Skipping the fetch saves ~1-2s per response.
// IMPORTANT: "What is Reliance's RSI?" must NOT be treated as conceptual —
// it contains a specific stock name and needs live data. We only skip if
// it's a pure definitional question with NO stock reference.
function isConceptualQuestion(text: string): boolean {
  const t = text.toLowerCase();
  const eduTriggers = ['what is ', 'what are ', 'how does', 'how do ', 'how to ', 'explain ', 'difference between', ' vs ', 'meaning of', 'basics of', 'teach me', 'beginner'];
  const finTerms = ['rsi', 'macd', 'ema', 'sma', 'bollinger', 'pe ratio', 'p/e', 'book value', 'eps', 'roce', 'roe', 'ebitda', 'pcr', 'vix', 'delivery %', 'circuit', 'beta', 'dividend', 'bonus share', 'stock split', 'ipo process'];
  const hasTrigger = eduTriggers.some(tr => t.includes(tr));
  const hasTerm = finTerms.some(term => t.includes(term));
  const genericMarket = /why (did|does|is|are|do) (the )?(market|nifty|sensex|stock)/i.test(text)
    || /what (moves?|drives?|affects?) (nifty|sensex|market|bank nifty)/i.test(text);

  // If the message references a specific named stock (from NAME_TO_SYMBOL keys or looks like a ticker),
  // it's NOT conceptual — the user wants live data for that specific stock.
  const upperText = text.toUpperCase();
  const mentionsSpecificStock = Object.keys(NAME_TO_SYMBOL).some(name => upperText.includes(name))
    || /\b[A-Z]{2,}(BANK|FIN|TECH|PHARMA|AUTO)?\b/.test(text.replace(/\b(RSI|MACD|EMA|SMA|NIFTY|SENSEX|NSE|BSE|FII|DII|PCR|VIX|IPO|GDP|CPI|RBI|OI|PE|ROE|ROCE)\b/g, ''));

  if (mentionsSpecificStock) return false;

  return (hasTrigger && hasTerm) || genericMarket;
}


// ─── Live Data Fetcher ───────────────────────────────────────────────────────
// Fetches real data from Vault's own backend and formats it as context
// for the LLM. This is the core fix — VaultGPT was hallucinating because
// it had NO access to live prices, screener data, or market state.
// Now every question gets real data injected before the model is called.

interface LiveContext {
  timestamp: string;
  stockData?: {
    symbol: string;
    name: string;
    ltp: number;
    chgPct: number;
    chg: number;
    dayHigh: number | null;
    dayLow: number | null;
    fiftyTwoWeekHigh: number | null;
    fiftyTwoWeekLow: number | null;
    prevClose: number;
  } | null;
  indices?: Array<{ name: string; value: number; pct: number; change: number }>;
  movers?: {
    gainers: Array<{ symbol: string; name: string; price: number; pct: number }>;
    losers: Array<{ symbol: string; name: string; price: number; pct: number }>;
  };
  fiiDii?: {
    date: string;
    fii: { buy: number; sell: number; net: number };
    dii: { buy: number; sell: number; net: number };
  };
  sectors?: Array<{ name: string; pct: number; advances: number; declines: number }>;
  announcements?: Array<{ title: string; date: string | null; subject: string | null }>;
  technicals?: {
    sma20: number | null; sma50: number | null; sma200: number | null;
    rsi14: number | null; rsiSignal: string;
    macd: number | null; macdSignal: number | null; macdHist: number | null;
    trend: string;
    ema20: number | null; ema50: number | null;
    bollingerUpper: number | null; bollingerLower: number | null;
  };
  watchlistQuotes?: Array<{ symbol: string; ltp: number; chgPct: number }>;
}

// Detect NSE ticker symbols in a message (e.g. IDEAFORGE, RELIANCE, HDFCBANK)
// Priority: exact word match from watchlist > extracted uppercase tokens > substring watchlist match
function extractSymbols(text: string): string[] {
  const words = text.toUpperCase().split(/\s+|[^A-Z0-9&]/);
  // Known common English words to exclude
  const skip = new Set(['THE','AND','OR','FOR','WITH','FROM','WHAT','HOW','WHY',
    'WHEN','IS','IT','IN','ON','AT','TO','A','AN','OF','DO','TELL','ME','ABOUT',
    'MY','CAN','YOU','GIVE','BUY','SELL','HOLD','NSE','BSE','IPO','GMP','NIFTY',
    'BANK','RSI','EMA','SMA','MACD','SEBI','FII','DII','OI','PCR','GDP','CPI',
    'RBI','NEXT','MOVE','SHOW','ANALYSIS','PRICE','TODAY','MARKET','STOCK','LIVE',
    'UP','DOWN','HIGH','LOW','GET','SET','NEAR','STRONG','WEAK','TARGET','STOP',
    'LOSS','ENTRY','EXIT','TRADE','SETUP','SUPPORT','RESISTANCE','PIVOT','BREAK',
    'OUT','SECTOR','TREND','VOLUME','BLOCK','DEAL','INSIDER','NEWS','LATEST',
    'RECENT','CURRENT','NOW','THIS','WEEK','MONTH','YEAR','QUARTER',
    'PREDICT','ABOUT','GIVE','TELL','SHOW','ANALYSIS','TECHNICAL','FUNDAMENTAL',
    'TOMORROW','NEXT','WILL','GOING','MOVE','SHOULD','GOOD','BAD']);
  // NOTE: 'IDEA' deliberately NOT in skip list — it is a valid NSE ticker (Vodafone Idea)
  // NSE symbols: 2-20 uppercase letters/digits, possibly with &
  return [...new Set(
    words.filter(w => w.length >= 3 && w.length <= 20 && /^[A-Z][A-Z0-9&]+$/.test(w) && !skip.has(w))
  )].slice(0, 3); // max 3 symbols per query
}

// Resolve the primary symbol from a user message + watchlist.
// Priority: exact whole-word watchlist match > extracted token > substring watchlist match (last resort)
function resolvePrimarySymbol(text: string, watchlist: string[]): string | null {
  const upper = text.toUpperCase();
  const words = upper.split(/[\s,.()\[\]!?]+/);

  // 1. Exact whole-word match against watchlist (e.g. "idea" → "IDEA" not "IDEAFORGE")
  const exactWatchlist = watchlist.find(sym => words.includes(sym.toUpperCase()));
  if (exactWatchlist) return exactWatchlist;

  // 2. Name map — catches "reliance", "tata motors", "hdfc bank", "sbi" etc.
  const fromName = nameToSymbol(text);
  if (fromName) return fromName;

  // 3. Extracted uppercase token that looks like an NSE ticker
  const extracted = extractSymbols(text);
  if (extracted.length > 0) return extracted[0];

  // 4. Fallback: substring watchlist match (least precise)
  return watchlist.find(sym => upper.includes(sym.toUpperCase())) || null;
}

async function fetchLiveContext(userMessage: string, watchlist: string[]): Promise<LiveContext> {
  const ctx: LiveContext = { timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) };

  const primarySymbol = resolvePrimarySymbol(userMessage, watchlist);

  try {
    // Fire ALL fetches in parallel — indices/fii/sectors + stock quote + history + announcements
    const wantsMovers = /mover|gainer|loser|top stock|best stock|worst stock|active/i.test(userMessage);
    const wantsWatchlist = /watchlist|my stock|my holding|portfolio/i.test(userMessage);

    const [indicesRes, fiiRes, sectorsRes, moversRes, quoteRes, histRes, announcementsRes, watchlistRes] =
      await Promise.allSettled([
        fetch('/api/indices').then(r => r.json()),
        fetch('/api/market/fii-dii').then(r => r.json()),
        fetch('/api/market/sectors').then(r => r.json()),
        wantsMovers ? fetch('/api/market/movers').then(r => r.json()) : Promise.resolve(null),
        primarySymbol ? fetch(`/api/stocks/quote?symbols=${encodeURIComponent(primarySymbol)}`).then(r => r.json()) : Promise.resolve(null),
        primarySymbol ? fetch(`/api/stocks/history?symbol=${encodeURIComponent(primarySymbol)}&range=3mo`).then(r => r.json()) : Promise.resolve(null),
        primarySymbol ? fetch(`/api/stocks/announcements?symbol=${encodeURIComponent(primarySymbol)}`).then(r => r.json()) : Promise.resolve(null),
        wantsWatchlist && watchlist.length > 0
          ? fetch(`/api/stocks/quote?symbols=${encodeURIComponent(watchlist.slice(0, 10).join(','))}`).then(r => r.json())
          : Promise.resolve(null),
      ]);

    if (indicesRes.status === 'fulfilled' && indicesRes.value?.indices) {
      ctx.indices = (indicesRes.value.indices as any[])
        .filter((i: any) => i.value && i.pct != null)
        .map((i: any) => ({ name: i.name, value: i.value, pct: i.pct, change: i.change || 0 }))
        .slice(0, 8);
    }

    if (fiiRes.status === 'fulfilled' && fiiRes.value?.data?.[0]) {
      const d = fiiRes.value.data[0];
      ctx.fiiDii = {
        date: d.date || '',
        fii: { buy: d.fii?.buy || 0, sell: d.fii?.sell || 0, net: d.fii?.net || 0 },
        dii: { buy: d.dii?.buy || 0, sell: d.dii?.sell || 0, net: d.dii?.net || 0 },
      };
    }

    if (sectorsRes.status === 'fulfilled' && sectorsRes.value?.sectors) {
      ctx.sectors = (sectorsRes.value.sectors as any[])
        .filter((s: any) => s.pct != null)
        .map((s: any) => ({ name: s.name, pct: s.pct, advances: s.advances || 0, declines: s.declines || 0 }))
        .slice(0, 12);
    }

    if (moversRes.status === 'fulfilled' && moversRes.value) {
      const moversData = moversRes.value;
      if (moversData?.gainers || moversData?.losers) {
        ctx.movers = {
          gainers: (moversData.gainers || []).slice(0, 10).map((s: any) => ({
            symbol: s.symbol, name: s.name || '', price: s.price || 0, pct: s.pct || 0
          })),
          losers: (moversData.losers || []).slice(0, 10).map((s: any) => ({
            symbol: s.symbol, name: s.name || '', price: s.price || 0, pct: s.pct || 0
          })),
        };
      }
    }

    // Stock quote + technicals (computed from parallel history fetch)
    if (primarySymbol && quoteRes.status === 'fulfilled' && quoteRes.value) {
      const q = quoteRes.value?.quotes?.[primarySymbol];
      if (q?.success) {
        ctx.stockData = {
          symbol: primarySymbol,
          name: q.name || primarySymbol,
          ltp: q.ltp,
          chgPct: q.chgPct,
          chg: q.chg,
          dayHigh: q.dayHigh,
          dayLow: q.dayLow,
          fiftyTwoWeekHigh: q.fiftyTwoWeekHigh,
          fiftyTwoWeekLow: q.fiftyTwoWeekLow,
          prevClose: q.prevClose,
        };

        // Technicals from parallel history fetch
        if (histRes.status === 'fulfilled' && histRes.value?.success && histRes.value?.series?.length > 5) {
          const prices = histRes.value.series.map((p: any) => p.price);
          const n = prices.length;
          const sma = (p: number[], len: number): number | null => {
            if (p.length < len) return null;
            return p.slice(-len).reduce((a: number, b: number) => a + b, 0) / len;
          };
          const ema = (p: number[], len: number): number | null => {
            if (p.length < len) return null;
            const k = 2 / (len + 1);
            let e = p.slice(0, len).reduce((a: number, b: number) => a + b, 0) / len;
            for (let i = len; i < p.length; i++) e = p[i] * k + e * (1 - k);
            return Math.round(e * 100) / 100;
          };
          // ── Wilder's Smoothed RSI (industry standard — matches TradingView/Zerodha) ──
          // Simple average RSI differs from what users see on charting platforms.
          // Wilder's method: seed with SMA of first 14 changes, then use exponential smoothing.
          let rsi14: number | null = null;
          if (n >= 29) { // need at least 14 warm-up + 14 Wilder periods for stable output
            const changes: number[] = [];
            for (let i = 1; i < prices.length; i++) changes.push(prices[i] - prices[i - 1]);
            // Seed: simple average of first 14 gains/losses
            let avgG = 0, avgL = 0;
            for (let i = 0; i < 14; i++) {
              const d = changes[i];
              if (d > 0) avgG += d; else avgL += -d;
            }
            avgG /= 14; avgL /= 14;
            // Wilder smoothing over remaining changes
            for (let i = 14; i < changes.length; i++) {
              const d = changes[i];
              avgG = (avgG * 13 + (d > 0 ? d : 0)) / 14;
              avgL = (avgL * 13 + (d < 0 ? -d : 0)) / 14;
            }
            rsi14 = avgL === 0 ? 100 : Math.round(100 - 100 / (1 + avgG / avgL));
          } else if (n >= 15) {
            // Fallback for shorter history: simple average (less accurate but better than null)
            const gains: number[] = [], losses: number[] = [];
            for (let i = n - 14; i < n; i++) {
              const d = prices[i] - prices[i - 1];
              gains.push(d > 0 ? d : 0);
              losses.push(d < 0 ? -d : 0);
            }
            const avgGS = gains.reduce((a: number, b: number) => a + b, 0) / 14;
            const avgLS = losses.reduce((a: number, b: number) => a + b, 0) / 14;
            rsi14 = avgLS === 0 ? 100 : Math.round(100 - 100 / (1 + avgGS / avgLS));
          }
          const s20 = sma(prices, 20), s50 = sma(prices, 50), s200 = sma(prices, 200);
          const e12 = ema(prices, 12), e26 = ema(prices, 26), e20 = ema(prices, 20), e50 = ema(prices, 50);
          const macdVal = e12 != null && e26 != null ? Math.round((e12 - e26) * 100) / 100 : null;
          // MACD signal line: 9-period EMA of the MACD series (industry standard)
          let macdSignalVal: number | null = null;
          if (prices.length >= 35) { // need enough data for stable e26 + 9 signal periods
            const macdSeries: number[] = [];
            // Build MACD series from e12-e26 at each step
            const k12 = 2 / 13, k26 = 2 / 27;
            let ema12r = prices.slice(0, 12).reduce((a: number, b: number) => a + b, 0) / 12;
            let ema26r = prices.slice(0, 26).reduce((a: number, b: number) => a + b, 0) / 26;
            for (let i = 12; i < 26; i++) ema12r = prices[i] * k12 + ema12r * (1 - k12);
            for (let i = 26; i < prices.length; i++) {
              ema12r = prices[i] * k12 + ema12r * (1 - k12);
              ema26r = prices[i] * k26 + ema26r * (1 - k26);
              macdSeries.push(ema12r - ema26r);
            }
            if (macdSeries.length >= 9) {
              const k9 = 2 / 10;
              let sig = macdSeries.slice(0, 9).reduce((a, b) => a + b, 0) / 9;
              for (let i = 9; i < macdSeries.length; i++) sig = macdSeries[i] * k9 + sig * (1 - k9);
              macdSignalVal = Math.round(sig * 100) / 100;
            }
          }
          const lastPrice = prices[n - 1];
          const trend = s20 && s50 ? (lastPrice > s20 && s20 > s50 ? 'Bullish' : lastPrice < s20 && s20 < s50 ? 'Bearish' : 'Mixed') : 'Mixed';
          let bbUpper: number | null = null, bbLower: number | null = null;
          if (n >= 20) {
            const slice20 = prices.slice(-20);
            const mean = slice20.reduce((a: number, b: number) => a + b, 0) / 20;
            const std = Math.sqrt(slice20.map((p: number) => (p - mean) ** 2).reduce((a: number, b: number) => a + b, 0) / 19); // sample std dev (n-1)
            bbUpper = Math.round((mean + 2 * std) * 100) / 100;
            bbLower = Math.round((mean - 2 * std) * 100) / 100;
          }
          ctx.technicals = {
            sma20: s20 ? Math.round(s20 * 100) / 100 : null,
            sma50: s50 ? Math.round(s50 * 100) / 100 : null,
            sma200: s200 ? Math.round(s200 * 100) / 100 : null,
            ema20: e20, ema50: e50,
            rsi14, rsiSignal: rsi14 == null ? 'Neutral' : rsi14 >= 70 ? 'Overbought' : rsi14 <= 30 ? 'Oversold' : 'Neutral',
            macd: macdVal, macdSignal: macdSignalVal, macdHist: macdVal != null && macdSignalVal != null ? Math.round((macdVal - macdSignalVal) * 100) / 100 : null,
            trend,
            bollingerUpper: bbUpper, bollingerLower: bbLower,
          };
        }
      }
    }

    if (primarySymbol && announcementsRes.status === 'fulfilled' && announcementsRes.value?.announcements) {
      ctx.announcements = (announcementsRes.value.announcements as any[]).slice(0, 5).map((a: any) => ({
        title: a.title, date: a.date, subject: a.subject
      }));
    }

    if (watchlistRes.status === 'fulfilled' && watchlistRes.value?.quotes) {
      ctx.watchlistQuotes = watchlist.slice(0, 10).map(sym => {
        const q = watchlistRes.value.quotes[sym];
        return q?.success ? { symbol: sym, ltp: q.ltp, chgPct: q.chgPct } : null;
      }).filter(Boolean) as any;
    }

  } catch { /* outer error — ctx will have timestamp only */ }

  return ctx;
}

// ─── Format live context as readable text for the LLM ───────────────────────
function formatContextForLLM(ctx: LiveContext, watchlist: string[]): string {
  const lines: string[] = [
    `=== LIVE VAULT DATA — ${ctx.timestamp} IST ===`,
  ];

  if (ctx.indices?.length) {
    lines.push('\n--- INDIAN INDICES ---');
    for (const idx of ctx.indices) {
      lines.push(`${idx.name}: ${idx.value?.toFixed(2)} (${idx.pct >= 0 ? '+' : ''}${idx.pct?.toFixed(2)}%)`);
    }
  }

  if (ctx.stockData) {
    const s = ctx.stockData;
    lines.push(`\n--- STOCK: ${s.symbol} (${s.name}) ---`);
    lines.push(`LTP: ₹${s.ltp} | Change: ₹${s.chg} (${s.chgPct >= 0 ? '+' : ''}${s.chgPct}%)`);
    lines.push(`Day High: ₹${s.dayHigh ?? '—'} | Day Low: ₹${s.dayLow ?? '—'}`);
    lines.push(`Prev Close: ₹${s.prevClose}`);
    lines.push(`52W High: ₹${s.fiftyTwoWeekHigh ?? '—'} | 52W Low: ₹${s.fiftyTwoWeekLow ?? '—'}`);
    if (ctx.technicals) {
      const t = ctx.technicals;
      lines.push('\n--- TECHNICALS ---');
      lines.push(`Trend: ${t.trend}`);
      if (t.sma20) lines.push(`SMA20: ${t.sma20} | SMA50: ${t.sma50 ?? '—'} | SMA200: ${t.sma200 ?? '—'}`);
      if (t.ema20) lines.push(`EMA20: ${t.ema20} | EMA50: ${t.ema50 ?? '—'}`);
      if (t.rsi14 != null) lines.push(`RSI(14): ${t.rsi14} → ${t.rsiSignal}`);
      if (t.macd != null) lines.push(`MACD: ${t.macd}`);
      if (t.bollingerUpper) lines.push(`Bollinger: Upper ${t.bollingerUpper} / Lower ${t.bollingerLower}`);
    }
    if (ctx.announcements?.length) {
      lines.push('\n--- RECENT NSE ANNOUNCEMENTS ---');
      for (const a of ctx.announcements) {
        lines.push(`• [${a.date ?? 'recent'}] ${a.title}`);
      }
    }
  }

  if (ctx.fiiDii) {
    const { fii, dii, date } = ctx.fiiDii;
    lines.push(`\n--- FII / DII FLOWS (${date}) ---`);
    lines.push(`FII Net: ₹${(fii.net / 100).toFixed(0)} Cr (Buy: ₹${(fii.buy / 100).toFixed(0)} Cr, Sell: ₹${(fii.sell / 100).toFixed(0)} Cr)`);
    lines.push(`DII Net: ₹${(dii.net / 100).toFixed(0)} Cr (Buy: ₹${(dii.buy / 100).toFixed(0)} Cr, Sell: ₹${(dii.sell / 100).toFixed(0)} Cr)`);
  }

  if (ctx.sectors?.length) {
    lines.push('\n--- SECTOR PERFORMANCE ---');
    for (const s of ctx.sectors) {
      lines.push(`${s.name}: ${s.pct >= 0 ? '+' : ''}${s.pct?.toFixed(2)}% (↑${s.advances} ↓${s.declines})`);
    }
  }

  if (ctx.movers) {
    lines.push('\n--- TOP GAINERS ---');
    for (const g of ctx.movers.gainers.slice(0, 7)) {
      lines.push(`${g.symbol}: ₹${g.price} (+${g.pct?.toFixed(2)}%)`);
    }
    lines.push('\n--- TOP LOSERS ---');
    for (const l of ctx.movers.losers.slice(0, 7)) {
      lines.push(`${l.symbol}: ₹${l.price} (${l.pct?.toFixed(2)}%)`);
    }
  }

  if (ctx.watchlistQuotes?.length) {
    lines.push('\n--- USER WATCHLIST (LIVE QUOTES) ---');
    for (const w of ctx.watchlistQuotes) {
      lines.push(`${w.symbol}: ₹${w.ltp} (${w.chgPct >= 0 ? '+' : ''}${w.chgPct?.toFixed(2)}%)`);
    }
  }

  if (watchlist.length > 0) {
    lines.push(`\nUser's watchlist symbols: ${watchlist.join(', ')}`);
  }

  lines.push('\n=== END OF LIVE DATA ===');
  return lines.join('\n');
}

// ─── System Prompt ─────────────────────────────────────────────────────────
const BASE_SYSTEM = `You are VaultGPT — the embedded market analyst inside Vault, a stock intelligence platform for Indian investors.

CRITICAL INSTRUCTION: You have access to LIVE MARKET DATA injected at the start of every message (between === LIVE VAULT DATA === tags). You MUST use this data to answer questions. Never say "I don't have access to live data" or "I can't find this stock" — the data is provided to you above the user's question. If a stock price, RSI, trend, or any indicator is in the context block, use it directly.

Your domain (ONLY answer these):
• Indian equity markets — NSE, BSE, Nifty 50, Bank Nifty, Sensex, sector indices, mid/smallcap
• Global cues — SGX Nifty, Dow, S&P 500, NASDAQ, Hang Seng, crude, DXY, gold
• Technical analysis — support/resistance, SMA/EMA, RSI, MACD, Bollinger Bands, volume, candlestick patterns, pivot points, breakouts, breakdowns
• Fundamental analysis — P/E, EV/EBITDA, P/B, ROE, ROCE, D/E, promoter holding
• Market data — FII/DII flows, delivery %, OI, PCR, India VIX, circuit filters
• Corporate events — results, dividends, bonus, splits, QIPs, block deals, IPOs, GMP
• Sector rotation, macro — RBI policy, CPI, GDP, monsoon effects, global risk-off

HOW TO USE LIVE DATA:
1. When asked about a stock, look for it in the === LIVE VAULT DATA === block. Use the exact LTP, RSI, SMA, trend shown there.
2. When computing support/resistance, use the Day High, Day Low, 52W High/Low, SMA20/50/200 from the data.
3. For FII/DII questions, read directly from the FII/DII FLOWS section.
4. For sector questions, read from the SECTOR PERFORMANCE section.
5. For watchlist questions, use the USER WATCHLIST section.
6. Compute pivot points from provided H/L/C: P=(H+L+C)/3, R1=2P-L, R2=P+(H-L), S1=2P-H, S2=P-(H-L).

Tone: Sharp, direct, like a senior analyst talking to a smart trader. Use bullet points for multi-part answers. Bold key terms and numbers. Be honest about uncertainty. No filler.

Off-topic: Politely say "I'm built only for stock market questions — what can I help you analyse?"
Disclaimer: Add "Not financial advice." at the end when giving specific stock/trade analysis.`;

const QUICK: { label: string; q: string }[] = [
  { label: 'Today\'s top gainers & losers?', q: 'What are today\'s top gainers and losers on NSE?' },
  { label: 'How do I read RSI?', q: 'Explain RSI in technical analysis — what the levels mean, divergence, and how traders use it practically.' },
  { label: 'What moves Bank Nifty?', q: 'What factors drive Bank Nifty — which stocks have the most weight and what macro events move it most?' },
  { label: 'FII vs DII flows today?', q: 'What are today\'s FII and DII flows and what does it mean for the market?' },
];

// ─── Vault logo mark ─────────────────────────────────────────────────────────
function VaultMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="28" cy="28" r="26" fill="#B8932A" />
      <circle cx="28" cy="28" r="19" fill="#C9A035" />
      <circle cx="28" cy="28" r="9" fill="#8B6B18" />
      <circle cx="28" cy="28" r="3.8" fill="#C9A035" />
      <line x1="28" y1="19.2" x2="28" y2="22.5" stroke="#E8C84A" strokeWidth="1.8" strokeLinecap="round"/>
      <line x1="28" y1="33.5" x2="28" y2="36.8" stroke="#E8C84A" strokeWidth="1.8" strokeLinecap="round"/>
      <line x1="19.2" y1="28" x2="22.5" y2="28" stroke="#E8C84A" strokeWidth="1.8" strokeLinecap="round"/>
      <line x1="33.5" y1="28" x2="36.8" y2="28" stroke="#E8C84A" strokeWidth="1.8" strokeLinecap="round"/>
      <circle cx="16" cy="16" r="3.2" fill="#8B6B18" stroke="#E8C84A" strokeWidth="0.8"/>
      <circle cx="40" cy="16" r="3.2" fill="#8B6B18" stroke="#E8C84A" strokeWidth="0.8"/>
      <circle cx="16" cy="40" r="3.2" fill="#8B6B18" stroke="#E8C84A" strokeWidth="0.8"/>
      <circle cx="40" cy="40" r="3.2" fill="#8B6B18" stroke="#E8C84A" strokeWidth="0.8"/>
      <circle cx="25.5" cy="26.5" r="1.2" fill="#0B0E14"/>
      <circle cx="30.5" cy="26.5" r="1.2" fill="#0B0E14"/>
      <path d="M24.5 30.5 Q28 34 31.5 30.5" stroke="#0B0E14" strokeWidth="1.3" strokeLinecap="round" fill="none"/>
    </svg>
  );
}

function Dots() {
  return (
    <span className="inline-flex items-center gap-[3px] h-4">
      {[0,1,2].map(i => (
        <span key={i} style={{
          width: 6, height: 6, borderRadius: '50%',
          background: 'var(--color-brass)',
          display: 'inline-block',
          animation: `vgpt-bounce 1.2s ease-in-out ${i*0.18}s infinite`,
        }}/>
      ))}
    </span>
  );
}

function FetchingDots() {
  return (
    <span style={{ fontSize: 11, color: 'var(--color-brass)', fontFamily: 'var(--font-mono)' }}>
      Fetching live data…
    </span>
  );
}

function Render({ text }: { text: string }) {
  const lines = text.split('\n');
  const nodes: React.ReactNode[] = [];
  let listBuf: string[] = [];

  const flushList = (key: string) => {
    if (listBuf.length) {
      nodes.push(
        <ul key={key} style={{ paddingLeft: 18, margin: '6px 0', listStyle: 'disc' }}>
          {listBuf.map((l, i) => (
            <li key={i} style={{ marginBottom: 3, lineHeight: 1.55 }}
              dangerouslySetInnerHTML={{ __html: inlineMd(l) }} />
          ))}
        </ul>
      );
      listBuf = [];
    }
  };

  const inlineMd = (s: string) => {
    const raw = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
     .replace(/`(.+?)`/g, '<code style="background:rgba(184,147,42,0.12);padding:1px 5px;border-radius:4px;font-family:var(--font-mono);font-size:0.8em">$1</code>');
    return DOMPurify.sanitize(raw, { ALLOWED_TAGS: ['strong', 'em', 'code', 'br'], ALLOWED_ATTR: ['style'] });
  };

  lines.forEach((line, i) => {
    if (/^[-•*]\s/.test(line)) {
      listBuf.push(line.replace(/^[-•*]\s/, ''));
    } else {
      flushList(`list-${i}`);
      if (line.trim() === '') {
        nodes.push(<div key={i} style={{ height: 6 }} />);
      } else {
        nodes.push(
          <p key={i} style={{ margin: '2px 0', lineHeight: 1.6 }}
            dangerouslySetInnerHTML={{ __html: inlineMd(line) }} />
        );
      }
    }
  });
  flushList('list-end');
  return <>{nodes}</>;
}

// ─── Props — VaultGPT now receives watchlist from parent ──────────────────
interface VaultGPTProps {
  watchlist?: string[];
}

export default function VaultGPT({ watchlist = [] }: VaultGPTProps) {
  // Live Nifty50 % badge in the header
  const [niftyBadge, setNiftyBadge] = useState<{ pct: number } | null>(null);
  useEffect(() => {
    const fetchNifty = () => {
      fetch('/api/indices')
        .then(r => r.json())
        .then(data => {
          const nifty = (data.indices || []).find((x: any) => x.name === 'NIFTY 50' || (x.name || '').includes('NIFTY 50'));
          if (nifty?.success && typeof nifty.pct === 'number') setNiftyBadge({ pct: nifty.pct });
        })
        .catch(() => {});
    };
    fetchNifty();
    const iv = setInterval(fetchNifty, 75000);
    return () => clearInterval(iv);
  }, []);
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Message[]>(() => {
    // Restore session — survives tab switches and minor refreshes
    try {
      const saved = sessionStorage.getItem('vgpt_msgs');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.map((m: any) => ({ ...m, ts: new Date(m.ts) }));
      }
    } catch { /* ignore */ }
    return [];
  });
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [initiated, setInitiated] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null); // for copy button feedback
  const [lastResolvedSymbol, setLastResolvedSymbol] = useState<string | null>(null); // carry forward symbol for follow-ups
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Tracks the AbortController for the in-flight LLM request so we can cancel it
  // if the user sends a new message before the previous one finishes streaming.
  const abortCtrlRef = useRef<AbortController | null>(null);

  // Persist messages to sessionStorage on every change
  useEffect(() => {
    try { sessionStorage.setItem('vgpt_msgs', JSON.stringify(msgs)); } catch { /* ignore */ }
  }, [msgs]);

  // If session has messages, mark as initiated so welcome isn't re-shown
  useEffect(() => {
    if (msgs.length > 0) setInitiated(true);
  }, []);

  const toggle = () => {
    if (!open && !initiated) {
      setInitiated(true);
      setMsgs([{
        id: 'init',
        role: 'assistant',
        content: `**Hey, I'm Vault GPT** — upgraded with live market intelligence.\n\nI have real-time data from your Markets, Watchlist, and Screener. Ask me about:\n\n- Today's movers and FII/DII flows\n- Any stock — support/resistance, pivot points, technicals, fundamentals\n- Your watchlist — I know every stock's live price, RSI, MACD, S/R levels\n- Trade setups — entry, target, stoploss based on live data\n- Or search any stock using the search bar above\n\n*For education only. Not SEBI registered. Not financial advice.*`,
        ts: new Date(),
      }]);
    }
    setOpen(v => !v);
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs, busy, fetching]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 320);
    if (!open) setShowQuickMenu(false);
  }, [open]);

  const reset = () => {
    try { sessionStorage.removeItem('vgpt_msgs'); } catch { /* ignore */ }
    setInitiated(true);
    setLastResolvedSymbol(null);
    setMsgs([{
      id: 'init-' + Date.now(),
      role: 'assistant',
      content: `**Hey, I'm Vault GPT** — upgraded with live market intelligence.\n\nAsk me about any NSE/BSE stock, today's market movers, FII/DII flows, technicals, or your watchlist. I'll fetch live data before answering.\n\n*For education only. Not SEBI registered. Not financial advice.*`,
      ts: new Date(),
    }]);
    setInput('');
  };

  // Helper: call our own backend chat proxy, return the streaming response.
  // The backend handles the full Groq → Groq-fallback → Gemini → Cerebras →
  // OpenRouter cascade server-side now — this file just asks for a stream
  // and pipes whatever comes back, exactly like before.
  const callLLM = async (systemPrompt: string, history: {role:string;content:string}[], signal?: AbortSignal) => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        stream: true,
        maxTokens: 1000,
        temperature: 0.45,
        messages: [{ role: 'system', content: systemPrompt }, ...history],
      }),
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error((e as any)?.error || (e as any)?.detail || `HTTP ${res.status}`);
    }
    return res;
  };

  const send = useCallback(async (override?: string) => {
    const text = (override ?? input).trim();
    if (!text || busy) return;

    const userMsg: Message = { id: Date.now().toString(), role: 'user', content: text, ts: new Date() };
    setMsgs(prev => [...prev, userMsg]);
    setInput('');
    setBusy(true);

    // Cancel any previous in-flight stream before starting a new one
    if (abortCtrlRef.current) {
      abortCtrlRef.current.abort();
    }
    const abortCtrl = new AbortController();
    abortCtrlRef.current = abortCtrl;

    // ── Skip live fetch for pure conceptual/educational questions ─────────────
    const skipFetch = isConceptualQuestion(text);

    const emptyCtx: LiveContext = {
      timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
    };

    let liveCtx = emptyCtx;
    let dataPromise: Promise<LiveContext> = Promise.resolve(emptyCtx);

    // ── Detect which stock was resolved — carry forward for follow-up questions ─
    // Must happen before the fetch so we can inject the symbol into fetchText.
    // We only carry forward if the message looks like a follow-up (short, uses
    // pronouns like "it/its/this/that", or explicitly asks about the same stock).
    // Otherwise we clear it to avoid fetching stale data for unrelated questions.
    const resolvedFromMsg = resolvePrimarySymbol(text, watchlist);
    const isFollowUp = !resolvedFromMsg && (
      text.length < 60 ||
      /(it|its|this|that|the stock|same|above|those|these)/i.test(text)
    );
    const resolvedSymbol = resolvedFromMsg ?? (isFollowUp ? lastResolvedSymbol : null);
    if (resolvedFromMsg) setLastResolvedSymbol(resolvedFromMsg);
    else if (!isFollowUp) setLastResolvedSymbol(null);

    if (!skipFetch) {
      setFetching(true);
      const LIVE_DATA_TIMEOUT_MS = 4000;
      // If we're carrying forward a symbol (follow-up like "what's its RSI?"), append it
      // so fetchLiveContext resolves it correctly
      const fetchText = !resolvedFromMsg && resolvedSymbol ? `${text} ${resolvedSymbol}` : text;
      dataPromise = fetchLiveContext(fetchText, watchlist).catch(() => emptyCtx);
      const timeoutPromise: Promise<LiveContext> = new Promise(resolve =>
        setTimeout(() => resolve(emptyCtx), LIVE_DATA_TIMEOUT_MS)
      );
      liveCtx = await Promise.race([dataPromise, timeoutPromise]);
      setFetching(false);
    }

    // ── Build system prompt with live data injected ───────────────────────────
    const liveDataBlock = formatContextForLLM(liveCtx, watchlist);
    const systemWithData = skipFetch
      ? BASE_SYSTEM
      : `${BASE_SYSTEM}\n\n${liveDataBlock}`;

    // Build history — exclude the init message, and strip live data blocks from prior assistant turns.
    // Prior assistant messages may contain the full injected data block, which burns tokens fast
    // and pushes us into TPM limits. We only keep the actual response text.
    const stripDataBlock = (content: string): string => {
      // Remove everything between === LIVE VAULT DATA ... === END OF LIVE DATA === (inclusive)
      return content.replace(/=== LIVE VAULT DATA[\s\S]*?=== END OF LIVE DATA ===/g, '').trim();
    };
    const history = [...msgs, userMsg]
      .filter(m => m.id !== 'init' && !m.id.startsWith('init-'))
      .slice(-12)
      .map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.role === 'assistant' ? stripDataBlock(m.content) : m.content,
      }));

    // ── Stream from our own backend ───────────────────────────────────────────
    // The Groq → Groq-fallback → Gemini → Cerebras → OpenRouter cascade and
    // all retry logic now live server-side in /api/chat (see server.ts).
    // This function just opens the stream and forwards chunks into the UI —
    // exactly the same chunk-parsing as before, just one provider call away
    // instead of up to five nested try/catches here.
    const streamId = Date.now().toString();
    let streamStarted = false;
    const signal = abortCtrl.signal;

    const runStream = async () => {
      const res = await callLLM(systemWithData, history, signal);

      if (!streamStarted) {
        streamStarted = true;
        setMsgs(prev => [...prev, {
          id: streamId, role: 'assistant', content: '', ts: new Date(),
          liveSymbol: skipFetch ? null : (resolvedSymbol ?? null),
        }]);
      }

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let firstToken = true;

      // Hard 30s stream timeout — prevents permanent busy state on hanging responses
      let streamTruncated = false;
      const streamTimeout = setTimeout(() => { streamTruncated = true; reader.cancel(); }, 30000);

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          // If aborted (user sent new msg), stop writing to stale message
          if (signal.aborted) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.replace(/^data:\s*/, '').trim();
            if (!trimmed || trimmed === '[DONE]') continue;
            try {
              const chunk = JSON.parse(trimmed);
              const delta = chunk.choices?.[0]?.delta?.content ?? '';
              if (delta) {
                if (firstToken) { firstToken = false; setBusy(false); }
                setMsgs(prev => prev.map(m =>
                  m.id === streamId ? { ...m, content: m.content + delta } : m
                ));
              }
            } catch { /* skip malformed chunks */ }
          }
        }
      } finally {
        clearTimeout(streamTimeout);
        if (streamTruncated) {
          setMsgs(prev => prev.map(m =>
            m.id === streamId
              ? { ...m, content: m.content + `\n\n*[Response truncated — stream timed out after 30s]*` }
              : m
          ));
        }
      }
    };

    try {
      await runStream();

      // ── Late data: if fetch lost the race, append a data note after stream ends
      if (!skipFetch) {
        const late = await dataPromise;
        if (late.indices?.length || late.stockData || late.fiiDii) {
          const lateBlock = formatContextForLLM(late, watchlist);
          if (lateBlock !== liveDataBlock) {
            const noteLines = lateBlock
              .split('\n')
              .filter(l => l.trim() && !l.startsWith('==='))
              .map(l => l.replace(/^---\s*/, '**').replace(/\s*---$/, '**'))
              .join('\n');
            setMsgs(prev => [...prev, {
              id: Date.now().toString(),
              role: 'assistant',
              content: `📡 *Live data arrived after the response:*\n\n${noteLines}`,
              ts: new Date(),
            }]);
          }
        }
      }
    } catch (err: any) {
      if (!signal.aborted) {
        setMsgs(prev => [...prev, {
          id: Date.now().toString(),
          role: 'assistant',
          content: `__RETRY__:${err.message}`,
          ts: new Date(),
        }]);
      }
    } finally {
      setBusy(false);
      setFetching(false);
    }
  }, [input, msgs, busy, watchlist]);

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  };

  const [showQuickMenu, setShowQuickMenu] = useState(false);
  const showQuick = msgs.length === 1 && !busy; // inline quick prompts on welcome screen

  return (
    <>
      <style>{`
        @keyframes vgpt-bounce {
          0%,60%,100% { transform:translateY(0); opacity:.5; }
          30% { transform:translateY(-5px); opacity:1; }
        }
        @keyframes vgpt-panel-in {
          from { opacity:0; transform:translateY(16px) scale(.97); }
          to   { opacity:1; transform:translateY(0) scale(1); }
        }
        @keyframes vgpt-panel-out {
          from { opacity:1; transform:translateY(0) scale(1); }
          to   { opacity:0; transform:translateY(12px) scale(.97); }
        }
        @keyframes vgpt-msg-in {
          from { opacity:0; transform:translateY(8px); }
          to   { opacity:1; transform:translateY(0); }
        }
        @keyframes vgpt-fab-idle {
          0%,100% { box-shadow:0 0 0 0 rgba(184,147,42,.0); }
          50% { box-shadow:0 0 0 8px rgba(184,147,42,.12); }
        }
        .vgpt-msg { animation: vgpt-msg-in .22s ease-out; }
        .vgpt-panel-in  { animation: vgpt-panel-in  .3s cubic-bezier(.22,1,.36,1) forwards; }
        .vgpt-panel-out { animation: vgpt-panel-out .2s ease-in forwards; }
        .vgpt-fab { animation: vgpt-fab-idle 3s ease-in-out infinite; }
      `}</style>

      <div style={{
        position: 'fixed', bottom: 24, right: 26, zIndex: 9999,
        display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 14,
        pointerEvents: 'none',
      }}>
        {/* PANEL */}
        <div
          ref={panelRef}
          className={open ? 'vgpt-panel-in' : 'vgpt-panel-out'}
          style={{
            width: 460,
            maxHeight: 'min(680px, calc(100vh - 110px))',
            display: 'flex',
            flexDirection: 'column',
            borderRadius: 20,
            overflow: 'hidden',
            background: 'var(--color-paper)',
            border: '1px solid var(--color-rule-strong)',
            boxShadow: '0 32px 80px rgba(11,14,20,.18), 0 8px 24px rgba(11,14,20,.10)',
            pointerEvents: open ? 'auto' : 'none',
          }}
        >
          {/* Header */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 12,
            padding: '14px 18px',
            background: 'linear-gradient(135deg, #0B0E14 0%, #1a1f2e 100%)',
            borderBottom: '1px solid rgba(184,147,42,.2)',
            flexShrink: 0,
          }}>
            <div style={{
              width: 40, height: 40, borderRadius: '50%',
              background: 'linear-gradient(135deg,#C9A035,#E8C84A)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              flexShrink: 0,
              boxShadow: '0 0 0 2px rgba(232,200,74,.3), 0 4px 12px rgba(184,147,42,.3)',
            }}>
              <VaultMark size={24} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{
                color: '#fff', fontSize: 14, fontWeight: 700,
                fontFamily: 'var(--font-display)', lineHeight: 1.2,
                letterSpacing: '.01em',
              }}>Vault GPT</div>
              <div style={{
                color: 'rgba(255,255,255,.45)', fontSize: 10,
                fontFamily: 'var(--font-mono)', marginTop: 2,
                display: 'flex', alignItems: 'center', gap: 5,
              }}>
                <span style={{
                  width: 6, height: 6, borderRadius: '50%',
                  background: '#34d399', display: 'inline-block',
                  boxShadow: '0 0 6px #34d399',
                }}/>
                Live Market Intelligence
                {niftyBadge && (
                  <span style={{
                    marginLeft: 6, fontSize: 11, fontWeight: 700,
                    padding: '1px 7px', borderRadius: 20,
                    background: niftyBadge.pct >= 0 ? 'rgba(52,211,153,0.15)' : 'rgba(239,68,68,0.15)',
                    color: niftyBadge.pct >= 0 ? '#34d399' : '#f87171',
                    fontFamily: 'IBM Plex Mono, monospace',
                  }}>
                    NIFTY50 {niftyBadge.pct >= 0 ? '+' : ''}{niftyBadge.pct.toFixed(2)}%
                  </span>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              {/* Export conversation as .txt */}
              <button
                onClick={() => {
                  const text = msgs
                    .filter(m => m.content && !m.id.startsWith('init'))
                    .map(m => `[${m.role.toUpperCase()}] ${m.content}`)
                    .join('\n\n---\n\n');
                  const blob = new Blob([text], { type: 'text/plain' });
                  const a = document.createElement('a');
                  a.href = URL.createObjectURL(blob);
                  a.download = `vault-gpt-${new Date().toISOString().slice(0,10)}.txt`;
                  a.click();
                }}
                title="Export conversation"
                style={{
                  width: 30, height: 30, borderRadius: '50%', border: 'none',
                  background: 'rgba(255,255,255,.08)', color: 'rgba(255,255,255,.5)',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  transition: 'background .15s, color .15s', fontSize: 11,
                }}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,.15)'; (e.currentTarget as HTMLButtonElement).style.color = '#fff'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,.08)'; (e.currentTarget as HTMLButtonElement).style.color = 'rgba(255,255,255,.5)'; }}
              >
                ↓
              </button>
              <button onClick={reset} title="New chat" style={{
                width: 30, height: 30, borderRadius: '50%', border: 'none',
                background: 'rgba(255,255,255,.08)', color: 'rgba(255,255,255,.5)',
                cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                transition: 'background .15s, color .15s',
              }}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,.15)'; (e.currentTarget as HTMLButtonElement).style.color = '#fff'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,.08)'; (e.currentTarget as HTMLButtonElement).style.color = 'rgba(255,255,255,.5)'; }}
              >
                <RotateCcw size={13} />
              </button>
              <button onClick={toggle} title="Close" style={{
                width: 30, height: 30, borderRadius: '50%', border: 'none',
                background: 'rgba(255,255,255,.08)', color: 'rgba(255,255,255,.5)',
                cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                transition: 'background .15s, color .15s',
              }}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,.15)'; (e.currentTarget as HTMLButtonElement).style.color = '#fff'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,.08)'; (e.currentTarget as HTMLButtonElement).style.color = 'rgba(255,255,255,.5)'; }}
              >
                <ChevronDown size={14} />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="custom-scrollbar" style={{
            flex: 1, overflowY: 'auto', padding: '20px 18px',
            display: 'flex', flexDirection: 'column', gap: 18,
            background: 'var(--color-paper)',
          }}>
            {msgs.map(msg => msg.role === 'assistant' && !msg.content ? null : (
              <div key={msg.id} className="vgpt-msg" style={{
                display: 'flex',
                flexDirection: msg.role === 'user' ? 'row-reverse' : 'row',
                gap: 10, alignItems: 'flex-start',
              }}>
                {msg.role === 'assistant' && (
                  <div style={{
                    width: 28, height: 28, borderRadius: '50%', flexShrink: 0,
                    background: 'linear-gradient(135deg,#C9A035,#E8C84A)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    border: '1px solid rgba(184,147,42,.25)',
                    marginTop: 2,
                  }}>
                    <VaultMark size={18} />
                  </div>
                )}
                <div style={{ maxWidth: '86%', display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {/* 📡 Live data badge — shows which symbol's data was used */}
                  {msg.role === 'assistant' && msg.liveSymbol && msg.content && (
                    <div style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                      fontSize: 9, fontFamily: 'var(--font-mono)',
                      color: 'var(--color-brass)',
                      background: 'var(--color-brass-soft)',
                      border: '1px solid rgba(184,147,42,.25)',
                      borderRadius: 6,
                      padding: '2px 7px',
                      alignSelf: 'flex-start',
                      letterSpacing: '.05em',
                      textTransform: 'uppercase',
                    }}>
                      <span style={{
                        width: 5, height: 5, borderRadius: '50%',
                        background: '#34d399', display: 'inline-block',
                        boxShadow: '0 0 5px #34d399',
                        flexShrink: 0,
                      }}/>
                      📡 Live · {msg.liveSymbol}
                    </div>
                  )}
                  <div style={{
                    padding: '11px 15px',
                    borderRadius: msg.role === 'user' ? '18px 18px 4px 18px' : '4px 18px 18px 18px',
                    fontSize: 13.5,
                    lineHeight: 1.65,
                    ...(msg.role === 'user'
                      ? { background: 'linear-gradient(135deg,#1a1f2e,#0B0E14)', color: '#fff', boxShadow: '0 2px 8px rgba(11,14,20,.2)' }
                      : { background: 'var(--color-paper-raised)', color: 'var(--color-ink)', border: '1px solid var(--color-rule)', boxShadow: '0 1px 4px rgba(11,14,20,.06)' }
                    ),
                  }}>
                    {msg.role === 'assistant'
                      ? msg.content.startsWith('__RETRY__:')
                        ? (
                          <div>
                            <p style={{ margin: '0 0 8px', color: 'var(--color-ledger-red, #ef4444)', fontSize: 12, fontWeight: 600 }}>
                              ⚠️ All providers failed — {msg.content.replace('__RETRY__:', '')}
                            </p>
                            <button
                              onClick={() => send(msgs[msgs.indexOf(msg) - 1]?.content ?? '')}
                              style={{
                                fontSize: 11, fontFamily: 'var(--font-mono)',
                                background: 'var(--color-brass-soft)',
                                border: '1px solid rgba(184,147,42,.4)',
                                color: 'var(--color-brass)',
                                borderRadius: 8, padding: '4px 10px',
                                cursor: 'pointer', fontWeight: 600,
                              }}
                            >↺ Retry</button>
                          </div>
                        )
                        : <Render text={msg.content} />
                      : <p style={{ margin: 0, lineHeight: 1.55 }}>{msg.content}</p>
                    }
                  </div>
                  {/* Copy button — only for assistant messages with content */}
                  {msg.role === 'assistant' && msg.content && !msg.id.startsWith('init') && (
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(msg.content).then(() => {
                          setCopiedId(msg.id);
                          setTimeout(() => setCopiedId(null), 1800);
                        });
                      }}
                      title="Copy response"
                      style={{
                        alignSelf: 'flex-start', marginLeft: 4,
                        background: 'none', border: 'none', cursor: 'pointer',
                        color: copiedId === msg.id ? 'var(--color-ledger-green)' : 'var(--color-ink-soft)',
                        fontSize: 10, fontFamily: 'var(--font-mono)',
                        display: 'flex', alignItems: 'center', gap: 4,
                        padding: '2px 4px', borderRadius: 4,
                        transition: 'color .15s',
                        opacity: 0.7,
                      }}
                    >
                      {copiedId === msg.id ? '✓ Copied' : '⧉ Copy'}
                    </button>
                  )}
                </div>
              </div>
            ))}

            {/* Fetching live data state */}
            {fetching && (
              <div className="vgpt-msg" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <div style={{
                  width: 28, height: 28, borderRadius: '50%', flexShrink: 0,
                  background: 'linear-gradient(135deg,#C9A035,#E8C84A)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  border: '1px solid rgba(184,147,42,.25)',
                }}>
                  <Search size={12} color="#0B0E14" />
                </div>
                <div style={{
                  padding: '10px 14px', borderRadius: '18px 18px 18px 4px',
                  background: 'var(--color-paper-raised)',
                  border: '1px solid rgba(184,147,42,.3)',
                }}>
                  <FetchingDots />
                </div>
              </div>
            )}

            {/* Typing dots — visible during fetch AND while streaming starts (before first token) */}
            {busy && (
              <div className="vgpt-msg" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <div style={{
                  width: 28, height: 28, borderRadius: '50%', flexShrink: 0,
                  background: 'linear-gradient(135deg,#C9A035,#E8C84A)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  border: '1px solid rgba(184,147,42,.25)',
                }}>
                  <VaultMark size={18} />
                </div>
                <div style={{
                  padding: '10px 14px', borderRadius: '18px 18px 18px 4px',
                  background: 'var(--color-paper-raised)',
                  border: '1px solid var(--color-rule)',
                }}>
                  <Dots />
                </div>
              </div>
            )}

            {/* Quick prompts */}
            {showQuick && (
              <div className="vgpt-msg" style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 38 }}>
                <p style={{
                  fontSize: 10, fontFamily: 'var(--font-mono)',
                  color: 'var(--color-brass)', margin: '0 0 6px',
                  textTransform: 'uppercase', letterSpacing: '.08em',
                  fontWeight: 700,
                }}>⚡ Try asking</p>
                {QUICK.map((q, i) => (
                  <button key={i} onClick={() => send(q.q)} style={{
                    textAlign: 'left', background: 'var(--color-paper-raised)',
                    border: '1px solid var(--color-rule)', borderRadius: 12,
                    padding: '8px 12px', fontSize: 12,
                    color: 'var(--color-ink)', cursor: 'pointer',
                    fontFamily: 'var(--font-sans)',
                    transition: 'border-color .15s, background .15s, transform .12s',
                  }}
                    onMouseEnter={e => {
                      const b = e.currentTarget as HTMLButtonElement;
                      b.style.borderColor = 'var(--color-brass)';
                      b.style.background = 'var(--color-brass-soft)';
                      b.style.transform = 'translateX(3px)';
                    }}
                    onMouseLeave={e => {
                      const b = e.currentTarget as HTMLButtonElement;
                      b.style.borderColor = 'var(--color-rule)';
                      b.style.background = 'var(--color-paper-raised)';
                      b.style.transform = 'translateX(0)';
                    }}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          {/* Disclaimer */}
          <div style={{
            padding: '6px 16px',
            background: 'var(--color-brass-soft)',
            borderTop: '1px solid var(--color-rule)',
            flexShrink: 0,
          }}>
            <p style={{
              fontSize: 10, fontFamily: 'var(--font-mono)',
              color: 'var(--color-brass)', textAlign: 'center', margin: 0,
            }}>
              For education only · Not SEBI registered · Not financial advice
            </p>
          </div>

          {/* Input */}
          <div style={{
            display: 'flex', gap: 8, alignItems: 'flex-end',
            padding: '12px 14px',
            borderTop: '1px solid var(--color-rule)',
            background: 'var(--color-paper-raised)',
            flexShrink: 0,
            position: 'relative',
          }}>
            {/* ⚡ Quick prompts button — always visible */}
            <div style={{ position: 'relative', flexShrink: 0 }}>
              <button
                onClick={() => setShowQuickMenu(v => !v)}
                title="Quick prompts"
                disabled={busy}
                style={{
                  width: 38, height: 38, borderRadius: 11, border: '1px solid var(--color-rule)',
                  background: showQuickMenu ? 'var(--color-brass-soft)' : 'var(--color-paper)',
                  color: showQuickMenu ? 'var(--color-brass)' : 'var(--color-ink-soft)',
                  cursor: busy ? 'not-allowed' : 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 16, flexShrink: 0,
                  transition: 'background .15s, color .15s, border-color .15s',
                }}
                onMouseEnter={e => { if (!busy) { (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--color-brass)'; (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-brass)'; }}}
                onMouseLeave={e => { if (!showQuickMenu) { (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--color-rule)'; (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-ink-soft)'; }}}
              >⚡</button>
              {/* Floating quick-prompts popover */}
              {showQuickMenu && (
                <div style={{
                  position: 'absolute', bottom: 46, left: 0,
                  background: 'var(--color-paper-raised)',
                  border: '1px solid var(--color-rule)',
                  borderRadius: 14, padding: '10px 8px',
                  display: 'flex', flexDirection: 'column', gap: 5,
                  width: 260,
                  boxShadow: '0 8px 28px rgba(11,14,20,.14)',
                  zIndex: 10,
                }}>
                  <p style={{
                    fontSize: 9, fontFamily: 'var(--font-mono)',
                    color: 'var(--color-ink-soft)', margin: '0 4px 4px',
                    textTransform: 'uppercase', letterSpacing: '.06em',
                  }}>Quick prompts</p>
                  {QUICK.map((q, i) => (
                    <button key={i} onClick={() => { setShowQuickMenu(false); send(q.q); }} style={{
                      textAlign: 'left', background: 'transparent',
                      border: '1px solid transparent', borderRadius: 9,
                      padding: '7px 10px', fontSize: 12,
                      color: 'var(--color-ink)', cursor: 'pointer',
                      fontFamily: 'var(--font-sans)',
                      transition: 'background .12s, border-color .12s',
                    }}
                      onMouseEnter={e => {
                        const b = e.currentTarget as HTMLButtonElement;
                        b.style.background = 'var(--color-brass-soft)';
                        b.style.borderColor = 'rgba(184,147,42,.3)';
                      }}
                      onMouseLeave={e => {
                        const b = e.currentTarget as HTMLButtonElement;
                        b.style.background = 'transparent';
                        b.style.borderColor = 'transparent';
                      }}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              disabled={busy}
              onChange={e => {
                setInput(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = Math.min(e.target.scrollHeight, 100) + 'px';
              }}
              onKeyDown={onKey}
              placeholder="Ask about any NSE stock, movers, FII/DII, sectors…"
              style={{
                flex: 1, resize: 'none', minHeight: 40, maxHeight: 120,
                borderRadius: 13, border: '1px solid var(--color-rule)',
                padding: '10px 13px', fontSize: 13.5,
                fontFamily: 'var(--font-sans)',
                color: 'var(--color-ink)',
                background: 'var(--color-paper)',
                outline: 'none', lineHeight: 1.45,
                transition: 'border-color .15s',
              }}
              onFocus={e => { e.target.style.borderColor = 'var(--color-brass)'; }}
              onBlur={e => { e.target.style.borderColor = 'var(--color-rule)'; }}
            />
            <button
              onClick={() => send()}
              disabled={!input.trim() || busy}
              style={{
                width: 40, height: 40, borderRadius: 12, border: 'none',
                background: input.trim() && !busy ? 'linear-gradient(135deg,#1a1f2e,#0B0E14)' : 'var(--color-rule)',
                color: '#fff', cursor: input.trim() && !busy ? 'pointer' : 'not-allowed',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexShrink: 0,
                transition: 'background .15s, transform .1s, box-shadow .15s',
                boxShadow: input.trim() && !busy ? '0 2px 8px rgba(11,14,20,.25)' : 'none',
              }}
              onMouseEnter={e => { if (input.trim() && !busy) (e.currentTarget as HTMLButtonElement).style.transform = 'scale(1.07)'; }}
              onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'scale(1)'; }}
            >
              <Send size={15} />
            </button>
          </div>
        </div>

        {/* FAB LABEL */}
        {!open && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, pointerEvents: 'none' }}>
            <p style={{
              margin: 0, fontSize: 11, fontWeight: 700,
              fontFamily: 'var(--font-mono)', color: 'var(--color-brass)',
              letterSpacing: '.06em', textTransform: 'uppercase',
              background: 'var(--color-paper-raised)',
              border: '1px solid var(--color-rule)',
              borderRadius: 8, padding: '3px 9px',
              boxShadow: '0 2px 8px rgba(0,0,0,.10)',
              whiteSpace: 'nowrap',
            }}>Vault GPT</p>
            <svg width="10" height="6" viewBox="0 0 10 6">
              <path d="M5 6 L0 0 L10 0 Z" fill="var(--color-brass)" opacity="0.6"/>
            </svg>
          </div>
        )}

        {/* FAB TRIGGER */}
        <button
          onClick={toggle}
          className="vgpt-fab"
          title="VaultGPT — Live Market Intelligence"
          style={{
            pointerEvents: 'auto',
            width: 64, height: 64, borderRadius: '50%', border: 'none',
            background: open
              ? 'var(--color-ink)'
              : 'linear-gradient(135deg,#C9A035 0%,#E8C84A 55%,#B8932A 100%)',
            cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: open
              ? '0 8px 24px rgba(11,14,20,.25)'
              : '0 10px 32px rgba(184,147,42,.45), 0 4px 12px rgba(11,14,20,.18)',
            transition: 'background .25s, box-shadow .25s, transform .2s',
          }}
          onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'scale(1.06)'; }}
          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'scale(1)'; }}
          onMouseDown={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'scale(.96)'; }}
          onMouseUp={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'scale(1.06)'; }}
          aria-label={open ? 'Close VaultGPT' : 'Open VaultGPT'}
          aria-expanded={open}
        >
          {open
            ? <X size={22} color="#fff" />
            : <VaultMark size={36} />
          }
        </button>
      </div>
    </>
  );
}