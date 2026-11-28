import { useMemo, useState } from 'react';
import {
  computeMultiTimeframeLiquidationHeatmap,
  formatPreciseZoneOrderLevels,
  isLiquidationZoneApproachingHighDensity,
} from '../engine/liquidationHeatmap';
import type {
  Candle,
  FuturesMarketMetrics,
  HtfContext,
  LiquidationHeatmapSummary,
  OrderbookLevel,
  TechnicalIndicators,
  TimeframeKey,
} from '../engine/types';

interface LiquidationHeatmapPanelProps {
  heatmap?: LiquidationHeatmapSummary | null;
  candles?: Candle[];
  indicators: TechnicalIndicators;
  timeframe?: TimeframeKey;
  htfContext?: HtfContext;
  futuresMetrics?: FuturesMarketMetrics;
  orderbookBids?: OrderbookLevel[];
  orderbookAsks?: OrderbookLevel[];
}

type HeatmapFilterScope = 'ALL' | '15m' | '1h' | '4h' | '1d';

const TACTICAL_MODE_META: Record<
  LiquidationHeatmapSummary['tacticalMode'],
  { label: string; textClass: string; borderClass: string }
> = {
  HUNT_RECLAIM: {
    label: 'Săn Hồi phục (HUNT_RECLAIM)',
    textClass: 'text-emerald-300',
    borderClass: 'border-emerald-400/35 bg-emerald-500/12',
  },
  AVOID_WICK_TRAP: {
    label: 'Né Quét Râu (AVOID_WICK_TRAP)',
    textClass: 'text-rose-300',
    borderClass: 'border-rose-400/35 bg-rose-500/12',
  },
  MAGNET_PULL: {
    label: 'Hút Magnet (MAGNET_PULL)',
    textClass: 'text-amber-300',
    borderClass: 'border-amber-400/35 bg-amber-500/12',
  },
  NEUTRAL_EQUILIBRIUM: {
    label: 'Cân bằng Hai đầu',
    textClass: 'text-slate-300',
    borderClass: 'border-white/15 bg-white/5',
  },
};

const SOURCE_LABELS: Record<LiquidationHeatmapSummary['sourceKind'], string> = {
  FUTURES_OI_DEPTH: 'Futures OI & Depth20',
  SPOT_ORDERBOOK_STRUCTURAL: 'Orderbook Depth20 & Pivot',
  CANDLE_SWING_STRUCTURAL: 'Cấu trúc Swing Đa khung',
};

