export interface SearchResult {
  symbol: string;
  fullSymbol: string;
  name: string;
  exchange: 'NSE' | 'BSE';
}

export interface QuoteSuccess {
  symbol: string;
  name: string;
  ltp: number;
  prevClose: number;
  chg: number;
  chgPct: number;
  dayHigh: number | null;
  dayLow: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  currency: string;
  exchange: string;
  // IST calendar date ("YYYY-MM-DD") this quote's price actually belongs to,
  // derived server-side from the quote's own market timestamp. Used to check
  // whether today's session is already represented in a history series
  // without re-deriving "today" independently on the client.
  quoteDate?: string;
  success: true;
}

export interface QuoteFailure {
  symbol: string;
  success: false;
  error: string;
}

export type Quote = QuoteSuccess | QuoteFailure;

export interface HistoryPoint {
  date: string;
  price: number;
  pctChange: number;
  volume?: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
}

export interface HistoryResponse {
  symbol: string;
  range: '1mo' | '3mo';
  series: HistoryPoint[];
  source?: string;
  success: boolean;
  error?: string;
}

export interface Announcement {
  title: string;
  subject: string | null;
  date: string | null;
  attachmentUrl: string | null;
  source: 'NSE';
}

export interface AnnouncementsResponse {
  symbol: string;
  announcements: Announcement[];
  success: boolean;
  error?: string;
}

export interface IndexQuote {
  name: string;
  value?: number;
  change?: number;
  pct?: number;
  success: boolean;
}

export interface GlobalMarketEntry {
  name: string;
  value?: number;
  change?: number;
  pct?: number;
  currency?: string;
  success: boolean;
}

export interface WatchlistEntry {
  symbol: string;
  userId: string;
  addedAt: string;
}