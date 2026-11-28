import { computeATR, generateRealisticBTCSeries, sanitizeCandles } from './indicators';
import type { Candle, TechnicalIndicators, TimeframeKey } from './types';

export type VolatilityRegime = 'COMPRESSED' | 'NORMAL' | 'ELEVATED' | 'EXTREME_SPIKE';
export type VolatilityDataStatus = 'EXCHANGE_1M_KLINES' | 'CANDLE_PROXY';

export interface VolatilityIndexPoint {
  timestamp: number;
  label: string;
  rviScore: number;
  realizedVol1hPct: number;
  parkinsonVolBps: number;
  price: number;
  regime: VolatilityRegime;
  slMultiplier: number;
}

export interface VolatilitySlTpAdjustment {
  enabled: boolean;
  rviScore: number;
  regime: VolatilityRegime;
  regimeLabel: string;
  slMultiplier: number;
  tpMultiplier: number;
  baselineSlAtrMult: number;
  effectiveSlAtrMult: number;
  baselineTp2AtrMult: number;
  effectiveTp2AtrMult: number;
  baselineSlUsd: number;
  effectiveSlUsd: number;
  baselineTp1Usd: number;
  effectiveTp1Usd: number;
  baselineTp2Usd: number;
  effectiveTp2Usd: number;
  effectiveSlPct: number;
  effectiveTp2Pct: number;
  agentNote: string;
}

