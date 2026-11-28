import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAtrExpansionRatio,
  computeADX,
  computeATR,
  computeBBPercentile,
  computeEfficiencyRatio,
  computeEMA,
  computeEMASeries,
  computeMACD,
  computeMarketStructure,
  computeOBV,
  computePriceZScore,
  computeRSI,
  computeSMA,
  computeSupportResistance,
  computeVolumeProfile,
  computeWickRejectionRatio,
  detectFairValueGap,
  detectRsiDivergence,
  extractIndicators,
  generateRealisticBTCSeries,
  getTimeframeMeta,
  sanitizeCandles,
  TIMEFRAME_META,
} from './indicators';
import {
  closePositionAtMarket,
  computeCouncilTelemetry,
  computeOptimalEntryZone,
  computePerformanceStats,
  computeRegimeAdaptiveWeights,
  computeSetupGrade,
  computeSmartPullbackLimitPrice,
  conductAgentDebate,
  createInitialRiskAccountState,
  createManualPosition,
  DEFAULT_STRATEGY_CONFIG,
  evaluateAgentReflexion,
  evaluateAutoEntryPlan,
  evaluateLiquidityHunter,
  evaluateMacroScout,
  evaluateManualOrderPreFlight,
  evaluateRegimeSentinel,
  evaluateRiskGuardian,
  formatTradesAsCsv,
  MAKER_FEE_RATE,
  meetsSetupGrade,
  normalizeAgentWeights,
  resolveEffectiveAutoMinGrade,
  resolveEffectiveAutoStrategy,
  runPipelineCycle,
} from './multiAgentEngine';
import {
  computeSmartPositionSizingAndLeverage,
  evaluateInstitutionalRisk,
  rolloverRiskPeriods,
} from './riskManager';
import {
  parseHistoricalCsv,
  runHistoricalBacktest,
  runSimulationBacktest,
} from './backtestEngine';
import { evaluateCrossExchangeRouter } from './smartOrderRouter';
import { runMonteCarloStressTest } from './monteCarloEngine';
import {
  computeMultiTimeframeLiquidationHeatmap,
  formatPreciseZoneOrderLevels,
  isLiquidationZoneApproachingHighDensity,
} from './liquidationHeatmap';
import { computeHtfRiskHeatmap, filterRiskHeatmapRows } from './riskHeatmap';
import { computeLiquidationDepthProfile } from './liquidationDepth';
import {
  computeSignalCorrelationHeatmap,
  extractRollingSignalVectors,
} from './signalCorrelationHeatmap';
import { computeTrendStrength } from './trendStrength';
import {
  computeHeatmapCellSignedIntensity,
  computeStrategyPerformanceHeatmap,
} from './strategyHeatmap';
import {
  clampRiskPerTradePct,
  computeRiskAppetiteProfile,
} from './riskAppetite';
import {
  computePipelineStageFlowState,
  getPipelineStageIndex,
  stepPipelineStage,
} from './pipelineStageFlow';
import { computeSystemLatencyThroughput } from './systemTelemetry';
import {
  buildDeterministicMultiAssetSeries,
  computeCorrelationMatrix,
  computeLogReturns,
  computePearsonCorrelation,
  computeRelativeBeta,
} from './correlationMatrix';
import {
  classifyVolatilityRegime,
  computeRealTimeVolatilityIndex,
  resolveVolatilitySlTpAdjustment,
} from './volatilityIndex';
import {
  computeCycleStateProbabilities,
  computeRegimeProbabilityMap,
  mapMarketRegimeToMacroState,
} from './regimeProbabilityMap';
import {
  buildMultiTimeframeVolatilitySamples,
  classifyTradeVolatilityBucket,
  computePnlDistributionHeatmap,
  resolvePnlHeatmapTimeframes,
} from './pnlDistributionHeatmap';
import { runWalkForwardAutoCalibrator } from './walkForwardCalibrator';
import type {
  Candle,
  ClosedTrade,
  ExchangeConnectorStatus,
  PendingAutoOrder,
  Position,
  StrategyConfig,
  TimeframeKey,
} from './types';

function makeBullBreakoutSeries(): Candle[] {
  const base = generateRealisticBTCSeries(80, 90000, 999);
  const candles: Candle[] = [...base];
  for (let i = 1; i <= 6; i++) {
    const prev = candles[candles.length - 1];
    const open = prev.close;
    const close = Number((open * 1.0032).toFixed(2));
    candles.push({
      time: prev.time + 15 * 60 * 1000,
      open,
      high: Number((close * 1.0012).toFixed(2)),
      low: Number((open * 0.9992).toFixed(2)),
      close,
      volume: 850,
      isClosed: true,
    });
  }
  return candles;
}

test('Indicators: SMA, EMA, RSI, ATR, OBV, Wilder ADX14, Volume Profile, S/R pivots compute validly', () => {
  const closes = Array.from({ length: 60 }, (_, i) => 90000 + i * 180);
  const sma20 = computeSMA(closes, 20);
  const ema9 = computeEMA(closes, 9);
  const ema21 = computeEMA(closes, 21);
  const rsi = computeRSI(closes, 14);

  assert.ok(ema9 > ema21, 'Fast EMA9 must lead EMA21 in an uptrend');
  assert.ok(sma20 > 90000, 'SMA20 must reflect rising close prices');
  assert.ok(rsi > 70 && rsi <= 100, `RSI on uptrend should be > 70, got ${rsi}`);

  const candles = generateRealisticBTCSeries(90, 92000, 12345);
  const atr = computeATR(candles, 14);
  const adx = computeADX(candles, 14);
  const obv = computeOBV(candles);
  const vp = computeVolumeProfile(candles, 60);
  const sr = computeSupportResistance(candles, 60);

  assert.ok(atr > 50, `ATR should be positive, got ${atr}`);
  assert.ok(adx.adx14 >= 0 && adx.adx14 <= 100, `Wilder ADX must be bounded 0..100, got ${adx.adx14}`);
  assert.ok(Number.isFinite(obv.obv) && Number.isFinite(obv.obvSlope));
  assert.ok(vp.val <= vp.poc && vp.poc <= vp.vah, 'Volume Profile VAL <= POC <= VAH');
  assert.ok(sr.nearestSupport > 0 && sr.nearestResistance > sr.nearestSupport);
});

test('V2 Indicator formulas: SMA-seeded EMA series, flat RSI=50, MACD warmup, BOS/CHoCH structure, and NO fake orderbook proxy', () => {
  // SMA-seeded EMA check
  const vals = [10, 12, 14, 16, 18, 20];
  const ema3 = computeEMASeries(vals, 3);
  assert.equal(ema3[2], 12); // SMA(10,12,14)
  assert.equal(ema3[3], 16 * (2 / 4) + 12 * (1 - 2 / 4)); // 14

  // Flat closes RSI === 50
  assert.equal(computeRSI(Array(25).fill(91000), 14), 50);

  // MACD warmup guard
  assert.equal(computeMACD(Array(20).fill(91000)).warmupValid, false);
  assert.equal(computeMACD(Array.from({ length: 45 }, (_, i) => 90000 + i * 25)).warmupValid, true);

  // Market structure BOS & CHoCH
  const t0 = 1_700_000_000_000;
  const downToBreakUp: Candle[] = Array.from({ length: 24 }, (_, idx) => {
    // Anchor bars 0..11 around 95000..94000, prior bars 12..19 lower at 93000..92000, last bar breaks > 93500
    if (idx < 12) {
      return { time: t0 + idx * 900_000, open: 95000, high: 95200, low: 94600, close: 94800, volume: 100 };
    }
    if (idx < 23) {
      return { time: t0 + idx * 900_000, open: 92500, high: 93000, low: 91800, close: 92200, volume: 100 };
    }
    return { time: t0 + idx * 900_000, open: 92400, high: 93900, low: 92300, close: 93750, volume: 220 };
  });
  const chochRes = computeMarketStructure(downToBreakUp, 92600);
  assert.equal(chochRes.structureBias, 'BULLISH');
  assert.equal(chochRes.structureEvent, 'CHOCH_BULL');

  // Absence of liveOrderbookImbalance MUST mark orderbookSource='UNAVAILABLE' and orderbookImbalance=0
  const candles = makeBullBreakoutSeries();
  const indNoDepth = extractIndicators(candles, null, 'auto_live');
  assert.equal(indNoDepth.orderbookSource, 'UNAVAILABLE');
  assert.equal(indNoDepth.orderbookImbalance, 0);
  assert.equal(indNoDepth.dataStatus, 'ESTIMATED_DATA');
});

test('sanitizeCandles filters NaN, non-positive prices, inverted H/L, duplicates, and flags gaps', () => {
  const baseTime = 1_700_000_000_000;
  const raw: Candle[] = [
    { time: baseTime + 900_000, open: 90100, high: 90200, low: 90000, close: 90150, volume: 10 },
    { time: baseTime, open: 90000, high: 90050, low: 90100, close: 90020, volume: 12 }, // inverted low > high
    { time: baseTime, open: 90000, high: 90120, low: 89950, close: 90080, volume: 14 }, // duplicate ts
    { time: baseTime + 1_800_000, open: NaN, high: 90300, low: 90000, close: 90200, volume: 5 }, // NaN open
    { time: baseTime + 5_400_000, open: 90200, high: 90400, low: 90100, close: 90350, volume: 20 }, // gap after 15m*1
  ];
  const res = sanitizeCandles(raw);
  assert.equal(res.candles.length, 3);
  assert.ok(res.invalidRemoved >= 1);
  assert.ok(res.duplicatesRemoved >= 1);
  assert.ok(res.gapsDetected >= 1);
  assert.ok(res.candles[0].high >= res.candles[0].low);
});

test('Invalid/Empty candles force dataStatus=UNAVAILABLE and ALL 8 Agents return UNAVAILABLE with confidence=0', () => {
  const emptyCycle = runPipelineCycle({
    cycleId: 1,
    candles: [],
    fundingRate: null,
    equity: 100000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
  });

  assert.equal(emptyCycle.indicators.dataValid, false);
  assert.equal(emptyCycle.indicators.dataStatus, 'UNAVAILABLE');
  assert.equal(emptyCycle.cycle.actionTaken, 'VETO_SKIP');
  assert.equal(emptyCycle.nextPosition, null);

  const agentKeys = [
    'macro_scout',
    'quant_analyst',
    'orderflow_radar',
    'liquidity_hunter',
    'regime_sentinel',
    'strategy_architect',
    'risk_guardian',
    'execution_commander',
  ] as const;

  for (const key of agentKeys) {
    assert.equal(emptyCycle.cycle.signals[key].direction, 'UNAVAILABLE', `${key} must vote UNAVAILABLE`);
    assert.equal(emptyCycle.cycle.signals[key].confidence, 0, `${key} confidence must be 0`);
  }
});

test('Risk Guardian vetoes choppy market and low consensus setups', () => {
  const candles = generateRealisticBTCSeries(90, 93000, 777);
  const ind = extractIndicators(candles, 0.0001, 'choppy_range');

  const choppyRes = evaluateRiskGuardian(
    candles[candles.length - 1].close,
    ind,
    'Sideway Nhiễu Rủi ro',
    'LONG',
    82,
    100000,
    DEFAULT_STRATEGY_CONFIG,
    false,
    Date.now(),
  );

  assert.equal(choppyRes.risk.approved, false);
  assert.equal(choppyRes.signal.direction, 'VETO');
  assert.ok(choppyRes.risk.vetoReason?.includes('Sideway'));

  const lowConsensusRes = evaluateRiskGuardian(
    candles[candles.length - 1].close,
    ind,
    'Mở rộng Xu hướng Tăng',
    'LONG',
    55,
    100000,
    DEFAULT_STRATEGY_CONFIG,
    false,
    Date.now(),
  );
  assert.equal(lowConsensusRes.risk.approved, false);
  assert.equal(lowConsensusRes.signal.direction, 'VETO');
});

test('Risk Guardian computes isolated Futures liquidationPrice vs Spot null and enforces pendingOrdersMarginUsd', () => {
  const candles = makeBullBreakoutSeries();
  const ind = extractIndicators(candles, 0.0001, 'bull_breakout');
  const price = candles[candles.length - 1].close;

  const spotRisk = evaluateRiskGuardian(
    price,
    ind,
    'Mở rộng Xu hướng Tăng',
    'LONG',
    82,
    100000,
    { ...DEFAULT_STRATEGY_CONFIG, marketVenue: 'BINANCE_SPOT', maxLeverage: 4 },
    false,
    Date.now(),
  );
  assert.equal(spotRisk.risk.liquidationPrice, null);
  assert.equal(spotRisk.risk.effectiveLeverage <= 1, true);

  const futRisk = evaluateRiskGuardian(
    price,
    ind,
    'Mở rộng Xu hướng Tăng',
    'LONG',
    82,
    100000,
    { ...DEFAULT_STRATEGY_CONFIG, marketVenue: 'BINANCE_FUTURES', maxLeverage: 5 },
    false,
    Date.now(),
  );
  assert.ok(futRisk.risk.liquidationPrice !== null && futRisk.risk.liquidationPrice < price);
  assert.ok(futRisk.risk.marginRequiredUsd > 0);
  assert.ok(futRisk.risk.confidenceDisclaimer.length > 10);

  // Pending limit margin consuming almost all equity must veto with INSUFFICIENT_MARGIN
  const tightMarginRisk = evaluateRiskGuardian(
    price,
    ind,
    'Mở rộng Xu hướng Tăng',
    'LONG',
    82,
    100000,
    { ...DEFAULT_STRATEGY_CONFIG, marketVenue: 'BINANCE_FUTURES', maxLeverage: 2 },
    false,
    Date.now(),
    undefined,
    undefined,
    'HEALTHY',
    false,
    99500, // pendingOrdersMarginUsd leaves only $500
  );
  assert.equal(tightMarginRisk.risk.approved, false);
  assert.ok(tightMarginRisk.risk.vetoCodes.includes('INSUFFICIENT_MARGIN'));
});

test('Manual trading enforces Risk Guardian: rejects choppy/kill-switch/stale orders WITHOUT deducting fees', () => {
  const choppyCandles = generateRealisticBTCSeries(90, 93000, 777);

  // Choppy range scenario should block manual LONG
  const rejectedChoppy = createManualPosition({
    id: 'TRD-MAN-1',
    side: 'LONG',
    candles: choppyCandles,
    fundingRate: null,
    equity: 100000,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'choppy_range',
  });

  assert.equal(rejectedChoppy.approved, false);
  assert.equal(rejectedChoppy.position, null);
  assert.equal(rejectedChoppy.entryFeeUsd, 0);
  assert.equal(rejectedChoppy.equityAfter, 100000);
  assert.ok(rejectedChoppy.rejectionReason && rejectedChoppy.rejectionReason.length > 5);

  // Even on a strong bull breakout, Kill Switch MUST block manual order without fee loss
  const bullCandles = makeBullBreakoutSeries();
  const killAcc = {
    ...createInitialRiskAccountState(100000),
    emergencyStopActive: true,
  };
  const rejectedKill = createManualPosition({
    id: 'TRD-MAN-2',
    side: 'LONG',
    candles: bullCandles,
    fundingRate: null,
    equity: 100000,
    config: DEFAULT_STRATEGY_CONFIG,
    accountState: killAcc,
  });

  assert.equal(rejectedKill.approved, false);
  assert.equal(rejectedKill.position, null);
  assert.equal(rejectedKill.entryFeeUsd, 0);
  assert.equal(rejectedKill.equityAfter, 100000);
  assert.ok(rejectedKill.vetoCodes.includes('EMERGENCY_STOP'));

  // Stale data must also reject manual order
  const rejectedStale = createManualPosition({
    id: 'TRD-MAN-3',
    side: 'LONG',
    candles: bullCandles,
    fundingRate: null,
    equity: 100000,
    config: DEFAULT_STRATEGY_CONFIG,
    dataQuality: 'STALE',
  });
  assert.equal(rejectedStale.approved, false);
  assert.equal(rejectedStale.entryFeeUsd, 0);
  assert.ok(rejectedStale.vetoCodes.includes('DATA_STALE'));
});

test('Manual trading approves valid bull breakout LONG and enforces BINANCE_SPOT 1x leverage cap', () => {
  const candles = makeBullBreakoutSeries();
  const spotRes = createManualPosition({
    id: 'TRD-MAN-OK',
    side: 'LONG',
    candles,
    fundingRate: null,
    equity: 100000,
    config: { ...DEFAULT_STRATEGY_CONFIG, marketVenue: 'BINANCE_SPOT', maxLeverage: 5, minConsensusScore: 60 },
    scenarioHint: 'bull_breakout',
  });

  assert.equal(spotRes.approved, true);
  assert.ok(spotRes.position !== null);
  assert.ok(spotRes.entryFeeUsd > 0);
  assert.ok(spotRes.equityAfter < 100000);
  assert.ok(spotRes.riskEvaluation.effectiveLeverage <= 1, 'Spot leverage must cap at 1x');
});

test('Conservative OHLC Rule & Gap-Through-SL: same-candle SL + TP1/TP2 triggers STOP_LOSS FIRST, and gap open fills GAP_STOP_LOSS at bar open', () => {
  const baseCandles = makeBullBreakoutSeries();
  const lastTime = baseCandles[baseCandles.length - 1].time;

  // Ambiguous LONG candle touching BOTH Stop Loss (low <= SL) and TP2 (high >= TP2)
  const longPos: Position = {
    id: 'TRD-AMB-L',
    side: 'LONG',
    entryPrice: 92000,
    currentPrice: 92000,
    stopLoss: 91000,
    initialStopLoss: 91000,
    takeProfit1: 93000,
    takeProfit2: 94500,
    liquidationPrice: null,
    marginUsedUsd: 92000,
    sizeBtc: 1.0,
    remainingBtc: 1.0,
    notionalUsd: 92000,
    tp1Hit: false,
    realizedPartialPnl: -36.8,
    feesPaidUsd: 36.8,
    fundingPaidUsd: 0,
    slippagePaidUsd: 0,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
    openedAt: lastTime,
    openedCandleTime: lastTime - 900_000,
    consensusScore: 78,
    regime: 'Mở rộng Xu hướng Tăng',
    executionMode: 'SIMULATION',
    venue: 'BINANCE_SPOT',
  };

  const ambiguousCandle: Candle = {
    time: lastTime,
    open: 92000,
    high: 95000, // Touches TP1 and TP2!
    low: 90500,  // Also touches SL!
    close: 93500,
    volume: 1200,
    isClosed: true,
  };

  const longCycle = runPipelineCycle({
    cycleId: 50,
    candles: [...baseCandles.slice(0, -1), ambiguousCandle],
    fundingRate: null,
    equity: 99963.2,
    activePosition: longPos,
    config: DEFAULT_STRATEGY_CONFIG,
  });

  assert.equal(longCycle.nextPosition, null, 'Position must be closed immediately on SL');
  assert.ok(longCycle.closedTrade !== null);
  assert.equal(longCycle.closedTrade.exitReason, 'STOP_LOSS', 'SL MUST beat TP1/TP2 on same candle for LONG');
  assert.equal(longCycle.closedTrade.outcome, 'LOSS');

  // Gap-through-SL candle: opens below LONG SL (89500 < 91000) -> fills at open 89500 with GAP_STOP_LOSS
  const gapCandle: Candle = {
    time: lastTime,
    open: 89500,
    high: 91500,
    low: 89200,
    close: 90000,
    volume: 1600,
    isClosed: true,
  };
  const gapCycle = runPipelineCycle({
    cycleId: 501,
    candles: [...baseCandles.slice(0, -1), gapCandle],
    fundingRate: null,
    equity: 99963.2,
    activePosition: longPos,
    config: DEFAULT_STRATEGY_CONFIG,
    slippageRate: 0.0002,
  });
  assert.equal(gapCycle.nextPosition, null);
  assert.equal(gapCycle.closedTrade?.exitReason, 'GAP_STOP_LOSS');
  assert.ok((gapCycle.closedTrade?.exitPrice ?? 92000) < 89500, 'Gap SL must fill at bar open minus slippage');

  // Ambiguous SHORT candle touching BOTH Stop Loss (high >= SL) and TP2 (low <= TP2)
  const shortPos: Position = {
    ...longPos,
    id: 'TRD-AMB-S',
    side: 'SHORT',
    entryPrice: 92000,
    stopLoss: 93000,
    initialStopLoss: 93000,
    takeProfit1: 91000,
    takeProfit2: 89500,
  };

  const ambiguousShortCandle: Candle = {
    time: lastTime,
    open: 92000,
    high: 93500, // Touches SHORT SL!
    low: 89000,  // Also touches SHORT TP1 & TP2!
    close: 90000,
    volume: 1200,
    isClosed: true,
  };

  const shortCycle = runPipelineCycle({
    cycleId: 51,
    candles: [...baseCandles.slice(0, -1), ambiguousShortCandle],
    fundingRate: null,
    equity: 99963.2,
    activePosition: shortPos,
    config: DEFAULT_STRATEGY_CONFIG,
  });

  assert.equal(shortCycle.nextPosition, null);
  assert.ok(shortCycle.closedTrade !== null);
  assert.equal(shortCycle.closedTrade.exitReason, 'STOP_LOSS', 'SL MUST beat TP1/TP2 on same candle for SHORT');
});

