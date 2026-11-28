import { computeMultiTimeframeLiquidationHeatmap } from './liquidationHeatmap';
import type {
  Candle,
  FuturesMarketMetrics,
  HtfContext,
  LiquidationHeatmapSummary,
  OrderbookLevel,
  Position,
  TechnicalIndicators,
  TimeframeKey,
} from './types';

export type RiskHeatmapFilter = 'ALL' | 'SHORT_LIQ' | 'LONG_LIQ' | 'HIGH_RISK';
export type RiskZoneLevel = 'EXTREME' | 'HIGH' | 'MODERATE' | 'LOW';
export type HtfBias = 'LONG' | 'SHORT' | 'NEUTRAL';

export interface RiskHeatmapTfCell {
  timeframe: '15m' | '1h' | '4h' | '1d';
  label: string;
  intensity: number; // 0..100
  bias: HtfBias;
  alignedPressure: boolean;
}

export interface RiskHeatmapZoneRow {
  id: string;
  side: 'SHORT_LIQ' | 'LONG_LIQ';
  leverageTier: '100x' | '50x' | '25x' | '10x';
  priceLow: number;
  priceHigh: number;
  midPrice: number;
  distancePct: number;
  estimatedPoolUsdM: number;
  isMagnet: boolean;
  nearH1Ema50: boolean;
  containsActiveStopLoss: boolean;
  containsActiveEntry: boolean;
  timeframeAnchor: TimeframeKey;
  cells: RiskHeatmapTfCell[];
  confluenceRisk: number; // 0..100
  riskLevel: RiskZoneLevel;
  advisoryNote: string;
}

export interface HtfTimelineChip {
  timeframe: 'm5' | '1h' | '4h' | '1d';
  label: string;
  bias: HtfBias;
  rsi14: number | null;
  emaSlow: number | null;
  candleCount: number;
  sufficientData: boolean;
}

