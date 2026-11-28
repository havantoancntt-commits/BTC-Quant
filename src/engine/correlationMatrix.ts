import { generateRealisticBTCSeries, sanitizeCandles } from './indicators';
import type { Candle, TimeframeKey } from './types';

export interface CorrelationPairSpec {
  symbol: string;
  binanceSymbol: string;
  shortLabel: string;
  name: string;
  roleLabel: string;
}

export const DEFAULT_CORRELATION_PAIRS: readonly CorrelationPairSpec[] = [
  {
    symbol: 'BTC/USDT',
    binanceSymbol: 'BTCUSDT',
    shortLabel: 'BTC',
    name: 'Bitcoin',
    roleLabel: 'Tài sản Neo Vĩ mô',
  },
  {
    symbol: 'ETH/USDT',
    binanceSymbol: 'ETHUSDT',
    shortLabel: 'ETH',
    name: 'Ethereum',
    roleLabel: 'Large-Cap Layer 1',
  },
  {
    symbol: 'SOL/USDT',
    binanceSymbol: 'SOLUSDT',
    shortLabel: 'SOL',
    name: 'Solana',
    roleLabel: 'High-Beta Momentum',
  },
  {
    symbol: 'BNB/USDT',
    binanceSymbol: 'BNBUSDT',
    shortLabel: 'BNB',
    name: 'BNB Chain',
    roleLabel: 'Exchange Ecosystem',
  },
  {
    symbol: 'XRP/USDT',
    binanceSymbol: 'XRPUSDT',
    shortLabel: 'XRP',
    name: 'XRP Ledger',
    roleLabel: 'Idiosyncratic Flow',
  },
] as const;

export type CorrelationCouplingRegime =
  | 'SAME_ASSET'
  | 'STRONG_POSITIVE'
  | 'MODERATE_POSITIVE'
  | 'DECOUPLED'
  | 'INVERSE';

export type MarketCouplingSummaryRegime =
  | 'HIGH_BETA_SYNC'
  | 'SELECTIVE_ROTATION'
  | 'MACRO_DECOUPLING';

export type CorrelationDataStatus = 'EXCHANGE_KLINES' | 'SIMULATED_MODEL';

export interface CorrelationCell {
  rowSymbol: string;
  colSymbol: string;
  rowShort: string;
  colShort: string;
  r: number;
  rSquared: number;
  betaRelative: number;
  sampleReturns: number;
  regime: CorrelationCouplingRegime;
  regimeLabel: string;
}

export interface CorrelationPairHighlight {
  pairA: string;
  pairB: string;
  shortA: string;
  shortB: string;
  r: number;
  rSquared: number;
  betaRelative: number;
}

export interface CorrelationAgentGuidance {
  couplingRegime: MarketCouplingSummaryRegime;
  couplingTitle: string;
  couplingSummary: string;
  macroScoutNote: string;
  regimeSentinelNote: string;
  riskGuardianNote: string;
}

export interface CorrelationMatrixReport {
  timeframe: TimeframeKey;
  lookbackBars: number;
  updatedAt: number;
  dataStatus: CorrelationDataStatus;
  sourceLabel: string;
  pairs: CorrelationPairSpec[];
  matrix: CorrelationCell[][];
  btcAvgCorrelation: number;
  ethBtcCorrelation: number;
  solBtcCorrelation: number;
  highestCoupledPair: CorrelationPairHighlight | null;
  mostDecoupledPair: CorrelationPairHighlight | null;
  agentGuidance: CorrelationAgentGuidance;
}

export function computeLogReturns(closes: number[]): number[] {
  const valid = closes.filter((c) => Number.isFinite(c) && c > 0);
  if (valid.length < 2) return [];
  const returns: number[] = [];
  for (let i = 1; i < valid.length; i += 1) {
    returns.push(Math.log(valid[i] / valid[i - 1]));
  }
  return returns;
}

export function computePearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;

  const ax = xs.slice(xs.length - n);
  const ay = ys.slice(ys.length - n);

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += ax[i];
    sumY += ay[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = ax[i] - meanX;
    const dy = ay[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }

  const denom = Math.sqrt(varX * varY);
  if (!Number.isFinite(denom) || denom <= 1e-12) return 0;
  const raw = cov / denom;
  const clamped = Math.max(-1, Math.min(1, raw));
  return Number(clamped.toFixed(3));
}

