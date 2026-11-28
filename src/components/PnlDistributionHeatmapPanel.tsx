import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Flame,
  Layers,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  buildMultiTimeframeVolatilitySamples,
  computePnlDistributionHeatmap,
  resolvePnlHeatmapTimeframes,
  type PnlDistributionCell,
  type PnlHeatmapMetric,
  type PnlHeatmapSourceMode,
  type PnlHeatmapTradeSample,
} from '../engine/pnlDistributionHeatmap';
import type { Candle, ClosedTrade, StrategyConfig, TimeframeKey } from '../engine/types';

interface PnlDistributionHeatmapPanelProps {
  config: StrategyConfig;
  candles?: Candle[];
  liveTrades?: ClosedTrade[];
  onSelectTimeframe?: (tf: TimeframeKey) => void;
}

function formatCompactSignedUsd(val: number): string {
  const abs = Math.abs(val);
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  if (abs >= 1000) {
    return `${sign}$${(abs / 1000).toFixed(1)}k`;
  }
  return `${sign}$${Math.round(abs)}`;
}

function formatSignedUsd(val: number): string {
  const abs = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  if (val > 0) return `+$${abs}`;
  if (val < 0) return `-$${abs}`;
  return `$${abs}`;
}

function formatMobileUsd(val: number): string {
  const abs = Math.abs(val);
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  if (abs >= 1000) {
    return `${sign}$${(abs / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${sign}$${Math.round(abs)}`;
}

function renderCellHeadline(
  cell: PnlDistributionCell,
  metric: PnlHeatmapMetric,
  compactMobile = false,
): string {
  if (cell.tradeCount === 0) return '—';
  if (metric === 'AVG_R') {
    const decimals = compactMobile ? 1 : 2;
    return `${cell.avgR >= 0 ? '+' : ''}${cell.avgR.toFixed(decimals)}R`;
  }
  if (metric === 'WIN_RATE') {
    return `${cell.winRatePct.toFixed(0)}%`;
  }
  if (metric === 'PROFIT_FACTOR') {
    return cell.profitFactor !== null ? `${cell.profitFactor.toFixed(compactMobile ? 1 : 2)}` : '—';
  }
  return compactMobile
    ? formatMobileUsd(cell.netPnlUsd)
    : formatCompactSignedUsd(cell.netPnlUsd);
}

function getCellSurfaceClasses(
  cell: PnlDistributionCell,
  isSelected: boolean,
): string {
  const ring = isSelected
    ? 'ring-2 ring-amber-400 ring-offset-1 ring-offset-[#0C121E]'
    : 'hover:border-white/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400';

  if (cell.tradeCount === 0) {
    return `bg-[#070B12] border-white/6 text-slate-600 ${
      isSelected ? 'ring-1 ring-amber-400/70' : ''
    }`;
  }

  const intensity = cell.signedIntensity;
  if (intensity >= 65) {
    return `bg-emerald-500/40 border-emerald-400/55 text-emerald-50 ${ring}`;
  }
  if (intensity >= 28) {
    return `bg-emerald-500/24 border-emerald-400/40 text-emerald-100 ${ring}`;
  }
  if (intensity > 0) {
    return `bg-emerald-500/12 border-emerald-500/28 text-emerald-200 ${ring}`;
  }
  if (intensity === 0) {
    return `bg-slate-700/35 border-slate-500/30 text-slate-200 ${ring}`;
  }
  if (intensity <= -65) {
    return `bg-rose-500/40 border-rose-400/55 text-rose-50 ${ring}`;
  }
  if (intensity <= -28) {
    return `bg-rose-500/24 border-rose-400/40 text-rose-100 ${ring}`;
  }
  return `bg-rose-500/12 border-rose-500/28 text-rose-200 ${ring}`;
}

export function PnlDistributionHeatmapPanel({
  config,
  candles = [],
  liveTrades = [],
  onSelectTimeframe,
}: PnlDistributionHeatmapPanelProps) {
  const [sourceMode, setSourceMode] = useState<PnlHeatmapSourceMode>('ENGINE_MULTI_TF');
  const [metric, setMetric] = useState<PnlHeatmapMetric>('NET_PNL');
  const [engineSamples, setEngineSamples] = useState<PnlHeatmapTradeSample[] | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [selectedCellId, setSelectedCellId] = useState<string | null>(null);
  const [hoveredCellId, setHoveredCellId] = useState<string | null>(null);

  const activeTimeframes = useMemo(
    () => resolvePnlHeatmapTimeframes(config.tradingTimeframe ?? '15m'),
    [config.tradingTimeframe],
  );
  const tfKey = activeTimeframes.join(',');
  const anchorPrice = candles[candles.length - 1]?.close ?? 95_000;

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function loadLedger() {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          venue: config.marketVenue,
          activeTf: config.tradingTimeframe ?? '15m',
        });
        if (refreshTick > 0) {
          params.set('refresh', '1');
        }
        const res = await fetch(`/api/market/pnl-distribution?${params.toString()}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const payload = (await res.json()) as {
            ok?: boolean;
            samples?: PnlHeatmapTradeSample[];
          };
          if (!cancelled && payload.ok && Array.isArray(payload.samples)) {
            setEngineSamples(payload.samples);
            setLoading(false);
            return;
          }
        }
      } catch {
        // Fallback asynchronously below without blocking UI paint
      }

      if (!cancelled) {
        setTimeout(() => {
          if (cancelled) return;
          const localSamples = buildMultiTimeframeVolatilitySamples({
            venue: config.marketVenue,
            timeframes: activeTimeframes,
            anchorPrice,
          });
          if (!cancelled) {
            setEngineSamples(localSamples);
            setLoading(false);
          }
        }, 0);
      }
    }

    void loadLedger();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [config.marketVenue, config.tradingTimeframe, tfKey, refreshTick]);

  const report = useMemo(
    () =>
      computePnlDistributionHeatmap({
        config,
        engineSamples: engineSamples ?? [],
        liveTrades,
        candles,
        metric,
        sourceMode,
      }),
    [config, engineSamples, liveTrades, candles, metric, sourceMode],
  );

  useEffect(() => {
    if (report.bestCell) {
      setSelectedCellId((prev) => {
        if (prev && report.cells.some((c) => c.id === prev && c.tradeCount > 0)) {
          return prev;
        }
        return report.bestCell?.id ?? null;
      });
    } else {
      setSelectedCellId(null);
    }
  }, [report]);

  const inspectedCell: PnlDistributionCell | null = useMemo(() => {
    const targetId = hoveredCellId ?? selectedCellId;
    if (targetId) {
      const found = report.cells.find((c) => c.id === targetId);
      if (found) return found;
    }
    return report.bestCell ?? report.cells.find((c) => c.tradeCount > 0) ?? report.cells[0] ?? null;
  }, [hoveredCellId, selectedCellId, report]);

  return (
    <section
      data-testid="pnl-distribution-heatmap"
      aria-labelledby="pnl-distribution-heatmap-heading"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-4 sm:p-6 space-y-5"
    >
      {/* Header Row */}
      <div className="space-y-3 border-b border-white/8 pb-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              <h2
                id="pnl-distribution-heatmap-heading"
                className="font-display text-base font-semibold text-slate-100"
              >
                PnL Distribution Heatmap (Biến động Thị trường × Timeframe)
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              Trực quan hóa hiệu quả giao dịch của Hội đồng Agent qua 4 chế độ biến động ATR và các khung thời gian — phản ứng tức thì theo Risk Appetite, Trọng số Agent và Bộ lọc.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="text-[11px] font-mono tabular-nums text-slate-400">
              {config.marketVenue === 'BINANCE_FUTURES' ? 'Futures' : 'Spot 1x'} · Risk{' '}
              {config.riskPerTradePct.toFixed(2)}% · Min {config.minConsensusScore}đ
            </span>
            <button
              type="button"
              data-testid="pnl-heatmap-refresh-btn"
              onClick={() => setRefreshTick((n) => n + 1)}
              aria-label="Làm mới dữ liệu PnL Distribution Heatmap"
              className="px-2.5 py-1.5 bg-[#070B12] hover:bg-slate-800 border border-white/10 rounded-lg text-xs font-medium text-slate-300 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-sky-400 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Làm mới</span>
            </button>
          </div>
        </div>

        {/* Interactive Filter Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Source Selector */}
          <div
            role="group"
            aria-label="Nguồn dữ liệu PnL Heatmap"
            className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10"
          >
            {(
              [
                { id: 'ENGINE_MULTI_TF', label: `Engine Đa khung (${report.engineTradesCount})` },
                { id: 'LIVE_SESSION', label: `Lệnh Phiên (${liveTrades.length})` },
                { id: 'BLENDED', label: 'Gộp' },
              ] as Array<{ id: PnlHeatmapSourceMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`pnl-heatmap-source-${opt.id.toLowerCase()}`}
                aria-pressed={sourceMode === opt.id}
                onClick={() => setSourceMode(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  sourceMode === opt.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Metric Selector */}
          <div
            role="group"
            aria-label="Chỉ số đo lường ô Heatmap"
            className="flex flex-wrap items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10"
          >
            {(
              [
                { id: 'NET_PNL', label: 'Net PnL ($)' },
                { id: 'AVG_R', label: 'Avg R' },
                { id: 'WIN_RATE', label: 'Win Rate (%)' },
                { id: 'PROFIT_FACTOR', label: 'Profit Factor' },
              ] as Array<{ id: PnlHeatmapMetric; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`pnl-heatmap-metric-${opt.id.toLowerCase()}`}
                aria-pressed={metric === opt.id}
                onClick={() => setMetric(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  metric === opt.id
                    ? 'bg-slate-700 text-white font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 4 KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
        <div className="bg-[#070B12] border border-white/8 rounded-lg p-3.5 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 block">
            Tổng Net PnL Phân bổ
          </span>
          <span
            data-testid="pnl-heatmap-total-net"
            className={`text-base font-bold block ${
              report.totalNetPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatSignedUsd(report.totalNetPnlUsd)}
          </span>
          <span className="text-[11px] text-slate-500 block">
            {report.totalTrades} lệnh · Win {report.overallWinRatePct.toFixed(0)}%
          </span>
        </div>

        <div className="bg-[#070B12] border border-white/8 rounded-lg p-3.5 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 flex items-center gap-1">
            <TrendingUp className="w-3 h-3 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>Điểm ngọt Hiệu suất</span>
          </span>
          <span
            data-testid="pnl-heatmap-best-cell"
            className="text-sm font-bold text-emerald-300 block truncate"
          >
            {report.bestCell
              ? `${report.bestCell.volatilityShortLabel} × ${report.bestCell.timeframeShortLabel}`
              : 'Chưa có mẫu'}
          </span>
          <span className="text-[11px] text-slate-400 block">
            {report.bestCell
              ? `${formatSignedUsd(report.bestCell.netPnlUsd)} · ${report.bestCell.avgR >= 0 ? '+' : ''}${report.bestCell.avgR.toFixed(2)}R`
              : 'Đang chờ dữ liệu'}
          </span>
        </div>

        <div className="bg-[#070B12] border border-white/8 rounded-lg p-3.5 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 flex items-center gap-1">
            <TrendingDown className="w-3 h-3 text-rose-400 shrink-0" aria-hidden="true" />
            <span>Vùng Tổn thất / Nhiễu</span>
          </span>
          <span
            data-testid="pnl-heatmap-worst-cell"
            className="text-sm font-bold text-rose-300 block truncate"
          >
            {report.worstCell
              ? `${report.worstCell.volatilityShortLabel} × ${report.worstCell.timeframeShortLabel}`
              : 'Chưa có mẫu'}
          </span>
          <span className="text-[11px] text-slate-400 block">
            {report.worstCell
              ? `${formatSignedUsd(report.worstCell.netPnlUsd)} · ${report.worstCell.winRatePct.toFixed(0)}% thắng`
              : 'Đang chờ dữ liệu'}
          </span>
        </div>

        <div className="bg-[#070B12] border border-amber-500/25 rounded-lg p-3.5 space-y-1">
          <span className="font-sans text-[11px] text-amber-300 flex items-center gap-1">
            <Flame className="w-3 h-3 text-amber-400 shrink-0" aria-hidden="true" />
            <span>Khung Đang Chạy ({report.activeTimeframe.toUpperCase()})</span>
          </span>
          <span
            data-testid="pnl-heatmap-active-tf-net"
            className={`text-base font-bold block ${
              (report.activeColTotal?.netPnlUsd ?? 0) >= 0
                ? 'text-emerald-300'
                : 'text-rose-300'
            }`}
          >
            {report.activeColTotal
              ? formatSignedUsd(report.activeColTotal.netPnlUsd)
              : '$0'}
          </span>
          <span className="text-[11px] text-slate-400 block">
            {report.activeColTotal
              ? `${report.activeColTotal.tradeCount} lệnh · Avg ${report.activeColTotal.avgR >= 0 ? '+' : ''}${report.activeColTotal.avgR.toFixed(2)}R`
              : '0 lệnh'}
          </span>
        </div>
      </div>

      {/* Main 4x5 Volatility x Timeframe Matrix */}
      {loading && engineSamples === null && sourceMode !== 'LIVE_SESSION' ? (
        <div
          data-testid="pnl-heatmap-loading"
          className="bg-[#070B12] border border-white/8 rounded-xl p-6 text-center space-y-2"
        >
          <Activity className="w-5 h-5 text-amber-400 mx-auto animate-pulse" aria-hidden="true" />
          <p className="text-xs text-slate-300">
            Đang tổng hợp phân phối PnL Đa khung (5m → 1d) trên 4 mức biến động...
          </p>
        </div>
      ) : sourceMode === 'LIVE_SESSION' && liveTrades.length === 0 ? (
        <div
          data-testid="pnl-heatmap-empty-live"
          className="bg-[#070B12] border border-white/8 rounded-xl p-6 text-center space-y-3"
        >
          <p className="text-xs text-slate-300">
            Chưa có lệnh thực tế nào đóng trong phiên hiện tại. Hãy bật chế độ Engine Đa khung để đánh giá trước hiệu quả theo cấu hình hiện tại.
          </p>
          <button
            type="button"
            onClick={() => setSourceMode('ENGINE_MULTI_TF')}
            className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            Xem Ma trận Engine Đa khung
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <div
            role="grid"
            aria-label="Ma trận phân phối PnL theo 4 mức biến động và 5 khung thời gian"
            className="w-full space-y-1.5"
          >
            {/* Column Headers */}
            <div className="grid grid-cols-[56px_repeat(5,minmax(0,1fr))] sm:grid-cols-[124px_repeat(5,minmax(0,1fr))_88px] gap-1 sm:gap-1.5 items-end text-[10px] sm:text-xs font-mono">
              <div className="text-slate-500 pl-0.5 sm:pl-1 pb-1">
                <span className="sm:hidden">Pha \ TF</span>
                <span className="hidden sm:inline">Biến động \ TF</span>
              </div>
              {report.colTotals.map((col) => (
                <div
                  key={col.timeframe}
                  className={`text-center py-1.5 rounded-t-md border-b ${
                    col.isActiveTimeframe
                      ? 'text-amber-300 font-bold border-amber-400/60 bg-amber-500/8'
                      : 'text-slate-300 font-semibold border-white/10'
                  }`}
                >
                  <span className="block">{col.shortLabel}</span>
                  <span className="hidden sm:block text-[10px] font-normal text-slate-400">
                    {col.isActiveTimeframe ? 'Đang chạy' : `${col.tradeCount} lệnh`}
                  </span>
                </div>
              ))}
              <div className="hidden sm:block text-right pr-2 py-1.5 text-slate-400 font-semibold border-b border-white/10">
                Tổng Pha
              </div>
            </div>

            {/* Matrix Rows */}
            {report.matrix.map((rowCells, rowIdx) => {
              const rowMeta = report.rows[rowIdx];
              const rowTotal = report.rowTotals[rowIdx];

              return (
                <div
                  key={rowMeta.id}
                  role="row"
                  className="grid grid-cols-[56px_repeat(5,minmax(0,1fr))] sm:grid-cols-[124px_repeat(5,minmax(0,1fr))_88px] gap-1 sm:gap-1.5 items-stretch"
                >
                  {/* Row Label */}
                  <div className="flex flex-col justify-center pl-0.5 sm:pl-1 pr-0.5 min-w-0">
                    <span className="text-[10px] sm:text-xs font-semibold text-slate-200 leading-tight truncate">
                      {rowMeta.shortLabel}
                    </span>
                    <span className="font-mono text-[8px] sm:text-[10px] text-slate-400 truncate">
                      {rowMeta.bandLabel}
                    </span>
                  </div>

                  {/* 5 Timeframe Cells */}
                  {rowCells.map((cell) => {
                    const isSelected = inspectedCell?.id === cell.id;
                    return (
                      <button
                        key={cell.id}
                        type="button"
                        data-testid={`pnl-cell-${cell.volatilityBucket}-${cell.timeframe}`}
                        aria-pressed={isSelected}
                        aria-label={`${rowMeta.labelVi} trên khung ${cell.timeframeShortLabel}: Net PnL ${formatSignedUsd(cell.netPnlUsd)}, ${cell.tradeCount} lệnh`}
                        onMouseEnter={() => setHoveredCellId(cell.id)}
                        onMouseLeave={() => setHoveredCellId(null)}
                        onFocus={() => setSelectedCellId(cell.id)}
                        onClick={() => setSelectedCellId(cell.id)}
                        className={`rounded-lg border px-0.5 sm:px-2 py-2 sm:py-2.5 text-center transition-all cursor-pointer min-w-0 font-mono tabular-nums ${getCellSurfaceClasses(
                          cell,
                          isSelected,
                        )}`}
                      >
                        <span className="sm:hidden text-[10px] font-bold block leading-tight tracking-tight">
                          {renderCellHeadline(cell, metric, true)}
                        </span>
                        <span className="hidden sm:block text-sm font-bold leading-tight truncate">
                          {renderCellHeadline(cell, metric, false)}
                        </span>
                        <span className="text-[9px] sm:text-[10px] opacity-80 block mt-0.5">
                          <span className="sm:hidden">{cell.tradeCount}L</span>
                          <span className="hidden sm:inline">
                            {cell.tradeCount > 0 ? `${cell.tradeCount}L · ${cell.winRatePct.toFixed(0)}%` : '0L'}
                          </span>
                        </span>
                      </button>
                    );
                  })}

                  {/* Row Aggregate Total (Desktop / Tablet) */}
                  <div className="hidden sm:flex flex-col justify-center items-end pr-2 font-mono tabular-nums bg-[#070B12] border border-white/6 rounded-lg px-2">
                    <span
                      className={`text-xs font-bold ${
                        rowTotal.tradeCount === 0
                          ? 'text-slate-500'
                          : rowTotal.netPnlUsd >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                      }`}
                    >
                      {rowTotal.tradeCount > 0
                        ? formatCompactSignedUsd(rowTotal.netPnlUsd)
                        : '—'}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {rowTotal.tradeCount > 0
                        ? `${rowTotal.winRatePct.toFixed(0)}%W`
                        : '0 lệnh'}
                    </span>
                  </div>
                </div>
              );
            })}

            {/* Column Totals Footer */}
            <div className="grid grid-cols-[56px_repeat(5,minmax(0,1fr))] sm:grid-cols-[124px_repeat(5,minmax(0,1fr))_88px] gap-1 sm:gap-1.5 items-center pt-1 font-mono tabular-nums">
              <div className="text-[10px] sm:text-xs font-sans font-semibold text-slate-400 pl-0.5 sm:pl-1 truncate">
                Tổng TF
              </div>
              {report.colTotals.map((col) => (
                <div
                  key={col.timeframe}
                  className={`text-center py-1.5 px-0.5 sm:px-1 rounded-lg bg-[#070B12] border ${
                    col.isActiveTimeframe ? 'border-amber-400/35' : 'border-white/6'
                  }`}
                >
                  <span
                    className={`sm:hidden text-[10px] font-bold block tracking-tight ${
                      col.tradeCount === 0
                        ? 'text-slate-500'
                        : col.netPnlUsd >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                    }`}
                  >
                    {col.tradeCount > 0 ? formatMobileUsd(col.netPnlUsd) : '—'}
                  </span>
                  <span
                    className={`hidden sm:block text-xs font-bold truncate ${
                      col.tradeCount === 0
                        ? 'text-slate-500'
                        : col.netPnlUsd >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                    }`}
                  >
                    {col.tradeCount > 0 ? formatCompactSignedUsd(col.netPnlUsd) : '—'}
                  </span>
                </div>
              ))}
              <div className="hidden sm:block text-right pr-2 text-[11px] font-bold text-slate-200">
                {formatCompactSignedUsd(report.totalNetPnlUsd)}
              </div>
            </div>
          </div>

          {/* Color Scale Legend */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="whitespace-nowrap">Thang phân phối:</span>
              <span className="inline-flex items-center gap-1 font-mono whitespace-nowrap">
                <span className="w-3 h-2.5 rounded-xs bg-rose-500/40 border border-rose-400/50 inline-block" />
                <span>Âm sâu</span>
              </span>
              <span className="inline-flex items-center gap-1 font-mono whitespace-nowrap">
                <span className="w-3 h-2.5 rounded-xs bg-slate-700/40 border border-slate-500/30 inline-block" />
                <span>Trung tính</span>
              </span>
              <span className="inline-flex items-center gap-1 font-mono whitespace-nowrap">
                <span className="w-3 h-2.5 rounded-xs bg-emerald-500/40 border border-emerald-400/50 inline-block" />
                <span>Lợi nhuận cao</span>
              </span>
            </div>
            <span className="font-mono text-[10px] text-slate-500">
              Di chuột hoặc nhấp ô bất kỳ để xem chi tiết
            </span>
          </div>
        </div>
      )}

      {/* Interactive Cell Inspector & Multi-Agent Adaptation Bar */}
      {inspectedCell && (
        <div
          data-testid="pnl-heatmap-inspector"
          className="bg-[#070B12] border border-white/10 rounded-xl p-4 space-y-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-semibold text-amber-300">
                {inspectedCell.volatilityShortLabel} ({inspectedCell.volatilityBandLabel}) × Khung{' '}
                {inspectedCell.timeframeShortLabel}
              </span>
              <span className="text-slate-500">·</span>
              <span className="font-mono tabular-nums text-slate-300">
                {inspectedCell.tradeCount} lệnh ({inspectedCell.wins}W / {inspectedCell.losses}L)
              </span>
            </div>

            {onSelectTimeframe && !inspectedCell.isActiveTimeframe && (
              <button
                type="button"
                data-testid="pnl-heatmap-apply-tf-btn"
                onClick={() => onSelectTimeframe(inspectedCell.timeframe)}
                className="px-2.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>Chuyển Khung → {inspectedCell.timeframeShortLabel}</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
            <div>
              <span className="font-sans text-[11px] text-slate-400 block">Net PnL Ô này</span>
              <span
                className={`font-semibold ${
                  inspectedCell.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatSignedUsd(inspectedCell.netPnlUsd)}
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-400 block">Kỳ vọng / Lệnh</span>
              <span className="text-slate-100 font-semibold">
                {formatSignedUsd(inspectedCell.expectancyUsd)} ({inspectedCell.avgR >= 0 ? '+' : ''}
                {inspectedCell.avgR.toFixed(2)}R)
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-400 block">Win Rate</span>
              <span className="text-sky-300 font-semibold">
                {inspectedCell.winRatePct.toFixed(1)}%
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-400 block">Profit Factor</span>
              <span className="text-slate-100 font-semibold">
                {inspectedCell.profitFactor !== null ? inspectedCell.profitFactor.toFixed(2) : 'N/A'}
              </span>
            </div>
          </div>

          <p className="text-slate-200 leading-relaxed">{inspectedCell.agentActionNote}</p>

          <div className="pt-1 flex items-start gap-2 text-[11px] text-slate-400 border-t border-white/6">
            <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{report.agentGuidance}</span>
          </div>
        </div>
      )}
    </section>
  );
}