export interface HtfRiskHeatmapModel {
  spotPrice: number;
  htfSource: string;
  h1Rsi: number;
  h1Ema50: number;
  h1EmaDistancePct: number;
  overallRiskScore: number;
  highRiskZoneCount: number;
  peakZone: RiskHeatmapZoneRow | null;
  slConflictZone: RiskHeatmapZoneRow | null;
  htfChips: HtfTimelineChip[];
  rows: RiskHeatmapZoneRow[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function classifyRiskLevel(score: number): RiskZoneLevel {
  if (score >= 80) return 'EXTREME';
  if (score >= 65) return 'HIGH';
  if (score >= 45) return 'MODERATE';
  return 'LOW';
}

export function filterRiskHeatmapRows(
  rows: RiskHeatmapZoneRow[],
  filter: RiskHeatmapFilter,
): RiskHeatmapZoneRow[] {
  if (filter === 'SHORT_LIQ') return rows.filter((r) => r.side === 'SHORT_LIQ');
  if (filter === 'LONG_LIQ') return rows.filter((r) => r.side === 'LONG_LIQ');
  if (filter === 'HIGH_RISK') return rows.filter((r) => r.confluenceRisk >= 65);
  return rows;
}

export function computeHtfRiskHeatmap(params: {
  heatmap?: LiquidationHeatmapSummary | null;
  candles?: Candle[];
  price?: number;
  indicators: TechnicalIndicators;
  timeframe?: TimeframeKey;
  htfContext?: HtfContext;
  futuresMetrics?: FuturesMarketMetrics;
  orderbookBids?: OrderbookLevel[];
  orderbookAsks?: OrderbookLevel[];
  activePosition?: Position | null;
}): HtfRiskHeatmapModel {
  const {
    heatmap,
    candles = [],
    price,
    indicators,
    timeframe = '15m',
    htfContext,
    futuresMetrics,
    orderbookBids,
    orderbookAsks,
    activePosition = null,
  } = params;

  const fallbackPrice =
    Number.isFinite(price) && (price ?? 0) > 0
      ? (price as number)
      : candles[candles.length - 1]?.close ?? indicators.ema21;

  const resolvedHeatmap =
    heatmap && heatmap.clusters.length > 0
      ? heatmap
      : computeMultiTimeframeLiquidationHeatmap({
          candles,
          price: fallbackPrice,
          indicators,
          timeframe,
          htfContext,
          futuresMetrics,
          orderbookBids,
          orderbookAsks,
        });

  const spotPrice = resolvedHeatmap.spotPrice > 0 ? resolvedHeatmap.spotPrice : fallbackPrice;
  const h1Rsi = htfContext?.h1Rsi ?? indicators.rsi14;
  const h1Ema50 =
    htfContext?.h1Ema50 && htfContext.h1Ema50 > 0 ? htfContext.h1Ema50 : indicators.ema50;
  const h1EmaDistancePct =
    spotPrice > 0 && h1Ema50 > 0
      ? Number((((h1Ema50 - spotPrice) / spotPrice) * 100).toFixed(2))
      : 0;

  const m5Bias: HtfBias = htfContext?.m5Bias ?? indicators.m5Bias ?? 'NEUTRAL';
  const h1Bias: HtfBias = htfContext?.h1Bias ?? indicators.h1Bias ?? 'NEUTRAL';
  const h4Bias: HtfBias = htfContext?.h4Bias ?? indicators.h4Bias ?? 'NEUTRAL';
  const d1Bias: HtfBias = htfContext?.d1Bias ?? indicators.d1Bias ?? 'NEUTRAL';

  const tf15mBias: HtfBias =
    indicators.structureBias === 'BULLISH'
      ? 'LONG'
      : indicators.structureBias === 'BEARISH'
        ? 'SHORT'
        : m5Bias;

  const htfSource =
    htfContext?.source ??
    (indicators.htfSource === 'EXCHANGE_KLINES'
      ? 'EXCHANGE_KLINES'
      : indicators.htfSource === 'RESAMPLED_M15'
        ? 'RESAMPLED_M15'
        : 'ESTIMATED_LOCAL');

  const htfChips: HtfTimelineChip[] = [
    {
      timeframe: 'm5',
      label: 'M5 / Intraday',
      bias: m5Bias,
      rsi14: htfContext?.timeframes?.['5m']?.rsi14 ?? null,
      emaSlow: htfContext?.timeframes?.['5m']?.emaSlow ?? null,
      candleCount: htfContext?.timeframes?.['5m']?.candleCount ?? 0,
      sufficientData: htfContext?.timeframes?.['5m']?.sufficientData ?? false,
    },
    {
      timeframe: '1h',
      label: 'H1 · Phiên',
      bias: h1Bias,
      rsi14: htfContext?.timeframes?.['1h']?.rsi14 ?? h1Rsi,
      emaSlow: htfContext?.timeframes?.['1h']?.emaSlow ?? h1Ema50,
      candleCount: htfContext?.timeframes?.['1h']?.candleCount ?? 0,
      sufficientData: htfContext?.timeframes?.['1h']?.sufficientData ?? Boolean(htfContext),
    },
    {
      timeframe: '4h',
      label: 'H4 · Cấu trúc',
      bias: h4Bias,
      rsi14: htfContext?.timeframes?.['4h']?.rsi14 ?? null,
      emaSlow: htfContext?.timeframes?.['4h']?.emaSlow ?? null,
      candleCount: htfContext?.timeframes?.['4h']?.candleCount ?? 0,
      sufficientData: htfContext?.timeframes?.['4h']?.sufficientData ?? Boolean(htfContext),
    },
    {
      timeframe: '1d',
      label: 'D1 · Vĩ mô',
      bias: d1Bias,
      rsi14: htfContext?.timeframes?.['1d']?.rsi14 ?? null,
      emaSlow: htfContext?.timeframes?.['1d']?.emaSlow ?? null,
      candleCount: htfContext?.timeframes?.['1d']?.candleCount ?? 0,
      sufficientData: htfContext?.timeframes?.['1d']?.sufficientData ?? Boolean(htfContext),
    },
  ];

  if (resolvedHeatmap.clusters.length === 0 || spotPrice <= 0) {
    return {
      spotPrice,
      htfSource,
      h1Rsi,
      h1Ema50,
      h1EmaDistancePct,
      overallRiskScore: 0,
      highRiskZoneCount: 0,
      peakZone: null,
      slConflictZone: null,
      htfChips,
      rows: [],
    };
  }

  const tfCols: Array<{
    timeframe: '15m' | '1h' | '4h' | '1d';
    label: string;
    bias: HtfBias;
    weight: number;
  }> = [
    { timeframe: '15m', label: 'M15', bias: tf15mBias, weight: 0.24 },
    { timeframe: '1h', label: 'H1', bias: h1Bias, weight: 0.32 },
    { timeframe: '4h', label: 'H4', bias: h4Bias, weight: 0.26 },
    { timeframe: '1d', label: 'D1', bias: d1Bias, weight: 0.18 },
  ];

  const rows: RiskHeatmapZoneRow[] = resolvedHeatmap.clusters
    .map((cluster) => {
      const nearH1Ema50 =
        h1Ema50 > 0 && Math.abs(cluster.midPrice - h1Ema50) / spotPrice <= 0.008;

      const containsActiveStopLoss = Boolean(
        activePosition &&
          activePosition.stopLoss >= cluster.priceLow * 0.996 &&
          activePosition.stopLoss <= cluster.priceHigh * 1.004,
      );
      const containsActiveEntry = Boolean(
        activePosition &&
          activePosition.entryPrice >= cluster.priceLow * 0.996 &&
          activePosition.entryPrice <= cluster.priceHigh * 1.004,
      );

      const cells: RiskHeatmapTfCell[] = tfCols.map((col) => {
        // Directional sweep pressure: bullish HTF bias threatens overhead SHORT_LIQ; bearish threatens BELOW LONG_LIQ
        const alignedPressure =
          (cluster.side === 'SHORT_LIQ' && col.bias === 'LONG') ||
          (cluster.side === 'LONG_LIQ' && col.bias === 'SHORT');

        const counterTrendExhaustion =
          col.timeframe === '1h' &&
          ((cluster.side === 'SHORT_LIQ' && h1Rsi >= 66) ||
            (cluster.side === 'LONG_LIQ' && h1Rsi <= 34));

        const anchorMatch =
          cluster.timeframeAnchor === col.timeframe ||
          (col.timeframe === '15m' &&
            (cluster.timeframeAnchor === '1m' ||
              cluster.timeframeAnchor === '5m' ||
              cluster.timeframeAnchor === '30m'));

        const distanceDecay = clamp(1 - Math.abs(cluster.distancePct) / 11, 0.45, 1.05);

        let cellScore =
          cluster.intensity * (0.62 + 0.34 * distanceDecay) +
          (alignedPressure ? 14 : col.bias === 'NEUTRAL' ? 3 : -6) +
          (anchorMatch ? 12 : 0) +
          (col.timeframe === '1h' && nearH1Ema50 ? 11 : 0) +
          (counterTrendExhaustion ? 9 : 0) +
          (cluster.isMagnet ? 7 : 0);

        cellScore = Math.round(clamp(cellScore, 12, 99));

        return {
          timeframe: col.timeframe,
          label: col.label,
          intensity: cellScore,
          bias: col.bias,
          alignedPressure,
        };
      });

      const weightedSum = cells.reduce(
        (sum, cell, idx) => sum + cell.intensity * tfCols[idx].weight,
        0,
      );
      const confluenceRisk = Math.round(
        clamp(weightedSum + (cluster.isMagnet ? 5 : 0) + (nearH1Ema50 ? 4 : 0), 15, 99),
      );
      const riskLevel = classifyRiskLevel(confluenceRisk);

      const alignedTfs = cells.filter((c) => c.alignedPressure).map((c) => c.label);
      let advisoryNote = cluster.sourceNote;
      if (containsActiveStopLoss) {
        advisoryNote = `Cảnh báo: Stop-Loss vị thế đang nằm trong vùng quét thanh lý ${cluster.leverageTier}. Cân nhắc nới SL ra ngoài rìa bể.`;
      } else if (riskLevel === 'EXTREME') {
        advisoryNote =
          cluster.side === 'SHORT_LIQ'
            ? `Mật độ Short Liq cực đại (${alignedTfs.length > 0 ? `áp lực từ ${alignedTfs.join('/')}` : 'gần Spot'}): rủi ro quét râu đỉnh cao.`
            : `Mật độ Long Liq cực đại (${alignedTfs.length > 0 ? `áp lực từ ${alignedTfs.join('/')}` : 'gần Spot'}): rủi ro quét râu đáy cao.`;
      } else if (nearH1Ema50) {
        advisoryNote = `${cluster.sourceNote} · Hợp lưu sát H1 EMA50 ($${Math.round(h1Ema50).toLocaleString('en-US')}).`;
      }

      return {
        id: cluster.id,
        side: cluster.side,
        leverageTier: cluster.leverageTier,
        priceLow: cluster.priceLow,
        priceHigh: cluster.priceHigh,
        midPrice: cluster.midPrice,
        distancePct: cluster.distancePct,
        estimatedPoolUsdM: cluster.estimatedPoolUsdM,
        isMagnet: cluster.isMagnet,
        nearH1Ema50,
        containsActiveStopLoss,
        containsActiveEntry,
        timeframeAnchor: cluster.timeframeAnchor,
        cells,
        confluenceRisk,
        riskLevel,
        advisoryNote,
      };
    })
    .sort((a, b) => b.midPrice - a.midPrice);

  const highRiskZones = rows.filter((r) => r.confluenceRisk >= 65);
  const peakZone = [...rows].sort((a, b) => b.confluenceRisk - a.confluenceRisk)[0] ?? null;
  const slConflictZone =
    rows.find((r) => r.containsActiveStopLoss && r.confluenceRisk >= 65) ??
    rows.find((r) => r.containsActiveStopLoss) ??
    null;

  const top3 = [...rows].sort((a, b) => b.confluenceRisk - a.confluenceRisk).slice(0, 3);
  const overallRiskScore =
    top3.length > 0
      ? Math.round(top3.reduce((s, r) => s + r.confluenceRisk, 0) / top3.length)
      : 0;

  return {
    spotPrice,
    htfSource,
    h1Rsi,
    h1Ema50,
    h1EmaDistancePct,
    overallRiskScore,
    highRiskZoneCount: highRiskZones.length,
    peakZone,
    slConflictZone,
    htfChips,
    rows,
  };
}
