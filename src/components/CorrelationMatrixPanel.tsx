import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Compass, Network, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  buildDeterministicMultiAssetSeries,
  computeCorrelationMatrix,
  type CorrelationCell,
  type CorrelationMatrixReport,
} from '../engine/correlationMatrix';
import type { Candle, TimeframeKey } from '../engine/types';

interface CorrelationMatrixPanelProps {
  activeTimeframe?: TimeframeKey;
  candles?: Candle[];
}

const MATRIX_TIMEFRAMES: readonly TimeframeKey[] = ['15m', '1h', '4h', '1d'];
const MATRIX_WINDOWS = [24, 48, 96] as const;

function normalizePanelTimeframe(tf?: TimeframeKey): TimeframeKey {
  if (tf === '1h' || tf === '4h' || tf === '1d' || tf === '15m') return tf;
  return '15m';
}

function formatSignedR(r: number): string {
  const fixed = r.toFixed(2);
  if (r > 0 && fixed !== '0.00' && fixed !== '-0.00') return `+${fixed}`;
  return fixed === '-0.00' ? '0.00' : fixed;
}

function getCorrelationCellClasses(cell: CorrelationCell, isSelected: boolean): string {
  const ring = isSelected
    ? 'ring-2 ring-amber-400/90 border-amber-300/80 shadow-[0_0_0_1px_rgba(251,191,36,0.25)]'
    : '';

  if (cell.regime === 'SAME_ASSET') {
    return `bg-white/[0.04] border-white/10 text-slate-400 ${ring}`;
  }
  if (cell.r >= 0.8) {
    return `bg-emerald-500/28 border-emerald-400/45 text-emerald-100 hover:bg-emerald-500/36 ${ring}`;
  }
  if (cell.r >= 0.65) {
    return `bg-emerald-500/18 border-emerald-400/35 text-emerald-200 hover:bg-emerald-500/26 ${ring}`;
  }
  if (cell.r >= 0.35) {
    return `bg-teal-500/15 border-teal-400/30 text-teal-200 hover:bg-teal-500/24 ${ring}`;
  }
  if (cell.r <= -0.35) {
    return `bg-rose-500/25 border-rose-400/45 text-rose-100 hover:bg-rose-500/34 ${ring}`;
  }
  return `bg-slate-800/75 border-white/10 text-slate-300 hover:bg-slate-700/75 ${ring}`;
}

function getCorrelationTextTone(r: number): string {
  if (r >= 0.7) return 'text-emerald-400';
  if (r >= 0.35) return 'text-teal-300';
  if (r <= -0.35) return 'text-rose-400';
  return 'text-slate-200';
}