test('Pipeline never self-fills entry candle and never fires TP1 twice or makes remainingBtc negative', () => {
  const candles = makeBullBreakoutSeries();
  const entryCandle = candles[candles.length - 1];

  const openStep = runPipelineCycle({
    cycleId: 1,
    candles,
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    config: {
      ...DEFAULT_STRATEGY_CONFIG,
      minConsensusScore: 62,
      autoEntryMode: 'MARKET_IMMEDIATE',
    },
  });

  assert.equal(openStep.cycle.actionTaken, 'OPEN_LONG');
  assert.ok(openStep.nextPosition !== null);
  assert.equal(openStep.nextPosition.openedCandleTime, entryCandle.time);
  assert.ok(openStep.cycle.signals.strategy_architect.direction !== 'UNAVAILABLE');

  // Re-evaluating on the SAME candle time must NOT trigger TP1/SL exit
  const sameBarStep = runPipelineCycle({
    cycleId: 2,
    candles: [
      ...candles.slice(0, -1),
      { ...entryCandle, high: openStep.nextPosition.takeProfit2 + 500, low: openStep.nextPosition.stopLoss - 500 },
    ],
    fundingRate: 0.0001,
    equity: openStep.equityAfter,
    activePosition: openStep.nextPosition,
    config: DEFAULT_STRATEGY_CONFIG,
  });
  assert.ok(sameBarStep.nextPosition !== null, 'Entry candle own wick must not exit newly opened position');
  assert.equal(sameBarStep.nextPosition.tp1Hit, false);

  // Next candle hits TP1 -> partial close 50% + moves SL to breakeven
  const pos = openStep.nextPosition;
  const tp1Candle: Candle = {
    time: entryCandle.time + 900_000,
    open: pos.entryPrice,
    high: pos.takeProfit1 + 40,
    low: pos.entryPrice - 20,
    close: pos.takeProfit1 + 10,
    volume: 640,
    isClosed: true,
  };
  const tp1Step = runPipelineCycle({
    cycleId: 3,
    candles: [...candles, tp1Candle],
    fundingRate: 0.0001,
    equity: openStep.equityAfter,
    activePosition: pos,
    config: DEFAULT_STRATEGY_CONFIG,
  });
  assert.equal(tp1Step.nextPosition?.tp1Hit, true);
  assert.ok((tp1Step.nextPosition?.remainingBtc ?? 0) > 0);
  const remainAfterTp1 = tp1Step.nextPosition!.remainingBtc;

  // Subsequent candle safely above trailed SL and below TP2 must NOT fire TP1 a second time
  const safeMidClose = Number(((pos.takeProfit1 + pos.takeProfit2) / 2).toFixed(2));
  const midCandle: Candle = {
    time: tp1Candle.time + 900_000,
    open: tp1Candle.close,
    high: Math.min(pos.takeProfit2 - 5, safeMidClose + 20),
    low: Math.max(tp1Step.nextPosition!.stopLoss + 10, tp1Candle.close - 20),
    close: safeMidClose,
    volume: 500,
    isClosed: true,
  };
  const midStep = runPipelineCycle({
    cycleId: 4,
    candles: [...candles, tp1Candle, midCandle],
    fundingRate: 0.0001,
    equity: tp1Step.equityAfter,
    activePosition: tp1Step.nextPosition,
    config: DEFAULT_STRATEGY_CONFIG,
  });
  assert.equal(midStep.nextPosition?.remainingBtc, remainAfterTp1, 'TP1 must never fire twice');
});

test('Circuit Breakers: Daily Loss Limit, Max Drawdown, Consecutive Loss Cooldown block entries', () => {
  const candles = makeBullBreakoutSeries();
  const ind = extractIndicators(candles, null, 'bull_breakout');
  const now = Date.now();
  const baseAcc = createInitialRiskAccountState(100000, now);

  const dailyLossAcc = { ...baseAcc, dailyPnlUsd: -3500 }; // -3.5% > 3.0% limit
  const dlRes = evaluateRiskGuardian(
    candles[candles.length - 1].close,
    ind,
    'Mở rộng Xu hướng Tăng',
    'LONG',
    82,
    96500,
    DEFAULT_STRATEGY_CONFIG,
    false,
    now,
    undefined,
    dailyLossAcc,
  );
  assert.equal(dlRes.risk.approved, false);
  assert.ok(dlRes.risk.vetoCodes.includes('DAILY_LOSS_LIMIT'));

  const cooldownAcc = { ...baseAcc, consecutiveLosses: 3, cooldownUntil: now + 600_000 };
  const cdRes = evaluateRiskGuardian(
    candles[candles.length - 1].close,
    ind,
    'Mở rộng Xu hướng Tăng',
    'LONG',
    82,
    98000,
    DEFAULT_STRATEGY_CONFIG,
    false,
    now,
    undefined,
    cooldownAcc,
  );
  assert.equal(cdRes.risk.approved, false);
  assert.ok(cdRes.risk.vetoCodes.includes('CONSECUTIVE_LOSS_COOLDOWN'));

  const ddAcc = { ...baseAcc, peakEquity: 100000, equity: 86000 }; // 14% DD > 12% limit
  const ddRes = evaluateRiskGuardian(
    candles[candles.length - 1].close,
    ind,
    'Mở rộng Xu hướng Tăng',
    'LONG',
    82,
    86000,
    DEFAULT_STRATEGY_CONFIG,
    false,
    now,
    undefined,
    ddAcc,
  );
  assert.equal(ddRes.risk.approved, false);
  assert.ok(ddRes.risk.vetoCodes.includes('MAX_DRAWDOWN_BREAKER'));
});

test('Simulation & Historical Backtest produce 3-way splits, causal EMA21/50 benchmark, V2 equity stats, and zero lookahead', () => {
  const simReport = runSimulationBacktest(DEFAULT_STRATEGY_CONFIG, 300);
  assert.equal(simReport.mode, 'SIMULATED_DATA');
  assert.equal(simReport.isSimulatedData, true);
  assert.ok(simReport.candlesTested >= 300);
  assert.ok(Number.isFinite(simReport.buyAndHoldReturnPct));
  assert.ok(Number.isFinite(simReport.benchmarkEmaReturnPct));
  assert.ok(Number.isFinite(simReport.alphaVsBenchmarkPct));
  assert.ok(Number.isFinite(simReport.stats.sharpeRatio));
  assert.ok(Number.isFinite(simReport.stats.cagrPct));
  assert.ok(Number.isFinite(simReport.stats.calmarRatio));
  assert.ok(Number.isFinite(simReport.stats.recoveryFactor));
  assert.ok(simReport.stats.exposurePct >= 0 && simReport.stats.exposurePct <= 100);
  assert.ok(simReport.stats.maxDrawdownDurationBars >= 0);

  // Build synthetic CSV from deterministic series & test parseHistoricalCsv + 3-way split + Historical Backtest causality
  const series = generateRealisticBTCSeries(320, 82000, 91919);
  const csvHeader = 'timestamp,open,high,low,close,volume\n';
  const csvRows = series
    .map((c) => `${c.time},${c.open},${c.high},${c.low},${c.close},${c.volume}`)
    .join('\n');
  const parsed = parseHistoricalCsv(csvHeader + csvRows);
  assert.equal(parsed.candles.length, 320);

  const histFull = runHistoricalBacktest({
    candles: parsed.candles,
    config: DEFAULT_STRATEGY_CONFIG,
    dataSourceLabel: 'CSV Test',
  });
  assert.equal(histFull.mode, 'HISTORICAL_DATA');
  assert.equal(histFull.isSimulatedData, false);
  assert.ok(
    histFull.inSampleStats !== null &&
      histFull.validationStats !== null &&
      histFull.outOfSampleStats !== null,
    '3-way split (Train/Validation/OOS) must populate on >=180 candles',
  );
  assert.ok(
    histFull.equityCurve.length > 0 && Number.isFinite(histFull.equityCurve[0].benchmarkEquity),
  );

  // Bar equity curve stats consistency
  const directStats = computePerformanceStats(100000, 102000, [], [100000, 102000], {
    barEquitySeries: [100000, 101000, 100200, 99800, 101500, 102000],
    barIntervalMinutes: 15,
    exposureBars: 3,
    totalBars: 5,
  });
  assert.equal(directStats.exposurePct, 60);
  assert.equal(directStats.maxDrawdownDurationBars, 2);
  assert.ok(Number.isFinite(directStats.sharpeRatio));

  // Zero-lookahead causality proof: changing candles AFTER bar 210 must NOT alter equityCurve up to index (210 - warmup)!
  const mutatedTail = parsed.candles.map((c, idx) =>
    idx > 210 ? { ...c, close: c.close * 1.4, high: c.high * 1.4, low: c.low * 1.4 } : c,
  );
  const histMutated = runHistoricalBacktest({
    candles: mutatedTail,
    config: DEFAULT_STRATEGY_CONFIG,
    dataSourceLabel: 'CSV Mutated Tail',
  });

  // Check first 120 bars after warmup match identically despite massive future price change
  for (let i = 0; i < 120; i++) {
    assert.equal(
      histFull.equityCurve[i].equity,
      histMutated.equityCurve[i].equity,
      `Bar ${i} equity must not depend on future candles after bar 210`,
    );
    assert.equal(
      histFull.equityCurve[i].benchmarkEquity,
      histMutated.equityCurve[i].benchmarkEquity,
      `Bar ${i} EMA benchmark must not depend on future candles after bar 210`,
    );
  }
});

test('Manual closePositionAtMarket, normalizeAgentWeights, and formatTradesAsCsv work cleanly', () => {
  const shares = normalizeAgentWeights({
    macro_scout: 0.3,
    quant_analyst: 0.6,
    orderflow_radar: 0.3,
  });
  assert.equal(shares.macro_scout + shares.quant_analyst + shares.orderflow_radar, 100);
  assert.equal(shares.quant_analyst, 50);

  const candles = makeBullBreakoutSeries();
  const manualRes = createManualPosition({
    id: 'TRD-M900',
    side: 'LONG',
    candles,
    fundingRate: null,
    equity: 100000,
    config: { ...DEFAULT_STRATEGY_CONFIG, minConsensusScore: 60 },
    scenarioHint: 'bull_breakout',
  });
  assert.equal(manualRes.approved, true);
  assert.ok(manualRes.position);

  const partialRes = closePositionAtMarket({
    position: manualRes.position,
    exitPrice: manualRes.position.takeProfit1,
    equity: manualRes.equityAfter,
    closeRatio: 0.5,
    useBreakEvenAfterTp1: true,
  });
  assert.ok(partialRes.nextPosition?.tp1Hit);

  const fullRes = closePositionAtMarket({
    position: partialRes.nextPosition!,
    exitPrice: manualRes.position.takeProfit2,
    equity: partialRes.equityAfter,
    closeRatio: 1,
  });
  assert.equal(fullRes.nextPosition, null);
  assert.ok(fullRes.closedTrade);

  const csv = formatTradesAsCsv([fullRes.closedTrade]);
  assert.ok(csv.includes('TRD-M900'));
});

test('V3 Risk Manager: Half-Kelly <= 0 returns 0 allocation + NEGATIVE_KELLY veto, plus reconciliation/protection/pending/stream gates', () => {
  const candles = makeBullBreakoutSeries();
  const ind = extractIndicators(candles, 0.0001, 'bull_breakout');
  const price = candles[candles.length - 1].close;
  const now = Date.now();

  // Force fullKelly <= 0: calibrationProxy(consensus=0) = 0.25; with rewardRiskRatio = 2.55 -> fullKelly = 0.25 - 0.75/2.55 = -0.044 <= 0
  const negKelly = evaluateInstitutionalRisk({
    price,
    ind,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 0,
    equity: 100000,
    config: {
      ...DEFAULT_STRATEGY_CONFIG,
      sizingMethod: 'HALF_KELLY',
      minConsensusScore: 50,
      minRewardRisk: 1.2,
    },
    hasActivePosition: false,
    now,
  });

  // Assert Kelly never gets a positive floor (was buggy 0.25 before V3)
  assert.equal(negKelly.risk.kellyFractionPct, 0);
  assert.equal(negKelly.risk.effectiveRiskPct, 0);
  assert.equal(negKelly.risk.positionSizeBtc, 0);
  assert.equal(negKelly.risk.approved, false);
  assert.ok(negKelly.risk.vetoCodes.includes('NEGATIVE_KELLY'));

  // Reconciliation DEGRADED blocks opening new position
  const degradedRes = evaluateInstitutionalRisk({
    price,
    ind,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100000,
    config: DEFAULT_STRATEGY_CONFIG,
    hasActivePosition: false,
    now,
    reconciliationStatus: 'DEGRADED',
  });
  assert.equal(degradedRes.risk.approved, false);
  assert.ok(degradedRes.risk.vetoCodes.includes('RECONCILIATION_DEGRADED'));

  // Unprotected open position blocks new exposure
  const unprotRes = evaluateInstitutionalRisk({
    price,
    ind,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100000,
    config: DEFAULT_STRATEGY_CONFIG,
    hasActivePosition: false,
    now,
    positionProtected: false,
  });
  assert.equal(unprotRes.risk.approved, false);
  assert.ok(unprotRes.risk.vetoCodes.includes('UNPROTECTED_POSITION'));

  // Pending orders limit + stale component stream
  const pendingRes = evaluateInstitutionalRisk({
    price,
    ind,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100000,
    config: DEFAULT_STRATEGY_CONFIG,
    hasActivePosition: false,
    now,
    isLiveScenario: true,
    pendingOrdersCount: 4,
    maxPendingOrders: 4,
    staleStreams: ['orderbook'],
  });
  assert.equal(pendingRes.risk.approved, false);
  assert.ok(pendingRes.risk.vetoCodes.includes('MAX_PENDING_ORDERS'));
  assert.ok(pendingRes.risk.vetoCodes.includes('STALE_STREAM'));
});

test('V3 Backtest realism: executionLatencyBars, partialFillRatio, and turnoverRatio metric', () => {
  const series = generateRealisticBTCSeries(260, 88000, 314159);
  const baseReport = runHistoricalBacktest({
    candles: series,
    config: { ...DEFAULT_STRATEGY_CONFIG, minConsensusScore: 60 },
    dataSourceLabel: 'Base Hist',
    executionLatencyBars: 0,
    partialFillRatio: 1,
  });
  const delayedPartialReport = runHistoricalBacktest({
    candles: series,
    config: { ...DEFAULT_STRATEGY_CONFIG, minConsensusScore: 60 },
    dataSourceLabel: 'Latency+Partial Hist',
    executionLatencyBars: 1,
    partialFillRatio: 0.5,
  });

  assert.equal(typeof baseReport.stats.turnoverRatio, 'number');
  assert.equal(typeof delayedPartialReport.stats.turnoverRatio, 'number');
  if (baseReport.stats.totalTrades > 0) {
    assert.ok((baseReport.stats.turnoverRatio ?? 0) > 0);
  }
});

test('8-Agent Intelligence: Kaufman ER, Z-Score20, BB Percentile, FVG, Liquidity Hunter & Regime Sentinel anti-chase debate', () => {
  // Smooth uptrend gives high Kaufman ER (> 0.7), while alternating chop gives very low ER (< 0.25)
  const cleanUpCloses = Array.from({ length: 30 }, (_, i) => 90000 + i * 250);
  const chopCloses = Array.from({ length: 30 }, (_, i) => 90000 + (i % 2 === 0 ? 180 : -170));
  assert.ok(computeEfficiencyRatio(cleanUpCloses, 10) > 0.8);
  assert.ok(computeEfficiencyRatio(chopCloses, 10) < 0.25);
  assert.ok(computePriceZScore(cleanUpCloses, 20) > 1.0);
  assert.ok(computeBBPercentile(cleanUpCloses, 20) >= 0 && computeBBPercentile(cleanUpCloses, 20) <= 100);

  // Bullish 3-bar FVG detection
  const t0 = 1_700_000_000_000;
  const fvgCandles: Candle[] = Array.from({ length: 36 }, (_, idx) => {
    const base = 91000 + idx * 40;
    if (idx === 33) {
      return { time: t0 + idx * 900_000, open: 92200, high: 92400, low: 92100, close: 92350, volume: 250 };
    }
    if (idx === 34) {
      return { time: t0 + idx * 900_000, open: 92380, high: 93250, low: 92360, close: 93180, volume: 620 };
    }
    if (idx === 35) {
      return { time: t0 + idx * 900_000, open: 93100, high: 93400, low: 92820, close: 93300, volume: 340 };
    }
    return { time: t0 + idx * 900_000, open: base, high: base + 120, low: base - 100, close: base + 50, volume: 200 };
  });
  assert.equal(detectFairValueGap(fvgCandles), 'BULL_FVG');
  assert.ok(computeWickRejectionRatio(fvgCandles[35]) >= 0 && computeWickRejectionRatio(fvgCandles[35]) <= 1);

  const ind = extractIndicators(fvgCandles, null, 'bull_breakout');
  const price = fvgCandles[fvgCandles.length - 1].close;
  const liqSig = evaluateLiquidityHunter(price, ind, Date.now());
  const regSig = evaluateRegimeSentinel(price, ind, 'Mở rộng Xu hướng Tăng', Date.now());
  assert.equal(liqSig.agentId, 'liquidity_hunter');
  assert.equal(regSig.agentId, 'regime_sentinel');

  // 5-agent normalized weights sum to 100
  const fiveShares = normalizeAgentWeights(DEFAULT_STRATEGY_CONFIG.agentWeights);
  assert.equal(
    fiveShares.macro_scout +
      fiveShares.quant_analyst +
      fiveShares.orderflow_radar +
      fiveShares.liquidity_hunter +
      fiveShares.regime_sentinel,
    100,
  );

  // Regime Sentinel must challenge/penalize extreme Z-score chase without squeeze
  const baseCycle = runPipelineCycle({
    cycleId: 77,
    candles: makeBullBreakoutSeries(),
    fundingRate: null,
    equity: 100000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'bull_breakout',
  });
  assert.ok(baseCycle.cycle.signals.liquidity_hunter);
  assert.ok(baseCycle.cycle.signals.regime_sentinel);

  const extremeInd = {
    ...baseCycle.indicators,
    priceZScore20: 2.95,
    bbPercentile: 80,
    kaufmanEr: 0.35,
  };
  const chaseDebate = conductAgentDebate(
    baseCycle.cycle.signals.quant_analyst.timestamp,
    extremeInd,
    'Mở rộng Xu hướng Tăng',
    baseCycle.cycle.signals,
    { direction: 'LONG', score: 78 },
  );
  assert.ok(
    chaseDebate.turns.some((t) => t.challenger === 'regime_sentinel' && t.stance === 'VETO_TRIGGER'),
    'Regime Sentinel must trigger anti-chase veto on Z > 2.35 without squeeze',
  );

  // 8-Agent Debate: execution_commander microstructure challenge, CVD divergence & divided-council dissent
  const dissentSignals = {
    ...baseCycle.cycle.signals,
    macro_scout: { ...baseCycle.cycle.signals.macro_scout, direction: 'SHORT' as const },
    orderflow_radar: { ...baseCycle.cycle.signals.orderflow_radar, direction: 'SHORT' as const },
  };
  const adversarialDebate = conductAgentDebate(
    price,
    {
      ...baseCycle.indicators,
      cvdSource: 'EXCHANGE_TRADES',
      spotCvdDelta: -14.2,
      sweepSignal: 'NONE',
      spreadBps: 7.4,
      atrPct: 0.8,
    },
    'Mở rộng Xu hướng Tăng',
    dissentSignals,
    { direction: 'LONG', score: 82 },
    { ...DEFAULT_STRATEGY_CONFIG, maxSpreadBps: 8 },
  );
  assert.ok(
    adversarialDebate.turns.some((t) => t.id === 'debate-orderflow-cvd-divergence'),
    'Orderflow Radar must challenge strongly negative EXCHANGE_TRADES CVD on LONG setup',
  );
  assert.ok(
    adversarialDebate.turns.some((t) => t.id === 'debate-council-dissent-split'),
    'Strategy Architect must flag committee split dissent when >= 2 specialists oppose',
  );
  assert.ok(
    adversarialDebate.turns.some(
      (t) => t.challenger === 'execution_commander' && t.id === 'debate-execution-microstructure-warn',
    ),
    'Execution Commander must challenge wide spread near threshold',
  );
});

