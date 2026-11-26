import type {
  Candle,
  DataClassificationStatus,
  HtfContext,
  MarketScenario,
  RsiDivergenceSignal,
  StructureEvent,
  SupportResistanceLevels,
  TechnicalIndicators,
  TimeframeGroup,
  TimeframeKey,
  VolumeProfileSummary,
} from './types';

export interface TimeframeMetadata {
  key: TimeframeKey;
  label: string;
  shortLabel: string;
  group: TimeframeGroup;
  groupLabel: string;
  minutes: number;
  stepMs: number;
  barsPer24h: number;
  coinbaseGranularity: number;
  coinbaseResampleFactor: number;
  defaultConsensusDelta: number;
  defaultRrFloor: number;
  maxAtrPct: number;
  slAtrMult: number;
  trailingAtrMult: number;
  recommendedStyle: string;
}

export const TIMEFRAME_KEYS: TimeframeKey[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];

export const TIMEFRAME_META: Record<TimeframeKey, TimeframeMetadata> = {
  '1m': {
    key: '1m',
    label: '1 Phút (1m)',
    shortLabel: '1M',
    group: 'MINUTE',
    groupLabel: 'Khung Phút',
    minutes: 1,
    stepMs: 60_000,
    barsPer24h: 1440,
    coinbaseGranularity: 60,
    coinbaseResampleFactor: 1,
    defaultConsensusDelta: 4,
    defaultRrFloor: 2.15,
    maxAtrPct: 1.8,
    slAtrMult: 1.45,
    trailingAtrMult: 1.15,
    recommendedStyle: 'Scalping tốc độ cao · lọc nhiễu M5/H1 & trailing ATR chặt',
  },
  '5m': {
    key: '5m',
    label: '5 Phút (5m)',
    shortLabel: '5M',
    group: 'MINUTE',
    groupLabel: 'Khung Phút',
    minutes: 5,
    stepMs: 300_000,
    barsPer24h: 288,
    coinbaseGranularity: 300,
    coinbaseResampleFactor: 1,
    defaultConsensusDelta: 2,
    defaultRrFloor: 2.1,
    maxAtrPct: 2.4,
    slAtrMult: 1.5,
    trailingAtrMult: 1.25,
    recommendedStyle: 'Scalping cấu trúc · đồng bộ M5 với xu hướng H1/H4',
  },
  '15m': {
    key: '15m',
    label: '15 Phút (15m)',
    shortLabel: '15M',
    group: 'MINUTE',
    groupLabel: 'Khung Phút',
    minutes: 15,
    stepMs: 900_000,
    barsPer24h: 96,
    coinbaseGranularity: 900,
    coinbaseResampleFactor: 1,
    defaultConsensusDelta: 0,
    defaultRrFloor: 2.0,
    maxAtrPct: 3.2,
    slAtrMult: 1.55,
    trailingAtrMult: 1.35,
    recommendedStyle: 'Intraday chuẩn quỹ · cân bằng SMC & đa khung H1/H4',
  },
  '30m': {
    key: '30m',
    label: '30 Phút (30m)',
    shortLabel: '30M',
    group: 'MINUTE',
    groupLabel: 'Khung Phút',
    minutes: 30,
    stepMs: 1_800_000,
    barsPer24h: 48,
    coinbaseGranularity: 900,
    coinbaseResampleFactor: 2,
    defaultConsensusDelta: 0,
    defaultRrFloor: 2.05,
    maxAtrPct: 3.5,
    slAtrMult: 1.6,
    trailingAtrMult: 1.4,
    recommendedStyle: 'Intraday lọc nhiễu · xác nhận cấu trúc H1/H4 rõ nét',
  },
  '1h': {
    key: '1h',
    label: '1 Giờ (1h)',
    shortLabel: '1H',
    group: 'HOUR',
    groupLabel: 'Khung Giờ',
    minutes: 60,
    stepMs: 3_600_000,
    barsPer24h: 24,
    coinbaseGranularity: 3600,
    coinbaseResampleFactor: 1,
    defaultConsensusDelta: -1,
    defaultRrFloor: 2.2,
    maxAtrPct: 4.2,
    slAtrMult: 1.65,
    trailingAtrMult: 1.45,
    recommendedStyle: 'Swing Intraday · neo xu hướng H4/D1 & biên độ TP rộng',
  },
  '4h': {
    key: '4h',
    label: '4 Giờ (4h)',
    shortLabel: '4H',
    group: 'HOUR',
    groupLabel: 'Khung Giờ',
    minutes: 240,
    stepMs: 14_400_000,
    barsPer24h: 6,
    coinbaseGranularity: 3600,
    coinbaseResampleFactor: 4,
    defaultConsensusDelta: -2,
    defaultRrFloor: 2.35,
    maxAtrPct: 5.0,
    slAtrMult: 1.75,
    trailingAtrMult: 1.55,
    recommendedStyle: 'Swing Vị thế lớn · đồng thuận D1 & tối ưu giữ sóng dài',
  },
  '1d': {
    key: '1d',
    label: '1 Ngày (1d)',
    shortLabel: '1D',
    group: 'DAY',
    groupLabel: 'Khung Ngày',
    minutes: 1440,
    stepMs: 86_400_000,
    barsPer24h: 1,
    coinbaseGranularity: 86400,
    coinbaseResampleFactor: 1,
    defaultConsensusDelta: -2,
    defaultRrFloor: 2.5,
    maxAtrPct: 6.5,
    slAtrMult: 1.85,
    trailingAtrMult: 1.7,
    recommendedStyle: 'Macro Position · giao dịch theo cấu trúc Ngày D1 & EMA200',
  },
};

export function getTimeframeMeta(tf?: TimeframeKey): TimeframeMetadata {
  if (tf && tf in TIMEFRAME_META) {
    return TIMEFRAME_META[tf];
  }
  return TIMEFRAME_META['15m'];
}

