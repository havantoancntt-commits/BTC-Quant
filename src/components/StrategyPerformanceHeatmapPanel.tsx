import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Clock3, Flame, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import {
  computeHeatmapCellSignedIntensity,
  computeStrategyPerformanceHeatmap,
  type StrategyHeatmapCell,
  type StrategyHeatmapMetric,
  type StrategyHeatmapTimestampMode,
} from '../engine/strategyHeatmap';
import type { ClosedTrade } from '../engine/types';

type HeatmapDataSource = 'BACKTEST' | 'LIVE' | 'COMBINED';

interface StrategyPerformanceHeatmapPanelProps {
  backtestTrades: ClosedTrade[];
  liveTrades: ClosedTrade[];
}

function formatUsdSigned(val: number, decimals = 0): string {
  const abs = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (val > 0) return `+$${abs}`;
  if (val < 0) return `-$${abs}`;
  return `$${abs}`;
}

function formatCompactUsdSigned(val: number): string {
  const abs = Math.abs(val);
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  if (abs >= 1000) {
    return `${sign}$${(abs / 1000).toFixed(1)}k`;
  }
  return `${sign}$${Math.round(abs)}`;
}

function getHeatmapCellVisualClasses(
  cell: StrategyHeatmapCell,
  signedIntensity: number,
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

  if (signedIntensity >= 65) {
    return `bg-emerald-500/42 border-emerald-400/55 text-emerald-50 ${ring}`;
  }
  if (signedIntensity >= 30) {
    return `bg-emerald-500/26 border-emerald-400/40 text-emerald-100 ${ring}`;
  }
  if (signedIntensity > 0) {
    return `bg-emerald-500/14 border-emerald-500/28 text-emerald-200 ${ring}`;
  }
  if (signedIntensity === 0) {
    return `bg-slate-700/35 border-slate-500/30 text-slate-200 ${ring}`;
  }
  if (signedIntensity <= -65) {
    return `bg-rose-500/42 border-rose-400/55 text-rose-50 ${ring}`;
  }
  if (signedIntensity <= -30) {
    return `bg-rose-500/26 border-rose-400/40 text-rose-100 ${ring}`;
  }
  return `bg-rose-500/14 border-rose-500/28 text-rose-200 ${ring}`;
}

function renderCellPrimaryMetric(
  cell: StrategyHeatmapCell,
  metric: StrategyHeatmapMetric,
): string {
  if (cell.tradeCount === 0) return '—';
  if (metric === 'WIN_RATE') return `${cell.winRatePct.toFixed(0)}%`;
  if (metric === 'EXPECTANCY') return formatCompactUsdSigned(cell.avgPnlUsd);
  return formatCompactUsdSigned(cell.netPnlUsd);
}