export function LiquidationHeatmapPanel({
  heatmap,
  candles = [],
  indicators,
  timeframe = '15m',
  htfContext,
  futuresMetrics,
  orderbookBids,
  orderbookAsks,
}: LiquidationHeatmapPanelProps) {
  const [scope, setScope] = useState<HeatmapFilterScope>('ALL');
  const [hoveredClusterId, setHoveredClusterId] = useState<string | null>(null);

  const resolvedMap = useMemo(() => {
    if (heatmap && heatmap.clusters.length > 0) return heatmap;
    const latestPrice = candles[candles.length - 1]?.close ?? indicators.ema21;
    return computeMultiTimeframeLiquidationHeatmap({
      candles,
      price: latestPrice,
      indicators,
      timeframe,
      htfContext,
      futuresMetrics,
      orderbookBids,
      orderbookAsks,
    });
  }, [heatmap, candles, indicators, timeframe, htfContext, futuresMetrics, orderbookBids, orderbookAsks]);

  const activeScopeMatch = (tfAnchor: TimeframeKey): boolean => {
    if (scope === 'ALL') return true;
    if (scope === '15m') return tfAnchor === timeframe || tfAnchor === '15m' || tfAnchor === '1m' || tfAnchor === '5m' || tfAnchor === '30m';
    return tfAnchor === scope;
  };

  const shortRows = useMemo(
    () =>
      resolvedMap.clusters
        .filter((c) => c.side === 'SHORT_LIQ')
        .sort((a, b) => b.midPrice - a.midPrice),
    [resolvedMap.clusters],
  );
  const longRows = useMemo(
    () =>
      resolvedMap.clusters
        .filter((c) => c.side === 'LONG_LIQ')
        .sort((a, b) => b.midPrice - a.midPrice),
    [resolvedMap.clusters],
  );

  const tacticalMeta = TACTICAL_MODE_META[resolvedMap.tacticalMode];
  const fundingSkewText =
    resolvedMap.fundingCrowdSkew === 'LONG_CROWDED'
      ? 'Đông Long (Rủi ro quét đáy)'
      : resolvedMap.fundingCrowdSkew === 'SHORT_CROWDED'
        ? 'Đông Short (Dễ ép Squeeze)'
        : 'Funding Cân bằng';

  return (
    <section
      aria-label="Bản đồ Thanh lý Đa Khung và Liquidity Magnet"
      data-testid="liquidation-heatmap-panel"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Bản đồ Thanh lý Đa Khung &amp; Liquidity Magnet
            </h2>
            <span
              data-testid="liq-tactical-mode"
              className={`font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded border whitespace-nowrap ${tacticalMeta.borderClass} ${tacticalMeta.textClass}`}
            >
              {tacticalMeta.label}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Nguồn suy diễn: {SOURCE_LABELS[resolvedMap.sourceKind]} · {fundingSkewText} · Xác suất quét Sweep {resolvedMap.sweepProbabilityPct}%
          </p>
        </div>

        <div
          role="group"
          aria-label="Lọc khung bản đồ thanh lý"
          className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10 self-start shrink-0"
        >
          {(
            [
              ['ALL', 'Tất cả'],
              ['15m', '15m'],
              ['1h', '1h'],
              ['4h', '4h'],
              ['1d', '1d'],
            ] as Array<[HeatmapFilterScope, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              data-testid={`liq-scope-${key}`}
              onClick={() => setScope(key)}
              className={`px-2.5 py-1.5 text-xs font-mono font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                scope === key
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {resolvedMap.clusters.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400 border-t border-white/8">
          Chưa đủ dữ liệu nến hợp lệ để định vị các cụm thanh lý đòn bẩy 10x–100x.
        </div>
      ) : (
        <>
          {/* 4-column unboxed summary KPI bar */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 py-3 px-4 rounded-lg bg-[#070B12] border border-white/8 text-xs font-mono tabular-nums">
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Liquidity Magnet Mục tiêu
              </span>
              <span
                className={`text-sm font-bold block mt-0.5 ${
                  resolvedMap.magnetSide === 'ABOVE_SHORTS'
                    ? 'text-rose-300'
                    : resolvedMap.magnetSide === 'BELOW_LONGS'
                      ? 'text-emerald-300'
                      : 'text-amber-300'
                }`}
              >
                ${resolvedMap.magnetPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })} (
                {resolvedMap.magnetDistancePct >= 0 ? '+' : ''}
                {resolvedMap.magnetDistancePct}%)
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Bể Short Liq Gần Nhất (Trên)
              </span>
              <span className="text-sm font-bold text-rose-400 block mt-0.5">
                ${resolvedMap.nearestShortLiqPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })}
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Bể Long Liq Gần Nhất (Dưới)
              </span>
              <span className="text-sm font-bold text-emerald-400 block mt-0.5">
                ${resolvedMap.nearestLongLiqPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })}
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Mật độ Magnet / Sweep Prob
              </span>
              <span className="text-sm font-bold text-amber-300 block mt-0.5">
                {resolvedMap.magnetIntensity}/100 · {resolvedMap.sweepProbabilityPct}%
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Vertical Price-Ladder Heatmap */}
            <div className="lg:col-span-7 space-y-1.5 font-mono tabular-nums text-xs">
              <div className="flex items-center justify-between text-[11px] font-sans text-slate-500 pb-1 border-b border-white/8">
                <span>Thang giá Thanh lý (Short Liq ↑ / Long Liq ↓)</span>
                <span>Cường độ &amp; Ước lượng Bể ($M)</span>
              </div>

              {shortRows.map((c) => {
                const highlighted = activeScopeMatch(c.timeframeAnchor);
                const isApproachingPulse = isLiquidationZoneApproachingHighDensity({
                  density: c.intensity,
                  distancePct: c.distancePct,
                });
                const isHovered = hoveredClusterId === c.id;
                const isHighDensity = c.intensity >= 68;
                const precise = formatPreciseZoneOrderLevels({
                  side: c.side,
                  midPrice: c.midPrice,
                  priceLow: c.priceLow,
                  priceHigh: c.priceHigh,
                  spotPrice: resolvedMap.spotPrice,
                  density: c.intensity,
                });
                return (
                  <div
                    key={c.id}
                    tabIndex={0}
                    data-testid={`liq-cluster-row-${c.id}`}
                    data-approaching-pulse={isApproachingPulse ? 'true' : 'false'}
                    data-high-density={isHighDensity ? 'true' : 'false'}
                    onMouseEnter={() => setHoveredClusterId(c.id)}
                    onMouseLeave={() => setHoveredClusterId((prev) => (prev === c.id ? null : prev))}
                    onFocus={() => setHoveredClusterId(c.id)}
                    onBlur={() => setHoveredClusterId((prev) => (prev === c.id ? null : prev))}
                    className={`rounded transition-all outline-none focus-visible:ring-1 focus-visible:ring-amber-400 ${
                      highlighted ? 'opacity-100' : 'opacity-35'
                    } ${
                      isApproachingPulse
                        ? 'liq-zone-pulse-short bg-rose-500/14 border border-rose-400/55'
                        : isHovered
                          ? 'bg-rose-500/12 border border-rose-400/45'
                          : c.isMagnet
                            ? 'bg-rose-500/10 border border-rose-400/35'
                            : 'hover:bg-white/3'
                    }`}
                  >
                    <div className="grid grid-cols-12 items-center gap-2 py-1.5 px-2.5">
                      <div className="col-span-4 flex items-center gap-2 min-w-0">
                        {isApproachingPulse && (
                          <span
                            aria-label="Giá đang tiếp cận vùng thanh lý mật độ cao"
                            className="w-2 h-2 rounded-full bg-rose-400 animate-ping shrink-0"
                          />
                        )}
                        <span
                          data-testid={`liq-row-price-${c.id}`}
                          className="text-rose-300 font-semibold whitespace-nowrap"
                        >
                          {isHovered
                            ? precise.midFormatted
                            : `$${c.midPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })}`}
                        </span>
                        <span className="text-[11px] text-slate-400 truncate">
                          {c.leverageTier} · {c.timeframeAnchor}
                        </span>
                      </div>
                      <div className="col-span-5 flex items-center gap-2">
                        <div className="flex-1 h-2 bg-slate-800/80 rounded-sm overflow-hidden">
                          <div
                            className={`h-full bg-gradient-to-r from-amber-500/80 to-rose-500 ${
                              isApproachingPulse ? 'animate-pulse' : ''
                            }`}
                            style={{ width: `${c.intensity}%` }}
                          />
                        </div>
                        <span className="text-[11px] text-rose-300 w-8 text-right">
                          {c.intensity}%
                        </span>
                      </div>
                      <div className="col-span-3 text-right flex items-center justify-end gap-1.5">
                        {c.isMagnet && (
                          <span className="text-[10px] font-bold text-amber-300">MAGNET</span>
                        )}
                        <span className="text-[11px] text-slate-300">
                          ~${c.estimatedPoolUsdM}M
                        </span>
                        <span className="text-[11px] text-rose-400">+{c.distancePct}%</span>
                      </div>
                    </div>
                    {isHovered && (
                      <div
                        data-testid="liq-hover-precision-card"
                        className="mx-2.5 mb-2 px-2.5 py-1.5 rounded bg-[#070B12] border border-rose-400/35 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]"
                      >
                        <span className="text-rose-200 font-semibold">
                          {isHighDensity ? 'HIGH-DENSITY · ' : ''}Dải: {precise.lowFormatted} – {precise.highFormatted}
                        </span>
                        <span className="text-slate-300">
                          Lõi: <strong className="text-rose-300">{precise.midFormatted}</strong> ({precise.deltaUsdFormatted})
                        </span>
                        <span className="text-amber-300">
                          Limit TP/Fade: <strong>{precise.frontRunFormatted}</strong> · Thoát SL: <strong>{precise.clearanceStopFormatted}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Spot Reference Row */}
              <div className="my-1.5 py-2 px-3 rounded-lg bg-amber-500/12 border border-amber-400/40 flex items-center justify-between text-xs">
                <span className="font-sans font-semibold text-amber-300">
                  Giá Giao ngay Hiện tại (Spot Reference)
                </span>
                <span className="font-bold text-amber-200">
                  ${resolvedMap.spotPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              {longRows.map((c) => {
                const highlighted = activeScopeMatch(c.timeframeAnchor);
                const isApproachingPulse = isLiquidationZoneApproachingHighDensity({
                  density: c.intensity,
                  distancePct: c.distancePct,
                });
                const isHovered = hoveredClusterId === c.id;
                const isHighDensity = c.intensity >= 68;
                const precise = formatPreciseZoneOrderLevels({
                  side: c.side,
                  midPrice: c.midPrice,
                  priceLow: c.priceLow,
                  priceHigh: c.priceHigh,
                  spotPrice: resolvedMap.spotPrice,
                  density: c.intensity,
                });
                return (
                  <div
                    key={c.id}
                    tabIndex={0}
                    data-testid={`liq-cluster-row-${c.id}`}
                    data-approaching-pulse={isApproachingPulse ? 'true' : 'false'}
                    data-high-density={isHighDensity ? 'true' : 'false'}
                    onMouseEnter={() => setHoveredClusterId(c.id)}
                    onMouseLeave={() => setHoveredClusterId((prev) => (prev === c.id ? null : prev))}
                    onFocus={() => setHoveredClusterId(c.id)}
                    onBlur={() => setHoveredClusterId((prev) => (prev === c.id ? null : prev))}
                    className={`rounded transition-all outline-none focus-visible:ring-1 focus-visible:ring-amber-400 ${
                      highlighted ? 'opacity-100' : 'opacity-35'
                    } ${
                      isApproachingPulse
                        ? 'liq-zone-pulse-long bg-emerald-500/14 border border-emerald-400/55'
                        : isHovered
                          ? 'bg-emerald-500/12 border border-emerald-400/45'
                          : c.isMagnet
                            ? 'bg-emerald-500/10 border border-emerald-400/35'
                            : 'hover:bg-white/3'
                    }`}
                  >
                    <div className="grid grid-cols-12 items-center gap-2 py-1.5 px-2.5">
                      <div className="col-span-4 flex items-center gap-2 min-w-0">
                        {isApproachingPulse && (
                          <span
                            aria-label="Giá đang tiếp cận vùng thanh lý mật độ cao"
                            className="w-2 h-2 rounded-full bg-emerald-400 animate-ping shrink-0"
                          />
                        )}
                        <span
                          data-testid={`liq-row-price-${c.id}`}
                          className="text-emerald-300 font-semibold whitespace-nowrap"
                        >
                          {isHovered
                            ? precise.midFormatted
                            : `$${c.midPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })}`}
                        </span>
                        <span className="text-[11px] text-slate-400 truncate">
                          {c.leverageTier} · {c.timeframeAnchor}
                        </span>
                      </div>
                      <div className="col-span-5 flex items-center gap-2">
                        <div className="flex-1 h-2 bg-slate-800/80 rounded-sm overflow-hidden">
                          <div
                            className={`h-full bg-gradient-to-r from-cyan-500/80 to-emerald-500 ${
                              isApproachingPulse ? 'animate-pulse' : ''
                            }`}
                            style={{ width: `${c.intensity}%` }}
                          />
                        </div>
                        <span className="text-[11px] text-emerald-300 w-8 text-right">
                          {c.intensity}%
                        </span>
                      </div>
                      <div className="col-span-3 text-right flex items-center justify-end gap-1.5">
                        {c.isMagnet && (
                          <span className="text-[10px] font-bold text-amber-300">MAGNET</span>
                        )}
                        <span className="text-[11px] text-slate-300">
                          ~${c.estimatedPoolUsdM}M
                        </span>
                        <span className="text-[11px] text-emerald-400">{c.distancePct}%</span>
                      </div>
                    </div>
                    {isHovered && (
                      <div
                        data-testid="liq-hover-precision-card"
                        className="mx-2.5 mb-2 px-2.5 py-1.5 rounded bg-[#070B12] border border-emerald-400/35 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]"
                      >
                        <span className="text-emerald-200 font-semibold">
                          {isHighDensity ? 'HIGH-DENSITY · ' : ''}Dải: {precise.lowFormatted} – {precise.highFormatted}
                        </span>
                        <span className="text-slate-300">
                          Lõi: <strong className="text-emerald-300">{precise.midFormatted}</strong> ({precise.deltaUsdFormatted})
                        </span>
                        <span className="text-amber-300">
                          Limit Buy/Reclaim: <strong>{precise.frontRunFormatted}</strong> · Thoát SL: <strong>{precise.clearanceStopFormatted}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Right: Multi-Timeframe Stop-Hunt Matrix & Council Defense */}
            <div className="lg:col-span-5 space-y-3">
              <div className="text-[11px] font-sans text-slate-400 pb-1 border-b border-white/8 flex items-center justify-between">
                <span>Ma trận Stop-Hunt Đa Khung</span>
                <span>Phản ứng Hội đồng 8 Agents</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono tabular-nums">
                  <thead className="text-[11px] font-sans text-slate-500 border-b border-white/8">
                    <tr>
                      <th className="py-2 pr-2">Khung</th>
                      <th className="py-2 px-2 text-right">Short / Long Liq</th>
                      <th className="py-2 px-2 text-center">Stop-Hunt</th>
                      <th className="py-2 pl-2 text-right">Tác chiến</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {resolvedMap.timeframeMatrix.map((row) => {
                      const activeRow = scope === 'ALL' || scope === row.timeframe;
                      return (
                        <tr
                          key={row.timeframe}
                          className={activeRow ? 'text-slate-200' : 'text-slate-500 opacity-45'}
                        >
                          <td className="py-2.5 pr-2 font-sans">
                            <span className="font-mono font-semibold text-slate-100 block">
                              {row.timeframe}
                            </span>
                            <span className="text-[10px] text-slate-400">{row.bias}</span>
                          </td>
                          <td className="py-2.5 px-2 text-right">
                            <span className="text-rose-300 block">
                              ${row.nearestShortLiqPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                            </span>
                            <span className="text-emerald-300 block">
                              ${row.nearestLongLiqPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            <span
                              className={`text-[10px] font-semibold ${
                                row.stopHuntRisk === 'EXTREME'
                                  ? 'text-rose-400'
                                  : row.stopHuntRisk === 'ELEVATED'
                                    ? 'text-amber-300'
                                    : 'text-emerald-400'
                              }`}
                            >
                              {row.stopHuntRisk}
                            </span>
                          </td>
                          <td className="py-2.5 pl-2 text-right font-sans text-[11px] text-slate-300">
                            {row.agentActionNote}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="pt-2 border-t border-white/8 text-xs text-slate-300 leading-relaxed">
                <span className="font-semibold text-amber-300">Khuyến nghị Thợ săn Thanh khoản: </span>
                {resolvedMap.tacticalAdvice}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
