# Vault — Indian Equity Research

Vault tracks a personal watchlist of NSE-listed stocks: live price, a real
1-month/3-month chart, real exchange filings, and a transparent
price-momentum score (the **Ratometer**).

## What's real vs. what's intentionally missing

Vault only shows data it can verify from a live source. Where no reliable
free source exists, it says so instead of inventing a number.

| Feature | Source | Status |
|---|---|---|
| Live price (LTP, change %) | Yahoo Finance chart endpoint (`*.NS` ticker) | Real, no API key |
| 1-month / 3-month price history | Yahoo Finance chart endpoint | Real, no API key |
| Corporate announcements / filings | NSE's own public JSON feed (`nseindia.com/api/corporate-announcements`) | Real, no API key (NSE may rate-limit rapid requests) |
| Index ticker (NIFTY 50, SENSEX, NIFTY BANK, NIFTY MIDCAP 100) | Yahoo Finance chart endpoint | Real, no API key |
| Global indices (Nasdaq, S&P 500, Nikkei 225, KOSPI) & commodities (Gold, Silver, Crude Oil) | Yahoo Finance chart endpoint | Real, no API key |
| Fundamentals (P/E, EPS, P/B, market cap, 52W range, etc.) | Yahoo Finance `quoteSummary`, falling back to NSE's own `quote-equity` feed when Yahoo has no data for a symbol | Real. Some fields (ROE, ROCE, debt-to-equity, EPS) aren't published by NSE's public feed and are shown as unavailable rather than guessed when only the NSE fallback succeeds. |
| **Vault Ratometer** | Computed from the real 1M/3M price history above | Real — formula is shown in full in the UI |

### Why some things show "unavailable" instead of a number

Yahoo's and NSE's public endpoints are unofficial — they can rate-limit or
occasionally return errors. When that happens, Vault shows an explicit
"price unavailable" / "filings unavailable" state with a reason, rather than
silently substituting a fake number. If you see this often, it usually means:

- You're making many requests in a short window (NSE in particular throttles).
- NSE's session cookie expired — `server.ts` re-fetches it automatically every
  few minutes, but a fresh request right after a cold start may need a retry.

## The Ratometer, honestly

The Ratometer is **not** a fundamentals or valuation score — Vault has no
real source for fundamentals, so it doesn't pretend to score them. It's a
price/momentum quality score out of 100, built from:

- 1-month return (30% weight)
- 3-month return (30% weight)
- Price stability — average daily move over 3 months (20% weight)
- Position within the 3-month high/low range (20% weight)

The breakdown and the underlying numbers (e.g. "+4.2% over the last month")
are shown directly in the UI next to the score, so nothing is a black box.

## Running it locally

**Prerequisites:** Node.js 18+

```bash
npm install
npm run dev
```

This starts the Express + Vite dev server on `http://localhost:3000`.

### Firebase setup

Sign-in and the cloud-synced watchlist use Firebase Auth (Google Sign-In) and
Firestore. `firebase-applet-config.json` already contains the project config
used during development — replace it with your own Firebase project if you
want the watchlist tied to your own account, and make sure Google Sign-In is
enabled in the Firebase console for that project.

There's also a **Continue as guest** option on the landing page that skips
Firebase entirely and keeps the watchlist in `localStorage` — useful for
quick local testing.

### Contact form email setup

The footer's "Message Us" form posts to `/api/contact` on this server, which
sends a notification email to the Vault team and a confirmation email back to
the sender via [Nodemailer](https://nodemailer.com/). To enable it, copy
`.env.example` to `.env` and fill in:

```env
EMAIL_SERVICE="gmail"
EMAIL_USER="your-email@gmail.com"
EMAIL_PASS="your-16-char-app-password"
CONTACT_EMAIL="vault.financials@gmail.com"
```

For Gmail, `EMAIL_PASS` must be an [app password](https://myaccount.google.com/apppasswords),
not your normal account password (requires 2FA to be enabled). Other
Nodemailer-supported services (Outlook, Yahoo, custom SMTP) work the same way
— just change `EMAIL_SERVICE` accordingly.

Without these variables set, `/api/contact` returns a 503 and the form shows
an error instead of silently failing.

### Production build

```bash
npm run build
npm start
```

## Extending this

Fundamentals now come from Yahoo Finance first, with an automatic fallback to
NSE's own public `quote-equity` feed for symbols Yahoo doesn't cover well.
NSE's feed doesn't publish ROE, ROCE, debt-to-equity, or EPS — those fields
are shown as unavailable rather than invented when only the NSE source
succeeds. If you get access to a paid Indian-markets fundamentals API and
want that full field set for every symbol, add it as a third attempt in the
`/api/stocks/fundamentals` route in `server.ts`, ahead of or behind the
existing two.
