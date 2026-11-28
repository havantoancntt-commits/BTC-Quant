import type {
  AgentSignal,
  MarketRegime,
  PipelineCycle,
  TechnicalIndicators,
} from './types';

export type MacroRegimeState = 'SIDEWAYS' | 'VOLATILE' | 'TRENDING';

export interface RegimeStateMeta {
  id: MacroRegimeState;
  labelVi: string;
  shortVi: string;
  description: string;
}

export const REGIME_STATE_META: Record<MacroRegimeState, RegimeStateMeta> = {
  SIDEWAYS: {
    id: 'SIDEWAYS',
    labelVi: 'Đi ngang / Nén Tích lũy',
    shortVi: 'Sideways',
    description: 'Biên độ hẹp, ADX thấp và lực định hướng yếu.',
  },
  VOLATILE: {
    id: 'VOLATILE',
    labelVi: 'Biến động Mạnh / Quét Thanh khoản',
    shortVi: 'Volatile',
    description: 'Bùng nổ ATR, râu nến dài hoặc quét stop hai đầu.',
  },
  TRENDING: {
    id: 'TRENDING',
    labelVi: 'Xu hướng Mở rộng Rõ nét',
    shortVi: 'Trending',
    description: 'ADX & Kaufman ER cao, cấu trúc đa khung đồng thuận.',
  },
};

export const REGIME_STATES_ORDER: readonly MacroRegimeState[] = [
  'SIDEWAYS',
  'VOLATILE',
  'TRENDING',
];

export interface RegimeStateProbabilities {
  SIDEWAYS: number; // integer percentage 0..100, sums to 100
  VOLATILE: number;
  TRENDING: number;
}

export interface TransitionMatrixCell {
  from: MacroRegimeState;
  to: MacroRegimeState;
  probabilityPct: number; // 0..100 (row sums to 100)
  empiricalCount: number;
  isPersistence: boolean;
  isDominantShift: boolean;
  playbookNote: string;
}

export interface RegimeTrajectoryPoint {
  cycleId: number;
  label: string;
  pSideways: number;
  pVolatile: number;
  pTrending: number;
  dominantState: MacroRegimeState;
  price: number;
}

export interface RegimeProbabilityMapReport {
  dominantState: MacroRegimeState;
  dominantLabelVi: string;
  probabilities: RegimeStateProbabilities;
  confidenceMarginPct: number;
  persistencePct: number;
  topShift: {
    from: MacroRegimeState;
    to: MacroRegimeState;
    probabilityPct: number;
    label: string;
  };
  transitionMatrix: TransitionMatrixCell[][];
  trajectory: RegimeTrajectoryPoint[];
  driverSignals: {
    adx14: number;
    kaufmanEr: number;
    bbPercentile: number;
    atrExpansionRatio: number;
    sweepSignal: TechnicalIndicators['sweepSignal'];
    htfBias: TechnicalIndicators['htfBias'];
  };
  agentForecastNote: string;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function mapMarketRegimeToMacroState(regime?: MarketRegime): MacroRegimeState {
  if (regime === 'Mở rộng Xu hướng Tăng' || regime === 'Mở rộng Xu hướng Giảm') {
    return 'TRENDING';
  }
  if (regime === 'Quét Thanh khoản & Hấp thụ') {
    return 'VOLATILE';
  }
  return 'SIDEWAYS';
}

function normalizeThreePercentages(
  rawSideways: number,
  rawVolatile: number,
  rawTrending: number,
): RegimeStateProbabilities {
  const s = Math.max(0.01, rawSideways);
  const v = Math.max(0.01, rawVolatile);
  const t = Math.max(0.01, rawTrending);
  const total = s + v + t;

  const exact = [
    { key: 'SIDEWAYS' as const, val: (s / total) * 100 },
    { key: 'VOLATILE' as const, val: (v / total) * 100 },
    { key: 'TRENDING' as const, val: (t / total) * 100 },
  ];

  const floored = exact.map((e) => ({
    key: e.key,
    intVal: Math.floor(e.val),
    frac: e.val - Math.floor(e.val),
  }));

  let remainder = 100 - floored.reduce((sum, item) => sum + item.intVal, 0);
  const byFrac = [...floored].sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < byFrac.length && remainder > 0; i += 1) {
    byFrac[i].intVal += 1;
    remainder -= 1;
  }

  const map: RegimeStateProbabilities = { SIDEWAYS: 0, VOLATILE: 0, TRENDING: 0 };
  for (const item of floored) {
    map[item.key] = item.intVal;
  }
  return map;
}