function finiteOr(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

export interface SanitizeResult {
  candles: Candle[];
  duplicatesRemoved: number;
  invalidRemoved: number;
  gapsDetected: number;
}

/**
 * Sanitizes OHLCV candles: removes NaN/Infinity/<=0 prices, fixes inverted high/low bounds,
 * sorts ascending by time, deduplicates identical timestamps (keeping latest), and counts gaps.
 */
export function sanitizeCandles(
  rawCandles: Candle[],
  expectedStepMs = 15 * 60 * 1000,
): SanitizeResult {
  if (!Array.isArray(rawCandles) || rawCandles.length === 0) {
    return { candles: [], duplicatesRemoved: 0, invalidRemoved: 0, gapsDetected: 0 };
  }

  let invalidRemoved = 0;
  const byTime = new Map<number, Candle>();
  let duplicatesRemoved = 0;

  for (const c of rawCandles) {
    if (!c || typeof c !== 'object') {
      invalidRemoved++;
      continue;
    }
    const time = Number(c.time);
    const open = Number(c.open);
    const high = Number(c.high);
    const low = Number(c.low);
    const close = Number(c.close);
    const volume = Number(c.volume);

    if (
      !Number.isFinite(time) ||
      time <= 0 ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(volume) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0 ||
      volume < 0
    ) {
      invalidRemoved++;
      continue;
    }

    const normalizedHigh = Math.max(high, open, close, low);
    const normalizedLow = Math.min(low, open, close, high);

    if (byTime.has(time)) {
      duplicatesRemoved++;
    }
    byTime.set(time, {
      time,
      open,
      high: normalizedHigh,
      low: normalizedLow,
      close,
      volume,
      isClosed: c.isClosed ?? true,
    });
  }

  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);

  let gapsDetected = 0;
  if (expectedStepMs > 0) {
    for (let i = 1; i < sorted.length; i++) {
      const delta = sorted[i].time - sorted[i - 1].time;
      if (delta > expectedStepMs * 1.6) {
        gapsDetected++;
      }
    }
  }

  return {
    candles: sorted,
    duplicatesRemoved,
    invalidRemoved,
    gapsDetected,
  };
}

export function computeSMA(values: number[], period: number): number {
  if (!Array.isArray(values) || values.length === 0 || period <= 0) return 0;
  const slice = values.slice(-Math.min(period, values.length));
  if (slice.length === 0) return 0;
  const sum = slice.reduce((acc, v) => acc + finiteOr(v, 0), 0);
  return finiteOr(sum / slice.length, 0);
}

/**
 * Standard SMA-seeded Exponential Moving Average:
 * When values.length >= period, EMA[period - 1] = SMA(values[0..period-1]),
 * then EMA[i] = close[i] * k + EMA[i - 1] * (1 - k) for i >= period.
 */
export function computeEMASeries(values: number[], period: number): number[] {
  if (!Array.isArray(values) || values.length === 0) return [];
  const safePeriod = Math.max(1, Math.floor(period));
  const k = 2 / (safePeriod + 1);

  if (values.length < safePeriod) {
    const running: number[] = [];
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += finiteOr(values[i], running[i - 1] ?? 0);
      running.push(sum / (i + 1));
    }
    return running;
  }

  const result = new Array<number>(values.length);
  let seedSum = 0;
  for (let i = 0; i < safePeriod; i++) {
    seedSum += finiteOr(values[i], 0);
    result[i] = seedSum / (i + 1);
  }
  result[safePeriod - 1] = seedSum / safePeriod;

  for (let i = safePeriod; i < values.length; i++) {
    const val = finiteOr(values[i], result[i - 1]);
    result[i] = val * k + result[i - 1] * (1 - k);
  }
  return result;
}

export function computeEMA(values: number[], period: number): number {
  const series = computeEMASeries(values, period);
  return series.length > 0 ? finiteOr(series[series.length - 1], 0) : 0;
}

export function computeRSI(closes: number[], period = 14): number {
  if (!Array.isArray(closes) || closes.length < period + 1) return 50;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = finiteOr(closes[i]) - finiteOr(closes[i - 1]);
    if (diff >= 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = finiteOr(closes[i]) - finiteOr(closes[i - 1]);
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgGain === 0 && avgLoss === 0) return 50;
  if (avgLoss === 0) return 100;
  if (avgGain === 0) return 0;
  const rs = avgGain / avgLoss;
  return finiteOr(100 - 100 / (1 + rs), 50);
}

export function computeMACD(closes: number[]): {
  macdLine: number;
  macdSignal: number;
  macdHistogram: number;
  warmupValid: boolean;
} {
  if (!Array.isArray(closes) || closes.length < 35) {
    return { macdLine: 0, macdSignal: 0, macdHistogram: 0, warmupValid: false };
  }
  const ema12 = computeEMASeries(closes, 12);
  const ema26 = computeEMASeries(closes, 26);
  const validMacdTail = closes.slice(25).map((_, idx) => ema12[25 + idx] - ema26[25 + idx]);
  const signalSeries = computeEMASeries(validMacdTail, 9);
  const macdLine = finiteOr(validMacdTail[validMacdTail.length - 1], 0);
  const macdSignal = finiteOr(signalSeries[signalSeries.length - 1], 0);
  return {
    macdLine,
    macdSignal,
    macdHistogram: finiteOr(macdLine - macdSignal, 0),
    warmupValid: true,
  };
}

export function computeATR(candles: Candle[], period = 14): number {
  if (!Array.isArray(candles) || candles.length < 2) return 0;
  const trueRanges: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prevClose),
      Math.abs(curr.low - prevClose),
    );
    if (Number.isFinite(tr) && tr >= 0) {
      trueRanges.push(tr);
    }
  }
  if (trueRanges.length === 0) return 0;
  if (trueRanges.length <= period) {
    return finiteOr(trueRanges.reduce((a, b) => a + b, 0) / trueRanges.length, 0);
  }
  // Wilder smoothed ATR
  let atr = trueRanges.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trueRanges.length; i++) {
    atr = (atr * (period - 1) + trueRanges[i]) / period;
  }
  return finiteOr(atr, 0);
}

export function computeADX(
  candles: Candle[],
  period = 14,
): { adx14: number; plusDi14: number; minusDi14: number } {
  if (!Array.isArray(candles) || candles.length < period * 2) {
    return { adx14: 15, plusDi14: 20, minusDi14: 20 };
  }

  const trList: number[] = [];
  const plusDmList: number[] = [];
  const minusDmList: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close),
    );
    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    trList.push(tr);
    plusDmList.push(plusDm);
    minusDmList.push(minusDm);
  }

  let smoothTr = trList.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothPlusDm = plusDmList.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinusDm = minusDmList.slice(0, period).reduce((a, b) => a + b, 0);

  const dxValues: number[] = [];
  let lastPlusDi = 20;
  let lastMinusDi = 20;

  for (let i = period; i < trList.length; i++) {
    smoothTr = smoothTr - smoothTr / period + trList[i];
    smoothPlusDm = smoothPlusDm - smoothPlusDm / period + plusDmList[i];
    smoothMinusDm = smoothMinusDm - smoothMinusDm / period + minusDmList[i];

    const plusDi = smoothTr > 0 ? (smoothPlusDm / smoothTr) * 100 : 0;
    const minusDi = smoothTr > 0 ? (smoothMinusDm / smoothTr) * 100 : 0;
    lastPlusDi = plusDi;
    lastMinusDi = minusDi;
    const diSum = plusDi + minusDi;
    const dx = diSum > 0 ? (Math.abs(plusDi - minusDi) / diSum) * 100 : 0;
    dxValues.push(dx);
  }

  if (dxValues.length === 0) {
    return { adx14: 15, plusDi14: 20, minusDi14: 20 };
  }

  const initLen = Math.min(period, dxValues.length);
  let adx = dxValues.slice(0, initLen).reduce((a, b) => a + b, 0) / initLen;
  for (let i = initLen; i < dxValues.length; i++) {
    adx = (adx * (period - 1) + dxValues[i]) / period;
  }

  return {
    adx14: Number(finiteOr(adx, 15).toFixed(2)),
    plusDi14: Number(finiteOr(lastPlusDi, 20).toFixed(2)),
    minusDi14: Number(finiteOr(lastMinusDi, 20).toFixed(2)),
  };
}