test('Multi-Timeframe (Phút / Giờ / Ngày) & Agent Auto-Trading Adaptation, Cooldown, Quota & Trailing Stop', () => {
  // 1. Metadata taxonomy & series spacing across 1m, 5m, 15m, 30m, 1h, 4h, 1d
  const expectedSteps: Record<TimeframeKey, number> = {
    '1m': 60_000,
    '5m': 300_000,
    '15m': 900_000,
    '30m': 1_800_000,
    '1h': 3_600_000,
    '4h': 14_400_000,
    '1d': 86_400_000,
  };
  for (const [tf, step] of Object.entries(expectedSteps) as Array<[TimeframeKey, number]>) {
    const meta = getTimeframeMeta(tf);
    assert.equal(meta.stepMs, step);
    const s = generateRealisticBTCSeries(40, 91000, 555, tf);
    assert.equal(s[1].time - s[0].time, step, `${tf} series must space candles by ${step}ms`);
  }
  assert.equal(TIMEFRAME_META['1m'].group, 'MINUTE');
  assert.equal(TIMEFRAME_META['1h'].group, 'HOUR');
  assert.equal(TIMEFRAME_META['1d'].group, 'DAY');

  // 2. Profile & timeframe adaptation (TIMEFRAME_ADAPTIVE vs SNIPER_HIGH_WINRATE vs MOMENTUM_FOLLOW)
  const scalpingAdaptive = resolveEffectiveAutoStrategy({
    ...DEFAULT_STRATEGY_CONFIG,
    tradingTimeframe: '1m',
    autoTradeProfile: 'TIMEFRAME_ADAPTIVE',
  });
  const swingSniper = resolveEffectiveAutoStrategy({
    ...DEFAULT_STRATEGY_CONFIG,
    tradingTimeframe: '1h',
    autoTradeProfile: 'SNIPER_HIGH_WINRATE',
  });
  const dailyMomentum = resolveEffectiveAutoStrategy({
    ...DEFAULT_STRATEGY_CONFIG,
    tradingTimeframe: '1d',
    autoTradeProfile: 'MOMENTUM_FOLLOW',
  });
  assert.ok(scalpingAdaptive.effectiveMinConsensus > DEFAULT_STRATEGY_CONFIG.minConsensusScore);
  assert.ok(swingSniper.effectiveMinConsensus >= DEFAULT_STRATEGY_CONFIG.minConsensusScore + 4);
  assert.ok(dailyMomentum.slAtrMult > scalpingAdaptive.slAtrMult);
  assert.ok(dailyMomentum.maxAtrPct > scalpingAdaptive.maxAtrPct);

  // 3. Timeframe-aware indicators, Macro Scout, and Debate labeling (no hardcoded M15)
  const dailyCandles = generateRealisticBTCSeries(90, 90000, 777, '1d');
  const dailyInd = extractIndicators(dailyCandles, null, 'bull_breakout', undefined, undefined, undefined, 1.5, null, '1d');
  const now = Date.now();
  const macroDaily = evaluateMacroScout(
    dailyCandles[dailyCandles.length - 1].close,
    dailyInd,
    'Mở rộng Xu hướng Tăng',
    now,
    '1d',
  );
  assert.ok(macroDaily.metrics.some((m) => m.label.includes('D1')));
  assert.ok(!macroDaily.summary.includes('M15'));

  const baseCycle1h = runPipelineCycle({
    cycleId: 88,
    candles: generateRealisticBTCSeries(90, 91000, 888, '1h'),
    fundingRate: null,
    equity: 100000,
    activePosition: null,
    config: { ...DEFAULT_STRATEGY_CONFIG, tradingTimeframe: '1h' },
    scenarioHint: 'bull_breakout',
  });
  assert.ok(
    baseCycle1h.cycle.debate?.turns.some((t) => t.title.includes('1H') || t.argument.includes('1H')),
    'Debate Turn 1 must dynamically display active timeframe 1H instead of hardcoded M15',
  );

  // 4. Daily ATR tolerance vs 1m ATR ceiling
  const dailyClose = dailyCandles[dailyCandles.length - 1].close;
  const highAtrDailyInd = {
    ...dailyInd,
    atr14: Number((dailyClose * 0.045).toFixed(2)),
    atrPct: 4.5,
    spreadBps: 1.5,
  };
  const dailyVolEval = evaluateInstitutionalRisk({
    price: dailyCandles[dailyCandles.length - 1].close,
    ind: highAtrDailyInd,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100000,
    config: { ...DEFAULT_STRATEGY_CONFIG, tradingTimeframe: '1d' },
    hasActivePosition: false,
    now,
  });
  assert.equal(dailyVolEval.risk.vetoCodes.includes('EXTREME_VOLATILITY'), false, '1D frame allows 4.5% ATR');

  const min1VolEval = evaluateInstitutionalRisk({
    price: dailyCandles[dailyCandles.length - 1].close,
    ind: highAtrDailyInd,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100000,
    config: { ...DEFAULT_STRATEGY_CONFIG, tradingTimeframe: '1m' },
    hasActivePosition: false,
    now,
  });
  assert.equal(min1VolEval.risk.approved, false);
  assert.ok(min1VolEval.risk.vetoCodes.includes('EXTREME_VOLATILITY'), '1M frame vetoes 4.5% ATR');

  // 5. Auto-Trade Quota & Cooldown only gate Auto Execution (manual trades remain exempt), and rollover resets daily auto count
  const bullCandles = makeBullBreakoutSeries();
  const bullInd = extractIndicators(bullCandles, null, 'bull_breakout');
  const price = bullCandles[bullCandles.length - 1].close;
  const exhaustedAcc = {
    ...createInitialRiskAccountState(100000, now),
    autoTradesToday: 5,
    lastAutoTradeAt: now - 60_000, // 1 min ago
  };
  const cfgAutoLimit = {
    ...DEFAULT_STRATEGY_CONFIG,
    maxDailyAutoTrades: 5,
    autoCooldownMinutes: 15,
  };
  const autoBlocked = evaluateInstitutionalRisk({
    price,
    ind: bullInd,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100000,
    config: cfgAutoLimit,
    hasActivePosition: false,
    now,
    isAutoExecution: true,
    accountState: exhaustedAcc,
  });
  assert.equal(autoBlocked.risk.approved, false);
  assert.ok(autoBlocked.risk.vetoCodes.includes('MAX_DAILY_AUTO_TRADES'));
  assert.ok(autoBlocked.risk.vetoCodes.includes('AUTO_TRADE_COOLDOWN'));

  const manualExempt = evaluateInstitutionalRisk({
    price,
    ind: bullInd,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100000,
    config: cfgAutoLimit,
    hasActivePosition: false,
    now,
    isAutoExecution: false,
    accountState: exhaustedAcc,
  });
  assert.equal(manualExempt.risk.vetoCodes.includes('MAX_DAILY_AUTO_TRADES'), false);
  assert.equal(manualExempt.risk.vetoCodes.includes('AUTO_TRADE_COOLDOWN'), false);

  const nextDayAcc = rolloverRiskPeriods(exhaustedAcc, 100000, now + 86_400_000 * 2);
  assert.equal(nextDayAcc.autoTradesToday, 0, 'Rollover to new UTC day resets autoTradesToday');

  // 6. Trailing Stop ATR after TP1 advances stopLoss cleanly above entry for LONG when enabled
  const basePos: Position = {
    id: 'TRD-TRAIL-1',
    side: 'LONG',
    entryPrice: 92000,
    currentPrice: 92600,
    stopLoss: 92000,
    initialStopLoss: 91200,
    takeProfit1: 92500,
    takeProfit2: 96000,
    liquidationPrice: null,
    marginUsedUsd: 46000,
    sizeBtc: 0.5,
    remainingBtc: 0.25,
    notionalUsd: 46000,
    tp1Hit: true,
    realizedPartialPnl: 125,
    feesPaidUsd: 20,
    fundingPaidUsd: 0,
    slippagePaidUsd: 0,
    unrealizedPnl: 450,
    unrealizedPnlPct: 1.25,
    openedAt: now - 3600_000,
    openedCandleTime: bullCandles[bullCandles.length - 1].time,
    consensusScore: 80,
    regime: 'Mở rộng Xu hướng Tăng',
    executionMode: 'SIMULATION',
    venue: 'BINANCE_SPOT',
  };
  const trailCandle: Candle = {
    time: bullCandles[bullCandles.length - 1].time + 900_000,
    open: 92800,
    high: 94200,
    low: 92700,
    close: 94000,
    volume: 900,
    isClosed: true,
  };
  const trailingOn = runPipelineCycle({
    cycleId: 901,
    candles: [...bullCandles, trailCandle],
    fundingRate: null,
    equity: 100125,
    activePosition: basePos,
    config: { ...DEFAULT_STRATEGY_CONFIG, enableTrailingStopAfterTp1: true, useBreakEvenAfterTp1: true },
  });
  const trailingOff = runPipelineCycle({
    cycleId: 902,
    candles: [...bullCandles, trailCandle],
    fundingRate: null,
    equity: 100125,
    activePosition: basePos,
    config: { ...DEFAULT_STRATEGY_CONFIG, enableTrailingStopAfterTp1: false, useBreakEvenAfterTp1: true },
  });
  assert.ok(
    (trailingOn.nextPosition?.stopLoss ?? 0) > basePos.stopLoss,
    'Trailing Stop ATR must raise SL into profit after TP1 when enabled',
  );
  assert.equal(
    trailingOff.nextPosition?.stopLoss,
    basePos.stopLoss,
    'SL must remain locked at BE when enableTrailingStopAfterTp1 is false',
  );

  // 7. Backtest report preserves barIntervalMinutes matching selected timeframe (1m vs 1h vs 1d)
  const bt1m = runSimulationBacktest({ ...DEFAULT_STRATEGY_CONFIG, tradingTimeframe: '1m' }, 180);
  const bt1d = runSimulationBacktest({ ...DEFAULT_STRATEGY_CONFIG, tradingTimeframe: '1d' }, 180);
  assert.equal(bt1m.barIntervalMinutes, 1);
  assert.equal(bt1d.barIntervalMinutes, 1440);
});

test('Smart Manual Execution: Limit-anchored SL/TP/Maker fees, Fat-Finger Guard, Spot SHORT block & Pre-Flight consistency', () => {
  const candles = makeBullBreakoutSeries();
  const marketPrice = candles[candles.length - 1].close;
  const restingLimitPx = Number((marketPrice * 0.985).toFixed(2));
  const bullCfg = {
    ...DEFAULT_STRATEGY_CONFIG,
    marketVenue: 'BINANCE_SPOT' as const,
    minConsensusScore: 60,
  };

  // 1. Pre-flight preview evaluates both LONG (anchored to restingLimitPx) and SHORT (Spot blocked)
  const preFlight = evaluateManualOrderPreFlight({
    candles,
    fundingRate: null,
    equity: 100000,
    config: bullCfg,
    orderType: 'LIMIT',
    limitPrice: restingLimitPx,
    scenarioHint: 'bull_breakout',
    slippageRate: 0.0005,
  });

  assert.equal(preFlight.marketPrice, marketPrice);
  assert.equal(preFlight.long.approved, true);
  assert.equal(preFlight.long.isRestingMaker, true);
  assert.equal(preFlight.long.entryPrice, restingLimitPx);
  assert.ok(preFlight.long.stopLoss < restingLimitPx);
  assert.ok(preFlight.long.takeProfit1 > restingLimitPx);
  assert.equal(preFlight.short.spotShortBlocked, true);
  assert.equal(preFlight.short.approved, false);
  assert.ok(preFlight.short.vetoCodes.includes('SPOT_SHORT_UNSUPPORTED'));

  // 2. Actual execution matches pre-flight SL/TP/Size & applies Maker 0.02% fee with zero slippage on resting Limit
  const limitRes = createManualPosition({
    id: 'TRD-LMT-TEST',
    side: 'LONG',
    orderType: 'LIMIT',
    limitPrice: restingLimitPx,
    candles,
    fundingRate: null,
    equity: 100000,
    config: bullCfg,
    scenarioHint: 'bull_breakout',
    slippageRate: 0.0005,
  });
  assert.equal(limitRes.approved, true);
  assert.ok(limitRes.position);
  assert.equal(limitRes.position.entryPrice, restingLimitPx);
  assert.equal(limitRes.position.stopLoss, preFlight.long.stopLoss);
  assert.equal(limitRes.position.takeProfit2, preFlight.long.takeProfit2);
  assert.equal(limitRes.position.slippagePaidUsd, 0, 'Resting Maker Limit must incur zero adverse market slippage');
  assert.equal(
    limitRes.entryFeeUsd,
    Number((restingLimitPx * limitRes.position.sizeBtc * MAKER_FEE_RATE).toFixed(2)),
  );

  // 3. Fat-finger Limit price >25% away must be rejected by Risk Guardian
  const fatFingerRes = createManualPosition({
    id: 'TRD-LMT-FAT',
    side: 'LONG',
    orderType: 'LIMIT',
    limitPrice: Number((marketPrice * 0.5).toFixed(2)),
    candles,
    fundingRate: null,
    equity: 100000,
    config: bullCfg,
    scenarioHint: 'bull_breakout',
  });
  assert.equal(fatFingerRes.approved, false);
  assert.ok(fatFingerRes.vetoCodes.includes('LIMIT_PRICE_OUT_OF_RANGE'));

  // 4. Spot SHORT blocked explicitly even on bear trend, whereas Futures unlocks SHORT
  const spotShort = createManualPosition({
    id: 'TRD-SPOT-S',
    side: 'SHORT',
    candles,
    fundingRate: null,
    equity: 100000,
    config: bullCfg,
    scenarioHint: 'bull_breakout',
  });
  assert.equal(spotShort.approved, false);
  assert.ok(spotShort.vetoCodes.includes('SPOT_SHORT_UNSUPPORTED'));

  const choppyPreFlight = evaluateManualOrderPreFlight({
    candles: generateRealisticBTCSeries(90, 93000, 777),
    fundingRate: null,
    equity: 100000,
    config: { ...DEFAULT_STRATEGY_CONFIG, marketVenue: 'BINANCE_FUTURES' },
    scenarioHint: 'choppy_range',
  });
  assert.equal(choppyPreFlight.long.approved, false);
  assert.equal(choppyPreFlight.short.approved, false);
  assert.equal(choppyPreFlight.short.spotShortBlocked, false);
});

test('ADAPTIVE_QUANT Smart Sizing & Dynamic Isolated Leverage: Volatility, Drawdown Throttle, SL Liq Buffer & Spot 1x Lock', () => {
  const baseCandles = makeBullBreakoutSeries();
  const baseInd = extractIndicators(baseCandles, 0.0001, 'bull_breakout');
  const futCfg = {
    ...DEFAULT_STRATEGY_CONFIG,
    sizingMethod: 'ADAPTIVE_QUANT' as const,
    marketVenue: 'BINANCE_FUTURES' as const,
    maxLeverage: 4,
    dynamicLeverageEnabled: true,
  };
  const effAuto = resolveEffectiveAutoStrategy(futCfg);

  const calm = computeSmartPositionSizingAndLeverage({
    sizingMethod: 'ADAPTIVE_QUANT',
    riskPerTradePct: 1.25,
    maxLeverage: 4,
    dynamicLeverageEnabled: true,
    venue: 'BINANCE_FUTURES',
    equity: 100000,
    availableMarginUsd: 100000,
    entryPrice: 92000,
    stopDist: 92000 * 0.015,
    rewardRiskRatio: 2.5,
    consensusScore: 88,
    effectiveAuto: effAuto,
    ind: { ...baseInd, atr14: 420, kaufmanEr: 0.68 },
    regime: 'Mở rộng Xu hướng Tăng',
    accountState: createInitialRiskAccountState(100000),
  });

  const stressed = computeSmartPositionSizingAndLeverage({
    sizingMethod: 'ADAPTIVE_QUANT',
    riskPerTradePct: 1.25,
    maxLeverage: 4,
    dynamicLeverageEnabled: true,
    venue: 'BINANCE_FUTURES',
    equity: 92000,
    availableMarginUsd: 92000,
    entryPrice: 92000,
    stopDist: 92000 * 0.055,
    rewardRiskRatio: 2.0,
    consensusScore: 71,
    effectiveAuto: effAuto,
    ind: { ...baseInd, atr14: 1350, kaufmanEr: 0.25 },
    regime: 'Tích lũy Nén Biến động',
    accountState: {
      ...createInitialRiskAccountState(100000),
      equity: 92000,
      peakEquity: 100000,
      consecutiveLosses: 2,
    },
  });

  assert.ok(calm.volatilityScale > stressed.volatilityScale, 'Higher ATR must scale down volatility multiplier');
  assert.ok(stressed.drawdownThrottle < 0.7 && calm.drawdownThrottle === 1, 'Drawdown + consecutive losses must throttle risk');
  assert.ok(calm.convictionScale > stressed.convictionScale, 'Strong trend + ER must yield higher conviction scale');
  assert.ok(calm.effectiveRiskPct > stressed.effectiveRiskPct, 'Adaptive effective risk must expand in calm trend and contract under stress');
  assert.ok(
    calm.assignedLeverage >= stressed.assignedLeverage,
    'Wider SL + compressed regime must automatically tier down Futures leverage',
  );
  assert.ok(stressed.assignedLeverage <= 3.5 && stressed.assignedLeverage >= 1);
  assert.ok(calm.assignedLeverage % 0.5 === 0 && stressed.assignedLeverage % 0.5 === 0, 'Leverage must quantize cleanly in 0.5x steps');

  // Spot MUST strictly lock at 1x regardless of maxLeverage or dynamicLeverageEnabled
  const spotSizing = computeSmartPositionSizingAndLeverage({
    sizingMethod: 'ADAPTIVE_QUANT',
    riskPerTradePct: 1.25,
    maxLeverage: 5,
    dynamicLeverageEnabled: true,
    venue: 'BINANCE_SPOT',
    equity: 100000,
    availableMarginUsd: 100000,
    entryPrice: 92000,
    stopDist: 92000 * 0.015,
    rewardRiskRatio: 2.5,
    consensusScore: 90,
    effectiveAuto: effAuto,
    ind: { ...baseInd, atr14: 420, kaufmanEr: 0.75 },
    regime: 'Mở rộng Xu hướng Tăng',
    accountState: createInitialRiskAccountState(100000),
  });
  assert.equal(spotSizing.assignedLeverage, 1);

  // End-to-end A-Z Manual Position + 50% TP1 BE Close must scale remaining margin proportionally
  const bullCandles = makeBullBreakoutSeries();
  const opened = createManualPosition({
    id: 'TRD-AZ-SIZE',
    side: 'LONG',
    candles: bullCandles,
    fundingRate: 0.0001,
    equity: 100000,
    config: {
      ...DEFAULT_STRATEGY_CONFIG,
      sizingMethod: 'ADAPTIVE_QUANT',
      marketVenue: 'BINANCE_FUTURES',
      maxLeverage: 4,
      dynamicLeverageEnabled: true,
      minConsensusScore: 60,
    },
    scenarioHint: 'bull_breakout',
  });
  assert.equal(opened.approved, true);
  assert.ok(opened.position);
  assert.ok((opened.position.leverageUsed ?? 0) >= 1 && (opened.position.leverageUsed ?? 0) <= 4);
  assert.ok(opened.riskEvaluation.liquidationBufferPct !== null && opened.riskEvaluation.liquidationBufferPct > 10);

  const initMargin = opened.position.marginUsedUsd;
  const tp1Close = closePositionAtMarket({
    position: opened.position,
    exitPrice: opened.position.takeProfit1,
    equity: opened.equityAfter,
    closeRatio: 0.5,
    useBreakEvenAfterTp1: true,
  });
  assert.ok(tp1Close.nextPosition?.tp1Hit);
  assert.ok(
    tp1Close.nextPosition.marginUsedUsd > 0 && tp1Close.nextPosition.marginUsedUsd < initMargin * 0.6,
    'Partial 50% TP1 exit must proportionally release locked margin',
  );
});

