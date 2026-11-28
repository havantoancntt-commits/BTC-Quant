import {
  formatPreciseZoneOrderLevels,
  isLiquidationZoneApproachingHighDensity,
} from './liquidationHeatmap';
import type {
  LiquidationHeatmapSummary,
  LiquidationPoolCluster,
  TimeframeKey,
} from './types';

export type LiquidationDepthLeverageFilter = 'ALL' | 'HIGH_LEV' | 'MACRO_LEV';

export type LiquidationDepthHuntBias =
  | 'HUNT_SHORT_ABOVE'
  | 'HUNT_LONG_BELOW'
  | 'DEFEND_WICK_TRAP'
  | 'BALANCED_OBSERVE';

export interface LiquidationDepthPoint {
  id: string;
  kind: 'CLUSTER' | 'SPOT_PIVOT';
  side: 'LONG_LIQ' | 'SHORT_LIQ' | 'SPOT';
  leverageTier: '100x' | '50x' | '25x' | '10x' | 'SPOT';
  midPrice: number;
  priceLow: number;
  priceHigh: number;
  priceLabel: string;
  distancePct: number;
  intensity: number;
  poolUsdM: number;
  longPoolUsdM: number | null;
  shortPoolUsdM: number | null;
  longCumulativeUsdM: number | null;
  shortCumulativeUsdM: number | null;
  isHighDensity: boolean;
  isApproaching: boolean;
  isMagnet: boolean;
  timeframeAnchor: TimeframeKey;
  touchesCount: number;
  sourceNote: string;
  frontRunLimitPrice: number;
  clearanceStopPrice: number;
  frontRunFormatted: string;
  clearanceStopFormatted: string;
}

export interface LiquidationDepthProfile {
  spotPrice: number;
  spotLabel: string;
  magnetPrice: number;
  magnetSide: LiquidationHeatmapSummary['magnetSide'];
  magnetDistancePct: number;
  magnetIntensity: number;
  sweepProbabilityPct: number;
  tacticalMode: LiquidationHeatmapSummary['tacticalMode'];
  fundingCrowdSkew: LiquidationHeatmapSummary['fundingCrowdSkew'];
  chartPoints: LiquidationDepthPoint[];
  longLevels: LiquidationDepthPoint[];
  shortLevels: LiquidationDepthPoint[];
  highDensityPockets: LiquidationDepthPoint[];
  primaryTarget: LiquidationDepthPoint | null;
  totalLongLiqUsdM: number;
  totalShortLiqUsdM: number;
  totalDepthUsdM: number;
  maxCumulativeUsdM: number;
  imbalancePct: number;
  huntBias: LiquidationDepthHuntBias;
  huntHeadline: string;
  huntInstruction: string;
}

function formatUniquePriceLabel(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '$0';
  return `$${Math.round(price).toLocaleString('en-US')}`;
}

function matchesLeverageFilter(
  tier: LiquidationPoolCluster['leverageTier'],
  filter: LiquidationDepthLeverageFilter,
): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'HIGH_LEV') return tier === '100x' || tier === '50x';
  return tier === '25x' || tier === '10x';
}