export function CorrelationMatrixPanel({
  activeTimeframe = '15m',
  candles = [],
}: CorrelationMatrixPanelProps) {
  const [timeframe, setTimeframe] = useState<TimeframeKey>(() =>
    normalizePanelTimeframe(activeTimeframe),
  );
  const [lookbackBars, setLookbackBars] = useState<number>(48);
  const [loading, setLoading] = useState<boolean>(false);
  const [serverReport, setServerReport] = useState<CorrelationMatrixReport | null>(null);
  const [selectedCoords, setSelectedCoords] = useState<{ row: number; col: number }>({
    row: 0,
    col: 1, // Default: BTC/USDT ↔ ETH/USDT
  });

  // Immediate deterministic baseline report before backend fetch completes
  const fallbackReport = useMemo<CorrelationMatrixReport>(() => {
    const seriesBySymbol = buildDeterministicMultiAssetSeries({
      baseCandles: candles,
      lookbackBars,
      timeframe,
    });
    return computeCorrelationMatrix({
      seriesBySymbol,
      timeframe,
      lookbackBars,
      dataStatus: 'SIMULATED_MODEL',
      sourceLabel: 'Mô hình Tương quan BTC-Seeded',
    });
  }, [candles, lookbackBars, timeframe]);

  const fetchCorrelations = useCallback(
    async (tf: TimeframeKey, win: number, forceRefresh = false) => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/market/correlations?interval=${encodeURIComponent(tf)}&window=${win}${
            forceRefresh ? '&refresh=1' : ''
          }`,
        );
        if (!res.ok) return;
        const json = (await res.json()) as {
          ok?: boolean;
          report?: CorrelationMatrixReport;
        };
        if (json.ok && json.report) {
          setServerReport(json.report);
        }
      } catch {
        // Keep deterministic BTC-seeded report cleanly when network fails
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void fetchCorrelations(timeframe, lookbackBars, false);
  }, [timeframe, lookbackBars, fetchCorrelations]);

  const report =
    serverReport &&
    serverReport.timeframe === timeframe &&
    serverReport.lookbackBars === lookbackBars
      ? serverReport
      : fallbackReport;

  const safeRow = Math.min(selectedCoords.row, Math.max(0, report.matrix.length - 1));
  const safeCol = Math.min(selectedCoords.col, Math.max(0, report.matrix.length - 1));
  const activeCell =
    report.matrix[safeRow]?.[safeCol] ?? report.matrix[0]?.[1] ?? report.matrix[0]?.[0];

  const isLiveData = report.dataStatus === 'EXCHANGE_KLINES';

  const solBeta = report.matrix[2]?.[0]?.betaRelative ?? 1;
  const ethR2 = report.matrix[0]?.[1]?.rSquared ?? 0;

  return (
    <section
      data-testid="correlation-matrix-panel"
      aria-labelledby="correlation-matrix-heading"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-5"
    >
      {/* Header & Controls */}
      <div className="space-y-3 border-b border-white/8 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Network className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
            <h2
              id="correlation-matrix-heading"
              className="font-display text-base font-semibold text-slate-100"
            >
              Ma trận Tương quan Thị trường (Cross-Pair Correlation Matrix)
            </h2>
          </div>

          {/* Honest Data Provenance Status */}
          <div
            data-testid="corr-data-source"
            className="flex items-center gap-1.5 text-[11px] font-mono text-slate-300"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isLiveData ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
              aria-hidden="true"
            />
            <span>{report.sourceLabel}</span>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <p className="text-xs text-slate-400 max-w-2xl">
            Hệ số tương quan lợi suất log-return Pearson (−1.00 → +1.00) giữa BTC/USDT và các cặp vốn hóa lớn, làm cơ sở cho Hội đồng Agent điều chỉnh lọc nhiễu &amp; phơi nhiễm rủi ro.
          </p>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">

          {/* Timeframe Switcher */}
          <div
            role="group"
            aria-label="Khung thời gian tương quan"
            className="inline-flex rounded-lg bg-[#070B12] border border-white/10 p-0.5"
          >
            {MATRIX_TIMEFRAMES.map((tf) => {
              const active = timeframe === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  data-testid={`corr-tf-${tf}`}
                  aria-pressed={active}
                  onClick={() => setTimeframe(tf)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-300 hover:text-slate-100'
                  }`}
                >
                  {tf}
                </button>
              );
            })}
          </div>

          {/* Lookback Window Switcher */}
          <div
            role="group"
            aria-label="Cửa sổ nến đối chiếu"
            className="inline-flex rounded-lg bg-[#070B12] border border-white/10 p-0.5"
          >
            {MATRIX_WINDOWS.map((win) => {
              const active = lookbackBars === win;
              return (
                <button
                  key={win}
                  type="button"
                  data-testid={`corr-win-${win}`}
                  aria-pressed={active}
                  onClick={() => setLookbackBars(win)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:text-slate-100'
                  }`}
                >
                  {win}n
                </button>
              );
            })}
          </div>

          {/* Refresh */}
          <button
            type="button"
            data-testid="corr-refresh-btn"
            disabled={loading}
            onClick={() => void fetchCorrelations(timeframe, lookbackBars, true)}
            className="px-2.5 py-1.5 rounded-lg bg-[#070B12] hover:bg-slate-800 border border-white/12 text-xs font-medium text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-sky-400 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Làm mới</span>
          </button>
          </div>
        </div>
      </div>

      {/* Headline Pair Telemetry Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#070B12] border border-white/8 rounded-lg p-3.5 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] text-slate-400 block">BTC/USDT ↔ ETH/USDT</span>
            <span
              data-testid="corr-kpi-btc-eth"
              className={`font-mono text-xl font-bold tabular-nums ${getCorrelationTextTone(
                report.ethBtcCorrelation,
              )}`}
            >
              {formatSignedR(report.ethBtcCorrelation)}
            </span>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-400 tabular-nums">
            <span className="block text-slate-300">R² {(ethR2 * 100).toFixed(0)}%</span>
            <span>Khung {timeframe} · {lookbackBars} nến</span>
          </div>
        </div>

        <div className="bg-[#070B12] border border-white/8 rounded-lg p-3.5 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] text-slate-400 block">BTC/USDT ↔ SOL/USDT</span>
            <span
              data-testid="corr-kpi-btc-sol"
              className={`font-mono text-xl font-bold tabular-nums ${getCorrelationTextTone(
                report.solBtcCorrelation,
              )}`}
            >
              {formatSignedR(report.solBtcCorrelation)}
            </span>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-400 tabular-nums">
            <span className="block text-slate-300">Beta SOL/BTC: {solBeta.toFixed(2)}x</span>
            <span>Độ nhạy biến động</span>
          </div>
        </div>

        <div className="bg-[#070B12] border border-white/8 rounded-lg p-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[11px] text-slate-400 block">Đồng pha BTC–Alts TB</span>
            <span
              data-testid="corr-kpi-avg"
              className={`font-mono text-xl font-bold tabular-nums ${getCorrelationTextTone(
                report.btcAvgCorrelation,
              )}`}
            >
              {formatSignedR(report.btcAvgCorrelation)}
            </span>
          </div>
          <div className="text-right text-[11px] text-slate-300 max-w-[170px] leading-snug">
            {report.agentGuidance.couplingRegime === 'HIGH_BETA_SYNC'
              ? 'Đồng pha Beta Cao'
              : report.agentGuidance.couplingRegime === 'SELECTIVE_ROTATION'
                ? 'Luân chuyển Chọn lọc'
                : 'Phân kỳ Đa tài sản'}
          </div>
        </div>
      </div>

      {/* Symmetric Heatmap Matrix + Interactive Pair Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-3 min-w-0">
          <div className="overflow-x-auto pb-1">
            <div
              role="grid"
              aria-label="Bảng ma trận tương quan các cặp crypto chính"
              className="min-w-[460px] space-y-1.5"
            >
              {/* Column Headers */}
              <div className="grid grid-cols-[96px_repeat(5,minmax(68px,1fr))] gap-1.5 items-center">
                <div className="text-[11px] font-mono text-slate-500 pl-2">Cặp / Cặp</div>
                {report.pairs.map((pair, colIdx) => (
                  <div
                    key={pair.symbol}
                    className={`text-center py-1 rounded text-xs font-mono font-semibold ${
                      safeCol === colIdx ? 'text-amber-300' : 'text-slate-300'
                    }`}
                  >
                    {pair.shortLabel}
                    <span className="text-[10px] text-slate-500 font-normal block">/USDT</span>
                  </div>
                ))}
              </div>

              {/* Matrix Rows */}
              {report.matrix.map((rowCells, rowIdx) => {
                const rowSpec = report.pairs[rowIdx];
                return (
                  <div
                    key={rowSpec.symbol}
                    role="row"
                    className="grid grid-cols-[96px_repeat(5,minmax(68px,1fr))] gap-1.5 items-stretch"
                  >
                    <div
                      className={`flex flex-col justify-center pl-2 pr-1 rounded text-left ${
                        safeRow === rowIdx ? 'text-amber-300' : 'text-slate-200'
                      }`}
                    >
                      <span className="font-mono text-xs font-semibold leading-tight">
                        {rowSpec.shortLabel}/USDT
                      </span>
                      <span className="text-[10px] text-slate-500 truncate">
                        {rowSpec.name}
                      </span>
                    </div>

                    {rowCells.map((cell, colIdx) => {
                      const isSelected =
                        (safeRow === rowIdx && safeCol === colIdx) ||
                        (safeRow === colIdx && safeCol === rowIdx);
                      return (
                        <button
                          key={`${cell.rowShort}-${cell.colShort}`}
                          type="button"
                          data-testid={`corr-cell-${cell.rowShort}-${cell.colShort}`}
                          aria-pressed={isSelected}
                          aria-label={`${cell.rowSymbol} với ${cell.colSymbol}: hệ số tương quan ${formatSignedR(
                            cell.r,
                          )}, R bình phương ${(cell.rSquared * 100).toFixed(0)} phần trăm`}
                          onMouseEnter={() => setSelectedCoords({ row: rowIdx, col: colIdx })}
                          onFocus={() => setSelectedCoords({ row: rowIdx, col: colIdx })}
                          onClick={() => setSelectedCoords({ row: rowIdx, col: colIdx })}
                          className={`rounded-lg border px-1.5 py-2 text-center transition-all cursor-pointer ${getCorrelationCellClasses(
                            cell,
                            isSelected,
                          )}`}
                        >
                          <span className="font-mono text-xs sm:text-[13px] font-bold tabular-nums block leading-tight">
                            {cell.regime === 'SAME_ASSET' ? '1.00' : formatSignedR(cell.r)}
                          </span>
                          <span className="font-mono text-[10px] opacity-75 tabular-nums block mt-0.5">
                            {cell.regime === 'SAME_ASSET'
                              ? 'REF'
                              : `R² ${(cell.rSquared * 100).toFixed(0)}%`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Thermal Scale Legend */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11px] text-slate-400">
            <div className="flex items-center gap-2">
              <span className="font-mono text-rose-300">-1.00 Nghịch pha</span>
              <div
                aria-hidden="true"
                className="w-28 h-2 rounded-sm bg-gradient-to-r from-rose-500/75 via-slate-600/70 to-emerald-500/80 border border-white/10"
              />
              <span className="font-mono text-emerald-300">+1.00 Đồng pha</span>
            </div>
            {report.highestCoupledPair && report.mostDecoupledPair && (
              <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                Mạnh nhất:{' '}
                <span className="text-emerald-300">
                  {report.highestCoupledPair.shortA}/{report.highestCoupledPair.shortB} (
                  {formatSignedR(report.highestCoupledPair.r)})
                </span>
                {' · '}
                Độc lập nhất:{' '}
                <span className="text-sky-300">
                  {report.mostDecoupledPair.shortA}/{report.mostDecoupledPair.shortB} (
                  {formatSignedR(report.mostDecoupledPair.r)})
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Interactive Pair & Agent Strategy Inspector */}
        {activeCell && (
          <div
            data-testid="correlation-pair-inspector"
            className="lg:col-span-5 bg-[#070B12] border border-white/10 rounded-xl p-4 space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/8 pb-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-mono font-semibold text-amber-300">
                  <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
                  <span data-testid="corr-inspector-pair">
                    {activeCell.rowSymbol} ↔ {activeCell.colSymbol}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Chế độ liên kết: <span className="text-slate-200 font-medium">{activeCell.regimeLabel}</span>
                </p>
              </div>
              <span
                data-testid="corr-inspector-r"
                className={`font-mono text-lg font-bold tabular-nums ${
                  activeCell.regime === 'SAME_ASSET'
                    ? 'text-slate-300'
                    : getCorrelationTextTone(activeCell.r)
                }`}
              >
                r = {activeCell.regime === 'SAME_ASSET' ? '1.000' : formatSignedR(activeCell.r)}
              </span>
            </div>

            {/* Pair Statistics */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="bg-[#0C121E] border border-white/8 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-400 block">Giải thích R²</span>
                <span className="font-mono font-semibold text-slate-100 tabular-nums">
                  {(activeCell.rSquared * 100).toFixed(1)}%
                </span>
              </div>
              <div className="bg-[#0C121E] border border-white/8 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-400 block">
                  Beta {activeCell.rowShort}/{activeCell.colShort}
                </span>
                <span className="font-mono font-semibold text-sky-300 tabular-nums">
                  {activeCell.betaRelative.toFixed(2)}x
                </span>
              </div>
              <div className="bg-[#0C121E] border border-white/8 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-400 block">Mẫu Nến</span>
                <span className="font-mono font-semibold text-slate-100 tabular-nums">
                  {activeCell.sampleReturns} bars
                </span>
              </div>
            </div>

            {/* Multi-Agent Strategic Adjustment Readout */}
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <Compass className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                <span>Điều chỉnh Chiến lược Hội đồng Agent</span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                {report.agentGuidance.couplingSummary}
              </p>
              <div className="space-y-2 text-[11px] leading-snug">
                <div className="p-2.5 rounded-lg bg-[#0C121E] border border-white/8">
                  <span className="font-mono text-[10px] text-sky-400 font-semibold block mb-0.5">
                    MACRO SCOUT · Trinh sát Vĩ mô
                  </span>
                  <span className="text-slate-300">{report.agentGuidance.macroScoutNote}</span>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0C121E] border border-white/8">
                  <span className="font-mono text-[10px] text-purple-400 font-semibold block mb-0.5">
                    REGIME SENTINEL · Giám sát Chế độ
                  </span>
                  <span className="text-slate-300">{report.agentGuidance.regimeSentinelNote}</span>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0C121E] border border-white/8 flex items-start gap-2">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <span className="font-mono text-[10px] text-amber-400 font-semibold block mb-0.5">
                      RISK GUARDIAN · Phơi nhiễm Danh mục
                    </span>
                    <span className="text-slate-300">{report.agentGuidance.riskGuardianNote}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