export function computeBollingerBands(
  closes: number[],
  period = 20,
  mult = 2,
): {
  upper: number;
  middle: number;
  lower: number;
  bandwidth: number;
} {
  const slice = closes.slice(-period);
  if (slice.length === 0) {
    return { upper: 0, middle: 0, lower: 0, bandwidth: 0 };
  }
  const middle = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance = slice.reduce((acc, v) => acc + Math.pow(v - middle, 2), 0) / slice.length;
  const stdDev = Math.sqrt(variance);
  const upper = middle + mult * stdDev;
  const lower = middle - mult * stdDev;
  const bandwidth = middle > 0 ? (upper - lower) / middle : 0;
  return {
    upper: finiteOr(upper, middle),
    middle: finiteOr(middle, 0),
    lower: finiteOr(lower, middle),
    bandwidth: finiteOr(bandwidth, 0),
  };
}

export function computeVWAP(candles: Candle[], lookback = 24): number {
  const slice = candles.slice(-lookback);
  let pvSum = 0;
  let volSum = 0;
  for (const c of slice) {
    const typical = (c.high + c.low + c.close) / 3;
    pvSum += typical * c.volume;
    volSum += c.volume;
  }
  return volSum > 0 ? finiteOr(pvSum / volSum) : finiteOr(slice[slice.length - 1]?.close, 0);
}

export function computeOBV(
  candles: Candle[],
  slopeLookback = 10,
): { obv: number; obvSlope: number } {
  if (!Array.isArray(candles) || candles.length === 0) {
    return { obv: 0, obvSlope: 0 };
  }
  const series: number[] = [0];
  let running = 0;
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1].close;
    const curr = candles[i].close;
    if (curr > prev) running += candles[i].volume;
    else if (curr < prev) running -= candles[i].volume;
    series.push(running);
  }
  const lookIdx = Math.max(0, series.length - 1 - slopeLookback);
  const slope = (series[series.length - 1] - series[lookIdx]) / Math.max(1, series.length - 1 - lookIdx);
  return {
    obv: Number(finiteOr(running, 0).toFixed(2)),
    obvSlope: Number(finiteOr(slope, 0).toFixed(2)),
  };
}

export function computeVolumeProfile(
  candles: Candle[],
  lookbackBars = 72,
  binsCount = 24,
): VolumeProfileSummary {
  const slice = candles.slice(-lookbackBars);
  if (slice.length === 0) {
    return { poc: 0, vah: 0, val: 0, lookbackBars: 0 };
  }
  const minLow = Math.min(...slice.map((c) => c.low));
  const maxHigh = Math.max(...slice.map((c) => c.high));
  const range = maxHigh - minLow;
  if (range <= 0) {
    const p = slice[slice.length - 1].close;
    return { poc: p, vah: p, val: p, lookbackBars: slice.length };
  }

  const bins = new Array<number>(binsCount).fill(0);
  const binSize = range / binsCount;

  for (const c of slice) {
    const typical = (c.high + c.low + c.close) / 3;
    const idx = Math.min(binsCount - 1, Math.max(0, Math.floor((typical - minLow) / binSize)));
    bins[idx] += c.volume;
  }

  let pocIdx = 0;
  for (let i = 1; i < binsCount; i++) {
    if (bins[i] > bins[pocIdx]) pocIdx = i;
  }

  const totalVol = bins.reduce((a, b) => a + b, 0);
  const targetVol = totalVol * 0.7;
  let accumVol = bins[pocIdx];
  let lowIdx = pocIdx;
  let highIdx = pocIdx;

  while (accumVol < targetVol && (lowIdx > 0 || highIdx < binsCount - 1)) {
    const nextLow = lowIdx > 0 ? bins[lowIdx - 1] : -1;
    const nextHigh = highIdx < binsCount - 1 ? bins[highIdx + 1] : -1;
    if (nextHigh >= nextLow && highIdx < binsCount - 1) {
      highIdx++;
      accumVol += Math.max(0, bins[highIdx]);
    } else if (lowIdx > 0) {
      lowIdx--;
      accumVol += Math.max(0, bins[lowIdx]);
    } else {
      break;
    }
  }

  return {
    poc: Number((minLow + (pocIdx + 0.5) * binSize).toFixed(2)),
    val: Number((minLow + lowIdx * binSize).toFixed(2)),
    vah: Number((minLow + (highIdx + 1) * binSize).toFixed(2)),
    lookbackBars: slice.length,
  };
}

export function computeSupportResistance(candles: Candle[], lookback = 60): SupportResistanceLevels {
  const slice = candles.slice(-lookback);
  if (slice.length < 5) {
    const last = candles[candles.length - 1]?.close ?? 0;
    return {
      nearestSupport: last * 0.99,
      nearestResistance: last * 1.01,
      supports: [],
      resistances: [],
    };
  }

  const lastPrice = slice[slice.length - 1].close;
  const pivotHighs: number[] = [];
  const pivotLows: number[] = [];

  for (let i = 2; i < slice.length - 2; i++) {
    const c = slice[i];
    if (
      c.high > slice[i - 1].high &&
      c.high > slice[i - 2].high &&
      c.high >= slice[i + 1].high &&
      c.high >= slice[i + 2].high
    ) {
      pivotHighs.push(Number(c.high.toFixed(2)));
    }
    if (
      c.low < slice[i - 1].low &&
      c.low < slice[i - 2].low &&
      c.low <= slice[i + 1].low &&
      c.low <= slice[i + 2].low
    ) {
      pivotLows.push(Number(c.low.toFixed(2)));
    }
  }

  const supports = pivotLows
    .filter((p) => p <= lastPrice)
    .sort((a, b) => b - a)
    .slice(0, 3);
  const resistances = pivotHighs
    .filter((p) => p >= lastPrice)
    .sort((a, b) => a - b)
    .slice(0, 3);

  const fallbackSupport = Number(Math.min(...slice.map((c) => c.low)).toFixed(2));
  const fallbackResistance = Number(Math.max(...slice.map((c) => c.high)).toFixed(2));

  return {
    nearestSupport: supports[0] ?? fallbackSupport,
    nearestResistance: resistances[0] ?? fallbackResistance,
    supports,
    resistances,
  };
}

