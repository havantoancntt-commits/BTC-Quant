import type { TechnicalIndicators } from './types';

export type TrendStrengthDirection = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type TrendStrengthTier = 'STRONG' | 'MODERATE' | 'WEAK' | 'SIDEWAY';

export interface TrendStrengthSummary {
  score: number; // 0..100
  direction: TrendStrengthDirection;
  tier: TrendStrengthTier;
  tierLabelVi: string;
  compactLabelVi: string;
  segmentsActive: number; // 0..5 visual bars
  adx14: number;
  kaufmanEr: number;
  emaAligned: boolean;
  htfAlignedCount: number;
  rationale: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeTrendStrength(
  indicators: TechnicalIndicators,
): TrendStrengthSummary {
  if (!indicators || !indicators.dataValid) {
    return {
      score: 0,
      direction: 'NEUTRAL',
      tier: 'SIDEWAY',
      tierLabelVi: 'Chưa đủ dữ liệu',
      compactLabelVi: 'N/A',
      segmentsActive: 0,
      adx14: 0,
      kaufmanEr: 0,
      emaAligned: false,
      htfAlignedCount: 0,
      rationale: 'Chưa đủ dữ liệu nến hợp lệ để đo sức mạnh xu hướng.',
    };
  }

  const adx = Number.isFinite(indicators.adx14) ? indicators.adx14 : 0;
  const er = Number.isFinite(indicators.kaufmanEr) ? clamp(indicators.kaufmanEr, 0, 1) : 0;
  const plusDi = Number.isFinite(indicators.plusDi14) ? indicators.plusDi14 : 0;
  const minusDi = Number.isFinite(indicators.minusDi14) ? indicators.minusDi14 : 0;

  // Directional polarity score (-10..+10) from meaningful EMA separation, DI spread, MACD & structure
  let dirBalance = 0;
  const bullEmaStack = indicators.ema9 > indicators.ema21 && indicators.ema21 > indicators.ema50;
  const bearEmaStack = indicators.ema9 < indicators.ema21 && indicators.ema21 < indicators.ema50;
  const emaSpreadPct =
    indicators.ema21 > 0
      ? Math.abs(indicators.ema9 - indicators.ema21) / indicators.ema21
      : 0;

  if (bullEmaStack) dirBalance += 3;
  else if (bearEmaStack) dirBalance -= 3;
  else if (emaSpreadPct >= 0.001 && indicators.ema9 > indicators.ema21) dirBalance += 1;
  else if (emaSpreadPct >= 0.001 && indicators.ema9 < indicators.ema21) dirBalance -= 1;

  if (plusDi > minusDi + 2) dirBalance += 2;
  else if (minusDi > plusDi + 2) dirBalance -= 2;

  const significantMacd = Math.abs(indicators.macdHistogram) >= Math.max(5, indicators.ema21 * 0.00015);
  if (significantMacd && indicators.macdHistogram > 0) dirBalance += 1.5;
  else if (significantMacd && indicators.macdHistogram < 0) dirBalance -= 1.5;

  if (indicators.structureBias === 'BULLISH') dirBalance += 1.5;
  else if (indicators.structureBias === 'BEARISH') dirBalance -= 1.5;

  if (indicators.rsi14 >= 54) dirBalance += 1;
  else if (indicators.rsi14 <= 46) dirBalance -= 1;

  const hasDirectionalRegime = adx >= 14 || er >= 0.18 || Math.abs(dirBalance) >= 3.5;
  const direction: TrendStrengthDirection = !hasDirectionalRegime
    ? 'NEUTRAL'
    : dirBalance >= 1.5
      ? 'BULLISH'
      : dirBalance <= -1.5
        ? 'BEARISH'
        : 'NEUTRAL';

  // Strength components (0..100)
  // 1. ADX(14) power (0..34)
  const adxScore = clamp((adx - 10) / 32, 0, 1) * 34;

  // 2. Kaufman Efficiency Ratio cleanliness (0..22)
  const erScore = clamp(er / 0.65, 0, 1) * 22;

  // 3. EMA alignment stack (0..22)
  const macroAlign =
    (direction === 'BULLISH' && indicators.ema50 >= indicators.ema200) ||
    (direction === 'BEARISH' && indicators.ema50 <= indicators.ema200);
  const emaAligned =
    (direction === 'BULLISH' && bullEmaStack) ||
    (direction === 'BEARISH' && bearEmaStack);
  const emaScore = emaAligned ? (macroAlign ? 22 : 17) : Math.abs(dirBalance) >= 1.5 ? 8 : 2;

  // 4. Momentum + DI separation (0..12)
  const diSpread = Math.abs(plusDi - minusDi);
  const diScore = clamp(diSpread / 20, 0, 1) * 7;
  const rsiConfirm =
    (direction === 'BULLISH' && indicators.rsi14 >= 54 && indicators.macdHistogram > 0) ||
    (direction === 'BEARISH' && indicators.rsi14 <= 46 && indicators.macdHistogram < 0);
  const momScore = diScore + (rsiConfirm ? 5 : 1);

  // 5. HTF confluence (0..10)
  const targetHtf = direction === 'BULLISH' ? 'LONG' : direction === 'BEARISH' ? 'SHORT' : 'NEUTRAL';
  let htfAlignedCount = 0;
  if (targetHtf !== 'NEUTRAL') {
    if (indicators.h1Bias === targetHtf) htfAlignedCount++;
    if (indicators.h4Bias === targetHtf) htfAlignedCount++;
    if (indicators.d1Bias === targetHtf) htfAlignedCount++;
  }
  const htfScore = htfAlignedCount * 3.33;

  const rawTotal =
    direction === 'NEUTRAL'
      ? Math.min(44, adxScore * 0.6 + erScore * 0.7 + 8)
      : adxScore + erScore + emaScore + momScore + htfScore;

  const score = Math.round(clamp(rawTotal, 6, 99));

  const tier: TrendStrengthTier =
    score >= 70
      ? 'STRONG'
      : score >= 48
        ? 'MODERATE'
        : score >= 28
          ? 'WEAK'
          : 'SIDEWAY';

  const segmentsActive =
    score >= 82 ? 5 : score >= 65 ? 4 : score >= 46 ? 3 : score >= 26 ? 2 : 1;

  const dirWord =
    direction === 'BULLISH' ? 'Tăng' : direction === 'BEARISH' ? 'Giảm' : 'Đi ngang';
  const tierWord =
    tier === 'STRONG'
      ? 'Mạnh'
      : tier === 'MODERATE'
        ? 'Vừa'
        : tier === 'WEAK'
          ? 'Yếu'
          : 'Nhiễu';

  const compactLabelVi =
    tier === 'SIDEWAY' || direction === 'NEUTRAL'
      ? tier === 'SIDEWAY'
        ? 'Sideway'
        : `Giằng co`
      : `${dirWord} ${tierWord}`;

  const tierLabelVi = `Xu hướng ${dirWord} (${tierWord})`;
  const rationale = `ADX14 ${adx.toFixed(1)} · ER ${er.toFixed(2)} · EMA ${emaAligned ? 'Đồng pha' : 'Phân tán'} · HTF ${htfAlignedCount}/3`;

  return {
    score,
    direction,
    tier,
    tierLabelVi,
    compactLabelVi,
    segmentsActive,
    adx14: Number(adx.toFixed(1)),
    kaufmanEr: Number(er.toFixed(2)),
    emaAligned,
    htfAlignedCount,
    rationale,
  };
}
