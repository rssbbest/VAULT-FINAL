import React, { useState } from 'react';
import { BookOpen, ArrowLeft, Clock, ChevronRight, Tag, ArrowUpRight } from 'lucide-react';

/**
 * LearningHub — Market School
 * ─────────────────────────────────────────────────────────────────
 * Original educational content — the strongest signal for AdSense
 * approval on a finance site. Each article is ~500 words of
 * original, well-written content specific to Indian markets.
 *
 * Add as a new tab in the logged-in dashboard, and link from the
 * landing page nav and footer. Route via hash #learn.
 */

interface Article {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  readTime: number;
  level: 'Beginner' | 'Intermediate' | 'Advanced';
  content: string; // markdown-lite
}

const ARTICLES: Article[] = [
  {
    id: 'how-to-read-candlestick',
    title: 'How to Read a Candlestick Chart',
    subtitle: "The single most useful skill for any Indian stock trader",
    category: 'Technical Analysis',
    readTime: 5,
    level: 'Beginner',
    content: `## What Is a Candlestick?

A candlestick is a visual representation of price movement over a specific time period — it could be 1 minute, 15 minutes, 1 hour, or 1 day. Each candle tells you four things: the **Opening price**, the **Closing price**, the **Highest price**, and the **Lowest price** during that period.

The rectangular body of the candle shows the range between open and close. The thin lines extending above and below (called "wicks" or "shadows") show the high and low extremes.

**Green (or white) candle:** Closing price is higher than opening price — buyers won this period.
**Red (or black) candle:** Closing price is lower than opening price — sellers won this period.

## Why Indian Traders Love Candlesticks

Candlestick charts were invented in Japan in the 18th century by rice traders. They became the dominant charting method in Indian markets because they visually convey more information than simple line charts, and they enable pattern recognition at a glance.

On NSE, most traders use 15-minute candlestick charts for intraday trading and daily charts for swing trading.

## The 5 Patterns Every Indian Trader Should Know

**1. Doji**
When opening and closing prices are nearly identical, you get a small or non-existent body with visible wicks. A Doji signals indecision — neither buyers nor sellers are winning. After a strong trend, a Doji often precedes a reversal.

**2. Hammer**
A small body at the top of a candle with a long lower wick (at least 2× the body length). Appears after a downtrend. Signals that sellers pushed prices low but buyers rejected the lows and pushed back up. A bullish reversal signal.

**3. Shooting Star**
The opposite of a hammer — small body at the bottom with a long upper wick. Appears after an uptrend. Sellers rejected the highs. A bearish reversal signal.

**4. Bullish Engulfing**
A two-candle pattern: a red candle followed by a green candle whose body completely "engulfs" the red candle. Signals a strong shift from selling to buying pressure. One of the most reliable reversal patterns.

**5. Marubozu**
A candle with no wicks at all — pure body. A green Marubozu means buyers dominated the entire session with no rejection. A red Marubozu means sellers were in complete control. Strong directional signal.

## How to Use This on Vault

In Vault's Screener, when you view a stock's price chart, look at the last 3–5 daily candles. Are they green with increasing size? That's accumulation. A Doji after a long uptrend? Be cautious. Use VaultGPT to ask "What does the candlestick pattern on this stock suggest?" and it will interpret the pattern in the context of live data.

**Key takeaway:** Candlesticks show the psychology of buyers and sellers. Once you can read them, every price chart tells a story.`,
  },
  {
    id: 'understanding-fii-dii',
    title: 'FII vs DII: Who Moves Indian Markets',
    subtitle: 'How to track institutional money flows and what they mean for your trades',
    category: 'Market Data',
    readTime: 6,
    level: 'Beginner',
    content: `## Who Are FIIs and DIIs?

Every day, two powerful forces shape Indian stock prices — Foreign Institutional Investors (FIIs) and Domestic Institutional Investors (DIIs). Understanding their behaviour is as important as any technical indicator.

**FIIs** are foreign entities — hedge funds, pension funds, sovereign wealth funds, and mutual funds from outside India — registered with SEBI to invest in Indian markets. When foreign money flows in, it tends to push markets up. When it flows out, markets fall.

**DIIs** are Indian institutions — domestic mutual funds, insurance companies like LIC, banks, and pension funds. They receive constant inflows from Indian savers (through SIPs, insurance premiums, PF contributions) and deploy this money in equity markets.

## Why It Matters

FIIs control a significant portion of the Indian market's free float. When they decide to sell — often due to global factors like US interest rate changes, dollar strength, or geopolitical events — the impact is immediate and visible. The Nifty has historically shown a near-90% correlation with net FII flows on monthly timescales.

DIIs have become increasingly powerful counterforces. As SIP investments in India have grown to over ₹20,000 crore per month, DIIs can absorb significant FII selling and cushion market falls. In 2022, when FIIs sold over ₹2.8 lakh crore, DIIs bought nearly ₹2.5 lakh crore — preventing a market crash.

## How to Read the Numbers

NSE publishes FII/DII data daily after market hours. You see three numbers for each: **Buy**, **Sell**, and **Net**.

- **Net positive FII** (buying > selling): Bullish signal. Foreign money is entering India.
- **Net negative FII** (selling > buying): Bearish signal. Could be global risk-off or India-specific concerns.
- **High DII buying during FII selling**: Means domestic investors are absorbing the selling. Often a support signal.

## Practical Application

On Vault's Markets tab, the FII/DII data shows today's figures alongside the last 5 days of history. A simple strategy:

- If FIIs are net buyers for 3+ consecutive days and the market is still range-bound, it often precedes a breakout.
- If FIIs sell heavily but Nifty holds support, DIIs are stepping in — the support level becomes more meaningful.
- Sustained FII outflows for 2+ weeks often coincide with broader weakness.

## What FII Buying Actually Signals

FIIs have global alternatives — US equities, European markets, Chinese stocks, commodities. When they choose India, it signals they see better risk-adjusted returns here than elsewhere. This macro conviction is a bullish backdrop for individual stocks, especially large-cap Nifty 50 constituents which FIIs prefer.

**Use VaultGPT:** Ask "What do today's FII/DII numbers suggest for the market?" and Vault will interpret the live data in context.`,
  },
  {
    id: 'support-resistance-trading',
    title: 'How to Trade Support and Resistance',
    subtitle: 'The foundation of price action trading — finding levels that actually work',
    category: 'Technical Analysis',
    readTime: 7,
    level: 'Intermediate',
    content: `## What Are Support and Resistance?

Support and resistance are price levels where stocks repeatedly pause, reverse, or consolidate. They are not magic numbers — they are the collective memory of market participants.

**Support** is a price level where buying interest historically emerges. When a stock falls to this level, buyers who remember it as "cheap" step in, creating demand that stops the fall.

**Resistance** is a price level where selling pressure historically emerges. Traders who bought at lower prices and are now in profit sell at this level, creating supply that stops the rise.

The more times a level has been tested and held, the stronger it becomes. Three or more touches to the same level make it a "key level" worth watching.

## How Levels Form

**Previous highs and lows:** The most common and reliable levels. A stock that hit ₹500 three months ago and fell will often find resistance at ₹500 when it returns there.

**Round numbers:** ₹100, ₹500, ₹1,000, ₹5,000 — psychologically significant prices where large orders cluster.

**52-week highs and lows:** Major levels where institutional positioning changes.

**Gap fills:** Gaps on daily charts (where price jumped overnight) act as magnets — prices tend to "fill" them eventually.

## Support Becomes Resistance (and Vice Versa)

One of the most powerful concepts in technical analysis: when a support level breaks, it typically becomes new resistance. When resistance breaks, it becomes new support.

If Infosys was supported at ₹1,500 for months, then breaks below it decisively, ₹1,500 becomes resistance. Sellers who bought near support and are now at a loss will sell when price returns to their break-even — creating the resistance.

## Practical Framework for Indian Markets

**Step 1:** On a daily chart, identify 2–3 recent swing lows (potential support) and 2–3 recent swing highs (potential resistance) in the last 6 months.

**Step 2:** Add the 52-week high and low as automatic levels to watch.

**Step 3:** Note round numbers near the current price.

**Step 4:** When price approaches a level, look for confirmation: Does volume increase as price touches the level? Do you see a reversal candlestick pattern (Hammer, Doji, Engulfing)?

**Step 5:** For swing trades, buy near support with a stop-loss just below it. Target the next resistance level for profit booking.

## How Vault Calculates S/R

Vault's VaultGPT calculates support and resistance levels from 6 months of price history for every stock in your watchlist and screener. It identifies local price clusters using a mathematical clustering algorithm — finding levels where price has reversed multiple times — and presents the nearest 3 support and 3 resistance levels to current price.

Ask VaultGPT: "What are the key support and resistance levels for [stock]?" and it will give you the calculated levels with the current price context.

**Risk reminder:** No support or resistance level holds forever. Always use stop-losses.`,
  },
  {
    id: 'rsi-explained',
    title: 'RSI Explained: Reading Overbought and Oversold Signals',
    subtitle: 'The most-used momentum indicator in Indian trading — how to use it correctly',
    category: 'Technical Analysis',
    readTime: 5,
    level: 'Intermediate',
    content: `## What is RSI?

The Relative Strength Index (RSI) is a momentum oscillator developed by J. Welles Wilder in 1978. It measures the speed and magnitude of recent price changes to identify overbought or oversold conditions.

RSI ranges from 0 to 100. Traditionally: **above 70 = overbought**, **below 30 = oversold**. But these thresholds are a starting point, not a rule.

## How RSI Is Calculated

RSI(14) looks at the last 14 days' price changes. It compares the average gain on up days to the average loss on down days. When recent gains dominate, RSI rises. When recent losses dominate, RSI falls.

Formula: RSI = 100 – (100 / (1 + RS)), where RS = Average Gain / Average Loss over 14 periods.

## The Biggest Mistake Traders Make

Most beginners treat RSI above 70 as an automatic sell signal. This is wrong — and costly.

In a strong bull trend, RSI can stay above 70 for weeks. Selling just because RSI is "overbought" during an uptrend means selling too early. The correct interpretation is context-dependent.

**In a trending market:** RSI above 70 is normal and healthy. Look for RSI to stay above 40-50 as support during pullbacks in uptrends.

**In a ranging market:** RSI above 70 is a genuine sell signal; below 30 is a buy signal.

## What Actually Works: RSI Divergence

The most powerful RSI signal is **divergence** — when price and RSI move in opposite directions.

**Bearish Divergence:** Price makes a higher high, but RSI makes a lower high. This means momentum is weakening even as price rises — often precedes a reversal.

**Bullish Divergence:** Price makes a lower low, but RSI makes a higher low. Momentum is recovering even as price falls — often precedes a bounce.

## RSI on Indian Markets

In volatile Indian mid and small cap stocks, RSI oscillates more sharply. In large caps like Reliance or HDFC Bank, RSI moves more slowly due to liquidity. Adjust your interpretation accordingly.

For Bank Nifty (highly volatile), RSI crosses of 60 in an uptrend and 40 in a downtrend are more useful than the standard 70/30 thresholds.

## Using RSI on Vault

Vault's screener shows RSI(14) for every stock with a signal label (Overbought, Neutral, Oversold). VaultGPT interprets RSI in context — it won't just say "RSI is 72, sell" — it considers the trend, volume, and price action together.

A good prompt: "Is the RSI signal for [stock] meaningful given the current trend?"`,
  },
  {
    id: 'how-to-analyse-bank-stock',
    title: 'How to Analyse a Bank Stock',
    subtitle: 'NIM, GNPA, CASA, PCR — the metrics that actually matter for Indian banking stocks',
    category: 'Fundamental Analysis',
    readTime: 8,
    level: 'Advanced',
    content: `## Why Bank Stocks Are Different

Banks cannot be valued the same way as regular companies. Standard metrics like P/E and EV/EBITDA don't apply cleanly because banks borrow money (deposits) to lend money (loans) — their "inventory" is money itself. You need bank-specific metrics.

Indian banking stocks — HDFC Bank, ICICI Bank, SBI, Kotak, Axis — make up over 30% of the Nifty 50 and Bank Nifty. Understanding how to analyse them is essential.

## NIM — Net Interest Margin

The most important profitability metric for banks. NIM = (Interest Income – Interest Expense) / Average Earning Assets.

Simply put: the difference between what a bank earns on loans and what it pays on deposits. A higher NIM = more profitable lending.

**Benchmark:** Indian private banks typically have NIM of 3.5–4.5%. PSU banks are lower (2.5–3.5%). A falling NIM is a warning sign.

## GNPA and NNPA — The Asset Quality Problem

GNPA (Gross Non-Performing Assets) is the percentage of loans where borrowers have not paid for 90+ days. NNPA (Net NPA) accounts for provisions (money set aside for expected losses).

**GNPA below 3%:** Healthy for private banks. **Above 5%:** Concern. PSU banks have historically had higher NPAs due to infrastructure and government-directed lending.

Watch for: Rising GNPA over consecutive quarters signals asset quality deterioration — a major red flag. Check if management is addressing it through recoveries or just covering with provisions.

## CASA Ratio — Cheap Deposits

Current Account Savings Account (CASA) ratio = CASA deposits / Total deposits.

CASA deposits are either zero-interest (current accounts) or very low interest (savings accounts). A high CASA ratio means the bank has cheaper funding, which improves NIM.

**Benchmark:** CASA above 40% is strong. HDFC Bank maintained 45–48% CASA historically — a key competitive advantage. Kotak Mahindra Bank built its model on high CASA.

## Credit Growth

Are loans growing? At what rate? Healthy credit growth (15–20% YoY for private banks) suggests demand and execution. But rapid credit growth without corresponding asset quality improvement is dangerous — it may be masking bad loans with new ones.

## Return on Assets (ROA) and Return on Equity (ROE)

For banks: **ROA above 1.5%** is strong. **ROE above 15%** is strong. These are the clearest profitability benchmarks. HDFC Bank consistently delivered ROA of 1.8–2% and ROE of 16–18% before its HDFC merger.

## Capital Adequacy Ratio (CAR)

Regulated by RBI — banks must maintain minimum CAR (typically 11.5% under Basel III). A bank with CAR well above minimum (15%+) has a strong buffer for loan growth without needing to raise capital.

## Practical Checklist for Analysing a Bank Stock

When looking at a bank in Vault's Screener, ask VaultGPT:
1. "What is the NIM trend for [bank] over the last 4 quarters?"
2. "Is the GNPA improving or deteriorating?"
3. "What is the CASA ratio and credit growth rate?"
4. "How does ROA compare to sector peers?"

A bank with: NIM above 4%, GNPA below 3% and improving, CASA above 40%, credit growth 15–20%, ROA above 1.5% is a fundamentally strong franchise worth tracking.`,
  },
];

