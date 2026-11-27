import type { ClosedTrade } from './types';

export interface MonteCarloFanPoint {
  step: number;
  label: string;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  rangeOuter: [number, number];
  rangeInner: [number, number];
}

export type MonteCarloSurvivalRating =
  | 'APEX_ROBUST'
  | 'INSTITUTIONAL'
  | 'MODERATE_TAIL'
  | 'FRAGILE';

export interface MonteCarloReport {
  available: boolean;
  iterations: number;
  horizonTrades: number;
  sampleTradesCount: number;
  initialCapital: number;
  ruinDrawdownPct: number;
  p5TerminalEquity: number;
  p50TerminalEquity: number;
  p95TerminalEquity: number;
  profitProbabilityPct: number;
  ruinProbabilityPct: number;
  var95Usd: number;
  var95Pct: number;
  cvar95Usd: number;
  cvar95Pct: number;
  medianMaxDrawdownPct: number;
  p95MaxDrawdownPct: number;
  survivalRating: MonteCarloSurvivalRating;
  fanSeries: MonteCarloFanPoint[];
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantileSorted(sorted: Float64Array | number[], q: number): number {
  if (sorted.length === 0) return 0;
  const clampedQ = Math.max(0, Math.min(1, q));
  const pos = (sorted.length - 1) * clampedQ;
  const base = Math.floor(pos);
  const rest = pos - base;
  const low = sorted[base];
  const high = sorted[Math.min(sorted.length - 1, base + 1)];
  return low + (high - low) * rest;
}

export function runMonteCarloStressTest(params: {
  trades: ClosedTrade[];
  initialCapital: number;
  iterations?: number;
  horizonTrades?: number;
  ruinDrawdownPct?: number;
  seed?: number;
}): MonteCarloReport {
  const {
    trades,
    initialCapital,
    iterations = 1000,
    horizonTrades,
    ruinDrawdownPct = 20,
    seed = 20261126,
  } = params;

  const safeCap = Number.isFinite(initialCapital) && initialCapital > 0 ? initialCapital : 100000;
  const safeIters = Math.max(100, Math.min(5000, Math.round(iterations)));

  const validPnls = trades
    .map((t) => t.pnlUsd)
    .filter((v) => typeof v === 'number' && Number.isFinite(v));

  if (validPnls.length < 2) {
    return {
      available: false,
      iterations: safeIters,
      horizonTrades: 0,
      sampleTradesCount: validPnls.length,
      initialCapital: safeCap,
      ruinDrawdownPct,
      p5TerminalEquity: safeCap,
      p50TerminalEquity: safeCap,
      p95TerminalEquity: safeCap,
      profitProbabilityPct: 0,
      ruinProbabilityPct: 0,
      var95Usd: 0,
      var95Pct: 0,
      cvar95Usd: 0,
      cvar95Pct: 0,
      medianMaxDrawdownPct: 0,
      p95MaxDrawdownPct: 0,
      survivalRating: 'FRAGILE',
      fanSeries: [],
    };
  }

  const horizon = Math.max(
    12,
    Math.min(120, Math.round(horizonTrades ?? Math.max(validPnls.length, 24))),
  );
  const rand = createMulberry32(seed);
  const nSample = validPnls.length;

  // Store step-level equity distributions to extract exact P5/P25/P50/P75/P95 percentiles
  const stepBuckets: Float64Array[] = Array.from(
    { length: horizon + 1 },
    () => new Float64Array(safeIters),
  );
  const maxDrawdowns = new Float64Array(safeIters);
  const terminalPnls = new Float64Array(safeIters);

  let profitCount = 0;
  let ruinCount = 0;

  for (let iter = 0; iter < safeIters; iter++) {
    let eq = safeCap;
    let peak = safeCap;
    let maxDdPct = 0;
    let hitRuin = false;

    stepBuckets[0][iter] = eq;

    for (let step = 1; step <= horizon; step++) {
      const pick = Math.min(nSample - 1, Math.floor(rand() * nSample));
      eq = Math.max(0, eq + validPnls[pick]);
      stepBuckets[step][iter] = eq;

      if (eq > peak) {
        peak = eq;
      } else if (peak > 0) {
        const ddPct = ((peak - eq) / peak) * 100;
        if (ddPct > maxDdPct) maxDdPct = ddPct;
        if (ddPct >= ruinDrawdownPct) hitRuin = true;
      }
    }

    if (eq > safeCap) profitCount++;
    if (hitRuin) ruinCount++;
    maxDrawdowns[iter] = maxDdPct;
    terminalPnls[iter] = eq - safeCap;
  }

  const fanSeries: MonteCarloFanPoint[] = [];
  for (let step = 0; step <= horizon; step++) {
    const arr = stepBuckets[step].sort();
    const p5 = Number(quantileSorted(arr, 0.05).toFixed(2));
    const p25 = Number(quantileSorted(arr, 0.25).toFixed(2));
    const p50 = Number(quantileSorted(arr, 0.5).toFixed(2));
    const p75 = Number(quantileSorted(arr, 0.75).toFixed(2));
    const p95 = Number(quantileSorted(arr, 0.95).toFixed(2));
    fanSeries.push({
      step,
      label: step === 0 ? 'Gốc' : `L${step}`,
      p5,
      p25,
      p50,
      p75,
      p95,
      rangeOuter: [p5, p95],
      rangeInner: [p25, p75],
    });
  }

  const sortedTerminals = terminalPnls.sort();
  const sortedMaxDds = maxDrawdowns.sort();

  const tailCount = Math.max(1, Math.floor(safeIters * 0.05));
  let tailSum = 0;
  for (let i = 0; i < tailCount; i++) {
    tailSum += sortedTerminals[i];
  }

  const var95Pnl = quantileSorted(sortedTerminals, 0.05);
  const cvar95Pnl = tailSum / tailCount;

  const var95Usd = Number(Math.max(0, -var95Pnl).toFixed(2));
  const cvar95Usd = Number(Math.max(0, -cvar95Pnl).toFixed(2));
  const var95Pct = Number(((var95Usd / safeCap) * 100).toFixed(2));
  const cvar95Pct = Number(((cvar95Usd / safeCap) * 100).toFixed(2));

  const profitProbabilityPct = Number(((profitCount / safeIters) * 100).toFixed(1));
  const ruinProbabilityPct = Number(((ruinCount / safeIters) * 100).toFixed(1));
  const medianMaxDrawdownPct = Number(quantileSorted(sortedMaxDds, 0.5).toFixed(2));
  const p95MaxDrawdownPct = Number(quantileSorted(sortedMaxDds, 0.95).toFixed(2));

  const lastFan = fanSeries[fanSeries.length - 1];
  const survivalRating: MonteCarloSurvivalRating =
    profitProbabilityPct >= 70 && ruinProbabilityPct <= 2.5 && p95MaxDrawdownPct <= 14
      ? 'APEX_ROBUST'
      : profitProbabilityPct >= 55 && ruinProbabilityPct <= 8
        ? 'INSTITUTIONAL'
        : profitProbabilityPct >= 45 && ruinProbabilityPct <= 18
          ? 'MODERATE_TAIL'
          : 'FRAGILE';

  return {
    available: true,
    iterations: safeIters,
    horizonTrades: horizon,
    sampleTradesCount: validPnls.length,
    initialCapital: safeCap,
    ruinDrawdownPct,
    p5TerminalEquity: lastFan.p5,
    p50TerminalEquity: lastFan.p50,
    p95TerminalEquity: lastFan.p95,
    profitProbabilityPct,
    ruinProbabilityPct,
    var95Usd,
    var95Pct,
    cvar95Usd,
    cvar95Pct,
    medianMaxDrawdownPct,
    p95MaxDrawdownPct,
    survivalRating,
    fanSeries,
  };
}