export function computeRelativeBeta(assetReturns: number[], benchmarkReturns: number[]): number {
  const n = Math.min(assetReturns.length, benchmarkReturns.length);
  if (n < 2) return 0;

  const ax = assetReturns.slice(assetReturns.length - n);
  const bx = benchmarkReturns.slice(benchmarkReturns.length - n);

  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i += 1) {
    sumA += ax[i];
    sumB += bx[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;

  let cov = 0;
  let varB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = ax[i] - meanA;
    const db = bx[i] - meanB;
    cov += da * db;
    varB += db * db;
  }

  if (!Number.isFinite(varB) || varB <= 1e-12) return 0;
  return Number((cov / varB).toFixed(2));
}

export function classifyPairCorrelation(r: number, sameAsset: boolean): {
  regime: CorrelationCouplingRegime;
  regimeLabel: string;
} {
  if (sameAsset) {
    return { regime: 'SAME_ASSET', regimeLabel: 'Tham chiếu Chính' };
  }
  if (r >= 0.7) {
    return { regime: 'STRONG_POSITIVE', regimeLabel: 'Đồng pha Mạnh' };
  }
  if (r >= 0.35) {
    return { regime: 'MODERATE_POSITIVE', regimeLabel: 'Đồng pha Trung bình' };
  }
  if (r <= -0.35) {
    return { regime: 'INVERSE', regimeLabel: 'Nghịch pha' };
  }
  return { regime: 'DECOUPLED', regimeLabel: 'Tách nhịp / Độc lập' };
}

function buildAgentGuidance(params: {
  btcAvgCorrelation: number;
  ethBtcCorrelation: number;
  solBtcCorrelation: number;
  mostDecoupledPair: CorrelationPairHighlight | null;
}): CorrelationAgentGuidance {
  const { btcAvgCorrelation, ethBtcCorrelation, solBtcCorrelation, mostDecoupledPair } = params;

  if (btcAvgCorrelation >= 0.72) {
    return {
      couplingRegime: 'HIGH_BETA_SYNC',
      couplingTitle: 'Đồng pha Beta Hệ thống Cao (Risk-On / Risk-Off Chung)',
      couplingSummary: `Tương quan bình quân BTC–Alt đạt ${btcAvgCorrelation.toFixed(2)} (ETH ${ethBtcCorrelation.toFixed(2)}, SOL ${solBtcCorrelation.toFixed(2)}). Toàn thị trường đang di chuyển theo dòng tiền vĩ mô chung của Bitcoin.`,
      macroScoutNote:
        'Macro Scout ưu tiên xác nhận hướng đi BTC bằng đồng thuận tăng/giảm của ETH & SOL trước khi chấm điểm Breakout.',
      regimeSentinelNote:
        'Regime Sentinel siết cảnh báo bẫy thanh khoản giả nếu BTC bứt phá nhưng ETH hoặc SOL phân kỳ chậm nhịp.',
      riskGuardianNote:
        'Risk Guardian giảm tỷ trọng phơi nhiễm chéo do đa dạng hóa cặp chính không giúp giảm Drawdown khi đồng pha > 0.72.',
    };
  }

  if (btcAvgCorrelation >= 0.35) {
    return {
      couplingRegime: 'SELECTIVE_ROTATION',
      couplingTitle: 'Luân chuyển Dòng tiền Chọn lọc (Beta Phân hóa)',
      couplingSummary: `Tương quan bình quân BTC–Alt ở mức ${btcAvgCorrelation.toFixed(2)} (ETH ${ethBtcCorrelation.toFixed(2)}, SOL ${solBtcCorrelation.toFixed(2)}). Dòng tiền đang phân hóa theo từng hệ sinh thái.`,
      macroScoutNote:
        'Macro Scout giữ trọng số trung tính giữa tín hiệu BTC và độ rộng thị trường để tránh nhiễu từ các altcoin yếu.',
      regimeSentinelNote:
        'Quant Analyst & Regime Sentinel ưu tiên cấu trúc Orderflow nội tại của BTCUSDT thay vì suy diễn quá mức từ Altcoin.',
      riskGuardianNote: mostDecoupledPair
        ? `Risk Guardian nhận diện cặp ${mostDecoupledPair.shortA}/${mostDecoupledPair.shortB} (r=${mostDecoupledPair.r.toFixed(2)}) ít nhiễu chéo nhất cho phân bổ cân bằng.`
        : 'Risk Guardian duy trì định mức rủi ro chuẩn theo cấu hình vốn hiện tại.',
    };
  }

  return {
    couplingRegime: 'MACRO_DECOUPLING',
    couplingTitle: 'Tách nhịp Độc lập / Phân kỳ Đa tài sản',
    couplingSummary: `Tương quan bình quân BTC–Alt hạ xuống ${btcAvgCorrelation.toFixed(2)}. Các cặp giao dịch đang vận động theo xúc tác riêng hoặc xuất hiện dòng tiền phòng hộ ngược chiều.`,
    macroScoutNote:
      'Macro Scout hạ ảnh hưởng của nhiễu altcoin và tập trung thuần túy vào cấu trúc HTF + CVD trực tiếp của BTC/USDT.',
    regimeSentinelNote:
      'Regime Sentinel đánh dấu trạng thái phân kỳ liên thị trường — cần xác nhận đóng nến & thanh khoản dày trước khi mở vị thế.',
    riskGuardianNote:
      'Risk Guardian nới biên an toàn tương quan nhưng giữ trần Margin/Leverage chặt vì biến động riêng lẻ có thể tăng đột ngột.',
  };
}