export function computeCycleStateProbabilities(params: {
  indicators: TechnicalIndicators;
  regime?: MarketRegime;
  signals?: Partial<Record<string, AgentSignal>>;
}): {
  probabilities: RegimeStateProbabilities;
  dominantState: MacroRegimeState;
} {
  const { indicators: ind, regime, signals } = params;
  const adx = Number.isFinite(ind.adx14) ? ind.adx14 : 18;
  const er = Number.isFinite(ind.kaufmanEr) ? ind.kaufmanEr : 0.35;
  const bbPct = Number.isFinite(ind.bbPercentile) ? ind.bbPercentile : 50;
  const atrExp = Number.isFinite(ind.atrExpansionRatio)
    ? Number(ind.atrExpansionRatio)
    : 1.0;
  const zAbs = Number.isFinite(ind.priceZScore20) ? Math.abs(ind.priceZScore20) : 0.6;
  const wick = Number.isFinite(ind.wickRejectionRatio) ? ind.wickRejectionRatio : 0.25;

  // Score 1: TRENDING evidence
  let rawTrending =
    clamp((adx - 16) / 22, 0, 1.3) * 1.9 +
    clamp((er - 0.25) / 0.55, 0, 1.2) * 1.7 +
    (ind.htfBias === 'LONG' || ind.htfBias === 'SHORT' ? 0.65 : 0.1) +
    (ind.structureEvent === 'BOS_BULL' || ind.structureEvent === 'BOS_BEAR' ? 0.5 : 0);

  // Score 2: SIDEWAYS evidence
  let rawSideways =
    clamp((26 - adx) / 14, 0, 1.3) * 1.8 +
    clamp((0.46 - er) / 0.36, 0, 1.2) * 1.45 +
    clamp((48 - bbPct) / 40, 0, 1.2) * 1.2 +
    (ind.htfBias === 'NEUTRAL' ? 0.45 : 0);

  // Score 3: VOLATILE evidence
  let rawVolatile =
    clamp((atrExp - 1.02) / 0.75, 0, 1.4) * 2.1 +
    (ind.sweepSignal !== 'NONE' ? 1.15 : 0) +
    clamp((wick - 0.35) / 0.45, 0, 1.2) * 1.1 +
    clamp((zAbs - 1.4) / 1.4, 0, 1.2) * 0.95 +
    clamp((bbPct - 62) / 35, 0, 1.1) * 0.7;

  // Agent voting bias adjustments from Macro Scout / Regime Sentinel / Liquidity Hunter
  if (signals?.regime_sentinel?.direction === 'VETO' || signals?.regime_sentinel?.direction === 'NEUTRAL') {
    rawSideways += 0.35;
  }
  if (signals?.liquidity_hunter?.riskFlags?.length) {
    rawVolatile += 0.35;
  }
  if (
    signals?.macro_scout &&
    (signals.macro_scout.direction === 'LONG' || signals.macro_scout.direction === 'SHORT') &&
    signals.macro_scout.confidence >= 70
  ) {
    rawTrending += 0.4;
  }

  // Incorporate explicit MarketRegime classification anchor gently
  if (regime) {
    const mapped = mapMarketRegimeToMacroState(regime);
    if (mapped === 'TRENDING') rawTrending += 0.55;
    else if (mapped === 'VOLATILE') rawVolatile += 0.55;
    else rawSideways += 0.55;
  }

  const probabilities = normalizeThreePercentages(rawSideways, rawVolatile, rawTrending);
  const dominantState = (
    [
      { state: 'TRENDING' as const, val: probabilities.TRENDING },
      { state: 'VOLATILE' as const, val: probabilities.VOLATILE },
      { state: 'SIDEWAYS' as const, val: probabilities.SIDEWAYS },
    ].sort((a, b) => b.val - a.val)[0].state
  );

  return { probabilities, dominantState };
}

