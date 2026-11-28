import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Layers3 } from 'lucide-react';
import {
  computeSignalCorrelationHeatmap,
  type SignalCorrelationCell,
  type SignalCorrelationHeatmapReport,
} from '../engine/signalCorrelationHeatmap';
import type { Candle, TimeframeKey } from '../engine/types';

interface SignalCorrelationHeatmapPanelProps {
  candles?: Candle[];
  activeTimeframe?: TimeframeKey;
}

type SignalDisplayMode = 'PEARSON_R' | 'SHARED_R2';

const WINDOW_OPTIONS = [30, 50, 80] as const;

function formatSignedR(r: number): string {
  const fixed = r.toFixed(2);
  if (r > 0 && fixed !== '0.00' && fixed !== '-0.00') return `+${fixed}`;
  return fixed === '-0.00' ? '0.00' : fixed;
}

function getSignalCellClasses(cell: SignalCorrelationCell, isSelected: boolean): string {
  const ring = isSelected
    ? 'ring-2 ring-amber-400/90 border-amber-300/80 shadow-[0_0_0_1px_rgba(251,191,36,0.25)]'
    : '';

  if (cell.tier === 'SELF') {
    return `bg-white/[0.04] border-white/10 text-slate-400 ${ring}`;
  }
  if (cell.tier === 'CRITICAL_COLLINEAR') {
    return `bg-amber-500/26 border-amber-400/50 text-amber-100 hover:bg-amber-500/34 ${ring}`;
  }
  if (cell.tier === 'MODERATE_OVERLAP') {
    return `bg-sky-500/18 border-sky-400/35 text-sky-100 hover:bg-sky-500/26 ${ring}`;
  }
  if (cell.tier === 'INVERSE_DIVERGENT') {
    return `bg-rose-500/22 border-rose-400/45 text-rose-100 hover:bg-rose-500/30 ${ring}`;
  }
  return `bg-emerald-500/14 border-emerald-400/30 text-emerald-200 hover:bg-emerald-500/22 ${ring}`;
}

function getVifTextClass(vif: number): string {
  if (vif >= 4.5) return 'text-amber-300';
  if (vif >= 2.3) return 'text-sky-300';
  return 'text-emerald-400';
}

