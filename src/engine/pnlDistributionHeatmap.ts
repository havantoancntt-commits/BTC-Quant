import {
  createSeededRng,
  generateNextSimulatedCandle,
  getTimeframeMeta,
} from './indicators';
import {
  createInitialRiskAccountState,
  DEFAULT_STRATEGY_CONFIG,
  normalizeAgentWeights,
  runPipelineCycle,
} from './multiAgentEngine';
import type {
  AgentId,
  Candle,
  ClosedTrade,
  MarketScenario,
  MarketVenue,
  PendingAutoOrder,
  Position,
  StrategyConfig,
  TimeframeKey,
} from './types';

export type VolatilityBucketId =
  | 'COMPRESSED'
  | 'NORMAL'
  | 'ELEVATED'
  | 'EXTREME_SPIKE';

export type PnlHeatmapMetric =
  | 'NET_PNL'
  | 'AVG_R'
  | 'WIN_RATE'
  | 'PROFIT_FACTOR';

export type PnlHeatmapSourceMode = 'ENGINE_MULTI_TF' | 'LIVE_SESSION' | 'BLENDED';

export interface VolatilityBucketMeta {
  id: VolatilityBucketId;
  shortLabel: string;
  labelVi: string;
  bandLabel: string;
  description: string;
}

export const PNL_VOLATILITY_BUCKETS: readonly VolatilityBucketMeta[] = [
  {
    id: 'COMPRESSED',
    shortLabel: 'Nén Thấp',
    labelVi: 'Biến động Nén Thấp',
    bandLabel: 'ATR < 0.85x',
    description: 'Biên độ hẹp, dễ nhiễu giả nếu chưa phá vỡ Bollinger.',
  },
  {
    id: 'NORMAL',
    shortLabel: 'Ổn định',
    labelVi: 'Biến động Ổn định',
    bandLabel: '0.85–1.18x',
    description: 'Nhịp xu hướng lành mạnh, cấu trúc SMC/EMA đồng thuận tốt.',
  },
  {
    id: 'ELEVATED',
    shortLabel: 'Mở rộng',
    labelVi: 'Biến động Mở rộng',
    bandLabel: '1.18–1.55x',
    description: 'Xung lực mở rộng mạnh, biên độ TP rộng nhưng cần SL thích ứng.',
  },
  {
    id: 'EXTREME_SPIKE',
    shortLabel: 'Đột biến',
    labelVi: 'Biến động Đột biến (Shock)',
    bandLabel: 'ATR ≥ 1.55x',
    description: 'Quét thanh khoản 2 đầu, rủi ro trượt giá và quét SL cao.',
  },
] as const;

export function resolvePnlHeatmapTimeframes(
  activeTimeframe: TimeframeKey = '15m',
): TimeframeKey[] {
  if (activeTimeframe === '1m') {
    return ['1m', '15m', '1h', '4h', '1d'];
  }
  if (activeTimeframe === '30m') {
    return ['5m', '30m', '1h', '4h', '1d'];
  }
  return ['5m', '15m', '1h', '4h', '1d'];
}

export interface AgentVoteSnapshot {
  macro_scout: number;
  quant_analyst: number;
  orderflow_radar: number;
  liquidity_hunter: number;
  regime_sentinel: number;
}

export interface PnlHeatmapTradeSample {
  id: string;
  source: 'ENGINE' | 'LIVE';
  timeframe: TimeframeKey;
  volatilityBucket: VolatilityBucketId;
  volatilityScore: number;
  side: 'LONG' | 'SHORT';
  netPnlUsd: number;
  rMultiple: number;
  outcome: 'WIN' | 'LOSS' | 'BREAKEVEN';
  consensusScore: number;
  regime: ClosedTrade['regime'];
  openedAt: number;
  closedAt: number;
  agentAlignment?: AgentVoteSnapshot;
}

export interface PnlDistributionCell {
  id: string;
  volatilityBucket: VolatilityBucketId;
  volatilityShortLabel: string;
  volatilityBandLabel: string;
  timeframe: TimeframeKey;
  timeframeShortLabel: string;
  isActiveTimeframe: boolean;
  tradeCount: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  netPnlUsd: number;
  avgPnlUsd: number;
  avgR: number;
  profitFactor: number | null;
  expectancyUsd: number;
  signedIntensity: number; // -100 .. +100
  agentActionNote: string;
}

export interface PnlRowAggregate {
  volatilityBucket: VolatilityBucketId;
  shortLabel: string;
  bandLabel: string;
  tradeCount: number;
  winRatePct: number;
  netPnlUsd: number;
  avgR: number;
  profitFactor: number | null;
}