export function computeCorrelationMatrix(params: {
  seriesBySymbol: Record<string, number[]>;
  pairs?: readonly CorrelationPairSpec[];
  timeframe: TimeframeKey;
  lookbackBars: number;
  dataStatus: CorrelationDataStatus;
  sourceLabel: string;
  updatedAt?: number;
}): CorrelationMatrixReport {
  const pairs = [...(params.pairs ?? DEFAULT_CORRELATION_PAIRS)];
  const returnsBySymbol: Record<string, number[]> = {};
  for (const pair of pairs) {
    const closes = params.seriesBySymbol[pair.symbol] ?? params.seriesBySymbol[pair.binanceSymbol] ?? [];
    returnsBySymbol[pair.symbol] = computeLogReturns(closes.slice(-(params.lookbackBars + 1)));
  }

  const matrix: CorrelationCell[][] = [];
  const offDiagonals: CorrelationPairHighlight[] = [];

  for (let i = 0; i < pairs.length; i += 1) {
    const rowPair = pairs[i];
    const rowReturns = returnsBySymbol[rowPair.symbol] ?? [];
    const rowCells: CorrelationCell[] = [];

    for (let j = 0; j < pairs.length; j += 1) {
      const colPair = pairs[j];
      const colReturns = returnsBySymbol[colPair.symbol] ?? [];
      const sameAsset = i === j;
      const sampleReturns = Math.min(rowReturns.length, colReturns.length);
      const r = sameAsset ? 1 : computePearsonCorrelation(rowReturns, colReturns);
      const rSquared = sameAsset ? 1 : Number((r * r).toFixed(3));
      const betaRelative = sameAsset ? 1 : computeRelativeBeta(rowReturns, colReturns);
      const { regime, regimeLabel } = classifyPairCorrelation(r, sameAsset);

      rowCells.push({
        rowSymbol: rowPair.symbol,
        colSymbol: colPair.symbol,
        rowShort: rowPair.shortLabel,
        colShort: colPair.shortLabel,
        r,
        rSquared,
        betaRelative,
        sampleReturns,
        regime,
        regimeLabel,
      });

      if (i < j) {
        offDiagonals.push({
          pairA: rowPair.symbol,
          pairB: colPair.symbol,
          shortA: rowPair.shortLabel,
          shortB: colPair.shortLabel,
          r,
          rSquared,
          betaRelative,
        });
      }
    }
    matrix.push(rowCells);
  }

  const btcIndex = pairs.findIndex((p) => p.shortLabel === 'BTC');
  const ethIndex = pairs.findIndex((p) => p.shortLabel === 'ETH');
  const solIndex = pairs.findIndex((p) => p.shortLabel === 'SOL');

  const btcOffDiagonals =
    btcIndex >= 0
      ? matrix[btcIndex].filter((_, idx) => idx !== btcIndex).map((c) => c.r)
      : [];
  const btcAvgCorrelation =
    btcOffDiagonals.length > 0
      ? Number(
          (btcOffDiagonals.reduce((acc, v) => acc + v, 0) / btcOffDiagonals.length).toFixed(3),
        )
      : 0;

  const ethBtcCorrelation =
    btcIndex >= 0 && ethIndex >= 0 ? matrix[btcIndex][ethIndex].r : 0;
  const solBtcCorrelation =
    btcIndex >= 0 && solIndex >= 0 ? matrix[btcIndex][solIndex].r : 0;

  const highestCoupledPair =
    offDiagonals.length > 0
      ? offDiagonals.reduce((best, cur) => (cur.r > best.r ? cur : best), offDiagonals[0])
      : null;

  const mostDecoupledPair =
    offDiagonals.length > 0
      ? offDiagonals.reduce(
          (best, cur) => (Math.abs(cur.r) < Math.abs(best.r) ? cur : best),
          offDiagonals[0],
        )
      : null;

  return {
    timeframe: params.timeframe,
    lookbackBars: params.lookbackBars,
    updatedAt: params.updatedAt ?? Date.now(),
    dataStatus: params.dataStatus,
    sourceLabel: params.sourceLabel,
    pairs,
    matrix,
    btcAvgCorrelation,
    ethBtcCorrelation,
    solBtcCorrelation,
    highestCoupledPair,
    mostDecoupledPair,
    agentGuidance: buildAgentGuidance({
      btcAvgCorrelation,
      ethBtcCorrelation,
      solBtcCorrelation,
      mostDecoupledPair,
    }),
  };
}

