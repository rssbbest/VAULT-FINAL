# Vault release plan

## 1. Prepare the deployment

- Rotate the exposed Finnhub credential. Earlier Git history still contains it. Set FINNHUB_API_KEY only on Render.
- Check the Firebase project ID against the intended default database. Export current rules before changing them. Run the Firebase emulator CI checks; separately test owner create/list/delete, a mismatched userId, invalid symbols and cross-account denial in a staging project. Deploy firestore.rules separately from Render. Authorize the Render hostname for Google login.
- Use Node 24.14.1, npm ci --include=dev, npm run build, npm start and /api/health. See render.yaml. Preserve existing environment settings. For email verify EMAIL_SERVICE, EMAIL_USER, EMAIL_PASS and CONTACT_EMAIL. For chat configure an enabled provider via GROQ_API_KEY, GEMINI_API_KEY, CEREBRAS_API_KEY or OPENROUTER_API_KEY.
- Run npm run lint, node market.test.mjs and node api.test.mjs after building. API tests replace outbound fetch with fixtures. They do not test live access.

## 2. Validate staging before promotion

| Area | Defect addressed or remaining risk | Evidence required |
| --- | --- | --- |
| Login and watchlist | Checked-in deny-all rules, old quotes surviving a missed stream | Log in as two users. Add 25 stocks including M&M and BAJAJ-AUTO, reload, remove, switch accounts, disconnect SSE and verify HTTP recovery. |
| News | Empty top endpoint, repeated RSS downloads, ten-symbol cutoff | Verify publication times, deduplication, relevant stories beyond stock ten, partial outages and total outage messaging. |
| History | Mixed candle frequencies, fabricated OHLC and overlapping requests | Compare exchange dates for every range, IST midnight, weekends, holidays, split dates and new listings. Verify missing candles are disclosed. One week and 15 days use inclusive calendar dates. Months and years use clamped anniversaries. |
| Technicals | Weekly/monthly bars previously counted as days | Check daily SMA, EMA, Wilder RSI, ADX, ATR, stochastic, MACD, CCI and Bollinger against independent OHLC fixtures. Verify volatility uses daily returns. Flat RSI uses 50. Ratometer is a heuristic. |
| Fundamentals | ROA incorrectly labeled ROCE, mismatched tickers and periods | Reconcile each provider with dated filings. Confirm INR, share count, yield, P/E, debt units and fiscal period. Unknown ROCE stays blank. |
| Filings and ownership | NSE access may vary by region | Compare results, announcements, insider and block deals, shareholding and peer data with exchange records. Verify timestamps, units and empty states. |
| Markets | Delayed or incomplete upstream snapshots | Check indices, currencies, commodities, sectors, movers, active volume, 52-week levels and FII/DII dates. Distinguish missing data from zero. |
| AI, alerts and email | Credentials and provider availability vary | Test chat, summaries, alerts, news links and contact with staging credentials. Confirm missing facts stay unavailable and test rate limits. |
| Navigation | Responsive and authentication regressions | Exercise login, search, learning pages, terms, privacy, theme and refresh on desktop and mobile. |

## 3. Release and rollback

Record the tested commit and previous Render deploy. Promote only after checking live responses and account isolation. Check cold startup, reconnects, 429s and latency after deployment. Roll back the service and restore prior rules separately if needed. Never restore a compromised credential.
