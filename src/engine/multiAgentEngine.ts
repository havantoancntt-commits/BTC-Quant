import { extractIndicators, getTimeframeMeta } from './indicators';
import { computeMultiTimeframeLiquidationHeatmap } from './liquidationHeatmap';
import {
  createInitialRiskAccountState,
  DEFAULT_SLIPPAGE_RATE,
  evaluateInstitutionalRisk,
  MAKER_FEE_RATE,
  resolveEffectiveAutoStrategy,
  rolloverRiskPeriods,
  TAKER_FEE_RATE,
  updateRiskAccountOnTradeClose,
} from './riskManager';
import type {
  AgentDebateSummary,
  AgentId,
  AgentSignal,
  AutoEntryChecklistItem,
  AutoEntryMode,
  AutoEntryPlan,
  Candle,
  ClosedTrade,
  CouncilIntelligenceSummary,
  DebateChallenge,
  FeedHealthStatus,
  HtfContext,
  LiquidationHeatmapSummary,
  ManualOrderPreFlight,
  ManualOrderResult,
  ManualOrderSidePreview,
  MarketRegime,
  MarketScenario,
  PendingAutoOrder,
  PerformanceStats,
  PipelineCycle,
  Position,
  RegimeClassification,
  RiskAccountState,
  RiskEvaluation,
  SetupGrade,
  StrategyConfig,
  TechnicalIndicators,
  TimeframeKey,
  VoteDirection,
} from './types';

export {
  MAKER_FEE_RATE,
  TAKER_FEE_RATE,
  DEFAULT_SLIPPAGE_RATE,
  createInitialRiskAccountState,
  updateRiskAccountOnTradeClose,
  resolveEffectiveAutoStrategy,
};

export const DEFAULT_STRATEGY_CONFIG: StrategyConfig = {
  initialCapital: 100000,
  sizingMethod: 'ADAPTIVE_QUANT',
  riskPerTradePct: 1.25,
  maxLeverage: 3,
  dynamicLeverageEnabled: true,
  maxDailyLossPct: 3.0,
  maxWeeklyLossPct: 6.0,
  maxDrawdownPct: 12.0,
  maxConsecutiveLosses: 3,
  cooldownMinutesAfterLoss: 30,
  maxSpreadBps: 15,
  minConsensusScore: 70,
  minRewardRisk: 2.0,
  autoExecute: true,
  tradingTimeframe: '15m',
  autoTradeProfile: 'TIMEFRAME_ADAPTIVE',
  autoEntryMode: 'ADAPTIVE_HYBRID',
  autoMinSetupGrade: 'B',
  enableTrailingStopAfterTp1: true,
  autoAdjustSlTpByVolatility: true,
  autoCooldownMinutes: 5,
  maxDailyAutoTrades: 8,
  useBreakEvenAfterTp1: true,
  vetoChoppyMarket: true,
  requireClosedCandle: true,
  marketVenue: 'BINANCE_SPOT',
  exchangeId: 'binance',
  executionMode: 'SIMULATION',
  agentWeights: {
    macro_scout: 0.20,
    quant_analyst: 0.30,
    orderflow_radar: 0.20,
    liquidity_hunter: 0.15,
    regime_sentinel: 0.15,
  },
};

export interface StrategyPreset {
  id: 'conservative' | 'balanced' | 'aggressive';
  name: string;
  subtitle: string;
  config: Partial<StrategyConfig>;
}

export const STRATEGY_PRESETS: StrategyPreset[] = [
  {
    id: 'conservative',
    name: 'Bảo toàn Quỹ',
    subtitle: 'Rủi ro 0.75% · Chế độ Sniper · Đồng thuận ≥ 78',
    config: {
      sizingMethod: 'FIXED_FRACTIONAL',
      riskPerTradePct: 0.75,
      maxLeverage: 2,
      dynamicLeverageEnabled: true,
      minConsensusScore: 78,
      minRewardRisk: 2.4,
      maxDailyLossPct: 2.0,
      maxDrawdownPct: 8.0,
      autoTradeProfile: 'SNIPER_HIGH_WINRATE',
      autoEntryMode: 'PULLBACK_LIMIT',
      autoMinSetupGrade: 'A',
      enableTrailingStopAfterTp1: true,
      autoCooldownMinutes: 15,
      maxDailyAutoTrades: 5,
      useBreakEvenAfterTp1: true,
      vetoChoppyMarket: true,
    },
  },
  {
    id: 'balanced',
    name: 'Cân bằng Chuẩn Quỹ',
    subtitle: 'Adaptive Quant 1.25% · Đòn bẩy Động · R:R 1:2.0',
    config: {
      sizingMethod: 'ADAPTIVE_QUANT',
      riskPerTradePct: 1.25,
      maxLeverage: 3,
      dynamicLeverageEnabled: true,
      minConsensusScore: 70,
      minRewardRisk: 2.0,
      maxDailyLossPct: 3.0,
      maxDrawdownPct: 12.0,
      autoTradeProfile: 'TIMEFRAME_ADAPTIVE',
      autoEntryMode: 'ADAPTIVE_HYBRID',
      autoMinSetupGrade: 'B',
      enableTrailingStopAfterTp1: true,
      autoCooldownMinutes: 5,
      maxDailyAutoTrades: 8,
      useBreakEvenAfterTp1: true,
      vetoChoppyMarket: true,
    },
  },
  {
    id: 'aggressive',
    name: 'Săn Xu hướng Chủ động',
    subtitle: 'Half-Kelly 2.0% · Bám sóng Động lượng · Đòn bẩy 4x',
    config: {
      sizingMethod: 'HALF_KELLY',
      riskPerTradePct: 2.0,
      maxLeverage: 4,
      dynamicLeverageEnabled: true,
      minConsensusScore: 64,
      minRewardRisk: 1.8,
      maxDailyLossPct: 4.5,
      maxDrawdownPct: 15.0,
      autoTradeProfile: 'MOMENTUM_FOLLOW',
      autoEntryMode: 'MARKET_IMMEDIATE',
      autoMinSetupGrade: 'B',
      enableTrailingStopAfterTp1: true,
      autoCooldownMinutes: 2,
      maxDailyAutoTrades: 14,
      useBreakEvenAfterTp1: true,
      vetoChoppyMarket: true,
    },
  },
];

export function normalizeAgentWeights(weights: StrategyConfig['agentWeights']): {
  macro_scout: number;
  quant_analyst: number;
  orderflow_radar: number;
  liquidity_hunter: number;
  regime_sentinel: number;
} {
  const hasExtended =
    typeof weights.liquidity_hunter === 'number' || typeof weights.regime_sentinel === 'number';
  const wMacro = Math.max(0, weights.macro_scout || 0);
  const wQuant = Math.max(0, weights.quant_analyst || 0);
  const wOrder = Math.max(0, weights.orderflow_radar || 0);
  const wLiq = hasExtended ? Math.max(0, weights.liquidity_hunter ?? 0.15) : 0;
  const wReg = hasExtended ? Math.max(0, weights.regime_sentinel ?? 0.15) : 0;

  const sum = wMacro + wQuant + wOrder + wLiq + wReg;
  if (sum <= 0 || !Number.isFinite(sum)) {
    return hasExtended
      ? { macro_scout: 20, quant_analyst: 30, orderflow_radar: 20, liquidity_hunter: 15, regime_sentinel: 15 }
      : { macro_scout: 33, quant_analyst: 34, orderflow_radar: 33, liquidity_hunter: 0, regime_sentinel: 0 };
  }
  const macro = Math.round((wMacro / sum) * 100);
  const quant = Math.round((wQuant / sum) * 100);
  const orderflow = Math.round((wOrder / sum) * 100);
  if (!hasExtended) {
    return {
      macro_scout: macro,
      quant_analyst: quant,
      orderflow_radar: Math.max(0, 100 - macro - quant),
      liquidity_hunter: 0,
      regime_sentinel: 0,
    };
  }
  const liq = Math.round((wLiq / sum) * 100);
  const reg = Math.max(0, 100 - macro - quant - orderflow - liq);
  return {
    macro_scout: macro,
    quant_analyst: quant,
    orderflow_radar: orderflow,
    liquidity_hunter: liq,
    regime_sentinel: reg,
  };
}

export function formatTradesAsCsv(trades: ClosedTrade[]): string {
  const header = [
    'ID',
    'Side',
    'EntryPrice',
    'ExitPrice',
    'SizeBTC',
    'GrossPnL_USD',
    'NetPnL_USD',
    'Fees_USD',
    'Funding_USD',
    'Slippage_USD',
    'PnL_Pct',
    'RMultiple',
    'HoldMinutes',
    'Outcome',
    'ExitReason',
    'Consensus',
    'Regime',
    'OpenedAt',
    'ClosedAt',
  ].join(',');

  const rows = trades.map((t) =>
    [
      t.id,
      t.side,
      t.entryPrice.toFixed(2),
      t.exitPrice.toFixed(2),
      t.sizeBtc.toFixed(4),
      t.grossPnlUsd.toFixed(2),
      t.pnlUsd.toFixed(2),
      t.feesPaidUsd.toFixed(2),
      t.fundingPaidUsd.toFixed(2),
      t.slippagePaidUsd.toFixed(2),
      t.pnlPct.toFixed(2),
      t.rMultiple.toFixed(2),
      t.holdMinutes.toFixed(0),
      t.outcome,
      t.exitReason,
      t.consensusScore,
      `"${t.regime.replace(/"/g, '""')}"`,
      new Date(t.openedAt).toISOString(),
      new Date(t.closedAt).toISOString(),
    ].join(','),
  );

  return [header, ...rows].join('\n');
}

function buildUnavailableAgentSignal(
  agentId: AgentId,
  name: string,
  role: string,
  reason: string,
  now: number,
  startMs: number,
): AgentSignal {
  return {
    agentId,
    name,
    role,
    direction: 'UNAVAILABLE',
    confidence: 0,
    scoreContribution: 0,
    summary: `UNAVAILABLE: ${reason}`,
    metrics: [
      { label: 'Trạng thái', value: 'UNAVAILABLE' },
      { label: 'Độ tin cậy', value: '0/100' },
      { label: 'Cảnh báo', value: 'Thiếu dữ liệu' },
    ],
    evidence: [],
    riskFlags: ['DATA_UNAVAILABLE'],
    dataQuality: 'UNAVAILABLE',
    errorState: reason,
    latencyMs: Math.max(1, Date.now() - startMs),
    timestamp: now,
  };
}

export function classifyMarketRegimeDetailed(
  ind: TechnicalIndicators,
  price: number,
  scenarioHint?: MarketScenario,
  now = Date.now(),
): RegimeClassification {
  if (!ind.dataValid || !Number.isFinite(price) || price <= 0) {
    return {
      regime: 'Sideway Nhiễu Rủi ro',
      confidence: 0,
      evidence: ['Dữ liệu thị trường không hợp lệ hoặc chưa đủ nến khởi động.'],
      classifiedAt: now,
    };
  }

  const evidence: string[] = [];
  if (scenarioHint === 'choppy_range') {
    return {
      regime: 'Sideway Nhiễu Rủi ro',
      confidence: 88,
      evidence: ['Kịch bản Sideway nhiễu thanh khoản được chọn'],
      classifiedAt: now,
    };
  }
  if (ind.sweepSignal !== 'NONE') {
    evidence.push(`Phát hiện nến quét râu dài (${ind.sweepSignal})`);
    evidence.push(`Volume Ratio ${ind.volumeRatio.toFixed(2)}x`);
    return {
      regime: 'Quét Thanh khoản & Hấp thụ',
      confidence: 80,
      evidence,
      classifiedAt: now,
    };
  }
  if (ind.adx14 < 16 && ind.bbBandwidth < 0.012 && ind.volumeRatio < 0.85) {
    evidence.push(`ADX(14)=${ind.adx14.toFixed(1)} < 16`);
    evidence.push(`BB Width ${(ind.bbBandwidth * 100).toFixed(2)}% < 1.2%`);
    evidence.push(`Vol Ratio ${ind.volumeRatio.toFixed(2)}x < 0.85x`);
    return {
      regime: 'Sideway Nhiễu Rủi ro',
      confidence: 82,
      evidence,
      classifiedAt: now,
    };
  }
  if (ind.bbBandwidth < 0.014) {
    return {
      regime: 'Tích lũy Nén Biến động',
      confidence: 74,
      evidence: [
        `BB Bandwidth hẹp ${(ind.bbBandwidth * 100).toFixed(2)}%`,
        `ADX(14)=${ind.adx14.toFixed(1)}`,
      ],
      classifiedAt: now,
    };
  }
  if (price > ind.ema50 && ind.ema21 > ind.ema50) {
    const adxBoost = ind.adx14 >= 22 ? 12 : 0;
    return {
      regime: 'Mở rộng Xu hướng Tăng',
      confidence: Math.min(92, 68 + adxBoost + (ind.plusDi14 > ind.minusDi14 ? 8 : 0)),
      evidence: [
        `Giá > EMA50 & EMA21 > EMA50`,
        `ADX(14)=${ind.adx14.toFixed(1)} (+DI ${ind.plusDi14.toFixed(1)} / -DI ${ind.minusDi14.toFixed(1)})`,
      ],
      classifiedAt: now,
    };
  }
  if (price < ind.ema50 && ind.ema21 < ind.ema50) {
    const adxBoost = ind.adx14 >= 22 ? 12 : 0;
    return {
      regime: 'Mở rộng Xu hướng Giảm',
      confidence: Math.min(92, 68 + adxBoost + (ind.minusDi14 > ind.plusDi14 ? 8 : 0)),
      evidence: [
        `Giá < EMA50 & EMA21 < EMA50`,
        `ADX(14)=${ind.adx14.toFixed(1)} (-DI ${ind.minusDi14.toFixed(1)} / +DI ${ind.plusDi14.toFixed(1)})`,
      ],
      classifiedAt: now,
    };
  }
  return {
    regime: 'Tích lũy Nén Biến động',
    confidence: 62,
    evidence: [`ADX(14)=${ind.adx14.toFixed(1)} chưa phân pha rõ`],
    classifiedAt: now,
  };
}

export function classifyMarketRegime(
  ind: TechnicalIndicators,
  price: number,
  scenarioHint?: MarketScenario,
): MarketRegime {
  return classifyMarketRegimeDetailed(ind, price, scenarioHint).regime;
}

export function evaluateMacroScout(
  price: number,
  ind: TechnicalIndicators,
  regime: MarketRegime,
  now: number,
  timeframe: TimeframeKey = '15m',
): AgentSignal {
  const startMs = Date.now();
  if (!ind.dataValid || !Number.isFinite(price) || price <= 0) {
    return buildUnavailableAgentSignal(
      'macro_scout',
      'Trinh sát Vĩ mô',
      'Cấu trúc & Đa khung',
      ind.dataIssues[0] ?? 'Thiếu chuỗi nến hợp lệ',
      now,
      startMs,
    );
  }

  let bullPts = 0;
  let bearPts = 0;
  const evidence: string[] = [];
  const riskFlags: string[] = [];
  const tfMeta = getTimeframeMeta(timeframe);

  if (price > ind.ema200) {
    bullPts += 22;
    evidence.push(`Giá ($${price.toFixed(0)}) > EMA200 ($${ind.ema200.toFixed(0)})`);
  } else {
    bearPts += 22;
    evidence.push(`Giá ($${price.toFixed(0)}) < EMA200 ($${ind.ema200.toFixed(0)})`);
  }

  if (ind.ema50 > ind.ema200) bullPts += 18;
  else bearPts += 18;

  let htfPairLabel = 'HTF H1/H4';
  let htfPairValue = `${ind.h1Bias}/${ind.h4Bias}`;

  if (timeframe === '1d') {
    if (ind.d1Bias === 'LONG') bullPts += 18;
    else if (ind.d1Bias === 'SHORT') bearPts += 18;
    else if (ind.h4Bias === 'LONG') bullPts += 10;
    else if (ind.h4Bias === 'SHORT') bearPts += 10;
    htfPairLabel = 'HTF D1/H4';
    htfPairValue = `${ind.d1Bias}/${ind.h4Bias}`;
  } else if (timeframe === '1h' || timeframe === '4h') {
    if (ind.d1Bias === 'LONG') bullPts += 14;
    else if (ind.d1Bias === 'SHORT') bearPts += 14;
    if (ind.h4Bias === 'LONG') bullPts += 10;
    else if (ind.h4Bias === 'SHORT') bearPts += 10;
    htfPairLabel = 'HTF H4/D1';
    htfPairValue = `${ind.h4Bias}/${ind.d1Bias}`;
  } else if (timeframe === '1m' || timeframe === '5m') {
    if (ind.h1Bias === 'LONG') bullPts += 12;
    else if (ind.h1Bias === 'SHORT') bearPts += 12;
    if (ind.h4Bias === 'LONG') bullPts += 8;
    else if (ind.h4Bias === 'SHORT') bearPts += 8;
    if (ind.m5Bias === 'LONG') bullPts += 6;
    else if (ind.m5Bias === 'SHORT') bearPts += 6;
    htfPairLabel = 'HTF M5/H1';
    htfPairValue = `${ind.m5Bias}/${ind.h1Bias}`;
  } else {
    if (ind.h4Bias === 'LONG') bullPts += 14;
    else if (ind.h4Bias === 'SHORT') bearPts += 14;
    if (ind.h1Bias === 'LONG') bullPts += 10;
    else if (ind.h1Bias === 'SHORT') bearPts += 10;
  }

  if (ind.htfSource === 'INSUFFICIENT') {
    riskFlags.push('HTF_INSUFFICIENT');
  } else {
    evidence.push(`Đa khung [${tfMeta.shortLabel} · ${ind.htfSource}]: ${htfPairValue}`);
    const htfBiases = [ind.m5Bias, ind.h1Bias, ind.h4Bias, ind.d1Bias];
    const htfBullCascade = htfBiases.filter((b) => b === 'LONG').length;
    const htfBearCascade = htfBiases.filter((b) => b === 'SHORT').length;
    if (htfBullCascade >= 3) {
      bullPts += 5;
      evidence.push(`Cascade Đa khung M5–D1 (${htfBullCascade}/4 tăng)`);
    } else if (htfBearCascade >= 3) {
      bearPts += 5;
      evidence.push(`Cascade Đa khung M5–D1 (${htfBearCascade}/4 giảm)`);
    }
  }

  if (ind.cvdSource === 'UNAVAILABLE') {
    riskFlags.push('CVD_UNAVAILABLE');
  } else {
    if (ind.cvdSource === 'CANDLE_BODY_PROXY') {
      riskFlags.push('CVD_OHLCV_PROXY');
    }
    if (ind.spotCvdDelta > 4) bullPts += 18;
    else if (ind.spotCvdDelta < -4) bearPts += 18;
  }

  if (ind.obvSlope > 0) bullPts += 8;
  else if (ind.obvSlope < 0) bearPts += 8;

  if (ind.fundingRate !== null) {
    if (ind.fundingRate > 0.0006) {
      bearPts += 14;
      riskFlags.push('FUNDING_OVERHEATED_LONG');
    } else if (ind.fundingRate < -0.0003) {
      bullPts += 14;
      riskFlags.push('FUNDING_OVERHEATED_SHORT');
    }
  }

  let direction: VoteDirection = 'NEUTRAL';
  let confidence = 52;
  if (regime === 'Sideway Nhiễu Rủi ro') {
    direction = 'NEUTRAL';
    confidence = 44;
    riskFlags.push('REGIME_CHOPPY');
  } else if (bullPts - bearPts >= 18) {
    direction = 'LONG';
    confidence = Math.min(95, 52 + (bullPts - bearPts) * 0.56);
  } else if (bearPts - bullPts >= 18) {
    direction = 'SHORT';
    confidence = Math.min(95, 52 + (bearPts - bullPts) * 0.56);
  }

  const fundingLabel =
    ind.fundingRate !== null ? `${(ind.fundingRate * 100).toFixed(4)}%` : 'Spot (N/A)';
  const summary =
    direction === 'LONG'
      ? `[${tfMeta.shortLabel}] Delta KL (${ind.spotCvdDelta >= 0 ? '+' : ''}$${ind.spotCvdDelta.toFixed(1)}M · ${ind.cvdSource}), ${htfPairLabel} (${htfPairValue}) & EMA200 hỗ trợ tăng.`
      : direction === 'SHORT'
        ? `[${tfMeta.shortLabel}] Áp lực bán ròng ($${ind.spotCvdDelta.toFixed(1)}M · ${ind.cvdSource}), ${htfPairLabel} (${htfPairValue}) nghiêng giảm.`
        : `[${tfMeta.shortLabel}] Thiếu đồng thuận đa khung (${htfPairValue} · ${regime}), ưu tiên quan sát.`;

  return {
    agentId: 'macro_scout',
    name: 'Trinh sát Vĩ mô',
    role: 'Cấu trúc & Đa khung',
    direction,
    confidence: Math.round(confidence),
    scoreContribution: Math.round(confidence),
    summary,
    metrics: [
      { label: 'Vol Delta', value: `${ind.spotCvdDelta >= 0 ? '+' : ''}$${ind.spotCvdDelta.toFixed(1)}M` },
      { label: htfPairLabel, value: htfPairValue },
      { label: 'Funding', value: fundingLabel },
    ],
    evidence,
    riskFlags,
    dataQuality: ind.dataStatus,
    errorState: null,
    latencyMs: Math.max(1, Date.now() - startMs),
    timestamp: now,
  };
}