/**
 * Structural Swing Break of Structure (BOS) & Change of Character (CHoCH).
 */
export function computeMarketStructure(
  candles: Candle[],
  ema21: number,
): { structureBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL'; structureEvent: StructureEvent } {
  if (candles.length < 24) {
    return { structureBias: 'NEUTRAL', structureEvent: 'NONE' };
  }

  const anchor24 = candles.slice(-24, -12);
  const prior12 = candles.slice(-12, -4);
  const recent4 = candles.slice(-4);
  const last = candles[candles.length - 1];

  const anchorHigh = Math.max(...anchor24.map((c) => c.high));
  const anchorLow = Math.min(...anchor24.map((c) => c.low));
  const priorHigh = Math.max(...prior12.map((c) => c.high));
  const priorLow = Math.min(...prior12.map((c) => c.low));
  const recentHigh = Math.max(...recent4.map((c) => c.high));
  const recentLow = Math.min(...recent4.map((c) => c.low));

  const priorTrendBear = priorHigh < anchorHigh && priorLow < anchorLow;
  const priorTrendBull = priorHigh > anchorHigh && priorLow > anchorLow;

  if (last.close > priorHigh) {
    if (priorTrendBear) {
      return { structureBias: 'BULLISH', structureEvent: 'CHOCH_BULL' };
    }
    return { structureBias: 'BULLISH', structureEvent: 'BOS_BULL' };
  }

  if (last.close < priorLow) {
    if (priorTrendBull) {
      return { structureBias: 'BEARISH', structureEvent: 'CHOCH_BEAR' };
    }
    return { structureBias: 'BEARISH', structureEvent: 'BOS_BEAR' };
  }

  if (recentHigh > priorHigh && recentLow > priorLow && last.close > ema21) {
    return { structureBias: 'BULLISH', structureEvent: 'BOS_BULL' };
  }
  if (recentLow < priorLow && recentHigh < priorHigh && last.close < ema21) {
    return { structureBias: 'BEARISH', structureEvent: 'BOS_BEAR' };
  }

  return { structureBias: 'NEUTRAL', structureEvent: 'NONE' };
}

function scoreResampledCloses(
  closes: number[],
  fastPeriod: number,
  slowPeriod: number,
  minLen: number,
): 'LONG' | 'SHORT' | 'NEUTRAL' {
  if (closes.length < minLen) return 'NEUTRAL';
  const last = closes[closes.length - 1] ?? 0;
  const emaFast = computeEMA(closes, fastPeriod);
  const emaSlow = computeEMA(closes, slowPeriod);
  const rsi = computeRSI(closes, Math.min(14, Math.max(6, closes.length - 2)));
  if (last > emaFast && emaFast > emaSlow && rsi >= 50) return 'LONG';
  if (last < emaFast && emaFast < emaSlow && rsi <= 50) return 'SHORT';
  return 'NEUTRAL';
}

function resampleBlockCloses(closed: Candle[], blockSize: number): number[] {
  const out: number[] = [];
  for (let i = blockSize - 1; i < closed.length; i += blockSize) {
    out.push(closed[i].close);
  }
  return out;
}

/**
 * Computes resampled HTF bias strictly from CLOSED bars (never partial remainder candles),
 * adapting resampling block factors to the active chart timeframe.
 */
function computeResampledHtfBias(
  candles: Candle[],
  timeframe: TimeframeKey = '15m',
): {
  h1Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  h4Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  d1Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  m5Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  source: 'RESAMPLED_M15' | 'INSUFFICIENT';
} {
  const closed = candles.filter((c) => c.isClosed !== false);
  const closes = closed.map((c) => c.close);
  if (closed.length < 30) {
    return {
      h1Bias: 'NEUTRAL',
      h4Bias: 'NEUTRAL',
      d1Bias: 'NEUTRAL',
      m5Bias: 'NEUTRAL',
      source: 'INSUFFICIENT',
    };
  }

  let m5Bias: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  let h1Bias: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  let h4Bias: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  let d1Bias: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  let sufficient = false;

  if (timeframe === '1m') {
    const m5Closes = resampleBlockCloses(closed, 5);
    m5Bias = scoreResampledCloses(m5Closes, 9, 21, 21);
    const h1Closes = resampleBlockCloses(closed, 60);
    h1Bias = h1Closes.length >= 12 ? scoreResampledCloses(h1Closes, 5, 12, 12) : scoreResampledCloses(m5Closes, 12, 26, 26);
    sufficient = m5Closes.length >= 21;
  } else if (timeframe === '5m') {
    m5Bias = scoreResampledCloses(closes, 9, 21, 30);
    const h1Closes = resampleBlockCloses(closed, 12);
    h1Bias = scoreResampledCloses(h1Closes, 6, 14, 12);
    sufficient = h1Closes.length >= 10;
  } else if (timeframe === '15m') {
    if (closed.length >= 48) {
      const h1Closes = resampleBlockCloses(closed, 4);
      h1Bias = scoreResampledCloses(h1Closes, 9, 21, 21);
      const h4Closes = resampleBlockCloses(closed, 16);
      if (h4Closes.length >= 12) {
        const lastH4 = h4Closes[h4Closes.length - 1] ?? 0;
        const h4Ema5 = computeEMA(h4Closes, 5);
        const h4Ema12 = computeEMA(h4Closes, 12);
        if (lastH4 > h4Ema5 && h4Ema5 > h4Ema12) h4Bias = 'LONG';
        else if (lastH4 < h4Ema5 && h4Ema5 < h4Ema12) h4Bias = 'SHORT';
      }
      sufficient = h1Closes.length >= 21 && h4Closes.length >= 12;
    }
  } else if (timeframe === '30m') {
    const h1Closes = resampleBlockCloses(closed, 2);
    h1Bias = scoreResampledCloses(h1Closes, 9, 21, 21);
    const h4Closes = resampleBlockCloses(closed, 8);
    h4Bias = scoreResampledCloses(h4Closes, 6, 14, 12);
    sufficient = h1Closes.length >= 21 && h4Closes.length >= 12;
  } else if (timeframe === '1h') {
    h1Bias = scoreResampledCloses(closes, 9, 21, 30);
    const h4Closes = resampleBlockCloses(closed, 4);
    h4Bias = scoreResampledCloses(h4Closes, 7, 16, 16);
    const d1Closes = resampleBlockCloses(closed, 24);
    if (d1Closes.length >= 8) {
      d1Bias = scoreResampledCloses(d1Closes, 4, 8, 8);
    }
    sufficient = h4Closes.length >= 16;
  } else if (timeframe === '4h') {
    h4Bias = scoreResampledCloses(closes, 9, 21, 30);
    const d1Closes = resampleBlockCloses(closed, 6);
    d1Bias = scoreResampledCloses(d1Closes, 6, 14, 14);
    h1Bias = h4Bias;
    sufficient = d1Closes.length >= 14;
  } else {
    // '1d'
    d1Bias = scoreResampledCloses(closes, 10, 30, 30);
    h4Bias = d1Bias;
    sufficient = closed.length >= 30;
  }

  return {
    h1Bias,
    h4Bias,
    d1Bias,
    m5Bias,
    source: sufficient ? 'RESAMPLED_M15' : 'INSUFFICIENT',
  };
}