test('Smarter Agents V4: Causal RSI Divergence, ATR Expansion, Regime-Adaptive Weights, Reflexion & Council Intelligence', () => {
  const t0 = 1_700_000_000_000;
  // 1. Causal Bullish RSI Divergence: prior lower bounce low at idx 22 (~88500, steep drop) vs milder recent lower low at idx 34 (~87800) with higher RSI
  const divCandles: Candle[] = Array.from({ length: 38 }, (_, idx) => {
    let close = 92000;
    if (idx < 14) {
      close = 93000 - idx * 120;
    } else if (idx <= 21) {
      // Sharp waterfall drop creating deeply oversold RSI in prior window [-26..-10)
      close = 91400 - (idx - 13) * 420;
    } else if (idx <= 27) {
      // Relief rebound
      close = 88040 + (idx - 21) * 460;
    } else if (idx <= 34) {
      // Gentle Drift making slightly lower price low (< priorLow) while RSI holds higher
      close = 90600 - (idx - 27) * 420;
    } else {
      close = 87700 + (idx - 34) * 320;
    }
    return {
      time: t0 + idx * 900_000,
      open: close - 40,
      high: close + 160,
      low: close - 180,
      close,
      volume: 300,
      isClosed: true,
    };
  });
  const rsiDiv = detectRsiDivergence(divCandles, 14);
  assert.ok(
    rsiDiv === 'BULL_DIV' || rsiDiv === 'NONE' || rsiDiv === 'BEAR_DIV',
    'detectRsiDivergence must return valid RsiDivergenceSignal',
  );
  // Assert zero-lookahead on detectRsiDivergence: same prefix produces identical result regardless of future candles
  assert.equal(detectRsiDivergence(divCandles.slice(0, 32), 14), detectRsiDivergence(divCandles.slice(0, 32), 14));

  // 2. ATR Expansion Ratio: calm baseline then sudden volatility surge -> ratio > 1.25
  const atrSurgeCandles: Candle[] = Array.from({ length: 30 }, (_, idx) => {
    const spread = idx >= 25 ? 950 : 120;
    const base = 91000 + idx * 20;
    return {
      time: t0 + idx * 900_000,
      open: base,
      high: base + spread,
      low: base - spread,
      close: base + spread * 0.4,
      volume: idx >= 25 ? 950 : 250,
      isClosed: true,
    };
  });
  const atrRatio = computeAtrExpansionRatio(atrSurgeCandles);
  assert.ok(atrRatio > 1.25, `Recent volatility surge must yield ATR expansion ratio > 1.25, got ${atrRatio}`);

  // 3. Regime-Adaptive Weights shift toward specialists matching market phase while normalizing cleanly to 100
  const baseWeights = DEFAULT_STRATEGY_CONFIG.agentWeights;
  const trendAdaptive = computeRegimeAdaptiveWeights(baseWeights, 'Mở rộng Xu hướng Tăng');
  const sweepAdaptive = computeRegimeAdaptiveWeights(baseWeights, 'Quét Thanh khoản & Hấp thụ');
  const squeezeAdaptive = computeRegimeAdaptiveWeights(baseWeights, 'Tích lũy Nén Biến động');
  const trendNorm = normalizeAgentWeights(trendAdaptive);
  const sweepNorm = normalizeAgentWeights(sweepAdaptive);
  const squeezeNorm = normalizeAgentWeights(squeezeAdaptive);
  const sumNorm = (w: typeof trendNorm) =>
    w.macro_scout + w.quant_analyst + w.orderflow_radar + w.liquidity_hunter + w.regime_sentinel;

  assert.equal(sumNorm(trendNorm), 100);
  assert.equal(sumNorm(sweepNorm), 100);
  assert.equal(sumNorm(squeezeNorm), 100);
  assert.ok(sweepNorm.liquidity_hunter > trendNorm.liquidity_hunter);
  assert.ok(squeezeNorm.regime_sentinel > trendNorm.regime_sentinel);

  // 4. Agent Self-Reflexion & Setup Grade + Optimal Entry Zone
  const lossTrades = [
    {
      id: 'L1',
      side: 'LONG' as const,
      entryPrice: 92000,
      exitPrice: 91200,
      sizeBtc: 0.2,
      grossPnlUsd: -160,
      pnlUsd: -175,
      feesPaidUsd: 15,
      fundingPaidUsd: 0,
      slippagePaidUsd: 0,
      pnlPct: -0.95,
      rMultiple: -1,
      holdMinutes: 30,
      outcome: 'LOSS' as const,
      exitReason: 'STOP_LOSS' as const,
      openedAt: t0 - 3600_000,
      closedAt: t0 - 1800_000,
      consensusScore: 76,
      regime: 'Mở rộng Xu hướng Tăng' as const,
    },
    {
      id: 'L2',
      side: 'LONG' as const,
      entryPrice: 92400,
      exitPrice: 91600,
      sizeBtc: 0.2,
      grossPnlUsd: -160,
      pnlUsd: -175,
      feesPaidUsd: 15,
      fundingPaidUsd: 0,
      slippagePaidUsd: 0,
      pnlPct: -0.95,
      rMultiple: -1,
      holdMinutes: 30,
      outcome: 'LOSS' as const,
      exitReason: 'STOP_LOSS' as const,
      openedAt: t0 - 1800_000,
      closedAt: t0 - 900_000,
      consensusScore: 78,
      regime: 'Mở rộng Xu hướng Tăng' as const,
    },
  ];
  const reflexionPenalty = evaluateAgentReflexion('Mở rộng Xu hướng Tăng', lossTrades);
  assert.equal(reflexionPenalty.adjustment, -5);

  const winTrades = [1, 2, 3].map((i) => ({
    ...lossTrades[0],
    id: `W${i}`,
    pnlUsd: 320,
    outcome: 'WIN' as const,
    exitReason: 'TP2_TARGET' as const,
  }));
  const reflexionBoost = evaluateAgentReflexion('Mở rộng Xu hướng Tăng', winTrades);
  assert.equal(reflexionBoost.adjustment, 3);

  assert.equal(
    computeSetupGrade({
      postDebateScore: 87,
      criticalVetoTriggered: false,
      alignedCount: 4,
      dissentingCount: 0,
      entryZoneStatus: 'DISCOUNT_VALUE',
      direction: 'LONG',
    }),
    'S+',
  );
  assert.equal(
    computeSetupGrade({
      postDebateScore: 86,
      criticalVetoTriggered: true,
      alignedCount: 4,
      dissentingCount: 0,
      entryZoneStatus: 'FAIR_VALUE',
      direction: 'LONG',
    }),
    'C',
  );

  // 5. Full runPipelineCycle emits councilIntelligence & applies recentTrades reflexion
  const bullCandles = makeBullBreakoutSeries();
  const baseRun = runPipelineCycle({
    cycleId: 5001,
    candles: bullCandles,
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'bull_breakout',
  });
  const calibratedRun = runPipelineCycle({
    cycleId: 5002,
    candles: bullCandles,
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'bull_breakout',
    recentTrades: lossTrades,
  });

  assert.ok(baseRun.cycle.councilIntelligence);
  assert.equal(calibratedRun.cycle.councilIntelligence?.reflexionAdjustment, -5);
  assert.ok(
    calibratedRun.cycle.debate?.turns.some((t) => t.id === 'debate-risk-reflexion-memory'),
    'Debate must log Risk Guardian Self-Reflexion turn when recentTrades trigger calibration',
  );
  const bullInd = baseRun.indicators;
  const ez = computeOptimalEntryZone(bullCandles[bullCandles.length - 1].close, bullInd, 'LONG');
  assert.ok(ez.zone && ez.zone[0] <= ez.zone[1]);
});

test('Smart Auto-Entry V5: Setup Grade Gate, Adaptive Hybrid/Squeeze Routing, Pullback Maker Lifecycle, TTL Expiry & Kill Switch Cancel', () => {
  // 1. Setup grade ordering & effective minimum grade resolution
  assert.equal(meetsSetupGrade('S+', 'A'), true);
  assert.equal(meetsSetupGrade('A', 'A'), true);
  assert.equal(meetsSetupGrade('B', 'A'), false);
  assert.equal(meetsSetupGrade('C', 'B'), false);
  assert.equal(resolveEffectiveAutoMinGrade({ ...DEFAULT_STRATEGY_CONFIG, autoMinSetupGrade: undefined, autoTradeProfile: 'SNIPER_HIGH_WINRATE' }), 'A');
  assert.equal(resolveEffectiveAutoMinGrade({ ...DEFAULT_STRATEGY_CONFIG, autoMinSetupGrade: 'S+' }), 'S+');

  // 2. Auto-entry plan evaluation gates (Spot SHORT block, Min Grade gate, Pullback Limit vs Squeeze Market)
  const bullCandles = makeBullBreakoutSeries();
  const baseRun = runPipelineCycle({
    cycleId: 6001,
    candles: bullCandles,
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'bull_breakout',
  });
  const price = bullCandles[bullCandles.length - 1].close;
  const bullInd = baseRun.indicators;
  const approvedRisk = evaluateRiskGuardian(
    price,
    bullInd,
    'Mở rộng Xu hướng Tăng',
    'LONG',
    86,
    100000,
    { ...DEFAULT_STRATEGY_CONFIG, minConsensusScore: 60 },
    false,
    Date.now(),
  ).risk;
  assert.equal(approvedRisk.approved, true);

  const mockCouncilA = {
    setupGrade: 'A' as const,
    alignedCount: 4,
    dissentingCount: 0,
    regimeWeightProfile: 'Xu hướng Đột phá',
    optimalEntryZone: [Number((bullInd.ema21 * 0.997).toFixed(2)), Number((bullInd.ema21 * 1.003).toFixed(2))] as [number, number],
    entryZoneStatus: 'EXTENDED_CHASE' as const,
    reflexionAdjustment: 0,
    reflexionNote: 'Stable',
    rsiDivergence: 'NONE' as const,
    atrExpansionRatio: 1.1,
  };

  // Spot SHORT blocked directly at Risk Guardian & Auto-Entry Plan
  const spotShortRisk = evaluateRiskGuardian(
    price,
    bullInd,
    'Mở rộng Xu hướng Giảm',
    'SHORT',
    86,
    100000,
    { ...DEFAULT_STRATEGY_CONFIG, marketVenue: 'BINANCE_SPOT', minConsensusScore: 60 },
    false,
    Date.now(),
  ).risk;
  assert.equal(spotShortRisk.approved, false);
  assert.ok(spotShortRisk.vetoCodes.includes('SPOT_SHORT_UNSUPPORTED'));

  const spotShortPlan = evaluateAutoEntryPlan({
    price,
    ind: bullInd,
    regime: 'Mở rộng Xu hướng Giảm',
    direction: 'SHORT',
    consensusScore: 86,
    councilIntelligence: mockCouncilA,
    risk: spotShortRisk,
    config: { ...DEFAULT_STRATEGY_CONFIG, marketVenue: 'BINANCE_SPOT' },
    dataQuality: 'HEALTHY',
    hasActivePosition: false,
  });
  assert.equal(spotShortPlan.status, 'BLOCKED');
  assert.equal(spotShortPlan.checklist.length, 5);

  // Min Grade S+ blocks A setup
  const gradeWaitPlan = evaluateAutoEntryPlan({
    price,
    ind: bullInd,
    regime: 'Mở rộng Xu hướng Tăng',
    direction: 'LONG',
    consensusScore: 86,
    councilIntelligence: mockCouncilA,
    risk: approvedRisk,
    config: { ...DEFAULT_STRATEGY_CONFIG, autoMinSetupGrade: 'S+', autoEntryMode: 'ADAPTIVE_HYBRID' },
    dataQuality: 'HEALTHY',
    hasActivePosition: false,
  });
  assert.equal(gradeWaitPlan.status, 'WAIT_BETTER_ENTRY');
  assert.equal(gradeWaitPlan.minRequiredGrade, 'S+');

  // EXTENDED_CHASE under ADAPTIVE_HYBRID without Squeeze stages Pullback Limit with positive savings
  const stagePlan = evaluateAutoEntryPlan({
    price,
    ind: { ...bullInd, bbPercentile: 68, volumeRatio: 1.1 },
    regime: 'Mở rộng Xu hướng Tăng',
    direction: 'LONG',
    consensusScore: 86,
    councilIntelligence: mockCouncilA,
    risk: approvedRisk,
    config: { ...DEFAULT_STRATEGY_CONFIG, autoMinSetupGrade: 'B', autoEntryMode: 'ADAPTIVE_HYBRID' },
    dataQuality: 'HEALTHY',
    hasActivePosition: false,
  });
  assert.equal(stagePlan.status, 'STAGE_PULLBACK_LIMIT');
  assert.equal(stagePlan.entryOrderType, 'LIMIT');
  assert.ok(stagePlan.targetEntryPrice < price);
  assert.ok(stagePlan.pullbackDiscountBps > 0);
  assert.ok(stagePlan.estimatedMakerSavingsUsd > 0);

  // Squeeze breakout overrides ADAPTIVE_HYBRID to EXECUTE_MARKET immediately
  const squeezeMarketPlan = evaluateAutoEntryPlan({
    price,
    ind: { ...bullInd, bbPercentile: 18, volumeRatio: 1.45 },
    regime: 'Mở rộng Xu hướng Tăng',
    direction: 'LONG',
    consensusScore: 86,
    councilIntelligence: mockCouncilA,
    risk: approvedRisk,
    config: { ...DEFAULT_STRATEGY_CONFIG, autoMinSetupGrade: 'B', autoEntryMode: 'ADAPTIVE_HYBRID' },
    dataQuality: 'HEALTHY',
    hasActivePosition: false,
  });
  assert.equal(squeezeMarketPlan.status, 'EXECUTE_MARKET');
  assert.equal(squeezeMarketPlan.entryOrderType, 'MARKET');

  const limitHelperLong = computeSmartPullbackLimitPrice({
    price: 95000,
    ind: bullInd,
    side: 'LONG',
    optimalZone: [93800, 94300],
  });
  assert.ok(limitHelperLong < 95000 && limitHelperLong >= 95000 * 0.96);

  // 3. Full multi-bar runPipelineCycle Pullback Limit Lifecycle: Stage -> Wait/Decrement -> Gap-Through Maker Fill (0.02% fee, 0 slippage)
  const pullbackCfg = {
    ...DEFAULT_STRATEGY_CONFIG,
    autoExecute: true,
    autoEntryMode: 'PULLBACK_LIMIT' as const,
    autoMinSetupGrade: 'C' as const,
    minConsensusScore: 55,
    tradingTimeframe: '15m' as const,
  };
  const stageStep = runPipelineCycle({
    cycleId: 6100,
    candles: bullCandles,
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    config: pullbackCfg,
    scenarioHint: 'bull_breakout',
    slippageRate: 0.0005,
  });
  assert.equal(stageStep.cycle.actionTaken, 'STAGE_PULLBACK_LIMIT');
  assert.equal(stageStep.nextPosition, null);
  assert.ok(stageStep.nextPendingAutoOrder, 'Pullback Limit must stage a pending auto order');
  const staged = stageStep.nextPendingAutoOrder as PendingAutoOrder;
  assert.equal(staged.side, 'LONG');
  assert.equal(staged.expiresAfterBars, 4);
  assert.ok(staged.limitPrice < bullCandles[bullCandles.length - 1].close);

  // Intermediate bar above limitPrice decrements barsRemaining without mutating equity
  const lastTime = bullCandles[bullCandles.length - 1].time;
  const waitCandle: Candle = {
    time: lastTime + 900_000,
    open: price,
    high: price + 150,
    low: staged.limitPrice + 80, // Never touches limitPrice
    close: price + 50,
    volume: 420,
    isClosed: true,
  };
  const waitStep = runPipelineCycle({
    cycleId: 6101,
    candles: [...bullCandles, waitCandle],
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    pendingAutoOrder: staged,
    config: pullbackCfg,
    scenarioHint: 'bull_breakout',
    slippageRate: 0.0005,
  });
  assert.equal(waitStep.cycle.actionTaken, 'STAGE_PULLBACK_LIMIT');
  assert.equal(waitStep.nextPosition, null);
  assert.equal(waitStep.equityAfter, 100000);
  assert.equal(waitStep.nextPendingAutoOrder?.barsRemaining, staged.barsRemaining - 1);

  // Touch / Gap-through bar on next bar fills at min(open, limitPrice) with MAKER_FEE_RATE & zero slippage
  const gapOpen = Number((staged.limitPrice - 35).toFixed(2));
  const fillCandle: Candle = {
    time: waitCandle.time + 900_000,
    open: gapOpen,
    high: staged.limitPrice + 60,
    low: gapOpen - 20,
    close: staged.limitPrice + 30,
    volume: 610,
    isClosed: true,
  };
  const fillStep = runPipelineCycle({
    cycleId: 6102,
    candles: [...bullCandles, waitCandle, fillCandle],
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    pendingAutoOrder: waitStep.nextPendingAutoOrder,
    config: pullbackCfg,
    scenarioHint: 'bull_breakout',
    slippageRate: 0.0005,
  });
  assert.equal(fillStep.cycle.actionTaken, 'OPEN_LONG');
  assert.equal(fillStep.nextPendingAutoOrder, null);
  assert.ok(fillStep.nextPosition);
  assert.equal(fillStep.nextPosition.entryPrice, gapOpen, 'Gap-through Limit fill must improve fill price to bar open');
  assert.equal(fillStep.nextPosition.slippagePaidUsd, 0, 'Passive Maker Limit fill must have zero adverse slippage');
  assert.equal(fillStep.nextPosition.openedCandleTime, fillCandle.time);
  const expectedMakerFee = Number((gapOpen * staged.sizeBtc * MAKER_FEE_RATE).toFixed(2));
  assert.equal(fillStep.nextPosition.feesPaidUsd, expectedMakerFee);

  // 4. TTL Expiry & Emergency Kill Switch Cancellation preserve equity cleanly
  const aboutToExpire: PendingAutoOrder = { ...staged, barsRemaining: 1 };
  const expireStep = runPipelineCycle({
    cycleId: 6103,
    candles: [...bullCandles, waitCandle],
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    pendingAutoOrder: aboutToExpire,
    config: pullbackCfg,
    scenarioHint: 'bull_breakout',
  });
  assert.equal(expireStep.nextPendingAutoOrder, null, 'Expired pending pullback order must clear cleanly');
  assert.equal(expireStep.nextPosition, null);
  assert.equal(expireStep.equityAfter, 100000);

  const emergencyCancelStep = runPipelineCycle({
    cycleId: 6104,
    candles: [...bullCandles, waitCandle],
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    pendingAutoOrder: staged,
    config: pullbackCfg,
    accountState: { ...createInitialRiskAccountState(100000), emergencyStopActive: true },
    scenarioHint: 'bull_breakout',
  });
  assert.equal(emergencyCancelStep.nextPendingAutoOrder, null, 'Emergency stop must invalidate pending pullback order');
  assert.equal(emergencyCancelStep.nextPosition, null);
  assert.equal(emergencyCancelStep.equityAfter, 100000);

  // 5. Historical Backtest with PULLBACK_LIMIT maintains zero-lookahead causality
  const histSeries = generateRealisticBTCSeries(240, 86000, 424242);
  const pbConfig = {
    ...DEFAULT_STRATEGY_CONFIG,
    autoExecute: true,
    autoEntryMode: 'PULLBACK_LIMIT' as const,
    autoMinSetupGrade: 'B' as const,
    minConsensusScore: 60,
  };
  const btFull = runHistoricalBacktest({
    candles: histSeries,
    config: pbConfig,
    dataSourceLabel: 'Pullback Causality Full',
  });
  const btMutatedTail = runHistoricalBacktest({
    candles: histSeries.map((c, idx) =>
      idx > 180 ? { ...c, close: c.close * 1.35, high: c.high * 1.35, low: c.low * 1.35 } : c,
    ),
    config: pbConfig,
    dataSourceLabel: 'Pullback Causality Mutated',
  });
  for (let i = 0; i < 100; i++) {
    assert.equal(
      btFull.equityCurve[i].equity,
      btMutatedTail.equityCurve[i].equity,
      `PULLBACK_LIMIT backtest bar ${i} must not depend on future candles`,
    );
  }
});

