// Curated list of well-known NSE tickers shown as quick-access shortcuts on
// the Screener's empty state. This intentionally contains NO price, P/E,
// market cap, or any other figure that changes over time — those must always
// come from the live data feed (see server.ts), never be hardcoded here.

export interface PopularTicker {
  symbol: string;
  name: string;
}

export const popularTickers: PopularTicker[] = [
  { symbol: 'RELIANCE', name: 'Reliance Industries Ltd.' },
  { symbol: 'TCS', name: 'Tata Consultancy Services Ltd.' },
  { symbol: 'HDFCBANK', name: 'HDFC Bank Ltd.' },
  { symbol: 'INFY', name: 'Infosys Ltd.' },
  { symbol: 'ICICIBANK', name: 'ICICI Bank Ltd.' },
  { symbol: 'TATAMOTORS', name: 'Tata Motors Ltd.' },
  { symbol: 'SBIN', name: 'State Bank of India' },
  { symbol: 'BHARTIARTL', name: 'Bharti Airtel Ltd.' },
];