function getTransitionPlaybookNote(
  from: MacroRegimeState,
  to: MacroRegimeState,
  probPct: number,
): string {
  if (from === to) {
    if (from === 'TRENDING') {
      return `Xác suất ${probPct}% duy trì xu hướng hiện tại — Execution Commander ưu tiên bám sóng & dời Trailing ATR.`;
    }
    if (from === 'VOLATILE') {
      return `Xác suất ${probPct}% tiếp diễn nhiễu quét thanh khoản — Risk Guardian giữ SL nới rộng và siết đòn bẩy.`;
    }
    return `Xác suất ${probPct}% tiếp tục tích lũy đi ngang — Regime Sentinel lọc nhiễu và đợi kích hoạt Breakout.`;
  }
  if (from === 'SIDEWAYS' && to === 'TRENDING') {
    return `Chuyển pha Sideways → Trending (${probPct}%): Kích hoạt Playbook Squeeze Release khi nến đóng ngoài biên BB.`;
  }
  if (from === 'SIDEWAYS' && to === 'VOLATILE') {
    return `Chuyển pha Sideways → Volatile (${probPct}%): Cảnh báo quét thanh khoản giả (Stop-Hunt) trước khi chọn hướng thật.`;
  }
  if (from === 'VOLATILE' && to === 'TRENDING') {
    return `Chuyển pha Volatile → Trending (${probPct}%): Sau hấp thụ thanh khoản (Sweep Reclaim), xu hướng chính có thể hình thành rõ.`;
  }
  if (from === 'VOLATILE' && to === 'SIDEWAYS') {
    return `Chuyển pha Volatile → Sideways (${probPct}%): Biến động hạ nhiệt dần, giá tái cân bằng quanh vùng POC/VWAP.`;
  }
  if (from === 'TRENDING' && to === 'VOLATILE') {
    return `Chuyển pha Trending → Volatile (${probPct}%): Xu hướng có dấu hiệu quá giãn/chốt lời — canh Stop-Hunt hoặc siết Trailing.`;
  }
  return `Chuyển pha Trending → Sideways (${probPct}%): Động lượng suy yếu (ADX/ER giảm) — ưu tiên chốt lời từng phần tại TP1/TP2.`;
}

function parseFirstFloat(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const match = raw.match(/-?\d+(?:\.\d+)?/);
  if (!match) return fallback;
  const num = Number.parseFloat(match[0]);
  return Number.isFinite(num) ? num : fallback;
}

function extractCyclePrice(cyc: PipelineCycle | null, fallbackPrice = 0): number {
  if (!cyc) return fallbackPrice;
  if (
    cyc.autoEntryPlan &&
    Number.isFinite(cyc.autoEntryPlan.marketPrice) &&
    cyc.autoEntryPlan.marketPrice > 0
  ) {
    return cyc.autoEntryPlan.marketPrice;
  }
  if (cyc.risk && Number.isFinite(cyc.risk.entryPrice) && cyc.risk.entryPrice > 0) {
    return cyc.risk.entryPrice;
  }
  if (
    cyc.liquidationMap &&
    Number.isFinite(cyc.liquidationMap.spotPrice) &&
    cyc.liquidationMap.spotPrice > 0
  ) {
    return cyc.liquidationMap.spotPrice;
  }
  return fallbackPrice;
}

function deriveCycleIndicators(
  cyc: PipelineCycle,
  fallback: TechnicalIndicators,
): TechnicalIndicators {
  const quantMetrics = cyc.signals?.quant_analyst?.metrics ?? [];
  const sentinelMetrics = cyc.signals?.regime_sentinel?.metrics ?? [];
  const liquidityMetrics = cyc.signals?.liquidity_hunter?.metrics ?? [];
  const macroSignal = cyc.signals?.macro_scout;

  const rsiAdxRaw = quantMetrics.find((m) => m.label.includes('ADX'))?.value;
  const adxPart = rsiAdxRaw?.includes('/') ? rsiAdxRaw.split('/')[1] : undefined;
  const adx14 = parseFirstFloat(adxPart, fallback.adx14);

  const erRaw = sentinelMetrics.find((m) => m.label.includes('ER'))?.value;
  const kaufmanEr = parseFirstFloat(erRaw, fallback.kaufmanEr);

  const zRaw = sentinelMetrics.find((m) => m.label.includes('Z-Score'))?.value;
  const priceZScore20 = parseFirstFloat(zRaw, fallback.priceZScore20);

  const bbRaw = sentinelMetrics.find((m) => m.label.includes('BB'))?.value;
  const bbPercentile = parseFirstFloat(bbRaw, fallback.bbPercentile);

  const atrExpansionRatio =
    cyc.councilIntelligence && Number.isFinite(cyc.councilIntelligence.atrExpansionRatio)
      ? cyc.councilIntelligence.atrExpansionRatio
      : fallback.atrExpansionRatio;

  const sweepRaw = liquidityMetrics.find((m) => m.label === 'Sweep')?.value;
  const sweepSignal: TechnicalIndicators['sweepSignal'] =
    sweepRaw === 'BULL_SWEEP' || sweepRaw === 'BEAR_SWEEP'
      ? sweepRaw
      : sweepRaw === 'Sạch'
        ? 'NONE'
        : fallback.sweepSignal;

  const htfBias: TechnicalIndicators['htfBias'] =
    macroSignal?.direction === 'LONG'
      ? 'LONG'
      : macroSignal?.direction === 'SHORT'
        ? 'SHORT'
        : macroSignal?.direction === 'NEUTRAL'
          ? 'NEUTRAL'
          : fallback.htfBias;

  return {
    ...fallback,
    adx14,
    kaufmanEr,
    priceZScore20,
    bbPercentile,
    atrExpansionRatio,
    sweepSignal,
    htfBias,
  };
}