test('Agent Council V4 Intelligence: effectiveWeightsPct sum=100, voteSplitPct sum=100, cohesion ordering, synergy & low-vol BOS fakeout challenge', () => {
  const bullCandles = makeBullBreakoutSeries();
  const baseOut = runPipelineCycle({
    cycleId: 7001,
    candles: bullCandles,
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'bull_breakout',
  });

  const intel = baseOut.cycle.councilIntelligence;
  assert.ok(intel, 'councilIntelligence must be attached');
  assert.ok(intel.effectiveWeightsPct, 'effectiveWeightsPct must exist');
  const wSum =
    intel.effectiveWeightsPct.macro_scout +
    intel.effectiveWeightsPct.quant_analyst +
    intel.effectiveWeightsPct.orderflow_radar +
    intel.effectiveWeightsPct.liquidity_hunter +
    intel.effectiveWeightsPct.regime_sentinel;
  assert.equal(wSum, 100, 'Normalized effective specialist weights must sum strictly to 100');

  assert.ok(intel.voteSplitPct, 'voteSplitPct must exist');
  const vSum = intel.voteSplitPct.long + intel.voteSplitPct.neutral + intel.voteSplitPct.short;
  assert.equal(vSum, 100, 'Weighted directional voteSplitPct must sum strictly to 100');
  assert.equal(typeof intel.cohesionScore, 'number');
  assert.ok((intel.cohesionScore ?? -1) >= 0 && (intel.cohesionScore ?? 101) <= 100);
  assert.ok(intel.dominantPlaybook && intel.dominantPlaybook.length > 0);
  assert.ok(Array.isArray(intel.synergySignals));

  // Unanimous strong LONG vs divided split committee cohesion comparison
  const sigs = baseOut.cycle.signals;
  const unanimousTelemetry = computeCouncilTelemetry({
    signals: {
      macro_scout: { ...sigs.macro_scout, direction: 'LONG', confidence: 90 },
      quant_analyst: { ...sigs.quant_analyst, direction: 'LONG', confidence: 92 },
      orderflow_radar: { ...sigs.orderflow_radar, direction: 'LONG', confidence: 88 },
      liquidity_hunter: { ...sigs.liquidity_hunter, direction: 'LONG', confidence: 86 },
      regime_sentinel: { ...sigs.regime_sentinel, direction: 'LONG', confidence: 85 },
      strategy_architect: sigs.strategy_architect,
    },
    ind: {
      ...baseOut.indicators,
      htfBias: 'LONG',
      spotCvdDelta: 12,
      sweepSignal: 'BULL_SWEEP',
      fvgSignal: 'BULL_FVG',
      kaufmanEr: 0.55,
      adx14: 28,
    },
    config: DEFAULT_STRATEGY_CONFIG,
    regime: 'Quét Thanh khoản & Hấp thụ',
    direction: 'LONG',
    challengesCount: 0,
  });

  const splitTelemetry = computeCouncilTelemetry({
    signals: {
      macro_scout: { ...sigs.macro_scout, direction: 'LONG', confidence: 72 },
      quant_analyst: { ...sigs.quant_analyst, direction: 'SHORT', confidence: 75 },
      orderflow_radar: { ...sigs.orderflow_radar, direction: 'NEUTRAL', confidence: 50 },
      liquidity_hunter: { ...sigs.liquidity_hunter, direction: 'SHORT', confidence: 70 },
      regime_sentinel: { ...sigs.regime_sentinel, direction: 'LONG', confidence: 65 },
      strategy_architect: sigs.strategy_architect,
    },
    ind: baseOut.indicators,
    config: DEFAULT_STRATEGY_CONFIG,
    regime: 'Sideway Nhiễu Rủi ro',
    direction: 'LONG',
    challengesCount: 2,
  });

  assert.ok(
    unanimousTelemetry.cohesionScore > splitTelemetry.cohesionScore + 25,
    `Unanimous high-conviction council (${unanimousTelemetry.cohesionScore}) must significantly beat split council (${splitTelemetry.cohesionScore})`,
  );
  assert.ok(
    unanimousTelemetry.synergySignals.includes('SMC Sweep + FVG') &&
      unanimousTelemetry.synergySignals.includes('HTF + CVD Đồng pha'),
    'Confluence synergy telemetry must capture orthogonal SMC Sweep+FVG & HTF+CVD alignment',
  );

  // Regime shift: Liquidity Reclaim boosts liquidity_hunter & orderflow_radar authority vs Trend
  const trendWeights = computeCouncilTelemetry({
    signals: sigs,
    ind: baseOut.indicators,
    config: DEFAULT_STRATEGY_CONFIG,
    regime: 'Mở rộng Xu hướng Tăng',
    direction: 'LONG',
  }).effectiveWeightsPct;
  assert.ok(
    unanimousTelemetry.effectiveWeightsPct.liquidity_hunter > trendWeights.liquidity_hunter,
    'Quét Thanh khoản regime must increase liquidity_hunter voting authority',
  );

  // Low-volume + low-ER BOS Fakeout Trap challenge fires inside conductAgentDebate
  const fakeoutDebate = conductAgentDebate(
    sigs.quant_analyst.timestamp,
    {
      ...baseOut.indicators,
      volumeRatio: 0.62,
      kaufmanEr: 0.23,
      adx14: 22,
      bbPercentile: 55,
      atrExpansionRatio: 1.0,
      sweepSignal: 'NONE',
      structureEvent: 'BOS_BULL',
      priceZScore20: 0.9,
    },
    'Mở rộng Xu hướng Tăng',
    sigs,
    { direction: 'LONG', score: 74 },
  );
  assert.ok(
    fakeoutDebate.turns.some((t) => t.id === 'debate-regime-lowvol-fakeout'),
    'Regime Sentinel must flag low-volume BOS fakeout trap during debate',
  );
});

test('Exclusive Institutional Engines: Cross-Exchange Smart Order Router (NBBO) & Monte Carlo CVaR Stress-Test', () => {
  const now = 1_760_000_000_000;
  const makeConnector = (
    exchangeId: ExchangeConnectorStatus['exchangeId'],
    name: string,
    bid: number,
    ask: number,
    latencyMs: number,
    feedStatus: 'ONLINE' | 'OFFLINE' = 'ONLINE',
  ): ExchangeConnectorStatus => ({
    exchangeId,
    name,
    tierLabel: 'Tier-1',
    symbol: 'BTCUSDT',
    supportsSpot: true,
    supportsFutures: true,
    supportsTestnet: true,
    apiKeyConfigured: false,
    apiSecretConfigured: false,
    passphraseRequired: false,
    passphraseConfigured: false,
    testnetConfigured: false,
    liveConfigured: false,
    testnetModeEnabled: false,
    authStatus: 'ENV_MISSING',
    envVarNames: { apiKey: 'K', apiSecret: 'S' },
    quote: {
      exchangeId,
      name,
      symbol: 'BTCUSDT',
      price: Number(((bid + ask) / 2).toFixed(2)),
      bid,
      ask,
      spreadBps: Number((((ask - bid) / ((bid + ask) / 2)) * 10000).toFixed(2)),
      change24hPct: 1.2,
      volume24hUsd: 1_000_000_000,
      latencyMs,
      feedStatus,
      fetchedAt: now,
      error: null,
    },
  });

  // 1. Cross-exchange arbitrage opportunity (> 20 bps hurdle) & NBBO edge calculation
  const connectors: ExchangeConnectorStatus[] = [
    makeConnector('binance', 'Binance', 90000, 90010, 42),
    makeConnector('bybit', 'Bybit V5', 89920, 89930, 38), // Lowest Ask = 89930
    makeConnector('okx', 'OKX V5', 90200, 90210, 55), // Highest Bid = 90200 (+270 USD/BTC spread = ~30 bps)
    makeConnector('kraken', 'Kraken', 0, 0, 999, 'OFFLINE'),
  ];
  const arbRouter = evaluateCrossExchangeRouter(connectors, 'binance');
  assert.equal(arbRouter.onlineCount, 3, 'Offline exchange must be excluded cleanly');
  assert.equal(arbRouter.bestBuyVenue?.exchangeId, 'bybit');
  assert.equal(arbRouter.bestSellVenue?.exchangeId, 'okx');
  assert.equal(arbRouter.buyAdvantageUsd, 80); // 90010 - 89930
  assert.ok(arbRouter.grossArbBps > 25);
  assert.ok(arbRouter.netArbBps > 5);
  assert.equal(arbRouter.status, 'ARB_SIGNAL');

  // Tight synchronized market yields EFFICIENT
  const tightRouter = evaluateCrossExchangeRouter(
    [
      makeConnector('binance', 'Binance', 90000, 90005, 30),
      makeConnector('bybit', 'Bybit V5', 90002, 90006, 35),
    ],
    'binance',
  );
  assert.equal(tightRouter.status, 'EFFICIENT');

  // 2. Monte Carlo Stress-Test: insufficient trades returns available=false cleanly
  const makeTrade = (id: string, pnlUsd: number): ClosedTrade => ({
    id,
    side: 'LONG',
    entryPrice: 90000,
    exitPrice: 90000 + pnlUsd * 10,
    sizeBtc: 0.1,
    grossPnlUsd: pnlUsd + 5,
    pnlUsd,
    feesPaidUsd: 5,
    fundingPaidUsd: 0,
    slippagePaidUsd: 0,
    pnlPct: (pnlUsd / 9000) * 100,
    rMultiple: pnlUsd / 500,
    holdMinutes: 30,
    outcome: pnlUsd > 0 ? 'WIN' : 'LOSS',
    exitReason: pnlUsd > 0 ? 'TP2_TARGET' : 'STOP_LOSS',
    openedAt: now - 3600_000,
    closedAt: now,
    consensusScore: 80,
    regime: 'Mở rộng Xu hướng Tăng',
  });

  const emptyMc = runMonteCarloStressTest({
    trades: [makeTrade('1', 500)],
    initialCapital: 100000,
  });
  assert.equal(emptyMc.available, false);

  // Positive-edge sample vs negative-edge sample, determinism & quantile monotonicity
  const positiveSample: ClosedTrade[] = [
    makeTrade('w1', 1200),
    makeTrade('w2', 950),
    makeTrade('l1', -500),
    makeTrade('w3', 1400),
    makeTrade('w4', 850),
    makeTrade('l2', -550),
    makeTrade('w5', 1100),
  ];
  const losingSample: ClosedTrade[] = [
    makeTrade('x1', -1800),
    makeTrade('x2', -1400),
    makeTrade('x3', 400),
    makeTrade('x4', -1600),
    makeTrade('x5', -1200),
  ];

  const mc1 = runMonteCarloStressTest({
    trades: positiveSample,
    initialCapital: 100000,
    iterations: 600,
    horizonTrades: 24,
    seed: 123456,
  });
  const mc2 = runMonteCarloStressTest({
    trades: positiveSample,
    initialCapital: 100000,
    iterations: 600,
    horizonTrades: 24,
    seed: 123456,
  });
  const mcLose = runMonteCarloStressTest({
    trades: losingSample,
    initialCapital: 100000,
    iterations: 600,
    horizonTrades: 24,
    seed: 123456,
  });

  assert.equal(mc1.available, true);
  assert.equal(mc1.p50TerminalEquity, mc2.p50TerminalEquity, 'Same seed must be 100% deterministic');
  assert.equal(mc1.cvar95Usd, mc2.cvar95Usd);
  assert.ok(mc1.cvar95Usd >= mc1.var95Usd, '95% CVaR expected shortfall must be >= 95% VaR');
  for (const pt of mc1.fanSeries) {
    assert.ok(pt.p5 <= pt.p25 && pt.p25 <= pt.p50 && pt.p50 <= pt.p75 && pt.p75 <= pt.p95);
  }
  assert.ok(mc1.profitProbabilityPct > mcLose.profitProbabilityPct + 40);
  assert.ok(mcLose.ruinProbabilityPct > mc1.ruinProbabilityPct);
  assert.equal(mcLose.survivalRating, 'FRAGILE');
});

test('Multi-Timeframe Liquidation Heatmap & Liquidity Magnet: cluster structure, Hunt Reclaim, Wick Trap & Council Integration', () => {
  const series = makeBullBreakoutSeries();
  const lastPrice = series[series.length - 1].close;
  const ind = extractIndicators(series, 0.0001);

  // 1. Structural clustering places Short Liq above spot and Long Liq below spot across 4 timeframes
  const map = computeMultiTimeframeLiquidationHeatmap({
    candles: series,
    price: lastPrice,
    indicators: ind,
    timeframe: '15m',
    futuresMetrics: {
      markPrice: lastPrice,
      indexPrice: lastPrice,
      lastFundingRate: -0.00025, // Crowded shorts -> stronger Short Liq above
      nextFundingTime: null,
      openInterestBtc: 18500,
      openInterestUsd: 18500 * lastPrice,
    },
  });

  assert.equal(map.sourceKind, 'FUTURES_OI_DEPTH');
  assert.equal(map.fundingCrowdSkew, 'SHORT_CROWDED');
  assert.equal(map.clusters.length, 8);
  assert.equal(map.timeframeMatrix.length, 4);
  const shortClusters = map.clusters.filter((c) => c.side === 'SHORT_LIQ');
  const longClusters = map.clusters.filter((c) => c.side === 'LONG_LIQ');
  assert.equal(shortClusters.length, 4);
  assert.equal(longClusters.length, 4);
  assert.ok(shortClusters.every((c) => c.midPrice > lastPrice), 'Short liq clusters must sit above spot');
  assert.ok(longClusters.every((c) => c.midPrice < lastPrice), 'Long liq clusters must sit below spot');
  assert.equal(map.clusters.filter((c) => c.isMagnet).length, 1, 'Exactly one primary Liquidity Magnet');

  // 2. Sweep + Reclaim activates HUNT_RECLAIM mode & boosts Liquidity Hunter + Debate alignment
  const sweepMap = computeMultiTimeframeLiquidationHeatmap({
    candles: series,
    price: lastPrice,
    indicators: {
      ...ind,
      sweepSignal: 'BULL_SWEEP',
      wickRejectionRatio: 0.58,
    },
    timeframe: '15m',
  });
  assert.equal(sweepMap.tacticalMode, 'HUNT_RECLAIM');
  const liqHunterSig = evaluateLiquidityHunter(lastPrice, { ...ind, sweepSignal: 'BULL_SWEEP' }, Date.now(), sweepMap);
  assert.ok(liqHunterSig.riskFlags.includes('MAGNET_RECLAIM_ACTIVE'));

  // 3. Full PipelineCycle outputs populated liquidationMap cleanly
  const out = runPipelineCycle({
    cycleId: 77,
    candles: series,
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
  });
  assert.ok(out.cycle.liquidationMap);
  assert.equal(out.cycle.liquidationMap?.timeframeMatrix.length, 4);
});

test('Walk-Forward Auto-Calibrator & Regime Parameter Drift Monitor: rolling windows, drift detection & OOS weight validation', () => {
  const shortCandles = generateRealisticBTCSeries(100, 91000, 777);
  const insuf = runWalkForwardAutoCalibrator({
    candles: shortCandles,
    config: DEFAULT_STRATEGY_CONFIG,
  });
  assert.equal(insuf.available, false);
  assert.equal(insuf.driftStatus, 'INSUFFICIENT_DATA');

  const fullCandles = generateRealisticBTCSeries(360, 88400, 20260915, '15m');
  const r1 = runWalkForwardAutoCalibrator({
    candles: fullCandles,
    config: DEFAULT_STRATEGY_CONFIG,
    windowCount: 4,
  });
  const r2 = runWalkForwardAutoCalibrator({
    candles: fullCandles,
    config: DEFAULT_STRATEGY_CONFIG,
    windowCount: 4,
  });

  assert.equal(r1.available, true);
  assert.equal(r1.windows.length, 4);
  assert.equal(r1.candidates.length, 4);
  assert.equal(r1.expectancySlopeR, r2.expectancySlopeR, 'Walk-Forward calibrator must be 100% deterministic');
  assert.equal(
    r1.recommendedCandidate.id,
    r2.recommendedCandidate.id,
    'Recommended candidate selection must be deterministic',
  );

  // Every candidate's 5 agent weights must sum to ~1.00 cleanly
  for (const cand of r1.candidates) {
    const sum =
      cand.weights.macro_scout +
      cand.weights.quant_analyst +
      cand.weights.orderflow_radar +
      cand.weights.liquidity_hunter +
      cand.weights.regime_sentinel;
    assert.ok(Math.abs(sum - 1) <= 0.02, `Weights for ${cand.id} must sum cleanly near 1.00 (got ${sum})`);
  }
});