export function computeLiquidationDepthProfile(params: {
  heatmap: LiquidationHeatmapSummary;
  leverageFilter?: LiquidationDepthLeverageFilter;
  highDensityMinIntensity?: number;
}): LiquidationDepthProfile {
  const {
    heatmap,
    leverageFilter = 'ALL',
    highDensityMinIntensity = 68,
  } = params;

  const spotPrice = Number.isFinite(heatmap.spotPrice) && heatmap.spotPrice > 0
    ? heatmap.spotPrice
    : 0;
  const spotLabel = formatUniquePriceLabel(spotPrice);

  const filteredClusters = (heatmap.clusters ?? []).filter((c) =>
    matchesLeverageFilter(c.leverageTier, leverageFilter),
  );

  if (filteredClusters.length === 0 || spotPrice <= 0) {
    return {
      spotPrice,
      spotLabel,
      magnetPrice: heatmap.magnetPrice,
      magnetSide: heatmap.magnetSide,
      magnetDistancePct: heatmap.magnetDistancePct,
      magnetIntensity: heatmap.magnetIntensity,
      sweepProbabilityPct: heatmap.sweepProbabilityPct,
      tacticalMode: heatmap.tacticalMode,
      fundingCrowdSkew: heatmap.fundingCrowdSkew,
      chartPoints: [],
      longLevels: [],
      shortLevels: [],
      highDensityPockets: [],
      primaryTarget: null,
      totalLongLiqUsdM: 0,
      totalShortLiqUsdM: 0,
      totalDepthUsdM: 0,
      maxCumulativeUsdM: 0,
      imbalancePct: 0,
      huntBias: 'BALANCED_OBSERVE',
      huntHeadline: 'Đang đồng bộ thanh khoản hai đầu',
      huntInstruction: 'Chờ đủ cụm thanh lý 10x–100x để hiệu chỉnh chiến lược săn Stop.',
    };
  }

  // Long Liq pools sit below spot: sort descending (nearest to spot first) to accumulate depth outward downward
  const longRaw = filteredClusters
    .filter((c) => c.side === 'LONG_LIQ')
    .sort((a, b) => b.midPrice - a.midPrice);

  // Short Liq pools sit above spot: sort ascending (nearest to spot first) to accumulate depth outward upward
  const shortRaw = filteredClusters
    .filter((c) => c.side === 'SHORT_LIQ')
    .sort((a, b) => a.midPrice - b.midPrice);

  let longRunningCum = 0;
  const longLevels: LiquidationDepthPoint[] = longRaw.map((c) => {
    const pool = Math.max(0, Number.isFinite(c.estimatedPoolUsdM) ? c.estimatedPoolUsdM : 0);
    longRunningCum = Number((longRunningCum + pool).toFixed(1));
    const precise = formatPreciseZoneOrderLevels({
      side: c.side,
      midPrice: c.midPrice,
      priceLow: c.priceLow,
      priceHigh: c.priceHigh,
      spotPrice,
      density: c.intensity,
    });
    return {
      id: c.id,
      kind: 'CLUSTER',
      side: 'LONG_LIQ',
      leverageTier: c.leverageTier,
      midPrice: c.midPrice,
      priceLow: c.priceLow,
      priceHigh: c.priceHigh,
      priceLabel: formatUniquePriceLabel(c.midPrice),
      distancePct: c.distancePct,
      intensity: c.intensity,
      poolUsdM: pool,
      longPoolUsdM: pool,
      shortPoolUsdM: null,
      longCumulativeUsdM: longRunningCum,
      shortCumulativeUsdM: null,
      isHighDensity: c.intensity >= highDensityMinIntensity,
      isApproaching: isLiquidationZoneApproachingHighDensity({
        density: c.intensity,
        distancePct: c.distancePct,
        minDensity: highDensityMinIntensity,
      }),
      isMagnet: c.isMagnet,
      timeframeAnchor: c.timeframeAnchor,
      touchesCount: c.touchesCount,
      sourceNote: c.sourceNote,
      frontRunLimitPrice: precise.frontRunLimitPrice,
      clearanceStopPrice: precise.clearanceStopPrice,
      frontRunFormatted: precise.frontRunFormatted,
      clearanceStopFormatted: precise.clearanceStopFormatted,
    };
  });

  let shortRunningCum = 0;
  const shortLevels: LiquidationDepthPoint[] = shortRaw.map((c) => {
    const pool = Math.max(0, Number.isFinite(c.estimatedPoolUsdM) ? c.estimatedPoolUsdM : 0);
    shortRunningCum = Number((shortRunningCum + pool).toFixed(1));
    const precise = formatPreciseZoneOrderLevels({
      side: c.side,
      midPrice: c.midPrice,
      priceLow: c.priceLow,
      priceHigh: c.priceHigh,
      spotPrice,
      density: c.intensity,
    });
    return {
      id: c.id,
      kind: 'CLUSTER',
      side: 'SHORT_LIQ',
      leverageTier: c.leverageTier,
      midPrice: c.midPrice,
      priceLow: c.priceLow,
      priceHigh: c.priceHigh,
      priceLabel: formatUniquePriceLabel(c.midPrice),
      distancePct: c.distancePct,
      intensity: c.intensity,
      poolUsdM: pool,
      longPoolUsdM: null,
      shortPoolUsdM: pool,
      longCumulativeUsdM: null,
      shortCumulativeUsdM: shortRunningCum,
      isHighDensity: c.intensity >= highDensityMinIntensity,
      isApproaching: isLiquidationZoneApproachingHighDensity({
        density: c.intensity,
        distancePct: c.distancePct,
        minDensity: highDensityMinIntensity,
      }),
      isMagnet: c.isMagnet,
      timeframeAnchor: c.timeframeAnchor,
      touchesCount: c.touchesCount,
      sourceNote: c.sourceNote,
      frontRunLimitPrice: precise.frontRunLimitPrice,
      clearanceStopPrice: precise.clearanceStopPrice,
      frontRunFormatted: precise.frontRunFormatted,
      clearanceStopFormatted: precise.clearanceStopFormatted,
    };
  });

  const spotPivot: LiquidationDepthPoint = {
    id: 'SPOT-PIVOT',
    kind: 'SPOT_PIVOT',
    side: 'SPOT',
    leverageTier: 'SPOT',
    midPrice: spotPrice,
    priceLow: spotPrice,
    priceHigh: spotPrice,
    priceLabel: spotLabel,
    distancePct: 0,
    intensity: 0,
    poolUsdM: 0,
    longPoolUsdM: 0,
    shortPoolUsdM: 0,
    longCumulativeUsdM: 0,
    shortCumulativeUsdM: 0,
    isHighDensity: false,
    isApproaching: false,
    isMagnet: false,
    timeframeAnchor: heatmap.timeframe,
    touchesCount: 0,
    sourceNote: 'Giá Spot hiện tại (Tâm cân bằng thanh khoản)',
    frontRunLimitPrice: spotPrice,
    clearanceStopPrice: spotPrice,
    frontRunFormatted: spotLabel,
    clearanceStopFormatted: spotLabel,
  };

  // Price-ascending chartPoints: deepest Long Liq -> nearest Long Liq -> Spot Pivot -> nearest Short Liq -> highest Short Liq
  const chartPoints: LiquidationDepthPoint[] = [
    ...longLevels.slice().reverse(),
    spotPivot,
    ...shortLevels,
  ];

  const allClusterPoints = [...longLevels, ...shortLevels];
  const highDensityPockets = allClusterPoints
    .filter((p) => p.isHighDensity)
    .sort((a, b) => {
      if (b.intensity !== a.intensity) return b.intensity - a.intensity;
      return Math.abs(a.distancePct) - Math.abs(b.distancePct);
    });

  const magnetPoint = allClusterPoints.find((p) => p.isMagnet) ?? null;
  const primaryTarget = highDensityPockets[0] ?? magnetPoint ?? allClusterPoints[0] ?? null;

  const totalLongLiqUsdM = Number(longRunningCum.toFixed(1));
  const totalShortLiqUsdM = Number(shortRunningCum.toFixed(1));
  const totalDepthUsdM = Number((totalLongLiqUsdM + totalShortLiqUsdM).toFixed(1));
  const maxCumulativeUsdM = Math.max(totalLongLiqUsdM, totalShortLiqUsdM);

  const imbalancePct = totalDepthUsdM > 0
    ? Number((((totalShortLiqUsdM - totalLongLiqUsdM) / totalDepthUsdM) * 100).toFixed(1))
    : 0;

  let huntBias: LiquidationDepthHuntBias = 'BALANCED_OBSERVE';
  let huntHeadline = 'Thanh khoản hai đầu đang cân bằng';
  let huntInstruction = primaryTarget
    ? `Theo dõi cụm ${primaryTarget.leverageTier} tại ${primaryTarget.priceLabel} (${primaryTarget.intensity}/100).`
    : 'Chờ mất cân bằng mật độ để kích hoạt săn thanh khoản.';

  if (heatmap.tacticalMode === 'AVOID_WICK_TRAP') {
    huntBias = 'DEFEND_WICK_TRAP';
    huntHeadline = 'Cảnh báo Quét Râu Sát Spot — Giảm đuổi FOMO';
    if (primaryTarget) {
      huntInstruction = primaryTarget.side === 'SHORT_LIQ'
        ? `Cụm Short ${primaryTarget.leverageTier} sát đỉnh (${primaryTarget.priceLabel}): canh Front-Run ${primaryTarget.frontRunFormatted} hoặc chờ rút râu dưới ${primaryTarget.clearanceStopFormatted}.`
        : `Cụm Long ${primaryTarget.leverageTier} sát đáy (${primaryTarget.priceLabel}): né SL nông, đặt phòng thủ dưới ${primaryTarget.clearanceStopFormatted}.`;
    }
  } else if (heatmap.magnetSide === 'ABOVE_SHORTS' || imbalancePct >= 8) {
    huntBias = 'HUNT_SHORT_ABOVE';
    const target = shortLevels.find((p) => p.isMagnet || p.isHighDensity) ?? shortLevels[0] ?? primaryTarget;
    huntHeadline = target
      ? `Săn Short Liq Trên · ${target.priceLabel} (${target.poolUsdM.toFixed(1)}$M)`
      : 'Ưu tiên Săn Short Liq Phía Trên';
    if (target) {
      huntInstruction = `Kéo Magnet +${Math.abs(target.distancePct).toFixed(2)}% tới cụm ${target.leverageTier} (${target.intensity}/100) · Chốt/Front-run ${target.frontRunFormatted} · SL vượt ${target.clearanceStopFormatted}.`;
    }
  } else if (heatmap.magnetSide === 'BELOW_LONGS' || imbalancePct <= -8) {
    huntBias = 'HUNT_LONG_BELOW';
    const target = longLevels.find((p) => p.isMagnet || p.isHighDensity) ?? longLevels[0] ?? primaryTarget;
    huntHeadline = target
      ? `Săn Long Liq Dưới · ${target.priceLabel} (${target.poolUsdM.toFixed(1)}$M)`
      : 'Ưu tiên Săn Long Liq Phía Dưới';
    if (target) {
      huntInstruction = `Hút thanh khoản ${target.distancePct.toFixed(2)}% về cụm ${target.leverageTier} (${target.intensity}/100) · Đón Limit ${target.frontRunFormatted} · SL dưới ${target.clearanceStopFormatted}.`;
    }
  } else if (primaryTarget) {
    huntHeadline = `Mật độ cao ${primaryTarget.side === 'SHORT_LIQ' ? 'Short' : 'Long'} ${primaryTarget.leverageTier} tại ${primaryTarget.priceLabel}`;
    huntInstruction = `Bể $${primaryTarget.poolUsdM.toFixed(1)}M (${primaryTarget.intensity}/100) · Front-run ${primaryTarget.frontRunFormatted} · Clearance ${primaryTarget.clearanceStopFormatted}.`;
  }

  return {
    spotPrice,
    spotLabel,
    magnetPrice: heatmap.magnetPrice,
    magnetSide: heatmap.magnetSide,
    magnetDistancePct: heatmap.magnetDistancePct,
    magnetIntensity: heatmap.magnetIntensity,
    sweepProbabilityPct: heatmap.sweepProbabilityPct,
    tacticalMode: heatmap.tacticalMode,
    fundingCrowdSkew: heatmap.fundingCrowdSkew,
    chartPoints,
    longLevels,
    shortLevels,
    highDensityPockets,
    primaryTarget,
    totalLongLiqUsdM,
    totalShortLiqUsdM,
    totalDepthUsdM,
    maxCumulativeUsdM,
    imbalancePct,
    huntBias,
    huntHeadline,
    huntInstruction,
  };
}