const LEVEL_COLOR: Record<string, string> = {
  Beginner: '#34d399',
  Intermediate: '#f59e0b',
  Advanced: '#f87171',
};

const CAT_COLOR: Record<string, string> = {
  'Technical Analysis': 'var(--color-brass)',
  'Market Data': '#818cf8',
  'Fundamental Analysis': '#60a5fa',
};

function ArticleView({ article, onBack }: { article: Article; onBack: () => void }) {
  const lines = article.content.split('\n');
  const nodes: React.ReactNode[] = [];

  const inline = (s: string) =>
    s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  lines.forEach((line, i) => {
    if (line.startsWith('## ')) {
      nodes.push(<h2 key={i} style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 800, margin: '24px 0 8px', color: 'var(--color-ink)' }}>{line.replace('## ', '')}</h2>);
    } else if (line.startsWith('**') && line.endsWith('**')) {
      nodes.push(<p key={i} style={{ fontWeight: 700, fontSize: 13, color: 'var(--color-ink)', margin: '12px 0 4px' }}>{line.replace(/\*\*/g, '')}</p>);
    } else if (line.trim() === '') {
      nodes.push(<div key={i} style={{ height: 8 }} />);
    } else {
      nodes.push(<p key={i} style={{ fontSize: 13, color: 'var(--color-ink-soft)', lineHeight: 1.7, margin: '2px 0' }} dangerouslySetInnerHTML={{ __html: inline(line) }} />);
    }
  });

  return (
    <div style={{ maxWidth: 720, margin: '0 auto', padding: '32px 16px' }}>
      <button onClick={onBack} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--color-ink-soft)', background: 'none', border: 'none', cursor: 'pointer', marginBottom: 24, padding: 0 }}>
        <ArrowLeft style={{ width: 13, height: 13 }} /> Back to Learning Hub
      </button>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <span style={{ fontSize: 10, fontWeight: 700, fontFamily: 'var(--font-mono)', padding: '3px 8px', borderRadius: 20, background: (CAT_COLOR[article.category] || '#888') + '1a', color: CAT_COLOR[article.category] || '#888', border: `1px solid ${CAT_COLOR[article.category] || '#888'}33` }}>{article.category}</span>
        <span style={{ fontSize: 10, fontWeight: 700, fontFamily: 'var(--font-mono)', padding: '3px 8px', borderRadius: 20, background: LEVEL_COLOR[article.level] + '1a', color: LEVEL_COLOR[article.level], border: `1px solid ${LEVEL_COLOR[article.level]}33` }}>{article.level}</span>
        <span style={{ fontSize: 10, color: 'var(--color-ink-soft)', fontFamily: 'var(--font-mono)', display: 'flex', alignItems: 'center', gap: 4 }}><Clock style={{ width: 10, height: 10 }} />{article.readTime} min read</span>
      </div>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 800, lineHeight: 1.2, marginBottom: 8 }}>{article.title}</h1>
      <p style={{ fontSize: 14, color: 'var(--color-ink-soft)', marginBottom: 32, lineHeight: 1.5 }}>{article.subtitle}</p>
      <div style={{ borderTop: '1px solid var(--color-rule)', paddingTop: 28 }}>{nodes}</div>
      <div style={{ borderTop: '1px solid var(--color-rule)', marginTop: 40, paddingTop: 20 }}>
        <p style={{ fontSize: 10, color: 'var(--color-ink-soft)', fontFamily: 'var(--font-mono)', textAlign: 'center' }}>
          For educational purposes only. Not financial advice. Not SEBI registered.
        </p>
      </div>
    </div>
  );
}

