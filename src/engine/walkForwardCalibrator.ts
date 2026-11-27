import { runFastWindowSimulation } from './backtestEngine';
import { sanitizeCandles, getTimeframeMeta } from './indicators';
import { DEFAULT_SLIPPAGE_RATE, normalizeAgentWeights } from './multiAgentEngine';
import type {
  AgentWeightCandidateSummary,
  Candle,
  ClosedTrade,
  MarketRegime,
  StrategyConfig,
  WalkForwardCalibrationReport,
  WalkForwardDriftStatus,
  WalkForwardWindowTelemetry,
} from './types';

function dominantRegimeOf(trades: ClosedTrade[]): MarketRegime | 'Chưa phân pha' {
  if (trades.length === 0) return 'Chưa phân pha';
  const counts = new Map<MarketRegime, number>();
  for (const t of trades) {
    counts.set(t.regime, (counts.get(t.regime) ?? 0) + 1);
  }
  let top: MarketRegime = trades[0].regime;
  let maxC = -1;
  for (const [r, c] of counts.entries()) {
    if (c > maxC) {
      maxC = c;
      top = r;
    }
  }
  return top;
}

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function computeCompositeCandidateScore(params: {
  expectancyR: number;
  profitFactor: number;
  winRatePct: number;
  maxDrawdownPct: number;
  tradesCount: number;
}): number {
  if (params.tradesCount === 0) return -999;
  const tradeConfidence = Math.min(1, params.tradesCount / 3);
  const pfBounded = Math.min(4.0, Math.max(0, params.profitFactor));
  const score =
    params.expectancyR * 35 +
    (pfBounded - 1.0) * 18 +
    (params.winRatePct - 45) * 0.45 -
    params.maxDrawdownPct * 1.15;
  return round2(score * tradeConfidence);
}

/**
 * Strictly Causal Rolling Walk-Forward Auto-Calibrator & Regime Parameter Drift Monitor.
 * Splits history into rolling evaluation windows (WF-1..WF-4) to detect alpha decay or regime shift,
 * then validates candidate 5-Agent weight profiles cleanly on Out-of-Sample holdout data.
 */