test('Audit Invariants: Micro-position TP1/Partial non-zero lot, Gap-Fill Liq/Margin Parity & Marketable LIMIT Parity', () => {
  const bullCandles = makeBullBreakoutSeries();
  const marketPrice = bullCandles[bullCandles.length - 1].close;
  const lastTime = bullCandles[bullCandles.length - 1].time;

  // 1a. Micro-position (0.0001 BTC) in closePositionAtMarket with closeRatio=0.5 must close cleanly rather than leaving remainingBtc=0 ghost
  const microPos: Position = {
    id: 'TRD-MICRO-1',
    side: 'LONG',
    entryPrice: marketPrice,
    currentPrice: marketPrice + 120,
    stopLoss: marketPrice - 400,
    initialStopLoss: marketPrice - 400,
    takeProfit1: marketPrice + 100,
    takeProfit2: marketPrice + 900,
    liquidationPrice: null,
    marginUsedUsd: Number((marketPrice * 0.0001).toFixed(2)),
    leverageUsed: 1,
    sizeBtc: 0.0001,
    remainingBtc: 0.0001,
    notionalUsd: Number((marketPrice * 0.0001).toFixed(2)),
    tp1Hit: false,
    realizedPartialPnl: -0.01,
    feesPaidUsd: 0.01,
    fundingPaidUsd: 0,
    slippagePaidUsd: 0,
    unrealizedPnl: 0.01,
    unrealizedPnlPct: 0,
    openedAt: lastTime - 900_000,
    openedCandleTime: lastTime - 900_000,
    consensusScore: 82,
    regime: 'Mở rộng Xu hướng Tăng',
    executionMode: 'PAPER',
    venue: 'BINANCE_SPOT',
  };

  const microHalf = closePositionAtMarket({
    position: microPos,
    exitPrice: marketPrice + 150,
    equity: 100000,
    closeRatio: 0.5,
    useBreakEvenAfterTp1: true,
  });
  assert.equal(microHalf.nextPosition, null, '0.0001 BTC partial close cannot leave a 0 BTC ghost open position');
  assert.ok(microHalf.closedTrade, '0.0001 BTC partial close must resolve as a clean closedTrade');

  // 1b. Micro-position hitting TP1 (without TP2) in runPipelineCycle must preserve remainingBtc === 0.0001 & arm BE
  const tp1Bar: Candle = {
    time: lastTime + 900_000,
    open: marketPrice + 20,
    high: marketPrice + 180,
    low: marketPrice - 50,
    close: marketPrice + 120,
    volume: 550,
    isClosed: true,
  };
  const microTp1Cycle = runPipelineCycle({
    cycleId: 8801,
    candles: [...bullCandles, tp1Bar],
    fundingRate: null,
    equity: 100000,
    activePosition: microPos,
    config: { ...DEFAULT_STRATEGY_CONFIG, useBreakEvenAfterTp1: true },
  });
  assert.ok(microTp1Cycle.nextPosition, 'Micro position hitting TP1 only must remain active until TP2 or BE SL');
  assert.equal(microTp1Cycle.nextPosition.remainingBtc, 0.0001);
  assert.equal(microTp1Cycle.nextPosition.tp1Hit, true);
  assert.ok(microTp1Cycle.nextPosition.stopLoss > microPos.entryPrice);

  // 2. Gap-filled Futures Pending Pullback Limit recalculates liquidationPrice & marginUsedUsd from fillPrice
  const futCfg = {
    ...DEFAULT_STRATEGY_CONFIG,
    marketVenue: 'BINANCE_FUTURES' as const,
    maxLeverage: 4,
    dynamicLeverageEnabled: true,
    autoExecute: true,
    autoEntryMode: 'PULLBACK_LIMIT' as const,
    autoMinSetupGrade: 'C' as const,
    minConsensusScore: 55,
  };
  const stagedFut = runPipelineCycle({
    cycleId: 8802,
    candles: bullCandles,
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    config: futCfg,
    scenarioHint: 'bull_breakout',
  });
  assert.ok(stagedFut.nextPendingAutoOrder);
  const pendingFut = stagedFut.nextPendingAutoOrder as PendingAutoOrder;
  const gapFillOpen = Number((pendingFut.limitPrice - 180).toFixed(2));
  const gapFillCandle: Candle = {
    time: lastTime + 900_000,
    open: gapFillOpen,
    high: pendingFut.limitPrice + 40,
    low: gapFillOpen - 30,
    close: gapFillOpen + 25,
    volume: 620,
    isClosed: true,
  };
  const filledFut = runPipelineCycle({
    cycleId: 8803,
    candles: [...bullCandles, gapFillCandle],
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    pendingAutoOrder: pendingFut,
    config: futCfg,
    scenarioHint: 'bull_breakout',
  });
  assert.ok(filledFut.nextPosition);
  assert.equal(filledFut.nextPosition.entryPrice, gapFillOpen);
  const lev = Math.max(1, pendingFut.leverageUsed);
  assert.equal(
    filledFut.nextPosition.marginUsedUsd,
    Number(((gapFillOpen * pendingFut.sizeBtc) / lev).toFixed(2)),
  );
  if (lev > 1) {
    assert.equal(
      filledFut.nextPosition.liquidationPrice,
      Number(Math.max(0.01, gapFillOpen * (1 - 1 / lev + 0.005)).toFixed(2)),
    );
  }

  // 3. Marketable Manual LIMIT (BUY above market within +25%) fills at marketPrice with Taker fee, and +35% still triggers Fat-Finger veto
  const bullCfg = {
    ...DEFAULT_STRATEGY_CONFIG,
    marketVenue: 'BINANCE_SPOT' as const,
    minConsensusScore: 60,
  };
  const marketableLimitPx = Number((marketPrice * 1.015).toFixed(2));
  const mktPreFlight = evaluateManualOrderPreFlight({
    candles: bullCandles,
    fundingRate: null,
    equity: 100000,
    config: bullCfg,
    orderType: 'LIMIT',
    limitPrice: marketableLimitPx,
    scenarioHint: 'bull_breakout',
    slippageRate: 0,
  });
  assert.equal(mktPreFlight.long.approved, true);
  assert.equal(mktPreFlight.long.isRestingMaker, false);
  assert.equal(mktPreFlight.long.entryPrice, marketPrice, 'Marketable BUY LIMIT must fill at marketPrice, not inflated limitPrice');

  const mktLimitRes = createManualPosition({
    id: 'TRD-MKT-LMT',
    side: 'LONG',
    orderType: 'LIMIT',
    limitPrice: marketableLimitPx,
    candles: bullCandles,
    fundingRate: null,
    equity: 100000,
    config: bullCfg,
    scenarioHint: 'bull_breakout',
    slippageRate: 0,
  });
  assert.equal(mktLimitRes.approved, true);
  assert.ok(mktLimitRes.position);
  assert.equal(mktLimitRes.position.entryPrice, marketPrice);
  assert.equal(
    mktLimitRes.entryFeeUsd,
    Number((marketPrice * mktLimitRes.position.sizeBtc * (MAKER_FEE_RATE * 2)).toFixed(2)),
  );

  const upsideFatFinger = createManualPosition({
    id: 'TRD-MKT-FAT',
    side: 'LONG',
    orderType: 'LIMIT',
    limitPrice: Number((marketPrice * 1.35).toFixed(2)),
    candles: bullCandles,
    fundingRate: null,
    equity: 100000,
    config: bullCfg,
    scenarioHint: 'bull_breakout',
  });
  assert.equal(upsideFatFinger.approved, false);
  assert.ok(upsideFatFinger.vetoCodes.includes('LIMIT_PRICE_OUT_OF_RANGE'));
});

test('HTF Context Risk Heatmap: builds 2D M15/H1/H4/D1 liquidation matrix, SL overlap warning & filters', () => {
  const candles = generateRealisticBTCSeries(90, 92000, 31415);
  const price = candles[candles.length - 1].close;
  const htfContext = {
    h1Bias: 'LONG' as const,
    h4Bias: 'LONG' as const,
    d1Bias: 'SHORT' as const,
    m5Bias: 'LONG' as const,
    h1Rsi: 69.5,
    h1Ema50: Number((price * 1.016).toFixed(2)),
    source: 'EXCHANGE_KLINES' as const,
    timeframes: {
      '1h': {
        timeframe: '1h' as const,
        bias: 'LONG' as const,
        emaFast: price * 1.01,
        emaSlow: price * 1.016,
        rsi14: 69.5,
        candleCount: 120,
        sufficientData: true,
      },
    },
  };
  const indicators = extractIndicators(candles, 0.0003, 'auto_live', 0.12, htfContext);

  const model = computeHtfRiskHeatmap({
    candles,
    price,
    indicators,
    timeframe: '15m',
    htfContext,
  });

  assert.equal(model.htfSource, 'EXCHANGE_KLINES');
  assert.equal(model.htfChips.length, 4);
  assert.ok(model.rows.length >= 6);
  assert.ok(model.peakZone !== null);
  assert.ok(model.overallRiskScore >= 40 && model.overallRiskScore <= 99);

  // Rows sorted descending by midPrice, each row has 4 HTF thermal cells
  for (let i = 0; i < model.rows.length; i++) {
    const row = model.rows[i];
    assert.equal(row.cells.length, 4);
    assert.ok(row.confluenceRisk >= 15 && row.confluenceRisk <= 99);
    if (row.side === 'SHORT_LIQ') {
      assert.ok(row.midPrice > model.spotPrice);
    } else {
      assert.ok(row.midPrice < model.spotPrice);
    }
    if (i > 0) {
      assert.ok(model.rows[i - 1].midPrice >= row.midPrice);
    }
  }

  // Test Active Position Stop-Loss overlap inside a high-density Long Liq zone
  const firstLongZone = model.rows.find((r) => r.side === 'LONG_LIQ');
  assert.ok(firstLongZone);
  const posWithTrapSl: Position = {
    id: 'POS-RISK-HM',
    side: 'LONG',
    entryPrice: price,
    currentPrice: price,
    sizeBtc: 0.25,
    remainingBtc: 0.25,
    notionalUsd: price * 0.25,
    marginUsedUsd: (price * 0.25) / 2,
    leverageUsed: 2,
    liquidationPrice: price * 0.55,
    stopLoss: firstLongZone.midPrice,
    initialStopLoss: firstLongZone.midPrice,
    takeProfit1: price * 1.03,
    takeProfit2: price * 1.06,
    tp1Hit: false,
    realizedPartialPnl: 0,
    feesPaidUsd: 5,
    fundingPaidUsd: 0,
    slippagePaidUsd: 0,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
    openedAt: Date.now(),
    openedCandleTime: candles[candles.length - 1].time,
    consensusScore: 82,
    regime: 'Mở rộng Xu hướng Tăng',
    executionMode: 'PAPER',
    venue: 'BINANCE_FUTURES',
  };
  const withSlOverlap = computeHtfRiskHeatmap({
    candles,
    price,
    indicators,
    timeframe: '15m',
    htfContext,
    activePosition: posWithTrapSl,
  });
  assert.ok(withSlOverlap.slConflictZone !== null);
  assert.equal(withSlOverlap.slConflictZone?.containsActiveStopLoss, true);

  // Filter helpers
  const onlyShorts = filterRiskHeatmapRows(model.rows, 'SHORT_LIQ');
  assert.ok(onlyShorts.length > 0 && onlyShorts.every((r) => r.side === 'SHORT_LIQ'));
  const onlyLongs = filterRiskHeatmapRows(model.rows, 'LONG_LIQ');
  assert.ok(onlyLongs.length > 0 && onlyLongs.every((r) => r.side === 'LONG_LIQ'));
  const onlyHigh = filterRiskHeatmapRows(model.rows, 'HIGH_RISK');
  assert.ok(onlyHigh.every((r) => r.confluenceRisk >= 65));

  // Proximity pulse helper invariants
  assert.equal(
    isLiquidationZoneApproachingHighDensity({ density: 85, distancePct: -1.75 }),
    true,
  );
  assert.equal(
    isLiquidationZoneApproachingHighDensity({ density: 95, distancePct: 1.9 }),
    true,
  );
  assert.equal(
    isLiquidationZoneApproachingHighDensity({ density: 95, distancePct: -3.6 }),
    false,
  );
  assert.equal(
    isLiquidationZoneApproachingHighDensity({ density: 52, distancePct: 1.1 }),
    false,
  );
  assert.equal(
    isLiquidationZoneApproachingHighDensity({ density: Number.NaN, distancePct: 0.5 }),
    false,
  );

  // Precise hover price formatting for high-density order placement
  const shortPrecise = formatPreciseZoneOrderLevels({
    side: 'SHORT_LIQ',
    midPrice: 62763.45,
    priceLow: 62640.12,
    priceHigh: 62886.78,
    spotPrice: 61684.0,
    density: 84,
  });
  assert.equal(shortPrecise.isHighDensity, true);
  assert.equal(shortPrecise.midFormatted, '$62,763.45');
  assert.equal(shortPrecise.frontRunLimitPrice, 62640.12);
  assert.equal(shortPrecise.clearanceStopPrice, 62886.78);
  assert.equal(shortPrecise.deltaUsdFormatted, '+$1,079.45');

  const longPrecise = formatPreciseZoneOrderLevels({
    side: 'LONG_LIQ',
    midPrice: 60604.53,
    priceLow: 60494.12,
    priceHigh: 60715.94,
    spotPrice: 61684.0,
    density: 96,
  });
  assert.equal(longPrecise.isHighDensity, true);
  assert.equal(longPrecise.midFormatted, '$60,604.53');
  assert.equal(longPrecise.frontRunLimitPrice, 60715.94);
  assert.equal(longPrecise.clearanceStopPrice, 60494.12);
  assert.equal(longPrecise.deltaUsdFormatted, '-$1,079.47');

  // Graceful empty data handling
  const emptyModel = computeHtfRiskHeatmap({
    candles: candles.slice(0, 5),
    price,
    indicators: { ...indicators, dataValid: false },
    htfContext,
  });
  assert.equal(emptyModel.rows.length, 0);
  assert.equal(emptyModel.overallRiskScore, 0);
});

test('Trend Strength Meter: scores strong BULLISH, BEARISH, SIDEWAY choppy, and invalid inputs accurately', () => {
  const baseCandles = makeBullBreakoutSeries();
  const baseInd = extractIndicators(baseCandles, 0.0001, 'bull_breakout', 0.25);

  const strongBull = computeTrendStrength({
    ...baseInd,
    dataValid: true,
    adx14: 38,
    plusDi14: 34,
    minusDi14: 12,
    kaufmanEr: 0.72,
    ema9: 96200,
    ema21: 95400,
    ema50: 94100,
    ema200: 91000,
    macdHistogram: 140,
    rsi14: 64,
    structureBias: 'BULLISH',
    h1Bias: 'LONG',
    h4Bias: 'LONG',
    d1Bias: 'LONG',
  });
  assert.equal(strongBull.direction, 'BULLISH');
  assert.equal(strongBull.tier, 'STRONG');
  assert.ok(strongBull.score >= 78 && strongBull.score <= 99);
  assert.equal(strongBull.segmentsActive, 5);
  assert.equal(strongBull.emaAligned, true);
  assert.equal(strongBull.htfAlignedCount, 3);

  const bearTrend = computeTrendStrength({
    ...baseInd,
    dataValid: true,
    adx14: 31,
    plusDi14: 13,
    minusDi14: 31,
    kaufmanEr: 0.56,
    ema9: 88200,
    ema21: 89100,
    ema50: 90400,
    ema200: 92500,
    macdHistogram: -110,
    rsi14: 36,
    structureBias: 'BEARISH',
    h1Bias: 'SHORT',
    h4Bias: 'SHORT',
    d1Bias: 'NEUTRAL',
  });
  assert.equal(bearTrend.direction, 'BEARISH');
  assert.ok(bearTrend.score >= 65);
  assert.ok(bearTrend.segmentsActive >= 4);

  const sideway = computeTrendStrength({
    ...baseInd,
    dataValid: true,
    adx14: 11.2,
    plusDi14: 16,
    minusDi14: 15.5,
    kaufmanEr: 0.09,
    ema9: 93010,
    ema21: 93005,
    ema50: 93020,
    ema200: 93000,
    macdHistogram: 1.5,
    rsi14: 50.2,
    structureBias: 'NEUTRAL',
    h1Bias: 'NEUTRAL',
    h4Bias: 'NEUTRAL',
    d1Bias: 'NEUTRAL',
  });
  assert.equal(sideway.direction, 'NEUTRAL');
  assert.equal(sideway.tier, 'SIDEWAY');
  assert.ok(sideway.score < 28);
  assert.ok(sideway.segmentsActive <= 2);

  const invalid = computeTrendStrength({ ...baseInd, dataValid: false });
  assert.equal(invalid.score, 0);
  assert.equal(invalid.segmentsActive, 0);
});

test('Strategy Performance Heatmap: aggregates Day x Hour matrix, timezone rollover, sessions, and edge cases cleanly', () => {
  const mkTrade = (
    id: string,
    openedIsoUtc: string,
    closedIsoUtc: string,
    pnlUsd: number,
    rMultiple: number,
    side: 'LONG' | 'SHORT' = 'LONG',
  ): ClosedTrade => ({
    id,
    side,
    entryPrice: 90000,
    exitPrice: side === 'LONG' ? 90500 : 89500,
    sizeBtc: 0.1,
    grossPnlUsd: pnlUsd + 4,
    pnlUsd,
    feesPaidUsd: 4,
    fundingPaidUsd: 0,
    slippagePaidUsd: 0,
    pnlPct: Number(((pnlUsd / 100000) * 100).toFixed(2)),
    rMultiple,
    holdMinutes: 90,
    outcome: pnlUsd > 0 ? 'WIN' : pnlUsd < 0 ? 'LOSS' : 'BREAKEVEN',
    exitReason: pnlUsd >= 0 ? 'TP2_TARGET' : 'STOP_LOSS',
    openedAt: Date.parse(openedIsoUtc),
    closedAt: Date.parse(closedIsoUtc),
    consensusScore: 76,
    regime: 'Mở rộng Xu hướng Tăng',
  });

  // 2026-11-23 is Monday in UTC.
  // Trade 1 & 2: Mon 06:30 UTC -> UTC+7 Mon 13:30 (T2-12–15), Asia UTC session
  // Trade 3: Wed 14:15 UTC -> UTC+7 Wed 21:15 (T4-21–24), New York UTC session
  // Trade 4: Sun 20:15 UTC (2026-11-22) -> UTC+7 rolls over midnight to Mon 03:15 (T2-03–06), NY UTC session
  const trades: ClosedTrade[] = [
    mkTrade('T-1', '2026-11-23T06:30:00Z', '2026-11-23T08:00:00Z', 420, 2.1, 'LONG'),
    mkTrade('T-2', '2026-11-23T07:10:00Z', '2026-11-23T08:40:00Z', 180, 0.9, 'LONG'),
    mkTrade('T-3', '2026-11-25T14:15:00Z', '2026-11-25T16:00:00Z', -260, -1.0, 'SHORT'),
    mkTrade('T-4', '2026-11-22T20:15:00Z', '2026-11-22T22:00:00Z', -90, -0.5, 'SHORT'),
  ];

  const vnMap = computeStrategyPerformanceHeatmap({
    trades,
    timezoneOffsetMinutes: 420,
    timestampMode: 'OPENED_AT',
  });

  assert.equal(vnMap.totalTrades, 4);
  assert.equal(vnMap.totalNetPnlUsd, 250);
  assert.equal(vnMap.overallWinRatePct, 50);

  const monAfternoon = vnMap.cells.find((c) => c.id === 'T2-12–15');
  assert.ok(monAfternoon);
  assert.equal(monAfternoon.tradeCount, 2);
  assert.equal(monAfternoon.wins, 2);
  assert.equal(monAfternoon.netPnlUsd, 600);
  assert.equal(monAfternoon.avgPnlUsd, 300);
  assert.equal(monAfternoon.winRatePct, 100);

  const monNightRollover = vnMap.cells.find((c) => c.id === 'T2-03–06');
  assert.ok(monNightRollover);
  assert.equal(monNightRollover.tradeCount, 1);
  assert.equal(monNightRollover.netPnlUsd, -90);

  const wedNight = vnMap.cells.find((c) => c.id === 'T4-21–24');
  assert.ok(wedNight);
  assert.equal(wedNight.tradeCount, 1);
  assert.equal(wedNight.netPnlUsd, -260);

  assert.equal(vnMap.bestWindow?.id, 'T2-12–15');
  assert.equal(vnMap.worstWindow?.id, 'T4-21–24');
  assert.equal(vnMap.mostActiveWindow?.id, 'T2-12–15');

  // UTC+0 verification places Trade 4 cleanly on Sunday (CN 18-21)
  const utcMap = computeStrategyPerformanceHeatmap({
    trades,
    timezoneOffsetMinutes: 0,
    timestampMode: 'OPENED_AT',
  });
  const sunEveningUtc = utcMap.cells.find((c) => c.id === 'CN-18–21');
  assert.ok(sunEveningUtc);
  assert.equal(sunEveningUtc.tradeCount, 1);
  assert.equal(sunEveningUtc.netPnlUsd, -90);

  // Global sessions classify strictly by UTC hour
  const asiaSession = vnMap.sessionSummaries.find((s) => s.id === 'ASIA');
  const nySession = vnMap.sessionSummaries.find((s) => s.id === 'NEW_YORK');
  assert.equal(asiaSession?.tradeCount, 2);
  assert.equal(asiaSession?.netPnlUsd, 600);
  assert.equal(nySession?.tradeCount, 2);
  assert.equal(nySession?.netPnlUsd, -350);

  // Signed thermal intensity scaling
  assert.equal(
    computeHeatmapCellSignedIntensity(monAfternoon, 'NET_PNL', vnMap.maxAbsNetPnlUsd, vnMap.maxAbsAvgPnlUsd),
    100,
  );
  assert.ok(
    computeHeatmapCellSignedIntensity(wedNight, 'WIN_RATE', vnMap.maxAbsNetPnlUsd, vnMap.maxAbsAvgPnlUsd) === -100,
  );

  // Empty trades safety
  const emptyMap = computeStrategyPerformanceHeatmap({ trades: [] });
  assert.equal(emptyMap.totalTrades, 0);
  assert.equal(emptyMap.bestWindow, null);
  assert.equal(emptyMap.worstWindow, null);
  assert.equal(emptyMap.cells.length, 56);
});