export interface PnlColumnAggregate {
  timeframe: TimeframeKey;
  shortLabel: string;
  isActiveTimeframe: boolean;
  tradeCount: number;
  winRatePct: number;
  netPnlUsd: number;
  avgR: number;
  profitFactor: number | null;
}

export interface PnlDistributionHeatmapReport {
  updatedAt: number;
  venue: MarketVenue;
  sourceMode: PnlHeatmapSourceMode;
  metric: PnlHeatmapMetric;
  activeTimeframe: TimeframeKey;
  rows: VolatilityBucketMeta[];
  columns: TimeframeKey[];
  matrix: PnlDistributionCell[][];
  cells: PnlDistributionCell[];
  rowTotals: PnlRowAggregate[];
  colTotals: PnlColumnAggregate[];
  bestCell: PnlDistributionCell | null;
  worstCell: PnlDistributionCell | null;
  activeColTotal: PnlColumnAggregate | null;
  totalTrades: number;
  liveTradesCount: number;
  engineTradesCount: number;
  totalNetPnlUsd: number;
  overallWinRatePct: number;
  overallAvgR: number;
  maxAbsMetricValue: number;
  agentGuidance: string;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

export function classifyTradeVolatilityBucket(params: {
  atrExpansionRatio?: number;
  bbPercentile?: number;
  barRangeAtrRatio?: number;
}): { bucket: VolatilityBucketId; score: number } {
  const atrExp = Number.isFinite(params.atrExpansionRatio)
    ? Number(params.atrExpansionRatio)
    : 1.0;
  const bbPct = Number.isFinite(params.bbPercentile)
    ? Number(params.bbPercentile)
    : 50;
  const rangeRatio = Number.isFinite(params.barRangeAtrRatio)
    ? Number(params.barRangeAtrRatio)
    : 1.0;

  // Composite volatility score (0..100), timeframe-invariant
  const atrScore = clamp(((atrExp - 0.55) / 1.25) * 65, 0, 75);
  const bbScore = clamp((bbPct / 100) * 20, 0, 22);
  const spikeBonus = clamp((rangeRatio - 1.15) * 14, 0, 22);
  const score = Math.round(clamp(atrScore + bbScore + spikeBonus, 2, 99));

  if (atrExp >= 1.52 || score >= 78) {
    return { bucket: 'EXTREME_SPIKE', score };
  }
  if (atrExp >= 1.18 || score >= 56) {
    return { bucket: 'ELEVATED', score };
  }
  if (atrExp < 0.85 || score < 30) {
    return { bucket: 'COMPRESSED', score };
  }
  return { bucket: 'NORMAL', score };
}

/**
 * Generates deterministic multi-regime BTC candles spanning Compressed, Normal,
 * Elevated, and Extreme-Spike volatility episodes on any timeframe.
 */
export function generateMultiVolatilitySeries(
  timeframe: TimeframeKey,
  anchorPrice = 94_000,
  seedOffset = 0,
): Candle[] {
  const tfMeta = getTimeframeMeta(timeframe);
  const rng = createSeededRng(20261128 + tfMeta.minutes * 31 + seedOffset);
  const count = 236;
  const startTime = Date.now() - count * tfMeta.stepMs;
  const ampScale =
    timeframe === '15m'
      ? 1
      : Math.max(0.42, Math.min(2.2, Math.sqrt(tfMeta.minutes / 15)));

  const candles: Candle[] = [
    {
      time: startTime,
      open: anchorPrice,
      high: Number((anchorPrice * (1 + 0.002 * ampScale)).toFixed(2)),
      low: Number((anchorPrice * (1 - 0.002 * ampScale)).toFixed(2)),
      close: Number((anchorPrice * (1 + 0.0008 * ampScale)).toFixed(2)),
      volume: 420 * Math.max(0.25, tfMeta.minutes / 15),
      isClosed: true,
    },
  ];

  for (let i = 1; i < count; i += 1) {
    let scenario: MarketScenario = 'auto_live';
    let rangeMult = 1.0;

    if (i < 48) {
      // Warmup baseline trend
      scenario = i < 28 ? 'auto_live' : 'bull_breakout';
      rangeMult = 0.95;
    } else if (i < 96) {
      // Phase 1: Compressed squeeze range followed by gradual release
      scenario = i < 78 ? 'choppy_range' : 'bull_breakout';
      rangeMult = i < 78 ? 0.44 + rng() * 0.22 : 0.72 + rng() * 0.16;
    } else if (i < 144) {
      // Phase 2: Sustained Normal volatility directional uptrend with clean pullbacks
      scenario = i % 14 >= 11 ? 'auto_live' : 'bull_breakout';
      rangeMult = 0.92 + rng() * 0.22;
    } else if (i < 192) {
      // Phase 3: Elevated expansion downtrend / high-conviction swing
      scenario = i < 168 ? 'bear_flush' : 'bull_breakout';
      rangeMult = 1.32 + rng() * 0.34;
    } else {
      // Phase 4: Extreme Volatility Spike (sweep + sharp reversal bursts)
      scenario = i % 7 === 0 ? 'liquidity_sweep' : i < 216 ? 'bear_flush' : 'bull_breakout';
      rangeMult = 1.88 + rng() * 0.65;
    }

    const baseCandle = generateNextSimulatedCandle(candles, scenario, i + seedOffset, timeframe);
    const lastClose = candles[candles.length - 1].close;

    const bodyDelta = baseCandle.close - lastClose;
    const upperWick = Math.max(0.5, baseCandle.high - Math.max(lastClose, baseCandle.close));
    const lowerWick = Math.max(0.5, Math.min(lastClose, baseCandle.close) - baseCandle.low);
    const close = Math.max(20_000, Number((lastClose + bodyDelta * rangeMult).toFixed(2)));
    const high = Number((Math.max(lastClose, close) + upperWick * rangeMult).toFixed(2));
    const low = Math.max(
      10_000,
      Number((Math.min(lastClose, close) - lowerWick * rangeMult).toFixed(2)),
    );

    candles.push({
      time: baseCandle.time,
      open: lastClose,
      high,
      low,
      close,
      volume: Number((baseCandle.volume * Math.max(0.5, rangeMult)).toFixed(2)),
      isClosed: true,
    });
  }

  return candles;
}

const sampleLedgerCache = new Map<string, PnlHeatmapTradeSample[]>();

export function buildMultiTimeframeVolatilitySamples(params: {
  venue: MarketVenue;
  timeframes?: TimeframeKey[];
  anchorPrice?: number;
  baseConfig?: StrategyConfig;
}): PnlHeatmapTradeSample[] {
  const timeframes = params.timeframes ?? resolvePnlHeatmapTimeframes('15m');
  const safeAnchor =
    params.anchorPrice && Number.isFinite(params.anchorPrice) && params.anchorPrice > 1000
      ? Math.round(params.anchorPrice / 2500) * 2500
      : 95_000;
  const cacheKey = `${params.venue}:${timeframes.join(',')}:${safeAnchor}`;
  const cached = sampleLedgerCache.get(cacheKey);
  if (cached && !params.baseConfig) {
    return cached;
  }

  const evalConfig: StrategyConfig = {
    ...(params.baseConfig ?? DEFAULT_STRATEGY_CONFIG),
    marketVenue: params.venue,
    initialCapital: 100_000,
    riskPerTradePct: 1.0,
    minConsensusScore: 54,
    minRewardRisk: 1.5,
    vetoChoppyMarket: false,
    autoExecute: true,
    autoMinSetupGrade: 'B',
    autoAdjustSlTpByVolatility: true,
    autoCooldownMinutes: 0,
    maxDailyAutoTrades: 30,
    cooldownMinutesAfterLoss: 0,
    maxConsecutiveLosses: 20,
  };

  const samples: PnlHeatmapTradeSample[] = [];
  const warmupBars = 48;

  for (const tf of timeframes) {
    const candles = generateMultiVolatilitySeries(tf, safeAnchor);
    let equity = 100_000;
    let activePosition: Position | null = null;
    let pendingOrder: PendingAutoOrder | null = null;
    let accountState = createInitialRiskAccountState(100_000, candles[warmupBars].time);
    let activeEntryMeta: {
      bucket: VolatilityBucketId;
      score: number;
      agentAlignment: AgentVoteSnapshot;
    } | null = null;

    for (let i = warmupBars; i < candles.length; i += 1) {
      const causalWindow = candles.slice(Math.max(0, i - 96), i + 1);
      const bar = candles[i];
      const hadPos = activePosition !== null;

      const res = runPipelineCycle({
        cycleId: i,
        candles: causalWindow,
        fundingRate: params.venue === 'BINANCE_FUTURES' ? 0.00015 : null,
        equity,
        activePosition,
        pendingAutoOrder: pendingOrder,
        config: { ...evalConfig, tradingTimeframe: tf },
        scenarioHint: 'auto_live',
        accountState,
        dataQuality: 'HEALTHY',
        now: bar.time,
      });

      equity = res.equityAfter;
      activePosition = res.nextPosition;
      pendingOrder = res.nextPendingAutoOrder ?? null;
      if (res.nextAccountState) {
        accountState = res.nextAccountState;
      }

      if (res.closedTrade) {
        const fallbackVol = classifyTradeVolatilityBucket({
          atrExpansionRatio: res.indicators.atrExpansionRatio,
          bbPercentile: res.indicators.bbPercentile,
          barRangeAtrRatio:
            res.indicators.atr14 > 0 ? (bar.high - bar.low) / res.indicators.atr14 : 1,
        });
        const meta = activeEntryMeta ?? {
          bucket: fallbackVol.bucket,
          score: fallbackVol.score,
          agentAlignment: {
            macro_scout: res.cycle.signals.macro_scout.confidence,
            quant_analyst: res.cycle.signals.quant_analyst.confidence,
            orderflow_radar: res.cycle.signals.orderflow_radar.confidence,
            liquidity_hunter: res.cycle.signals.liquidity_hunter.confidence,
            regime_sentinel: res.cycle.signals.regime_sentinel.confidence,
          },
        };

        samples.push({
          id: `${tf}-${res.closedTrade.id}`,
          source: 'ENGINE',
          timeframe: tf,
          volatilityBucket: meta.bucket,
          volatilityScore: meta.score,
          side: res.closedTrade.side,
          netPnlUsd: res.closedTrade.pnlUsd,
          rMultiple: res.closedTrade.rMultiple,
          outcome: res.closedTrade.outcome,
          consensusScore: res.closedTrade.consensusScore,
          regime: res.closedTrade.regime,
          openedAt: res.closedTrade.openedAt,
          closedAt: res.closedTrade.closedAt,
          agentAlignment: meta.agentAlignment,
        });
        activeEntryMeta = null;
      }

      if (!hadPos && activePosition) {
        const entryVol = classifyTradeVolatilityBucket({
          atrExpansionRatio: res.indicators.atrExpansionRatio,
          bbPercentile: res.indicators.bbPercentile,
          barRangeAtrRatio:
            res.indicators.atr14 > 0 ? (bar.high - bar.low) / res.indicators.atr14 : 1,
        });
        const dir = activePosition.side;
        const scoreForAgent = (id: AgentId): number => {
          const sig = res.cycle.signals[id];
          if (!sig) return 50;
          if (sig.direction === dir) return sig.confidence;
          if (sig.direction === 'NEUTRAL') return 48;
          return Math.max(15, 100 - sig.confidence);
        };
        activeEntryMeta = {
          bucket: entryVol.bucket,
          score: entryVol.score,
          agentAlignment: {
            macro_scout: scoreForAgent('macro_scout'),
            quant_analyst: scoreForAgent('quant_analyst'),
            orderflow_radar: scoreForAgent('orderflow_radar'),
            liquidity_hunter: scoreForAgent('liquidity_hunter'),
            regime_sentinel: scoreForAgent('regime_sentinel'),
          },
        };
      }
    }
  }

  if (!params.baseConfig) {
    if (sampleLedgerCache.size > 12) {
      const oldest = sampleLedgerCache.keys().next().value;
      if (oldest) sampleLedgerCache.delete(oldest);
    }
    sampleLedgerCache.set(cacheKey, samples);
  }
  return samples;
}

function mapLiveTradeToSample(
  trade: ClosedTrade,
  activeTimeframe: TimeframeKey,
  candles: Candle[],
): PnlHeatmapTradeSample {
  let atrExpansionRatio = 1.0;
  let bbPercentile = 50;
  let barRangeAtrRatio = 1.0;

  if (candles.length >= 24) {
    let idx = candles.findIndex((c) => c.time >= trade.openedAt);
    if (idx < 20) idx = candles.length - 1;
    const slice = candles.slice(Math.max(0, idx - 22), idx + 1);
    const ranges = slice.map((c) => Math.max(1e-6, c.high - c.low));
    const avg20 = ranges.reduce((s, r) => s + r, 0) / ranges.length;
    const avg5 =
      ranges.slice(-5).reduce((s, r) => s + r, 0) / Math.max(1, Math.min(5, ranges.length));
    atrExpansionRatio = avg20 > 0 ? avg5 / avg20 : 1.0;
    const latestRange = ranges[ranges.length - 1] ?? avg20;
    barRangeAtrRatio = avg20 > 0 ? latestRange / avg20 : 1.0;
    bbPercentile = clamp(Math.round(atrExpansionRatio * 48), 8, 96);
  } else if (trade.regime === 'Quét Thanh khoản & Hấp thụ') {
    atrExpansionRatio = 1.62;
    bbPercentile = 84;
  } else if (
    trade.regime === 'Tích lũy Nén Biến động' ||
    trade.regime === 'Sideway Nhiễu Rủi ro'
  ) {
    atrExpansionRatio = 0.74;
    bbPercentile = 20;
  }

  const volInfo = classifyTradeVolatilityBucket({
    atrExpansionRatio,
    bbPercentile,
    barRangeAtrRatio,
  });

  return {
    id: `live-${trade.id}`,
    source: 'LIVE',
    timeframe: activeTimeframe,
    volatilityBucket: volInfo.bucket,
    volatilityScore: volInfo.score,
    side: trade.side,
    netPnlUsd: trade.pnlUsd,
    rMultiple: trade.rMultiple,
    outcome: trade.outcome,
    consensusScore: trade.consensusScore,
    regime: trade.regime,
    openedAt: trade.openedAt,
    closedAt: trade.closedAt,
  };
}

function projectSampleUnderConfig(
  sample: PnlHeatmapTradeSample,
  config: StrategyConfig,
): PnlHeatmapTradeSample | null {
  if (sample.source === 'LIVE') {
    return sample;
  }

  // Filter if user turns on vetoChoppyMarket in compressed choppy state
  if (
    config.vetoChoppyMarket &&
    (sample.regime === 'Sideway Nhiễu Rủi ro' ||
      (sample.volatilityBucket === 'COMPRESSED' && sample.consensusScore < 68))
  ) {
    return null;
  }

  // Adjust effective consensus score by live agent weights
  let weightedConsensus = sample.consensusScore;
  if (sample.agentAlignment) {
    const shares = normalizeAgentWeights(config.agentWeights);
    const defaultShares = normalizeAgentWeights(DEFAULT_STRATEGY_CONFIG.agentWeights);
    const weightedScore =
      (sample.agentAlignment.macro_scout * shares.macro_scout +
        sample.agentAlignment.quant_analyst * shares.quant_analyst +
        sample.agentAlignment.orderflow_radar * shares.orderflow_radar +
        sample.agentAlignment.liquidity_hunter * shares.liquidity_hunter +
        sample.agentAlignment.regime_sentinel * shares.regime_sentinel) /
      100;
    const baselineWeighted =
      (sample.agentAlignment.macro_scout * defaultShares.macro_scout +
        sample.agentAlignment.quant_analyst * defaultShares.quant_analyst +
        sample.agentAlignment.orderflow_radar * defaultShares.orderflow_radar +
        sample.agentAlignment.liquidity_hunter * defaultShares.liquidity_hunter +
        sample.agentAlignment.regime_sentinel * defaultShares.regime_sentinel) /
      100;
    weightedConsensus = clamp(sample.consensusScore + (weightedScore - baselineWeighted) * 0.55, 0, 100);
  }

  const effectiveScoreFloor = Math.max(54, config.minConsensusScore - 10);
  if (weightedConsensus < effectiveScoreFloor) {
    return null;
  }

  // Adaptive SL/TP scaling impact when user toggles autoAdjustSlTpByVolatility
  const autoSlTp = config.autoAdjustSlTpByVolatility !== false;
  let adjustedR = sample.rMultiple;
  if (!autoSlTp) {
    if (sample.volatilityBucket === 'EXTREME_SPIKE' && sample.outcome === 'WIN') {
      // Without SL widening, shock wicks stop out a fraction of winning spike setups
      adjustedR = sample.rMultiple * 0.52 - 0.35;
    } else if (sample.volatilityBucket === 'COMPRESSED' && sample.outcome === 'WIN') {
      adjustedR = sample.rMultiple * 0.85;
    }
  } else if (sample.volatilityBucket === 'ELEVATED' && sample.outcome === 'WIN') {
    adjustedR = sample.rMultiple * 1.06;
  }

  const riskScale = clamp(config.riskPerTradePct / 1.0, 0.25, 3.0);
  const capitalScale = clamp(config.initialCapital / 100_000, 0.05, 50);
  const leverageBoost =
    config.marketVenue === 'BINANCE_FUTURES'
      ? clamp(1 + (Math.max(1, config.maxLeverage) - 1) * 0.08, 1, 1.32)
      : 1.0;

  const rRatio =
    Math.abs(sample.rMultiple) > 0.05 ? adjustedR / sample.rMultiple : 1;
  const scaledPnl =
    sample.netPnlUsd *
    (Number.isFinite(rRatio) ? rRatio : 1) *
    riskScale *
    capitalScale *
    leverageBoost;

  const outcome: ClosedTrade['outcome'] =
    scaledPnl > 5 ? 'WIN' : scaledPnl < -5 ? 'LOSS' : 'BREAKEVEN';

  return {
    ...sample,
    netPnlUsd: round2(scaledPnl),
    rMultiple: round2(adjustedR),
    outcome,
    consensusScore: Math.round(weightedConsensus),
  };
}

function buildCellActionNote(params: {
  volMeta: VolatilityBucketMeta;
  tf: TimeframeKey;
  tradeCount: number;
  winRatePct: number;
  netPnlUsd: number;
  avgR: number;
}): string {
  const { volMeta, tf, tradeCount, winRatePct, netPnlUsd, avgR } = params;
  const tfShort = getTimeframeMeta(tf).shortLabel;
  if (tradeCount === 0) {
    return `Chưa ghi nhận lệnh khớp trong vùng ${volMeta.shortLabel} trên khung ${tfShort}.`;
  }
  if (netPnlUsd > 0 && avgR >= 0.4) {
    return `Vùng hiệu suất cao: ${tfShort} ở pha ${volMeta.shortLabel} đạt WinRate ${winRatePct.toFixed(0)}%, Avg ${avgR >= 0 ? '+' : ''}${avgR.toFixed(2)}R.`;
  }
  if (netPnlUsd < 0) {
    if (volMeta.id === 'COMPRESSED') {
      return `Nhiễu biên hẹp trên ${tfShort} (${winRatePct.toFixed(0)}% thắng): Bật Chặn Sideway Nhiễu hoặc nâng ngưỡng điểm đồng thuận.`;
    }
    if (volMeta.id === 'EXTREME_SPIKE') {
      return `Biến động sốc trên ${tfShort} gây quét stop: Bật tự chỉnh SL/TP theo RVI 1H hoặc giảm Risk/lệnh.`;
    }
    return `Kỳ vọng âm trên ${tfShort} (${avgR.toFixed(2)}R): Cân nhắc tăng trọng số Regime Sentinel & Liquidity Hunter.`;
  }
  return `Trạng thái cân bằng trên ${tfShort} (${tradeCount} lệnh · ${winRatePct.toFixed(0)}% thắng).`;
}

function aggregateTradesBucket(
  trades: PnlHeatmapTradeSample[],
): {
  tradeCount: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  netPnlUsd: number;
  avgPnlUsd: number;
  avgR: number;
  profitFactor: number | null;
} {
  const tradeCount = trades.length;
  if (tradeCount === 0) {
    return {
      tradeCount: 0,
      wins: 0,
      losses: 0,
      breakevens: 0,
      winRatePct: 0,
      netPnlUsd: 0,
      avgPnlUsd: 0,
      avgR: 0,
      profitFactor: null,
    };
  }

  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let netPnlUsd = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let sumR = 0;

  for (const t of trades) {
    netPnlUsd += t.netPnlUsd;
    sumR += t.rMultiple;
    if (t.outcome === 'WIN') {
      wins += 1;
      grossProfit += Math.max(0, t.netPnlUsd);
    } else if (t.outcome === 'LOSS') {
      losses += 1;
      grossLoss += Math.abs(Math.min(0, t.netPnlUsd));
    } else {
      breakevens += 1;
    }
  }

  const decided = wins + losses;
  const winRatePct = decided > 0 ? round2((wins / decided) * 100) : 0;
  const avgPnlUsd = round2(netPnlUsd / tradeCount);
  const avgR = round2(sumR / tradeCount);
  const profitFactor =
    grossLoss > 0
      ? round2(grossProfit / grossLoss)
      : grossProfit > 0
        ? 9.99
        : null;

  return {
    tradeCount,
    wins,
    losses,
    breakevens,
    winRatePct,
    netPnlUsd: round2(netPnlUsd),
    avgPnlUsd,
    avgR,
    profitFactor,
  };
}

export function computePnlDistributionHeatmap(params: {
  config: StrategyConfig;
  engineSamples?: PnlHeatmapTradeSample[];
  liveTrades?: ClosedTrade[];
  candles?: Candle[];
  metric?: PnlHeatmapMetric;
  sourceMode?: PnlHeatmapSourceMode;
}): PnlDistributionHeatmapReport {
  const {
    config,
    liveTrades = [],
    candles = [],
    metric = 'NET_PNL',
    sourceMode = 'ENGINE_MULTI_TF',
  } = params;

  const activeTf: TimeframeKey = config.tradingTimeframe ?? '15m';
  const columns = resolvePnlHeatmapTimeframes(activeTf);

  const rawEngineSamples =
    params.engineSamples ??
    buildMultiTimeframeVolatilitySamples({
      venue: config.marketVenue,
      timeframes: columns,
      anchorPrice: candles[candles.length - 1]?.close,
    });

  const projectedEngine = rawEngineSamples
    .map((s) => projectSampleUnderConfig(s, config))
    .filter((s): s is PnlHeatmapTradeSample => s !== null);

  const mappedLive = liveTrades.map((t) => mapLiveTradeToSample(t, activeTf, candles));

  let activeSamples: PnlHeatmapTradeSample[] = projectedEngine;
  if (sourceMode === 'LIVE_SESSION') {
    activeSamples = mappedLive;
  } else if (sourceMode === 'BLENDED') {
    activeSamples = [...projectedEngine, ...mappedLive];
  }

  // Group into 4 Volatility rows x 5 Timeframe columns
  const bucketMap = new Map<string, PnlHeatmapTradeSample[]>();
  for (const row of PNL_VOLATILITY_BUCKETS) {
    for (const tf of columns) {
      bucketMap.set(`${row.id}:${tf}`, []);
    }
  }
  for (const sample of activeSamples) {
    const targetTf = columns.includes(sample.timeframe) ? sample.timeframe : columns[0];
    const key = `${sample.volatilityBucket}:${targetTf}`;
    const list = bucketMap.get(key);
    if (list) list.push(sample);
  }

  // First pass to find max absolute metric amplitude for consistent intensity scaling
  let maxAbsVal = 0;
  const rawAggregates = new Map<string, ReturnType<typeof aggregateTradesBucket>>();

  for (const row of PNL_VOLATILITY_BUCKETS) {
    for (const tf of columns) {
      const key = `${row.id}:${tf}`;
      const agg = aggregateTradesBucket(bucketMap.get(key) ?? []);
      rawAggregates.set(key, agg);
      if (agg.tradeCount > 0) {
        let metricVal = Math.abs(agg.netPnlUsd);
        if (metric === 'AVG_R') metricVal = Math.abs(agg.avgR);
        else if (metric === 'WIN_RATE') metricVal = Math.abs(agg.winRatePct - 50);
        else if (metric === 'PROFIT_FACTOR') {
          const pf = agg.profitFactor ?? 1;
          metricVal = Math.abs(pf - 1);
        }
        if (metricVal > maxAbsVal) maxAbsVal = metricVal;
      }
    }
  }

  const matrix: PnlDistributionCell[][] = [];
  const cells: PnlDistributionCell[] = [];

  for (const row of PNL_VOLATILITY_BUCKETS) {
    const matrixRow: PnlDistributionCell[] = [];
    for (const tf of columns) {
      const key = `${row.id}:${tf}`;
      const agg = rawAggregates.get(key)!;
      const tfMeta = getTimeframeMeta(tf);

      let signedIntensity = 0;
      if (agg.tradeCount > 0 && maxAbsVal > 0) {
        let signedDelta = agg.netPnlUsd;
        if (metric === 'AVG_R') signedDelta = agg.avgR;
        else if (metric === 'WIN_RATE') signedDelta = agg.winRatePct - 50;
        else if (metric === 'PROFIT_FACTOR') {
          signedDelta = (agg.profitFactor ?? 1) - 1;
        }
        signedIntensity = Math.round(clamp((signedDelta / maxAbsVal) * 100, -100, 100));
      }

      const cell: PnlDistributionCell = {
        id: key,
        volatilityBucket: row.id,
        volatilityShortLabel: row.shortLabel,
        volatilityBandLabel: row.bandLabel,
        timeframe: tf,
        timeframeShortLabel: tfMeta.shortLabel,
        isActiveTimeframe: tf === activeTf,
        tradeCount: agg.tradeCount,
        wins: agg.wins,
        losses: agg.losses,
        breakevens: agg.breakevens,
        winRatePct: agg.winRatePct,
        netPnlUsd: agg.netPnlUsd,
        avgPnlUsd: agg.avgPnlUsd,
        avgR: agg.avgR,
        profitFactor: agg.profitFactor,
        expectancyUsd: agg.avgPnlUsd,
        signedIntensity,
        agentActionNote: buildCellActionNote({
          volMeta: row,
          tf,
          tradeCount: agg.tradeCount,
          winRatePct: agg.winRatePct,
          netPnlUsd: agg.netPnlUsd,
          avgR: agg.avgR,
        }),
      };
      matrixRow.push(cell);
      cells.push(cell);
    }
    matrix.push(matrixRow);
  }

  const rowTotals: PnlRowAggregate[] = PNL_VOLATILITY_BUCKETS.map((row) => {
    const rowTrades = columns.flatMap((tf) => bucketMap.get(`${row.id}:${tf}`) ?? []);
    const agg = aggregateTradesBucket(rowTrades);
    return {
      volatilityBucket: row.id,
      shortLabel: row.shortLabel,
      bandLabel: row.bandLabel,
      tradeCount: agg.tradeCount,
      winRatePct: agg.winRatePct,
      netPnlUsd: agg.netPnlUsd,
      avgR: agg.avgR,
      profitFactor: agg.profitFactor,
    };
  });

  const colTotals: PnlColumnAggregate[] = columns.map((tf) => {
    const colTrades = PNL_VOLATILITY_BUCKETS.flatMap(
      (row) => bucketMap.get(`${row.id}:${tf}`) ?? [],
    );
    const agg = aggregateTradesBucket(colTrades);
    return {
      timeframe: tf,
      shortLabel: getTimeframeMeta(tf).shortLabel,
      isActiveTimeframe: tf === activeTf,
      tradeCount: agg.tradeCount,
      winRatePct: agg.winRatePct,
      netPnlUsd: agg.netPnlUsd,
      avgR: agg.avgR,
      profitFactor: agg.profitFactor,
    };
  });

  const activeCells = cells.filter((c) => c.tradeCount > 0);
  const bestCell =
    activeCells.length > 0
      ? [...activeCells].sort((a, b) => b.netPnlUsd - a.netPnlUsd || b.avgR - a.avgR)[0]
      : null;
  const worstCell =
    activeCells.length > 0
      ? [...activeCells].sort((a, b) => a.netPnlUsd - b.netPnlUsd || a.avgR - b.avgR)[0]
      : null;

  const overall = aggregateTradesBucket(activeSamples);
  const activeColTotal = colTotals.find((c) => c.isActiveTimeframe) ?? null;

  let agentGuidance =
    'Chưa đủ mẫu lệnh trong chế độ nguồn hiện tại — hãy chuyển sang "Engine Đa khung" hoặc chờ hoàn tất lệnh.';
  if (bestCell && worstCell) {
    const bestTfLabel = bestCell.timeframeShortLabel;
    const worstTfLabel = worstCell.timeframeShortLabel;
    if (bestCell.netPnlUsd > 0 && worstCell.netPnlUsd < 0) {
      agentGuidance = `Đỉnh hiệu suất đạt tại ${bestCell.volatilityShortLabel} × ${bestTfLabel} (+$${bestCell.netPnlUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} · ${bestCell.avgR >= 0 ? '+' : ''}${bestCell.avgR.toFixed(2)}R). Ngược lại, ${worstCell.volatilityShortLabel} × ${worstTfLabel} đang âm ($${worstCell.netPnlUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}) — cân nhắc siết ngưỡng điểm hoặc chuyển sang khung ${bestTfLabel}.`;
    } else if (bestCell.netPnlUsd > 0) {
      agentGuidance = `Cấu hình hiện tại giữ lợi thế dương trên đa số pha biến động, nổi bật nhất ở ${bestCell.volatilityShortLabel} × ${bestTfLabel} (${bestCell.winRatePct.toFixed(0)}% thắng · Avg +${bestCell.avgR.toFixed(2)}R).`;
    } else {
      agentGuidance = `Hệ thống đang ghi nhận hiệu suất âm trên mẫu hiện tại — cân nhắc tăng Min Consensus Score hoặc bật Tự điều chỉnh SL/TP theo Biến động.`;
    }
  }

  return {
    updatedAt: Date.now(),
    venue: config.marketVenue,
    sourceMode,
    metric,
    activeTimeframe: activeTf,
    rows: [...PNL_VOLATILITY_BUCKETS],
    columns,
    matrix,
    cells,
    rowTotals,
    colTotals,
    bestCell,
    worstCell,
    activeColTotal,
    totalTrades: overall.tradeCount,
    liveTradesCount: mappedLive.length,
    engineTradesCount: projectedEngine.length,
    totalNetPnlUsd: overall.netPnlUsd,
    overallWinRatePct: overall.winRatePct,
    overallAvgR: overall.avgR,
    maxAbsMetricValue: round2(maxAbsVal),
    agentGuidance,
  };
}