export function computeRegimeProbabilityMap(params: {
  indicators: TechnicalIndicators;
  currentCycle: PipelineCycle | null;
  cycleHistory?: PipelineCycle[];
}): RegimeProbabilityMapReport {
  const { indicators: ind, currentCycle, cycleHistory = [] } = params;
  const activeProb = computeCycleStateProbabilities({
    indicators: ind,
    regime: currentCycle?.regime,
    signals: currentCycle?.signals,
  });

  // Construct historical trajectory (oldest -> newest) + current live cycle
  const sortedHistory = [...cycleHistory].sort((a, b) => a.timestamp - b.timestamp);
  const recentCycles =
    sortedHistory.length > 0
      ? sortedHistory.slice(-16)
      : currentCycle
        ? [currentCycle]
        : [];

  const livePrice = extractCyclePrice(currentCycle, ind.volumeProfile?.poc ?? 0);

  const trajectory: RegimeTrajectoryPoint[] = recentCycles.map((cyc) => {
    const isSameAsCurrent = currentCycle && cyc.cycleId === currentCycle.cycleId;
    const cycleInd = isSameAsCurrent ? ind : deriveCycleIndicators(cyc, ind);
    const res = computeCycleStateProbabilities({
      indicators: cycleInd,
      regime: cyc.regime,
      signals: cyc.signals,
    });
    return {
      cycleId: cyc.cycleId,
      label: `#${cyc.cycleId}`,
      pSideways: res.probabilities.SIDEWAYS,
      pVolatile: res.probabilities.VOLATILE,
      pTrending: res.probabilities.TRENDING,
      dominantState: res.dominantState,
      price: extractCyclePrice(cyc, livePrice),
    };
  });

  if (
    currentCycle &&
    !trajectory.some((pt) => pt.cycleId === currentCycle.cycleId)
  ) {
    trajectory.push({
      cycleId: currentCycle.cycleId,
      label: `#${currentCycle.cycleId}`,
      pSideways: activeProb.probabilities.SIDEWAYS,
      pVolatile: activeProb.probabilities.VOLATILE,
      pTrending: activeProb.probabilities.TRENDING,
      dominantState: activeProb.dominantState,
      price: livePrice,
    });
  } else if (trajectory.length === 0) {
    trajectory.push({
      cycleId: 0,
      label: 'Hiện tại',
      pSideways: activeProb.probabilities.SIDEWAYS,
      pVolatile: activeProb.probabilities.VOLATILE,
      pTrending: activeProb.probabilities.TRENDING,
      dominantState: activeProb.dominantState,
      price: livePrice,
    });
  }

  // Empirical state transition counts from cycleHistory
  const empiricalCounts: Record<MacroRegimeState, Record<MacroRegimeState, number>> = {
    SIDEWAYS: { SIDEWAYS: 0, VOLATILE: 0, TRENDING: 0 },
    VOLATILE: { SIDEWAYS: 0, VOLATILE: 0, TRENDING: 0 },
    TRENDING: { SIDEWAYS: 0, VOLATILE: 0, TRENDING: 0 },
  };
  for (let i = 1; i < trajectory.length; i += 1) {
    const prevState = trajectory[i - 1].dominantState;
    const nextState = trajectory[i].dominantState;
    empiricalCounts[prevState][nextState] += 1;
  }

  // Structural Markov prior transition weights adjusted dynamically by squeeze/expansion pressure
  const bbPct = Number.isFinite(ind.bbPercentile) ? ind.bbPercentile : 50;
  const atrExp = Number.isFinite(ind.atrExpansionRatio)
    ? Number(ind.atrExpansionRatio)
    : 1.0;
  const squeezePressure = clamp((35 - bbPct) / 35, 0, 1) * 0.14;
  const shockPressure = clamp((atrExp - 1.1) / 0.8, 0, 1) * 0.16;

  const basePriors: Record<MacroRegimeState, Record<MacroRegimeState, number>> = {
    SIDEWAYS: {
      SIDEWAYS: Math.max(0.32, 0.62 - squeezePressure - shockPressure),
      VOLATILE: 0.18 + shockPressure + (ind.sweepSignal !== 'NONE' ? 0.08 : 0),
      TRENDING: 0.2 + squeezePressure + (ind.adx14 >= 22 ? 0.08 : 0),
    },
    VOLATILE: {
      SIDEWAYS: 0.24,
      VOLATILE: 0.52 + shockPressure * 0.5,
      TRENDING: 0.24 + (ind.kaufmanEr >= 0.45 ? 0.1 : 0),
    },
    TRENDING: {
      SIDEWAYS: 0.18 + (ind.kaufmanEr < 0.35 ? 0.1 : 0),
      VOLATILE: 0.17 + shockPressure,
      TRENDING: Math.max(0.38, 0.65 - shockPressure),
    },
  };

  // Blend smoothed priors (pseudo-count = 6) with empirical history + live state probabilities
  const PRIOR_WEIGHT = 6;
  const LIVE_TILT_WEIGHT = 2.5;
  const matrixRows: TransitionMatrixCell[][] = [];
  let topShift = {
    from: activeProb.dominantState,
    to: (activeProb.dominantState === 'TRENDING' ? 'VOLATILE' : 'TRENDING') as MacroRegimeState,
    probabilityPct: 0,
    label: '',
  };

  for (const fromState of REGIME_STATES_ORDER) {
    const rawWeights = REGIME_STATES_ORDER.map((toState) => {
      const prior = basePriors[fromState][toState] * PRIOR_WEIGHT;
      const empirical = empiricalCounts[fromState][toState];
      const liveTilt = (activeProb.probabilities[toState] / 100) * LIVE_TILT_WEIGHT;
      return {
        toState,
        weight: prior + empirical + liveTilt,
        empiricalCount: empirical,
      };
    });

    const normalized = normalizeThreePercentages(
      rawWeights[0].weight,
      rawWeights[1].weight,
      rawWeights[2].weight,
    );

    const rowCells: TransitionMatrixCell[] = rawWeights.map((w) => {
      const probPct = normalized[w.toState];
      return {
        from: fromState,
        to: w.toState,
        probabilityPct: probPct,
        empiricalCount: w.empiricalCount,
        isPersistence: fromState === w.toState,
        isDominantShift: false,
        playbookNote: getTransitionPlaybookNote(fromState, w.toState, probPct),
      };
    });
    matrixRows.push(rowCells);
  }

  // Highlight strongest off-diagonal transition originating from current dominantState
  const dominantRowIdx = REGIME_STATES_ORDER.indexOf(activeProb.dominantState);
  const activeRow = matrixRows[dominantRowIdx];
  const offDiags = activeRow.filter((c) => !c.isPersistence);
  const strongestOff = offDiags.reduce(
    (best, cur) => (cur.probabilityPct > best.probabilityPct ? cur : best),
    offDiags[0],
  );
  if (strongestOff) {
    strongestOff.isDominantShift = true;
    topShift = {
      from: strongestOff.from,
      to: strongestOff.to,
      probabilityPct: strongestOff.probabilityPct,
      label: `${REGIME_STATE_META[strongestOff.from].shortVi} → ${REGIME_STATE_META[strongestOff.to].shortVi}`,
    };
  }

  const persistencePct =
    activeRow.find((c) => c.isPersistence)?.probabilityPct ?? 50;

  const sortedProbs = [
    activeProb.probabilities.SIDEWAYS,
    activeProb.probabilities.VOLATILE,
    activeProb.probabilities.TRENDING,
  ].sort((a, b) => b - a);
  const confidenceMarginPct = sortedProbs[0] - sortedProbs[1];

  const dominantMeta = REGIME_STATE_META[activeProb.dominantState];
  const agentForecastNote = `Trạng thái chiếm ưu thế hiện tại là ${dominantMeta.shortVi} (${activeProb.probabilities[activeProb.dominantState]}%, độ chênh +${confidenceMarginPct}%). Xác suất duy trì nhịp đạt ${persistencePct}%; hướng chuyển dịch đáng chú ý nhất là ${topShift.label} (${topShift.probabilityPct}%).`;

  return {
    dominantState: activeProb.dominantState,
    dominantLabelVi: dominantMeta.labelVi,
    probabilities: activeProb.probabilities,
    confidenceMarginPct,
    persistencePct,
    topShift,
    transitionMatrix: matrixRows,
    trajectory,
    driverSignals: {
      adx14: Number((ind.adx14 ?? 0).toFixed(1)),
      kaufmanEr: Number((ind.kaufmanEr ?? 0).toFixed(2)),
      bbPercentile: Math.round(ind.bbPercentile ?? 50),
      atrExpansionRatio: Number((ind.atrExpansionRatio ?? 1).toFixed(2)),
      sweepSignal: ind.sweepSignal,
      htfBias: ind.htfBias,
    },
    agentForecastNote,
  };
}