/**
 * Kaufman Efficiency Ratio (0..1):
 * |close[n] - close[n-period]| / sum(|close[i] - close[i-1]|).
 * Near 1 = clean directional trend; near 0 = choppy whipsaw range.
 */
export function computeEfficiencyRatio(closes: number[], period = 10): number {
  if (!Array.isArray(closes) || closes.length < period + 1 || period <= 0) return 0.5;
  const start = closes.length - period - 1;
  const netChange = Math.abs(finiteOr(closes[closes.length - 1]) - finiteOr(closes[start]));
  let pathLength = 0;
  for (let i = start + 1; i < closes.length; i++) {
    pathLength += Math.abs(finiteOr(closes[i]) - finiteOr(closes[i - 1]));
  }
  if (pathLength <= 0) return 0;
  return Number(Math.max(0, Math.min(1, netChange / pathLength)).toFixed(3));
}

/**
 * Standard statistical Z-Score of the latest close relative to trailing N-bar mean & std dev.
 */
export function computePriceZScore(closes: number[], period = 20): number {
  if (!Array.isArray(closes) || closes.length < 5) return 0;
  const slice = closes.slice(-Math.min(period, closes.length));
  const mean = slice.reduce((acc, v) => acc + finiteOr(v, 0), 0) / slice.length;
  const variance =
    slice.reduce((acc, v) => acc + Math.pow(finiteOr(v, mean) - mean, 2), 0) / slice.length;
  const std = Math.sqrt(variance);
  if (std <= mean * 0.0001) return 0;
  const last = finiteOr(closes[closes.length - 1], mean);
  return Number(Math.max(-5, Math.min(5, (last - mean) / std)).toFixed(2));
}

/**
 * Causal percentile rank (0..100) of current Bollinger Bandwidth within a trailing lookback window.
 */
export function computeBBPercentile(
  closes: number[],
  period = 20,
  mult = 2,
  lookback = 40,
): number {
  if (!Array.isArray(closes) || closes.length < period + 2) return 50;
  const widths: number[] = [];
  const startIdx = Math.max(period, closes.length - lookback);
  for (let idx = startIdx; idx <= closes.length; idx++) {
    const window = closes.slice(idx - period, idx);
    const mean = window.reduce((a, b) => a + finiteOr(b, 0), 0) / period;
    const variance = window.reduce((a, b) => a + Math.pow(finiteOr(b, mean) - mean, 2), 0) / period;
    const std = Math.sqrt(variance);
    const bw = mean > 0 ? (2 * mult * std) / mean : 0;
    widths.push(bw);
  }
  if (widths.length <= 1) return 50;
  const current = widths[widths.length - 1];
  const belowCount = widths.slice(0, -1).filter((w) => w <= current).length;
  return Math.round((belowCount / (widths.length - 1)) * 100);
}

/**
 * Detects unmitigated 3-bar Fair Value Gap (FVG) over the most recent bars strictly causally.
 */
export function detectFairValueGap(candles: Candle[]): 'BULL_FVG' | 'BEAR_FVG' | 'NONE' {
  if (!Array.isArray(candles) || candles.length < 5) return 'NONE';
  const lastClose = candles[candles.length - 1].close;
  const scanStart = Math.max(2, candles.length - 6);

  for (let i = candles.length - 1; i >= scanStart; i--) {
    const c0 = candles[i - 2];
    const c1 = candles[i - 1];
    const c2 = candles[i];
    const minGap = Math.max(c1.close * 0.0006, 8);
    // Bullish FVG: c2.low leaves an upward imbalance above c0.high, and price hasn't broken below c0.high
    if (c2.low - c0.high >= minGap && c1.close > c1.open && lastClose >= c0.high * 0.999) {
      return 'BULL_FVG';
    }
    // Bearish FVG: c0.low leaves a downward imbalance above c2.high, and price hasn't reclaimed above c0.low
    if (c0.low - c2.high >= minGap && c1.close < c1.open && lastClose <= c0.low * 1.001) {
      return 'BEAR_FVG';
    }
  }
  return 'NONE';
}

export function computeWickRejectionRatio(candle: Candle): number {
  const span = Math.max(candle.high - candle.low, candle.close * 0.0002);
  const lowerWick = Math.max(0, Math.min(candle.open, candle.close) - candle.low);
  const upperWick = Math.max(0, candle.high - Math.max(candle.open, candle.close));
  const maxWick = Math.max(lowerWick, upperWick);
  return Number(Math.max(0, Math.min(1, maxWick / span)).toFixed(3));
}