export function StrategyPerformanceHeatmapPanel({
  backtestTrades,
  liveTrades,
}: StrategyPerformanceHeatmapPanelProps) {
  const [source, setSource] = useState<HeatmapDataSource>('BACKTEST');
  const [metric, setMetric] = useState<StrategyHeatmapMetric>('NET_PNL');
  const [timezoneOffsetMinutes, setTimezoneOffsetMinutes] = useState<number>(420);
  const [timestampMode, setTimestampMode] =
    useState<StrategyHeatmapTimestampMode>('OPENED_AT');
  const [selectedCellId, setSelectedCellId] = useState<string | null>(null);
  const [hoveredCellId, setHoveredCellId] = useState<string | null>(null);

  const activeTrades = useMemo(() => {
    if (source === 'LIVE') return liveTrades;
    if (source === 'COMBINED') return [...backtestTrades, ...liveTrades];
    return backtestTrades;
  }, [source, backtestTrades, liveTrades]);

  const heatmap = useMemo(
    () =>
      computeStrategyPerformanceHeatmap({
        trades: activeTrades,
        timezoneOffsetMinutes,
        timestampMode,
      }),
    [activeTrades, timezoneOffsetMinutes, timestampMode],
  );

  useEffect(() => {
    if (heatmap.bestWindow) {
      setSelectedCellId((prev) => {
        if (prev && heatmap.cells.some((c) => c.id === prev && c.tradeCount > 0)) {
          return prev;
        }
        return heatmap.bestWindow?.id ?? null;
      });
    } else {
      setSelectedCellId(null);
    }
  }, [heatmap]);

  const inspectedCell: StrategyHeatmapCell | null = useMemo(() => {
    const targetId = hoveredCellId ?? selectedCellId;
    if (targetId) {
      const found = heatmap.cells.find((c) => c.id === targetId);
      if (found) return found;
    }
    return heatmap.bestWindow ?? heatmap.cells.find((c) => c.tradeCount > 0) ?? null;
  }, [hoveredCellId, selectedCellId, heatmap]);

  const tzLabel = timezoneOffsetMinutes === 420 ? 'UTC+7 (VN)' : 'UTC+0';

  return (
    <section
      data-testid="strategy-performance-heatmap"
      aria-label="Biểu đồ Nhiệt Hiệu suất Chiến lược theo Khung giờ và Thứ trong tuần"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-5"
    >
      {/* Header & Interactive Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-slate-100">
            <CalendarClock className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold tracking-tight text-slate-100">
              Strategy Performance Heatmap (Thứ trong tuần × Khung giờ)
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Phân tích phân bổ lợi nhuận, tỷ lệ thắng và kỳ vọng giao dịch theo từng cửa sổ 3 giờ ({tzLabel}) để nhận diện khung giờ tối ưu.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Data Source Switch */}
          <div
            role="group"
            aria-label="Nguồn dữ liệu Heatmap"
            className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10"
          >
            {(
              [
                { id: 'BACKTEST', label: `Backtest (${backtestTrades.length})` },
                { id: 'LIVE', label: `Thực tế (${liveTrades.length})` },
                { id: 'COMBINED', label: 'Gộp' },
              ] as Array<{ id: HeatmapDataSource; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`heatmap-source-${opt.id.toLowerCase()}`}
                onClick={() => setSource(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  source === opt.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Metric Switch */}
          <div
            role="group"
            aria-label="Chỉ số tô màu Heatmap"
            className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10"
          >
            {(
              [
                { id: 'NET_PNL', label: 'Net PnL ($)' },
                { id: 'WIN_RATE', label: 'Win Rate (%)' },
                { id: 'EXPECTANCY', label: 'Kỳ vọng' },
              ] as Array<{ id: StrategyHeatmapMetric; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`heatmap-metric-${opt.id.toLowerCase()}`}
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

          {/* Timezone Switch */}
          <div
            role="group"
            aria-label="Múi giờ hiển thị"
            className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10"
          >
            <button
              type="button"
              data-testid="heatmap-tz-vn"
              onClick={() => setTimezoneOffsetMinutes(420)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                timezoneOffsetMinutes === 420
                  ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              UTC+7
            </button>
            <button
              type="button"
              data-testid="heatmap-tz-utc"
              onClick={() => setTimezoneOffsetMinutes(0)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                timezoneOffsetMinutes === 0
                  ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              UTC+0
            </button>
          </div>

          {/* Open vs Close Timestamp Anchor */}
          <button
            type="button"
            data-testid="heatmap-ts-anchor-toggle"
            onClick={() =>
              setTimestampMode((prev) =>
                prev === 'OPENED_AT' ? 'CLOSED_AT' : 'OPENED_AT',
              )
            }
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-white/10 bg-[#070B12] text-slate-300 hover:text-white hover:border-white/25 transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Clock3 className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>{timestampMode === 'OPENED_AT' ? 'Theo Giờ Vào' : 'Theo Giờ Thoát'}</span>
          </button>
        </div>
      </div>

      {/* Empty State */}
      {heatmap.totalTrades === 0 ? (
        <div
          data-testid="strategy-heatmap-empty"
          className="bg-[#070B12] border border-white/8 rounded-lg py-10 px-6 text-center space-y-3"
        >
          <p className="text-sm text-slate-300 font-medium">
            Chưa có lệnh tất toán nào trong nguồn dữ liệu{' '}
            {source === 'LIVE' ? 'Phiên Thực tế' : 'đã chọn'} để dựng bản đồ nhiệt.
          </p>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Hệ thống chỉ tính toán trực tiếp từ lịch sử lệnh đã đóng. Khi có lệnh khớp hoặc chuyển sang dữ liệu Backtest, ma trận hiệu suất 7 ngày × 8 khung giờ sẽ hiển thị tự động.
          </p>
          {source !== 'BACKTEST' && backtestTrades.length > 0 && (
            <button
              type="button"
              onClick={() => setSource('BACKTEST')}
              className="mt-1 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer"
            >
              Xem Dữ liệu Backtest ({backtestTrades.length} lệnh)
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Highlight Callout Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="bg-[#070B12] border border-white/8 rounded-lg px-4 py-3 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Khung giờ Tối ưu Nhất</span>
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              </div>
              {heatmap.bestWindow ? (
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <span className="font-sans text-sm font-semibold text-emerald-300">
                    {heatmap.bestWindow.dayFullLabel} · {heatmap.bestWindow.slotLabel}
                  </span>
                  <span className="text-sm font-semibold text-emerald-400">
                    {formatUsdSigned(heatmap.bestWindow.netPnlUsd)}
                  </span>
                </div>
              ) : (
                <span className="text-xs text-slate-500">—</span>
              )}
              {heatmap.bestWindow && (
                <p className="text-[11px] font-mono tabular-nums text-slate-400">
                  {heatmap.bestWindow.tradeCount} lệnh · Win {heatmap.bestWindow.winRatePct}% · Avg{' '}
                  {formatUsdSigned(heatmap.bestWindow.avgPnlUsd)}
                </p>
              )}
            </div>

            <div className="bg-[#070B12] border border-white/8 rounded-lg px-4 py-3 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  {heatmap.worstWindow && heatmap.worstWindow.netPnlUsd < 0
                    ? 'Khung giờ Rủi ro Cao Nhất'
                    : 'Cửa sổ Hiệu suất Thấp Nhất'}
                </span>
                <TrendingDown
                  className={`w-3.5 h-3.5 ${
                    heatmap.worstWindow && heatmap.worstWindow.netPnlUsd < 0
                      ? 'text-rose-400'
                      : 'text-slate-400'
                  }`}
                  aria-hidden="true"
                />
              </div>
              {heatmap.worstWindow ? (
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <span
                    className={`font-sans text-sm font-semibold ${
                      heatmap.worstWindow.netPnlUsd < 0
                        ? 'text-rose-300'
                        : 'text-slate-200'
                    }`}
                  >
                    {heatmap.worstWindow.dayFullLabel} · {heatmap.worstWindow.slotLabel}
                  </span>
                  <span
                    className={`text-sm font-semibold ${
                      heatmap.worstWindow.netPnlUsd < 0
                        ? 'text-rose-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {formatUsdSigned(heatmap.worstWindow.netPnlUsd)}
                  </span>
                </div>
              ) : (
                <span className="text-xs text-slate-500">Chưa có dữ liệu đối chiếu</span>
              )}
              {heatmap.worstWindow && (
                <p className="text-[11px] font-mono tabular-nums text-slate-400">
                  {heatmap.worstWindow.tradeCount} lệnh · Win {heatmap.worstWindow.winRatePct}% · Avg{' '}
                  {formatUsdSigned(heatmap.worstWindow.avgPnlUsd)}
                </p>
              )}
            </div>

            <div className="bg-[#070B12] border border-white/8 rounded-lg px-4 py-3 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Khung giờ Thanh khoản / Mật độ Cao</span>
                <Flame className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              </div>
              {heatmap.mostActiveWindow ? (
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <span className="font-sans text-sm font-semibold text-amber-200">
                    {heatmap.mostActiveWindow.dayFullLabel} · {heatmap.mostActiveWindow.slotLabel}
                  </span>
                  <span className="text-sm font-semibold text-slate-100">
                    {heatmap.mostActiveWindow.tradeCount} lệnh
                  </span>
                </div>
              ) : (
                <span className="text-xs text-slate-500">—</span>
              )}
              {heatmap.mostActiveWindow && (
                <p className="text-[11px] font-mono tabular-nums text-slate-400">
                  Tổng {heatmap.totalTrades} lệnh · Win chung {heatmap.overallWinRatePct}% ·{' '}
                  {formatUsdSigned(heatmap.totalNetPnlUsd)}
                </p>
              )}
            </div>
          </div>

          {/* Main Grid + Live Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Heatmap Matrix Container */}
            <div className="xl:col-span-8 bg-[#070B12] border border-white/8 rounded-lg p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>
                  Trục dọc: Thứ trong tuần · Trục ngang: Cửa sổ 3 giờ ({tzLabel})
                </span>
                <div className="flex items-center gap-2 font-mono tabular-nums">
                  <span className="text-rose-300">Rủi ro</span>
                  <span className="inline-block w-3 h-2.5 rounded-sm bg-rose-500/42 border border-rose-400/55" />
                  <span className="inline-block w-3 h-2.5 rounded-sm bg-rose-500/18 border border-rose-500/30" />
                  <span className="inline-block w-3 h-2.5 rounded-sm bg-slate-700/40 border border-slate-500/30" />
                  <span className="inline-block w-3 h-2.5 rounded-sm bg-emerald-500/18 border border-emerald-500/30" />
                  <span className="inline-block w-3 h-2.5 rounded-sm bg-emerald-500/42 border border-emerald-400/55" />
                  <span className="text-emerald-300">Tối ưu</span>
                </div>
              </div>

              <div className="overflow-x-auto pb-1">
                <div className="min-w-[660px] space-y-1.5">
                  {/* Column Headers */}
                  <div className="grid grid-cols-[56px_repeat(8,minmax(0,1fr))_76px] gap-1.5 items-center text-[11px] font-mono tabular-nums text-slate-400 pb-1 border-b border-white/8">
                    <div className="text-left pl-1 font-sans text-slate-400">Thứ</div>
                    {heatmap.slots.map((slot) => (
                      <div key={slot.index} className="text-center">
                        {slot.label}
                      </div>
                    ))}
                    <div className="text-right pr-1 font-sans text-slate-300">Tổng ngày</div>
                  </div>

                  {/* 7 Day Rows */}
                  {heatmap.matrix.map((rowCells, dIdx) => {
                    const dayDef = heatmap.days[dIdx];
                    const daySummary = heatmap.dayTotals[dIdx];
                    return (
                      <div
                        key={dayDef.shortLabel}
                        className="grid grid-cols-[56px_repeat(8,minmax(0,1fr))_76px] gap-1.5 items-stretch"
                      >
                        <div className="flex flex-col justify-center pl-1">
                          <span className="text-xs font-semibold text-slate-200">
                            {dayDef.shortLabel}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-slate-500">
                            {daySummary.tradeCount}L
                          </span>
                        </div>

                        {rowCells.map((cell) => {
                          const signedIntensity = computeHeatmapCellSignedIntensity(
                            cell,
                            metric,
                            heatmap.maxAbsNetPnlUsd,
                            heatmap.maxAbsAvgPnlUsd,
                          );
                          const isSelected = inspectedCell?.id === cell.id;
                          return (
                            <button
                              key={cell.id}
                              type="button"
                              data-testid={`heatmap-cell-${cell.id}`}
                              data-trade-count={cell.tradeCount}
                              aria-label={`${cell.dayFullLabel} ${cell.slotLabel}: ${cell.tradeCount} lệnh, Net PnL ${formatUsdSigned(cell.netPnlUsd)}, Win rate ${cell.winRatePct}%`}
                              onClick={() => setSelectedCellId(cell.id)}
                              onMouseEnter={() => setHoveredCellId(cell.id)}
                              onMouseLeave={() => setHoveredCellId(null)}
                              onFocus={() => setSelectedCellId(cell.id)}
                              className={`min-h-[44px] rounded-md border px-1 py-1 flex flex-col items-center justify-center transition-colors cursor-pointer ${getHeatmapCellVisualClasses(
                                cell,
                                signedIntensity,
                                isSelected,
                              )}`}
                            >
                              <span className="text-[11px] font-mono font-semibold tabular-nums leading-tight">
                                {renderCellPrimaryMetric(cell, metric)}
                              </span>
                              {cell.tradeCount > 0 && (
                                <span className="text-[10px] font-mono tabular-nums opacity-75 leading-tight mt-0.5">
                                  {cell.tradeCount}L · {cell.winRatePct.toFixed(0)}%
                                </span>
                              )}
                            </button>
                          );
                        })}

                        {/* Day Total Cell */}
                        <div className="flex flex-col items-end justify-center pr-1 font-mono tabular-nums">
                          <span
                            className={`text-[11px] font-semibold ${
                              daySummary.tradeCount === 0
                                ? 'text-slate-600'
                                : daySummary.netPnlUsd >= 0
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                            }`}
                          >
                            {daySummary.tradeCount === 0
                              ? '—'
                              : formatCompactUsdSigned(daySummary.netPnlUsd)}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {daySummary.tradeCount > 0
                              ? `${daySummary.winRatePct.toFixed(0)}%W`
                              : '0L'}
                          </span>
                        </div>
                      </div>
                    );
                  })}

                  {/* Bottom Hour-Slot Aggregate Row */}
                  <div className="grid grid-cols-[56px_repeat(8,minmax(0,1fr))_76px] gap-1.5 items-center pt-1.5 border-t border-white/8 text-[10px] font-mono tabular-nums">
                    <div className="pl-1 font-sans text-slate-400">Tổng giờ</div>
                    {heatmap.slotTotals.map((st) => (
                      <div key={st.label} className="text-center leading-tight">
                        <div
                          className={`font-semibold ${
                            st.tradeCount === 0
                              ? 'text-slate-600'
                              : st.netPnlUsd >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {st.tradeCount === 0 ? '—' : formatCompactUsdSigned(st.netPnlUsd)}
                        </div>
                        <div className="text-slate-500">{st.tradeCount}L</div>
                      </div>
                    ))}
                    <div className="text-right pr-1 font-semibold text-slate-200">
                      {formatCompactUsdSigned(heatmap.totalNetPnlUsd)}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Side Cell Inspector + Macro Sessions */}
            <div className="xl:col-span-4 space-y-4">
              <div
                data-testid="strategy-heatmap-inspector"
                className="bg-[#070B12] border border-white/8 rounded-lg p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 border-b border-white/8 pb-2.5">
                  <div>
                    <div className="text-[11px] text-slate-400">Chi tiết Ô Đang chọn</div>
                    <div className="text-sm font-semibold text-slate-100">
                      {inspectedCell
                        ? `${inspectedCell.dayFullLabel} · ${inspectedCell.slotLabel} (${tzLabel})`
                        : 'Chưa chọn khung giờ'}
                    </div>
                  </div>
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                </div>

                {inspectedCell && inspectedCell.tradeCount > 0 ? (
                  <>
                    <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                      <div>
                        <span className="font-sans text-slate-400 block">Net PnL</span>
                        <span
                          className={`text-sm font-semibold ${
                            inspectedCell.netPnlUsd >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {formatUsdSigned(inspectedCell.netPnlUsd, 2)}
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-400 block">Win Rate</span>
                        <span className="text-sm font-semibold text-slate-100">
                          {inspectedCell.winRatePct}% ({inspectedCell.wins}W / {inspectedCell.losses}L)
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-400 block">Kỳ vọng / Lệnh</span>
                        <span
                          className={`font-semibold ${
                            inspectedCell.avgPnlUsd >= 0
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                          }`}
                        >
                          {formatUsdSigned(inspectedCell.avgPnlUsd, 2)}
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-400 block">Avg R / PF</span>
                        <span className="text-slate-200 font-semibold">
                          {inspectedCell.avgR >= 0 ? '+' : ''}
                          {inspectedCell.avgR}R · PF{' '}
                          {inspectedCell.profitFactor === null
                            ? '—'
                            : inspectedCell.profitFactor >= 99
                              ? '∞'
                              : inspectedCell.profitFactor}
                        </span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-white/8 flex items-center justify-between text-xs font-mono tabular-nums text-slate-400">
                      <span className="font-sans">Cơ cấu LONG / SHORT</span>
                      <span>
                        <span className="text-emerald-400">{inspectedCell.longCount} LONG</span>
                        {' · '}
                        <span className="text-rose-400">{inspectedCell.shortCount} SHORT</span>
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-400 py-2">
                    Không có giao dịch nào phát sinh trong cửa sổ {inspectedCell?.dayFullLabel ?? ''} {inspectedCell?.slotLabel ?? ''}. Chọn ô có dữ liệu trên ma trận để xem chi tiết.
                  </p>
                )}
              </div>

              {/* Institutional Sessions Breakdown */}
              <div className="bg-[#070B12] border border-white/8 rounded-lg p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-200">
                    Hiệu suất Theo Phiên Toàn cầu (UTC)
                  </h3>
                  <span className="text-[11px] text-slate-500">Á / Âu / Mỹ</span>
                </div>
                <div className="divide-y divide-white/8 text-xs font-mono tabular-nums">
                  {heatmap.sessionSummaries.map((ses) => (
                    <div
                      key={ses.id}
                      data-testid={`heatmap-session-${ses.id.toLowerCase()}`}
                      className="py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-sans font-medium text-slate-200 truncate">
                          {ses.label}
                        </div>
                        <div className="text-[11px] text-slate-500 whitespace-nowrap truncate">
                          {ses.utcWindow.replace(/:00/g, '')} · {ses.tradeCount}L · Win {ses.winRatePct}%
                        </div>
                      </div>
                      <span
                        className={`font-semibold shrink-0 ${
                          ses.tradeCount === 0
                            ? 'text-slate-500'
                            : ses.netPnlUsd >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {ses.tradeCount === 0 ? '—' : formatUsdSigned(ses.netPnlUsd)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
