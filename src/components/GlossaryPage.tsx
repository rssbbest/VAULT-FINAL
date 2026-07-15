import React, { useState, useMemo } from 'react';
import { Search, BookOpen, ArrowLeft, ChevronDown, ChevronRight } from 'lucide-react';

/**
 * GlossaryPage
 * ─────────────
 * A full stock market glossary — original content Google's review team
 * wants to see on finance sites. 60+ terms, searchable, categorised.
 * This page dramatically improves AdSense approval chances by proving
 * the site has educational value beyond just aggregated data.
 *
 * Add to App.tsx routes as a new tab or linked from footer/nav.
 */

interface Term {
  term: string;
  category: 'Basics' | 'Technical' | 'Fundamental' | 'Market Data' | 'Derivatives' | 'Corporate';
  definition: string;
  example?: string;
}

const TERMS: Term[] = [
  // Basics
  { term: 'Bull Market', category: 'Basics', definition: 'A market condition in which prices are rising or expected to rise. Typically defined as a 20% or more rise from recent lows. Bull markets are driven by strong economic conditions, corporate earnings growth, and investor optimism.', example: 'India experienced a strong bull market from 2020 to 2024 as Nifty 50 rose from ~7,500 to ~25,000.' },
  { term: 'Bear Market', category: 'Basics', definition: 'A market condition where prices fall 20% or more from recent highs, sustained over at least two months. Bear markets are typically associated with economic slowdowns, falling corporate profits, or external shocks.', example: 'The COVID crash of March 2020 saw Nifty fall nearly 40% in weeks — a classic bear market.' },
  { term: 'Market Capitalisation', category: 'Basics', definition: 'The total market value of a company\'s outstanding shares. Calculated as Current Share Price × Total Shares Outstanding. In India, companies are classified as Large Cap (top 100 by market cap), Mid Cap (101–250), or Small Cap (251+).', example: 'Reliance Industries at ₹2,500/share with 1,350 crore shares = ₹33.75 lakh crore market cap.' },
  { term: 'IPO (Initial Public Offering)', category: 'Basics', definition: 'The first time a private company offers its shares to the public on a stock exchange. In India, IPOs are regulated by SEBI and listed on NSE and/or BSE. Investors can apply through ASBA via their bank or broker.', example: 'Zomato\'s IPO in July 2021 was subscribed 38 times and listed at a premium on NSE.' },
  { term: 'Face Value', category: 'Basics', definition: 'The original nominal value of a share as stated in the company\'s charter. Also called par value. Dividends and bonus shares are calculated as a percentage of face value. Most Indian stocks have a face value of ₹1, ₹2, or ₹10.', example: 'HDFC Bank has a face value of ₹1, while its market price trades at thousands of rupees.' },
  { term: 'Dividend', category: 'Basics', definition: 'A portion of a company\'s profits distributed to shareholders. Expressed either as an absolute amount per share or as a percentage of face value. Companies must announce the record date — you must hold the stock before this date to receive the dividend.', example: 'If a company with ₹10 face value declares a 200% dividend, you receive ₹20 per share.' },
  { term: 'Bonus Share', category: 'Basics', definition: 'Free additional shares given to existing shareholders in proportion to their holdings. A 1:1 bonus means one free share for every share held. The share price typically halves after a bonus, keeping total value the same.', example: 'If you hold 100 shares and a 2:1 bonus is declared, you get 200 additional shares (300 total).' },
  { term: 'Stock Split', category: 'Basics', definition: 'A corporate action that increases the number of shares by reducing the share price proportionally. A 5:1 split means each share becomes 5 shares at 1/5th the price. Total market cap remains unchanged. Often done to improve liquidity and make shares more accessible.', example: 'MRF, once above ₹1,00,000/share, could improve retail accessibility through a split.' },
  { term: 'Circuit Breaker', category: 'Basics', definition: 'A regulatory mechanism that halts trading in a stock when it hits a pre-defined price limit — either upper (positive) or lower (negative) circuit. NSE applies 5%, 10%, or 20% circuit limits on individual stocks and index-level circuits for the entire market.', example: 'A stock in 20% upper circuit means it cannot trade above 20% above yesterday\'s close.' },
  { term: 'SEBI', category: 'Basics', definition: 'The Securities and Exchange Board of India — India\'s primary market regulator, equivalent to the US SEC. Established in 1992, SEBI regulates stock exchanges, brokers, mutual funds, listed companies, and investment advisers. All financial market participants must be registered with SEBI.' },
  { term: 'Liquidity', category: 'Basics', definition: 'The ease with which a stock can be bought or sold without significantly affecting its price. High-liquidity stocks (like Nifty 50 constituents) have tight bid-ask spreads and large daily volumes. Illiquid stocks (many small caps) can have wide spreads and erratic price moves.', example: 'Reliance trades crores of shares daily — highly liquid. A ₹50-crore market cap company may trade only a few thousand shares.' },
  { term: 'T+1 Settlement', category: 'Basics', definition: 'India\'s settlement cycle where share delivery and payment occur one trading day after the trade. Introduced by SEBI in 2023, it reduced counterparty risk and freed up capital faster than the previous T+2 cycle. Effective for all NSE/BSE stocks.' },

  // Technical
  { term: 'RSI (Relative Strength Index)', category: 'Technical', definition: 'A momentum oscillator ranging from 0 to 100 that measures the speed and magnitude of recent price changes. Developed by J. Welles Wilder. Readings above 70 traditionally indicate overbought conditions; readings below 30 indicate oversold. Most commonly calculated over 14 periods.', example: 'If Nifty\'s RSI(14) is at 78, it suggests the index may be overbought and due for a pullback.' },
  { term: 'MACD', category: 'Technical', definition: 'Moving Average Convergence Divergence — a trend-following momentum indicator. Calculated as the difference between the 12-period and 26-period EMA. A 9-period EMA of the MACD (signal line) is used to generate buy/sell signals. Histogram shows the difference between MACD and signal line.', example: 'A MACD crossover above the signal line is often interpreted as a bullish entry signal.' },
  { term: 'Support Level', category: 'Technical', definition: 'A price level where a stock historically has had difficulty falling below, because buying interest tends to emerge at that level. Support is formed when price bounces off a level multiple times. A broken support often becomes new resistance.', example: 'If Reliance bounces off ₹2,800 three times, that level is strong support.' },
  { term: 'Resistance Level', category: 'Technical', definition: 'A price level where a stock historically struggles to break above, because selling pressure tends to emerge. Resistance forms when price repeatedly fails to close above a level. A broken resistance often becomes new support.', example: 'If Infosys fails to close above ₹1,800 multiple times, that is strong resistance.' },
  { term: 'Moving Average', category: 'Technical', definition: 'The average closing price of a stock over a specific number of periods. Simple Moving Average (SMA) gives equal weight to all periods. Exponential Moving Average (EMA) gives more weight to recent prices. Common periods: 20 (short-term), 50 (medium), 200 (long-term trend).', example: 'When a stock\'s 50-day EMA crosses above its 200-day EMA (Golden Cross), it signals a potential uptrend.' },
  { term: 'Bollinger Bands', category: 'Technical', definition: 'A volatility indicator consisting of a 20-day SMA (middle band) and two bands plotted two standard deviations above and below. When bands narrow (squeeze), it signals low volatility and potential breakout. Prices touching the upper band may be overbought; lower band may be oversold.', example: 'A Bollinger Band squeeze on a stock followed by a volume surge often precedes a large move.' },
  { term: 'ATR (Average True Range)', category: 'Technical', definition: 'A volatility indicator measuring average range of price movement over N periods (typically 14). Used by traders to set stop-losses and position size. Higher ATR = higher volatility. Popularised by J. Welles Wilder.', example: 'If a stock\'s ATR(14) is ₹25, setting a stop-loss 1.5× ATR below entry means ₹37.50 risk per share.' },
  { term: 'Pivot Points', category: 'Technical', definition: 'Price levels used by day traders and swing traders to identify potential support and resistance. Standard pivot (P) = (High + Low + Close) / 3. Three resistance levels (R1, R2, R3) and three support levels (S1, S2, S3) are calculated from the pivot. CPR (Central Pivot Range) is a popular Indian trading concept.' },
  { term: 'ADX (Average Directional Index)', category: 'Technical', definition: 'Measures trend strength — not direction. Ranges from 0 to 100. Above 25 indicates a strong trend. Below 20 indicates no clear trend (choppy market). Accompanied by +DI and -DI lines that indicate trend direction.', example: 'ADX of 35 with +DI above -DI suggests a strong uptrend — ideal conditions for trend-following.' },
  { term: 'Volume', category: 'Technical', definition: 'The number of shares traded during a specific period. High volume during a price move confirms the move\'s validity. Low volume during a breakout is suspicious. Delivery volume is the proportion of traded shares actually delivered (not squared off intraday) — a high delivery percentage indicates genuine buying interest.' },
  { term: 'Golden Cross', category: 'Technical', definition: 'A bullish signal when a short-term moving average (typically 50-day) crosses above a long-term moving average (typically 200-day). Widely watched by institutional traders. The opposite — the 50-day crossing below the 200-day — is called a Death Cross and is bearish.', example: 'Nifty forming a Golden Cross (50 EMA above 200 EMA) after a prolonged correction often marks the start of a new uptrend.' },
  { term: 'VWAP (Volume Weighted Average Price)', category: 'Technical', definition: 'The average price of a stock weighted by volume, calculated intraday. Institutional traders benchmark executions against VWAP. Price trading above VWAP is bullish intraday; below VWAP is bearish. Popular for intraday trading entries and exits on NSE.', example: 'If a stock spends most of the day above its VWAP and closes near day high, it signals institutional accumulation.' },
  { term: 'Stochastic Oscillator', category: 'Technical', definition: 'A momentum indicator comparing a closing price to a price range over a period (typically 14). Ranges 0–100. Above 80 = overbought, below 20 = oversold. The %K and %D lines crossing generate signals. More sensitive than RSI, useful in ranging markets.', example: 'A Stochastic crossover from oversold (below 20) is often used as a swing buy trigger combined with support.' },
  { term: 'Candlestick Patterns', category: 'Technical', definition: 'Visual chart formations made by single or multiple candles that signal potential reversals or continuations. Common reversal patterns: Hammer, Shooting Star, Doji, Engulfing. Common continuation patterns: Marubozu, Three White Soldiers. Must be interpreted in the context of trend and volume.', example: 'A Bearish Engulfing pattern at a known resistance level with high volume has strong reversal probability.' },
  { term: 'Higher High / Higher Low (HH/HL)', category: 'Technical', definition: 'A price structure defining an uptrend. Each swing high is higher than the previous swing high (Higher High) and each pullback stops above the previous pullback (Higher Low). Breaking this structure — a Lower Low — is the first signal of trend weakness. Core concept in price action and SMC trading.', example: 'Nifty making HH/HL consecutively from 16,000 to 25,000 defined the 2022-2024 uptrend.' },
  { term: 'Breakout', category: 'Technical', definition: 'When price moves decisively above a resistance level or below a support level, typically accompanied by volume expansion. A valid breakout is confirmed by a close above/below the level. False breakouts (fakeouts) are common near key levels — always wait for confirmation.', example: 'A stock consolidating below ₹1,000 for 6 months then closing above it on 3× average volume is a high-conviction breakout.' },
  { term: 'Fibonacci Retracement', category: 'Technical', definition: 'A tool using Fibonacci ratios (23.6%, 38.2%, 50%, 61.8%, 78.6%) to identify potential pullback levels after a trend move. The 61.8% level (golden ratio) is the most significant. Traders look for confluence of Fibonacci levels with moving averages or support/resistance.', example: 'After a rally from ₹500 to ₹800, the 61.8% retracement at ₹614 becomes a potential buy zone.' },

  // SMC (Smart Money Concepts) — new category mapped to Technical
  { term: 'Order Block (OB)', category: 'Technical', definition: 'A Smart Money Concept (SMC) term for the last bullish or bearish candle before a significant impulse move. Institutional traders place large orders here, creating a "block" that acts as strong support or resistance when price returns. Bullish OBs form at lows, bearish OBs at highs.', example: 'Before Nifty broke out strongly from 18,000, the last red candle at 18,100-18,200 becomes a bullish Order Block — a high-probability buy zone on retest.' },
  { term: 'Fair Value Gap (FVG)', category: 'Technical', definition: 'An SMC concept describing a price gap (imbalance) in a candlestick pattern where only two candles\' wicks overlap. The middle candle has no opposing wick to fill the gap, leaving an "inefficiency." Price often returns to fill FVGs before continuing the trend. Also called an Imbalance.', example: 'A three-candle bullish FVG on the Nifty 15-minute chart often gets partially filled in the next session.' },
  { term: 'Break of Structure (BOS)', category: 'Technical', definition: 'An SMC term for when price breaks a previous swing high (in an uptrend) or swing low (in a downtrend), confirming trend continuation. A BOS validates the prevailing direction. Contrasted with Change of Character (CHoCH), which signals a trend reversal.', example: 'Price making a new swing high above the previous high in an uptrend is a BOS — confirms buyers are in control.' },
  { term: 'Change of Character (CHoCH)', category: 'Technical', definition: 'An SMC concept signalling a potential trend reversal. A CHoCH occurs when price breaks below a previous swing low in an uptrend (bearish CHoCH) or above a previous swing high in a downtrend (bullish CHoCH). It is the first sign that the trend may be reversing, contrasted with BOS.', example: 'After a series of Higher Highs, price making a Lower Low for the first time is a bearish CHoCH — early reversal warning.' },
  { term: 'Liquidity (SMC)', category: 'Technical', definition: 'In Smart Money Concepts, liquidity refers to clusters of stop-loss orders that institutional traders target to execute large orders. Liquidity pools sit above swing highs (buy-side liquidity) and below swing lows (sell-side liquidity). "Smart money" often sweeps these levels before reversing.', example: 'A stock breaking above a previous swing high briefly (triggering buy stops) then reversing sharply — a classic liquidity grab.' },
  { term: 'Liquidity Sweep / Stop Hunt', category: 'Technical', definition: 'A price move that briefly penetrates a key level (swing high/low) to trigger stop-loss orders placed there, then quickly reverses. Institutional traders use this to fill large orders at better prices. Appears as a wick on the chart piercing a level without closing beyond it.', example: 'Bank Nifty dipping below a major support briefly intraday, triggering retail stop-losses, then reversing strongly — a textbook stop hunt.' },
  { term: 'Mitigation Block', category: 'Technical', definition: 'An SMC concept: when an Order Block has been partially tested and "mitigated" (partially filled), it may lose some strength but can still act as a zone. Traders use mitigation blocks as secondary entry zones when the primary Order Block has been breached.', example: 'An Order Block at ₹500-510 that was touched once becomes a Mitigation Block — still a valid zone but with less conviction.' },
  { term: 'Premium & Discount Zones', category: 'Technical', definition: 'SMC framework dividing a price range into premium (above 50% of the range — expensive) and discount (below 50% — cheap) zones. Smart money ideally buys in discount zones and sells in premium zones. Identified using the 50% equilibrium level of any swing.', example: 'In an uptrend range from ₹400 to ₹600, below ₹500 is discount (buy zone), above ₹500 is premium (sell zone).' },

  // ICT (Inner Circle Trader)
  { term: 'Optimal Trade Entry (OTE)', category: 'Technical', definition: 'An ICT (Inner Circle Trader) concept: the ideal entry zone within a pullback, typically at the 61.8%–79% Fibonacci retracement of the last impulse leg. Offers the best risk-reward by entering close to where smart money is accumulating during a retracement.', example: 'After a bullish impulse from ₹1,000 to ₹1,200, the OTE zone is ₹1,074–₹1,042 — where ICT traders look to buy the pullback.' },
  { term: 'Killzone', category: 'Technical', definition: 'ICT terminology for specific high-probability trading time windows when institutional order flow is most active. For Indian markets: the opening session (9:15–10:00 AM) and the lunch reversal window (1:00–2:00 PM) are key killzones when smart money often establishes or exits positions.', example: 'Many intraday reversals on Bank Nifty occur in the first 30 minutes — the morning killzone when institutional orders hit the market.' },
  { term: 'Judas Swing', category: 'Technical', definition: 'An ICT concept describing a false move at the start of a trading session designed to trap retail traders in the wrong direction. Price initially moves one way (the "Judas" direction), triggering stop-losses and luring breakout traders, then reverses strongly in the true intended direction.', example: 'Nifty opening gap-up and running higher for 15 minutes, triggering buy entries, then reversing and closing gap — a classic Judas Swing.' },
  { term: 'Power of 3 (PO3)', category: 'Technical', definition: 'An ICT concept describing the three phases of institutional price delivery within a trading session or week: Accumulation (quiet building of positions), Manipulation (false move to trap retail), and Distribution (the true directional move). Helps traders avoid the manipulation phase and enter on distribution.', example: 'Markets often open, move against the trend for an hour (manipulation), then reverse and trend strongly — the PO3 cycle.' },

  // Fundamental — additions
  { term: 'P/E Ratio (Price to Earnings)', category: 'Fundamental', definition: 'Share Price ÷ Earnings Per Share (EPS). Indicates how much investors are willing to pay for ₹1 of earnings. A higher P/E suggests higher growth expectations. Compare P/E within the same sector for context. Forward P/E uses projected earnings.', example: 'If a stock trades at ₹500 with EPS of ₹25, its P/E is 20 — meaning you pay ₹20 for every ₹1 of earnings.' },
  { term: 'P/B Ratio (Price to Book)', category: 'Fundamental', definition: 'Share Price ÷ Book Value Per Share. Book value is total assets minus total liabilities. A P/B below 1 means the stock trades below its asset value. Particularly relevant for banking stocks.', example: 'HDFC Bank trading at 3× book value suggests the market values its franchise significantly above net assets.' },
  { term: 'ROE (Return on Equity)', category: 'Fundamental', definition: 'Net Profit ÷ Shareholders\' Equity × 100. Measures how efficiently a company generates profit from shareholders\' money. A high, consistent ROE (15%+ for Indian companies) is generally a quality indicator. Compare within industry.', example: 'A company with ₹100Cr equity generating ₹20Cr profit has 20% ROE — strong for most sectors.' },
  { term: 'ROCE (Return on Capital Employed)', category: 'Fundamental', definition: 'EBIT ÷ Capital Employed × 100. Measures returns on all capital (equity + debt). Superior to ROE for capital-intensive businesses as it accounts for debt. Look for ROCE consistently higher than the cost of capital.', example: 'A company with 25% ROCE in a sector where peers average 12% has a significant competitive advantage.' },
  { term: 'D/E Ratio (Debt to Equity)', category: 'Fundamental', definition: 'Total Debt ÷ Shareholders\' Equity. Measures financial leverage. Higher D/E means more debt risk. Acceptable D/E varies widely by industry — capital-intensive sectors like infrastructure accept higher D/E than IT or FMCG.', example: 'A D/E of 0.3 is conservative; 2.0 means the company has twice as much debt as equity.' },
  { term: 'EPS (Earnings Per Share)', category: 'Fundamental', definition: 'Net Profit ÷ Total Outstanding Shares. The portion of a company\'s profit attributed to each share. Growing EPS over consecutive quarters is a fundamental positive. Diluted EPS accounts for potential share dilution from options and convertibles.', example: 'If a company earns ₹500Cr with 25 crore shares outstanding, EPS is ₹20/share.' },
  { term: 'Free Cash Flow', category: 'Fundamental', definition: 'Operating Cash Flow minus Capital Expenditure. Represents actual cash a business generates after maintaining or expanding assets. Often considered more reliable than earnings. A company that is profitable but has negative FCF may be consuming cash.', example: 'A company reporting ₹200Cr profit but negative FCF may be funding growth through debt.' },
  { term: 'Promoter Holding', category: 'Fundamental', definition: 'The percentage of shares held by the founders, promoters, and their families. High promoter holding (60%+) generally signals confidence in the business. Declining promoter holding quarter-over-quarter can be a warning signal. Pledged promoter shares are a significant risk factor.' },
  { term: 'Revenue Growth (YoY / QoQ)', category: 'Fundamental', definition: 'Year-over-Year (YoY) or Quarter-over-Quarter (QoQ) growth in a company\'s top-line revenue. Consistent double-digit revenue growth is a quality indicator. Deceleration in revenue growth often precedes earnings disappointments. Compare to sector growth to assess market share gains.', example: 'A company growing revenue at 25% YoY while the sector grows at 10% is gaining market share — a strong fundamental signal.' },
  { term: 'Operating Margin', category: 'Fundamental', definition: 'Operating Profit ÷ Revenue × 100. Measures how much profit a company makes from operations before interest and taxes, as a percentage of revenue. Expanding margins signal pricing power and operational efficiency. Contracting margins may indicate cost pressures or competition.', example: 'An IT company with operating margin expanding from 18% to 22% over 3 years demonstrates improving profitability.' },
  { term: 'PEG Ratio', category: 'Fundamental', definition: 'P/E Ratio ÷ EPS Growth Rate. Adjusts the P/E for growth — a stock with high P/E but equally high growth may be fairly valued. PEG below 1 is considered undervalued; above 2 is expensive. More useful than P/E alone for high-growth companies.', example: 'A stock with P/E of 40 and EPS growth of 40% has PEG of 1.0 — fairly valued despite a seemingly high P/E.' },
  { term: 'Working Capital', category: 'Fundamental', definition: 'Current Assets minus Current Liabilities. Measures short-term financial health and operational efficiency. Positive working capital means a company can meet short-term obligations. Negative working capital in retail/FMCG (receiving payment before paying suppliers) can actually be a business model strength.', example: 'A manufacturing company with negative working capital — collecting from customers before paying suppliers — has a cash flow advantage.' },
  { term: 'Pledged Shares', category: 'Fundamental', definition: 'Promoter shares used as collateral to secure loans. High promoter pledge (above 30%) is a major red flag — if the stock falls, lenders can sell the pledged shares, causing further price decline (pledge cascade). SEBI requires quarterly disclosure of pledged promoter shares.', example: 'A promoter pledging 60% of their holding signals financial stress and is a key risk factor to monitor in any investment.' },

  // Market Data
  { term: 'FII (Foreign Institutional Investor)', category: 'Market Data', definition: 'Foreign entities such as hedge funds, pension funds, and sovereign wealth funds registered with SEBI to invest in Indian markets. FII flows are a major market driver — sustained FII buying typically pushes markets higher. Daily FII buy/sell/net figures are published by NSE.' },
  { term: 'DII (Domestic Institutional Investor)', category: 'Market Data', definition: 'Indian institutional investors including mutual funds, insurance companies, banks, and pension funds. DIIs often provide stability when FIIs sell — mutual funds receive consistent SIP flows which they deploy in equity. DII and FII flows together give a picture of institutional sentiment.' },
  { term: 'Open Interest (OI)', category: 'Market Data', definition: 'Total number of outstanding derivative contracts (futures or options) that have not been settled. Rising OI with rising price = strong trend. Rising OI with falling price = bearish. Falling OI with price move = short covering or long unwinding.' },
  { term: 'PCR (Put-Call Ratio)', category: 'Market Data', definition: 'Total Put OI ÷ Total Call OI. A contrarian indicator. PCR above 1.2 suggests excessive bearishness (potentially bullish signal). PCR below 0.7 suggests excessive optimism (potentially bearish). Used primarily for index options (Nifty, Bank Nifty) to gauge market sentiment.' },
  { term: 'India VIX', category: 'Market Data', definition: 'India Volatility Index — measures expected market volatility over the next 30 days based on Nifty options prices. Higher VIX = higher expected volatility = more fear. VIX above 20 signals elevated uncertainty. VIX and Nifty typically move inversely.', example: 'India VIX spiked to 85 during the COVID crash of March 2020, signalling extreme fear.' },
  { term: 'Delivery Percentage', category: 'Market Data', definition: 'The proportion of shares traded in a session that resulted in actual delivery (not squared off intraday). High delivery % (60%+) in a rising stock suggests genuine accumulation by investors. Low delivery % during price moves may indicate speculative activity.' },
  { term: 'Block Deal', category: 'Market Data', definition: 'A large trade of minimum 5 lakh shares or ₹10 crore in value, executed through a separate block deal window on NSE/BSE between 8:45 AM–9:00 AM. Involves institutions or promoters. Block deals often signal significant position changes by large investors.' },
  { term: 'Bulk Deal', category: 'Market Data', definition: 'Any trade in which a single entity buys or sells more than 0.5% of a company\'s total shares in a single session. Must be disclosed by brokers and published on exchanges. Smaller than block deals but still significant for tracking institutional activity.' },
  { term: 'Max Pain', category: 'Market Data', definition: 'The options strike price at which the maximum number of option contracts (both calls and puts) expire worthless — causing maximum loss to option buyers. The theory suggests that markets tend to gravitate toward Max Pain on expiry day, as market makers benefit most at this level.', example: 'If Nifty Max Pain for the weekly expiry is 22,000, the index may drift toward that level as Thursday expiry approaches.' },
  { term: 'Long Buildup / Short Buildup', category: 'Market Data', definition: 'Long Buildup: Rising price + Rising OI = New long positions being added (bullish). Short Buildup: Falling price + Rising OI = New short positions being added (bearish). These combinations of price and OI direction reveal whether moves are driven by fresh positions or position unwinding.' },

  // Derivatives
  { term: 'Futures Contract', category: 'Derivatives', definition: 'An agreement to buy or sell an asset at a predetermined price on a specified future date. In India, NSE offers stock and index futures with monthly expiry. Futures require margin and allow leverage. F&O (Futures & Options) requires a specific SEBI-mandated client profile and income proof.' },
  { term: 'Options Contract', category: 'Derivatives', definition: 'A contract giving the buyer the right, but not the obligation, to buy (Call) or sell (Put) an asset at a specific price (strike price) before or on expiry. Options are paid for via premium. Nifty and Bank Nifty options are the most liquid in India, with weekly Thursday expiry.' },
  { term: 'Theta (Time Decay)', category: 'Derivatives', definition: 'The rate at which an option\'s value decreases as expiry approaches. Options lose time value every day — this decay accelerates in the final week before expiry. Option buyers lose theta; option sellers benefit from it. Theta is highest for at-the-money options.' },
  { term: 'Delta', category: 'Derivatives', definition: 'Measures how much an option\'s price changes for a ₹1 change in the underlying asset. Call options have positive delta (0 to 1); put options have negative delta (0 to -1). A delta of 0.5 means the option moves ₹0.50 for every ₹1 move in the stock.' },
  { term: 'Implied Volatility (IV)', category: 'Derivatives', definition: 'The market\'s forecast of likely movement in the underlying asset\'s price, derived from option premiums. High IV = expensive options (market expects big moves). Low IV = cheap options. IV Crush — a sharp drop in IV after an event (results, Budget) — can decimate option buyer profits even if the direction is right.', example: 'Buying Nifty options before Union Budget and seeing IV drop from 22 to 14 after the event wipes ~40% of premium value.' },
  { term: 'Gamma', category: 'Derivatives', definition: 'The rate of change of Delta for every ₹1 move in the underlying. High Gamma near expiry means Delta can change rapidly. ATM options have highest Gamma. Relevant for option sellers managing risk near weekly expiry, especially on Bank Nifty where sharp intraday moves are common.' },
  { term: 'Iron Condor', category: 'Derivatives', definition: 'An options strategy that sells an OTM Call and OTM Put (both short) while buying a further OTM Call and Put (long) for protection. Profits if the underlying stays within a range by expiry. A popular income strategy for Nifty/Bank Nifty weekly options when markets are expected to remain range-bound.' },

  // Corporate
  { term: 'QIP (Qualified Institutional Placement)', category: 'Corporate', definition: 'A mechanism for listed Indian companies to raise equity capital from institutional investors without a public offering. Faster than an FPO and requires fewer regulatory disclosures. QIPs are typically done at a discount to market price and can be dilutive for existing shareholders.' },
  { term: 'Rights Issue', category: 'Corporate', definition: 'An offering to existing shareholders to buy additional shares at a discount to market price, in proportion to their existing holdings. Shareholders who don\'t participate face dilution. Rights can be traded on exchanges during the issue period.' },
  { term: 'Corporate Governance', category: 'Corporate', definition: 'The system of rules, practices, and processes by which a company is directed and controlled. Key indicators include: promoter shareholding pattern, auditor qualifications, related party transactions, board independence, and timely financial disclosures. Poor corporate governance has been at the centre of most major Indian stock frauds.' },
  { term: 'Insider Trading', category: 'Corporate', definition: 'Trading in a company\'s securities based on material non-public information. Illegal in India under SEBI\'s PIT (Prevention of Insider Trading) Regulations. Promoters and key employees must disclose all trades above ₹10 lakh within 2 trading days — these disclosures are public and displayed on NSE.' },
  { term: 'Buyback', category: 'Corporate', definition: 'When a company repurchases its own shares from the market, reducing the total shares outstanding and increasing EPS. Companies do buybacks when they believe their stock is undervalued or to return cash to shareholders efficiently. SEBI regulates buybacks — companies can buy back up to 25% of paid-up capital per year.', example: 'TCS has conducted multiple buybacks at premiums to market price, signalling management confidence in the stock\'s value.' },
  { term: 'DRHP (Draft Red Herring Prospectus)', category: 'Corporate', definition: 'A preliminary IPO document filed with SEBI before a company goes public. Contains detailed financials, risk factors, business description, and use of proceeds. SEBI reviews the DRHP and may ask for clarifications before clearing the IPO. Investors should read DRHP risk factors carefully before applying.' },
];

