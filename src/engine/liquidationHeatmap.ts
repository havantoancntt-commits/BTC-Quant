import type {
  Candle,
  FuturesMarketMetrics,
  HtfContext,
  LiquidationHeatmapSummary,
  LiquidationPoolCluster,
  LiquidationTacticalMode,
  MultiTimeframeLiqRow,
  OrderbookLevel,
  TechnicalIndicators,
  TimeframeKey,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function roundPrice(v: number): number {
  return Number(v.toFixed(2));
}

export function isLiquidationZoneApproachingHighDensity(params: {
  density: number;
  distancePct: number;
  maxDistancePct?: number;
  minDensity?: number;
}): boolean {
  const { density, distancePct, maxDistancePct = 2.25, minDensity = 68 } = params;
  if (!Number.isFinite(density) || !Number.isFinite(distancePct)) return false;
  return density >= minDensity && Math.abs(distancePct) <= maxDistancePct;
}

export interface PreciseZoneOrderLevels {
  isHighDensity: boolean;
  midFormatted: string;
  lowFormatted: string;
  highFormatted: string;
  frontRunLimitPrice: number;
  frontRunFormatted: string;
  clearanceStopPrice: number;
  clearanceStopFormatted: string;
  deltaUsdFormatted: string;
}

function fmtUsd2(v: number): string {
  return `$${v.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPreciseZoneOrderLevels(params: {
  side: 'SHORT_LIQ' | 'LONG_LIQ';
  midPrice: number;
  priceLow: number;
  priceHigh: number;
  spotPrice: number;
  density: number;
}): PreciseZoneOrderLevels {
  const { side, midPrice, priceLow, priceHigh, spotPrice, density } = params;
  const safeMid = Number.isFinite(midPrice) ? midPrice : 0;
  const safeLow = Number.isFinite(priceLow) ? priceLow : safeMid;
  const safeHigh = Number.isFinite(priceHigh) ? priceHigh : safeMid;
  const safeSpot = Number.isFinite(spotPrice) && spotPrice > 0 ? spotPrice : safeMid;

  const frontRunLimitPrice = side === 'SHORT_LIQ' ? safeLow : safeHigh;
  const clearanceStopPrice = side === 'SHORT_LIQ' ? safeHigh : safeLow;
  const deltaUsd = safeMid - safeSpot;
  const deltaUsdFormatted = `${deltaUsd >= 0 ? '+' : '-'}$${Math.abs(deltaUsd).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  return {
    isHighDensity: Number.isFinite(density) && density >= 68,
    midFormatted: fmtUsd2(safeMid),
    lowFormatted: fmtUsd2(safeLow),
    highFormatted: fmtUsd2(safeHigh),
    frontRunLimitPrice: roundPrice(frontRunLimitPrice),
    frontRunFormatted: fmtUsd2(frontRunLimitPrice),
    clearanceStopPrice: roundPrice(clearanceStopPrice),
    clearanceStopFormatted: fmtUsd2(clearanceStopPrice),
    deltaUsdFormatted,
  };
}

interface SwingClusterCandidate {
  price: number;
  side: 'SHORT_LIQ' | 'LONG_LIQ';
  leverageTier: '100x' | '50x' | '25x' | '10x';
  rawWeight: number;
  touches: number;
  tfAnchor: TimeframeKey;
  sourceNote: string;
}

const LEVERAGE_TIERS: Array<{
  tier: '100x' | '50x' | '25x' | '10x';
  offsetFraction: number;
  baseWeight: number;
}> = [
  { tier: '100x', offsetFraction: 0.0085, baseWeight: 68 },
  { tier: '50x', offsetFraction: 0.0175, baseWeight: 84 },
  { tier: '25x', offsetFraction: 0.036, baseWeight: 72 },
  { tier: '10x', offsetFraction: 0.082, baseWeight: 54 },
];

function countWickTouches(candles: Candle[], targetPrice: number, tolerance: number): number {
  let touches = 0;
  for (const c of candles) {
    if (c.low <= targetPrice + tolerance && c.high >= targetPrice - tolerance) {
      touches++;
    }
  }
  return touches;
}

function buildHeatmapUnavailable(
  price: number,
  timeframe: TimeframeKey,
  now: number,
): LiquidationHeatmapSummary {
  return {
    spotPrice: price,
    timeframe,
    magnetPrice: price,
    magnetSide: 'BALANCED',
    magnetDistancePct: 0,
    magnetIntensity: 0,
    nearestShortLiqPrice: price,
    nearestLongLiqPrice: price,
    sweepProbabilityPct: 0,
    fundingCrowdSkew: 'BALANCED',
    tacticalMode: 'NEUTRAL_EQUILIBRIUM',
    tacticalAdvice: 'Chưa đủ dữ liệu nến hợp lệ để dựng bản đồ thanh lý đa khung.',
    sourceKind: 'CANDLE_SWING_STRUCTURAL',
    clusters: [],
    timeframeMatrix: [],
    updatedAt: now,
  };
}

/**
 * Pure causal Multi-Timeframe Liquidation Heatmap & Liquidity Magnet Engine.
 * Maps probable leveraged liquidation clusters (10x/25x/50x/100x) anchored strictly to
 * historical swing highs/lows, Volume Profile POC/VAH/VAL, Pivot S/R, Funding skew, and Depth20.
 */
export function computeMultiTimeframeLiquidationHeatmap(params: {
  candles: Candle[];
  price: number;
  indicators: TechnicalIndicators;
  timeframe?: TimeframeKey;
  htfContext?: HtfContext;
  futuresMetrics?: FuturesMarketMetrics;
  orderbookBids?: OrderbookLevel[];
  orderbookAsks?: OrderbookLevel[];
  now?: number;
}): LiquidationHeatmapSummary {
  const {
    candles,
    price,
    indicators,
    timeframe = '15m',
    htfContext,
    futuresMetrics,
    orderbookBids = [],
    orderbookAsks = [],
    now = Date.now(),
  } = params;

  if (!indicators.dataValid || !Number.isFinite(price) || price <= 0 || candles.length < 20) {
    return buildHeatmapUnavailable(Number.isFinite(price) ? price : 0, timeframe, now);
  }

  const lookback = candles.slice(-120);
  const atr = Math.max(indicators.atr14, price * 0.0025);
  const tolerance = Math.max(atr * 0.45, price * 0.0022);

  // Estimate market scale (in $M notional per pool) cleanly from OI or 24h bar volume
  const avgVolBtc =
    lookback.reduce((sum, c) => sum + (Number.isFinite(c.volume) ? c.volume : 0), 0) /
    Math.max(1, lookback.length);
  const oiUsdM =
    futuresMetrics?.openInterestUsd && futuresMetrics.openInterestUsd > 0
      ? futuresMetrics.openInterestUsd / 1_000_000
      : null;
  const basePoolScaleUsdM = oiUsdM
    ? clamp(oiUsdM * 0.009, 8, 120)
    : clamp((avgVolBtc * price) / 1_000_000 * 1.4, 4, 65);

  // Funding Rate Crowd Skew: positive funding -> crowded longs -> hotter Long Liq pools below
  const funding = futuresMetrics?.lastFundingRate ?? indicators.fundingRate;
  const fundingCrowdSkew: LiquidationHeatmapSummary['fundingCrowdSkew'] =
    funding !== null && funding >= 0.00025
      ? 'LONG_CROWDED'
      : funding !== null && funding <= -0.00015
        ? 'SHORT_CROWDED'
        : 'BALANCED';

  const longCrowdBoost = fundingCrowdSkew === 'LONG_CROWDED' ? 1.24 : fundingCrowdSkew === 'SHORT_CROWDED' ? 0.92 : 1.0;
  const shortCrowdBoost = fundingCrowdSkew === 'SHORT_CROWDED' ? 1.26 : fundingCrowdSkew === 'LONG_CROWDED' ? 0.94 : 1.0;

  // Orderbook Depth wall boost near specific levels (if real EXCHANGE_DEPTH is attached)
  const hasDepth = indicators.orderbookSource === 'EXCHANGE_DEPTH' && (orderbookBids.length > 0 || orderbookAsks.length > 0);
  const hasFuturesOi = Boolean(oiUsdM && oiUsdM > 0);
  const sourceKind: LiquidationHeatmapSummary['sourceKind'] = hasFuturesOi
    ? 'FUTURES_OI_DEPTH'
    : hasDepth
      ? 'SPOT_ORDERBOOK_STRUCTURAL'
      : 'CANDLE_SWING_STRUCTURAL';

  const findDepthBoost = (targetPrice: number, side: 'SHORT_LIQ' | 'LONG_LIQ'): number => {
    if (!hasDepth) return 1;
    const levels = side === 'SHORT_LIQ' ? orderbookAsks : orderbookBids;
    if (levels.length === 0) return 1;
    const nearbyQty = levels
      .filter((lvl) => Math.abs(lvl.price - targetPrice) / price <= 0.0065)
      .reduce((sum, lvl) => sum + lvl.qty, 0);
    const totalSideQty = levels.reduce((sum, lvl) => sum + lvl.qty, 0);
    if (totalSideQty <= 0) return 1;
    const ratio = nearbyQty / totalSideQty;
    return ratio >= 0.18 ? 1.22 : ratio >= 0.08 ? 1.1 : 1;
  };

  // Derive causal swing highs & lows across sliding windows (recent 20, 50, 120 bars)
  const w20 = lookback.slice(-20);
  const w50 = lookback.slice(-50);
  const recentHigh20 = Math.max(...w20.map((c) => c.high));
  const recentLow20 = Math.min(...w20.map((c) => c.low));
  const swingHigh50 = Math.max(...w50.map((c) => c.high));
  const swingLow50 = Math.min(...w50.map((c) => c.low));
  const macroHigh120 = Math.max(...lookback.map((c) => c.high));
  const macroLow120 = Math.min(...lookback.map((c) => c.low));

  const resAnchor =
    indicators.srLevels.resistances.find((r) => r > price) ?? Math.max(recentHigh20, indicators.volumeProfile.vah);
  const supAnchor =
    indicators.srLevels.supports.find((s) => s < price) ?? Math.min(recentLow20, indicators.volumeProfile.val);

  const candidates: SwingClusterCandidate[] = [];

  // Build Short Liquidation clusters above Spot (from tight 100x stops to 10x macro stops)
  const shortAnchors: Array<{
    tier: '100x' | '50x' | '25x' | '10x';
    anchorPrice: number;
    tf: TimeframeKey;
    note: string;
    tierWeight: number;
  }> = [
    {
      tier: '100x',
      anchorPrice: Math.max(price * (1 + LEVERAGE_TIERS[0].offsetFraction), Math.min(recentHigh20 * 1.0015, price * 1.014)),
      tf: timeframe,
      note: 'Cụm Stop Short 100x sát đỉnh gần',
      tierWeight: LEVERAGE_TIERS[0].baseWeight,
    },
    {
      tier: '50x',
      anchorPrice: Math.max(price * (1 + LEVERAGE_TIERS[1].offsetFraction), Math.min(resAnchor * 1.0035, price * 1.028)),
      tf: '1h',
      note: 'Thanh lý Short 50x trên VAH / Kháng cự H1',
      tierWeight: LEVERAGE_TIERS[1].baseWeight + (resAnchor > price ? 10 : 0),
    },
    {
      tier: '25x',
      anchorPrice: Math.max(price * (1 + LEVERAGE_TIERS[2].offsetFraction), Math.min(swingHigh50 * 1.004, price * 1.052)),
      tf: '4h',
      note: 'Bể thanh lý Short 25x trên Swing High H4',
      tierWeight: LEVERAGE_TIERS[2].baseWeight,
    },
    {
      tier: '10x',
      anchorPrice: Math.max(price * (1 + LEVERAGE_TIERS[3].offsetFraction), Math.min(macroHigh120 * 1.006, price * 1.098)),
      tf: '1d',
      note: 'Cụm thanh lý Short 10x vùng Đỉnh D1',
      tierWeight: LEVERAGE_TIERS[3].baseWeight,
    },
  ];

  // Build Long Liquidation clusters below Spot
  const longAnchors: Array<{
    tier: '100x' | '50x' | '25x' | '10x';
    anchorPrice: number;
    tf: TimeframeKey;
    note: string;
    tierWeight: number;
  }> = [
    {
      tier: '100x',
      anchorPrice: Math.min(price * (1 - LEVERAGE_TIERS[0].offsetFraction), Math.max(recentLow20 * 0.9985, price * 0.986)),
      tf: timeframe,
      note: 'Cụm Stop Long 100x sát đáy gần',
      tierWeight: LEVERAGE_TIERS[0].baseWeight,
    },
    {
      tier: '50x',
      anchorPrice: Math.min(price * (1 - LEVERAGE_TIERS[1].offsetFraction), Math.max(supAnchor * 0.9965, price * 0.972)),
      tf: '1h',
      note: 'Thanh lý Long 50x dưới VAL / Hỗ trợ H1',
      tierWeight: LEVERAGE_TIERS[1].baseWeight + (supAnchor < price ? 10 : 0),
    },
    {
      tier: '25x',
      anchorPrice: Math.min(price * (1 - LEVERAGE_TIERS[2].offsetFraction), Math.max(swingLow50 * 0.996, price * 0.948)),
      tf: '4h',
      note: 'Bể thanh lý Long 25x dưới Swing Low H4',
      tierWeight: LEVERAGE_TIERS[2].baseWeight,
    },
    {
      tier: '10x',
      anchorPrice: Math.min(price * (1 - LEVERAGE_TIERS[3].offsetFraction), Math.max(macroLow120 * 0.994, price * 0.902)),
      tf: '1d',
      note: 'Cụm thanh lý Long 10x vùng Đáy D1',
      tierWeight: LEVERAGE_TIERS[3].baseWeight,
    },
  ];

  // Ensure strict monotonic price spacing between leverage tiers
  let prevShort = price * 1.0035;
  for (const s of shortAnchors) {
    const p = Math.max(prevShort * 1.0045, s.anchorPrice);
    prevShort = p;
    const touches = countWickTouches(lookback, p, tolerance);
    const proximityFactor = clamp(1.18 - Math.abs(p - price) / price * 4.5, 0.72, 1.18);
    const rawWeight =
      (s.tierWeight + touches * 4.5) *
      shortCrowdBoost *
      proximityFactor *
      findDepthBoost(p, 'SHORT_LIQ');
    candidates.push({
      price: roundPrice(p),
      side: 'SHORT_LIQ',
      leverageTier: s.tier,
      rawWeight,
      touches,
      tfAnchor: s.tf,
      sourceNote: s.note,
    });
  }

  let prevLong = price * 0.9965;
  for (const l of longAnchors) {
    const p = Math.min(prevLong * 0.9955, l.anchorPrice);
    prevLong = p;
    const touches = countWickTouches(lookback, p, tolerance);
    const proximityFactor = clamp(1.18 - Math.abs(price - p) / price * 4.5, 0.72, 1.18);
    const rawWeight =
      (l.tierWeight + touches * 4.5) *
      longCrowdBoost *
      proximityFactor *
      findDepthBoost(p, 'LONG_LIQ');
    candidates.push({
      price: roundPrice(p),
      side: 'LONG_LIQ',
      leverageTier: l.tier,
      rawWeight,
      touches,
      tfAnchor: l.tf,
      sourceNote: l.note,
    });
  }

  const maxRaw = Math.max(...candidates.map((c) => c.rawWeight), 1);
  // Pick primary Liquidity Magnet among 100x/50x/25x clusters (closest strong gravity pool)
  let magnetCandidate = candidates[0];
  let bestMagnetScore = -1;
  for (const c of candidates) {
    const distAbsPct = Math.abs((c.price - price) / price) * 100;
    const gravity = c.rawWeight / Math.pow(Math.max(0.45, distAbsPct), 0.42);
    if (gravity > bestMagnetScore) {
      bestMagnetScore = gravity;
      magnetCandidate = c;
    }
  }

  const bandHalf = Math.max(atr * 0.35, price * 0.0018);
  const clusters: LiquidationPoolCluster[] = candidates
    .map((c, idx) => {
      const intensity = Math.round(clamp((c.rawWeight / maxRaw) * 96, 18, 99));
      const distancePct = Number((((c.price - price) / price) * 100).toFixed(2));
      const estPoolUsdM = Number(((intensity / 100) * basePoolScaleUsdM).toFixed(1));
      return {
        id: `${c.side}-${c.leverageTier}-${idx}`,
        side: c.side,
        leverageTier: c.leverageTier,
        priceLow: roundPrice(c.price - bandHalf),
        priceHigh: roundPrice(c.price + bandHalf),
        midPrice: c.price,
        distancePct,
        intensity,
        estimatedPoolUsdM: estPoolUsdM,
        touchesCount: c.touches,
        timeframeAnchor: c.tfAnchor,
        isMagnet: c === magnetCandidate,
        sourceNote: c.sourceNote,
      };
    })
    .sort((a, b) => b.midPrice - a.midPrice);

  const shortClustersAsc = clusters
    .filter((c) => c.side === 'SHORT_LIQ')
    .sort((a, b) => a.midPrice - b.midPrice);
  const longClustersDesc = clusters
    .filter((c) => c.side === 'LONG_LIQ')
    .sort((a, b) => b.midPrice - a.midPrice);

  const nearestShort = shortClustersAsc[0];
  const nearestLong = longClustersDesc[0];
  const magnetCluster = clusters.find((c) => c.isMagnet) ?? nearestShort ?? nearestLong;

  const magnetSide: LiquidationHeatmapSummary['magnetSide'] =
    !magnetCluster
      ? 'BALANCED'
      : magnetCluster.side === 'SHORT_LIQ'
        ? 'ABOVE_SHORTS'
        : 'BELOW_LONGS';

  const distShortAtr = nearestShort ? Math.abs(nearestShort.midPrice - price) / atr : 3;
  const distLongAtr = nearestLong ? Math.abs(price - nearestLong.midPrice) / atr : 3;
  const minPoolAtr = Math.min(distShortAtr, distLongAtr);

  const hasSweep = indicators.sweepSignal !== 'NONE';
  const wickRatio = indicators.wickRejectionRatio ?? 0;

  let sweepProbabilityPct = Math.round(
    clamp(
      (magnetCluster ? magnetCluster.intensity * 0.55 : 30) +
        (minPoolAtr < 1.0 ? 22 : minPoolAtr < 1.8 ? 10 : 0) +
        (hasSweep ? 14 : wickRatio * 18),
      15,
      96,
    ),
  );

  // Determine Tactical Stance for the 8-Agent Council
  let tacticalMode: LiquidationTacticalMode = 'NEUTRAL_EQUILIBRIUM';
  let tacticalAdvice =
    'Thanh khoản hai đầu đang cân bằng — Hội đồng ưu tiên cấu trúc xu hướng chuẩn.';

  if (
    hasSweep &&
    ((indicators.sweepSignal === 'BULL_SWEEP' && distLongAtr <= 1.8) ||
      (indicators.sweepSignal === 'BEAR_SWEEP' && distShortAtr <= 1.8) ||
      wickRatio >= 0.42)
  ) {
    tacticalMode = 'HUNT_RECLAIM';
    sweepProbabilityPct = Math.max(sweepProbabilityPct, 74);
    tacticalAdvice =
      indicators.sweepSignal === 'BULL_SWEEP'
        ? `Vừa quét râu cụm Long Liq ($${nearestLong?.midPrice.toLocaleString('en-US')}) & rút chân hồi phục — kích hoạt Săn Hồi phục LONG.`
        : `Vừa quét râu cụm Short Liq ($${nearestShort?.midPrice.toLocaleString('en-US')}) & từ chối đỉnh — kích hoạt Săn Hồi phục SHORT.`;
  } else if (
    (distShortAtr < 0.85 && nearestShort && nearestShort.intensity >= 72) ||
    (distLongAtr < 0.85 && nearestLong && nearestLong.intensity >= 72)
  ) {
    tacticalMode = 'AVOID_WICK_TRAP';
    if (distShortAtr <= distLongAtr && nearestShort) {
      tacticalAdvice = `Cảnh báo Quét Râu Đỉnh: Cụm Short Liq ${nearestShort.leverageTier} ($${nearestShort.midPrice.toLocaleString('en-US')}, +${nearestShort.distancePct}%) chỉ cách ${distShortAtr.toFixed(1)}x ATR — tránh FOMO đuổi LONG sát tường thanh lý.`;
    } else if (nearestLong) {
      tacticalAdvice = `Cảnh báo Quét Râu Đáy: Cụm Long Liq ${nearestLong.leverageTier} ($${nearestLong.midPrice.toLocaleString('en-US')}, ${nearestLong.distancePct}%) chỉ cách ${distLongAtr.toFixed(1)}x ATR — cẩn trọng bẫy quét SL dưới đáy.`;
    }
  } else if (magnetCluster && magnetCluster.intensity >= 65 && Math.abs(magnetCluster.distancePct) >= 0.7) {
    tacticalMode = 'MAGNET_PULL';
    tacticalAdvice =
      magnetSide === 'ABOVE_SHORTS'
        ? `Liquidity Magnet đang hút giá lên cụm Short Liq ${magnetCluster.leverageTier} tại $${magnetCluster.midPrice.toLocaleString('en-US')} (+${magnetCluster.distancePct}%, ${magnetCluster.intensity}/100).`
        : `Liquidity Magnet đang hút giá xuống cụm Long Liq ${magnetCluster.leverageTier} tại $${magnetCluster.midPrice.toLocaleString('en-US')} (${magnetCluster.distancePct}%, ${magnetCluster.intensity}/100).`;
  }

  // Multi-Timeframe Stop-Hunt Matrix (15m, 1h, 4h, 1d)
  const tfSpecs: Array<{
    tf: TimeframeKey;
    label: string;
    bias: 'LONG' | 'SHORT' | 'NEUTRAL';
    shortTierIdx: number;
    longTierIdx: number;
  }> = [
    {
      tf: '15m',
      label: '15m (Intraday)',
      bias: indicators.structureBias === 'BULLISH' ? 'LONG' : indicators.structureBias === 'BEARISH' ? 'SHORT' : 'NEUTRAL',
      shortTierIdx: 0,
      longTierIdx: 0,
    },
    {
      tf: '1h',
      label: '1h (Sóng Phiên)',
      bias: htfContext?.h1Bias ?? indicators.h1Bias,
      shortTierIdx: 1,
      longTierIdx: 1,
    },
    {
      tf: '4h',
      label: '4h (Swing Cấu trúc)',
      bias: htfContext?.h4Bias ?? indicators.h4Bias,
      shortTierIdx: 2,
      longTierIdx: 2,
    },
    {
      tf: '1d',
      label: '1d (Vĩ mô Ngày)',
      bias: htfContext?.d1Bias ?? indicators.d1Bias,
      shortTierIdx: 3,
      longTierIdx: 3,
    },
  ];

  const timeframeMatrix: MultiTimeframeLiqRow[] = tfSpecs.map((spec) => {
    const sCluster = shortClustersAsc[spec.shortTierIdx] ?? nearestShort;
    const lCluster = longClustersDesc[spec.longTierIdx] ?? nearestLong;
    const shortPrice = sCluster?.midPrice ?? price * 1.015;
    const longPrice = lCluster?.midPrice ?? price * 0.985;
    const sDist = Number((((shortPrice - price) / price) * 100).toFixed(2));
    const lDist = Number((((longPrice - price) / price) * 100).toFixed(2));
    const sInt = sCluster?.intensity ?? 55;
    const lInt = lCluster?.intensity ?? 55;
    const maxInt = Math.max(sInt, lInt);
    const minAbsDist = Math.min(Math.abs(sDist), Math.abs(lDist));

    const stopHuntRisk: MultiTimeframeLiqRow['stopHuntRisk'] =
      (maxInt >= 82 && minAbsDist <= 2.2) || (spec.tf === '15m' && tacticalMode === 'AVOID_WICK_TRAP')
        ? 'EXTREME'
        : maxInt >= 68 || minAbsDist <= 3.5
          ? 'ELEVATED'
          : 'BALANCED';

    let agentActionNote = 'Giữ cấu trúc chuẩn';
    if (stopHuntRisk === 'EXTREME') {
      agentActionNote =
        sInt >= lInt
          ? 'Né đuổi đỉnh / Canh hồi pullback'
          : 'Đặt SL sâu dưới cụm Sweep';
    } else if (hasSweep && spec.tf === '15m') {
      agentActionNote = 'Xác nhận Hấp thụ Sweep';
    } else if (spec.bias === 'LONG' && sInt > lInt) {
      agentActionNote = 'Magnet kéo mục tiêu TP trên';
    } else if (spec.bias === 'SHORT' && lInt > sInt) {
      agentActionNote = 'Magnet kéo mục tiêu TP dưới';
    }

    return {
      timeframe: spec.tf,
      label: spec.label,
      bias: spec.bias,
      nearestShortLiqPrice: shortPrice,
      nearestLongLiqPrice: longPrice,
      shortDistPct: sDist,
      longDistPct: lDist,
      shortIntensity: sInt,
      longIntensity: lInt,
      stopHuntRisk,
      agentActionNote,
    };
  });

  return {
    spotPrice: roundPrice(price),
    timeframe,
    magnetPrice: magnetCluster?.midPrice ?? roundPrice(price),
    magnetSide,
    magnetDistancePct: magnetCluster?.distancePct ?? 0,
    magnetIntensity: magnetCluster?.intensity ?? 50,
    nearestShortLiqPrice: nearestShort?.midPrice ?? roundPrice(price * 1.01),
    nearestLongLiqPrice: nearestLong?.midPrice ?? roundPrice(price * 0.99),
    sweepProbabilityPct,
    fundingCrowdSkew,
    tacticalMode,
    tacticalAdvice,
    sourceKind,
    clusters,
    timeframeMatrix,
    updatedAt: now,
  };
}