/**
 * Deterministic multi-asset return generator anchored on BTC candle returns.
 * Used ONLY when external REST exchange klines are unreachable (offline/sandbox fallback)
 * and transparently flagged as dataStatus = 'SIMULATED_MODEL'.
 */
export function buildDeterministicMultiAssetSeries(params: {
  baseCandles?: Candle[];
  lookbackBars: number;
  timeframe: TimeframeKey;
}): Record<string, number[]> {
  const neededCloses = Math.max(24, params.lookbackBars + 1);
  const tfSeedOffset =
    params.timeframe === '1d'
      ? 907
      : params.timeframe === '4h'
        ? 613
        : params.timeframe === '1h'
          ? 311
          : 109;

  let btcCloses: number[] = [];
  if (params.baseCandles && params.baseCandles.length >= 16) {
    const clean = sanitizeCandles(params.baseCandles).candles;
    btcCloses = clean.map((c) => c.close).filter((c) => Number.isFinite(c) && c > 0);
  }
  if (btcCloses.length < neededCloses) {
    const synthetic = generateRealisticBTCSeries(neededCloses + 12, 92400, 4242 + tfSeedOffset, params.timeframe);
    btcCloses = synthetic.map((c) => c.close);
  } else {
    btcCloses = btcCloses.slice(-neededCloses);
  }

  const btcReturns = computeLogReturns(btcCloses);

  // Asset dynamics profiles calibrated to crypto market structure
  const specs: Array<{
    symbol: string;
    startPrice: number;
    betaToBtc: number;
    idioAmplitude: number;
    phase: number;
    freq: number;
  }> = [
    { symbol: 'ETH/USDT', startPrice: 3280, betaToBtc: 0.94, idioAmplitude: 0.0028, phase: 0.4, freq: 0.43 },
    { symbol: 'SOL/USDT', startPrice: 214, betaToBtc: 1.18, idioAmplitude: 0.0056, phase: 1.3, freq: 0.57 },
    { symbol: 'BNB/USDT', startPrice: 642, betaToBtc: 0.72, idioAmplitude: 0.0044, phase: 2.1, freq: 0.37 },
    { symbol: 'XRP/USDT', startPrice: 1.48, betaToBtc: 0.46, idioAmplitude: 0.0092, phase: 0.9, freq: 0.71 },
  ];

  const seriesBySymbol: Record<string, number[]> = {
    'BTC/USDT': btcCloses,
  };

  for (const spec of specs) {
    const closes = [spec.startPrice];
    let price = spec.startPrice;
    for (let i = 0; i < btcReturns.length; i += 1) {
      const wave =
        Math.sin((i + tfSeedOffset * 0.13) * spec.freq + spec.phase) * 0.65 +
        Math.cos((i + 7) * (spec.freq * 1.67) - spec.phase) * 0.35;
      const r = btcReturns[i] * spec.betaToBtc + wave * spec.idioAmplitude;
      price = Math.max(0.01, price * Math.exp(r));
      closes.push(Number(price.toFixed(spec.startPrice < 10 ? 4 : 2)));
    }
    seriesBySymbol[spec.symbol] = closes;
  }

  return seriesBySymbol;
}