const CATEGORIES = ['All', 'Basics', 'Technical', 'Fundamental', 'Market Data', 'Derivatives', 'Corporate'] as const;

export default function GlossaryPage({ onBack }: { onBack?: () => void }) {
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState<string>('All');
  const [expanded, setExpanded] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return TERMS.filter(t =>
      (cat === 'All' || t.category === cat) &&
      (t.term.toLowerCase().includes(q) || t.definition.toLowerCase().includes(q))
    );
  }, [search, cat]);

  const catColor: Record<string, string> = {
    Basics: 'var(--color-ledger-green)',
    Technical: 'var(--color-brass)',
    Fundamental: '#60a5fa',
    'Market Data': '#a78bfa',
    Derivatives: '#f87171',
    Corporate: '#fb923c',
  };

  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] font-sans antialiased">
      {/* Header */}
      <header className="border-b border-[var(--color-rule)] py-4 px-6 sm:px-8 sticky top-0 bg-[var(--color-paper)]/95 backdrop-blur-sm z-40">
        <div className="max-w-5xl mx-auto flex items-center gap-4 flex-wrap">
          {onBack && (
            <button onClick={onBack} className="flex items-center gap-1.5 text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-bold font-tape transition-colors">
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          )}
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[var(--color-brass)]" />
            <h1 className="font-display text-lg font-bold">Stock Market Glossary</h1>
          </div>
          <span className="text-[10px] text-[var(--color-ink-soft)] font-tape">{TERMS.length} terms</span>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 sm:px-8 py-10 space-y-8">
        {/* Intro */}
        <div className="space-y-1">
          <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed max-w-2xl">
            A comprehensive reference for Indian equity market concepts — from basic investing terms to advanced technical and fundamental analysis. Built for investors at every level.
          </p>
        </div>

        {/* Search + Filter */}
        <div className="space-y-4">
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-ink-soft)]" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search terms…"
              className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-raised)] text-sm text-[var(--color-ink)] placeholder-[var(--color-ink-soft)] outline-none focus:border-[var(--color-brass)] transition-colors"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map(c => (
              <button
                key={c}
                onClick={() => setCat(c)}
                className="text-[10px] font-bold font-tape px-3 py-1.5 rounded-full border transition-all"
                style={{
                  borderColor: cat === c ? (catColor[c] || 'var(--color-ink)') : 'var(--color-rule)',
                  background: cat === c ? (catColor[c] ? catColor[c] + '22' : 'var(--color-paper-raised)') : 'transparent',
                  color: cat === c ? (catColor[c] || 'var(--color-ink)') : 'var(--color-ink-soft)',
                }}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* Terms */}
        <div className="space-y-2">
          {filtered.length === 0 && (
            <p className="text-sm text-[var(--color-ink-soft)] py-8 text-center">No terms found for "{search}"</p>
          )}
          {filtered.map(t => (
            <div
              key={t.term}
              className="border border-[var(--color-rule)] rounded-xl overflow-hidden"
              style={{ background: 'var(--color-paper-raised)' }}
            >
              <button
                onClick={() => setExpanded(expanded === t.term ? null : t.term)}
                className="w-full text-left px-5 py-4 flex items-center gap-3 hover:bg-[var(--color-paper)] transition-colors"
              >
                <div className="flex-1 flex items-center gap-3 flex-wrap">
                  <span className="font-display font-bold text-sm text-[var(--color-ink)]">{t.term}</span>
                  <span
                    className="text-[9px] font-bold font-tape px-2 py-0.5 rounded-full"
                    style={{
                      background: (catColor[t.category] || '#888') + '1a',
                      color: catColor[t.category] || '#888',
                      border: `1px solid ${catColor[t.category] || '#888'}33`,
                    }}
                  >
                    {t.category}
                  </span>
                </div>
                {expanded === t.term
                  ? <ChevronDown className="w-4 h-4 text-[var(--color-ink-soft)] flex-shrink-0" />
                  : <ChevronRight className="w-4 h-4 text-[var(--color-ink-soft)] flex-shrink-0" />
                }
              </button>
              {expanded === t.term && (
                <div className="px-5 pb-5 space-y-3 border-t border-[var(--color-rule)]">
                  <p className="text-xs text-[var(--color-ink-soft)] leading-relaxed pt-4">{t.definition}</p>
                  {t.example && (
                    <div className="bg-[var(--color-brass-soft)] border border-[var(--color-brass)]/20 rounded-lg p-3">
                      <p className="text-[10px] font-bold font-tape text-[var(--color-brass)] mb-1">EXAMPLE</p>
                      <p className="text-xs text-[var(--color-ink-soft)] leading-relaxed">{t.example}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="border-t border-[var(--color-rule)] pt-8">
          <p className="text-[10px] text-[var(--color-ink-soft)] font-tape text-center">
            Definitions are for educational purposes only. Not financial advice. Consult a SEBI-registered adviser before investing.
          </p>
        </div>
      </main>
    </div>
  );
}