export function SignalCorrelationHeatmapPanel({
  candles = [],
  activeTimeframe = '15m',
}: SignalCorrelationHeatmapPanelProps) {
  const [windowBars, setWindowBars] = useState<number>(50);
  const [displayMode, setDisplayMode] = useState<SignalDisplayMode>('PEARSON_R');
  const [selectedCoords, setSelectedCoords] = useState<{ row: number; col: number }>({
    row: 0, // RSI-14
    col: 2, // Bollinger %B
  });

  const report = useMemo<SignalCorrelationHeatmapReport>(
    () =>
      computeSignalCorrelationHeatmap({
        candles,
        timeframe: activeTimeframe,
        windowBars,
      }),
    [candles, activeTimeframe, windowBars],
  );

  const safeRow = Math.min(selectedCoords.row, Math.max(0, report.matrix.length - 1));
  const safeCol = Math.min(selectedCoords.col, Math.max(0, report.matrix.length - 1));
  const activeCell =
    report.matrix[safeRow]?.[safeCol] ?? report.matrix[0]?.[2] ?? report.matrix[0]?.[0];

  const rowVif = report.vifList[safeRow];
  const colVif = report.vifList[safeCol];

  return (
    <section
      data-testid="signal-correlation-heatmap-panel"
      aria-labelledby="signal-correlation-heading"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-4 sm:p-6 space-y-5"
    >
      {/* Header & Controls */}
      <div className="space-y-3 border-b border-white/8 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Layers3 className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <h2
              id="signal-correlation-heading"
              className="font-display text-base font-semibold text-slate-100"
            >
              Biểu đồ Tương quan Tín hiệu (Signal Correlation Heatmap)
            </h2>
          </div>

          <div
            data-testid="sig-corr-status"
            className="flex items-center gap-1.5 text-[11px] font-mono text-slate-300 tabular-nums"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                report.insufficientData
                  ? 'bg-slate-400'
                  : report.overallRegime === 'HIGH_MULTICOLLINEARITY'
                    ? 'bg-amber-400'
                    : report.overallRegime === 'MODERATE_OVERLAP'
                      ? 'bg-sky-400'
                      : 'bg-emerald-400'
              }`}
              aria-hidden="true"
            />
            <span>
              {activeTimeframe.toUpperCase()} · {report.sampleBars} nến · {report.overallRegimeLabel}
            </span>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <p className="text-xs text-slate-400 max-w-2xl">
            Đo mức độ đồng pha và đa cộng tuyến (Multi-Collinearity / VIF) giữa RSI, MACD, Bollinger Bands và Volume Profile mà các Agent sử dụng khi chấm điểm đồng thuận.
          </p>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Metric Mode Switcher */}
            <div
              role="group"
              aria-label="Chế độ hiển thị ma trận tín hiệu"
              className="inline-flex rounded-lg bg-[#070B12] border border-white/10 p-0.5"
            >
              {(
                [
                  ['PEARSON_R', 'Hệ số r'],
                  ['SHARED_R2', 'Trùng lặp R²'],
                ] as Array<[SignalDisplayMode, string]>
              ).map(([modeId, label]) => (
                <button
                  key={modeId}
                  type="button"
                  data-testid={`sig-corr-mode-${modeId}`}
                  aria-pressed={displayMode === modeId}
                  onClick={() => setDisplayMode(modeId)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    displayMode === modeId
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Rolling Lookback Switcher */}
            <div
              role="group"
              aria-label="Số nến tính tương quan tín hiệu"
              className="inline-flex rounded-lg bg-[#070B12] border border-white/10 p-0.5"
            >
              {WINDOW_OPTIONS.map((win) => (
                <button
                  key={win}
                  type="button"
                  data-testid={`sig-corr-win-${win}`}
                  aria-pressed={windowBars === win}
                  onClick={() => setWindowBars(win)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    windowBars === win
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:text-slate-100'
                  }`}
                >
                  {win}n
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 3-Card Multi-Collinearity Telemetry Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#070B12] border border-white/8 rounded-lg p-3.5 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] text-slate-400 block">Trùng lặp TB (Mean |r|)</span>
            <span
              data-testid="sig-corr-kpi-redundancy"
              className={`font-mono text-xl font-bold tabular-nums ${
                report.redundancyIndexPct >= 62
                  ? 'text-amber-300'
                  : report.redundancyIndexPct >= 42
                    ? 'text-sky-300'
                    : 'text-emerald-400'
              }`}
            >
              {report.redundancyIndexPct}%
            </span>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-400 tabular-nums">
            <span className="block text-slate-200">|r| TB: {report.avgAbsCorrelation.toFixed(2)}</span>
            <span>{report.overallRegimeLabel}</span>
          </div>
        </div>

        <div className="bg-[#070B12] border border-white/8 rounded-lg p-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[11px] text-slate-400 block">Cặp Giao thoa Lớn nhất</span>
            <span
              data-testid="sig-corr-kpi-highest"
              className="font-mono text-sm font-bold text-slate-100 block truncate mt-0.5"
            >
              {report.highestOverlapPair
                ? `${report.highestOverlapPair.labelA} ↔ ${report.highestOverlapPair.labelB}`
                : '--'}
            </span>
          </div>
          <div className="text-right font-mono text-[11px] tabular-nums shrink-0">
            <span
              className={`text-sm font-bold block ${
                report.highestOverlapPair && Math.abs(report.highestOverlapPair.r) >= 0.78
                  ? 'text-amber-300'
                  : 'text-sky-300'
              }`}
            >
              {report.highestOverlapPair ? `r ${formatSignedR(report.highestOverlapPair.r)}` : '--'}
            </span>
            <span className="text-slate-400">
              R² {report.highestOverlapPair ? `${report.highestOverlapPair.rSquaredPct}%` : '--'}
            </span>
          </div>
        </div>

        <div className="bg-[#070B12] border border-white/8 rounded-lg p-3.5 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] text-slate-400 block">Tín hiệu Độc lập Hiệu dụng</span>
            <span
              data-testid="sig-corr-kpi-neff"
              className={`font-mono text-xl font-bold tabular-nums ${
                report.effectiveSignalCount >= 2.6
                  ? 'text-emerald-400'
                  : report.effectiveSignalCount >= 1.9
                    ? 'text-sky-300'
                    : 'text-amber-300'
              }`}
            >
              {report.effectiveSignalCount.toFixed(1)} / 4.0
            </span>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
            <span className={`block font-semibold whitespace-nowrap ${getVifTextClass(report.maxVif)}`}>
              Max VIF {report.maxVif.toFixed(2)}x
            </span>
            <span className="whitespace-nowrap">Ngưỡng ≥ 4.5x</span>
          </div>
        </div>
      </div>

      {/* 4x4 Heatmap Grid + Multi-Collinearity Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: 4x4 Heatmap + Per-Indicator VIF Bar */}
        <div className="lg:col-span-7 space-y-4 min-w-0">
          <div className="overflow-x-auto pb-1">
            <div
              role="grid"
              aria-label="Ma trận tương quan giữa RSI, MACD, Bollinger Bands và Volume Profile"
              className="w-full space-y-1.5"
            >
              {/* Header Row */}
              <div className="grid grid-cols-[72px_repeat(4,minmax(48px,1fr))] sm:grid-cols-[118px_repeat(4,minmax(72px,1fr))] gap-1 sm:gap-1.5 items-center">
                <div className="text-[11px] font-mono text-slate-500 pl-1 sm:pl-2">Tín hiệu</div>
                {report.signals.map((sig, colIdx) => (
                  <div
                    key={sig.key}
                    className={`text-center py-1 rounded text-[10px] sm:text-xs font-mono font-semibold truncate ${
                      safeCol === colIdx ? 'text-amber-300' : 'text-slate-300'
                    }`}
                  >
                    {sig.shortLabel}
                  </div>
                ))}
              </div>

              {/* Rows */}
              {report.matrix.map((rowCells, rowIdx) => {
                const rowSpec = report.signals[rowIdx];
                return (
                  <div
                    key={rowSpec.key}
                    role="row"
                    className="grid grid-cols-[72px_repeat(4,minmax(48px,1fr))] sm:grid-cols-[118px_repeat(4,minmax(72px,1fr))] gap-1 sm:gap-1.5 items-stretch"
                  >
                    <div
                      className={`flex flex-col justify-center pl-1 sm:pl-2 pr-1 text-left min-w-0 ${
                        safeRow === rowIdx ? 'text-amber-300' : 'text-slate-200'
                      }`}
                    >
                      <span className="font-mono text-[11px] sm:text-xs font-semibold leading-tight truncate">
                        {rowSpec.shortLabel}
                      </span>
                      <span className="text-[10px] text-slate-500 truncate">
                        {rowSpec.agentConsumer}
                      </span>
                    </div>

                    {rowCells.map((cell, colIdx) => {
                      const isSelected =
                        (safeRow === rowIdx && safeCol === colIdx) ||
                        (safeRow === colIdx && safeCol === rowIdx);
                      const primaryDisplay =
                        cell.tier === 'SELF'
                          ? displayMode === 'PEARSON_R'
                            ? '1.00'
                            : '100%'
                          : displayMode === 'PEARSON_R'
                            ? formatSignedR(cell.r)
                            : `${Math.round(cell.rSquared * 100)}%`;

                      const secondaryDisplay =
                        cell.tier === 'SELF'
                          ? `VIF ${cell.vifPairwise.toFixed(1)}x`
                          : displayMode === 'PEARSON_R'
                            ? `R² ${Math.round(cell.rSquared * 100)}%`
                            : `r ${formatSignedR(cell.r)}`;

                      return (
                        <button
                          key={`${cell.rowKey}-${cell.colKey}`}
                          type="button"
                          data-testid={`sig-corr-cell-${cell.rowKey}-${cell.colKey}`}
                          aria-pressed={isSelected}
                          aria-label={`${cell.rowLabel} và ${cell.colLabel}: tương quan ${formatSignedR(
                            cell.r,
                          )}, trùng lặp ${Math.round(cell.rSquared * 100)}%`}
                          onMouseEnter={() => setSelectedCoords({ row: rowIdx, col: colIdx })}
                          onFocus={() => setSelectedCoords({ row: rowIdx, col: colIdx })}
                          onClick={() => setSelectedCoords({ row: rowIdx, col: colIdx })}
                          className={`rounded-lg border px-1.5 py-2.5 text-center transition-all cursor-pointer ${getSignalCellClasses(
                            cell,
                            isSelected,
                          )}`}
                        >
                          <span className="font-mono text-xs sm:text-[13px] font-bold tabular-nums block leading-tight">
                            {primaryDisplay}
                          </span>
                          <span className="font-mono text-[10px] opacity-80 tabular-nums block mt-0.5">
                            {secondaryDisplay}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Color Scale Legend */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span className="text-rose-300">≤ -0.38 Nghịch pha</span>
              <span className="text-emerald-300">|r| &lt; 0.52 Độc lập</span>
              <span className="text-sky-300">0.52–0.77 Giao thoa</span>
              <span className="text-amber-300">≥ 0.78 Đa cộng tuyến</span>
            </div>
          </div>

          {/* Variance Inflation Factor (VIF) Strip per Signal */}
          <div className="bg-[#070B12] border border-white/8 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-200">
                Hệ số Phóng đại Phương sai (VIF từng chỉ báo)
              </span>
              <span className="font-mono text-[10px] text-slate-400">
                VIF &lt; 2.3: Tốt · ≥ 4.5: Dư thừa cao
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {report.vifList.map((item) => (
                <div
                  key={item.key}
                  data-testid={`sig-vif-${item.key}`}
                  className="bg-[#0C121E] border border-white/8 rounded-md px-2.5 py-2 font-mono tabular-nums"
                >
                  <div className="flex items-center justify-between gap-1 text-[10px] text-slate-400">
                    <span className="truncate font-semibold text-slate-300">{item.shortLabel}</span>
                    <span className="text-slate-400 whitespace-nowrap shrink-0">{item.latestValueLabel}</span>
                  </div>
                  <div className={`text-sm font-bold whitespace-nowrap mt-0.5 ${getVifTextClass(item.vif)}`}>
                    VIF {item.vif.toFixed(2)}x
                  </div>
                  <div className="font-sans text-[10px] text-slate-400 truncate mt-0.5">
                    {item.statusLabel}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Multi-Collinearity Inspector & Agent Calibration Advice */}
        {activeCell && (
          <div
            data-testid="sig-corr-inspector"
            className="lg:col-span-5 bg-[#070B12] border border-white/10 rounded-xl p-4 space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/8 pb-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-mono font-semibold text-amber-300">
                  <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span data-testid="sig-inspector-pair" className="truncate">
                    {activeCell.rowLabel} ↔ {activeCell.colLabel}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Trạng thái:{' '}
                  <span className="text-slate-200 font-medium">{activeCell.tierLabel}</span>
                </p>
              </div>
              <span
                data-testid="sig-inspector-r"
                className={`font-mono text-lg font-bold tabular-nums whitespace-nowrap shrink-0 ${
                  activeCell.tier === 'CRITICAL_COLLINEAR'
                    ? 'text-amber-300'
                    : activeCell.tier === 'INVERSE_DIVERGENT'
                      ? 'text-rose-400'
                      : activeCell.tier === 'MODERATE_OVERLAP'
                        ? 'text-sky-300'
                        : 'text-emerald-400'
                }`}
              >
                r = {activeCell.tier === 'SELF' ? '1.00' : formatSignedR(activeCell.r)}
              </span>
            </div>

            {/* Pair Metrics */}
            <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
              <div className="bg-[#0C121E] border border-white/8 rounded-lg p-2.5">
                <span className="font-sans text-[10px] text-slate-400 block">Trùng lặp R²</span>
                <span className="font-semibold text-slate-100">
                  {(activeCell.rSquared * 100).toFixed(1)}%
                </span>
              </div>
              <div className="bg-[#0C121E] border border-white/8 rounded-lg p-2.5">
                <span className="font-sans text-[10px] text-slate-400 block">VIF Cặp</span>
                <span className={`font-semibold ${getVifTextClass(activeCell.vifPairwise)}`}>
                  {activeCell.vifPairwise.toFixed(2)}x
                </span>
              </div>
              <div className="bg-[#0C121E] border border-white/8 rounded-lg p-2.5">
                <span className="font-sans text-[10px] text-slate-400 block">Cửa sổ</span>
                <span className="font-semibold text-slate-100">{activeCell.sampleCount} nến</span>
              </div>
            </div>

            {rowVif && colVif && (
              <div className="p-2.5 rounded-lg bg-[#0C121E] border border-white/8 text-[11px] space-y-1">
                <div className="flex items-center justify-between text-slate-300">
                  <span>{rowVif.label}</span>
                  <span className="font-mono text-slate-400">
                    {rowVif.agentConsumer} · <strong className={getVifTextClass(rowVif.vif)}>VIF {rowVif.vif.toFixed(2)}x</strong>
                  </span>
                </div>
                {rowVif.key !== colVif.key && (
                  <div className="flex items-center justify-between text-slate-300">
                    <span>{colVif.label}</span>
                    <span className="font-mono text-slate-400">
                      {colVif.agentConsumer} · <strong className={getVifTextClass(colVif.vif)}>VIF {colVif.vif.toFixed(2)}x</strong>
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Multi-Collinearity Advisory */}
            <div className="space-y-2.5 pt-1">
              <div className="flex items-start gap-2 p-3 rounded-lg bg-[#0C121E] border border-white/8 text-[11px] leading-relaxed">
                {report.overallRegime === 'HIGH_MULTICOLLINEARITY' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="space-y-1">
                  <span className="font-semibold text-slate-100 block">
                    Chẩn đoán Đa cộng tuyến Tín hiệu
                  </span>
                  <p className="text-slate-300">{report.collinearityAdvice}</p>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#0C121E] border border-white/8 text-[11px] leading-snug">
                <span className="font-mono text-[10px] text-sky-400 font-semibold block mb-0.5">
                  HIỆU CHỈNH ĐỒNG THUẬN MULTI-AGENT
                </span>
                <span className="text-slate-300">{report.agentCalibrationNote}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
