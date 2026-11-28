import {
  computeBollingerBands,
  computeEMASeries,
  computeVolumeProfile,
} from './indicators';
import type { Candle, TimeframeKey } from './types';

export type TechnicalSignalKey = 'RSI' | 'MACD' | 'BOLLINGER' | 'VOLUME_PROFILE';

export type SignalCollinearityTier =
  | 'SELF'
  | 'CRITICAL_COLLINEAR'
  | 'MODERATE_OVERLAP'
  | 'INDEPENDENT'
  | 'INVERSE_DIVERGENT';

export interface TechnicalSignalMeta {
  key: TechnicalSignalKey;
  shortLabel: string;
  label: string;
  agentConsumer: string;
  formulaNote: string;
}

export const TECHNICAL_SIGNAL_SPECS: readonly TechnicalSignalMeta[] = [
  {
    key: 'RSI',
    shortLabel: 'RSI-14',
    label: 'RSI (14)',
    agentConsumer: 'Quant · Regime',
    formulaNote: 'Động lượng Wilder 14 nến (0–100)',
  },
  {
    key: 'MACD',
    shortLabel: 'MACD Hist',
    label: 'MACD (12/26/9)',
    agentConsumer: 'Quant · Macro',
    formulaNote: 'Histogram EMA12–EMA26 chuẩn hóa theo bps giá',
  },
  {
    key: 'BOLLINGER',
    shortLabel: 'BB %B',
    label: 'Bollinger Bands %B',
    agentConsumer: 'Regime · Risk',
    formulaNote: 'Vị thế giá trong dải BB20 (2σ)',
  },
  {
    key: 'VOLUME_PROFILE',
    shortLabel: 'Vol Profile',
    label: 'Volume Profile (POC)',
    agentConsumer: 'Liquidity Hunter · Flow',
    formulaNote: 'Độ lệch giá so với POC theo bề rộng Value Area',
  },
] as const;

export interface SignalCorrelationCell {
  rowKey: TechnicalSignalKey;
  colKey: TechnicalSignalKey;
  rowLabel: string;
  colLabel: string;
  r: number;
  rSquared: number;
  absR: number;
  vifPairwise: number;
  tier: SignalCollinearityTier;
  tierLabel: string;
  sampleCount: number;
}

export interface SignalVifSummary {
  key: TechnicalSignalKey;
  shortLabel: string;
  label: string;
  agentConsumer: string;
  latestValueLabel: string;
  vif: number;
  status: 'HIGH_REDUNDANCY' | 'MODERATE_OVERLAP' | 'INDEPENDENT';
  statusLabel: string;
}

export interface SignalCorrelationHeatmapReport {
  timeframe: TimeframeKey;
  windowBars: number;
  sampleBars: number;
  insufficientData: boolean;
  signals: readonly TechnicalSignalMeta[];
  matrix: SignalCorrelationCell[][];
  vifList: SignalVifSummary[];
  avgAbsCorrelation: number;
  redundancyIndexPct: number;
  maxVif: number;
  effectiveSignalCount: number;
  overallRegime: 'HIGH_MULTICOLLINEARITY' | 'MODERATE_OVERLAP' | 'WELL_DIVERSIFIED';
  overallRegimeLabel: string;
  highestOverlapPair: {
    sigA: TechnicalSignalKey;
    sigB: TechnicalSignalKey;
    labelA: string;
    labelB: string;
    r: number;
    rSquaredPct: number;
  } | null;
  mostOrthogonalPair: {
    sigA: TechnicalSignalKey;
    sigB: TechnicalSignalKey;
    labelA: string;
    labelB: string;
    r: number;
  } | null;
  collinearityAdvice: string;
  agentCalibrationNote: string;
  updatedAt: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeWilderRsiSeries(closes: number[], period = 14): number[] {
  const out = new Array<number>(closes.length).fill(50);
  if (closes.length < period + 1) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;

  const toRsi = (g: number, l: number): number => {
    if (g === 0 && l === 0) return 50;
    if (l === 0) return 100;
    if (g === 0) return 0;
    return 100 - 100 / (1 + g / l);
  };

  out[period] = toRsi(avgGain, avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = toRsi(avgGain, avgLoss);
  }
  return out;
}

export function computePearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return 0;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }

  const denom = Math.sqrt(varX * varY);
  if (!Number.isFinite(denom) || denom <= 1e-12) return 0;
  return clamp(Number((cov / denom).toFixed(4)), -1, 1);
}