export interface RealTimeVolatilityIndexReport {
  updatedAt: number;
  dataStatus: VolatilityDataStatus;
  sourceLabel: string;
  windowMinutes: number;
  currentPrice: number;
  currentRviScore: number;
  avgRviScore: number;
  peakRviScore: number;
  minRviScore: number;
  realizedVol1hPct: number;
  parkinsonVolBps: number;
  expansionRatio: number;
  regime: VolatilityRegime;
  regimeLabel: string;
  series: VolatilityIndexPoint[];
  adjustment: VolatilitySlTpAdjustment;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function classifyVolatilityRegime(rviScore: number): {
  regime: VolatilityRegime;
  regimeLabel: string;
  slMultiplier: number;
  tpMultiplier: number;
} {
  if (rviScore >= 82) {
    return {
      regime: 'EXTREME_SPIKE',
      regimeLabel: 'Biến động Đột biến (Shock)',
      slMultiplier: 1.28,
      tpMultiplier: 1.25,
    };
  }
  if (rviScore >= 62) {
    return {
      regime: 'ELEVATED',
      regimeLabel: 'Biến động Mở rộng',
      slMultiplier: 1.15,
      tpMultiplier: 1.18,
    };
  }
  if (rviScore < 30) {
    return {
      regime: 'COMPRESSED',
      regimeLabel: 'Nén Biến động Thấp',
      slMultiplier: 0.88,
      tpMultiplier: 0.94,
    };
  }
  return {
    regime: 'NORMAL',
    regimeLabel: 'Biến động Ổn định',
    slMultiplier: 1.0,
    tpMultiplier: 1.0,
  };
}

export function computeWindowVolatilityMetrics(windowCandles: Candle[]): {
  rviScore: number;
  realizedVol1hPct: number;
  parkinsonVolBps: number;
} {
  const valid = windowCandles.filter(
    (c) =>
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.low > 0 &&
      c.close > 0 &&
      c.high >= c.low,
  );
  if (valid.length < 3) {
    return { rviScore: 35, realizedVol1hPct: 0.45, parkinsonVolBps: 7.5 };
  }

  // 1. Log-return std dev per bar
  const logRets: number[] = [];
  for (let i = 1; i < valid.length; i += 1) {
    logRets.push(Math.log(valid[i].close / valid[i - 1].close));
  }
  const meanRet =
    logRets.reduce((s, r) => s + r, 0) / Math.max(1, logRets.length);
  const variance =
    logRets.reduce((s, r) => s + (r - meanRet) * (r - meanRet), 0) /
    Math.max(1, logRets.length - 1);
  const stdPerBar = Math.sqrt(Math.max(0, variance));
  const returnVolBps = stdPerBar * 10_000;

  // 2. Parkinson high-low range estimator per bar (bps)
  const ln2x4 = 4 * Math.LN2;
  const parkSum = valid.reduce((sum, c) => {
    const hl = Math.log(c.high / c.low);
    return sum + (hl * hl) / ln2x4;
  }, 0);
  const parkinsonPerBar = Math.sqrt(Math.max(0, parkSum / valid.length));
  const parkinsonVolBps = Number((parkinsonPerBar * 10_000).toFixed(2));

  // Scale per-minute volatility into trailing 1-hour percentage (sqrt(60))
  const combinedPerMin = 0.55 * parkinsonPerBar + 0.45 * stdPerBar;
  const realizedVol1hPct = Number((combinedPerMin * Math.sqrt(60) * 100).toFixed(2));

  // Normalize combined bps/min into 0..100 Real-time Volatility Index
  // ~7-11 bps/min sits in NORMAL (30..50); ~18-24 in ELEVATED (62..80); >=25 in EXTREME_SPIKE
  const effectiveBps = 0.55 * parkinsonVolBps + 0.45 * returnVolBps;
  const rviScore = Math.round(clamp((effectiveBps / 26) * 90, 4, 100));

  return {
    rviScore,
    realizedVol1hPct,
    parkinsonVolBps,
  };
}

export function computeRviScoreFromIndicators(ind: TechnicalIndicators): number {
  const atrExpansion = Number.isFinite(ind.atrExpansionRatio)
    ? Number(ind.atrExpansionRatio)
    : 1.0;
  const atrPct = Number.isFinite(ind.atrPct) ? ind.atrPct : 0.6;
  const bbBw = Number.isFinite(ind.bbBandwidth) ? ind.bbBandwidth : 1.5;

  // Baseline calm regime (~1.0x ATR expansion, moderate ATR% / BB width) maps near 44 (NORMAL)
  const expComponent = clamp((atrExpansion - 0.55) / 1.15, 0, 1) * 52;
  const atrComponent = clamp((atrPct - 0.15) / 2.2, 0, 1) * 32;
  const bwComponent = clamp((bbBw - 0.4) / 4.2, 0, 1) * 16;
  return Math.round(clamp(expComponent + atrComponent + bwComponent + 8, 6, 100));
}

export function resolveVolatilitySlTpAdjustment(params: {
  rviScore: number;
  slAtrMult: number;
  effectiveMinRr: number;
  currentAtr14?: number;
  currentPrice?: number;
  enabled?: boolean;
}): VolatilitySlTpAdjustment {
  const enabled = params.enabled !== false;
  const rviScore = Math.round(clamp(params.rviScore, 0, 100));
  const { regime, regimeLabel, slMultiplier, tpMultiplier } = classifyVolatilityRegime(rviScore);

  const effSlMultFactor = enabled ? slMultiplier : 1.0;
  const effTpMultFactor = enabled ? tpMultiplier : 1.0;

  const baselineSlAtrMult = Number(params.slAtrMult.toFixed(2));
  const effectiveSlAtrMult = Number((baselineSlAtrMult * effSlMultFactor).toFixed(2));
  const baselineTp2AtrMult = Number(
    (baselineSlAtrMult * Math.max(params.effectiveMinRr, 2.55)).toFixed(2),
  );
  const effectiveTp2AtrMult = Number(
    (effectiveSlAtrMult * Math.max(params.effectiveMinRr, 2.55 * effTpMultFactor)).toFixed(2),
  );

  const safePrice =
    params.currentPrice && Number.isFinite(params.currentPrice) && params.currentPrice > 0
      ? params.currentPrice
      : 92000;
  const safeAtr =
    params.currentAtr14 && Number.isFinite(params.currentAtr14) && params.currentAtr14 > 0
      ? params.currentAtr14
      : safePrice * 0.0055;

  const baselineSlUsd = Number((safeAtr * baselineSlAtrMult).toFixed(2));
  const effectiveSlUsd = Number((safeAtr * effectiveSlAtrMult).toFixed(2));
  const baselineTp1Usd = Number((baselineSlUsd * 1.45).toFixed(2));
  const effectiveTp1Usd = Number((effectiveSlUsd * 1.45 * effTpMultFactor).toFixed(2));
  const baselineTp2Usd = Number(
    (baselineSlUsd * Math.max(params.effectiveMinRr, 2.55)).toFixed(2),
  );
  const effectiveTp2Usd = Number(
    (effectiveSlUsd * Math.max(params.effectiveMinRr, 2.55 * effTpMultFactor)).toFixed(2),
  );

  const effectiveSlPct = Number(((effectiveSlUsd / safePrice) * 100).toFixed(2));
  const effectiveTp2Pct = Number(((effectiveTp2Usd / safePrice) * 100).toFixed(2));

  let agentNote = '';
  if (!enabled) {
    agentNote =
      'Tự điều chỉnh SL/TP theo Biến động 1H đang TẮT — Hội đồng Agent giữ nguyên hệ số ATR gốc theo khung thời gian.';
  } else if (regime === 'EXTREME_SPIKE') {
    agentNote = `RVI 1H đạt ${rviScore}/100 (${regimeLabel}): Agent tự nới Stop Loss ×${slMultiplier.toFixed(2)} và mở rộng Take Profit ×${tpMultiplier.toFixed(2)} để tránh quét râu nhiễu cực đại.`;
  } else if (regime === 'ELEVATED') {
    agentNote = `RVI 1H ở mức ${rviScore}/100 (${regimeLabel}): Agent nới nhẹ SL ×${slMultiplier.toFixed(2)} và nâng mục tiêu TP ×${tpMultiplier.toFixed(2)} đón biên độ mở rộng.`;
  } else if (regime === 'COMPRESSED') {
    agentNote = `RVI 1H nén thấp (${rviScore}/100): Agent thu gọn SL ×${slMultiplier.toFixed(2)} và TP ×${tpMultiplier.toFixed(2)} để tối ưu hiệu quả vốn trong biên độ hẹp.`;
  } else {
    agentNote = `RVI 1H ổn định (${rviScore}/100): Agent duy trì chuẩn SL ×1.00 và TP ×1.00 theo cấu hình ATR hiện tại.`;
  }

  return {
    enabled,
    rviScore,
    regime,
    regimeLabel,
    slMultiplier: effSlMultFactor,
    tpMultiplier: effTpMultFactor,
    baselineSlAtrMult,
    effectiveSlAtrMult,
    baselineTp2AtrMult,
    effectiveTp2AtrMult,
    baselineSlUsd,
    effectiveSlUsd,
    baselineTp1Usd,
    effectiveTp1Usd,
    baselineTp2Usd,
    effectiveTp2Usd,
    effectiveSlPct,
    effectiveTp2Pct,
    agentNote,
  };
}

function formatMinuteLabel(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Generates deterministic 1-minute trailing 75-bar sequence anchored on active session candles
 * when external Binance 1m klines are unavailable (offline/simulation fallback).
 */
export function buildProxy1mCandlesFromSession(
  fallbackCandles?: Candle[],
  now = Date.now(),
): Candle[] {
  const clean =
    fallbackCandles && fallbackCandles.length >= 12
      ? sanitizeCandles(fallbackCandles).candles
      : generateRealisticBTCSeries(48, 92400, 9181, '15m');

  const last = clean[clean.length - 1];
  const anchorPrice = last?.close > 0 ? last.close : 92400;
  const baseAtr = computeATR(clean, 14);
  const perMinAmp = clamp(baseAtr / anchorPrice / Math.sqrt(15), 0.00035, 0.0035);

  const out: Candle[] = [];
  const bars = 75;
  const startTime = Math.floor(now / 60_000) * 60_000 - bars * 60_000;
  let px = anchorPrice * 0.997;

  for (let i = 0; i < bars; i += 1) {
    const wave =
      Math.sin(i * 0.42 + anchorPrice * 0.001) * 0.6 +
      Math.cos(i * 0.87) * 0.4;
    // Slight realistic volatility pulse near end of hour proportional to recent bar ranges
    const recentPulse = i > 56 ? 1.18 : i > 30 && i < 42 ? 0.78 : 1.0;
    const ret = wave * perMinAmp * recentPulse * 0.55;
    const open = px;
    const close = Number(Math.max(100, open * Math.exp(ret)).toFixed(2));
    const wickPad = open * perMinAmp * recentPulse * (0.6 + Math.abs(Math.sin(i * 1.1)) * 0.7);
    const high = Number((Math.max(open, close) + wickPad).toFixed(2));
    const low = Number(Math.max(100, Math.min(open, close) - wickPad * 0.9).toFixed(2));
    out.push({
      time: startTime + i * 60_000,
      open: Number(open.toFixed(2)),
      high,
      low,
      close,
      volume: Number((18 + Math.abs(wave) * 32).toFixed(2)),
      isClosed: true,
    });
    px = close;
  }

  return out;
}

export function computeRealTimeVolatilityIndex(params: {
  candles1m?: Candle[];
  fallbackCandles?: Candle[];
  dataStatus: VolatilityDataStatus;
  sourceLabel: string;
  autoAdjustEnabled?: boolean;
  slAtrMult?: number;
  effectiveMinRr?: number;
  currentAtr14?: number;
  timeframe?: TimeframeKey;
  now?: number;
}): RealTimeVolatilityIndexReport {
  const now = params.now ?? Date.now();
  const raw1m =
    params.candles1m && params.candles1m.length >= 20
      ? sanitizeCandles(params.candles1m, 60_000).candles
      : buildProxy1mCandlesFromSession(params.fallbackCandles, now);

  // Rolling 10-minute window over trailing 60 minutes (yields up to 30 crisp points stepping every 2m or 1m)
  const rollingWin = 10;
  const tail = raw1m.slice(-72);
  const startIdx = Math.max(rollingWin, tail.length - 60);

  const series: VolatilityIndexPoint[] = [];
  for (let i = startIdx; i < tail.length; i += 1) {
    const winSlice = tail.slice(Math.max(0, i - rollingWin + 1), i + 1);
    const metrics = computeWindowVolatilityMetrics(winSlice);
    const cls = classifyVolatilityRegime(metrics.rviScore);
    const bar = tail[i];
    series.push({
      timestamp: bar.time,
      label: formatMinuteLabel(bar.time),
      rviScore: metrics.rviScore,
      realizedVol1hPct: metrics.realizedVol1hPct,
      parkinsonVolBps: metrics.parkinsonVolBps,
      price: bar.close,
      regime: cls.regime,
      slMultiplier: cls.slMultiplier,
    });
  }

  // Full trailing 60m aggregate stats
  const fullHourSlice = tail.slice(-60);
  const fullHourMetrics = computeWindowVolatilityMetrics(fullHourSlice);
  const latestPoint = series[series.length - 1] ?? {
    timestamp: now,
    label: formatMinuteLabel(now),
    rviScore: fullHourMetrics.rviScore,
    realizedVol1hPct: fullHourMetrics.realizedVol1hPct,
    parkinsonVolBps: fullHourMetrics.parkinsonVolBps,
    price: tail[tail.length - 1]?.close ?? 92000,
    regime: classifyVolatilityRegime(fullHourMetrics.rviScore).regime,
    slMultiplier: classifyVolatilityRegime(fullHourMetrics.rviScore).slMultiplier,
  };

  // Weighted blend: 65% immediate 10m RVI + 35% 60m baseline RVI for smooth yet responsive Agent reactions
  const currentRviScore = Math.round(
    clamp(latestPoint.rviScore * 0.65 + fullHourMetrics.rviScore * 0.35, 4, 100),
  );
  const scores = series.map((p) => p.rviScore);
  const avgRviScore =
    scores.length > 0
      ? Math.round(scores.reduce((s, v) => s + v, 0) / scores.length)
      : currentRviScore;
  const peakRviScore = scores.length > 0 ? Math.max(...scores) : currentRviScore;
  const minRviScore = scores.length > 0 ? Math.min(...scores) : currentRviScore;

  const baselineSlice = tail.slice(-60, -10);
  const baselineMetrics =
    baselineSlice.length >= 10
      ? computeWindowVolatilityMetrics(baselineSlice)
      : fullHourMetrics;
  const expansionRatio = Number(
    clamp(
      latestPoint.parkinsonVolBps / Math.max(1, baselineMetrics.parkinsonVolBps),
      0.4,
      3.0,
    ).toFixed(2),
  );

  const currentRegime = classifyVolatilityRegime(currentRviScore);
  const currentPrice = latestPoint.price;

  const adjustment = resolveVolatilitySlTpAdjustment({
    rviScore: currentRviScore,
    slAtrMult: params.slAtrMult ?? 1.5,
    effectiveMinRr: params.effectiveMinRr ?? 2.0,
    currentAtr14: params.currentAtr14,
    currentPrice,
    enabled: params.autoAdjustEnabled,
  });

  return {
    updatedAt: now,
    dataStatus: params.dataStatus,
    sourceLabel: params.sourceLabel,
    windowMinutes: Math.min(60, fullHourSlice.length),
    currentPrice,
    currentRviScore,
    avgRviScore,
    peakRviScore,
    minRviScore,
    realizedVol1hPct: fullHourMetrics.realizedVol1hPct,
    parkinsonVolBps: latestPoint.parkinsonVolBps,
    expansionRatio,
    regime: currentRegime.regime,
    regimeLabel: currentRegime.regimeLabel,
    series,
    adjustment,
  };
}
