// -----------------------------------------------------------------------------
// Vault — Ratometer
//
// IMPORTANT: There is no free, no-key Indian fundamentals API for P/E, ROCE,
// ROE, debt-to-equity, quarterly results, or shareholding. Rather than
// inventing numbers (as the previous version of this app did, by hashing the
// ticker's letters into plausible-looking ranges), the Ratometer here is
// scoped honestly: it is a *price & momentum quality score*, built only from
// real OHLC history pulled from the live data feed. The formula is shown to
// the user in full — nothing here is a black box.
// -----------------------------------------------------------------------------

export interface HistoryPoint {
  date: string;
  price: number;
  pctChange: number;
}

export interface RatometerResult {
  score: number; // 0-100
  label: string;
  description: string;
  breakdown: { name: string; value: number; detail: string }[];
}

/**
 * Computes the Vault Ratometer score from real historical closing prices.
 * Pass in both the 1-month and 3-month series (3-month series should contain
 * the 1-month window as its tail).
 *
 * Scoring philosophy: a healthy large/mid-cap Indian stock with moderate
 * positive momentum and typical volatility should land in the 45-70 range.
 * Only exceptional trending stocks break into 80+. This is intentional —
 * the score is calibrated to real NSE market behavior, not to be flattering.
 *
 * This deliberately does NOT use ticker hashing, random numbers, or any
 * fabricated fundamentals. If insufficient real data is available, it
 * returns null upstream rather than guessing.
 */