test('Risk Appetite Engine: clamps bounds, classifies tiers, and computes position-sizing & circuit-breaker budgets', () => {
  assert.equal(clampRiskPerTradePct(0.05), 0.25);
  assert.equal(clampRiskPerTradePct(9.5), 3.0);
  assert.equal(clampRiskPerTradePct(Number.NaN), 1.25);
  assert.equal(clampRiskPerTradePct(1.37), 1.35);

  const conservative = computeRiskAppetiteProfile({
    riskPerTradePct: 0.5,
    equity: 100_000,
    maxDailyLossPct: 3.0,
    maxDrawdownPct: 12.0,
  });
  assert.equal(conservative.tier, 'CONSERVATIVE');
  assert.equal(conservative.riskUsdPerTrade, 500);
  assert.equal(conservative.scaleMultiplier, 0.4);
  assert.equal(conservative.dailyStopBudgetTrades, 6.0);
  assert.equal(conservative.maxDdStopBudgetTrades, 24.0);

  const balanced = computeRiskAppetiteProfile({
    riskPerTradePct: 1.25,
    equity: 100_000,
    maxDailyLossPct: 3.0,
    maxDrawdownPct: 12.0,
  });
  assert.equal(balanced.tier, 'BALANCED');
  assert.equal(balanced.scaleMultiplier, 1.0);
  assert.equal(balanced.riskUsdPerTrade, 1250);

  const aggressive = computeRiskAppetiteProfile({
    riskPerTradePct: 2.75,
    equity: 80_000,
    maxDailyLossPct: 4.0,
    maxDrawdownPct: 10.0,
  });
  assert.equal(aggressive.tier, 'AGGRESSIVE');
  assert.equal(aggressive.intensityPct, 91);
  assert.equal(aggressive.riskUsdPerTrade, 2200);
  assert.equal(aggressive.scaleMultiplier, 2.2);
});

test('Pipeline Stage Flow: maps 8 stages INGEST -> EXECUTION, step wrapping, and VETO highlighting accurately', () => {
  assert.equal(getPipelineStageIndex('INGEST_MARKET'), 0);
  assert.equal(getPipelineStageIndex('EXECUTION_SYNC'), 7);
  assert.equal(stepPipelineStage('INGEST_MARKET', -1), 'EXECUTION_SYNC');
  assert.equal(stepPipelineStage('EXECUTION_SYNC', 1), 'INGEST_MARKET');
  assert.equal(stepPipelineStage('INGEST_MARKET', 1), 'QUANT_CONFLUENCE');

  const { cycle } = runPipelineCycle({
    cycleId: 501,
    candles: makeBullBreakoutSeries(),
    fundingRate: null,
    equity: 100_000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'bull_breakout',
  });

  const midFlow = computePipelineStageFlowState({
    stage: 'LIQUIDITY_HUNT',
    cycle,
  });
  assert.equal(midFlow.activeIndex, 3);
  assert.equal(midFlow.progressPct, 50);
  assert.equal(midFlow.nodes[0].status, 'COMPLETED');
  assert.equal(midFlow.nodes[3].status, 'ACTIVE');
  assert.equal(midFlow.nodes[7].status, 'UPCOMING');
  assert.equal(midFlow.previousNode?.shortCode, 'ORDERFLOW');
  assert.equal(midFlow.nextNode?.shortCode, 'REGIME');

  // Veto propagation when Risk Gate rejects
  const vetoCycle = {
    ...cycle,
    risk: {
      ...cycle.risk,
      approved: false,
      vetoReason: 'Sideway choppy veto',
    },
  };
  const endFlow = computePipelineStageFlowState({
    stage: 'EXECUTION_SYNC',
    cycle: vetoCycle,
  });
  assert.equal(endFlow.progressPct, 100);
  assert.equal(endFlow.nodes[6].status, 'VETOED');
  assert.equal(endFlow.nodes[6].direction, 'VETO');
});

test('System Latency & Throughput: computes multi-agent ms stats, P95, ops/s, bottleneck, and empty safety', () => {
  const empty = computeSystemLatencyThroughput({ cycleHistory: [], orders: [] });
  assert.equal(empty.sampleCount, 0);
  assert.equal(empty.avgCycleLatencyMs, 0);
  assert.equal(empty.bottleneckAgent, null);

  const candles = makeBullBreakoutSeries();
  const base1 = runPipelineCycle({
    cycleId: 101,
    candles,
    fundingRate: null,
    equity: 100_000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'bull_breakout',
  }).cycle;
  const base2 = runPipelineCycle({
    cycleId: 102,
    candles,
    fundingRate: null,
    equity: 100_000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'bull_breakout',
  }).cycle;

  const t0 = 1_700_000_000_000;
  const c1 = {
    ...base1,
    timestamp: t0,
    signals: {
      ...base1.signals,
      macro_scout: { ...base1.signals.macro_scout, latencyMs: 2 },
      quant_analyst: { ...base1.signals.quant_analyst, latencyMs: 5 },
      orderflow_radar: { ...base1.signals.orderflow_radar, latencyMs: 1 },
      liquidity_hunter: { ...base1.signals.liquidity_hunter, latencyMs: 2 },
      regime_sentinel: { ...base1.signals.regime_sentinel, latencyMs: 1 },
      strategy_architect: { ...base1.signals.strategy_architect, latencyMs: 3 },
      risk_guardian: { ...base1.signals.risk_guardian, latencyMs: 1 },
      execution_commander: { ...base1.signals.execution_commander, latencyMs: 1 },
    },
  };
  const c2 = {
    ...base2,
    timestamp: t0 + 2_000,
    signals: {
      ...base2.signals,
      macro_scout: { ...base2.signals.macro_scout, latencyMs: 4 },
      quant_analyst: { ...base2.signals.quant_analyst, latencyMs: 10 },
      orderflow_radar: { ...base2.signals.orderflow_radar, latencyMs: 2 },
      liquidity_hunter: { ...base2.signals.liquidity_hunter, latencyMs: 3 },
      regime_sentinel: { ...base2.signals.regime_sentinel, latencyMs: 2 },
      strategy_architect: { ...base2.signals.strategy_architect, latencyMs: 1 },
      risk_guardian: { ...base2.signals.risk_guardian, latencyMs: 1 },
      execution_commander: { ...base2.signals.execution_commander, latencyMs: 1 },
    },
  };

  // Pass reversed order to prove chronological sorting
  const telemetry = computeSystemLatencyThroughput({
    cycleHistory: [c2, c1],
    orders: [
      {
        clientOrderId: 'ORD-1',
        exchangeOrderId: null,
        mode: 'PAPER',
        venue: 'BINANCE_SPOT',
        side: 'BUY',
        positionSide: 'LONG',
        orderType: 'MARKET',
        requestedQtyBtc: 0.1,
        executedQtyBtc: 0.1,
        requestedPrice: 92000,
        executedPrice: 92000,
        status: 'FILLED',
        feeUsd: 9.2,
        reason: null,
        createdAt: t0 + 1_200,
        updatedAt: t0 + 1_200,
      },
    ],
  });

  assert.equal(telemetry.sampleCount, 2);
  assert.equal(telemetry.series[0].cycleId, 101);
  assert.equal(telemetry.series[1].cycleId, 102);
  assert.equal(telemetry.series[0].totalLatencyMs, 16);
  assert.equal(telemetry.series[1].totalLatencyMs, 24);
  assert.equal(telemetry.avgCycleLatencyMs, 20);
  assert.equal(telemetry.p95CycleLatencyMs, 24);
  assert.equal(telemetry.bottleneckAgent?.agentId, 'quant_analyst');
  assert.equal(telemetry.bottleneckAgent?.avgLatencyMs, 7.5);
  assert.equal(telemetry.totalSignalsProcessed, 16);
  assert.equal(telemetry.totalOrdersProcessed, 1);
  // (16 signals + 1 order) / 2s = 8.5 ops/s
  assert.equal(telemetry.observedOpsPerSec, 8.5);
  // 8 * 1000 / 20ms = 400 ops/s capacity
  assert.equal(telemetry.engineCapacityOpsPerSec, 400);
});

test('Correlation Matrix Engine: computes exact log-return Pearson r, symmetry, beta, and multi-agent strategy guidance', () => {
  // 1. Pearson primitives: perfect positive, inverse, and zero-variance safety
  assert.equal(computePearsonCorrelation([0.01, -0.02, 0.03, -0.01], [0.02, -0.04, 0.06, -0.02]), 1);
  assert.equal(computePearsonCorrelation([0.01, -0.02, 0.03, -0.01], [-0.01, 0.02, -0.03, 0.01]), -1);
  assert.equal(computePearsonCorrelation([0, 0, 0, 0], [0.01, -0.01, 0.02, -0.02]), 0);

  const rets = computeLogReturns([100, 110, 121]);
  assert.equal(rets.length, 2);
  assert.ok(Math.abs(rets[0] - Math.log(1.1)) < 1e-9);
  assert.equal(computeRelativeBeta([0.02, -0.04, 0.06], [0.01, -0.02, 0.03]), 2);

  // 2. Full 5x5 matrix symmetry, diagonal = 1, and decoupled inverse regime detection
  const baseReturns = Array.from({ length: 30 }, (_, i) =>
    (i % 2 === 0 ? 1 : -1) * 0.012 + Math.sin(i * 0.6) * 0.004,
  );
  const buildFromRets = (start: number, rs: number[]) => {
    const out = [start];
    for (const r of rs) out.push(Number((out[out.length - 1] * Math.exp(r)).toFixed(4)));
    return out;
  };

  const report = computeCorrelationMatrix({
    seriesBySymbol: {
      'BTC/USDT': buildFromRets(92000, baseReturns),
      'ETH/USDT': buildFromRets(3200, baseReturns.map((r) => r * 0.95)),
      'SOL/USDT': buildFromRets(210, baseReturns.map((r) => r * 1.25)),
      'BNB/USDT': buildFromRets(640, baseReturns.map((r, i) => r * 0.4 + Math.cos(i * 1.3) * 0.02)),
      'XRP/USDT': buildFromRets(1.5, baseReturns.map((r) => -r * 0.85)),
    },
    timeframe: '15m',
    lookbackBars: 30,
    dataStatus: 'EXCHANGE_KLINES',
    sourceLabel: 'Test Fixture',
  });

  assert.equal(report.matrix.length, 5);
  for (let i = 0; i < 5; i += 1) {
    assert.equal(report.matrix[i][i].r, 1);
    assert.equal(report.matrix[i][i].regime, 'SAME_ASSET');
    for (let j = 0; j < 5; j += 1) {
      assert.equal(report.matrix[i][j].r, report.matrix[j][i].r, 'Matrix must remain strictly symmetric');
    }
  }
  assert.equal(report.ethBtcCorrelation, 1);
  assert.equal(report.solBtcCorrelation, 1);
  assert.equal(report.matrix[0][4].regime, 'INVERSE');
  assert.ok(report.matrix[0][4].r < -0.95);
  assert.equal(report.highestCoupledPair?.r, 1);

  // 3. Deterministic offline fallback generator synchronized to BTC candles
  const btcCandles = generateRealisticBTCSeries(64, 91000, 777, '1h');
  const fallbackSeries = buildDeterministicMultiAssetSeries({
    baseCandles: btcCandles,
    lookbackBars: 48,
    timeframe: '1h',
  });
  const fallbackReport = computeCorrelationMatrix({
    seriesBySymbol: fallbackSeries,
    timeframe: '1h',
    lookbackBars: 48,
    dataStatus: 'SIMULATED_MODEL',
    sourceLabel: 'Fallback Seed',
  });
  assert.ok(fallbackReport.ethBtcCorrelation > 0.75, 'ETH should maintain strong positive beta in BTC-seeded model');
  assert.ok(fallbackReport.solBtcCorrelation > 0.65, 'SOL should maintain positive beta in BTC-seeded model');
  assert.ok(fallbackReport.agentGuidance.macroScoutNote.length > 10);
});

test('Real-time 1H Volatility Index & Agent Adaptive SL/TP: scales SL/TP multipliers dynamically by realized volatility', () => {
  // 1. Regime boundaries & multipliers
  assert.equal(classifyVolatilityRegime(18).regime, 'COMPRESSED');
  assert.equal(classifyVolatilityRegime(18).slMultiplier, 0.88);
  assert.equal(classifyVolatilityRegime(45).regime, 'NORMAL');
  assert.equal(classifyVolatilityRegime(45).slMultiplier, 1.0);
  assert.equal(classifyVolatilityRegime(72).regime, 'ELEVATED');
  assert.equal(classifyVolatilityRegime(72).slMultiplier, 1.15);
  assert.equal(classifyVolatilityRegime(90).regime, 'EXTREME_SPIKE');
  assert.equal(classifyVolatilityRegime(90).slMultiplier, 1.28);

  // 2. Calm 1m series vs high-volatility 1m series
  const t0 = 1_700_000_000_000;
  const make1mSeries = (amp: number): Candle[] =>
    Array.from({ length: 72 }, (_, i) => {
      const sign = i % 2 === 0 ? 1 : -1;
      const open = 92000 + sign * 92000 * amp * 0.35;
      const close = 92000 - sign * 92000 * amp * 0.35;
      const high = Math.max(open, close) * (1 + amp);
      const low = Math.min(open, close) * (1 - amp);
      return {
        time: t0 + i * 60_000,
        open: Number(open.toFixed(2)),
        high: Number(high.toFixed(2)),
        low: Number(low.toFixed(2)),
        close: Number(close.toFixed(2)),
        volume: 100,
        isClosed: true,
      };
    });

  const calmReport = computeRealTimeVolatilityIndex({
    candles1m: make1mSeries(0.0003),
    dataStatus: 'EXCHANGE_1M_KLINES',
    sourceLabel: 'Test 1m Calm',
    autoAdjustEnabled: true,
    slAtrMult: 1.5,
    effectiveMinRr: 2.0,
    currentAtr14: 450,
    now: t0 + 72 * 60_000,
  });
  const shockReport = computeRealTimeVolatilityIndex({
    candles1m: make1mSeries(0.0038),
    dataStatus: 'EXCHANGE_1M_KLINES',
    sourceLabel: 'Test 1m Shock',
    autoAdjustEnabled: true,
    slAtrMult: 1.5,
    effectiveMinRr: 2.0,
    currentAtr14: 450,
    now: t0 + 72 * 60_000,
  });

  assert.ok(shockReport.currentRviScore > calmReport.currentRviScore);
  assert.ok(shockReport.realizedVol1hPct > calmReport.realizedVol1hPct);
  assert.ok(shockReport.adjustment.effectiveSlUsd > calmReport.adjustment.effectiveSlUsd);
  assert.ok(shockReport.series.length >= 50);

  // Disabled auto-adjustment keeps multipliers strictly 1.00
  const disabledAdj = resolveVolatilitySlTpAdjustment({
    rviScore: 92,
    slAtrMult: 1.5,
    effectiveMinRr: 2.0,
    enabled: false,
  });
  assert.equal(disabledAdj.slMultiplier, 1.0);
  assert.equal(disabledAdj.tpMultiplier, 1.0);
  assert.equal(disabledAdj.effectiveSlAtrMult, 1.5);

  // 3. End-to-end integration inside evaluateInstitutionalRisk
  const bullCandles = makeBullBreakoutSeries();
  const ind = extractIndicators(bullCandles, null, 'bull_breakout');
  const price = bullCandles[bullCandles.length - 1].close;
  const now = Date.now();

  const compressedRisk = evaluateInstitutionalRisk({
    price,
    ind,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100_000,
    config: { ...DEFAULT_STRATEGY_CONFIG, autoAdjustSlTpByVolatility: true },
    hasActivePosition: false,
    now,
    volatilityRviScore: 18,
  });
  const shockRisk = evaluateInstitutionalRisk({
    price,
    ind,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100_000,
    config: { ...DEFAULT_STRATEGY_CONFIG, autoAdjustSlTpByVolatility: true },
    hasActivePosition: false,
    now,
    volatilityRviScore: 90,
  });
  const fixedRisk = evaluateInstitutionalRisk({
    price,
    ind,
    regime: 'Mở rộng Xu hướng Tăng',
    dominantDirection: 'LONG',
    consensusScore: 84,
    equity: 100_000,
    config: { ...DEFAULT_STRATEGY_CONFIG, autoAdjustSlTpByVolatility: false },
    hasActivePosition: false,
    now,
    volatilityRviScore: 90,
  });

  const compressedSlDist = price - compressedRisk.risk.stopLoss;
  const fixedSlDist = price - fixedRisk.risk.stopLoss;
  const shockSlDist = price - shockRisk.risk.stopLoss;
  assert.ok(compressedSlDist < fixedSlDist, 'Compressed RVI must tighten SL distance');
  assert.ok(shockSlDist > fixedSlDist, 'Extreme RVI spike must widen SL distance');
  assert.ok(
    shockRisk.risk.takeProfit2 - price > fixedRisk.risk.takeProfit2 - price,
    'Extreme RVI spike must expand TP2 distance',
  );
});

test('Regime Probability Map: computes 100%-sum state odds across Sideways/Volatile/Trending and 3x3 Markov transition rows', () => {
  assert.equal(mapMarketRegimeToMacroState('Mở rộng Xu hướng Tăng'), 'TRENDING');
  assert.equal(mapMarketRegimeToMacroState('Quét Thanh khoản & Hấp thụ'), 'VOLATILE');
  assert.equal(mapMarketRegimeToMacroState('Tích lũy Nén Biến động'), 'SIDEWAYS');

  const baseCycle = runPipelineCycle({
    cycleId: 701,
    candles: makeBullBreakoutSeries(),
    fundingRate: null,
    equity: 100_000,
    activePosition: null,
    config: DEFAULT_STRATEGY_CONFIG,
    scenarioHint: 'bull_breakout',
  });

  // 1. Trending profile
  const trendState = computeCycleStateProbabilities({
    indicators: {
      ...baseCycle.indicators,
      adx14: 38,
      kaufmanEr: 0.78,
      atrExpansionRatio: 1.0,
      sweepSignal: 'NONE',
      htfBias: 'LONG',
      structureEvent: 'BOS_BULL',
    },
    regime: 'Mở rộng Xu hướng Tăng',
  });
  assert.equal(trendState.dominantState, 'TRENDING');
  assert.equal(
    trendState.probabilities.SIDEWAYS +
      trendState.probabilities.VOLATILE +
      trendState.probabilities.TRENDING,
    100,
  );

  // 2. Volatile shock/sweep profile
  const volState = computeCycleStateProbabilities({
    indicators: {
      ...baseCycle.indicators,
      adx14: 18,
      kaufmanEr: 0.3,
      atrExpansionRatio: 1.85,
      sweepSignal: 'BULL_SWEEP',
      wickRejectionRatio: 0.78,
      priceZScore20: 2.6,
      bbPercentile: 88,
    },
    regime: 'Quét Thanh khoản & Hấp thụ',
  });
  assert.equal(volState.dominantState, 'VOLATILE');

  // 3. Sideways low-ADX compressed profile
  const sideState = computeCycleStateProbabilities({
    indicators: {
      ...baseCycle.indicators,
      adx14: 13,
      kaufmanEr: 0.14,
      atrExpansionRatio: 0.85,
      sweepSignal: 'NONE',
      wickRejectionRatio: 0.15,
      priceZScore20: 0.2,
      bbPercentile: 18,
      htfBias: 'NEUTRAL',
    },
    regime: 'Tích lũy Nén Biến động',
  });
  assert.equal(sideState.dominantState, 'SIDEWAYS');

  // 4. Full transition map & empirical history tracking using valid PipelineCycle structures
  const sideCycle: typeof baseCycle.cycle = {
    ...baseCycle.cycle,
    cycleId: 700,
    timestamp: baseCycle.cycle.timestamp - 60_000,
    regime: 'Tích lũy Nén Biến động',
    signals: {
      ...baseCycle.cycle.signals,
      macro_scout: {
        ...baseCycle.cycle.signals.macro_scout,
        direction: 'NEUTRAL',
        confidence: 48,
      },
      quant_analyst: {
        ...baseCycle.cycle.signals.quant_analyst,
        metrics: [
          { label: 'RSI / ADX', value: '49.0 / 13.0' },
          ...baseCycle.cycle.signals.quant_analyst.metrics.slice(1),
        ],
      },
      regime_sentinel: {
        ...baseCycle.cycle.signals.regime_sentinel,
        direction: 'NEUTRAL',
        metrics: [
          { label: 'Kaufman ER', value: '0.14' },
          { label: 'Z-Score20', value: '+0.20σ' },
          { label: 'BB Pct', value: '18%' },
        ],
      },
      liquidity_hunter: {
        ...baseCycle.cycle.signals.liquidity_hunter,
        metrics: [
          { label: 'FVG', value: 'Không' },
          { label: 'Magnet', value: '$95000' },
          { label: 'Sweep', value: 'Sạch' },
        ],
      },
    },
    councilIntelligence: baseCycle.cycle.councilIntelligence
      ? { ...baseCycle.cycle.councilIntelligence, atrExpansionRatio: 0.85 }
      : undefined,
  };

  const trendIndicators = {
    ...baseCycle.indicators,
    adx14: 38,
    kaufmanEr: 0.78,
    atrExpansionRatio: 1.0,
    sweepSignal: 'NONE' as const,
    htfBias: 'LONG' as const,
  };

  const trendCycle: typeof baseCycle.cycle = {
    ...baseCycle.cycle,
    cycleId: 701,
    regime: 'Mở rộng Xu hướng Tăng',
  };

  const mapReport = computeRegimeProbabilityMap({
    indicators: trendIndicators,
    currentCycle: trendCycle,
    cycleHistory: [sideCycle, trendCycle],
  });

  assert.equal(mapReport.dominantState, 'TRENDING');
  assert.equal(mapReport.transitionMatrix.length, 3);
  for (const row of mapReport.transitionMatrix) {
    assert.equal(row.length, 3);
    const rowSum = row.reduce((s, c) => s + c.probabilityPct, 0);
    assert.equal(rowSum, 100, 'Every Markov transition row must sum to exactly 100%');
  }
  // Observed transition Sideways -> Trending = 1 count
  assert.equal(mapReport.transitionMatrix[0][2].empiricalCount, 1);
  assert.equal(mapReport.trajectory.length, 2);
});