function computeRSISeries(closes: number[], period = 14): number[] {
  if (!Array.isArray(closes) || closes.length === 0) return [];
  const out = new Array<number>(closes.length).fill(50);
  if (closes.length < period + 1) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = finiteOr(closes[i]) - finiteOr(closes[i - 1]);
    if (diff >= 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;

  const toRsi = (g: number, l: number) => {
    if (g === 0 && l === 0) return 50;
    if (l === 0) return 100;
    if (g === 0) return 0;
    return finiteOr(100 - 100 / (1 + g / l), 50);
  };

  out[period] = toRsi(avgGain, avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const diff = finiteOr(closes[i]) - finiteOr(closes[i - 1]);
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = toRsi(avgGain, avgLoss);
  }
  return out;
}

/**
 * Strictly causal swing RSI divergence detector comparing prior window [-26..-11]
 * against recent window [-10..-1] without any future bar access.
 */
export function detectRsiDivergence(candles: Candle[], period = 14): RsiDivergenceSignal {
  if (!Array.isArray(candles) || candles.length < period + 20) return 'NONE';
  const closes = candles.map((c) => c.close);
  const rsiSeries = computeRSISeries(closes, period);

  const n = candles.length;
  const priorStart = Math.max(period, n - 26);
  const priorEnd = n - 10;
  const recentStart = n - 10;
  const recentEnd = n;
  if (priorEnd - priorStart < 4 || recentEnd - recentStart < 4) return 'NONE';

  let priorLowPrice = Infinity;
  let priorLowRsi = 50;
  let priorHighPrice = -Infinity;
  let priorHighRsi = 50;
  for (let i = priorStart; i < priorEnd; i++) {
    if (candles[i].low < priorLowPrice) {
      priorLowPrice = candles[i].low;
      priorLowRsi = rsiSeries[i];
    }
    if (candles[i].high > priorHighPrice) {
      priorHighPrice = candles[i].high;
      priorHighRsi = rsiSeries[i];
    }
  }

  let recentLowPrice = Infinity;
  let recentLowRsi = 50;
  let recentHighPrice = -Infinity;
  let recentHighRsi = 50;
  for (let i = recentStart; i < recentEnd; i++) {
    if (candles[i].low < recentLowPrice) {
      recentLowPrice = candles[i].low;
      recentLowRsi = rsiSeries[i];
    }
    if (candles[i].high > recentHighPrice) {
      recentHighPrice = candles[i].high;
      recentHighRsi = rsiSeries[i];
    }
  }

  const priceEps = Math.max(closes[n - 1] * 0.0005, 1);
  // Bullish divergence: price prints lower low while RSI prints meaningfully higher low (from weak/oversold zone)
  if (
    recentLowPrice < priorLowPrice - priceEps &&
    recentLowRsi >= priorLowRsi + 3.5 &&
    priorLowRsi <= 48
  ) {
    return 'BULL_DIV';
  }
  // Bearish divergence: price prints higher high while RSI prints meaningfully lower high (from strong/overbought zone)
  if (
    recentHighPrice > priorHighPrice + priceEps &&
    recentHighRsi <= priorHighRsi - 3.5 &&
    priorHighRsi >= 52
  ) {
    return 'BEAR_DIV';
  }
  return 'NONE';
}

/**
 * Short-term volatility expansion ratio: ATR(5) / ATR(20).
 * > 1.25 indicates expanding breakout impulse; < 0.75 indicates tight compression.
 */
export function computeAtrExpansionRatio(candles: Candle[]): number {
  if (!Array.isArray(candles) || candles.length < 22) return 1;
  const atrFast = computeATR(candles.slice(-14), 5);
  const atrSlow = computeATR(candles.slice(-40), 20);
  if (atrSlow <= 0 || !Number.isFinite(atrFast) || !Number.isFinite(atrSlow)) return 1;
  return Number(Math.max(0.3, Math.min(3.0, atrFast / atrSlow)).toFixed(2));
}

export function extractIndicators(
  rawCandles: Candle[],
  fundingRate: number | null = null,
  scenarioHint?: MarketScenario,
  liveOrderbookImbalance?: number,
  htfContext?: HtfContext,
  now?: number,
  spreadBps = 0,
  realAggTradeCvdDelta: number | null = null,
  timeframe: TimeframeKey = '15m',
): TechnicalIndicators {
  const tfMeta = getTimeframeMeta(timeframe);
  const { candles, invalidRemoved, gapsDetected } = sanitizeCandles(rawCandles, tfMeta.stepMs);
  const dataIssues: string[] = [];
  const qualityFlags: string[] = [];

  if (invalidRemoved > 0) {
    dataIssues.push(`Loại bỏ ${invalidRemoved} nến lỗi/NaN`);
    qualityFlags.push(`INVALID_BARS_FILTERED:${invalidRemoved}`);
  }
  if (gapsDetected > 0) {
    dataIssues.push(`Phát hiện ${gapsDetected} khoảng trống dữ liệu nến`);
    qualityFlags.push(`CANDLE_GAPS:${gapsDetected}`);
  }
  if (candles.length < 30) {
    dataIssues.push(`Thiếu dữ liệu tối thiểu (${candles.length}/30 nến)`);
    qualityFlags.push('INSUFFICIENT_CANDLES');
  }

  const hasValidData = candles.length >= 30;
  const safeCandles: Candle[] =
    candles.length > 0
      ? candles
      : [
          {
            time: now ?? Date.now(),
            open: 1,
            high: 1,
            low: 1,
            close: 1,
            volume: 0,
          },
        ];

  const closes = safeCandles.map((c) => c.close);
  const last = safeCandles[safeCandles.length - 1];

  const sma20 = computeSMA(closes, 20);
  const sma50 = computeSMA(closes, 50);
  const sma200 = computeSMA(closes, 200);
  const ema9 = computeEMA(closes, 9);
  const ema21 = computeEMA(closes, 21);
  const ema50 = computeEMA(closes, 50);
  const ema200 = computeEMA(closes, Math.min(200, closes.length));
  const emaWarmupValid = closes.length >= 50;
  const rsi14 = computeRSI(closes, 14);
  const macd = computeMACD(closes);
  const atr14 = computeATR(safeCandles, 14);
  const atrWarmupValid = safeCandles.length >= 15;
  const atrPct = last.close > 0 ? Number(((atr14 / last.close) * 100).toFixed(3)) : 0;
  const bb = computeBollingerBands(closes, 20, 2);
  const vwap24 = computeVWAP(safeCandles, 24);
  const { obv, obvSlope } = computeOBV(safeCandles, 10);
  const volumeProfile = computeVolumeProfile(safeCandles, 72, 24);
  const srLevels = computeSupportResistance(safeCandles, 60);
  const { adx14, plusDi14, minusDi14 } = computeADX(safeCandles, 14);
  const kaufmanEr = computeEfficiencyRatio(closes, 10);
  const priceZScore20 = computePriceZScore(closes, 20);
  const bbPercentile = computeBBPercentile(closes, 20, 2, 40);
  const fvgSignal = hasValidData ? detectFairValueGap(safeCandles) : 'NONE';
  const wickRejectionRatio = computeWickRejectionRatio(last);
  const rsiDivergence = hasValidData ? detectRsiDivergence(safeCandles, 14) : 'NONE';
  const atrExpansionRatio = hasValidData ? computeAtrExpansionRatio(safeCandles) : 1;

  const volWindow = safeCandles.slice(-21, -1);
  const avgVol =
    volWindow.length > 0
      ? volWindow.reduce((acc, c) => acc + c.volume, 0) / volWindow.length
      : last.volume;
  const volVariance =
    volWindow.length > 1
      ? volWindow.reduce((acc, c) => acc + Math.pow(c.volume - avgVol, 2), 0) / volWindow.length
      : 0;
  const volStd = Math.sqrt(volVariance);

  // Time-normalized volume for live in-progress bar on active timeframe
  const barStepMs = tfMeta.stepMs;
  let effectiveVol = last.volume;
  if (
    (!scenarioHint || scenarioHint === 'auto_live') &&
    typeof now === 'number' &&
    now >= last.time &&
    now < last.time + barStepMs &&
    avgVol > 0
  ) {
    const elapsedFrac = Math.min(1, Math.max(0.22, (now - last.time) / barStepMs));
    effectiveVol = Math.min(avgVol * 3.5, last.volume / elapsedFrac);
  }
  const volumeRatio = avgVol > 0 ? Number((effectiveVol / avgVol).toFixed(3)) : 1;
  const volumeZScore = volStd > 0 ? Number(((effectiveVol - avgVol) / volStd).toFixed(2)) : 0;

  // Liquidity sweep & wick rejection detection strictly from real OHLC candlestick geometry (no scenario cheat)
  const body = Math.max(Math.abs(last.close - last.open), last.close * 0.0001);
  const lowerWick = Math.max(0, Math.min(last.open, last.close) - last.low);
  const upperWick = Math.max(0, last.high - Math.max(last.open, last.close));

  const recentSlice = safeCandles.slice(-12, -1);
  const recentLow =
    recentSlice.length > 0 ? Math.min(...recentSlice.map((c) => c.low), last.low) : last.low;
  const recentHigh =
    recentSlice.length > 0 ? Math.max(...recentSlice.map((c) => c.high), last.high) : last.high;

  let sweepSignal: TechnicalIndicators['sweepSignal'] = 'NONE';
  if (lowerWick > body * 1.45 && last.low <= recentLow * 1.001 && last.close > last.open) {
    sweepSignal = 'BULL_SWEEP';
  } else if (upperWick > body * 1.45 && last.high >= recentHigh * 0.999 && last.close < last.open) {
    sweepSignal = 'BEAR_SWEEP';
  }

  // Swing market structure bias (BOS & CHoCH)
  const { structureBias, structureEvent } = computeMarketStructure(safeCandles, ema21);

  // Higher-Timeframe context (honestly distinguishing real exchange klines vs closed resampled bars)
  const fallbackHtf = computeResampledHtfBias(safeCandles, timeframe);
  const h1Bias = htfContext ? htfContext.h1Bias : fallbackHtf.h1Bias;
  const h4Bias = htfContext ? htfContext.h4Bias : fallbackHtf.h4Bias;
  const d1Bias = htfContext?.d1Bias ?? fallbackHtf.d1Bias;
  const m5Bias = htfContext?.m5Bias ?? fallbackHtf.m5Bias;
  const htfSource = htfContext?.source ?? fallbackHtf.source;

  let htfBias: TechnicalIndicators['htfBias'] = 'NEUTRAL';
  if (timeframe === '1d') {
    if (d1Bias === 'LONG' || (d1Bias === 'NEUTRAL' && structureBias === 'BULLISH')) htfBias = 'LONG';
    else if (d1Bias === 'SHORT' || (d1Bias === 'NEUTRAL' && structureBias === 'BEARISH')) htfBias = 'SHORT';
  } else if (timeframe === '1h' || timeframe === '4h') {
    if ((h4Bias === 'LONG' && d1Bias !== 'SHORT') || (d1Bias === 'LONG' && h4Bias !== 'SHORT')) {
      htfBias = 'LONG';
    } else if ((h4Bias === 'SHORT' && d1Bias !== 'LONG') || (d1Bias === 'SHORT' && h4Bias !== 'LONG')) {
      htfBias = 'SHORT';
    }
  } else if ((h1Bias === 'LONG' && h4Bias !== 'SHORT') || (h4Bias === 'LONG' && h1Bias !== 'SHORT')) {
    htfBias = 'LONG';
  } else if (
    (h1Bias === 'SHORT' && h4Bias !== 'LONG') ||
    (h4Bias === 'SHORT' && h1Bias !== 'LONG')
  ) {
    htfBias = 'SHORT';
  }

  // Orderbook imbalance: ZERO synthetic EMA fallback. Mark UNAVAILABLE when exchange depth is absent.
  const hasRealDepth =
    typeof liveOrderbookImbalance === 'number' &&
    Number.isFinite(liveOrderbookImbalance);
  const orderbookSource: TechnicalIndicators['orderbookSource'] = hasRealDepth
    ? 'EXCHANGE_DEPTH'
    : 'UNAVAILABLE';
  const orderbookImbalance = hasRealDepth
    ? Math.max(-0.98, Math.min(0.98, liveOrderbookImbalance))
    : 0;
  if (!hasRealDepth) {
    qualityFlags.push('ORDERBOOK_UNAVAILABLE');
  }

  // Spot/Futures CVD: prefer real exchange aggressor trade stream delta; else explicit Candle Body Proxy
  let spotCvdDelta = 0;
  let cvdSource: TechnicalIndicators['cvdSource'] = 'UNAVAILABLE';
  if (!hasValidData) {
    cvdSource = 'UNAVAILABLE';
    spotCvdDelta = 0;
  } else if (typeof realAggTradeCvdDelta === 'number' && Number.isFinite(realAggTradeCvdDelta)) {
    cvdSource = 'EXCHANGE_TRADES';
    spotCvdDelta = realAggTradeCvdDelta;
  } else {
    cvdSource = 'CANDLE_BODY_PROXY';
    qualityFlags.push('CVD_ESTIMATED_FROM_OHLCV');
    const cvdLookback = safeCandles.slice(-8);
    spotCvdDelta = cvdLookback.reduce((acc, c) => {
      const dir = c.close >= c.open ? 1 : -1;
      const span = Math.max(c.high - c.low, c.close * 0.0002);
      const strength = Math.abs(c.close - c.open) / span;
      return acc + (dir * strength * c.volume * c.close) / 1_000_000;
    }, 0);
  }

  // Standardized 5-state classification status
  let dataStatus: DataClassificationStatus = 'LIVE_DATA';
  if (!hasValidData || last.close <= 0) {
    dataStatus = 'UNAVAILABLE';
  } else if (scenarioHint && scenarioHint !== 'auto_live') {
    dataStatus = 'SIMULATED_DATA';
  } else if (!hasRealDepth || cvdSource === 'CANDLE_BODY_PROXY' || !emaWarmupValid) {
    dataStatus = hasRealDepth ? 'LIVE_DATA' : 'ESTIMATED_DATA';
  }

  return {
    sma20,
    sma50,
    sma200,
    ema9,
    ema21,
    ema50,
    ema200,
    emaWarmupValid,
    rsi14,
    macdLine: macd.macdLine,
    macdSignal: macd.macdSignal,
    macdHistogram: macd.macdHistogram,
    macdWarmupValid: macd.warmupValid,
    atr14,
    atrPct,
    atrWarmupValid,
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    bbBandwidth: bb.bandwidth,
    vwap24,
    obv,
    obvSlope,
    volumeRatio,
    volumeZScore,
    adx14,
    plusDi14,
    minusDi14,
    adxProxy: adx14,
    orderbookImbalance: Number(finiteOr(orderbookImbalance, 0).toFixed(4)),
    orderbookSource,
    spreadBps: Number(finiteOr(spreadBps, 0).toFixed(2)),
    spotCvdDelta: Number(finiteOr(spotCvdDelta, 0).toFixed(2)),
    cvdSource,
    fundingRate: fundingRate !== null && Number.isFinite(fundingRate) ? fundingRate : null,
    sweepSignal,
    structureBias,
    structureEvent,
    htfBias,
    h1Bias,
    h4Bias,
    d1Bias,
    m5Bias,
    htfSource,
    volumeProfile,
    srLevels,
    kaufmanEr,
    priceZScore20,
    bbPercentile,
    fvgSignal,
    wickRejectionRatio,
    rsiDivergence,
    atrExpansionRatio,
    dataValid: hasValidData && last.close > 0,
    dataStatus,
    dataIssues,
    qualityFlags,
  };
}

export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateRealisticBTCSeries(
  count = 140,
  startPrice = 91800,
  seed = 20261115,
  timeframe: TimeframeKey = '15m',
): Candle[] {
  const rng = createSeededRng(seed);
  const candles: Candle[] = [];
  const tfMeta = getTimeframeMeta(timeframe);
  const stepMs = tfMeta.stepMs;
  const ampScale =
    timeframe === '15m'
      ? 1
      : Math.max(0.42, Math.min(2.2, Math.sqrt(tfMeta.minutes / 15)));
  const startTime = Date.now() - count * stepMs;
  let price = startPrice;

  for (let i = 0; i < count; i++) {
    const phase = i % 72;
    let drift = 0;
    let volMult = 1;
    if (phase < 24) {
      drift = 0.0014;
      volMult = 1.2;
    } else if (phase < 38) {
      drift = -0.0002;
      volMult = 0.75;
    } else if (phase === 38) {
      drift = 0.0028;
      volMult = 1.85;
    } else if (phase < 56) {
      drift = -0.0012;
      volMult = 1.15;
    } else {
      drift = 0.0005;
      volMult = 0.85;
    }

    const noise = (rng() - 0.48) * 0.0038 * ampScale;
    const open = price;
    const close = Math.max(25000, open * (1 + drift * ampScale + noise));
    const spread = Math.abs(close - open);
    const wickUp = open * (0.0008 + rng() * 0.0022) * ampScale;
    const wickDown =
      (phase === 38 ? open * 0.0055 : open * (0.0008 + rng() * 0.0022)) * ampScale;

    const high = Math.max(open, close) + wickUp;
    const low = Math.min(open, close) - wickDown;
    const baseVol = (320 + rng() * 280) * Math.max(0.25, Math.min(4.5, tfMeta.minutes / 15));
    const volume = Number((baseVol * volMult * (1 + (spread / open) * 80)).toFixed(2));

    candles.push({
      time: startTime + i * stepMs,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume,
      isClosed: true,
    });
    price = close;
  }

  return candles;
}

export function generateNextSimulatedCandle(
  prevCandles: Candle[],
  scenario: MarketScenario,
  tickStep: number,
  timeframe: TimeframeKey = '15m',
): Candle {
  const last = prevCandles[prevCandles.length - 1];
  const open = last?.close > 0 ? last.close : 92000;
  const rng = createSeededRng(tickStep * 7919 + Math.round(open));
  const tfMeta = getTimeframeMeta(timeframe);
  const ampScale =
    timeframe === '15m'
      ? 1
      : Math.max(0.45, Math.min(2.1, Math.sqrt(tfMeta.minutes / 15)));
  const recentLow =
    prevCandles.length > 0
      ? Math.min(...prevCandles.slice(-11).map((c) => c.low))
      : open * 0.995;

  let drift = 0;
  let volMult = 1;
  let extraLowerWick = 0;
  let extraUpperWick = 0;

  if (scenario === 'bull_breakout') {
    drift = (0.0022 + rng() * 0.0016) * ampScale;
    volMult = 1.65;
  } else if (scenario === 'bear_flush') {
    drift = (-0.0024 - rng() * 0.0015) * ampScale;
    volMult = 1.7;
  } else if (scenario === 'liquidity_sweep') {
    // Organic candlestick wick geometry below prior swing low, closing green
    drift = 0.0024 * ampScale;
    extraLowerWick = Math.max(
      open * 0.0058 * ampScale,
      Math.max(0, open - recentLow) + open * 0.0015 * ampScale,
    );
    volMult = 2.05;
  } else if (scenario === 'choppy_range') {
    drift = (tickStep % 2 === 0 ? 1 : -1) * (0.0004 + rng() * 0.0005) * ampScale;
    volMult = 0.58;
  } else {
    const wave = Math.sin(tickStep * 0.28);
    drift = (wave * 0.0018 + (rng() - 0.49) * 0.0022) * ampScale;
    volMult = 0.9 + Math.abs(wave) * 0.7;
    if (tickStep % 14 === 0) {
      extraLowerWick = open * 0.0045 * ampScale;
      drift = 0.0021 * ampScale;
      volMult = 1.8;
    } else if (tickStep % 21 === 0) {
      extraUpperWick = open * 0.0045 * ampScale;
      drift = -0.0021 * ampScale;
      volMult = 1.8;
    }
  }

  const close = Math.max(25000, open * (1 + drift));
  const high = Math.max(open, close) + open * (0.0006 + rng() * 0.0014) * ampScale + extraUpperWick;
  const low = Math.min(open, close) - open * (0.0006 + rng() * 0.0014) * ampScale - extraLowerWick;
  const baseVol = (340 + rng() * 240) * Math.max(0.25, Math.min(4.5, tfMeta.minutes / 15));
  const volume = Number((baseVol * volMult).toFixed(2));

  return {
    time: (last?.time ?? Date.now()) + tfMeta.stepMs,
    open: Number(open.toFixed(2)),
    high: Number(high.toFixed(2)),
    low: Number(low.toFixed(2)),
    close: Number(close.toFixed(2)),
    volume,
    isClosed: true,
  };
}