/**
 * Computes diagonal VIF values via Gauss-Jordan inversion of (R + eps*I).
 * Because R is a symmetric positive-semidefinite correlation matrix, small ridge eps ensures numerical stability.
 */
function computeVifFromCorrelationMatrix(rMatrix: number[][]): number[] {
  const n = rMatrix.length;
  const eps = 0.04;
  const aug: number[][] = rMatrix.map((row, i) => [
    ...row.map((val, j) => (i === j ? val + eps : val)),
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivotRow][col])) {
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    if (!Number.isFinite(pivot) || Math.abs(pivot) < 1e-9) {
      return new Array<number>(n).fill(1);
    }

    for (let j = 0; j < 2 * n; j++) {
      aug[col][j] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let j = 0; j < 2 * n; j++) {
        aug[r][j] -= factor * aug[col][j];
      }
    }
  }

  return aug.map((row, idx) =>
    Number(clamp(Number.isFinite(row[n + idx]) ? row[n + idx] : 1, 1, 25).toFixed(2)),
  );
}

function classifyCollinearityTier(
  r: number,
  isSelf: boolean,
): { tier: SignalCollinearityTier; label: string } {
  if (isSelf) return { tier: 'SELF', label: 'Chính chỉ báo (Ref)' };
  const absR = Math.abs(r);
  if (r <= -0.38) {
    return { tier: 'INVERSE_DIVERGENT', label: 'Nghịch pha Bổ trợ' };
  }
  if (absR >= 0.78) {
    return { tier: 'CRITICAL_COLLINEAR', label: 'Đa cộng tuyến Cao' };
  }
  if (absR >= 0.52) {
    return { tier: 'MODERATE_OVERLAP', label: 'Trùng lặp Trung bình' };
  }
  return { tier: 'INDEPENDENT', label: 'Độc lập Đa dạng' };
}

export function extractRollingSignalVectors(params: {
  candles: Candle[];
  windowBars?: number;
}): {
  vectors: Record<TechnicalSignalKey, number[]>;
  latestValues: Record<TechnicalSignalKey, number>;
  sampleBars: number;
} {
  const { candles, windowBars = 50 } = params;
  const safeWindow = clamp(Math.round(windowBars), 16, 120);

  if (!Array.isArray(candles) || candles.length < 40) {
    return {
      vectors: {
        RSI: [],
        MACD: [],
        BOLLINGER: [],
        VOLUME_PROFILE: [],
      },
      latestValues: {
        RSI: 50,
        MACD: 0,
        BOLLINGER: 50,
        VOLUME_PROFILE: 0,
      },
      sampleBars: 0,
    };
  }

  const closes = candles.map((c) => c.close);
  const rsiSeries = computeWilderRsiSeries(closes, 14);
  const ema12 = computeEMASeries(closes, 12);
  const ema26 = computeEMASeries(closes, 26);
  const macdTail = closes.slice(25).map((_, idx) => ema12[25 + idx] - ema26[25 + idx]);
  const macdSignalTail = computeEMASeries(macdTail, 9);

  const warmupFloor = 34;
  const startIdx = Math.max(warmupFloor, candles.length - safeWindow);

  const rsiVec: number[] = [];
  const macdVec: number[] = [];
  const bbVec: number[] = [];
  const vpVec: number[] = [];

  for (let i = startIdx; i < candles.length; i++) {
    const close = closes[i];
    const rsiVal = rsiSeries[i] ?? 50;

    const tailIdx = i - 25;
    const macdLine = tailIdx >= 0 ? (macdTail[tailIdx] ?? 0) : 0;
    const macdSig = tailIdx >= 0 ? (macdSignalTail[tailIdx] ?? 0) : 0;
    const macdHistBps = close > 0 ? ((macdLine - macdSig) / close) * 10_000 : 0;

    const bbSlice = closes.slice(Math.max(0, i - 19), i + 1);
    const bb = computeBollingerBands(bbSlice, 20, 2);
    const bbSpan = bb.upper - bb.lower;
    const bbPctB = bbSpan > 1e-8 ? ((close - bb.lower) / bbSpan) * 100 : 50;

    const vpSlice = candles.slice(Math.max(0, i - 47), i + 1);
    const vp = computeVolumeProfile(vpSlice, 48, 20);
    const vaSpan = Math.max(vp.vah - vp.val, close * 0.004);
    const vpOffsetPct = ((close - vp.poc) / vaSpan) * 100;

    rsiVec.push(Number(rsiVal.toFixed(2)));
    macdVec.push(Number(macdHistBps.toFixed(3)));
    bbVec.push(Number(bbPctB.toFixed(2)));
    vpVec.push(Number(vpOffsetPct.toFixed(2)));
  }

  const lastIdx = Math.max(0, rsiVec.length - 1);
  return {
    vectors: {
      RSI: rsiVec,
      MACD: macdVec,
      BOLLINGER: bbVec,
      VOLUME_PROFILE: vpVec,
    },
    latestValues: {
      RSI: rsiVec[lastIdx] ?? 50,
      MACD: macdVec[lastIdx] ?? 0,
      BOLLINGER: bbVec[lastIdx] ?? 50,
      VOLUME_PROFILE: vpVec[lastIdx] ?? 0,
    },
    sampleBars: rsiVec.length,
  };
}