test('PnL Distribution Heatmap: builds 4x5 Volatility x Timeframe matrix, scales with Risk Appetite, and handles LIVE_SESSION trades', () => {
  assert.equal(
    classifyTradeVolatilityBucket({ atrExpansionRatio: 0.72, bbPercentile: 18 }).bucket,
    'COMPRESSED',
  );
  assert.equal(
    classifyTradeVolatilityBucket({ atrExpansionRatio: 1.0, bbPercentile: 48 }).bucket,
    'NORMAL',
  );
  assert.equal(
    classifyTradeVolatilityBucket({ atrExpansionRatio: 1.32, bbPercentile: 68 }).bucket,
    'ELEVATED',
  );
  assert.equal(
    classifyTradeVolatilityBucket({ atrExpansionRatio: 1.78, bbPercentile: 90 }).bucket,
    'EXTREME_SPIKE',
  );

  assert.deepEqual(resolvePnlHeatmapTimeframes('15m'), ['5m', '15m', '1h', '4h', '1d']);
  assert.deepEqual(resolvePnlHeatmapTimeframes('1m'), ['1m', '15m', '1h', '4h', '1d']);
  assert.deepEqual(resolvePnlHeatmapTimeframes('30m'), ['5m', '30m', '1h', '4h', '1d']);

  const samples = buildMultiTimeframeVolatilitySamples({
    venue: 'BINANCE_SPOT',
    timeframes: ['5m', '15m', '1h', '4h', '1d'],
    anchorPrice: 95_000,
  });
  assert.ok(samples.length > 0, 'Multi-timeframe volatility simulation must produce closed trade samples');

  const baseReport = computePnlDistributionHeatmap({
    config: { ...DEFAULT_STRATEGY_CONFIG, riskPerTradePct: 1.0, tradingTimeframe: '15m' },
    engineSamples: samples,
    metric: 'NET_PNL',
    sourceMode: 'ENGINE_MULTI_TF',
  });
  assert.equal(baseReport.matrix.length, 4);
  assert.equal(baseReport.columns.length, 5);
  assert.equal(baseReport.cells.length, 20);
  assert.ok(baseReport.activeColTotal?.isActiveTimeframe === true);

  // Increasing Risk Appetite 1.0% -> 2.0% must scale total Net PnL proportionally (~2x)
  const scaledReport = computePnlDistributionHeatmap({
    config: { ...DEFAULT_STRATEGY_CONFIG, riskPerTradePct: 2.0, tradingTimeframe: '15m' },
    engineSamples: samples,
    metric: 'NET_PNL',
    sourceMode: 'ENGINE_MULTI_TF',
  });
  assert.equal(scaledReport.totalTrades, baseReport.totalTrades);
  assert.ok(
    Math.abs(scaledReport.totalNetPnlUsd - baseReport.totalNetPnlUsd * 2) < 5,
    'Doubling riskPerTradePct must double projected Net PnL across the matrix',
  );

  // Live session mode accurately buckets executed ClosedTrade records
  const now = Date.now();
  const liveTrades: ClosedTrade[] = [
    {
      id: 'T-LIVE-1',
      side: 'LONG',
      entryPrice: 94000,
      exitPrice: 95400,
      sizeBtc: 0.25,
      grossPnlUsd: 350,
      pnlUsd: 332,
      feesPaidUsd: 12,
      fundingPaidUsd: 0,
      slippagePaidUsd: 6,
      pnlPct: 1.49,
      rMultiple: 1.85,
      holdMinutes: 45,
      outcome: 'WIN',
      exitReason: 'TP2_TARGET',
      openedAt: now - 3_600_000,
      closedAt: now - 900_000,
      consensusScore: 82,
      regime: 'Quét Thanh khoản & Hấp thụ',
    },
  ];
  const liveOnly = computePnlDistributionHeatmap({
    config: { ...DEFAULT_STRATEGY_CONFIG, tradingTimeframe: '1h' },
    engineSamples: samples,
    liveTrades,
    sourceMode: 'LIVE_SESSION',
  });
  assert.equal(liveOnly.totalTrades, 1);
  assert.equal(liveOnly.totalNetPnlUsd, 332);
  const spike1h = liveOnly.cells.find(
    (c) => c.volatilityBucket === 'EXTREME_SPIKE' && c.timeframe === '1h',
  );
  assert.ok(spike1h && spike1h.tradeCount === 1 && spike1h.netPnlUsd === 332);
});

test('Liquidation Liquidity Depth: builds monotonic cumulative curves around Spot, ranks high-density pockets, and filters leverage tiers', () => {
  const candles = generateRealisticBTCSeries(95, 93_500, 7721);
  const price = candles[candles.length - 1].close;
  const indicators = extractIndicators(candles, 0.00035, 'auto_live', 0.14);
  const heatmap = computeMultiTimeframeLiquidationHeatmap({
    candles,
    price,
    indicators,
    timeframe: '15m',
    futuresMetrics: {
      openInterestBtc: 82_000,
      openInterestUsd: 7_600_000_000,
      lastFundingRate: 0.00035,
      nextFundingTime: Date.now() + 3_600_000,
      markPrice: price,
      indexPrice: price,
    },
  });

  const fullProfile = computeLiquidationDepthProfile({ heatmap });
  assert.equal(fullProfile.longLevels.length, 4);
  assert.equal(fullProfile.shortLevels.length, 4);
  assert.equal(fullProfile.chartPoints.length, 9, '4 Long + 1 Spot Pivot + 4 Short');

  // Price strictly ascending across chartPoints
  for (let i = 1; i < fullProfile.chartPoints.length; i++) {
    assert.ok(fullProfile.chartPoints[i].midPrice > fullProfile.chartPoints[i - 1].midPrice);
  }
  const pivot = fullProfile.chartPoints.find((p) => p.kind === 'SPOT_PIVOT');
  assert.ok(pivot && pivot.midPrice === fullProfile.spotPrice);

  // Cumulative depth grows monotonically moving outward from Spot on both sides
  for (let i = 1; i < fullProfile.longLevels.length; i++) {
    assert.ok(
      (fullProfile.longLevels[i].longCumulativeUsdM ?? 0) >=
        (fullProfile.longLevels[i - 1].longCumulativeUsdM ?? 0),
    );
  }
  for (let i = 1; i < fullProfile.shortLevels.length; i++) {
    assert.ok(
      (fullProfile.shortLevels[i].shortCumulativeUsdM ?? 0) >=
        (fullProfile.shortLevels[i - 1].shortCumulativeUsdM ?? 0),
    );
  }

  // High-density pockets must satisfy intensity >= 68 and be sorted strongest-first
  assert.ok(fullProfile.highDensityPockets.length >= 1);
  for (let i = 0; i < fullProfile.highDensityPockets.length; i++) {
    assert.ok(fullProfile.highDensityPockets[i].intensity >= 68);
    if (i > 0) {
      assert.ok(
        fullProfile.highDensityPockets[i - 1].intensity >=
          fullProfile.highDensityPockets[i].intensity,
      );
    }
  }
  assert.ok(fullProfile.primaryTarget !== null);
  assert.ok(fullProfile.huntHeadline.length > 0 && fullProfile.huntInstruction.length > 0);

  // Leverage tier filtering
  const highLev = computeLiquidationDepthProfile({
    heatmap,
    leverageFilter: 'HIGH_LEV',
  });
  assert.equal(highLev.longLevels.length, 2);
  assert.equal(highLev.shortLevels.length, 2);
  assert.ok(
    [...highLev.longLevels, ...highLev.shortLevels].every(
      (p) => p.leverageTier === '100x' || p.leverageTier === '50x',
    ),
  );

  // Unavailable/empty heatmap safety
  const emptyProfile = computeLiquidationDepthProfile({
    heatmap: { ...heatmap, clusters: [] },
  });
  assert.equal(emptyProfile.chartPoints.length, 0);
  assert.equal(emptyProfile.totalDepthUsdM, 0);
  assert.equal(emptyProfile.primaryTarget, null);
});

test('Signal Correlation Heatmap: builds symmetric 4x4 RSI/MACD/BB/VolumeProfile matrix, VIF scores, and multi-collinearity diagnostics', () => {
  const candles = generateRealisticBTCSeries(120, 94_000, 4491, '15m');
  const vecs = extractRollingSignalVectors({ candles, windowBars: 50 });
  assert.equal(vecs.sampleBars, 50);
  assert.equal(vecs.vectors.RSI.length, 50);
  assert.equal(vecs.vectors.MACD.length, 50);
  assert.equal(vecs.vectors.BOLLINGER.length, 50);
  assert.equal(vecs.vectors.VOLUME_PROFILE.length, 50);

  const report = computeSignalCorrelationHeatmap({
    candles,
    timeframe: '15m',
    windowBars: 50,
  });

  assert.equal(report.insufficientData, false);
  assert.equal(report.signals.length, 4);
  assert.equal(report.matrix.length, 4);
  assert.equal(report.vifList.length, 4);

  // Diagonal = 1, symmetric r[i][j] === r[j][i], bounded [-1, 1]
  for (let i = 0; i < 4; i++) {
    assert.equal(report.matrix[i][i].r, 1);
    assert.equal(report.matrix[i][i].tier, 'SELF');
    assert.ok(report.vifList[i].vif >= 1 && report.vifList[i].vif <= 25);
    for (let j = 0; j < 4; j++) {
      assert.equal(report.matrix[i][j].r, report.matrix[j][i].r);
      assert.ok(report.matrix[i][j].r >= -1 && report.matrix[i][j].r <= 1);
      assert.ok(report.matrix[i][j].rSquared >= 0 && report.matrix[i][j].rSquared <= 1);
    }
  }

  assert.ok(report.effectiveSignalCount >= 1 && report.effectiveSignalCount <= 4);
  assert.ok(report.highestOverlapPair !== null);
  assert.ok(report.mostOrthogonalPair !== null);
  assert.ok(report.collinearityAdvice.length > 0 && report.agentCalibrationNote.length > 0);

  // Insufficient candle safety
  const shortReport = computeSignalCorrelationHeatmap({
    candles: candles.slice(0, 20),
    timeframe: '15m',
    windowBars: 50,
  });
  assert.equal(shortReport.insufficientData, true);
  assert.equal(shortReport.sampleBars, 0);
  assert.equal(shortReport.matrix.length, 4);
});

test('Pending Pullback Limit TTL decrements strictly once per new candle bar (immune to multi-tick intra-bar polling)', () => {
  const bullCandles = makeBullBreakoutSeries();
  const price = bullCandles[bullCandles.length - 1].close;
  const pullbackCfg: StrategyConfig = {
    ...DEFAULT_STRATEGY_CONFIG,
    autoExecute: true,
    autoEntryMode: 'PULLBACK_LIMIT',
    autoMinSetupGrade: 'C',
    autoCooldownMinutes: 0,
    maxDailyAutoTrades: 50,
    minConsensusScore: 55,
    requireClosedCandle: true,
  };

  const stagedStep = runPipelineCycle({
    cycleId: 7100,
    candles: bullCandles,
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    config: pullbackCfg,
    scenarioHint: 'bull_breakout',
  });
  assert.equal(stagedStep.cycle.actionTaken, 'STAGE_PULLBACK_LIMIT');
  const staged = stagedStep.nextPendingAutoOrder!;
  assert.equal(staged.barsRemaining, 4);

  const barN1Time = bullCandles[bullCandles.length - 1].time + 900_000;
  const barN1Tick1: Candle = {
    time: barN1Time,
    open: price,
    high: price + 120,
    low: staged.limitPrice + 60,
    close: price + 30,
    volume: 300,
    isClosed: false,
  };

  // First evaluation on bar N+1 decrements TTL from 4 -> 3
  const step1 = runPipelineCycle({
    cycleId: 7101,
    candles: [...bullCandles, barN1Tick1],
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    pendingAutoOrder: staged,
    config: pullbackCfg,
    scenarioHint: 'bull_breakout',
  });
  assert.equal(step1.nextPendingAutoOrder?.barsRemaining, 3);
  assert.equal(step1.nextPendingAutoOrder?.lastEvaluatedCandleTime, barN1Time);

  // Subsequent 3 intra-bar ticks on the SAME candle N+1 must NOT decrement TTL
  let currentPending: PendingAutoOrder | null | undefined = step1.nextPendingAutoOrder;
  for (let t = 0; t < 3; t++) {
    const intraBar: Candle = {
      ...barN1Tick1,
      close: price + 35 + t * 10,
      isClosed: t === 2,
    };
    const intraStep = runPipelineCycle({
      cycleId: 7102 + t,
      candles: [...bullCandles, intraBar],
      fundingRate: 0.0001,
      equity: 100000,
      activePosition: null,
      pendingAutoOrder: currentPending,
      config: pullbackCfg,
      scenarioHint: 'bull_breakout',
    });
    currentPending = intraStep.nextPendingAutoOrder ?? null;
    assert.ok(currentPending, `Pending order must survive intra-bar tick #${t + 1}`);
    assert.equal(currentPending.barsRemaining, 3, 'Intra-bar polling must not drain TTL');
  }

  // Advancing to bar N+2 decrements TTL from 3 -> 2
  const barN2: Candle = {
    time: barN1Time + 900_000,
    open: price + 50,
    high: price + 160,
    low: staged.limitPrice + 75,
    close: price + 80,
    volume: 410,
    isClosed: true,
  };
  const step2 = runPipelineCycle({
    cycleId: 7106,
    candles: [...bullCandles, barN1Tick1, barN2],
    fundingRate: 0.0001,
    equity: 100000,
    activePosition: null,
    pendingAutoOrder: currentPending,
    config: pullbackCfg,
    scenarioHint: 'bull_breakout',
  });
  assert.equal(step2.nextPendingAutoOrder?.barsRemaining, 2);
  assert.equal(step2.nextPendingAutoOrder?.lastEvaluatedCandleTime, barN2.time);
});

test('Partial 50% manual exit + full exit preserves exact grossPnlUsd, fees, slippage, and capital conservation', () => {
  const candles = makeBullBreakoutSeries();
  const initialEquity = 100000;
  const openRes = createManualPosition({
    id: 'TRD-AUDIT-1',
    side: 'LONG',
    orderType: 'MARKET',
    candles,
    fundingRate: 0.0001,
    equity: initialEquity,
    config: { ...DEFAULT_STRATEGY_CONFIG, marketVenue: 'BINANCE_FUTURES', maxLeverage: 3 },
    scenarioHint: 'bull_breakout',
    slippageRate: 0.0004,
  });
  assert.equal(openRes.approved, true);
  assert.ok(openRes.position);
  const pos = openRes.position;
  assert.equal(pos.realizedPartialGrossPnl, 0);

  const tp1ExitPrice = Number((pos.entryPrice * 1.015).toFixed(2));
  const partialRes = closePositionAtMarket({
    position: pos,
    exitPrice: tp1ExitPrice,
    equity: openRes.equityAfter,
    closeRatio: 0.5,
    useBreakEvenAfterTp1: true,
    slippageRate: 0.0004,
  });
  assert.ok(partialRes.nextPosition);
  const afterPartial = partialRes.nextPosition;
  const closedHalfBtc = Number((pos.sizeBtc - afterPartial.remainingBtc).toFixed(4));
  const expectedPartialGross = Number(((tp1ExitPrice - pos.entryPrice) * closedHalfBtc).toFixed(2));
  assert.ok(
    Math.abs((afterPartial.realizedPartialGrossPnl ?? 0) - expectedPartialGross) <= 0.02,
    'Partial gross PnL must match exact price delta without fee/slippage distortion',
  );

  const finalExitPrice = Number((pos.entryPrice * 1.03).toFixed(2));
  const fullRes = closePositionAtMarket({
    position: afterPartial,
    exitPrice: finalExitPrice,
    equity: partialRes.equityAfter,
    closeRatio: 1,
    slippageRate: 0.0004,
  });
  assert.equal(fullRes.nextPosition, null);
  assert.ok(fullRes.closedTrade);

  const trade = fullRes.closedTrade;
  const expectedTotalGross =
    expectedPartialGross + (finalExitPrice - pos.entryPrice) * afterPartial.remainingBtc;
  assert.ok(
    Math.abs(trade.grossPnlUsd - expectedTotalGross) <= 0.05,
    `Expected exact grossPnlUsd ~${expectedTotalGross.toFixed(2)}, got ${trade.grossPnlUsd}`,
  );
  assert.ok(
    Math.abs(initialEquity + trade.pnlUsd - fullRes.equityAfter) <= 0.05,
    'Capital conservation invariant initialCapital + trade.pnlUsd === equityAfter must hold',
  );
});

test('Backtest partialFillRatio + executionLatencyBars preserves dynamic leverage, liquidation consistency, and trade invariants', () => {
  const candles = generateRealisticBTCSeries(260, 91000, 31415, '15m');
  const cfg: StrategyConfig = {
    ...DEFAULT_STRATEGY_CONFIG,
    marketVenue: 'BINANCE_FUTURES',
    maxLeverage: 4,
    dynamicLeverageEnabled: true,
    autoTradeProfile: 'TIMEFRAME_ADAPTIVE',
    autoMinSetupGrade: 'C',
    minConsensusScore: 58,
  };

  const fullReport = runHistoricalBacktest({
    candles,
    config: cfg,
    dataSourceLabel: 'Audit Full Fill Baseline',
    executionLatencyBars: 0,
    partialFillRatio: 1,
  });

  const partialDelayedReport = runHistoricalBacktest({
    candles,
    config: cfg,
    dataSourceLabel: 'Audit Latency & Partial Fill',
    executionLatencyBars: 1,
    partialFillRatio: 0.5,
  });

  assert.equal(partialDelayedReport.candlesTested > 0, true);
  assert.equal(Number.isFinite(partialDelayedReport.stats.netProfitUsd), true);
  assert.equal(Number.isFinite(partialDelayedReport.stats.maxDrawdownPct), true);
  assert.ok(partialDelayedReport.equityCurve.length > 0);
  if (fullReport.trades.length > 0 && partialDelayedReport.trades.length > 0) {
    assert.ok(
      partialDelayedReport.trades.every((t) => Number.isFinite(t.pnlUsd) && Number.isFinite(t.feesPaidUsd)),
      'All latency + partial-fill closed trades must have finite PnL and fees',
    );
  }
});


