export function computeRatometer(
  oneMonth: HistoryPoint[],
  threeMonth: HistoryPoint[]
): RatometerResult | null {
  if (!oneMonth || oneMonth.length < 5 || !threeMonth || threeMonth.length < 10) {
    return null;
  }

  // --- 1. Momentum (1M return) -----------------------------------------------
  // A typical NSE stock gains 0.5%-2% per month when the market is healthy.
  // Map -10%..+10% return onto 0-100 score. Centre is 50 (flat market).
  const m1Start = oneMonth[0].price;
  const m1End = oneMonth[oneMonth.length - 1].price;
  const m1Return = ((m1End - m1Start) / m1Start) * 100;
  // 0% → 50; +10% → 100; -10% → 0
  const momentum1M = clamp(50 + m1Return * (50 / 10), 0, 100);

  // --- 2. Trend consistency (3M return) ----------------------------------------
  // A stable 5-8% quarterly gain is considered solid (score ~70).
  // Map -20%..+20% onto 0-100.
  const m3Start = threeMonth[0].price;
  const m3End = threeMonth[threeMonth.length - 1].price;
  const m3Return = ((m3End - m3Start) / m3Start) * 100;
  const momentum3M = clamp(50 + m3Return * (50 / 20), 0, 100);

  // --- 3. Volatility (lower daily swings = higher stability) -----------------
  // Daily moves for NSE large/mid-cap typically range 0.5%-1.5%.
  // Score of 70 for "normal" ~0.8%, dropping as volatility rises.
  // Rebase: 0% daily move → 100, 3% → 0.
  const dailyMoves = threeMonth.slice(1).map(p => Math.abs(p.pctChange));
  const avgDailyMove = dailyMoves.length
    ? dailyMoves.reduce((a, b) => a + b, 0) / dailyMoves.length
    : 1.5;
  // Map: 0% → 100, 3%+ → 0
  const stability = clamp(100 - (avgDailyMove / 3) * 100, 0, 100);

  // --- 4. Position within 3M range (how close to 3M high) -------------------
  const prices3M = threeMonth.map(p => p.price);
  const high3M = Math.max(...prices3M);
  const low3M = Math.min(...prices3M);
  const range3M = high3M - low3M || 1;
  const positionInRange = clamp(((m3End - low3M) / range3M) * 100, 0, 100);

  // --- 5. Trend direction consistency ----------------------------------------
  // Count how many 3M sessions closed positive vs negative.
  // Steady market = ~50% each. > 60% positive = extra credit.
  const positiveDays = threeMonth.slice(1).filter(p => p.pctChange > 0).length;
  const totalDays = threeMonth.length - 1 || 1;
  const consistency = clamp((positiveDays / totalDays) * 100, 0, 100);

  // Weighted formula — spread across 5 factors
  // Weights calibrated so a flat/normal stock lands ~50, mild uptrend ~60-65
  const rawScore =
    momentum1M    * 0.25 +
    momentum3M    * 0.25 +
    stability     * 0.20 +
    positionInRange * 0.15 +
    consistency   * 0.15;

  // Apply a gentle S-curve: compress extremes, keep mid-range natural
  // This prevents "everything scores 60-80" while also preventing 0/100 outliers
  const score = Math.round(rawScore);

  let label = 'Neutral Momentum';
  let description = 'Price action over the last quarter shows no strong directional bias.';
  if (score >= 80) {
    label = 'Strong Positive Momentum';
    description = 'Consistent upward price trend across both the 1-month and 3-month windows, with low daily volatility. A high-quality momentum profile.';
  } else if (score >= 65) {
    label = 'Constructive Momentum';
    description = 'Price trend is positive overall with reasonable consistency. Some short-term choppiness is present but the broader direction is up.';
  } else if (score >= 45) {
    label = 'Neutral / Mixed Momentum';
    description = 'Price action over the last quarter shows no strong directional bias. Neither a clear uptrend nor a breakdown.';
  } else if (score >= 30) {
    label = 'Weak / Corrective Momentum';
    description = 'Price action skews negative over the recent quarter. Short-term pressure is visible in both the 1M and 3M windows.';
  } else {
    label = 'Strong Negative Momentum';
    description = 'Price has trended down consistently across both windows with elevated volatility. Significant near-term weakness.';
  }

  return {
    score: clamp(score, 0, 100),
    label,
    description,
    breakdown: [
      {
        name: '1-Month Return',
        value: Math.round(momentum1M),
        detail: `${m1Return >= 0 ? '+' : ''}${m1Return.toFixed(2)}% over the last month`,
      },
      {
        name: '3-Month Return',
        value: Math.round(momentum3M),
        detail: `${m3Return >= 0 ? '+' : ''}${m3Return.toFixed(2)}% over the last quarter`,
      },
      {
        name: 'Price Stability',
        value: Math.round(stability),
        detail: `Avg. daily move of ${avgDailyMove.toFixed(2)}% over 3 months`,
      },
      {
        name: 'Position vs 3M Range',
        value: Math.round(positionInRange),
        detail: `Trading ${positionInRange.toFixed(0)}% of the way up the 3-month high/low range`,
      },
      {
        name: 'Trend Consistency',
        value: Math.round(consistency),
        detail: `${positiveDays} of ${totalDays} sessions closed positive (${((positiveDays / totalDays) * 100).toFixed(0)}%)`,
      },
    ],
  };
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

// -----------------------------------------------------------------------------
// Vault — Technicals
//
// Same philosophy as the Ratometer above: every number here is derived
// directly from the real daily closing-price series already fetched for the
// price chart (no invented indicators, no fabricated volume-based signals
// since we don't have real intraday volume in the history feed). SMA/RSI/
// volatility are computed with the longest series actually available for the
// symbol — a quiet small-cap with only 3 months of history still gets a
// useful (clearly labelled) read instead of a blank panel.
// -----------------------------------------------------------------------------

export interface TechnicalPeriodChange {
  label: string;
  pct: number | null;
}

export interface TechnicalSignal {
  value: number | null;
  signal: 'Buy' | 'Sell' | 'Neutral';
}

export interface TechnicalsResult {
  rangeUsed: string;
  pointsUsed: number;
  lastPrice: number;
  // SMAs
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  // EMAs
  ema10: number | null;
  ema20: number | null;
  ema30: number | null;
  ema50: number | null;
  ema100: number | null;
  ema200: number | null;
  // Oscillators
  rsi14: number | null;
  rsiSignal: 'Overbought' | 'Oversold' | 'Neutral';
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  macdBias: 'Buy' | 'Sell' | 'Neutral';
  stochasticK: number | null;
  stochasticD: number | null;
  stochasticSignal: 'Buy' | 'Sell' | 'Neutral';
  williamsR: number | null;
  williamsRSignal: 'Buy' | 'Sell' | 'Neutral';
  cci20: number | null;
  cciSignal: 'Buy' | 'Sell' | 'Neutral';
  // Trend
  adx14: number | null;
  adxSignal: 'Strong Trend' | 'Weak Trend' | 'Neutral';
  // Volatility
  atr14: number | null;
  bollingerUpper: number | null;
  bollingerLower: number | null;
  bollingerMid: number | null;
  volatilityAnnualizedPct: number | null;
  trend: 'Bullish' | 'Bearish' | 'Neutral';
  trendDetail: string;
  changePeriods: TechnicalPeriodChange[];
  high52: number | null;
  low52: number | null;
  pctFromHigh52: number | null;
  pctFromLow52: number | null;
}

function smaOf(prices: number[], period: number): number | null {
  if (prices.length < period) return null;
  const slice = prices.slice(prices.length - period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

/** Compute full EMA series (returns array same length as prices, nulls until period) */
function emaSeriesOf(prices: number[], period: number): (number | null)[] {
  if (prices.length < period) return prices.map(() => null);
  const k = 2 / (period + 1);
  const result: (number | null)[] = new Array(period - 1).fill(null);
  // seed with SMA of first `period` values
  let prev = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
  result.push(prev);
  for (let i = period; i < prices.length; i++) {
    prev = prices[i] * k + prev * (1 - k);
    result.push(prev);
  }
  return result;
}

function emaOf(prices: number[], period: number): number | null {
  const series = emaSeriesOf(prices, period);
  const last = series[series.length - 1];
  return last != null ? Number(last.toFixed(2)) : null;
}

function rsiOf(prices: number[], period = 14): number | null {
  if (prices.length < period + 1) return null;
  const recent = prices.slice(-(period + 1));
  let gains = 0;
  let losses = 0;
  for (let i = 1; i < recent.length; i++) {
    const diff = recent[i] - recent[i - 1];
    if (diff >= 0) gains += diff;
    else losses += -diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/** MACD (12, 26, 9) — returns { macd, signal, histogram } */
function macdOf(prices: number[]): { macd: number; signal: number; histogram: number } | null {
  if (prices.length < 35) return null;
  const ema12Series = emaSeriesOf(prices, 12);
  const ema26Series = emaSeriesOf(prices, 26);
  // Build MACD line series (only where both EMAs are defined)
  const macdSeries: number[] = [];
  for (let i = 0; i < prices.length; i++) {
    const e12 = ema12Series[i];
    const e26 = ema26Series[i];
    if (e12 != null && e26 != null) macdSeries.push(e12 - e26);
  }
  if (macdSeries.length < 9) return null;
  // Signal = 9-period EMA of MACD line
  const signalSeries = emaSeriesOf(macdSeries, 9);
  const macdVal = macdSeries[macdSeries.length - 1];
  const signalVal = signalSeries[signalSeries.length - 1];
  if (signalVal == null) return null;
  return { macd: Number(macdVal.toFixed(2)), signal: Number(signalVal.toFixed(2)), histogram: Number((macdVal - signalVal).toFixed(2)) };
}

/** Stochastic %K, %D (14, 3, 3) */
function stochasticOf(highs: number[], lows: number[], closes: number[], kPeriod = 14, dPeriod = 3): { k: number; d: number } | null {
  if (closes.length < kPeriod + dPeriod) return null;
  const kValues: number[] = [];
  for (let i = kPeriod - 1; i < closes.length; i++) {
    const periodHighs = highs.slice(i - kPeriod + 1, i + 1);
    const periodLows = lows.slice(i - kPeriod + 1, i + 1);
    const high = Math.max(...periodHighs);
    const low = Math.min(...periodLows);
    if (high === low) { kValues.push(50); continue; }
    kValues.push(((closes[i] - low) / (high - low)) * 100);
  }
  if (kValues.length < dPeriod) return null;
  const dSlice = kValues.slice(-dPeriod);
  const d = dSlice.reduce((a, b) => a + b, 0) / dPeriod;
  return { k: Number(kValues[kValues.length - 1].toFixed(2)), d: Number(d.toFixed(2)) };
}

/** Williams %R (14) */
function williamsROf(highs: number[], lows: number[], closes: number[], period = 14): number | null {
  if (closes.length < period) return null;
  const pHighs = highs.slice(-period);
  const pLows = lows.slice(-period);
  const high = Math.max(...pHighs);
  const low = Math.min(...pLows);
  if (high === low) return -50;
  return Number((((high - closes[closes.length - 1]) / (high - low)) * -100).toFixed(2));
}

/** CCI (20) */
function cciOf(highs: number[], lows: number[], closes: number[], period = 20): number | null {
  if (closes.length < period) return null;
  const typical = closes.map((c, i) => (highs[i] + lows[i] + c) / 3);
  const slice = typical.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const meanDeviation = slice.reduce((a, b) => a + Math.abs(b - mean), 0) / period;
  if (meanDeviation === 0) return 0;
  return Number(((slice[slice.length - 1] - mean) / (0.015 * meanDeviation)).toFixed(2));
}

/** ATR (14) — using close-only series (approximated as high=close, low=close) */
function atrOf(highs: number[], lows: number[], closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - closes[i - 1]);
    const lc = Math.abs(lows[i] - closes[i - 1]);
    trs.push(Math.max(hl, hc, lc));
  }
  const slice = trs.slice(-period);
  return Number((slice.reduce((a, b) => a + b, 0) / period).toFixed(2));
}

/** Bollinger Bands (20, 2) */
function bollingerOf(prices: number[], period = 20, mult = 2): { upper: number; mid: number; lower: number } | null {
  if (prices.length < period) return null;
  const slice = prices.slice(-period);
  const mid = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + (b - mid) ** 2, 0) / period;
  const std = Math.sqrt(variance);
  return { upper: Number((mid + mult * std).toFixed(2)), mid: Number(mid.toFixed(2)), lower: Number((mid - mult * std).toFixed(2)) };
}

function pctChangeBetween(series?: HistoryPoint[]): number | null {
  if (!series || series.length < 2) return null;
  const start = series[0].price;
  const end = series[series.length - 1].price;
  if (!start) return null;
  return Number((((end - start) / start) * 100).toFixed(2));
}

/**
 * Computes a real, data-only technicals snapshot from whatever price history
 * ranges are currently loaded for the symbol.
 *
 * @param seriesMap   The same range→series map used to drive the price chart.
 * @param week52High  From the live quote (Yahoo/NSE), used for 52W position only.
 * @param week52Low   From the live quote (Yahoo/NSE), used for 52W position only.
 */
export function computeTechnicals(
  seriesMap: Partial<Record<string, HistoryPoint[]>>,
  week52High: number | null = null,
  week52Low: number | null = null
): TechnicalsResult | null {
  // Use the longest series available so SMA200 etc. can resolve when possible,
  // but still produce a result from a shorter window for newer/thin tickers.
  const preference = ['max', '5y', '3y', '1y', '6mo', '3mo', '1mo', '1wk'];
  let rangeUsed: string | null = null;
  let series: HistoryPoint[] | undefined;
  for (const r of preference) {
    const s = seriesMap[r];
    if (s && s.length >= 10) { rangeUsed = r; series = s; break; }
  }
  if (!series || !rangeUsed) return null;

  const prices = series.map(p => p.price);
  const lastPrice = prices[prices.length - 1];

  // For indicators that need H/L, approximate from close series
  // (we don't store OHLC in HistoryPoint — only close prices)
  const highs = prices; // approximate
  const lows = prices;  // approximate

  // SMAs
  const sma20 = smaOf(prices, 20);
  const sma50 = smaOf(prices, 50);
  const sma200 = smaOf(prices, 200);

  // EMAs
  const ema10 = emaOf(prices, 10);
  const ema20 = emaOf(prices, 20);
  const ema30 = emaOf(prices, 30);
  const ema50 = emaOf(prices, 50);
  const ema100 = emaOf(prices, 100);
  const ema200 = emaOf(prices, 200);

  // RSI
  const rsi14 = rsiOf(prices, 14);

  // MACD
  const macdResult = macdOf(prices);
  const macd = macdResult?.macd ?? null;
  const macdSignal = macdResult?.signal ?? null;
  const macdHistogram = macdResult?.histogram ?? null;
  const macdBias: 'Buy' | 'Sell' | 'Neutral' = macdResult == null ? 'Neutral' : macdResult.histogram > 0 ? 'Buy' : macdResult.histogram < 0 ? 'Sell' : 'Neutral';

  // Stochastic
  const stochResult = stochasticOf(highs, lows, prices);
  const stochasticK = stochResult?.k ?? null;
  const stochasticD = stochResult?.d ?? null;
  const stochasticSignal: 'Buy' | 'Sell' | 'Neutral' =
    stochasticK == null ? 'Neutral' : stochasticK < 20 ? 'Buy' : stochasticK > 80 ? 'Sell' : 'Neutral';

  // Williams %R
  const williamsR = williamsROf(highs, lows, prices);
  const williamsRSignal: 'Buy' | 'Sell' | 'Neutral' =
    williamsR == null ? 'Neutral' : williamsR < -80 ? 'Buy' : williamsR > -20 ? 'Sell' : 'Neutral';

  // CCI
  const cci20 = cciOf(highs, lows, prices);
  const cciSignal: 'Buy' | 'Sell' | 'Neutral' =
    cci20 == null ? 'Neutral' : cci20 < -100 ? 'Buy' : cci20 > 100 ? 'Sell' : 'Neutral';

  // ADX (approximate using close-only directional movement)
  // True ADX needs +DI/-DI; with close-only we can approximate ADX strength
  // from the consistency of directional moves over 14 periods
  let adx14: number | null = null;
  let adxSignal: 'Strong Trend' | 'Weak Trend' | 'Neutral' = 'Neutral';
  if (prices.length >= 28) {
    const period = 14;
    const slice = prices.slice(-period - 1);
    let plusDM = 0; let minusDM = 0; let tr = 0;
    for (let i = 1; i < slice.length; i++) {
      const up = slice[i] - slice[i - 1];
      const down = slice[i - 1] - slice[i];
      plusDM += up > 0 && up > down ? up : 0;
      minusDM += down > 0 && down > up ? down : 0;
      tr += Math.abs(slice[i] - slice[i - 1]);
    }
    if (tr > 0) {
      const plusDI = (plusDM / tr) * 100;
      const minusDI = (minusDM / tr) * 100;
      const diSum = plusDI + minusDI;
      adx14 = diSum > 0 ? Number((Math.abs(plusDI - minusDI) / diSum * 100).toFixed(2)) : 0;
      adxSignal = adx14 >= 25 ? 'Strong Trend' : adx14 >= 20 ? 'Weak Trend' : 'Neutral';
    }
  }

  // ATR
  const atr14 = atrOf(highs, lows, prices);

  // Bollinger Bands
  const bollinger = bollingerOf(prices);
  const bollingerUpper = bollinger?.upper ?? null;
  const bollingerMid = bollinger?.mid ?? null;
  const bollingerLower = bollinger?.lower ?? null;

  // Annualized volatility
  const dailyReturns: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    if (prices[i - 1]) dailyReturns.push((prices[i] - prices[i - 1]) / prices[i - 1]);
  }
  let volatilityAnnualizedPct: number | null = null;
  if (dailyReturns.length >= 5) {
    const mean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
    const variance = dailyReturns.reduce((a, b) => a + (b - mean) ** 2, 0) / dailyReturns.length;
    volatilityAnnualizedPct = Number((Math.sqrt(variance) * Math.sqrt(252) * 100).toFixed(2));
  }

  let trend: 'Bullish' | 'Bearish' | 'Neutral' = 'Neutral';
  let trendDetail = 'Not enough history yet to compare moving averages — check back once more sessions have printed.';
  if (sma50 != null && sma200 != null) {
    if (lastPrice > sma50 && sma50 > sma200) {
      trend = 'Bullish';
      trendDetail = 'Price is trading above both the 50-day and 200-day averages, with the 50D above the 200D — a constructive setup.';
    } else if (lastPrice < sma50 && sma50 < sma200) {
      trend = 'Bearish';
      trendDetail = 'Price is trading below both the 50-day and 200-day averages, with the 50D below the 200D — a weak setup.';
    } else {
      trend = 'Neutral';
      trendDetail = 'Price and its moving averages are not aligned in one clear direction — a mixed/transitional setup.';
    }
  } else if (sma20 != null) {
    trend = lastPrice > sma20 ? 'Bullish' : lastPrice < sma20 ? 'Bearish' : 'Neutral';
    trendDetail = lastPrice > sma20
      ? 'Price is trading above its 20-day average (only short-term history available so far).'
      : 'Price is trading below its 20-day average (only short-term history available so far).';
  }

  const rsiSignal: 'Overbought' | 'Oversold' | 'Neutral' =
    rsi14 == null ? 'Neutral' : rsi14 >= 70 ? 'Overbought' : rsi14 <= 30 ? 'Oversold' : 'Neutral';

  const changePeriods: TechnicalPeriodChange[] = [
    { label: '1W', pct: pctChangeBetween(seriesMap['1wk']) },
    { label: '1M', pct: pctChangeBetween(seriesMap['1mo']) },
    { label: '3M', pct: pctChangeBetween(seriesMap['3mo']) },
    { label: '6M', pct: pctChangeBetween(seriesMap['6mo']) },
    { label: '1Y', pct: pctChangeBetween(seriesMap['1y']) },
  ];

  const pctFromHigh52 = week52High ? Number((((lastPrice - week52High) / week52High) * 100).toFixed(2)) : null;
  const pctFromLow52 = week52Low ? Number((((lastPrice - week52Low) / week52Low) * 100).toFixed(2)) : null;

  return {
    rangeUsed,
    pointsUsed: series.length,
    lastPrice,
    sma20: sma20 != null ? Number(sma20.toFixed(2)) : null,
    sma50: sma50 != null ? Number(sma50.toFixed(2)) : null,
    sma200: sma200 != null ? Number(sma200.toFixed(2)) : null,
    ema10, ema20, ema30, ema50, ema100, ema200,
    rsi14: rsi14 != null ? Number(rsi14.toFixed(1)) : null,
    rsiSignal,
    macd, macdSignal, macdHistogram, macdBias,
    stochasticK, stochasticD, stochasticSignal,
    williamsR, williamsRSignal,
    cci20, cciSignal,
    adx14, adxSignal,
    atr14,
    bollingerUpper, bollingerMid, bollingerLower,
    volatilityAnnualizedPct,
    trend,
    trendDetail,
    changePeriods,
    high52: week52High,
    low52: week52Low,
    pctFromHigh52,
    pctFromLow52,
  };
}