export function evaluateQuantAnalyst(
  price: number,
  ind: TechnicalIndicators,
  now: number,
): AgentSignal {
  const startMs = Date.now();
  if (!ind.dataValid || !Number.isFinite(price) || price <= 0) {
    return buildUnavailableAgentSignal(
      'quant_analyst',
      'Chuyên gia Định lượng',
      'Hội tụ Đa Chỉ báo',
      ind.dataIssues[0] ?? 'Thiếu chuỗi nến hợp lệ',
      now,
      startMs,
    );
  }

  let bullFactors = 0;
  let bearFactors = 0;
  const evidence: string[] = [];
  const riskFlags: string[] = [];

  if (!ind.emaWarmupValid) riskFlags.push('EMA_WARMUP_SHORT');
  if (!ind.macdWarmupValid) riskFlags.push('MACD_WARMUP_SHORT');

  // 1. EMA ribbon + SMA20 confirmation
  if (ind.ema9 > ind.ema21 && ind.ema21 > ind.ema50) {
    bullFactors += 2;
    evidence.push('EMA Ribbon sắp xếp tăng (EMA9 > EMA21 > EMA50)');
  } else if (ind.ema9 < ind.ema21 && ind.ema21 < ind.ema50) {
    bearFactors += 2;
    evidence.push('EMA Ribbon sắp xếp giảm (EMA9 < EMA21 < EMA50)');
  } else if (price > ind.ema21 && price > ind.sma20) {
    bullFactors += 1;
  } else if (price < ind.ema21 && price < ind.sma20) {
    bearFactors += 1;
  }

  // 2. RSI healthy momentum zone
  if (ind.rsi14 >= 46 && ind.rsi14 <= 70) {
    bullFactors += 1.5;
    evidence.push(`RSI(14)=${ind.rsi14.toFixed(1)} vùng động lượng tăng khỏe`);
  } else if (ind.rsi14 <= 54 && ind.rsi14 >= 30) {
    bearFactors += 1.5;
    evidence.push(`RSI(14)=${ind.rsi14.toFixed(1)} vùng động lượng giảm`);
  } else if (ind.rsi14 > 76) {
    bearFactors += 1;
    riskFlags.push('RSI_OVERBOUGHT');
  } else if (ind.rsi14 < 24) {
    bullFactors += 1;
    riskFlags.push('RSI_OVERSOLD');
  }

  // 3. MACD histogram momentum
  if (ind.macdWarmupValid) {
    if (ind.macdHistogram > 0 && ind.macdLine > ind.macdSignal) bullFactors += 1.5;
    else if (ind.macdHistogram < 0 && ind.macdLine < ind.macdSignal) bearFactors += 1.5;
  }

  // 4. VWAP position
  if (price > ind.vwap24) bullFactors += 1;
  else bearFactors += 1;

  // 5. Swing structure BOS/CHoCH + ADX directional DI confirmation
  if (ind.structureBias === 'BULLISH') {
    bullFactors += 1.2;
    evidence.push(`Cấu trúc giá ${ind.structureEvent}`);
  } else if (ind.structureBias === 'BEARISH') {
    bearFactors += 1.2;
    evidence.push(`Cấu trúc giá ${ind.structureEvent}`);
  }

  if (ind.adx14 >= 20) {
    if (ind.plusDi14 > ind.minusDi14) bullFactors += 0.8;
    else if (ind.minusDi14 > ind.plusDi14) bearFactors += 0.8;
  } else {
    riskFlags.push('ADX_WEAK_TREND');
  }

  // 6. Causal Swing RSI Divergence & ATR Expansion Confirmation
  const rsiDiv = ind.rsiDivergence ?? 'NONE';
  if (rsiDiv === 'BULL_DIV') {
    bullFactors += 1.25;
    evidence.push('Phân kỳ tăng RSI(14) (BULL_DIV) — lực bán suy yếu');
  } else if (rsiDiv === 'BEAR_DIV') {
    bearFactors += 1.25;
    evidence.push('Phân kỳ giảm RSI(14) (BEAR_DIV) — động lượng đỉnh suy kiệt');
  }

  let direction: VoteDirection = 'NEUTRAL';
  let confidence = 50;
  const diff = bullFactors - bearFactors;
  if (diff >= 1.5) {
    direction = 'LONG';
    confidence = Math.min(96, 55 + diff * 7.2);
  } else if (diff <= -1.5) {
    direction = 'SHORT';
    confidence = Math.min(96, 55 + Math.abs(diff) * 7.2);
  }

  const structLabel =
    ind.structureBias === 'BULLISH' ? 'Tăng' : ind.structureBias === 'BEARISH' ? 'Giảm' : 'Ngang';

  const summary =
    direction === 'LONG'
      ? `Hội tụ ${bullFactors.toFixed(1)}/8.0 điểm: EMA9>21>50, RSI(${ind.rsi14.toFixed(1)}), ADX(${ind.adx14.toFixed(1)}), cấu trúc ${structLabel}.`
      : direction === 'SHORT'
        ? `Hội tụ ${bearFactors.toFixed(1)}/8.0 giảm: Dưới VWAP, MACD âm, ADX(${ind.adx14.toFixed(1)}), cấu trúc ${structLabel}.`
        : `Động lượng phân hóa (RSI ${ind.rsi14.toFixed(1)}, ADX ${ind.adx14.toFixed(1)}), chưa đạt ngưỡng vào.`;

  return {
    agentId: 'quant_analyst',
    name: 'Chuyên gia Định lượng',
    role: 'Hội tụ Đa Chỉ báo',
    direction,
    confidence: Math.round(confidence),
    scoreContribution: Math.round(confidence),
    summary,
    metrics: [
      { label: 'RSI / ADX', value: `${ind.rsi14.toFixed(1)} / ${ind.adx14.toFixed(1)}` },
      {
        label: 'POC VP',
        value: `$${ind.volumeProfile.poc.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
      },
      { label: 'ATR(14)', value: `$${ind.atr14.toFixed(0)}` },
    ],
    evidence,
    riskFlags,
    dataQuality: ind.dataStatus,
    errorState: null,
    latencyMs: Math.max(1, Date.now() - startMs),
    timestamp: now,
  };
}

export function evaluateOrderflowRadar(
  price: number,
  ind: TechnicalIndicators,
  now: number,
): AgentSignal {
  const startMs = Date.now();
  if (!ind.dataValid || !Number.isFinite(price) || price <= 0) {
    return buildUnavailableAgentSignal(
      'orderflow_radar',
      'Radar Sổ lệnh',
      'Sổ lệnh & Thanh khoản',
      ind.dataIssues[0] ?? 'Thiếu chuỗi nến hợp lệ',
      now,
      startMs,
    );
  }

  let bullScore = 0;
  let bearScore = 0;
  const evidence: string[] = [];
  const riskFlags: string[] = [];

  // Only score Orderbook depth when genuine exchange depth exists (ZERO fake EMA proxy)
  if (ind.orderbookSource === 'EXCHANGE_DEPTH') {
    if (ind.orderbookImbalance > 0.2) {
      bullScore += 34;
      evidence.push(`Bid/Ask Depth +${Math.round(ind.orderbookImbalance * 100)}% nghiêng mua`);
    } else if (ind.orderbookImbalance < -0.2) {
      bearScore += 34;
      evidence.push(`Bid/Ask Depth ${Math.round(ind.orderbookImbalance * 100)}% nghiêng bán`);
    }
  } else {
    riskFlags.push('ORDERBOOK_UNAVAILABLE');
  }

  if (ind.sweepSignal === 'BULL_SWEEP') {
    bullScore += 36;
    evidence.push('Nến rút chân quét thanh khoản đáy (BULL_SWEEP)');
  } else if (ind.sweepSignal === 'BEAR_SWEEP') {
    bearScore += 36;
    evidence.push('Nến từ chối thanh khoản đỉnh (BEAR_SWEEP)');
  }

  if (ind.volumeRatio >= 1.15) {
    if (price >= ind.vwap24) {
      bullScore += 24;
      evidence.push(`Volume mở rộng ${ind.volumeRatio.toFixed(2)}x trên VWAP`);
    } else {
      bearScore += 24;
      evidence.push(`Volume mở rộng ${ind.volumeRatio.toFixed(2)}x dưới VWAP`);
    }
  }

  if (ind.cvdSource !== 'UNAVAILABLE') {
    if (ind.cvdSource === 'CANDLE_BODY_PROXY') {
      riskFlags.push('CVD_OHLCV_PROXY');
    }
    if (ind.spotCvdDelta > 3) {
      bullScore += 20;
      evidence.push(`CVD dương +$${ind.spotCvdDelta.toFixed(1)}M (${ind.cvdSource})`);
    } else if (ind.spotCvdDelta < -3) {
      bearScore += 20;
      evidence.push(`CVD âm $${ind.spotCvdDelta.toFixed(1)}M (${ind.cvdSource})`);
    }
  }

  let direction: VoteDirection = 'NEUTRAL';
  let confidence = 48;
  if (bullScore - bearScore >= 22) {
    direction = 'LONG';
    confidence = Math.min(97, 54 + (bullScore - bearScore) * 0.55);
  } else if (bearScore - bullScore >= 22) {
    direction = 'SHORT';
    confidence = Math.min(97, 54 + (bearScore - bullScore) * 0.55);
  }

  const imbalanceLabel =
    ind.orderbookSource === 'EXCHANGE_DEPTH'
      ? `${ind.orderbookImbalance >= 0 ? '+' : ''}${Math.round(ind.orderbookImbalance * 100)}%`
      : 'N/A (No Depth)';

  const summary =
    ind.sweepSignal === 'BULL_SWEEP'
      ? `Quét đáy BULL_SWEEP · Vol ${ind.volumeRatio.toFixed(2)}x · Depth ${imbalanceLabel}.`
      : ind.sweepSignal === 'BEAR_SWEEP'
        ? `Từ chối đỉnh BEAR_SWEEP · Vol ${ind.volumeRatio.toFixed(2)}x · Depth ${imbalanceLabel}.`
        : direction !== 'NEUTRAL'
          ? `Dòng tiền ${direction} · Depth ${imbalanceLabel} · Vol ${ind.volumeRatio.toFixed(2)}x (Z=${ind.volumeZScore.toFixed(1)}).`
          : `Thanh khoản cân bằng (Depth ${imbalanceLabel}, Vol ${ind.volumeRatio.toFixed(2)}x), chưa có đột biến.`;

  return {
    agentId: 'orderflow_radar',
    name: 'Radar Sổ lệnh',
    role: 'Sổ lệnh & Thanh khoản',
    direction,
    confidence: Math.round(confidence),
    scoreContribution: Math.round(confidence),
    summary,
    metrics: [
      { label: 'Bid/Ask', value: imbalanceLabel },
      { label: 'Vol / Z', value: `${ind.volumeRatio.toFixed(2)}x (${ind.volumeZScore.toFixed(1)})` },
      {
        label: 'Sweep',
        value:
          ind.sweepSignal === 'NONE'
            ? 'Không'
            : ind.sweepSignal === 'BULL_SWEEP'
              ? 'Rút chân đáy'
              : 'Từ chối đỉnh',
      },
    ],
    evidence,
    riskFlags,
    dataQuality: ind.dataStatus,
    errorState: null,
    latencyMs: Math.max(1, Date.now() - startMs),
    timestamp: now,
  };
}

export function evaluateLiquidityHunter(
  price: number,
  ind: TechnicalIndicators,
  now: number,
  liquidationMap?: LiquidationHeatmapSummary,
): AgentSignal {
  const startMs = Date.now();
  if (!ind.dataValid || !Number.isFinite(price) || price <= 0) {
    return buildUnavailableAgentSignal(
      'liquidity_hunter',
      'Thợ săn Thanh khoản',
      'SMC / FVG & Quét Stop',
      ind.dataIssues[0] ?? 'Thiếu chuỗi nến hợp lệ',
      now,
      startMs,
    );
  }

  let bullScore = 0;
  let bearScore = 0;
  const evidence: string[] = [];
  const riskFlags: string[] = [];

  if (ind.sweepSignal === 'BULL_SWEEP') {
    bullScore += 42;
    evidence.push(`Quét thanh khoản đáy (BULL_SWEEP), râu từ chối ${(ind.wickRejectionRatio * 100).toFixed(0)}%`);
  } else if (ind.sweepSignal === 'BEAR_SWEEP') {
    bearScore += 42;
    evidence.push(`Quét thanh khoản đỉnh (BEAR_SWEEP), râu từ chối ${(ind.wickRejectionRatio * 100).toFixed(0)}%`);
  }

  if (ind.fvgSignal === 'BULL_FVG') {
    bullScore += 32;
    evidence.push('Tồn tại Fair Value Gap tăng (BULL_FVG) chưa lấp');
  } else if (ind.fvgSignal === 'BEAR_FVG') {
    bearScore += 32;
    evidence.push('Tồn tại Fair Value Gap giảm (BEAR_FVG) chưa lấp');
  }

  if (ind.structureEvent === 'BOS_BULL' || ind.structureEvent === 'CHOCH_BULL') {
    bullScore += 24;
    evidence.push(`Xác nhận dịch chuyển cấu trúc ${ind.structureEvent}`);
  } else if (ind.structureEvent === 'BOS_BEAR' || ind.structureEvent === 'CHOCH_BEAR') {
    bearScore += 24;
    evidence.push(`Xác nhận dịch chuyển cấu trúc ${ind.structureEvent}`);
  }

  const atr = Math.max(ind.atr14, price * 0.002);
  const distToRes =
    ind.srLevels.resistances.length > 0 && ind.srLevels.nearestResistance > price
      ? (ind.srLevels.nearestResistance - price) / atr
      : 3;
  const distToSup =
    ind.srLevels.supports.length > 0 && price > ind.srLevels.nearestSupport
      ? (price - ind.srLevels.nearestSupport) / atr
      : 3;
  if (distToRes < 0.7 && bullScore > bearScore) {
    riskFlags.push('LIQUIDITY_CEILING_NEAR');
    evidence.push(`Vùng cung/kháng cự ngay phía trên (${distToRes.toFixed(1)}x ATR)`);
  }
  if (distToSup < 0.7 && bearScore > bullScore) {
    riskFlags.push('LIQUIDITY_FLOOR_NEAR');
    evidence.push(`Vùng cầu/hỗ trợ ngay phía dưới (${distToSup.toFixed(1)}x ATR)`);
  }

  if (liquidationMap && liquidationMap.clusters.length > 0) {
    if (liquidationMap.tacticalMode === 'HUNT_RECLAIM') {
      riskFlags.push('MAGNET_RECLAIM_ACTIVE');
      if (ind.sweepSignal === 'BULL_SWEEP') bullScore += 12;
      else if (ind.sweepSignal === 'BEAR_SWEEP') bearScore += 12;
    } else if (liquidationMap.tacticalMode === 'AVOID_WICK_TRAP') {
      if (liquidationMap.magnetSide === 'ABOVE_SHORTS') riskFlags.push('STOP_HUNT_TRAP_ABOVE');
      else if (liquidationMap.magnetSide === 'BELOW_LONGS') riskFlags.push('STOP_HUNT_TRAP_BELOW');
    } else if (liquidationMap.tacticalMode === 'MAGNET_PULL') {
      if (liquidationMap.magnetSide === 'ABOVE_SHORTS') bullScore += 8;
      else if (liquidationMap.magnetSide === 'BELOW_LONGS') bearScore += 8;
    }
    evidence.push(
      `Liquidity Magnet $${liquidationMap.magnetPrice.toLocaleString('en-US')} (${liquidationMap.magnetDistancePct >= 0 ? '+' : ''}${liquidationMap.magnetDistancePct}%, ${liquidationMap.magnetIntensity}/100)`,
    );
  }

  let direction: VoteDirection = 'NEUTRAL';
  let confidence = 48;
  if (bullScore - bearScore >= 20) {
    direction = 'LONG';
    confidence = Math.min(96, 54 + (bullScore - bearScore) * 0.52);
  } else if (bearScore - bullScore >= 20) {
    direction = 'SHORT';
    confidence = Math.min(96, 54 + (bearScore - bullScore) * 0.52);
  }

  const magnetTag = liquidationMap
    ? ` · Magnet $${liquidationMap.magnetPrice.toLocaleString('en-US')} (${liquidationMap.magnetDistancePct >= 0 ? '+' : ''}${liquidationMap.magnetDistancePct}%)`
    : '';
  const summary =
    ind.sweepSignal !== 'NONE' || ind.fvgSignal !== 'NONE'
      ? `SMC ${direction} · Sweep ${ind.sweepSignal} · ${ind.fvgSignal}${magnetTag}.`
      : `Vùng thanh khoản POC $${ind.volumeProfile.poc.toFixed(0)}${magnetTag}.`;

  return {
    agentId: 'liquidity_hunter',
    name: 'Thợ săn Thanh khoản',
    role: 'SMC / FVG & Quét Stop',
    direction,
    confidence: Math.round(confidence),
    scoreContribution: Math.round(confidence),
    summary,
    metrics: [
      { label: 'FVG', value: ind.fvgSignal === 'NONE' ? 'Không' : ind.fvgSignal },
      {
        label: 'Magnet',
        value: liquidationMap
          ? `$${liquidationMap.magnetPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
          : `${(ind.wickRejectionRatio * 100).toFixed(0)}%`,
      },
      { label: 'Sweep', value: ind.sweepSignal === 'NONE' ? 'Sạch' : ind.sweepSignal },
    ],
    evidence,
    riskFlags,
    dataQuality: ind.dataStatus,
    errorState: null,
    latencyMs: Math.max(1, Date.now() - startMs),
    timestamp: now,
  };
}

export function evaluateRegimeSentinel(
  price: number,
  ind: TechnicalIndicators,
  regime: MarketRegime,
  now: number,
): AgentSignal {
  const startMs = Date.now();
  if (!ind.dataValid || !Number.isFinite(price) || price <= 0) {
    return buildUnavailableAgentSignal(
      'regime_sentinel',
      'Giám sát Chế độ',
      'Hiệu suất ER & Độ giãn Z',
      ind.dataIssues[0] ?? 'Thiếu chuỗi nến hợp lệ',
      now,
      startMs,
    );
  }

  const evidence: string[] = [];
  const riskFlags: string[] = [];
  const isSqueezeRelease = ind.bbPercentile <= 25 && ind.volumeRatio >= 1.15;
  const isChopNoise = regime === 'Sideway Nhiễu Rủi ro' || (ind.kaufmanEr < 0.20 && ind.adx14 < 19);
  const absZ = Math.abs(ind.priceZScore20);

  let bullScore = 0;
  let bearScore = 0;

  if (isChopNoise) {
    riskFlags.push('CHOP_LOW_EFFICIENCY');
    evidence.push(`Kaufman ER=${ind.kaufmanEr.toFixed(2)} (<0.20) + ADX=${ind.adx14.toFixed(1)} cảnh báo nhiễu`);
  } else if (ind.kaufmanEr >= 0.36 || isSqueezeRelease) {
    if (price > ind.sma20 && ind.ema9 > ind.ema21) {
      bullScore += ind.kaufmanEr >= 0.45 ? 46 : 36;
      evidence.push(`Xu hướng hiệu suất cao ER=${ind.kaufmanEr.toFixed(2)} nghiêng TĂNG`);
    } else if (price < ind.sma20 && ind.ema9 < ind.ema21) {
      bearScore += ind.kaufmanEr >= 0.45 ? 46 : 36;
      evidence.push(`Xu hướng hiệu suất cao ER=${ind.kaufmanEr.toFixed(2)} nghiêng GIẢM`);
    }
  }

  const atrExp = ind.atrExpansionRatio ?? 1;
  if (isSqueezeRelease || (atrExp >= 1.28 && ind.volumeRatio >= 1.1)) {
    const squeezePts = isSqueezeRelease ? 26 : 16;
    evidence.push(
      isSqueezeRelease
        ? `Nén BB Percentile ${ind.bbPercentile}% kèm Volume ${ind.volumeRatio.toFixed(2)}x bung nổ`
        : `ATR(5)/ATR(20) mở rộng x${atrExp.toFixed(2)} xác nhận xung lực mới`,
    );
    if (price >= ind.bbMiddle) bullScore += squeezePts;
    else bearScore += squeezePts;
  } else if (atrExp < 0.72) {
    riskFlags.push('VOLATILITY_COMPRESSION');
    evidence.push(`Biến động nén chặt ATR Exp x${atrExp.toFixed(2)} — chờ nến xác nhận`);
  }

  if (absZ > 2.3 && !isSqueezeRelease) {
    riskFlags.push('STATISTICAL_OVEREXTENSION');
    evidence.push(`Giá giãn quá mức Z=${ind.priceZScore20.toFixed(2)}σ so với SMA20 — cảnh báo hồi quy`);
    // Penalize chasing the overextended direction
    if (ind.priceZScore20 > 2.3) bullScore = Math.max(0, bullScore - 28);
    if (ind.priceZScore20 < -2.3) bearScore = Math.max(0, bearScore - 28);
  } else if (ind.priceZScore20 >= 0.25 && ind.priceZScore20 <= 1.75) {
    bullScore += 18;
  } else if (ind.priceZScore20 <= -0.25 && ind.priceZScore20 >= -1.75) {
    bearScore += 18;
  }

  let direction: VoteDirection = 'NEUTRAL';
  let confidence = 50;
  if (isChopNoise && Math.abs(bullScore - bearScore) < 35) {
    direction = 'NEUTRAL';
    confidence = 42;
  } else if (bullScore - bearScore >= 20) {
    direction = 'LONG';
    confidence = Math.min(95, 55 + (bullScore - bearScore) * 0.52);
  } else if (bearScore - bullScore >= 20) {
    direction = 'SHORT';
    confidence = Math.min(95, 55 + (bearScore - bullScore) * 0.52);
  }

  const summary = isChopNoise
    ? `Phát hiện nhiễu (ER=${ind.kaufmanEr.toFixed(2)}, ADX=${ind.adx14.toFixed(1)}) — giữ thế phòng thủ.`
    : isSqueezeRelease
      ? `Giải phóng nén BB (${ind.bbPercentile}% pct) · ER=${ind.kaufmanEr.toFixed(2)} · Z=${ind.priceZScore20.toFixed(2)}σ.`
      : `ER=${ind.kaufmanEr.toFixed(2)} · Z-Score ${ind.priceZScore20.toFixed(2)}σ · BB Pct ${ind.bbPercentile}%.`;

  return {
    agentId: 'regime_sentinel',
    name: 'Giám sát Chế độ',
    role: 'Hiệu suất ER & Độ giãn Z',
    direction,
    confidence: Math.round(confidence),
    scoreContribution: Math.round(confidence),
    summary,
    metrics: [
      { label: 'Kaufman ER', value: ind.kaufmanEr.toFixed(2) },
      { label: 'Z-Score20', value: `${ind.priceZScore20 >= 0 ? '+' : ''}${ind.priceZScore20.toFixed(2)}σ` },
      { label: 'BB Pct', value: `${ind.bbPercentile}%` },
    ],
    evidence,
    riskFlags,
    dataQuality: ind.dataStatus,
    errorState: null,
    latencyMs: Math.max(1, Date.now() - startMs),
    timestamp: now,
  };
}

export function evaluateStrategyArchitect(
  price: number,
  ind: TechnicalIndicators,
  regime: MarketRegime,
  consensus: { direction: 'LONG' | 'SHORT' | 'NEUTRAL'; score: number },
  config: StrategyConfig,
  now: number,
): AgentSignal {
  const startMs = Date.now();
  if (!ind.dataValid || !Number.isFinite(price) || price <= 0) {
    return buildUnavailableAgentSignal(
      'strategy_architect',
      'Kiến trúc Chiến lược',
      'Thiết kế Kèo & R:R',
      ind.dataIssues[0] ?? 'Thiếu chuỗi nến hợp lệ',
      now,
      startMs,
    );
  }

  const evidence: string[] = [];
  const riskFlags: string[] = [];
  const effAuto = resolveEffectiveAutoStrategy(config);
  const atr = Math.max(ind.atr14, price * 0.0025);
  const emaDistAtr = Math.abs(price - ind.ema21) / atr;
  const isSqueezeRelease = ind.bbPercentile <= 25 && ind.volumeRatio >= 1.15;

  let playbook = 'Trend Continuation';
  let stopMult = effAuto.slAtrMult;
  let rrFloor = Math.max(2.55, effAuto.effectiveMinRr);

  if (regime === 'Sideway Nhiễu Rủi ro' || (ind.kaufmanEr < 0.2 && ind.adx14 < 18)) {
    playbook = 'Capital Preservation (No-Trade)';
    riskFlags.push('NO_TREND_PLAYBOOK');
  } else if (
    (ind.sweepSignal === 'BULL_SWEEP' && ind.fvgSignal === 'BULL_FVG') ||
    (ind.sweepSignal === 'BEAR_SWEEP' && ind.fvgSignal === 'BEAR_FVG') ||
    ind.sweepSignal !== 'NONE' ||
    ind.structureEvent.startsWith('CHOCH')
  ) {
    playbook = 'Liquidity Sweep + FVG Reversal';
    stopMult = Number((effAuto.slAtrMult * 0.94).toFixed(2));
    rrFloor = Math.max(2.75, effAuto.effectiveMinRr + 0.2);
  } else if (isSqueezeRelease || ind.bbBandwidth < 0.015) {
    playbook = 'Squeeze Release Breakout';
    stopMult = Number((effAuto.slAtrMult * 0.97).toFixed(2));
    rrFloor = Math.max(2.65, effAuto.effectiveMinRr + 0.15);
  } else if (ind.adx14 >= 22 && emaDistAtr <= 1.05 && Math.abs(ind.priceZScore20) <= 1.6) {
    playbook = 'Pullback-to-Value Continuation';
    stopMult = Number((effAuto.slAtrMult * 0.94).toFixed(2));
    rrFloor = Math.max(2.7, effAuto.effectiveMinRr + 0.2);
    evidence.push(`Hồi quy chuẩn về vùng giá trị EMA21 (${emaDistAtr.toFixed(2)}x ATR)`);
  }

  const stopDist = atr * stopMult;
  const tp2Dist = stopDist * Math.max(effAuto.effectiveMinRr, rrFloor);

  if (Math.abs(ind.priceZScore20) > 2.35 && !isSqueezeRelease) {
    riskFlags.push('OVEREXTENDED_CHASE');
    evidence.push(`Cảnh báo đuổi giá xa SMA20 (Z=${ind.priceZScore20.toFixed(2)}σ)`);
  }

  let srRoomRatio = 2.5;
  if (consensus.direction === 'LONG') {
    if (ind.srLevels.resistances.length === 0) {
      srRoomRatio = 3.2;
      evidence.push('Phá đỉnh 60 nến — không có kháng cự Pivot phía trên');
    } else {
      const distToRes = ind.srLevels.nearestResistance - price;
      srRoomRatio = distToRes > 0 ? distToRes / stopDist : 2.5;
      if (distToRes > 0 && distToRes < stopDist * 1.1) {
        riskFlags.push('RESISTANCE_NEARBY');
        evidence.push(`Cận kháng cự Pivot $${ind.srLevels.nearestResistance.toLocaleString('en-US')}`);
      } else {
        evidence.push(`Khoảng thoáng tới TP2 ~${((tp2Dist / price) * 100).toFixed(2)}%`);
      }
    }
  } else if (consensus.direction === 'SHORT') {
    if (ind.srLevels.supports.length === 0) {
      srRoomRatio = 3.2;
      evidence.push('Phá đáy 60 nến — không có hỗ trợ Pivot phía dưới');
    } else {
      const distToSup = price - ind.srLevels.nearestSupport;
      srRoomRatio = distToSup > 0 ? distToSup / stopDist : 2.5;
      if (distToSup > 0 && distToSup < stopDist * 1.1) {
        riskFlags.push('SUPPORT_NEARBY');
        evidence.push(`Cận hỗ trợ Pivot $${ind.srLevels.nearestSupport.toLocaleString('en-US')}`);
      } else {
        evidence.push(`Khoảng thoáng tới TP2 ~${((tp2Dist / price) * 100).toFixed(2)}%`);
      }
    }
  }

  evidence.push(`Playbook: ${playbook}`);
  evidence.push(`Cấu trúc: ${ind.structureEvent} · ER ${ind.kaufmanEr.toFixed(2)} · BB Pct ${ind.bbPercentile}%`);

  const direction: VoteDirection =
    consensus.direction === 'NEUTRAL' || regime === 'Sideway Nhiễu Rủi ro'
      ? 'NEUTRAL'
      : consensus.direction;

  const baseConf = consensus.direction === 'NEUTRAL' ? 46 : consensus.score;
  const srAdj = riskFlags.includes('RESISTANCE_NEARBY') || riskFlags.includes('SUPPORT_NEARBY') ? -10 : 6;
  const chaseAdj = riskFlags.includes('OVEREXTENDED_CHASE') ? -8 : 0;
  const confidence = Math.max(0, Math.min(96, Math.round(baseConf + srAdj + chaseAdj)));

  const slPreview =
    direction === 'LONG' ? price - stopDist : direction === 'SHORT' ? price + stopDist : price;
  const tpPreview =
    direction === 'LONG' ? price + tp2Dist : direction === 'SHORT' ? price - tp2Dist : price;

  const summary =
    direction === 'NEUTRAL'
      ? `Chưa kích hoạt Playbook (${playbook}) trong pha ${regime}.`
      : `Playbook ${playbook} (${direction}): Entry ~$${price.toLocaleString('en-US')}, SL $${slPreview.toFixed(0)}, TP2 $${tpPreview.toFixed(0)} · SR Room ${srRoomRatio.toFixed(1)}R.`;

  return {
    agentId: 'strategy_architect',
    name: 'Kiến trúc Chiến lược',
    role: 'Thiết kế Kèo & R:R',
    direction,
    confidence,
    scoreContribution: confidence,
    summary,
    metrics: [
      { label: 'Playbook', value: playbook.split(' ').slice(0, 2).join(' ') },
      { label: 'Cấu trúc', value: ind.structureEvent },
      { label: 'SR Room', value: `${Math.min(9.9, Math.max(0, srRoomRatio)).toFixed(1)}R` },
    ],
    evidence,
    riskFlags,
    dataQuality: ind.dataStatus,
    errorState: null,
    latencyMs: Math.max(1, Date.now() - startMs),
    timestamp: now,
  };
}

export function computeRegimeAdaptiveWeights(
  weights: StrategyConfig['agentWeights'],
  regime?: MarketRegime,
): {
  macro_scout: number;
  quant_analyst: number;
  orderflow_radar: number;
  liquidity_hunter: number;
  regime_sentinel: number;
  regimeDamping: number;
  profileLabel: string;
} {
  let wMacro = Math.max(0, weights.macro_scout || 0);
  let wQuant = Math.max(0, weights.quant_analyst || 0);
  let wOrder = Math.max(0, weights.orderflow_radar || 0);
  let wLiq = Math.max(0, weights.liquidity_hunter ?? 0.15);
  let wReg = Math.max(0, weights.regime_sentinel ?? 0.15);
  let regimeDamping = 1;
  let profileLabel = 'Cân bằng Chuẩn';

  if (regime === 'Mở rộng Xu hướng Tăng' || regime === 'Mở rộng Xu hướng Giảm') {
    wMacro *= 1.2;
    wQuant *= 1.18;
    wReg *= 1.1;
    profileLabel = 'Trend Authority (Macro/Quant+)';
  } else if (regime === 'Quét Thanh khoản & Hấp thụ') {
    wLiq *= 1.35;
    wOrder *= 1.28;
    wMacro *= 0.85;
    profileLabel = 'Liquidity Reclaim (SMC/Orderflow+)';
  } else if (regime === 'Tích lũy Nén Biến động') {
    wReg *= 1.28;
    wOrder *= 1.18;
    wLiq *= 1.12;
    profileLabel = 'Squeeze Watch (Regime/Depth+)';
  } else if (regime === 'Sideway Nhiễu Rủi ro') {
    wReg *= 1.35;
    regimeDamping = 0.84;
    profileLabel = 'Defensive Chop Filter (-16%)';
  }

  return {
    macro_scout: wMacro,
    quant_analyst: wQuant,
    orderflow_radar: wOrder,
    liquidity_hunter: wLiq,
    regime_sentinel: wReg,
    regimeDamping,
    profileLabel,
  };
}

export function computeConsensus(
  signals: {
    macro_scout: AgentSignal;
    quant_analyst: AgentSignal;
    orderflow_radar: AgentSignal;
    liquidity_hunter?: AgentSignal;
    regime_sentinel?: AgentSignal;
  },
  config: StrategyConfig,
  regime?: MarketRegime,
): { direction: 'LONG' | 'SHORT' | 'NEUTRAL'; score: number; regimeWeightProfile?: string } {
  const adaptive = computeRegimeAdaptiveWeights(config.agentWeights, regime);
  const wMacro = adaptive.macro_scout;
  const wQuant = adaptive.quant_analyst;
  const wOrder = adaptive.orderflow_radar;
  const wLiq = signals.liquidity_hunter ? adaptive.liquidity_hunter : 0;
  const wReg = signals.regime_sentinel ? adaptive.regime_sentinel : 0;

  let longScore = 0;
  let shortScore = 0;
  let availableWeight = 0;

  const entries: Array<[AgentSignal | undefined, number]> = [
    [signals.macro_scout, wMacro],
    [signals.quant_analyst, wQuant],
    [signals.orderflow_radar, wOrder],
    [signals.liquidity_hunter, wLiq],
    [signals.regime_sentinel, wReg],
  ];

  for (const [sig, w] of entries) {
    if (!sig || w <= 0 || sig.direction === 'UNAVAILABLE') continue;
    availableWeight += w;
  }

  const denom = availableWeight > 0 ? availableWeight : 1;
  for (const [sig, w] of entries) {
    if (!sig || w <= 0 || sig.direction === 'UNAVAILABLE') continue;
    const normW = w / denom;
    if (sig.direction === 'LONG') longScore += sig.confidence * normW;
    else if (sig.direction === 'SHORT') shortScore += sig.confidence * normW;
  }

  longScore *= adaptive.regimeDamping;
  shortScore *= adaptive.regimeDamping;

  // Net margin check prevents divided committees from pushing noisy trades
  const netLong = longScore - shortScore * 0.45;
  const netShort = shortScore - longScore * 0.45;

  if (longScore > shortScore && netLong >= 38 && longScore >= 40) {
    return {
      direction: 'LONG',
      score: Math.round(longScore),
      regimeWeightProfile: adaptive.profileLabel,
    };
  }
  if (shortScore > longScore && netShort >= 38 && shortScore >= 40) {
    return {
      direction: 'SHORT',
      score: Math.round(shortScore),
      regimeWeightProfile: adaptive.profileLabel,
    };
  }
  return {
    direction: 'NEUTRAL',
    score: Math.round(Math.max(longScore, shortScore)),
    regimeWeightProfile: adaptive.profileLabel,
  };
}

function distributeTo100<K extends string>(raw: Record<K, number>, keys: K[]): Record<K, number> {
  const total = keys.reduce((acc, k) => acc + Math.max(0, raw[k] || 0), 0);
  const out = {} as Record<K, number>;
  if (total <= 0) {
    keys.forEach((k, idx) => {
      out[k] = idx === 0 ? 100 : 0;
    });
    return out;
  }
  let assigned = 0;
  let maxKey = keys[0];
  let maxVal = -1;
  for (const k of keys) {
    const val = Math.max(0, raw[k] || 0);
    if (val > maxVal) {
      maxVal = val;
      maxKey = k;
    }
    const floored = Math.floor((val / total) * 100);
    out[k] = floored;
    assigned += floored;
  }
  out[maxKey] += 100 - assigned;
  return out;
}

export function computeCouncilTelemetry(params: {
  signals: {
    macro_scout: AgentSignal;
    quant_analyst: AgentSignal;
    orderflow_radar: AgentSignal;
    liquidity_hunter: AgentSignal;
    regime_sentinel: AgentSignal;
    strategy_architect?: AgentSignal;
  };
  ind: TechnicalIndicators;
  config: StrategyConfig;
  regime: MarketRegime;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  challengesCount?: number;
}): {
  effectiveWeightsPct: {
    macro_scout: number;
    quant_analyst: number;
    orderflow_radar: number;
    liquidity_hunter: number;
    regime_sentinel: number;
  };
  voteSplitPct: { long: number; neutral: number; short: number };
  cohesionScore: number;
  synergySignals: string[];
  dominantPlaybook: string;
} {
  const { signals, ind, config, regime, direction, challengesCount = 0 } = params;
  const adaptive = computeRegimeAdaptiveWeights(config.agentWeights, regime);
  const specialistKeys: Array<
    'macro_scout' | 'quant_analyst' | 'orderflow_radar' | 'liquidity_hunter' | 'regime_sentinel'
  > = ['macro_scout', 'quant_analyst', 'orderflow_radar', 'liquidity_hunter', 'regime_sentinel'];

  const activeRawWeights: Record<(typeof specialistKeys)[number], number> = {
    macro_scout: signals.macro_scout.direction === 'UNAVAILABLE' ? 0 : adaptive.macro_scout,
    quant_analyst: signals.quant_analyst.direction === 'UNAVAILABLE' ? 0 : adaptive.quant_analyst,
    orderflow_radar: signals.orderflow_radar.direction === 'UNAVAILABLE' ? 0 : adaptive.orderflow_radar,
    liquidity_hunter: signals.liquidity_hunter.direction === 'UNAVAILABLE' ? 0 : adaptive.liquidity_hunter,
    regime_sentinel: signals.regime_sentinel.direction === 'UNAVAILABLE' ? 0 : adaptive.regime_sentinel,
  };

  const fallbackAllUnavailable = specialistKeys.every((k) => activeRawWeights[k] <= 0);
  const weightSource = fallbackAllUnavailable
    ? {
        macro_scout: adaptive.macro_scout,
        quant_analyst: adaptive.quant_analyst,
        orderflow_radar: adaptive.orderflow_radar,
        liquidity_hunter: adaptive.liquidity_hunter,
        regime_sentinel: adaptive.regime_sentinel,
      }
    : activeRawWeights;

  const effectiveWeightsPct = distributeTo100(weightSource, specialistKeys);

  const rawBallot = { long: 0, neutral: 0, short: 0 };
  let dirConfWeightedSum = 0;
  let dirWeightSum = 0;

  for (const key of specialistKeys) {
    const sig = signals[key];
    const w = effectiveWeightsPct[key];
    if (w <= 0) continue;
    if (sig.direction === 'LONG') {
      rawBallot.long += w;
      dirConfWeightedSum += sig.confidence * w;
      dirWeightSum += w;
    } else if (sig.direction === 'SHORT') {
      rawBallot.short += w;
      dirConfWeightedSum += sig.confidence * w;
      dirWeightSum += w;
    } else {
      rawBallot.neutral += w;
    }
  }

  const voteSplitPct = distributeTo100(rawBallot, ['long', 'neutral', 'short']);

  let cohesionScore = 0;
  if (dirWeightSum === 0) {
    cohesionScore = 18;
  } else {
    const dominantShare = Math.max(voteSplitPct.long, voteSplitPct.short) / 100;
    const opposingShare = Math.min(voteSplitPct.long, voteSplitPct.short) / 100;
    const avgDirConf = dirConfWeightedSum / dirWeightSum;
    const netDirectionalMargin = Math.max(0, dominantShare - opposingShare * 0.9);
    const challengePenalty = Math.min(18, challengesCount * 4);
    cohesionScore = Math.max(
      0,
      Math.min(
        100,
        Math.round(netDirectionalMargin * 100 * (0.45 + 0.55 * (avgDirConf / 100)) - challengePenalty),
      ),
    );
  }

  const synergySignals: string[] = [];
  if (direction !== 'NEUTRAL') {
    const hasSweep =
      (direction === 'LONG' && ind.sweepSignal === 'BULL_SWEEP') ||
      (direction === 'SHORT' && ind.sweepSignal === 'BEAR_SWEEP');
    const hasFvg =
      (direction === 'LONG' && ind.fvgSignal === 'BULL_FVG') ||
      (direction === 'SHORT' && ind.fvgSignal === 'BEAR_FVG');
    const hasHtfCvd =
      ind.htfBias === direction &&
      ((direction === 'LONG' && ind.spotCvdDelta > 3) ||
        (direction === 'SHORT' && ind.spotCvdDelta < -3));
    const hasDepth =
      ind.orderbookSource === 'EXCHANGE_DEPTH' &&
      ((direction === 'LONG' && ind.orderbookImbalance >= 0.2) ||
        (direction === 'SHORT' && ind.orderbookImbalance <= -0.2));
    const isSqueeze = ind.bbPercentile <= 25 && ind.volumeRatio >= 1.15;

    if (hasSweep && hasFvg) synergySignals.push('SMC Sweep + FVG');
    if (hasHtfCvd) synergySignals.push('HTF + CVD Đồng pha');
    if (isSqueeze) synergySignals.push('Bung Nén Squeeze');
    else if (ind.kaufmanEr >= 0.42 && ind.adx14 >= 20) synergySignals.push('Xu hướng Sạch ER');
    if (hasDepth) synergySignals.push('Thanh khoản Depth20');
  }

  const playbookMetric = signals.strategy_architect?.metrics.find((m) => m.label === 'Playbook')?.value;
  const dominantPlaybook = playbookMetric && playbookMetric.trim().length > 0 ? playbookMetric : 'Quan sát';

  return {
    effectiveWeightsPct,
    voteSplitPct,
    cohesionScore,
    synergySignals: synergySignals.slice(0, 3),
    dominantPlaybook,
  };
}

export function evaluateAgentReflexion(
  regime: MarketRegime,
  recentTrades?: ClosedTrade[],
): {
  adjustment: number;
  note: string;
  regimeWins: number;
  regimeLosses: number;
} {
  if (!Array.isArray(recentTrades) || recentTrades.length === 0) {
    return {
      adjustment: 0,
      note: 'Chưa có lịch sử đóng lệnh phiên — chạy chuẩn hiệu chuẩn nền.',
      regimeWins: 0,
      regimeLosses: 0,
    };
  }
  const windowTrades = recentTrades.slice(0, 8);
  const sameRegime = windowTrades.filter((t) => t.regime === regime);
  const sample = sameRegime.length >= 2 ? sameRegime : windowTrades;
  const wins = sample.filter((t) => t.outcome === 'WIN').length;
  const losses = sample.filter((t) => t.outcome === 'LOSS').length;

  let consecutiveSameRegimeLosses = 0;
  for (const t of sample) {
    if (t.outcome === 'LOSS') consecutiveSameRegimeLosses++;
    else break;
  }

  if (consecutiveSameRegimeLosses >= 2) {
    return {
      adjustment: -5,
      note: `Tự hiệu chỉnh (-5đ): Phát hiện ${consecutiveSameRegimeLosses} lệnh thua liên tiếp trong pha ${regime} — nâng chuẩn lọc nhiễu.`,
      regimeWins: wins,
      regimeLosses: losses,
    };
  }
  if (sample.length >= 3 && wins >= Math.ceil(sample.length * 0.7)) {
    return {
      adjustment: 3,
      note: `Tự hiệu chỉnh (+3đ): Tỷ lệ thắng cao (${wins}/${sample.length}) khớp tốt với pha ${regime}.`,
      regimeWins: wins,
      regimeLosses: losses,
    };
  }
  return {
    adjustment: 0,
    note: `Bộ nhớ phiên ổn định (${wins}W/${losses}L gần nhất trong ${regime}).`,
    regimeWins: wins,
    regimeLosses: losses,
  };
}

export function computeOptimalEntryZone(
  price: number,
  ind: TechnicalIndicators,
  direction: 'LONG' | 'SHORT' | 'NEUTRAL',
): {
  zone: [number, number] | null;
  status: 'DISCOUNT_VALUE' | 'FAIR_VALUE' | 'EXTENDED_CHASE';
} {
  if (!ind.dataValid || price <= 0 || direction === 'NEUTRAL') {
    return { zone: null, status: 'FAIR_VALUE' };
  }
  const atr = Math.max(ind.atr14, price * 0.002);
  const valueMid = (ind.ema21 * 0.5 + ind.vwap24 * 0.3 + ind.volumeProfile.poc * 0.2) || price;
  const bandHalf = atr * 0.55;
  const low = Number(Math.min(valueMid - bandHalf, ind.ema21).toFixed(0));
  const high = Number(Math.max(valueMid + bandHalf, ind.ema21).toFixed(0));
  const zStretch = Math.abs(price - valueMid) / atr;

  const isDiscount =
    (direction === 'LONG' && price <= valueMid + atr * 0.25 && price >= low - atr * 0.45) ||
    (direction === 'SHORT' && price >= valueMid - atr * 0.25 && price <= high + atr * 0.45);
  const status: 'DISCOUNT_VALUE' | 'FAIR_VALUE' | 'EXTENDED_CHASE' =
    zStretch > 1.75 ? 'EXTENDED_CHASE' : isDiscount ? 'DISCOUNT_VALUE' : 'FAIR_VALUE';

  return { zone: [low, high], status };
}

export function computeSetupGrade(params: {
  postDebateScore: number;
  criticalVetoTriggered: boolean;
  alignedCount: number;
  dissentingCount: number;
  entryZoneStatus: 'DISCOUNT_VALUE' | 'FAIR_VALUE' | 'EXTENDED_CHASE';
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
}): SetupGrade {
  const {
    postDebateScore,
    criticalVetoTriggered,
    alignedCount,
    dissentingCount,
    entryZoneStatus,
    direction,
  } = params;
  if (direction === 'NEUTRAL' || criticalVetoTriggered || postDebateScore < 62) {
    return 'C';
  }
  if (
    postDebateScore >= 84 &&
    alignedCount >= 4 &&
    dissentingCount === 0 &&
    entryZoneStatus !== 'EXTENDED_CHASE'
  ) {
    return 'S+';
  }
  if (postDebateScore >= 74 && dissentingCount <= 1) {
    return 'A';
  }
  return 'B';
}

const SETUP_GRADE_RANK: Record<SetupGrade, number> = {
  'S+': 4,
  A: 3,
  B: 2,
  C: 1,
};

export function meetsSetupGrade(grade: SetupGrade, minGrade: SetupGrade): boolean {
  return SETUP_GRADE_RANK[grade] >= SETUP_GRADE_RANK[minGrade];
}

export function resolveEffectiveAutoMinGrade(config: StrategyConfig): SetupGrade {
  if (config.autoMinSetupGrade) return config.autoMinSetupGrade;
  return config.autoTradeProfile === 'SNIPER_HIGH_WINRATE' ? 'A' : 'B';
}

export function computeSmartPullbackLimitPrice(params: {
  price: number;
  ind: TechnicalIndicators;
  side: 'LONG' | 'SHORT';
  optimalZone: [number, number] | null;
}): number {
  const { price, ind, side, optimalZone } = params;
  if (price <= 0 || !Number.isFinite(price)) return 0;
  const atr = Math.max(ind.atr14, price * 0.002);

  if (side === 'LONG') {
    const zoneAnchor = optimalZone ? optimalZone[0] * 0.35 + optimalZone[1] * 0.65 : ind.ema21;
    const rawTarget = Math.min(zoneAnchor, price - Math.max(atr * 0.35, price * 0.0012));
    const bounded = Math.max(price * 0.96, Math.min(price * 0.9988, rawTarget));
    return Number(bounded.toFixed(2));
  }

  const zoneAnchor = optimalZone ? optimalZone[0] * 0.65 + optimalZone[1] * 0.35 : ind.ema21;
  const rawTarget = Math.max(zoneAnchor, price + Math.max(atr * 0.35, price * 0.0012));
  const bounded = Math.min(price * 1.04, Math.max(price * 1.0012, rawTarget));
  return Number(bounded.toFixed(2));
}

export function evaluateAutoEntryPlan(params: {
  price: number;
  ind: TechnicalIndicators;
  regime: MarketRegime;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  consensusScore: number;
  councilIntelligence: CouncilIntelligenceSummary;
  risk: RiskEvaluation;
  config: StrategyConfig;
  dataQuality: FeedHealthStatus;
  hasActivePosition: boolean;
  slippageRate?: number;
  candleClosedReady?: boolean;
}): AutoEntryPlan {
  const {
    price,
    ind,
    regime,
    direction,
    councilIntelligence,
    risk,
    config,
    dataQuality,
    hasActivePosition,
    slippageRate = DEFAULT_SLIPPAGE_RATE,
    candleClosedReady = true,
  } = params;

  const autoMode: AutoEntryMode = config.autoEntryMode ?? 'ADAPTIVE_HYBRID';
  const minRequiredGrade = resolveEffectiveAutoMinGrade(config);
  const setupGrade = councilIntelligence.setupGrade;
  const gradePassed = meetsSetupGrade(setupGrade, minRequiredGrade);
  const tfMeta = getTimeframeMeta(config.tradingTimeframe);
  const expiryBars = tfMeta.group === 'MINUTE' ? 4 : 3;

  const dataOk = ind.dataValid && price > 0 && dataQuality !== 'DISCONNECTED' && dataQuality !== 'STALE';
  const regimeOk = !(config.vetoChoppyMarket && regime === 'Sideway Nhiễu Rủi ro');
  const spotShortBlocked = direction === 'SHORT' && config.marketVenue === 'BINANCE_SPOT';
  const atr = Math.max(ind.atr14, price * 0.002);
  const atrStretch = price > 0 && ind.ema21 > 0 ? Math.abs(price - ind.ema21) / atr : 0;
  const isSqueezeBreakout = ind.bbPercentile <= 25 && ind.volumeRatio >= 1.15;

  const shouldStagePullback =
    direction !== 'NEUTRAL' &&
    !spotShortBlocked &&
    (autoMode === 'PULLBACK_LIMIT'
      ? councilIntelligence.entryZoneStatus !== 'DISCOUNT_VALUE'
      : autoMode === 'ADAPTIVE_HYBRID'
        ? (councilIntelligence.entryZoneStatus === 'EXTENDED_CHASE' && !isSqueezeBreakout) ||
          (councilIntelligence.entryZoneStatus === 'FAIR_VALUE' && atrStretch > 1.35 && !isSqueezeBreakout)
        : false);

  const planSide: 'LONG' | 'SHORT' | 'NONE' = direction === 'NEUTRAL' ? 'NONE' : direction;
  const targetEntryPrice = shouldStagePullback
    ? computeSmartPullbackLimitPrice({
        price,
        ind,
        side: direction,
        optimalZone: councilIntelligence.optimalEntryZone,
      })
    : price;

  const pullbackDiscountBps =
    price > 0 && targetEntryPrice > 0
      ? Number(((Math.abs(price - targetEntryPrice) / price) * 10000).toFixed(1))
      : 0;
  const refNotional = risk.positionNotionalUsd > 0 ? risk.positionNotionalUsd : price * 0.1;
  const estimatedMakerSavingsUsd =
    shouldStagePullback && refNotional > 0
      ? Number(
          (
            refNotional *
            (TAKER_FEE_RATE - MAKER_FEE_RATE + Math.max(0, slippageRate))
          ).toFixed(2),
        )
      : 0;

  const zoneCheckPassed =
    councilIntelligence.entryZoneStatus !== 'EXTENDED_CHASE' ||
    isSqueezeBreakout ||
    autoMode !== 'MARKET_IMMEDIATE';

  const checklist: AutoEntryChecklistItem[] = [
    {
      id: 'data',
      label: 'Dữ liệu & Feed',
      passed: dataOk,
      detail: dataOk ? `${ind.dataStatus} · Spread ${ind.spreadBps.toFixed(1)}bps` : `Cảnh báo ${dataQuality}`,
    },
    {
      id: 'regime',
      label: 'Chế độ Thị trường',
      passed: regimeOk,
      detail: regimeOk ? regime : 'Sideway nhiễu (VETO)',
    },
    {
      id: 'grade',
      label: `Hạng Kèo ≥ ${minRequiredGrade}`,
      passed: direction !== 'NEUTRAL' && gradePassed,
      detail: direction === 'NEUTRAL' ? 'Chưa phân hướng' : `Hạng ${setupGrade} (${councilIntelligence.alignedCount}/5)`,
    },
    {
      id: 'zone',
      label: 'Vị thế Giá Vào',
      passed: zoneCheckPassed,
      detail: isSqueezeBreakout
        ? 'Squeeze Breakout'
        : shouldStagePullback
          ? `Pullback -${pullbackDiscountBps.toFixed(0)} bps`
          : councilIntelligence.entryZoneStatus === 'DISCOUNT_VALUE'
            ? 'Vùng Chiết khấu'
            : 'Vùng Hợp lý',
    },
    {
      id: 'risk',
      label: 'Khiên Risk Guardian',
      passed: risk.approved && !spotShortBlocked,
      detail: spotShortBlocked
        ? 'Spot 1x cấm SHORT'
        : risk.approved
          ? `Net 1:${risk.netRewardRiskRatio} · ${risk.assignedLeverage}x`
          : risk.vetoCodes[0] ?? 'VETO',
    },
  ];

  if (hasActivePosition) {
    return {
      status: 'HOLDING',
      entryOrderType: 'MARKET',
      side: planSide,
      targetEntryPrice: price,
      marketPrice: price,
      pullbackDiscountBps: 0,
      estimatedMakerSavingsUsd: 0,
      setupGrade,
      minRequiredGrade,
      expiryBars,
      reason: 'Đang quản trị vị thế mở (SL / TP1 50% / Trailing ATR).',
      checklist,
    };
  }

  if (!dataOk || spotShortBlocked || (!risk.approved && direction !== 'NEUTRAL')) {
    return {
      status: 'BLOCKED',
      entryOrderType: shouldStagePullback ? 'LIMIT' : 'MARKET',
      side: planSide,
      targetEntryPrice,
      marketPrice: price,
      pullbackDiscountBps,
      estimatedMakerSavingsUsd,
      setupGrade,
      minRequiredGrade,
      expiryBars,
      reason: spotShortBlocked
        ? 'Thị trường Spot 1x không hỗ trợ tự động SHORT — chuyển sang Futures để bật bán khống.'
        : risk.vetoReason ?? 'Risk Guardian chặn mở lệnh để bảo vệ tài khoản.',
      checklist,
    };
  }

  if (direction === 'NEUTRAL' || !risk.approved) {
    return {
      status: 'WAIT_BETTER_ENTRY',
      entryOrderType: 'MARKET',
      side: 'NONE',
      targetEntryPrice: price,
      marketPrice: price,
      pullbackDiscountBps: 0,
      estimatedMakerSavingsUsd: 0,
      setupGrade,
      minRequiredGrade,
      expiryBars,
      reason: 'Hội đồng đang quét điểm hội tụ đa khung & thanh khoản trước khi phát lệnh.',
      checklist,
    };
  }

  if (!gradePassed) {
    return {
      status: 'WAIT_BETTER_ENTRY',
      entryOrderType: shouldStagePullback ? 'LIMIT' : 'MARKET',
      side: direction,
      targetEntryPrice,
      marketPrice: price,
      pullbackDiscountBps,
      estimatedMakerSavingsUsd,
      setupGrade,
      minRequiredGrade,
      expiryBars,
      reason: `Bộ lọc Hạng Kèo Auto: hiện đạt Hạng ${setupGrade} < chuẩn tối thiểu Hạng ${minRequiredGrade} — chờ tín hiệu chất lượng cao hơn.`,
      checklist,
    };
  }

  if (!candleClosedReady) {
    return {
      status: 'WAIT_BETTER_ENTRY',
      entryOrderType: shouldStagePullback ? 'LIMIT' : 'MARKET',
      side: direction,
      targetEntryPrice,
      marketPrice: price,
      pullbackDiscountBps,
      estimatedMakerSavingsUsd,
      setupGrade,
      minRequiredGrade,
      expiryBars,
      reason: `Tín hiệu ${direction} (Hạng ${setupGrade}) đã sẵn sàng — đợi nến ${tfMeta.shortLabel} đóng cửa xác nhận.`,
      checklist,
    };
  }

  if (shouldStagePullback) {
    return {
      status: 'STAGE_PULLBACK_LIMIT',
      entryOrderType: 'LIMIT',
      side: direction,
      targetEntryPrice,
      marketPrice: price,
      pullbackDiscountBps,
      estimatedMakerSavingsUsd,
      setupGrade,
      minRequiredGrade,
      expiryBars,
      reason: `Giá đang giãn khỏi vùng trị giá (${atrStretch.toFixed(1)}x ATR) — đặt Pullback Limit Maker 0.02% @ $${targetEntryPrice.toLocaleString('en-US')} (tiết kiệm ~$${estimatedMakerSavingsUsd.toFixed(1)}, hiệu lực ${expiryBars} nến).`,
      checklist,
    };
  }

  return {
    status: 'EXECUTE_MARKET',
    entryOrderType: 'MARKET',
    side: direction,
    targetEntryPrice: price,
    marketPrice: price,
    pullbackDiscountBps: 0,
    estimatedMakerSavingsUsd: 0,
    setupGrade,
    minRequiredGrade,
    expiryBars,
    reason: isSqueezeBreakout
      ? `Squeeze Release Breakout Hạng ${setupGrade} — khớp Market ngay nắm xung lực bứt phá.`
      : `Giá nằm trong vùng giá trị tối ưu (${councilIntelligence.entryZoneStatus}) · Hạng ${setupGrade} — khớp Market chuẩn quỹ.`,
    checklist,
  };
}

export function conductAgentDebate(
  price: number,
  ind: TechnicalIndicators,
  regime: MarketRegime,
  signals: {
    macro_scout: AgentSignal;
    quant_analyst: AgentSignal;
    orderflow_radar: AgentSignal;
    liquidity_hunter?: AgentSignal;
    regime_sentinel?: AgentSignal;
    strategy_architect?: AgentSignal;
  },
  consensus: { direction: 'LONG' | 'SHORT' | 'NEUTRAL'; score: number; regimeWeightProfile?: string },
  config?: StrategyConfig,
  recentTrades?: ClosedTrade[],
  liquidationMap?: LiquidationHeatmapSummary,
): AgentDebateSummary {
  const preDebateScore = consensus.score;
  const turns: DebateChallenge[] = [];
  const reflexion = evaluateAgentReflexion(regime, recentTrades);

  if (!ind.dataValid || consensus.direction === 'NEUTRAL') {
    turns.push({
      id: 'debate-neutral-hold',
      challenger: 'risk_guardian',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: 0,
      title: !ind.dataValid ? 'Thiếu dữ liệu hợp lệ' : 'Đồng thuận 8 Agents chưa phân hóa hướng đi',
      argument: `Macro (${signals.macro_scout.direction}), Quant (${signals.quant_analyst.direction}), Orderflow (${signals.orderflow_radar.direction}), SMC (${signals.liquidity_hunter?.direction ?? 'NEUTRAL'}), Regime (${signals.regime_sentinel?.direction ?? 'NEUTRAL'}) giữ trạng thái quan sát trong pha ${regime}.`,
    });
    return {
      preDebateScore,
      postDebateScore: preDebateScore,
      scoreDelta: 0,
      challengesCount: 0,
      criticalVetoTriggered: false,
      verdict: 'Hội đồng 8 Agents thống nhất giữ thanh khoản, chưa kích hoạt mở lệnh.',
      turns,
    };
  }

  const side = consensus.direction;
  const oppSide: 'LONG' | 'SHORT' = side === 'LONG' ? 'SHORT' : 'LONG';
  const hasAlignedSweep =
    (side === 'LONG' && ind.sweepSignal === 'BULL_SWEEP') ||
    (side === 'SHORT' && ind.sweepSignal === 'BEAR_SWEEP');
  const hasAlignedFvg =
    (side === 'LONG' && ind.fvgSignal === 'BULL_FVG') ||
    (side === 'SHORT' && ind.fvgSignal === 'BEAR_FVG');
  const hasOpposingFvg =
    (side === 'LONG' && ind.fvgSignal === 'BEAR_FVG') ||
    (side === 'SHORT' && ind.fvgSignal === 'BULL_FVG');

  const tf = config?.tradingTimeframe ?? '15m';
  const tfMeta = getTimeframeMeta(tf);

  // Turn 1: Macro Scout cross-examines HTF trend alignment tailored to active timeframe
  const anchorBias =
    tf === '1d'
      ? ind.d1Bias
      : tf === '1h' || tf === '4h'
        ? ind.d1Bias !== 'NEUTRAL'
          ? ind.d1Bias
          : ind.h4Bias
        : ind.h4Bias;
  const anchorLabel =
    tf === '1d'
      ? 'D1'
      : tf === '1h' || tf === '4h'
        ? ind.d1Bias !== 'NEUTRAL'
          ? 'D1'
          : 'H4'
        : 'H4';

  if (anchorBias !== 'NEUTRAL' && anchorBias !== side) {
    const penalty = hasAlignedSweep ? -6 : -15;
    turns.push({
      id: 'debate-macro-htf-conflict',
      challenger: 'macro_scout',
      target: 'quant_analyst',
      stance: 'CHALLENGE',
      impactScore: penalty,
      title: `Phản biện Ngược xu hướng ${anchorLabel} (${anchorBias})`,
      argument: hasAlignedSweep
        ? `Đề xuất ${side} đi ngược khung ${anchorLabel} (${anchorBias}), tuy nhiên có nến rũ thanh khoản xác nhận đảo chiều nên giảm nhẹ ${Math.abs(penalty)}đ.`
        : `Đề xuất ${side} trên ${tfMeta.shortLabel} ngược hướng khung ${anchorLabel} (${anchorBias}). Giao dịch ngược xu hướng lớn làm giảm biên an toàn, trừ ${Math.abs(penalty)}đ.`,
    });
  } else if (ind.htfBias === side && (tf === '1d' ? ind.d1Bias === side : ind.h1Bias === ind.h4Bias || anchorBias === side)) {
    const d1AlignedBonus = ind.d1Bias === side ? 2 : 0;
    turns.push({
      id: 'debate-macro-htf-confirm',
      challenger: 'macro_scout',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: 8 + d1AlignedBonus,
      title: `Xác nhận Đồng pha Đa khung ${tfMeta.shortLabel} → H1/H4${d1AlignedBonus > 0 ? '/D1' : ''} (${side})`,
      argument: `Khung ${tfMeta.shortLabel} đồng thuận cùng cấu trúc lớn H1/H4${d1AlignedBonus > 0 ? '/D1' : ''} hướng ${side}, trùng nhịp Volume Delta (${ind.spotCvdDelta >= 0 ? '+' : ''}$${ind.spotCvdDelta.toFixed(1)}M). Cộng +${8 + d1AlignedBonus}đ hội tụ.`,
    });
  }

  // Turn 2: Orderflow Radar cross-examines orderbook wall, sweep rejection & real CVD absorption
  const oppOrderbook =
    ind.orderbookSource === 'EXCHANGE_DEPTH' &&
    ((side === 'LONG' && ind.orderbookImbalance <= -0.22) ||
      (side === 'SHORT' && ind.orderbookImbalance >= 0.22));
  const oppSweep =
    (side === 'LONG' && ind.sweepSignal === 'BEAR_SWEEP') ||
    (side === 'SHORT' && ind.sweepSignal === 'BULL_SWEEP');
  const cvdAbsorptionConflict =
    ind.cvdSource === 'EXCHANGE_TRADES' &&
    !hasAlignedSweep &&
    ((side === 'LONG' && ind.spotCvdDelta < -8) ||
      (side === 'SHORT' && ind.spotCvdDelta > 8));

  if (oppOrderbook || oppSweep) {
    const imbPct = Math.round(ind.orderbookImbalance * 100);
    turns.push({
      id: 'debate-orderflow-trap',
      challenger: 'orderflow_radar',
      target: 'PROPOSED_TRADE',
      stance: 'VETO_TRIGGER',
      impactScore: -18,
      title: oppSweep ? 'Cảnh báo Râu nến Từ chối Ngược chiều' : 'Phản đối Mất cân bằng Sổ lệnh Ngược chiều',
      argument: oppSweep
        ? `Phát hiện nến từ chối (${ind.sweepSignal}) chống lại lệnh ${side}. Rủi ro quét SL cao, hạ -18đ và cảnh báo VETO.`
        : `Tỷ lệ Bid/Ask đang nghiêng mạnh về phía đối nghịch (${imbPct >= 0 ? '+' : ''}${imbPct}%). Hạ -18đ.`,
    });
  } else if (cvdAbsorptionConflict) {
    turns.push({
      id: 'debate-orderflow-cvd-divergence',
      challenger: 'orderflow_radar',
      target: 'quant_analyst',
      stance: 'CHALLENGE',
      impactScore: -10,
      title: `Cảnh báo Phân kỳ Aggressor CVD (${side})`,
      argument: `Dòng khớp lệnh chủ động sàn (${ind.spotCvdDelta >= 0 ? '+' : ''}$${ind.spotCvdDelta.toFixed(1)}M) đang đi ngược hướng đề xuất ${side}. Nguy cơ bẫy hấp thụ thanh khoản, trừ -10đ.`,
    });
  } else if (
    hasAlignedSweep ||
    (ind.orderbookSource === 'EXCHANGE_DEPTH' &&
      ((side === 'LONG' && ind.orderbookImbalance >= 0.24) ||
        (side === 'SHORT' && ind.orderbookImbalance <= -0.24)))
  ) {
    const imbPct = Math.round(ind.orderbookImbalance * 100);
    turns.push({
      id: 'debate-orderflow-confirm',
      challenger: 'orderflow_radar',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: 8,
      title: hasAlignedSweep ? 'Xác nhận Nến Quét & Hấp thụ Thanh khoản' : 'Xác nhận Sổ lệnh Đồng thuận',
      argument: hasAlignedSweep
        ? `Dữ liệu nến quét (${ind.sweepSignal}) kèm khối lượng ${ind.volumeRatio.toFixed(2)}x xác nhận lực hấp thụ hướng ${side}. Cộng +8đ.`
        : `Độ sâu Bid/Ask (${imbPct >= 0 ? '+' : ''}${imbPct}%) hỗ trợ trực tiếp hướng ${side}. Cộng +8đ.`,
    });
  }

  // Turn 3: Liquidity Hunter challenges FVG imbalances & liquidity traps
  const liqSig = signals.liquidity_hunter;
  const archHasSrWall = Boolean(
    signals.strategy_architect &&
      (signals.strategy_architect.riskFlags.includes('RESISTANCE_NEARBY') ||
        signals.strategy_architect.riskFlags.includes('SUPPORT_NEARBY')),
  );
  const nearLiquidityWall =
    !archHasSrWall &&
    liqSig &&
    (liqSig.riskFlags.includes('LIQUIDITY_CEILING_NEAR') ||
      liqSig.riskFlags.includes('LIQUIDITY_FLOOR_NEAR'));
  if (hasOpposingFvg) {
    turns.push({
      id: 'debate-liquidity-opposing-fvg',
      challenger: 'liquidity_hunter',
      target: 'strategy_architect',
      stance: 'CHALLENGE',
      impactScore: -12,
      title: `Cảnh báo Bẫy Thanh khoản / ${ind.fvgSignal} Ngược chiều`,
      argument: `Tồn tại vùng mất cân bằng ${ind.fvgSignal} đối nghịch ngay vùng giá hiện tại, dễ kích hoạt nhịp quét ngược chiều ${side}. Trừ -12đ.`,
    });
  } else if (nearLiquidityWall && !hasAlignedSweep) {
    turns.push({
      id: 'debate-liquidity-wall-near',
      challenger: 'liquidity_hunter',
      target: 'strategy_architect',
      stance: 'CHALLENGE',
      impactScore: -7,
      title: `Cảnh báo Sát Tường Thanh khoản (${side === 'LONG' ? 'Kháng cự' : 'Hỗ trợ'})`,
      argument: `Giá đang áp sát bể thanh khoản/Pivot < 0.7x ATR ngay trước hướng ${side}, dễ bị rút râu phản ứng. Trừ -7đ.`,
    });
  } else if (hasAlignedSweep && hasAlignedFvg) {
    turns.push({
      id: 'debate-liquidity-smc-combo',
      challenger: 'liquidity_hunter',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: 9,
      title: `Cộng hưởng SMC Sweep + ${ind.fvgSignal}`,
      argument: `Nến quét thanh khoản (${ind.sweepSignal}) tạo kèm Fair Value Gap (${ind.fvgSignal}) xác nhận dòng tiền tổ chức hướng ${side}. Cộng +9đ.`,
    });
  } else if (hasAlignedFvg) {
    turns.push({
      id: 'debate-liquidity-fvg-support',
      challenger: 'liquidity_hunter',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: 5,
      title: `Hỗ trợ từ Vùng FVG (${ind.fvgSignal})`,
      argument: `Giá duy trì cấu trúc trên/dưới ${ind.fvgSignal} ủng hộ hướng ${side}. Cộng +5đ.`,
    });
  } else if (liquidationMap && liquidationMap.clusters.length > 0) {
    const trapSameWay =
      liquidationMap.tacticalMode === 'AVOID_WICK_TRAP' &&
      ((side === 'LONG' && liquidationMap.magnetSide === 'ABOVE_SHORTS') ||
        (side === 'SHORT' && liquidationMap.magnetSide === 'BELOW_LONGS'));
    if (trapSameWay) {
      turns.push({
        id: 'debate-liquidity-heatmap-trap',
        challenger: 'liquidity_hunter',
        target: 'PROPOSED_TRADE',
        stance: 'CHALLENGE',
        impactScore: -8,
        title: `Né Bẫy Quét Râu Thanh lý Đa khung ($${liquidationMap.magnetPrice.toLocaleString('en-US')})`,
        argument: `${liquidationMap.tacticalAdvice} Trừ -8đ để né điểm quét Stop-Hunt.`,
      });
    } else if (
      liquidationMap.tacticalMode === 'HUNT_RECLAIM' ||
      (liquidationMap.tacticalMode === 'MAGNET_PULL' &&
        ((side === 'LONG' && liquidationMap.magnetSide === 'ABOVE_SHORTS') ||
          (side === 'SHORT' && liquidationMap.magnetSide === 'BELOW_LONGS')))
    ) {
      turns.push({
        id: 'debate-liquidity-magnet-align',
        challenger: 'liquidity_hunter',
        target: 'PROPOSED_TRADE',
        stance: 'SUPPORT',
        impactScore: 6,
        title:
          liquidationMap.tacticalMode === 'HUNT_RECLAIM'
            ? 'Săn Hồi phục Sau Quét Thanh lý Đa khung'
            : `Liquidity Magnet Hút Hướng ${side} ($${liquidationMap.magnetPrice.toLocaleString('en-US')})`,
        argument: `${liquidationMap.tacticalAdvice} Cộng +6đ hội tụ thanh khoản.`,
      });
    }
  }

  // Turn 4: Regime Sentinel rejects statistical chase & noisy low-efficiency chop + ATR surge
  const isSqueezeRelease = ind.bbPercentile <= 25 && ind.volumeRatio >= 1.15;
  const atrExp = ind.atrExpansionRatio ?? 1;
  const isChopLowEr = ind.kaufmanEr < 0.20 && ind.adx14 < 19 && !hasAlignedSweep;
  const isExtremeZChase =
    !isSqueezeRelease &&
    ((side === 'LONG' && ind.priceZScore20 > 2.35) ||
      (side === 'SHORT' && ind.priceZScore20 < -2.35));

  if (isChopLowEr || isExtremeZChase) {
    turns.push({
      id: 'debate-regime-efficiency-veto',
      challenger: 'regime_sentinel',
      target: 'PROPOSED_TRADE',
      stance: 'VETO_TRIGGER',
      impactScore: -16,
      title: isChopLowEr
        ? `Chặn Nhiễu Hiệu suất Thấp (ER=${ind.kaufmanEr.toFixed(2)})`
        : `Chặn Đuổi Giá Quá Giãn (Z=${ind.priceZScore20.toFixed(2)}σ)`,
      argument: isChopLowEr
        ? `Kaufman Efficiency Ratio chỉ đạt ${ind.kaufmanEr.toFixed(2)} kèm ADX=${ind.adx14.toFixed(1)}, cấu trúc thị trường nhiễu hai đầu. Hạ -16đ và kích hoạt cảnh báo VETO.`
        : `Giá lệch ${ind.priceZScore20.toFixed(2)}σ so với trung bình SMA20 mà không có nén Squeeze. Không đuổi lệnh bất lợi R:R, hạ -16đ.`,
    });
  } else if (ind.kaufmanEr >= 0.42 || isSqueezeRelease || atrExp >= 1.32) {
    turns.push({
      id: 'debate-regime-efficiency-ok',
      challenger: 'regime_sentinel',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: 7,
      title: isSqueezeRelease
        ? 'Xác nhận Giải phóng Nén Biến động (Squeeze)'
        : atrExp >= 1.32
          ? `Xác nhận Bung Xung lực ATR (x${atrExp.toFixed(2)})`
          : `Xu hướng Sạch (ER=${ind.kaufmanEr.toFixed(2)})`,
      argument: isSqueezeRelease
        ? `Bollinger Width tại phân vị ${ind.bbPercentile}% bung khối lượng ${ind.volumeRatio.toFixed(2)}x xác nhận bứt phá thực. Cộng +7đ.`
        : atrExp >= 1.32
          ? `Biên độ ATR(5)/ATR(20) mở rộng x${atrExp.toFixed(2)} với Kaufman ER=${ind.kaufmanEr.toFixed(2)} xác nhận pha đẩy thật. Cộng +7đ.`
          : `Kaufman ER đạt ${ind.kaufmanEr.toFixed(2)} với Z-Score ${ind.priceZScore20.toFixed(2)}σ trong biên an toàn. Cộng +7đ.`,
    });
  } else if (
    ind.volumeRatio < 0.78 &&
    ind.kaufmanEr < 0.26 &&
    !hasAlignedSweep &&
    (ind.structureEvent === 'BOS_BULL' || ind.structureEvent === 'BOS_BEAR')
  ) {
    turns.push({
      id: 'debate-regime-lowvol-fakeout',
      challenger: 'regime_sentinel',
      target: 'strategy_architect',
      stance: 'CHALLENGE',
      impactScore: -7,
      title: `Cảnh báo Phá vỡ Thiếu Khối lượng (${ind.volumeRatio.toFixed(2)}x)`,
      argument: `Cấu trúc ${ind.structureEvent} xảy ra khi khối lượng chỉ ${ind.volumeRatio.toFixed(2)}x và ER=${ind.kaufmanEr.toFixed(2)}. Nguy cơ phá vỡ giả (Fakeout Trap), trừ -7đ.`,
    });
  }

  // Turn 5: Quant Analyst checks overextension, RSI Divergence & market structure conflict
  const atrStretch = Math.abs(price - ind.ema21) / Math.max(ind.atr14, price * 0.002);
  const isOverextended =
    (side === 'LONG' && (ind.rsi14 > 73 || atrStretch > 2.25)) ||
    (side === 'SHORT' && (ind.rsi14 < 27 || atrStretch > 2.25));
  const structConflict =
    (side === 'LONG' && ind.structureBias === 'BEARISH') ||
    (side === 'SHORT' && ind.structureBias === 'BULLISH');
  const structAligned =
    (side === 'LONG' && ind.structureBias === 'BULLISH') ||
    (side === 'SHORT' && ind.structureBias === 'BEARISH');
  const rsiDiv = ind.rsiDivergence ?? 'NONE';
  const oppRsiDiv =
    (side === 'LONG' && rsiDiv === 'BEAR_DIV') ||
    (side === 'SHORT' && rsiDiv === 'BULL_DIV');
  const alignedRsiDiv =
    (side === 'LONG' && rsiDiv === 'BULL_DIV') ||
    (side === 'SHORT' && rsiDiv === 'BEAR_DIV');

  if (oppRsiDiv) {
    turns.push({
      id: 'debate-quant-rsi-divergence-warn',
      challenger: 'quant_analyst',
      target: 'PROPOSED_TRADE',
      stance: 'CHALLENGE',
      impactScore: -10,
      title: `Cảnh báo Phân kỳ RSI Ngược hướng (${rsiDiv})`,
      argument: `Phát hiện phân kỳ ${rsiDiv} trên chuỗi nến đóng gần nhất — động lực ${side} suy yếu so với đỉnh/đáy giá. Trừ -10đ.`,
    });
  } else if (isOverextended) {
    turns.push({
      id: 'debate-quant-overextended',
      challenger: 'quant_analyst',
      target: 'PROPOSED_TRADE',
      stance: 'CHALLENGE',
      impactScore: -14,
      title: 'Cảnh báo Giá Đuổi Xa EMA21 (Quá mua/bán)',
      argument: `RSI đạt ${ind.rsi14.toFixed(1)} và giá lệch ${atrStretch.toFixed(1)}x ATR khỏi EMA21. Rủi ro nhịp hồi kỹ thuật, trừ -14đ.`,
    });
  } else if (structConflict) {
    turns.push({
      id: 'debate-quant-structure',
      challenger: 'quant_analyst',
      target: 'orderflow_radar',
      stance: 'CHALLENGE',
      impactScore: -10,
      title: `Cấu trúc Sóng Đỉnh/Đáy chưa xác nhận (${ind.structureBias})`,
      argument: `Cấu trúc gần nhất nghiêng ${ind.structureBias} trong khi đề xuất là ${side}. Thận trọng trừ -10đ.`,
    });
  } else if (alignedRsiDiv || structAligned) {
    turns.push({
      id: 'debate-quant-structure-ok',
      challenger: 'quant_analyst',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: alignedRsiDiv ? 8 : 6,
      title: alignedRsiDiv
        ? `Xác nhận Phân kỳ Đảo chiều ${rsiDiv}`
        : `Xác nhận Cấu trúc ${ind.structureEvent}`,
      argument: alignedRsiDiv
        ? `Phân kỳ ${rsiDiv} ủng hộ đảo chiều hướng ${side} tại vùng giá hợp lý (${atrStretch.toFixed(1)}x ATR). Cộng +8đ.`
        : `Giá xác lập đỉnh/đáy đồng thuận hướng ${side} với độ giãn EMA21 hợp lý (${atrStretch.toFixed(1)}x ATR). Cộng +6đ.`,
    });
  }

  // Turn 6: Strategy Architect evaluates Optimal Value Zone, R:R clearance & Dissent Quorum
  const archSig = signals.strategy_architect;
  const entryZoneInfo = computeOptimalEntryZone(price, ind, side);
  const analyticalVotes = [
    signals.macro_scout,
    signals.quant_analyst,
    signals.orderflow_radar,
    signals.liquidity_hunter,
    signals.regime_sentinel,
  ].filter((s): s is AgentSignal => Boolean(s && s.direction !== 'UNAVAILABLE'));
  const alignedSpecialists = analyticalVotes.filter((s) => s.direction === side).length;
  const dissentingSpecialists = analyticalVotes.filter((s) => s.direction === oppSide).length;

  if (dissentingSpecialists >= 2) {
    turns.push({
      id: 'debate-council-dissent-split',
      challenger: 'strategy_architect',
      target: 'PROPOSED_TRADE',
      stance: 'CHALLENGE',
      impactScore: -12,
      title: `Bất đồng Nội bộ Hội đồng (${dissentingSpecialists}/${analyticalVotes.length} Tác tử Phản đối)`,
      argument: `Có ${dissentingSpecialists} tác tử chuyên trách bỏ phiếu ngược hướng ${oppSide}, hội đồng phân hóa thiếu đồng thuận tuyệt đối. Trừ -12đ.`,
    });
  } else if (archSig && (archSig.riskFlags.includes('RESISTANCE_NEARBY') || archSig.riskFlags.includes('SUPPORT_NEARBY'))) {
    turns.push({
      id: 'debate-architect-sr-wall',
      challenger: 'strategy_architect',
      target: 'PROPOSED_TRADE',
      stance: 'CHALLENGE',
      impactScore: -8,
      title: 'Cảnh báo Cận Vùng Cản S/R Gần TP1',
      argument: `Giá hiện tại nằm sát vùng ${side === 'LONG' ? 'kháng cự' : 'hỗ trợ'} pivot gần nhất, làm hẹp khoảng chạy tới TP1. Trừ -8đ.`,
    });
  } else if (alignedSpecialists >= 4 && dissentingSpecialists === 0) {
    const bonusPts = entryZoneInfo.status === 'DISCOUNT_VALUE' ? 7 : 5;
    turns.push({
      id: 'debate-architect-unanimous-quorum',
      challenger: 'strategy_architect',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: bonusPts,
      title:
        entryZoneInfo.status === 'DISCOUNT_VALUE'
          ? `Hội tụ ${alignedSpecialists}/${analyticalVotes.length} tại Vùng Giá Tối ưu`
          : `Hội tụ Cao (${alignedSpecialists}/${analyticalVotes.length} Tác tử Đồng thuận ${side})`,
      argument:
        entryZoneInfo.status === 'DISCOUNT_VALUE' && entryZoneInfo.zone
          ? `Giá nằm ngay vùng giá trị EMA21/VWAP/POC ($${entryZoneInfo.zone[0].toLocaleString('en-US')}–$${entryZoneInfo.zone[1].toLocaleString('en-US')}) với đồng thuận tuyệt đối. Cộng +${bonusPts}đ.`
          : `Không có tác tử đối lập, khoảng thoáng tới Pivot kế tiếp đạt chuẩn Playbook R:R quỹ. Cộng +${bonusPts}đ.`,
    });
  } else if (archSig && archSig.direction === side && archSig.confidence >= 70) {
    turns.push({
      id: 'debate-architect-playbook',
      challenger: 'strategy_architect',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: 4,
      title: `Playbook R:R Khả thi (${ind.structureEvent})`,
      argument: `Khoảng trống tới vùng Pivot kế tiếp thông thoáng, đáp ứng cấu trúc Entry/SL/TP chuẩn quỹ. Cộng +4đ.`,
    });
  }

  // Turn 7: Execution Commander audits pre-trade microstructure spread & volatility slippage
  const maxSpread = config?.maxSpreadBps ?? 8;
  const highSpreadRisk = ind.spreadBps > maxSpread * 0.75;
  const extremeVolSlippage = ind.atrPct > 2.2;
  if (highSpreadRisk || extremeVolSlippage) {
    turns.push({
      id: 'debate-execution-microstructure-warn',
      challenger: 'execution_commander',
      target: 'strategy_architect',
      stance: 'CHALLENGE',
      impactScore: -8,
      title: highSpreadRisk
        ? `Cảnh báo Spread Rộng (${ind.spreadBps.toFixed(1)} bps)`
        : `Cảnh báo Biến động Lớn (ATR ${ind.atrPct.toFixed(2)}%)`,
      argument: highSpreadRisk
        ? `Chênh lệch giá mua/bán ${ind.spreadBps.toFixed(1)} bps tiến sát trần ${maxSpread} bps, làm hao hụt biên TP1. Trừ -8đ.`
        : `Biên độ ATR ${ind.atrPct.toFixed(2)}% quá cao làm tăng rủi ro trượt giá dừng lỗ. Trừ -8đ.`,
    });
  } else if (ind.spreadBps <= 2.5 && ind.atrPct > 0 && ind.atrPct <= 1.2) {
    turns.push({
      id: 'debate-execution-microstructure-ok',
      challenger: 'execution_commander',
      target: 'PROPOSED_TRADE',
      stance: 'SUPPORT',
      impactScore: 4,
      title: `Vi cấu trúc Khớp lệnh Tối ưu (Spread ${ind.spreadBps.toFixed(1)} bps)`,
      argument: `Chênh lệch Bid/Ask thấp (${ind.spreadBps.toFixed(1)} bps) và biến động ATR ${ind.atrPct.toFixed(2)}% ổn định, hạn chế trượt giá thực thi. Cộng +4đ.`,
    });
  }

  // Turn 8: Funding squeeze warning (only if Futures funding available)
  if (
    ind.fundingRate !== null &&
    ((side === 'LONG' && ind.fundingRate > 0.0006) ||
      (side === 'SHORT' && ind.fundingRate < -0.0003))
  ) {
    turns.push({
      id: 'debate-macro-funding',
      challenger: 'macro_scout',
      target: 'PROPOSED_TRADE',
      stance: 'CHALLENGE',
      impactScore: -10,
      title: 'Cảnh báo Quá nhiệt Funding Rate',
      argument: `Funding Futures ở mức ${(ind.fundingRate * 100).toFixed(4)}%, dễ xuất hiện nhịp quét đòn bẩy ngược chiều ${side}. Trừ -10đ.`,
    });
  }

  // Turn 9: Risk Guardian Self-Reflexion Memory Calibration (adaptive empirical feedback)
  if (reflexion.adjustment !== 0) {
    turns.push({
      id: 'debate-risk-reflexion-memory',
      challenger: 'risk_guardian',
      target: 'PROPOSED_TRADE',
      stance: reflexion.adjustment < 0 ? 'CHALLENGE' : 'SUPPORT',
      impactScore: reflexion.adjustment,
      title:
        reflexion.adjustment < 0
          ? `Tự hiệu chỉnh Lịch sử Phiên (${reflexion.regimeLosses}L)`
          : `Hiệu chuẩn Tích cực theo Pha (${reflexion.regimeWins}W)`,
      argument: reflexion.note,
    });
  }

  const scoreDelta = turns.reduce((acc, t) => acc + t.impactScore, 0);
  const postDebateScore = Math.max(0, Math.min(100, preDebateScore + scoreDelta));
  const challengesCount = turns.filter((t) => t.stance !== 'SUPPORT').length;
  const hasVetoTrigger = turns.some((t) => t.stance === 'VETO_TRIGGER');
  const criticalVetoTriggered =
    (hasVetoTrigger && postDebateScore < 76) ||
    (challengesCount >= 2 && postDebateScore < 74);

  const verdict = criticalVetoTriggered
    ? `Phản biện 8 Agents bác bỏ kèo ${side}: ${challengesCount} rủi ro mâu thuẫn kéo điểm xuống ${postDebateScore}/100.`
    : challengesCount > 0
      ? `Kèo ${side} vượt qua ${challengesCount} phản biện từ 8 Agents với điểm ${postDebateScore}/100 (${scoreDelta >= 0 ? '+' : ''}${scoreDelta}đ).`
      : `Hội đồng 8 Agents đồng thuận hướng ${side}: ${postDebateScore}/100 (+${scoreDelta}đ cộng hưởng).`;

  return {
    preDebateScore,
    postDebateScore,
    scoreDelta,
    challengesCount,
    criticalVetoTriggered,
    verdict,
    turns,
  };
}

export function evaluateRiskGuardian(
  price: number,
  ind: TechnicalIndicators,
  regime: MarketRegime,
  dominantDirection: 'LONG' | 'SHORT' | 'NEUTRAL',
  consensusScore: number,
  equity: number,
  config: StrategyConfig,
  hasActivePosition: boolean,
  now: number,
  debate?: AgentDebateSummary,
  accountState?: RiskAccountState,
  dataQuality: FeedHealthStatus = 'HEALTHY',
  isLiveScenario = false,
  pendingOrdersMarginUsd = 0,
  activeMarginUsedUsd = 0,
  isAutoExecution = false,
  entryPriceOverride?: number,
  orderType: 'MARKET' | 'LIMIT' = 'MARKET',
): { signal: AgentSignal; risk: RiskEvaluation } {
  return evaluateInstitutionalRisk({
    price,
    ind,
    regime,
    dominantDirection,
    consensusScore,
    equity,
    config,
    hasActivePosition,
    now,
    debate,
    accountState,
    dataQuality,
    venue: config.marketVenue,
    isLiveScenario,
    pendingOrdersMarginUsd,
    activeMarginUsedUsd,
    isAutoExecution,
    entryPriceOverride,
    orderType,
  });
}

function buildClosedTradeRecord(params: {
  pos: Position;
  exitPrice: number;
  remainPnl: number;
  remainFee: number;
  remainSlippage: number;
  fundingCostUsd: number;
  grossPnlUsd: number;
  exitReason: ClosedTrade['exitReason'];
  closedAt: number;
}): ClosedTrade {
  const {
    pos,
    exitPrice,
    remainPnl,
    remainFee,
    remainSlippage,
    fundingCostUsd,
    grossPnlUsd,
    exitReason,
    closedAt,
  } = params;
  const totalNetPnl = pos.realizedPartialPnl + remainPnl - fundingCostUsd;
  const totalFees = pos.feesPaidUsd + remainFee;
  const totalSlippage = pos.slippagePaidUsd + remainSlippage;
  const totalFunding = pos.fundingPaidUsd + fundingCostUsd;
  const initialRiskUsd = Math.max(
    1,
    Math.abs(pos.entryPrice - pos.initialStopLoss) * pos.sizeBtc,
  );
  const rMult = totalNetPnl / initialRiskUsd;
  const outcome: ClosedTrade['outcome'] =
    totalNetPnl > 15 ? 'WIN' : totalNetPnl < -15 ? 'LOSS' : 'BREAKEVEN';
  const holdMinutes = Math.max(0, Math.round((closedAt - pos.openedAt) / 60000));

  return {
    id: pos.id,
    side: pos.side,
    entryPrice: pos.entryPrice,
    exitPrice: Number(exitPrice.toFixed(2)),
    sizeBtc: pos.sizeBtc,
    grossPnlUsd: Number(grossPnlUsd.toFixed(2)),
    pnlUsd: Number(totalNetPnl.toFixed(2)),
    feesPaidUsd: Number(totalFees.toFixed(2)),
    fundingPaidUsd: Number(totalFunding.toFixed(2)),
    slippagePaidUsd: Number(totalSlippage.toFixed(2)),
    pnlPct: pos.notionalUsd > 0 ? Number(((totalNetPnl / pos.notionalUsd) * 100).toFixed(2)) : 0,
    rMultiple: Number(rMult.toFixed(2)),
    holdMinutes,
    outcome,
    exitReason,
    openedAt: pos.openedAt,
    closedAt,
    consensusScore: pos.consensusScore,
    regime: pos.regime,
  };
}

export function runPipelineCycle(params: {
  cycleId: number;
  candles: Candle[];
  fundingRate: number | null;
  equity: number;
  activePosition: Position | null;
  pendingAutoOrder?: PendingAutoOrder | null;
  config: StrategyConfig;
  scenarioHint?: MarketScenario;
  liveOrderbookImbalance?: number;
  spreadBps?: number;
  realAggTradeCvdDelta?: number | null;
  htfContext?: HtfContext;
  accountState?: RiskAccountState;
  dataQuality?: FeedHealthStatus;
  slippageRate?: number;
  pendingOrdersMarginUsd?: number;
  recentTrades?: ClosedTrade[];
  now?: number;
}): {
  cycle: PipelineCycle;
  indicators: TechnicalIndicators;
  nextPosition: Position | null;
  nextPendingAutoOrder?: PendingAutoOrder | null;
  closedTrade: ClosedTrade | null;
  equityAfter: number;
  nextAccountState?: RiskAccountState;
} {
  const {
    cycleId,
    candles,
    fundingRate,
    equity,
    activePosition,
    pendingAutoOrder = null,
    config,
    scenarioHint,
    liveOrderbookImbalance,
    spreadBps = 0,
    realAggTradeCvdDelta = null,
    htfContext,
    accountState,
    dataQuality = 'HEALTHY',
    slippageRate = 0,
    pendingOrdersMarginUsd = 0,
    recentTrades,
    now = Date.now(),
  } = params;

  const lastCandle = candles[candles.length - 1] ?? {
    time: now,
    open: 0,
    high: 0,
    low: 0,
    close: 0,
    volume: 0,
  };
  const tf = config.tradingTimeframe ?? '15m';
  const effAuto = resolveEffectiveAutoStrategy(config);
  const price = Number.isFinite(lastCandle.close) && lastCandle.close > 0 ? lastCandle.close : 0;
  const indicators = extractIndicators(
    candles,
    fundingRate,
    scenarioHint,
    liveOrderbookImbalance,
    htfContext,
    now,
    spreadBps,
    realAggTradeCvdDelta,
    tf,
  );
  const regimeInfo = classifyMarketRegimeDetailed(indicators, price, scenarioHint, now);
  const regime = regimeInfo.regime;

  // Step 1: Conservative OHLC Position Management (never evaluate entry bar's own H/L against itself)
  let workingPosition = activePosition ? { ...activePosition } : null;
  let closedTrade: ClosedTrade | null = null;
  let updatedEquity = Number.isFinite(equity) ? equity : config.initialCapital;
  let workingAccount = accountState
    ? rolloverRiskPeriods(accountState, updatedEquity, now)
    : undefined;

  if (workingPosition && price > 0) {
    const pos = workingPosition;
    pos.currentPrice = price;
    const isNewEntrySameBar = pos.openedCandleTime === lastCandle.time;

    if (!isNewEntrySameBar && pos.remainingBtc > 0) {
      const isLong = pos.side === 'LONG';
      const isGapStop =
        Number.isFinite(lastCandle.open) &&
        lastCandle.open > 0 &&
        (isLong ? lastCandle.open < pos.stopLoss : lastCandle.open > pos.stopLoss);

      const hitStop = isLong
        ? lastCandle.low <= pos.stopLoss || isGapStop
        : lastCandle.high >= pos.stopLoss || isGapStop;
      const hitTp1 =
        !pos.tp1Hit &&
        (isLong ? lastCandle.high >= pos.takeProfit1 : lastCandle.low <= pos.takeProfit1);
      const hitTp2 = isLong
        ? lastCandle.high >= pos.takeProfit2
        : lastCandle.low <= pos.takeProfit2;

      // CONSERVATIVE OHLC RULE + GAP-THROUGH-SL FILL:
      // 1) If bar opens past stopLoss, stop triggers immediately at bar OPEN + slippage (GAP_STOP_LOSS).
      // 2) If Stop Loss and TP1/TP2 are BOTH touched within the same bar, SL executes FIRST.
      if (hitStop) {
        const rawExitPrice = isGapStop ? lastCandle.open : pos.stopLoss;
        const slipImpact = rawExitPrice * slippageRate;
        const effectiveExit = isLong ? rawExitPrice - slipImpact : rawExitPrice + slipImpact;
        const exitFee = effectiveExit * pos.remainingBtc * TAKER_FEE_RATE;
        const exitSlippage = slipImpact * pos.remainingBtc;
        const rawPriceDiff = isLong
          ? effectiveExit - pos.entryPrice
          : pos.entryPrice - effectiveExit;
        const remainGrossPnl =
          (isLong ? rawExitPrice - pos.entryPrice : pos.entryPrice - rawExitPrice) *
          pos.remainingBtc;
        const remainNetPnl = rawPriceDiff * pos.remainingBtc - exitFee;

        const holdHours = Math.max(0, (now - pos.openedAt) / 3600000);
        const fundingIntervals = Math.floor(holdHours / 8);
        const effectiveFunding =
          config.marketVenue === 'BINANCE_FUTURES' && fundingRate !== null && fundingIntervals > 0
            ? (isLong ? 1 : -1) * pos.notionalUsd * fundingRate * fundingIntervals
            : 0;

        updatedEquity += remainNetPnl - effectiveFunding;

        let exitReason: ClosedTrade['exitReason'] = isGapStop ? 'GAP_STOP_LOSS' : 'STOP_LOSS';
        if (!isGapStop && pos.tp1Hit) {
          const pastBe = isLong
            ? pos.stopLoss > pos.entryPrice * 1.002
            : pos.stopLoss < pos.entryPrice * 0.998;
          exitReason = pastBe ? 'TP1_TRAILING' : 'BREAKEVEN_STOP';
        }

        const tp1GrossEstimate = pos.tp1Hit
          ? pos.realizedPartialGrossPnl !== undefined
            ? pos.realizedPartialGrossPnl
            : (isLong ? pos.takeProfit1 - pos.entryPrice : pos.entryPrice - pos.takeProfit1) *
              Math.max(0, pos.sizeBtc - pos.remainingBtc)
          : 0;

        closedTrade = buildClosedTradeRecord({
          pos,
          exitPrice: effectiveExit,
          remainPnl: remainNetPnl,
          remainFee: exitFee,
          remainSlippage: exitSlippage,
          fundingCostUsd: effectiveFunding,
          grossPnlUsd: tp1GrossEstimate + remainGrossPnl,
          exitReason,
          closedAt: now,
        });
        workingPosition = null;
      } else {
        if (hitTp1 && pos.remainingBtc > 0) {
          const prevRemain = pos.remainingBtc;
          const halfSize =
            prevRemain >= 0.0002
              ? Math.min(
                  Number((prevRemain - 0.0001).toFixed(4)),
                  Math.max(0.0001, Math.floor(prevRemain * 5000) / 10000),
                )
              : 0;
          if (halfSize > 0 && prevRemain - halfSize >= 0.0001) {
            const partialExitFee = pos.takeProfit1 * halfSize * TAKER_FEE_RATE;
            const partialGross =
              (isLong ? pos.takeProfit1 - pos.entryPrice : pos.entryPrice - pos.takeProfit1) *
              halfSize;
            const partialPnl = partialGross - partialExitFee;
            pos.realizedPartialPnl += partialPnl;
            pos.realizedPartialGrossPnl = (pos.realizedPartialGrossPnl ?? 0) + partialGross;
            pos.feesPaidUsd += partialExitFee;
            pos.remainingBtc = Number(Math.max(0.0001, prevRemain - halfSize).toFixed(4));
            pos.marginUsedUsd =
              prevRemain > 0
                ? Number((pos.marginUsedUsd * (pos.remainingBtc / prevRemain)).toFixed(2))
                : 0;
            pos.tp1Hit = true;
            updatedEquity += partialPnl;
            if (config.useBreakEvenAfterTp1) {
              pos.stopLoss = isLong
                ? Number((pos.entryPrice * 1.0008).toFixed(2))
                : Number((pos.entryPrice * 0.9992).toFixed(2));
            }
          } else {
            // Micro-position (0.0001 BTC) cannot split further into two >=0.0001 lots: arm BE/trailing without zeroing remainingBtc
            pos.tp1Hit = true;
            if (config.useBreakEvenAfterTp1) {
              pos.stopLoss = isLong
                ? Number((pos.entryPrice * 1.0008).toFixed(2))
                : Number((pos.entryPrice * 0.9992).toFixed(2));
            }
          }
        }

        if (hitTp2 && pos.remainingBtc > 0) {
          const rawExitPrice = pos.takeProfit2;
          const slipImpact = rawExitPrice * slippageRate;
          const effectiveExit = isLong ? rawExitPrice - slipImpact : rawExitPrice + slipImpact;
          const exitFee = effectiveExit * pos.remainingBtc * TAKER_FEE_RATE;
          const exitSlippage = slipImpact * pos.remainingBtc;
          const remainGrossPnl =
            (isLong ? rawExitPrice - pos.entryPrice : pos.entryPrice - rawExitPrice) *
            pos.remainingBtc;
          const remainNetPnl =
            (isLong ? effectiveExit - pos.entryPrice : pos.entryPrice - effectiveExit) *
              pos.remainingBtc -
            exitFee;

          const holdHours = Math.max(0, (now - pos.openedAt) / 3600000);
          const fundingIntervals = Math.floor(holdHours / 8);
          const effectiveFunding =
            config.marketVenue === 'BINANCE_FUTURES' && fundingRate !== null && fundingIntervals > 0
              ? (isLong ? 1 : -1) * pos.notionalUsd * fundingRate * fundingIntervals
              : 0;

          updatedEquity += remainNetPnl - effectiveFunding;

          const tp1GrossEstimate = pos.tp1Hit
            ? pos.realizedPartialGrossPnl !== undefined
              ? pos.realizedPartialGrossPnl
              : (isLong ? pos.takeProfit1 - pos.entryPrice : pos.entryPrice - pos.takeProfit1) *
                Math.max(0, pos.sizeBtc - pos.remainingBtc)
            : 0;

          closedTrade = buildClosedTradeRecord({
            pos,
            exitPrice: effectiveExit,
            remainPnl: remainNetPnl,
            remainFee: exitFee,
            remainSlippage: exitSlippage,
            fundingCostUsd: effectiveFunding,
            grossPnlUsd: tp1GrossEstimate + remainGrossPnl,
            exitReason: 'TP2_TARGET',
            closedAt: now,
          });
          workingPosition = null;
        } else if (
          pos.tp1Hit &&
          workingPosition &&
          config.enableTrailingStopAfterTp1 !== false
        ) {
          if (isLong) {
            const trailSl = Number(
              (price - indicators.atr14 * effAuto.trailingAtrMult).toFixed(2),
            );
            if (trailSl > pos.stopLoss && trailSl < price) pos.stopLoss = trailSl;
          } else {
            const trailSl = Number(
              (price + indicators.atr14 * effAuto.trailingAtrMult).toFixed(2),
            );
            if (trailSl < pos.stopLoss && trailSl > price) pos.stopLoss = trailSl;
          }
        }
      }
    }
  }

  if (closedTrade && workingAccount) {
    workingAccount = updateRiskAccountOnTradeClose(
      workingAccount,
      closedTrade,
      updatedEquity,
      config,
      now,
    );
  }

  // Step 2: Run 8-Agent Council Evaluation + Multi-Timeframe Liquidation Heatmap + Debate
  const liquidationMap = computeMultiTimeframeLiquidationHeatmap({
    candles,
    price,
    indicators,
    timeframe: tf,
    htfContext,
    now,
  });
  const macroSignal = evaluateMacroScout(price, indicators, regime, now, tf);
  const quantSignal = evaluateQuantAnalyst(price, indicators, now);
  const orderflowSignal = evaluateOrderflowRadar(price, indicators, now);
  const liquiditySignal = evaluateLiquidityHunter(price, indicators, now, liquidationMap);
  const regimeSignal = evaluateRegimeSentinel(price, indicators, regime, now);

  const consensus = computeConsensus(
    {
      macro_scout: macroSignal,
      quant_analyst: quantSignal,
      orderflow_radar: orderflowSignal,
      liquidity_hunter: liquiditySignal,
      regime_sentinel: regimeSignal,
    },
    config,
    regime,
  );

  const strategySignal = evaluateStrategyArchitect(
    price,
    indicators,
    regime,
    consensus,
    config,
    now,
  );

  const debate = conductAgentDebate(
    price,
    indicators,
    regime,
    {
      macro_scout: macroSignal,
      quant_analyst: quantSignal,
      orderflow_radar: orderflowSignal,
      liquidity_hunter: liquiditySignal,
      regime_sentinel: regimeSignal,
      strategy_architect: strategySignal,
    },
    consensus,
    config,
    recentTrades,
    liquidationMap,
  );
  const calibratedScore = debate.postDebateScore;

  const specialistVotes = [
    macroSignal,
    quantSignal,
    orderflowSignal,
    liquiditySignal,
    regimeSignal,
  ].filter((s) => s.direction !== 'UNAVAILABLE');
  const oppDir = consensus.direction === 'LONG' ? 'SHORT' : consensus.direction === 'SHORT' ? 'LONG' : 'NEUTRAL';
  const alignedCount =
    consensus.direction === 'NEUTRAL'
      ? 0
      : specialistVotes.filter((s) => s.direction === consensus.direction).length;
  const dissentingCount =
    oppDir === 'NEUTRAL'
      ? 0
      : specialistVotes.filter((s) => s.direction === oppDir).length;
  const entryZoneInfo = computeOptimalEntryZone(price, indicators, consensus.direction);
  const reflexionInfo = evaluateAgentReflexion(regime, recentTrades);
  const councilTelemetry = computeCouncilTelemetry({
    signals: {
      macro_scout: macroSignal,
      quant_analyst: quantSignal,
      orderflow_radar: orderflowSignal,
      liquidity_hunter: liquiditySignal,
      regime_sentinel: regimeSignal,
      strategy_architect: strategySignal,
    },
    ind: indicators,
    config,
    regime,
    direction: consensus.direction,
    challengesCount: debate.challengesCount,
  });
  const councilIntelligence: CouncilIntelligenceSummary = {
    setupGrade: computeSetupGrade({
      postDebateScore: calibratedScore,
      criticalVetoTriggered: debate.criticalVetoTriggered,
      alignedCount,
      dissentingCount,
      entryZoneStatus: entryZoneInfo.status,
      direction: consensus.direction,
    }),
    alignedCount,
    dissentingCount,
    regimeWeightProfile: consensus.regimeWeightProfile ?? 'Cân bằng Chuẩn',
    optimalEntryZone: entryZoneInfo.zone,
    entryZoneStatus: entryZoneInfo.status,
    reflexionAdjustment: reflexionInfo.adjustment,
    reflexionNote: reflexionInfo.note,
    rsiDivergence: indicators.rsiDivergence ?? 'NONE',
    atrExpansionRatio: indicators.atrExpansionRatio ?? 1,
    cohesionScore: councilTelemetry.cohesionScore,
    effectiveWeightsPct: councilTelemetry.effectiveWeightsPct,
    voteSplitPct: councilTelemetry.voteSplitPct,
    dominantPlaybook: councilTelemetry.dominantPlaybook,
    synergySignals: councilTelemetry.synergySignals,
  };

  // Dynamic SL tightening if strong opposing council consensus + sweep emerges while holding
  if (workingPosition && calibratedScore >= 80 && consensus.direction !== 'NEUTRAL') {
    const oppSweep =
      (workingPosition.side === 'LONG' &&
        consensus.direction === 'SHORT' &&
        indicators.sweepSignal === 'BEAR_SWEEP') ||
      (workingPosition.side === 'SHORT' &&
        consensus.direction === 'LONG' &&
        indicators.sweepSignal === 'BULL_SWEEP');

    if (oppSweep) {
      const tightDist = Math.max(indicators.atr14 * 0.85, price * 0.0018);
      if (workingPosition.side === 'LONG') {
        const tightenedSl = Number((price - tightDist).toFixed(2));
        if (tightenedSl > workingPosition.stopLoss && tightenedSl < price) {
          workingPosition.stopLoss = tightenedSl;
        }
      } else {
        const tightenedSl = Number((price + tightDist).toFixed(2));
        if (tightenedSl < workingPosition.stopLoss && tightenedSl > price) {
          workingPosition.stopLoss = tightenedSl;
        }
      }
    }
  }

  if (workingPosition && price > 0) {
    const unrealized =
      workingPosition.side === 'LONG'
        ? (price - workingPosition.entryPrice) * workingPosition.remainingBtc
        : (workingPosition.entryPrice - price) * workingPosition.remainingBtc;
    workingPosition.unrealizedPnl = Number(unrealized.toFixed(2));
    workingPosition.unrealizedPnlPct =
      workingPosition.notionalUsd > 0
        ? Number(
            (
              ((unrealized + workingPosition.realizedPartialPnl) /
                workingPosition.notionalUsd) *
              100
            ).toFixed(2),
          )
        : 0;
  }

  const isLiveScenario = !scenarioHint || scenarioHint === 'auto_live';

  // Step 1.5: Manage any resting Smart Pullback Limit Auto Order before fresh signal dispatch
  let workingPendingOrder: PendingAutoOrder | null = pendingAutoOrder ? { ...pendingAutoOrder } : null;
  let pendingFilledThisBar = false;
  let pendingInvalidationNote: string | null = null;

  if (workingPosition) {
    workingPendingOrder = null;
  } else if (workingPendingOrder) {
    const emergencyBlocked = Boolean(workingAccount?.emergencyStopActive);
    const choppyInvalidated = Boolean(config.vetoChoppyMarket && regime === 'Sideway Nhiễu Rủi ro');
    const oppositeSignalInvalidated =
      consensus.direction !== 'NEUTRAL' && consensus.direction !== workingPendingOrder.side;
    const spotShortInvalidated =
      workingPendingOrder.side === 'SHORT' && config.marketVenue === 'BINANCE_SPOT';

    if (
      !indicators.dataValid ||
      price <= 0 ||
      !config.autoExecute ||
      emergencyBlocked ||
      choppyInvalidated ||
      oppositeSignalInvalidated ||
      spotShortInvalidated
    ) {
      pendingInvalidationNote = emergencyBlocked
        ? `Hủy Pullback Limit ${workingPendingOrder.side} do Kill Switch đang kích hoạt.`
        : oppositeSignalInvalidated
          ? `Hủy Pullback Limit ${workingPendingOrder.side} @ $${workingPendingOrder.limitPrice.toLocaleString('en-US')} vì hội đồng đảo chiều sang ${consensus.direction}.`
          : choppyInvalidated
            ? `Hủy Pullback Limit ${workingPendingOrder.side} vì thị trường chuyển sang Sideway nhiễu.`
            : `Hủy Pullback Limit ${workingPendingOrder.side} do điều kiện hệ thống thay đổi.`;
      workingPendingOrder = null;
    } else if (lastCandle.time > workingPendingOrder.createdCandleTime) {
      const isLongPending = workingPendingOrder.side === 'LONG';
      const limitTouch = isLongPending
        ? lastCandle.low <= workingPendingOrder.limitPrice
        : lastCandle.high >= workingPendingOrder.limitPrice;

      if (limitTouch) {
        const hasValidOpen = Number.isFinite(lastCandle.open) && lastCandle.open > 0;
        const fillPrice = Number(
          (isLongPending
            ? hasValidOpen
              ? Math.min(lastCandle.open, workingPendingOrder.limitPrice)
              : workingPendingOrder.limitPrice
            : hasValidOpen
              ? Math.max(lastCandle.open, workingPendingOrder.limitPrice)
              : workingPendingOrder.limitPrice
          ).toFixed(2),
        );
        const makerFee = Number(
          (fillPrice * workingPendingOrder.sizeBtc * MAKER_FEE_RATE).toFixed(2),
        );
        const notional = Number((fillPrice * workingPendingOrder.sizeBtc).toFixed(2));
        const shift = fillPrice - workingPendingOrder.limitPrice;

        const effLev = Math.max(1, workingPendingOrder.leverageUsed || 1);
        const adjustedMargin = Number((notional / effLev).toFixed(2));
        const adjustedLiqPrice =
          workingPendingOrder.liquidationPrice !== null && effLev > 1
            ? Number(
                Math.max(
                  0.01,
                  isLongPending
                    ? fillPrice * (1 - 1 / effLev + 0.005)
                    : fillPrice * (1 + 1 / effLev - 0.005),
                ).toFixed(2),
              )
            : null;

        updatedEquity -= makerFee;
        workingPosition = {
          id: workingPendingOrder.id,
          side: workingPendingOrder.side,
          entryPrice: fillPrice,
          currentPrice: price,
          stopLoss: Number(Math.max(0.01, workingPendingOrder.stopLoss + shift).toFixed(2)),
          initialStopLoss: Number(Math.max(0.01, workingPendingOrder.stopLoss + shift).toFixed(2)),
          takeProfit1: Number(Math.max(0.01, workingPendingOrder.takeProfit1 + shift).toFixed(2)),
          takeProfit2: Number(Math.max(0.01, workingPendingOrder.takeProfit2 + shift).toFixed(2)),
          liquidationPrice: adjustedLiqPrice,
          marginUsedUsd: adjustedMargin,
          leverageUsed: workingPendingOrder.leverageUsed,
          sizeBtc: workingPendingOrder.sizeBtc,
          remainingBtc: workingPendingOrder.sizeBtc,
          notionalUsd: notional,
          tp1Hit: false,
          realizedPartialPnl: -makerFee,
          realizedPartialGrossPnl: 0,
          feesPaidUsd: makerFee,
          fundingPaidUsd: 0,
          slippagePaidUsd: 0,
          unrealizedPnl: Number(
            (
              (isLongPending ? price - fillPrice : fillPrice - price) *
              workingPendingOrder.sizeBtc
            ).toFixed(2),
          ),
          unrealizedPnlPct:
            notional > 0
              ? Number(
                  (
                    (((isLongPending ? price - fillPrice : fillPrice - price) *
                      workingPendingOrder.sizeBtc -
                      makerFee) /
                      notional) *
                    100
                  ).toFixed(2),
                )
              : 0,
          openedAt: now,
          openedCandleTime: lastCandle.time,
          consensusScore: calibratedScore,
          regime,
          executionMode: config.executionMode,
          venue: config.marketVenue,
        };

        if (workingAccount) {
          workingAccount = {
            ...workingAccount,
            lastOrderAt: now,
            lastAutoTradeAt: now,
            autoTradesToday: (workingAccount.autoTradesToday ?? 0) + 1,
          };
        }
        pendingFilledThisBar = true;
        workingPendingOrder = null;
      } else {
        const lastEvalTime =
          workingPendingOrder.lastEvaluatedCandleTime ?? workingPendingOrder.createdCandleTime;
        if (lastCandle.time > lastEvalTime) {
          const nextBarsLeft = workingPendingOrder.barsRemaining - 1;
          if (nextBarsLeft <= 0) {
            pendingInvalidationNote = `Hết hạn TTL (${workingPendingOrder.expiresAfterBars} nến) lệnh chờ Pullback ${workingPendingOrder.side} @ $${workingPendingOrder.limitPrice.toLocaleString('en-US')}.`;
            workingPendingOrder = null;
          } else {
            workingPendingOrder = {
              ...workingPendingOrder,
              barsRemaining: nextBarsLeft,
              lastEvaluatedCandleTime: lastCandle.time,
            };
          }
        }
      }
    }
  }

  const { signal: riskSignal, risk } = evaluateRiskGuardian(
    price,
    indicators,
    regime,
    consensus.direction,
    calibratedScore,
    updatedEquity,
    config,
    workingPosition !== null,
    now,
    debate,
    workingAccount,
    dataQuality,
    isLiveScenario,
    pendingOrdersMarginUsd,
    workingPosition?.marginUsedUsd ?? 0,
    Boolean(config.autoExecute),
  );

  // Respect closed candle requirement for new entries if active (not blocking exit checks above!)
  const candleClosedReady = !config.requireClosedCandle || lastCandle.isClosed !== false;
  const autoEntryPlan = evaluateAutoEntryPlan({
    price,
    ind: indicators,
    regime,
    direction: consensus.direction,
    consensusScore: calibratedScore,
    councilIntelligence,
    risk,
    config,
    dataQuality,
    hasActivePosition: workingPosition !== null,
    slippageRate,
    candleClosedReady,
  });

  let actionTaken: PipelineCycle['actionTaken'] = 'NO_SETUP';
  let actionNote = 'Đang theo dõi thanh khoản thị trường, chờ điểm hội tụ tối ưu.';
  let commanderDirection: VoteDirection = indicators.dataValid ? 'NEUTRAL' : 'UNAVAILABLE';

  if (!indicators.dataValid || price <= 0) {
    actionTaken = 'VETO_SKIP';
    commanderDirection = 'UNAVAILABLE';
    actionNote = risk.vetoReason ?? 'Thiếu dữ liệu thị trường hợp lệ để thực thi lệnh.';
  } else if (pendingFilledThisBar && workingPosition) {
    actionTaken = workingPosition.side === 'LONG' ? 'OPEN_LONG' : 'OPEN_SHORT';
    commanderDirection = workingPosition.side;
    actionNote = `Khớp Pullback Maker (0.02% · 0 Slippage) ${workingPosition.side} ${workingPosition.sizeBtc} BTC @ $${workingPosition.entryPrice.toLocaleString('en-US')} (${workingPosition.leverageUsed ?? 1}x).`;
  } else if (workingPosition) {
    actionTaken = 'HOLD_POSITION';
    commanderDirection = workingPosition.side;
    actionNote = `Đang quản trị lệnh ${workingPosition.side} @ $${workingPosition.entryPrice.toLocaleString('en-US')} (SL $${workingPosition.stopLoss.toLocaleString('en-US')}).`;
  } else if (closedTrade) {
    actionTaken = 'NO_SETUP';
    commanderDirection = 'NEUTRAL';
    actionNote = `Vừa tất toán lệnh ${closedTrade.id} (${closedTrade.pnlUsd >= 0 ? '+' : ''}$${closedTrade.pnlUsd.toFixed(0)}), chờ nến kế tiếp để tái cân bằng.`;
  } else if (workingPendingOrder) {
    actionTaken = 'STAGE_PULLBACK_LIMIT';
    commanderDirection = workingPendingOrder.side;
    actionNote = `Đang chờ khớp Pullback Maker ${workingPendingOrder.side} ${workingPendingOrder.sizeBtc} BTC @ $${workingPendingOrder.limitPrice.toLocaleString('en-US')} (-${workingPendingOrder.pullbackDiscountBps.toFixed(0)} bps · còn ${workingPendingOrder.barsRemaining}/${workingPendingOrder.expiresAfterBars} nến).`;
  } else if (
    config.autoExecute &&
    autoEntryPlan.status === 'EXECUTE_MARKET' &&
    risk.approved &&
    candleClosedReady &&
    (risk.side === 'LONG' || risk.side === 'SHORT')
  ) {
    const isLong = risk.side === 'LONG';
    const entrySlip = risk.entryPrice * slippageRate;
    const fillEntryPrice = Number(
      (isLong ? risk.entryPrice + entrySlip : risk.entryPrice - entrySlip).toFixed(2),
    );
    const slippageUsd = Number((entrySlip * risk.positionSizeBtc).toFixed(2));
    const entryFee = Number((fillEntryPrice * risk.positionSizeBtc * TAKER_FEE_RATE).toFixed(2));

    const notional = Number((fillEntryPrice * risk.positionSizeBtc).toFixed(2));
    const effLev =
      config.marketVenue === 'BINANCE_SPOT'
        ? 1
        : Math.max(1, risk.assignedLeverage || config.maxLeverage);
    const marginUsd =
      risk.marginRequiredUsd > 0
        ? risk.marginRequiredUsd
        : Number((notional / effLev).toFixed(2));

    updatedEquity -= entryFee;
    commanderDirection = risk.side;
    actionTaken = isLong ? 'OPEN_LONG' : 'OPEN_SHORT';
    actionNote = `Khớp ${risk.side} ${risk.positionSizeBtc} BTC @ $${fillEntryPrice.toLocaleString('en-US')} (${effLev}x · Risk ${risk.effectiveRiskPct}% · Hạng ${councilIntelligence.setupGrade} ${calibratedScore}/100) · Net R:R 1:${risk.netRewardRiskRatio}.`;

    workingPosition = {
      id: `TRD-${cycleId.toString().padStart(4, '0')}`,
      side: risk.side,
      entryPrice: fillEntryPrice,
      currentPrice: fillEntryPrice,
      stopLoss: risk.stopLoss,
      initialStopLoss: risk.stopLoss,
      takeProfit1: risk.takeProfit1,
      takeProfit2: risk.takeProfit2,
      liquidationPrice: risk.liquidationPrice,
      marginUsedUsd: marginUsd,
      leverageUsed: effLev,
      sizeBtc: risk.positionSizeBtc,
      remainingBtc: risk.positionSizeBtc,
      notionalUsd: notional,
      tp1Hit: false,
      realizedPartialPnl: -entryFee,
      realizedPartialGrossPnl: 0,
      feesPaidUsd: entryFee,
      fundingPaidUsd: 0,
      slippagePaidUsd: slippageUsd,
      unrealizedPnl: 0,
      unrealizedPnlPct: 0,
      openedAt: now,
      openedCandleTime: lastCandle.time,
      consensusScore: calibratedScore,
      regime,
      executionMode: config.executionMode,
      venue: config.marketVenue,
    };

    if (workingAccount) {
      workingAccount = {
        ...workingAccount,
        lastOrderAt: now,
        lastAutoTradeAt: now,
        autoTradesToday: (workingAccount.autoTradesToday ?? 0) + 1,
      };
    }
  } else if (
    !pendingInvalidationNote &&
    config.autoExecute &&
    autoEntryPlan.status === 'STAGE_PULLBACK_LIMIT' &&
    candleClosedReady &&
    (autoEntryPlan.side === 'LONG' || autoEntryPlan.side === 'SHORT') &&
    autoEntryPlan.targetEntryPrice > 0
  ) {
    const stagedSide = autoEntryPlan.side;
    const { risk: limitRisk } = evaluateRiskGuardian(
      price,
      indicators,
      regime,
      stagedSide,
      calibratedScore,
      updatedEquity,
      config,
      false,
      now,
      debate,
      workingAccount,
      dataQuality,
      isLiveScenario,
      pendingOrdersMarginUsd,
      0,
      true,
      autoEntryPlan.targetEntryPrice,
      'LIMIT',
    );
    if (limitRisk.approved && limitRisk.positionSizeBtc > 0) {
      const effLev =
        config.marketVenue === 'BINANCE_SPOT'
          ? 1
          : Math.max(1, limitRisk.assignedLeverage || config.maxLeverage);
      workingPendingOrder = {
        id: `AUTO-LMT-${cycleId.toString().padStart(4, '0')}`,
        side: stagedSide,
        limitPrice: limitRisk.entryPrice,
        marketPriceAtStage: price,
        stopLoss: limitRisk.stopLoss,
        takeProfit1: limitRisk.takeProfit1,
        takeProfit2: limitRisk.takeProfit2,
        liquidationPrice: limitRisk.liquidationPrice,
        sizeBtc: limitRisk.positionSizeBtc,
        marginRequiredUsd: limitRisk.marginRequiredUsd,
        leverageUsed: effLev,
        effectiveRiskPct: limitRisk.effectiveRiskPct,
        consensusScore: calibratedScore,
        setupGrade: councilIntelligence.setupGrade,
        regime,
        createdAt: now,
        createdCandleTime: lastCandle.time,
        lastEvaluatedCandleTime: lastCandle.time,
        expiresAfterBars: autoEntryPlan.expiryBars,
        barsRemaining: autoEntryPlan.expiryBars,
        pullbackDiscountBps: autoEntryPlan.pullbackDiscountBps,
      };
      actionTaken = 'STAGE_PULLBACK_LIMIT';
      commanderDirection = stagedSide;
      actionNote = `Săn Pullback Maker ${stagedSide} ${workingPendingOrder.sizeBtc} BTC @ $${workingPendingOrder.limitPrice.toLocaleString('en-US')} (-${workingPendingOrder.pullbackDiscountBps.toFixed(0)} bps · SL $${workingPendingOrder.stopLoss.toLocaleString('en-US')} · TTL ${workingPendingOrder.expiresAfterBars} nến).`;
    } else {
      commanderDirection = 'VETO';
      actionTaken = 'VETO_SKIP';
      actionNote = limitRisk.vetoReason ?? 'Risk Guardian từ chối lệnh Pullback Limit.';
    }
  } else if ((!risk.approved || autoEntryPlan.status === 'BLOCKED') && consensus.direction !== 'NEUTRAL') {
    commanderDirection = 'VETO';
    actionTaken = 'VETO_SKIP';
    actionNote = risk.vetoReason ?? autoEntryPlan.reason ?? 'Risk Guardian từ chối lệnh để bảo vệ vốn.';
  } else if (config.autoExecute && autoEntryPlan.status === 'WAIT_BETTER_ENTRY' && consensus.direction !== 'NEUTRAL') {
    actionNote = pendingInvalidationNote ?? autoEntryPlan.reason;
  } else if (pendingInvalidationNote) {
    actionNote = pendingInvalidationNote;
  }

  const commanderSignal: AgentSignal = {
    agentId: 'execution_commander',
    name: 'Chỉ huy Khớp lệnh',
    role: 'Thực thi & Quản lý Lệnh',
    direction: commanderDirection,
    confidence: !indicators.dataValid
      ? 0
      : workingPosition || workingPendingOrder
        ? calibratedScore
        : risk.approved
          ? calibratedScore
          : 50,
    scoreContribution: !indicators.dataValid ? 0 : calibratedScore,
    summary: actionNote,
    metrics: [
      { label: 'Sau Phản biện', value: `${calibratedScore}/100` },
      {
        label: 'Trạng thái',
        value: !indicators.dataValid
          ? 'UNAVAILABLE'
          : workingPosition
            ? `Đang giữ ${workingPosition.side}`
            : workingPendingOrder
              ? `Limit $${workingPendingOrder.limitPrice.toFixed(0)}`
              : actionTaken === 'VETO_SKIP'
                ? 'Đã chặn'
                : 'Chờ lệnh',
      },
      { label: 'Chế độ', value: config.executionMode },
    ],
    evidence: [actionNote],
    riskFlags: !indicators.dataValid ? ['DATA_UNAVAILABLE'] : risk.vetoCodes,
    dataQuality: indicators.dataStatus,
    errorState: !indicators.dataValid ? 'INVALID_MARKET_DATA' : null,
    latencyMs: 1,
    timestamp: now,
  };

  const signals: Record<AgentId, AgentSignal> = {
    macro_scout: macroSignal,
    quant_analyst: quantSignal,
    orderflow_radar: orderflowSignal,
    liquidity_hunter: liquiditySignal,
    regime_sentinel: regimeSignal,
    strategy_architect: strategySignal,
    risk_guardian: riskSignal,
    execution_commander: commanderSignal,
  };

  return {
    cycle: {
      cycleId,
      timestamp: now,
      stage: 'EXECUTION_SYNC',
      regime,
      regimeConfidence: regimeInfo.confidence,
      consensusScore: calibratedScore,
      preDebateScore: consensus.score,
      dominantDirection: consensus.direction,
      signals,
      debate,
      councilIntelligence,
      autoEntryPlan,
      pendingAutoOrder: workingPendingOrder,
      liquidationMap,
      risk,
      actionTaken,
      actionNote,
      dataQuality,
      dataStatus: indicators.dataStatus,
    },
    indicators,
    nextPosition: workingPosition,
    nextPendingAutoOrder: workingPendingOrder,
    closedTrade,
    equityAfter: Number(updatedEquity.toFixed(2)),
    nextAccountState: workingAccount,
  };
}

interface EvaluatedManualPlan {
  preview: ManualOrderSidePreview;
  risk: RiskEvaluation;
  regime: MarketRegime;
  realScore: number;
  fillEntryPrice: number;
  entryFee: number;
  slippageUsd: number;
  equityAfter: number;
  candleTime: number;
}

function evaluateDirectionalManualPlan(params: {
  side: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT';
  limitPrice?: number;
  price: number;
  candleTime: number;
  ind: TechnicalIndicators;
  regime: MarketRegime;
  baseSignals: {
    macro_scout: AgentSignal;
    quant_analyst: AgentSignal;
    orderflow_radar: AgentSignal;
    liquidity_hunter: AgentSignal;
    regime_sentinel: AgentSignal;
  };
  baseConsensusScore: number;
  equity: number;
  config: StrategyConfig;
  scenarioHint?: MarketScenario;
  accountState?: RiskAccountState;
  dataQuality?: FeedHealthStatus;
  hasActivePosition?: boolean;
  slippageRate?: number;
  pendingOrdersMarginUsd?: number;
  now: number;
}): EvaluatedManualPlan {
  const {
    side,
    orderType,
    limitPrice,
    price,
    candleTime,
    ind,
    regime,
    baseSignals,
    baseConsensusScore,
    equity,
    config,
    scenarioHint,
    accountState,
    dataQuality = 'HEALTHY',
    hasActivePosition = false,
    slippageRate = 0,
    pendingOrdersMarginUsd = 0,
    now,
  } = params;

  const isLimit = orderType === 'LIMIT';
  const validLimitInput =
    !isLimit || (limitPrice !== undefined && Number.isFinite(limitPrice) && limitPrice > 0);
  const limitDeviationExceeded =
    isLimit &&
    validLimitInput &&
    limitPrice !== undefined &&
    price > 0 &&
    Math.abs(limitPrice - price) / price > 0.25;
  const isRestingMaker =
    isLimit &&
    validLimitInput &&
    limitPrice !== undefined &&
    price > 0 &&
    ((side === 'LONG' && limitPrice < price) || (side === 'SHORT' && limitPrice > price));
  // Resting Maker orders anchor entry/SL/TP to limitPrice; Marketable Limit executes immediately at market price (matching server exchangeExecutor)
  const effectiveEntryOverride =
    isLimit && validLimitInput && isRestingMaker && limitPrice ? limitPrice : undefined;
  const evalPrice = effectiveEntryOverride ?? price;

  const strategySignal = evaluateStrategyArchitect(
    evalPrice,
    ind,
    regime,
    { direction: side, score: baseConsensusScore },
    config,
    now,
  );

  // Run debate anchored to user's requested manual side so Risk Guardian sees genuine directional risk
  const debate = conductAgentDebate(
    evalPrice,
    ind,
    regime,
    {
      ...baseSignals,
      strategy_architect: strategySignal,
    },
    { direction: side, score: baseConsensusScore },
    config,
  );

  // NEVER artificially inflate consensus score with Math.max(..., minConsensusScore)!
  const realScore = debate.postDebateScore;
  const isLiveScenario = !scenarioHint || scenarioHint === 'auto_live';

  const { risk } = evaluateRiskGuardian(
    price,
    ind,
    regime,
    side,
    realScore,
    equity,
    config,
    hasActivePosition,
    now,
    debate,
    accountState,
    dataQuality,
    isLiveScenario,
    pendingOrdersMarginUsd,
    0,
    false,
    effectiveEntryOverride,
    orderType,
  );

  const spotShortBlocked =
    side === 'SHORT' && config.marketVenue === 'BINANCE_SPOT' && !hasActivePosition;
  const vetoCodes = [...risk.vetoCodes];
  let vetoReason = risk.vetoReason;

  if (!validLimitInput) {
    if (!vetoCodes.includes('INVALID_LIMIT_PRICE')) {
      vetoCodes.unshift('INVALID_LIMIT_PRICE');
    }
    vetoReason = 'Giá Limit phải lớn hơn 0 USDT.';
  } else if (limitDeviationExceeded) {
    if (!vetoCodes.includes('LIMIT_PRICE_OUT_OF_RANGE')) {
      vetoCodes.unshift('LIMIT_PRICE_OUT_OF_RANGE');
    }
    vetoReason =
      'VETO: Giá Limit lệch quá 25% so với giá thị trường — kích hoạt khiên chống nhập nhầm giá (Fat-Finger).';
  } else if (spotShortBlocked) {
    if (!vetoCodes.includes('SPOT_SHORT_UNSUPPORTED')) {
      vetoCodes.unshift('SPOT_SHORT_UNSUPPORTED');
    }
    vetoReason =
      'Thị trường Spot 1x không hỗ trợ bán khống (SHORT) khi chưa giữ BTC — hãy chuyển sang Futures hoặc đặt lệnh Mua.';
  }

  const approved = Boolean(
    risk.approved &&
      risk.positionSizeBtc > 0 &&
      validLimitInput &&
      !limitDeviationExceeded &&
      !spotShortBlocked,
  );

  const isLong = side === 'LONG';
  const effectiveSlipRate = isLimit && isRestingMaker ? 0 : slippageRate;
  const entrySlip = risk.entryPrice * effectiveSlipRate;
  const fillEntryPrice =
    risk.entryPrice > 0
      ? Number((isLong ? risk.entryPrice + entrySlip : risk.entryPrice - entrySlip).toFixed(2))
      : 0;
  const slippageUsd = Number((entrySlip * risk.positionSizeBtc).toFixed(2));
  const feeRate = isRestingMaker ? MAKER_FEE_RATE : TAKER_FEE_RATE;
  const entryFee = Number((fillEntryPrice * risk.positionSizeBtc * feeRate).toFixed(2));
  const equityAfter = approved ? Number((equity - entryFee).toFixed(2)) : Number(equity.toFixed(2));

  const preview: ManualOrderSidePreview = {
    side,
    orderType,
    isRestingMaker,
    entryPrice: fillEntryPrice || risk.entryPrice,
    stopLoss: risk.stopLoss,
    takeProfit1: risk.takeProfit1,
    takeProfit2: risk.takeProfit2,
    liquidationPrice: risk.liquidationPrice,
    liquidationBufferPct: risk.liquidationBufferPct,
    positionSizeBtc: risk.positionSizeBtc,
    positionNotionalUsd: risk.positionNotionalUsd,
    marginRequiredUsd: risk.marginRequiredUsd,
    effectiveLeverage: risk.effectiveLeverage,
    assignedLeverage: risk.assignedLeverage,
    effectiveRiskPct: risk.effectiveRiskPct,
    volatilityScale: risk.volatilityScale,
    drawdownThrottle: risk.drawdownThrottle,
    convictionScale: risk.convictionScale,
    sizingRationale: risk.sizingRationale,
    riskAmountUsd: risk.riskAmountUsd,
    estEntryFeeUsd: entryFee,
    estRoundTripFeeUsd: risk.estFeeUsd,
    netRewardRiskRatio: risk.netRewardRiskRatio,
    calibratedScore: realScore,
    approved,
    vetoReason,
    vetoCodes,
    spotShortBlocked,
  };

  return {
    preview,
    risk: {
      ...risk,
      approved,
      vetoCodes,
      vetoReason,
    },
    regime,
    realScore,
    fillEntryPrice,
    entryFee,
    slippageUsd,
    equityAfter,
    candleTime,
  };
}

/**
 * Pure pre-flight simulator for manual Order Execution Desk:
 * evaluates BOTH LONG and SHORT with the exact Risk Guardian & Limit pricing logic
 * before the operator taps Mua or Bán.
 */
export function evaluateManualOrderPreFlight(params: {
  candles: Candle[];
  indicators?: TechnicalIndicators;
  fundingRate: number | null;
  equity: number;
  config: StrategyConfig;
  orderType?: 'MARKET' | 'LIMIT';
  limitPrice?: number;
  scenarioHint?: MarketScenario;
  liveOrderbookImbalance?: number;
  spreadBps?: number;
  realAggTradeCvdDelta?: number | null;
  htfContext?: HtfContext;
  accountState?: RiskAccountState;
  dataQuality?: FeedHealthStatus;
  hasActivePosition?: boolean;
  slippageRate?: number;
  pendingOrdersMarginUsd?: number;
  now?: number;
}): ManualOrderPreFlight {
  const {
    candles,
    indicators: cachedInd,
    fundingRate,
    equity,
    config,
    orderType = 'MARKET',
    limitPrice,
    scenarioHint,
    liveOrderbookImbalance,
    spreadBps = 0,
    realAggTradeCvdDelta = null,
    htfContext,
    accountState,
    dataQuality = 'HEALTHY',
    hasActivePosition = false,
    slippageRate = 0,
    pendingOrdersMarginUsd = 0,
    now = Date.now(),
  } = params;

  const lastCandle = candles[candles.length - 1];
  const price = lastCandle && Number.isFinite(lastCandle.close) && lastCandle.close > 0 ? lastCandle.close : 0;
  const candleTime = lastCandle?.time ?? now;
  const manualTf = config.tradingTimeframe ?? '15m';
  const ind =
    cachedInd ??
    extractIndicators(
      candles,
      fundingRate,
      scenarioHint,
      liveOrderbookImbalance,
      htfContext,
      now,
      spreadBps,
      realAggTradeCvdDelta,
      manualTf,
    );
  const regime = classifyMarketRegime(ind, price, scenarioHint);

  const macroSignal = evaluateMacroScout(price, ind, regime, now, manualTf);
  const quantSignal = evaluateQuantAnalyst(price, ind, now);
  const orderflowSignal = evaluateOrderflowRadar(price, ind, now);
  const liquiditySignal = evaluateLiquidityHunter(price, ind, now);
  const regimeSignal = evaluateRegimeSentinel(price, ind, regime, now);
  const baseSignals = {
    macro_scout: macroSignal,
    quant_analyst: quantSignal,
    orderflow_radar: orderflowSignal,
    liquidity_hunter: liquiditySignal,
    regime_sentinel: regimeSignal,
  };
  const consensus = computeConsensus(baseSignals, config);

  const common = {
    orderType,
    limitPrice,
    price,
    candleTime,
    ind,
    regime,
    baseSignals,
    baseConsensusScore: consensus.score,
    equity,
    config,
    scenarioHint,
    accountState,
    dataQuality,
    hasActivePosition,
    slippageRate,
    pendingOrdersMarginUsd,
    now,
  };

  return {
    marketPrice: price,
    long: evaluateDirectionalManualPlan({ ...common, side: 'LONG' }).preview,
    short: evaluateDirectionalManualPlan({ ...common, side: 'SHORT' }).preview,
  };
}

/**
 * Manual BUY / SELL execution strictly enforces Risk Guardian approval
 * WITHOUT inflating consensus score. Rejected orders NEVER deduct fees or mutate equity.
 */
export function createManualPosition(params: {
  id: string;
  side: 'LONG' | 'SHORT';
  orderType?: 'MARKET' | 'LIMIT';
  limitPrice?: number;
  candles: Candle[];
  fundingRate: number | null;
  equity: number;
  config: StrategyConfig;
  scenarioHint?: MarketScenario;
  liveOrderbookImbalance?: number;
  spreadBps?: number;
  realAggTradeCvdDelta?: number | null;
  htfContext?: HtfContext;
  accountState?: RiskAccountState;
  dataQuality?: FeedHealthStatus;
  hasActivePosition?: boolean;
  slippageRate?: number;
  pendingOrdersMarginUsd?: number;
  now?: number;
}): ManualOrderResult {
  const {
    id,
    side,
    orderType = 'MARKET',
    limitPrice,
    candles,
    fundingRate,
    equity,
    config,
    scenarioHint,
    liveOrderbookImbalance,
    spreadBps = 0,
    realAggTradeCvdDelta = null,
    htfContext,
    accountState,
    dataQuality = 'HEALTHY',
    hasActivePosition = false,
    slippageRate = 0,
    pendingOrdersMarginUsd = 0,
    now = Date.now(),
  } = params;

  const lastCandle = candles[candles.length - 1];
  if (!lastCandle || !Number.isFinite(lastCandle.close) || lastCandle.close <= 0) {
    const emptyInd = extractIndicators(
      [],
      fundingRate,
      scenarioHint,
      liveOrderbookImbalance,
      htfContext,
      now,
      spreadBps,
      realAggTradeCvdDelta,
    );
    const { risk } = evaluateRiskGuardian(
      0,
      emptyInd,
      'Sideway Nhiễu Rủi ro',
      side,
      0,
      equity,
      config,
      hasActivePosition,
      now,
      undefined,
      accountState,
      dataQuality,
      !scenarioHint || scenarioHint === 'auto_live',
      pendingOrdersMarginUsd,
    );
    return {
      approved: false,
      rejectionReason: risk.vetoReason ?? 'Dữ liệu nến không hợp lệ.',
      vetoCodes: risk.vetoCodes,
      riskEvaluation: risk,
      position: null,
      entryFeeUsd: 0,
      equityAfter: equity,
    };
  }

  const manualTf = config.tradingTimeframe ?? '15m';
  const price = lastCandle.close;
  const ind = extractIndicators(
    candles,
    fundingRate,
    scenarioHint,
    liveOrderbookImbalance,
    htfContext,
    now,
    spreadBps,
    realAggTradeCvdDelta,
    manualTf,
  );
  const regime = classifyMarketRegime(ind, price, scenarioHint);

  const macroSignal = evaluateMacroScout(price, ind, regime, now, manualTf);
  const quantSignal = evaluateQuantAnalyst(price, ind, now);
  const orderflowSignal = evaluateOrderflowRadar(price, ind, now);
  const liquiditySignal = evaluateLiquidityHunter(price, ind, now);
  const regimeSignal = evaluateRegimeSentinel(price, ind, regime, now);
  const baseSignals = {
    macro_scout: macroSignal,
    quant_analyst: quantSignal,
    orderflow_radar: orderflowSignal,
    liquidity_hunter: liquiditySignal,
    regime_sentinel: regimeSignal,
  };
  const consensus = computeConsensus(baseSignals, config);

  const plan = evaluateDirectionalManualPlan({
    side,
    orderType,
    limitPrice,
    price,
    candleTime: lastCandle.time,
    ind,
    regime,
    baseSignals,
    baseConsensusScore: consensus.score,
    equity,
    config,
    scenarioHint,
    accountState,
    dataQuality,
    hasActivePosition,
    slippageRate,
    pendingOrdersMarginUsd,
    now,
  });

  if (!plan.preview.approved) {
    return {
      approved: false,
      rejectionReason: plan.preview.vetoReason ?? 'Risk Guardian từ chối lệnh thủ công.',
      vetoCodes: plan.preview.vetoCodes,
      riskEvaluation: plan.risk,
      position: null,
      entryFeeUsd: 0,
      equityAfter: Number(equity.toFixed(2)),
    };
  }

  const notional = Number((plan.fillEntryPrice * plan.risk.positionSizeBtc).toFixed(2));
  const effLev =
    config.marketVenue === 'BINANCE_SPOT'
      ? 1
      : Math.max(1, plan.risk.assignedLeverage || config.maxLeverage);
  const marginUsd =
    plan.risk.marginRequiredUsd > 0
      ? plan.risk.marginRequiredUsd
      : Number((notional / effLev).toFixed(2));

  const position: Position = {
    id,
    side,
    entryPrice: plan.fillEntryPrice,
    currentPrice: plan.fillEntryPrice,
    stopLoss: plan.risk.stopLoss,
    initialStopLoss: plan.risk.stopLoss,
    takeProfit1: plan.risk.takeProfit1,
    takeProfit2: plan.risk.takeProfit2,
    liquidationPrice: plan.risk.liquidationPrice,
    marginUsedUsd: marginUsd,
    leverageUsed: effLev,
    sizeBtc: plan.risk.positionSizeBtc,
    remainingBtc: plan.risk.positionSizeBtc,
    notionalUsd: notional,
    tp1Hit: false,
    realizedPartialPnl: -plan.entryFee,
    realizedPartialGrossPnl: 0,
    feesPaidUsd: plan.entryFee,
    fundingPaidUsd: 0,
    slippagePaidUsd: plan.slippageUsd,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
    openedAt: now,
    openedCandleTime: plan.candleTime,
    consensusScore: plan.realScore,
    regime: plan.regime,
    executionMode: config.executionMode,
    venue: config.marketVenue,
  };

  return {
    approved: true,
    rejectionReason: null,
    vetoCodes: [],
    riskEvaluation: plan.risk,
    position,
    entryFeeUsd: plan.entryFee,
    equityAfter: plan.equityAfter,
  };
}

export function closePositionAtMarket(params: {
  position: Position;
  exitPrice: number;
  equity: number;
  closeRatio?: number;
  useBreakEvenAfterTp1?: boolean;
  exitReason?: ClosedTrade['exitReason'];
  slippageRate?: number;
  now?: number;
}): {
  nextPosition: Position | null;
  closedTrade: ClosedTrade | null;
  partialPnlUsd: number;
  equityAfter: number;
} {
  const {
    position,
    exitPrice,
    equity,
    closeRatio = 1,
    useBreakEvenAfterTp1 = true,
    exitReason = 'MANUAL_CLOSE',
    slippageRate = 0,
    now = Date.now(),
  } = params;

  const isLong = position.side === 'LONG';
  const closeBtcCandidate = Math.min(
    position.remainingBtc,
    Number((position.remainingBtc * closeRatio).toFixed(4)),
  );
  const remainBtcCandidate = Number(Math.max(0, position.remainingBtc - closeBtcCandidate).toFixed(4));
  const isPartial =
    closeRatio > 0 &&
    closeRatio < 1 &&
    !position.tp1Hit &&
    position.remainingBtc >= 0.0002 &&
    closeBtcCandidate > 0 &&
    remainBtcCandidate >= 0.0001;
  const slipImpact = exitPrice * slippageRate;
  const effectiveExit = isLong ? exitPrice - slipImpact : exitPrice + slipImpact;
  const priceDiff = isLong
    ? effectiveExit - position.entryPrice
    : position.entryPrice - effectiveExit;

  if (isPartial) {
    const closeBtc = closeBtcCandidate;
    const remainBtc = remainBtcCandidate;
    const exitFee = effectiveExit * closeBtc * TAKER_FEE_RATE;
    const exitSlip = slipImpact * closeBtc;
    const partialGross =
      (isLong ? exitPrice - position.entryPrice : position.entryPrice - exitPrice) * closeBtc;
    const partialPnl = priceDiff * closeBtc - exitFee;
    const updatedEquity = Number((equity + partialPnl).toFixed(2));
    const unrealized = priceDiff * remainBtc;

    let nextSl = position.stopLoss;
    if (useBreakEvenAfterTp1) {
      if (isLong) {
        const beSl = Number((position.entryPrice * 1.0008).toFixed(2));
        if (beSl > nextSl) nextSl = beSl;
      } else {
        const beSl = Number((position.entryPrice * 0.9992).toFixed(2));
        if (beSl < nextSl) nextSl = beSl;
      }
    }

    const nextMargin =
      position.remainingBtc > 0
        ? Number((position.marginUsedUsd * (remainBtc / position.remainingBtc)).toFixed(2))
        : 0;

    const nextPosition: Position = {
      ...position,
      currentPrice: Number(exitPrice.toFixed(2)),
      remainingBtc: remainBtc,
      marginUsedUsd: nextMargin,
      stopLoss: nextSl,
      tp1Hit: true,
      realizedPartialPnl: Number((position.realizedPartialPnl + partialPnl).toFixed(2)),
      realizedPartialGrossPnl: Number(
        ((position.realizedPartialGrossPnl ?? 0) + partialGross).toFixed(2),
      ),
      feesPaidUsd: Number((position.feesPaidUsd + exitFee).toFixed(2)),
      slippagePaidUsd: Number((position.slippagePaidUsd + exitSlip).toFixed(2)),
      unrealizedPnl: Number(unrealized.toFixed(2)),
      unrealizedPnlPct:
        position.notionalUsd > 0
          ? Number(
              (
                ((unrealized + position.realizedPartialPnl + partialPnl) / position.notionalUsd) *
                100
              ).toFixed(2),
            )
          : 0,
    };

    return {
      nextPosition,
      closedTrade: null,
      partialPnlUsd: Number(partialPnl.toFixed(2)),
      equityAfter: updatedEquity,
    };
  }

  const exitFee = effectiveExit * position.remainingBtc * TAKER_FEE_RATE;
  const exitSlip = slipImpact * position.remainingBtc;
  const remainPnl = priceDiff * position.remainingBtc - exitFee;
  const grossDiff = isLong
    ? exitPrice - position.entryPrice
    : position.entryPrice - exitPrice;
  const remainGross = grossDiff * position.remainingBtc;
  const partialGross =
    position.tp1Hit && position.remainingBtc < position.sizeBtc
      ? position.realizedPartialGrossPnl !== undefined
        ? position.realizedPartialGrossPnl
        : position.realizedPartialPnl + position.feesPaidUsd
      : 0;

  const updatedEquity = Number((equity + remainPnl).toFixed(2));
  const closedTrade = buildClosedTradeRecord({
    pos: position,
    exitPrice: effectiveExit,
    remainPnl,
    remainFee: exitFee,
    remainSlippage: exitSlip,
    fundingCostUsd: 0,
    grossPnlUsd: partialGross + remainGross,
    exitReason,
    closedAt: now,
  });

  return {
    nextPosition: null,
    closedTrade,
    partialPnlUsd: Number(remainPnl.toFixed(2)),
    equityAfter: updatedEquity,
  };
}

export function computePerformanceStats(
  initialCapital: number,
  currentEquity: number,
  trades: ClosedTrade[],
  equityHistory: number[],
  options?: {
    barEquitySeries?: number[];
    barIntervalMinutes?: number;
    exposureBars?: number;
    totalBars?: number;
  },
): PerformanceStats {
  const wins = trades.filter((t) => t.outcome === 'WIN').length;
  const losses = trades.filter((t) => t.outcome === 'LOSS').length;
  const breakevens = trades.filter((t) => t.outcome === 'BREAKEVEN').length;
  const totalTrades = trades.length;

  const winTrades = trades.filter((t) => t.pnlUsd > 0);
  const lossTrades = trades.filter((t) => t.pnlUsd < 0);

  const grossProfitUsd = winTrades.reduce((a, b) => a + b.pnlUsd, 0);
  const grossLossUsd = Math.abs(lossTrades.reduce((a, b) => a + b.pnlUsd, 0));
  const totalFeesUsd = trades.reduce((a, b) => a + (b.feesPaidUsd ?? 0), 0);
  const totalFundingUsd = trades.reduce((a, b) => a + (b.fundingPaidUsd ?? 0), 0);
  const totalSlippageUsd = trades.reduce((a, b) => a + (b.slippagePaidUsd ?? 0), 0);
  const totalTradedNotional = trades.reduce(
    (a, b) => a + Math.abs((b.sizeBtc ?? 0) * ((b.entryPrice ?? 0) + (b.exitPrice ?? 0))),
    0,
  );
  const turnoverRatio =
    initialCapital > 0 ? Number((totalTradedNotional / initialCapital).toFixed(2)) : 0;

  const decided = wins + losses;
  const winRatePct = decided > 0 ? Number(((wins / decided) * 100).toFixed(1)) : 0;
  const profitFactor =
    grossLossUsd > 0 ? Number((grossProfitUsd / grossLossUsd).toFixed(2)) : grossProfitUsd > 0 ? 4.5 : 0;
  const expectancyR =
    totalTrades > 0
      ? Number((trades.reduce((a, b) => a + b.rMultiple, 0) / totalTrades).toFixed(2))
      : 0;
  const expectancyUsd =
    totalTrades > 0
      ? Number((trades.reduce((a, b) => a + b.pnlUsd, 0) / totalTrades).toFixed(2))
      : 0;
  const avgWinUsd =
    winTrades.length > 0 ? Number((grossProfitUsd / winTrades.length).toFixed(2)) : 0;
  const avgLossUsd =
    lossTrades.length > 0 ? Number((grossLossUsd / lossTrades.length).toFixed(2)) : 0;
  const avgHoldMinutes =
    totalTrades > 0
      ? Number((trades.reduce((a, b) => a + (b.holdMinutes ?? 0), 0) / totalTrades).toFixed(1))
      : 0;

  const ddSeries =
    options?.barEquitySeries && options.barEquitySeries.length >= 2
      ? options.barEquitySeries
      : equityHistory;

  let peak = initialCapital;
  let maxDd = 0;
  let maxDdUsd = 0;
  let currentDdDuration = 0;
  let maxDdDuration = 0;
  for (const eq of ddSeries) {
    if (eq >= peak) {
      peak = eq;
      currentDdDuration = 0;
    } else {
      currentDdDuration += 1;
      if (currentDdDuration > maxDdDuration) maxDdDuration = currentDdDuration;
    }
    const ddUsd = Math.max(0, peak - eq);
    const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
    if (ddPct > maxDd) maxDd = ddPct;
    if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
  }

  const netProfitUsd = Number((currentEquity - initialCapital).toFixed(2));
  const totalPnlPct =
    initialCapital > 0 ? Number(((netProfitUsd / initialCapital) * 100).toFixed(2)) : 0;

  const barIntervalMinutes = Math.max(1, options?.barIntervalMinutes ?? 15);
  const totalBars = options?.totalBars ?? options?.barEquitySeries?.length ?? 0;
  const exposurePct =
    totalBars > 0 && options?.exposureBars !== undefined
      ? Number(((options.exposureBars / totalBars) * 100).toFixed(1))
      : 0;

  // Honest CAGR only annualized when sample covers >= 14 days to prevent micro-window explosion
  let years = 0;
  if (totalBars > 1) {
    years = (totalBars * barIntervalMinutes) / (365 * 24 * 60);
  } else if (trades.length >= 2) {
    const minOpen = Math.min(...trades.map((t) => t.openedAt));
    const maxClose = Math.max(...trades.map((t) => t.closedAt));
    years = Math.max(0, (maxClose - minOpen) / (365 * 24 * 60 * 60 * 1000));
  }

  let cagrPct = 0;
  if (years >= 14 / 365 && initialCapital > 0 && currentEquity > 0) {
    const rawCagr = (Math.pow(currentEquity / initialCapital, 1 / years) - 1) * 100;
    cagrPct = Number(Math.max(-99.9, Math.min(999.0, rawCagr)).toFixed(2));
  } else {
    cagrPct = totalPnlPct;
  }

  const calmarRatio =
    maxDd > 0 ? Number(((years >= 14 / 365 ? cagrPct : totalPnlPct) / maxDd).toFixed(2)) : 0;
  const recoveryFactor =
    maxDdUsd > 0
      ? Number((netProfitUsd / maxDdUsd).toFixed(2))
      : netProfitUsd > 0
        ? 4.5
        : 0;

  // Time-series annualized Sharpe & Sortino from per-bar mark-to-market equity returns
  let sharpeRatio = 0;
  let sortinoRatio = 0;
  const barSeries = options?.barEquitySeries;
  if (barSeries && barSeries.length >= 3) {
    const barReturns: number[] = [];
    for (let i = 1; i < barSeries.length; i++) {
      const prev = barSeries[i - 1];
      if (prev > 0) {
        barReturns.push((barSeries[i] - prev) / prev);
      }
    }
    if (barReturns.length >= 2) {
      const barsPerYear = (365 * 24 * 60) / barIntervalMinutes;
      const mean = barReturns.reduce((a, b) => a + b, 0) / barReturns.length;
      const variance =
        barReturns.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / barReturns.length;
      const std = Math.sqrt(variance);
      if (std > 1e-12) {
        sharpeRatio = Number(
          Math.max(-25, Math.min(25, (mean / std) * Math.sqrt(barsPerYear))).toFixed(2),
        );
      }
      const downsideSq = barReturns.map((r) => (r < 0 ? r * r : 0));
      const downsideDev = Math.sqrt(downsideSq.reduce((a, b) => a + b, 0) / barReturns.length);
      if (downsideDev > 1e-12) {
        sortinoRatio = Number(
          Math.max(-25, Math.min(25, (mean / downsideDev) * Math.sqrt(barsPerYear))).toFixed(2),
        );
      } else if (mean > 0) {
        sortinoRatio = 4.5;
      }
    }
  } else if (trades.length >= 2) {
    const returns = trades.map((t) => t.rMultiple);
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance = returns.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / returns.length;
    const std = Math.sqrt(variance);
    if (std > 1e-9) {
      sharpeRatio = Number(((mean / std) * Math.sqrt(12)).toFixed(2));
    }
    const downsideSq = returns.filter((r) => r < 0).map((r) => r * r);
    if (downsideSq.length > 0) {
      const downsideDev = Math.sqrt(downsideSq.reduce((a, b) => a + b, 0) / returns.length);
      sortinoRatio = downsideDev > 0 ? Number(((mean / downsideDev) * Math.sqrt(12)).toFixed(2)) : 0;
    } else if (mean > 0) {
      sortinoRatio = 4.5;
    }
  }

  return {
    equity: Number(currentEquity.toFixed(2)),
    grossProfitUsd: Number(grossProfitUsd.toFixed(2)),
    grossLossUsd: Number(grossLossUsd.toFixed(2)),
    netProfitUsd,
    totalPnlUsd: netProfitUsd,
    totalPnlPct,
    cagrPct,
    totalFeesUsd: Number(totalFeesUsd.toFixed(2)),
    totalFundingUsd: Number(totalFundingUsd.toFixed(2)),
    totalSlippageUsd: Number(totalSlippageUsd.toFixed(2)),
    totalTrades,
    wins,
    losses,
    breakevens,
    winRatePct,
    profitFactor,
    expectancyUsd,
    expectancyR,
    avgWinUsd,
    avgLossUsd,
    avgHoldMinutes,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    maxDrawdownDurationBars: maxDdDuration,
    calmarRatio,
    recoveryFactor,
    exposurePct,
    turnoverRatio,
    sharpeRatio,
    sharpeProxy: sharpeRatio,
    sortinoRatio,
  };
}