export default function LearningHub({ onBack }: { onBack?: () => void }) {
  const [selected, setSelected] = useState<Article | null>(null);
  const [filter, setFilter] = useState<string>('All');

  if (selected) return (
    <div style={{ minHeight: '100vh', background: 'var(--color-paper)', color: 'var(--color-ink)' }}>
      <header style={{ borderBottom: '1px solid var(--color-rule)', padding: '12px 24px', position: 'sticky', top: 0, background: 'var(--color-paper)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <BookOpen style={{ width: 16, height: 16, color: 'var(--color-brass)' }} />
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>Market School</span>
        </div>
      </header>
      <ArticleView article={selected} onBack={() => setSelected(null)} />
    </div>
  );

  const categories = ['All', ...Array.from(new Set(ARTICLES.map(a => a.category)))];
  const filtered = filter === 'All' ? ARTICLES : ARTICLES.filter(a => a.category === filter);

  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-paper)', color: 'var(--color-ink)' }}>
      <header style={{ borderBottom: '1px solid var(--color-rule)', padding: '12px 24px', position: 'sticky', top: 0, background: 'var(--color-paper)', zIndex: 40, display: 'flex', alignItems: 'center', gap: 10 }}>
        {onBack && (
          <button onClick={onBack} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700, color: 'var(--color-ink-soft)', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'var(--font-mono)' }}>
            <ArrowLeft style={{ width: 13, height: 13 }} /> Back
          </button>
        )}
        <BookOpen style={{ width: 16, height: 16, color: 'var(--color-brass)' }} />
        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>Market School</span>
        <span style={{ fontSize: 10, color: 'var(--color-ink-soft)', fontFamily: 'var(--font-mono)' }}>{ARTICLES.length} guides</span>
      </header>

      <main style={{ maxWidth: 960, margin: '0 auto', padding: '32px 16px' }}>
        <div style={{ marginBottom: 32 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 800, marginBottom: 8 }}>Learn Indian Markets</h2>
          <p style={{ fontSize: 13, color: 'var(--color-ink-soft)', lineHeight: 1.6, maxWidth: 560 }}>
            Practical, no-fluff guides written specifically for Indian equity investors. From reading your first candlestick to analysing bank stock NPAs.
          </p>
        </div>

        {/* Category filter */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 24 }}>
          {categories.map(c => (
            <button key={c} onClick={() => setFilter(c)}
              style={{ fontSize: 10, fontWeight: 700, fontFamily: 'var(--font-mono)', padding: '5px 12px', borderRadius: 20, border: '1px solid', cursor: 'pointer', transition: 'all .15s',
                borderColor: filter === c ? 'var(--color-brass)' : 'var(--color-rule)',
                background: filter === c ? 'var(--color-brass-soft)' : 'transparent',
                color: filter === c ? 'var(--color-brass)' : 'var(--color-ink-soft)',
              }}>
              {c}
            </button>
          ))}
        </div>

        {/* Articles grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
          {filtered.map(article => (
            <button key={article.id} onClick={() => setSelected(article)}
              style={{ textAlign: 'left', background: 'var(--color-paper-raised)', border: '1px solid var(--color-rule)', borderRadius: 16, padding: '20px', cursor: 'pointer', transition: 'all .15s', display: 'flex', flexDirection: 'column', gap: 10 }}
              onMouseEnter={e => { const b = e.currentTarget; b.style.borderColor = 'var(--color-brass)'; b.style.transform = 'translateY(-2px)'; b.style.boxShadow = '0 8px 24px rgba(184,147,42,.1)'; }}
              onMouseLeave={e => { const b = e.currentTarget; b.style.borderColor = 'var(--color-rule)'; b.style.transform = 'translateY(0)'; b.style.boxShadow = 'none'; }}
            >
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 9, fontWeight: 700, fontFamily: 'var(--font-mono)', padding: '2px 7px', borderRadius: 20, background: (CAT_COLOR[article.category] || '#888') + '1a', color: CAT_COLOR[article.category] || '#888' }}>{article.category}</span>
                <span style={{ fontSize: 9, fontWeight: 700, fontFamily: 'var(--font-mono)', padding: '2px 7px', borderRadius: 20, background: LEVEL_COLOR[article.level] + '1a', color: LEVEL_COLOR[article.level] }}>{article.level}</span>
              </div>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, lineHeight: 1.3, color: 'var(--color-ink)', margin: 0 }}>{article.title}</h3>
              <p style={{ fontSize: 11, color: 'var(--color-ink-soft)', lineHeight: 1.5, margin: 0, flex: 1 }}>{article.subtitle}</p>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
                <span style={{ fontSize: 10, color: 'var(--color-ink-soft)', fontFamily: 'var(--font-mono)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Clock style={{ width: 10, height: 10 }} />{article.readTime} min
                </span>
                <ChevronRight style={{ width: 14, height: 14, color: 'var(--color-ink-soft)' }} />
              </div>
            </button>
          ))}
        </div>

        <div style={{ marginTop: 40, padding: '24px', background: 'var(--color-paper-raised)', border: '1px solid var(--color-rule)', borderRadius: 16, textAlign: 'center' }}>
          <p style={{ fontSize: 12, color: 'var(--color-ink-soft)', lineHeight: 1.6 }}>
            More articles coming soon — Options basics, IPO analysis, Nifty 50 deep dive, and more.
            <br />All content is written for educational purposes only. Not financial advice.
          </p>
        </div>
      </main>
    </div>
  );
}