export function computeSignalCorrelationHeatmap(params: {
  candles: Candle[];
  timeframe?: TimeframeKey;
  windowBars?: number;
  now?: number;
}): SignalCorrelationHeatmapReport {
  const {
    candles,
    timeframe = '15m',
    windowBars = 50,
    now = Date.now(),
  } = params;

  const { vectors, latestValues, sampleBars } = extractRollingSignalVectors({
    candles,
    windowBars,
  });

  if (sampleBars < 12) {
    const emptyMatrix: SignalCorrelationCell[][] = TECHNICAL_SIGNAL_SPECS.map((rowSpec, rIdx) =>
      TECHNICAL_SIGNAL_SPECS.map((colSpec, cIdx) => {
        const isSelf = rIdx === cIdx;
        const r = isSelf ? 1 : 0;
        const tierInfo = classifyCollinearityTier(r, isSelf);
        return {
          rowKey: rowSpec.key,
          colKey: colSpec.key,
          rowLabel: rowSpec.shortLabel,
          colLabel: colSpec.shortLabel,
          r,
          rSquared: isSelf ? 1 : 0,
          absR: Math.abs(r),
          vifPairwise: 1,
          tier: tierInfo.tier,
          tierLabel: tierInfo.label,
          sampleCount: sampleBars,
        };
      }),
    );

    return {
      timeframe,
      windowBars,
      sampleBars,
      insufficientData: true,
      signals: TECHNICAL_SIGNAL_SPECS,
      matrix: emptyMatrix,
      vifList: TECHNICAL_SIGNAL_SPECS.map((s) => ({
        key: s.key,
        shortLabel: s.shortLabel,
        label: s.label,
        agentConsumer: s.agentConsumer,
        latestValueLabel: '--',
        vif: 1,
        status: 'INDEPENDENT',
        statusLabel: 'Chờ đủ nến',
      })),
      avgAbsCorrelation: 0,
      redundancyIndexPct: 0,
      maxVif: 1,
      effectiveSignalCount: 4,
      overallRegime: 'WELL_DIVERSIFIED',
      overallRegimeLabel: 'Đang tích lũy dữ liệu nến',
      highestOverlapPair: null,
      mostOrthogonalPair: null,
      collinearityAdvice: 'Cần tối thiểu 46 nến để đo đa cộng tuyến giữa RSI, MACD, Bollinger và Volume Profile.',
      agentCalibrationNote: 'Hội đồng đang chờ chuỗi nến ổn định trước khi hiệu chỉnh trọng số trùng lặp.',
      updatedAt: now,
    };
  }

  const rawRMatrix: number[][] = TECHNICAL_SIGNAL_SPECS.map((rowSpec, rIdx) =>
    TECHNICAL_SIGNAL_SPECS.map((colSpec, cIdx) =>
      rIdx === cIdx
        ? 1
        : computePearsonCorrelation(vectors[rowSpec.key], vectors[colSpec.key]),
    ),
  );

  const vifValues = computeVifFromCorrelationMatrix(rawRMatrix);

  const matrix: SignalCorrelationCell[][] = TECHNICAL_SIGNAL_SPECS.map((rowSpec, rIdx) =>
    TECHNICAL_SIGNAL_SPECS.map((colSpec, cIdx) => {
      const isSelf = rIdx === cIdx;
      const r = isSelf ? 1 : Number(rawRMatrix[rIdx][cIdx].toFixed(2));
      const rSquared = Number((r * r).toFixed(4));
      const absR = Number(Math.abs(r).toFixed(4));
      const vifPairwise = isSelf
        ? vifValues[rIdx]
        : Number((1 / Math.max(0.05, 1 - rSquared)).toFixed(2));
      const tierInfo = classifyCollinearityTier(r, isSelf);
      return {
        rowKey: rowSpec.key,
        colKey: colSpec.key,
        rowLabel: rowSpec.shortLabel,
        colLabel: colSpec.shortLabel,
        r,
        rSquared,
        absR,
        vifPairwise,
        tier: tierInfo.tier,
        tierLabel: tierInfo.label,
        sampleCount: sampleBars,
      };
    }),
  );

  const offDiagonalPairs: Array<{
    sigA: TechnicalSignalKey;
    sigB: TechnicalSignalKey;
    labelA: string;
    labelB: string;
    r: number;
    absR: number;
  }> = [];

  for (let i = 0; i < TECHNICAL_SIGNAL_SPECS.length; i++) {
    for (let j = i + 1; j < TECHNICAL_SIGNAL_SPECS.length; j++) {
      const r = matrix[i][j].r;
      offDiagonalPairs.push({
        sigA: TECHNICAL_SIGNAL_SPECS[i].key,
        sigB: TECHNICAL_SIGNAL_SPECS[j].key,
        labelA: TECHNICAL_SIGNAL_SPECS[i].shortLabel,
        labelB: TECHNICAL_SIGNAL_SPECS[j].shortLabel,
        r,
        absR: Math.abs(r),
      });
    }
  }

  const avgAbsCorrelation = offDiagonalPairs.length > 0
    ? Number(
        (
          offDiagonalPairs.reduce((sum, p) => sum + p.absR, 0) / offDiagonalPairs.length
        ).toFixed(2),
      )
    : 0;
  const redundancyIndexPct = Math.round(avgAbsCorrelation * 100);
  const maxVif = Math.max(...vifValues);
  const effectiveSignalCount = Number(
    clamp(4 / (1 + 3 * avgAbsCorrelation), 1, 4).toFixed(1),
  );

  const sortedByOverlap = [...offDiagonalPairs].sort((a, b) => b.absR - a.absR);
  const highest = sortedByOverlap[0] ?? null;
  const lowest = sortedByOverlap[sortedByOverlap.length - 1] ?? null;

  const overallRegime: SignalCorrelationHeatmapReport['overallRegime'] =
    (highest && highest.absR >= 0.78) || maxVif >= 4.5 || avgAbsCorrelation >= 0.62
      ? 'HIGH_MULTICOLLINEARITY'
      : avgAbsCorrelation >= 0.42 || maxVif >= 2.8
        ? 'MODERATE_OVERLAP'
        : 'WELL_DIVERSIFIED';

  const overallRegimeLabel =
    overallRegime === 'HIGH_MULTICOLLINEARITY'
      ? 'Đa cộng tuyến Cao'
      : overallRegime === 'MODERATE_OVERLAP'
        ? 'Giao thoa Trung bình'
        : 'Tín hiệu Độc lập Tốt';

  const formatLatest = (key: TechnicalSignalKey): string => {
    const v = latestValues[key];
    if (key === 'RSI') return v.toFixed(1);
    if (key === 'MACD') return `${v >= 0 ? '+' : ''}${v.toFixed(1)} bps`;
    if (key === 'BOLLINGER') return `${v.toFixed(0)}%B`;
    return `${v >= 0 ? '+' : ''}${v.toFixed(0)}% VA`;
  };

  const vifList: SignalVifSummary[] = TECHNICAL_SIGNAL_SPECS.map((s, idx) => {
    const vif = vifValues[idx];
    const status: SignalVifSummary['status'] =
      vif >= 4.5 ? 'HIGH_REDUNDANCY' : vif >= 2.3 ? 'MODERATE_OVERLAP' : 'INDEPENDENT';
    const statusLabel =
      status === 'HIGH_REDUNDANCY'
        ? 'Trùng lặp Cao'
        : status === 'MODERATE_OVERLAP'
          ? 'Giao thoa Vừa'
          : 'Độc lập';
    return {
      key: s.key,
      shortLabel: s.shortLabel,
      label: s.label,
      agentConsumer: s.agentConsumer,
      latestValueLabel: formatLatest(s.key),
      vif,
      status,
      statusLabel,
    };
  });

  let collinearityAdvice =
    'Bộ 4 chỉ báo giữ độ độc lập tốt — điểm đồng thuận của Hội đồng ít bị khuếch đại ảo.';
  let agentCalibrationNote =
    'Duy trì phân bổ chuẩn giữa Quant Analyst (RSI/MACD/BB) và Liquidity Hunter (Volume Profile).';

  if (overallRegime === 'HIGH_MULTICOLLINEARITY' && highest) {
    collinearityAdvice = `Cảnh báo đa cộng tuyến: ${highest.labelA} & ${highest.labelB} trùng pha (r = ${highest.r >= 0 ? '+' : ''}${highest.r.toFixed(2)}, R² ${Math.round(highest.r * highest.r * 100)}%). Điểm đồng thuận có nguy cơ đếm lặp cùng một động lượng.`;
    agentCalibrationNote =
      highest.sigA === 'VOLUME_PROFILE' || highest.sigB === 'VOLUME_PROFILE'
        ? 'Tăng trọng số Orderflow Radar & Risk Guardian để tránh Price/Volume cùng hội tụ giả.'
        : 'Hạ bớt trọng số Quant Analyst (~5–10%) hoặc nâng ngưỡng minConsensusScore lên +4đ để lọc đếm lặp.';
  } else if (overallRegime === 'MODERATE_OVERLAP' && highest) {
    collinearityAdvice = `${highest.labelA} và ${highest.labelB} có giao thoa trung bình (r = ${highest.r >= 0 ? '+' : ''}${highest.r.toFixed(2)}). Volume Profile đang đóng vai trò lọc cấu trúc độc lập.`;
    agentCalibrationNote =
      'Giữ cân bằng Quant Analyst và ưu tiên xác nhận thêm từ Volume Profile POC trước khi mở vị thế.';
  }

  return {
    timeframe,
    windowBars,
    sampleBars,
    insufficientData: false,
    signals: TECHNICAL_SIGNAL_SPECS,
    matrix,
    vifList,
    avgAbsCorrelation,
    redundancyIndexPct,
    maxVif,
    effectiveSignalCount,
    overallRegime,
    overallRegimeLabel,
    highestOverlapPair: highest
      ? {
          sigA: highest.sigA,
          sigB: highest.sigB,
          labelA: highest.labelA,
          labelB: highest.labelB,
          r: highest.r,
          rSquaredPct: Math.round(highest.r * highest.r * 100),
        }
      : null,
    mostOrthogonalPair: lowest
      ? {
          sigA: lowest.sigA,
          sigB: lowest.sigB,
          labelA: lowest.labelA,
          labelB: lowest.labelB,
          r: lowest.r,
        }
      : null,
    collinearityAdvice,
    agentCalibrationNote,
    updatedAt: now,
  };
}