export function runWalkForwardAutoCalibrator(params: {
  candles: Candle[];
  config: StrategyConfig;
  fundingRate?: number;
  slippageRate?: number;
  windowCount?: number;
}): WalkForwardCalibrationReport {
  const {
    candles,
    config,
    fundingRate = config.marketVenue === 'BINANCE_FUTURES' ? 0.0001 : 0,
    slippageRate = DEFAULT_SLIPPAGE_RATE,
    windowCount = 4,
  } = params;

  const tfMeta = getTimeframeMeta(config.tradingTimeframe);
  const clean = sanitizeCandles(candles, tfMeta.stepMs).candles;
  const normCurrent = normalizeAgentWeights(config.agentWeights);
  const baseWeights = {
    macro_scout: round2(normCurrent.macro_scout / 100),
    quant_analyst: round2(normCurrent.quant_analyst / 100),
    orderflow_radar: round2(normCurrent.orderflow_radar / 100),
    liquidity_hunter: round2(normCurrent.liquidity_hunter / 100),
    regime_sentinel: round2(normCurrent.regime_sentinel / 100),
  };

  const fallbackCandidate: AgentWeightCandidateSummary = {
    id: 'current',
    name: 'Cấu hình Hiện tại',
    rationale: 'Giữ nguyên phân bổ trọng số 5 tác tử hiện hành.',
    weights: baseWeights,
    minConsensusScore: config.minConsensusScore,
    inSampleTrades: 0,
    inSampleExpectancyR: 0,
    oosTrades: 0,
    oosWinRatePct: 0,
    oosProfitFactor: 0,
    oosExpectancyR: 0,
    oosNetProfitUsd: 0,
    oosMaxDrawdownPct: 0,
    compositeScore: 0,
  };

  if (clean.length < 180) {
    return {
      available: false,
      candlesEvaluated: clean.length,
      driftStatus: 'INSUFFICIENT_DATA',
      driftHeadline: 'Chưa đủ chuỗi nến để kiểm định Walk-Forward trượt',
      driftNotes: `Cần tối thiểu 180 nến (hiện có ${clean.length} nến) để tách Train / Out-of-Sample và đo suy giảm Alpha.`,
      expectancySlopeR: 0,
      winRateDriftPct: 0,
      earlyDominantRegime: 'Chưa phân pha',
      latestDominantRegime: 'Chưa phân pha',
      regimeShifted: false,
      windows: [],
      candidates: [fallbackCandidate],
      currentCandidate: fallbackCandidate,
      recommendedCandidate: fallbackCandidate,
      hasBetterCalibration: false,
      oosExpectancyDeltaR: 0,
      oosWinRateDeltaPct: 0,
      oosNetProfitDeltaUsd: 0,
    };
  }

  // Step 1: Rolling Walk-Forward Sliding Windows (WF-1 oldest -> WF-N newest)
  const clampedWindows = Math.max(3, Math.min(5, Math.floor(windowCount)));
  const warmup = Math.min(55, Math.max(25, Math.floor(clean.length * 0.14)));
  const evalSpan = clean.length - warmup;
  const chunkSize = Math.max(32, Math.floor(evalSpan / clampedWindows));

  const windows: WalkForwardWindowTelemetry[] = [];
  for (let w = 0; w < clampedWindows; w++) {
    const evalStart = warmup + w * chunkSize;
    const evalEnd = w === clampedWindows - 1 ? clean.length : Math.min(clean.length, evalStart + chunkSize);
    if (evalEnd - evalStart < 20) continue;
    const sliceStart = Math.max(0, evalStart - warmup);
    const localWarmup = evalStart - sliceStart;
    const slice = clean.slice(sliceStart, evalEnd);

    const res = runFastWindowSimulation({
      candles: slice,
      config,
      fundingRate,
      slippageRate,
      warmupBars: localWarmup,
    });

    windows.push({
      windowIndex: w + 1,
      label: `WF-${w + 1}`,
      candlesCount: evalEnd - evalStart,
      tradesCount: res.stats.totalTrades,
      winRatePct: res.stats.winRatePct,
      profitFactor: res.stats.profitFactor,
      expectancyR: res.stats.expectancyR,
      netProfitUsd: res.stats.netProfitUsd,
      maxDrawdownPct: res.stats.maxDrawdownPct,
      buyHoldReturnPct: res.buyAndHoldReturnPct,
      alphaVsBuyHoldPct: round2(res.stats.totalPnlPct - res.buyAndHoldReturnPct),
      dominantRegime: dominantRegimeOf(res.trades),
    });
  }

  // Step 2: Alpha Decay & Regime Parameter Drift Diagnostics
  const activeWindows = windows.filter((w) => w.tradesCount > 0);
  const splitHalf = Math.max(1, Math.floor(windows.length / 2));
  const earlyWins = windows.slice(0, splitHalf);
  const lateWins = windows.slice(splitHalf);

  const avgOf = (arr: WalkForwardWindowTelemetry[], pick: (w: WalkForwardWindowTelemetry) => number) =>
    arr.length > 0 ? arr.reduce((sum, item) => sum + pick(item), 0) / arr.length : 0;

  const earlyExp = avgOf(earlyWins, (w) => w.expectancyR);
  const lateExp = avgOf(lateWins, (w) => w.expectancyR);
  const expectancySlopeR = round2(lateExp - earlyExp);

  const earlyWinRate = avgOf(earlyWins, (w) => w.winRatePct);
  const lateWinRate = avgOf(lateWins, (w) => w.winRatePct);
  const winRateDriftPct = round2(lateWinRate - earlyWinRate);

  const earlyDominantRegime =
    earlyWins.find((w) => w.dominantRegime !== 'Chưa phân pha')?.dominantRegime ?? 'Chưa phân pha';
  const latestDominantRegime =
    [...lateWins].reverse().find((w) => w.dominantRegime !== 'Chưa phân pha')?.dominantRegime ??
    'Chưa phân pha';
  const regimeShifted =
    earlyDominantRegime !== 'Chưa phân pha' &&
    latestDominantRegime !== 'Chưa phân pha' &&
    earlyDominantRegime !== latestDominantRegime;

  const totalTradesAcrossWf = windows.reduce((s, w) => s + w.tradesCount, 0);
  const latestWindow = windows[windows.length - 1];

  let driftStatus: WalkForwardDriftStatus = 'HEALTHY_ALPHA';
  let driftHeadline = 'Alpha Ổn định — Không Phát hiện Suy giảm Tham số';
  let driftNotes = `Chuỗi ${windows.length} cửa sổ Walk-Forward ghi nhận ${totalTradesAcrossWf} lệnh với độ dốc Expectancy ${expectancySlopeR >= 0 ? '+' : ''}${expectancySlopeR}R.`;

  if (totalTradesAcrossWf < 3 || activeWindows.length < 2) {
    driftStatus = 'INSUFFICIENT_DATA';
    driftHeadline = 'Mẫu Lệnh Cửa sổ Trượt Còn Mỏng';
    driftNotes = `Chỉ có ${totalTradesAcrossWf} lệnh qua ${windows.length} cửa sổ Walk-Forward. Khuyến nghị tải thêm 500–1,000 nến thực để hiệu chuẩn sâu.`;
  } else if (
    expectancySlopeR <= -0.35 ||
    (latestWindow && latestWindow.expectancyR < -0.15 && latestWindow.netProfitUsd < 0) ||
    winRateDriftPct <= -18
  ) {
    driftStatus = 'ALPHA_DECAY_ALERT';
    driftHeadline = 'Cảnh báo Suy giảm Alpha Theo Pha Thị trường (Alpha Decay)';
    driftNotes = `Expectancy R giảm ${expectancySlopeR}R (${winRateDriftPct >= 0 ? '+' : ''}${winRateDriftPct}% Win Rate) về các cửa sổ gần đây${
      regimeShifted ? ` khi regime chuyển từ ${earlyDominantRegime} → ${latestDominantRegime}` : ''
    }. Đề xuất tái cân bằng trọng số Agent.`;
  } else if (expectancySlopeR < -0.1 || winRateDriftPct <= -8 || regimeShifted) {
    driftStatus = 'MILD_DRIFT';
    driftHeadline = regimeShifted
      ? `Dịch chuyển Pha Thị trường: ${earlyDominantRegime} → ${latestDominantRegime}`
      : 'Phát hiện Trôi Tham số Nhẹ (Mild Drift)';
    driftNotes = `Độ dốc Expectancy ${expectancySlopeR >= 0 ? '+' : ''}${expectancySlopeR}R và biến thiên Win Rate ${winRateDriftPct >= 0 ? '+' : ''}${winRateDriftPct}%. Có thể tinh chỉnh trọng số Hội đồng để bám sát pha hiện tại.`;
  }

  // Step 3: Causal Train (first 65%) -> Out-of-Sample Holdout (last 35%) Agent Weight Calibration
  const oosSplitIdx = Math.floor(clean.length * 0.65);
  const trainSlice = clean.slice(0, oosSplitIdx);
  const oosSliceStart = Math.max(0, oosSplitIdx - warmup);
  const oosSlice = clean.slice(oosSliceStart);
  const oosWarmup = oosSplitIdx - oosSliceStart;

  const tightenedConsensus = Math.min(84, Math.max(66, config.minConsensusScore + 3));
  const candidateDefs: Array<{
    id: AgentWeightCandidateSummary['id'];
    name: string;
    rationale: string;
    weights: AgentWeightCandidateSummary['weights'];
    minConsensusScore: number;
  }> = [
    {
      id: 'current',
      name: 'Cấu hình Hiện tại',
      rationale: 'Giữ nguyên bộ trọng số đang vận hành của người dùng.',
      weights: baseWeights,
      minConsensusScore: config.minConsensusScore,
    },
    {
      id: 'trend_macro',
      name: 'Trend & Macro Authority',
      rationale: 'Tăng quyền Trinh sát Vĩ mô (30%) & Định lượng (32%) để bám sóng dài khi xu hướng mở rộng.',
      weights: {
        macro_scout: 0.30,
        quant_analyst: 0.32,
        orderflow_radar: 0.14,
        liquidity_hunter: 0.12,
        regime_sentinel: 0.12,
      },
      minConsensusScore: config.minConsensusScore,
    },
    {
      id: 'smc_liquidity',
      name: 'SMC Liquidity & Orderflow',
      rationale: 'Đẩy trọng số Săn Thanh khoản (26%) & Radar Sổ lệnh (26%) để tối ưu bắt Sweep + FVG.',
      weights: {
        macro_scout: 0.14,
        quant_analyst: 0.22,
        orderflow_radar: 0.26,
        liquidity_hunter: 0.26,
        regime_sentinel: 0.12,
      },
      minConsensusScore: Math.max(66, config.minConsensusScore - 1),
    },
    {
      id: 'chop_shield',
      name: 'Regime Chop Shield',
      rationale: `Tăng Giám sát Chế độ (28%) & nâng sàn Đồng thuận lên ${tightenedConsensus}đ để lọc nhiễu suy giảm Alpha.`,
      weights: {
        macro_scout: 0.16,
        quant_analyst: 0.24,
        orderflow_radar: 0.18,
        liquidity_hunter: 0.14,
        regime_sentinel: 0.28,
      },
      minConsensusScore: tightenedConsensus,
    },
  ];

  const candidates: AgentWeightCandidateSummary[] = candidateDefs.map((def) => {
    const testCfg: StrategyConfig = {
      ...config,
      minConsensusScore: def.minConsensusScore,
      agentWeights: { ...def.weights },
    };

    const trainRun = runFastWindowSimulation({
      candles: trainSlice,
      config: testCfg,
      fundingRate,
      slippageRate,
      warmupBars: Math.min(warmup, Math.max(20, Math.floor(trainSlice.length * 0.2))),
    });
    const oosRun = runFastWindowSimulation({
      candles: oosSlice,
      config: testCfg,
      fundingRate,
      slippageRate,
      warmupBars: oosWarmup,
    });

    const compositeScore = computeCompositeCandidateScore({
      expectancyR: oosRun.stats.expectancyR,
      profitFactor: oosRun.stats.profitFactor,
      winRatePct: oosRun.stats.winRatePct,
      maxDrawdownPct: oosRun.stats.maxDrawdownPct,
      tradesCount: oosRun.stats.totalTrades,
    });

    return {
      id: def.id,
      name: def.name,
      rationale: def.rationale,
      weights: def.weights,
      minConsensusScore: def.minConsensusScore,
      inSampleTrades: trainRun.stats.totalTrades,
      inSampleExpectancyR: trainRun.stats.expectancyR,
      oosTrades: oosRun.stats.totalTrades,
      oosWinRatePct: oosRun.stats.winRatePct,
      oosProfitFactor: oosRun.stats.profitFactor,
      oosExpectancyR: oosRun.stats.expectancyR,
      oosNetProfitUsd: oosRun.stats.netProfitUsd,
      oosMaxDrawdownPct: oosRun.stats.maxDrawdownPct,
      compositeScore,
    };
  });

  const currentCandidate = candidates[0] ?? fallbackCandidate;
  const sortedByScore = [...candidates].sort((a, b) => {
    if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
    return b.oosNetProfitUsd - a.oosNetProfitUsd;
  });
  const topCandidate = sortedByScore[0] ?? currentCandidate;

  // Only recommend switching away from current if the top candidate beats current OOS cleanly
  const beatsCurrentMaterially =
    topCandidate.id !== 'current' &&
    topCandidate.oosTrades > 0 &&
    (topCandidate.compositeScore > currentCandidate.compositeScore + 1.5 ||
      topCandidate.oosNetProfitUsd > currentCandidate.oosNetProfitUsd + 150 ||
      currentCandidate.oosTrades === 0);

  const recommendedCandidate = beatsCurrentMaterially ? topCandidate : currentCandidate;

  return {
    available: true,
    candlesEvaluated: clean.length,
    driftStatus,
    driftHeadline,
    driftNotes,
    expectancySlopeR,
    winRateDriftPct,
    earlyDominantRegime,
    latestDominantRegime,
    regimeShifted,
    windows,
    candidates,
    currentCandidate,
    recommendedCandidate,
    hasBetterCalibration: beatsCurrentMaterially,
    oosExpectancyDeltaR: round2(
      recommendedCandidate.oosExpectancyR - currentCandidate.oosExpectancyR,
    ),
    oosWinRateDeltaPct: round2(
      recommendedCandidate.oosWinRatePct - currentCandidate.oosWinRatePct,
    ),
    oosNetProfitDeltaUsd: round2(
      recommendedCandidate.oosNetProfitUsd - currentCandidate.oosNetProfitUsd,
    ),
  };
}
