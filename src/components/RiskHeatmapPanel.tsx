import { useMemo, useState } from 'react';
import { Flame, Layers, ShieldAlert } from 'lucide-react';
import {
  formatPreciseZoneOrderLevels,
  isLiquidationZoneApproachingHighDensity,
} from '../engine/liquidationHeatmap';
import {
  computeHtfRiskHeatmap,
  filterRiskHeatmapRows,
  type RiskHeatmapFilter,
  type RiskHeatmapZoneRow,
  type RiskZoneLevel,
} from '../engine/riskHeatmap';
import type {
  Candle,
  FuturesMarketMetrics,
  HtfContext,
  LiquidationHeatmapSummary,
  OrderbookLevel,
  Position,
  TechnicalIndicators,
  TimeframeKey,
} from '../engine/types';

interface RiskHeatmapPanelProps {
  heatmap?: LiquidationHeatmapSummary | null;
  candles?: Candle[];
  indicators: TechnicalIndicators;
  timeframe?: TimeframeKey;
  htfContext?: HtfContext;
  futuresMetrics?: FuturesMarketMetrics;
  orderbookBids?: OrderbookLevel[];
  orderbookAsks?: OrderbookLevel[];
  activePosition?: Position | null;
}

const FILTER_OPTIONS: Array<{ id: RiskHeatmapFilter; label: string }> = [
  { id: 'ALL', label: 'Tất cả Vùng' },
  { id: 'SHORT_LIQ', label: 'Short Liq ↑' },
  { id: 'LONG_LIQ', label: 'Long Liq ↓' },
  { id: 'HIGH_RISK', label: 'Rủi ro Cao (≥65)' },
];

const RISK_LEVEL_BADGE: Record<
  RiskZoneLevel,
  { label: string; badgeClass: string }
> = {
  EXTREME: {
    label: 'CỰC ĐẠI',
    badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-400/45',
  },
  HIGH: {
    label: 'RỦI RO CAO',
    badgeClass: 'bg-orange-500/18 text-orange-300 border-orange-400/40',
  },
  MODERATE: {
    label: 'TRUNG BÌNH',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
  },
  LOW: {
    label: 'THẤP',
    badgeClass: 'bg-slate-700/40 text-slate-300 border-white/10',
  },
};

function getThermalCellStyle(intensity: number): string {
  if (intensity >= 82) {
    return 'bg-rose-500/45 border-rose-400/55 text-rose-100';
  }
  if (intensity >= 68) {
    return 'bg-orange-500/32 border-orange-400/45 text-orange-100';
  }
  if (intensity >= 52) {
    return 'bg-amber-500/22 border-amber-400/35 text-amber-100';
  }
  if (intensity >= 36) {
    return 'bg-sky-500/15 border-sky-400/25 text-sky-200';
  }
  return 'bg-slate-800/55 border-white/8 text-slate-400';
}

function getBiasBadgeClass(bias: 'LONG' | 'SHORT' | 'NEUTRAL'): string {
  if (bias === 'LONG') return 'text-emerald-300';
  if (bias === 'SHORT') return 'text-rose-300';
  return 'text-slate-400';
}

function renderZoneRow(
  row: RiskHeatmapZoneRow,
  isSelected: boolean,
  isHovered: boolean,
  spotPrice: number,
  onSelect: (id: string) => void,
  onHoverChange: (id: string | null) => void,
) {
  const badge = RISK_LEVEL_BADGE[row.riskLevel];
  const isApproachingPulse = isLiquidationZoneApproachingHighDensity({
    density: row.confluenceRisk,
    distancePct: row.distancePct,
  });
  const isHighDensity = row.confluenceRisk >= 68;
  const precise = formatPreciseZoneOrderLevels({
    side: row.side,
    midPrice: row.midPrice,
    priceLow: row.priceLow,
    priceHigh: row.priceHigh,
    spotPrice,
    density: row.confluenceRisk,
  });
  const pulseClass = isApproachingPulse
    ? row.side === 'SHORT_LIQ'
      ? 'liq-zone-pulse-short'
      : 'liq-zone-pulse-long'
    : '';
  return (
    <button
      key={row.id}
      type="button"
      data-testid={`risk-heatmap-row-${row.id}`}
      data-approaching-pulse={isApproachingPulse ? 'true' : 'false'}
      data-high-density={isHighDensity ? 'true' : 'false'}
      onClick={() => onSelect(row.id)}
      onMouseEnter={() => onHoverChange(row.id)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(row.id)}
      onBlur={() => onHoverChange(null)}
      className={`w-full text-left grid grid-cols-12 items-center gap-2 px-3 py-2 rounded-lg border transition-colors cursor-pointer ${pulseClass} ${
        isSelected || isHovered
          ? 'bg-amber-500/12 border-amber-400/55'
          : row.containsActiveStopLoss
            ? 'bg-rose-500/10 border-rose-400/40 hover:border-rose-400/65'
            : isApproachingPulse
              ? row.side === 'SHORT_LIQ'
                ? 'bg-rose-500/10 border-rose-400/45 hover:border-rose-400/70'
                : 'bg-emerald-500/10 border-emerald-400/45 hover:border-emerald-400/70'
              : 'bg-[#070B12]/80 border-white/8 hover:border-white/20'
      }`}
    >
      {/* Price Band & Direction */}
      <div className="col-span-4 sm:col-span-3 min-w-0">
        <div className="flex items-center gap-1.5 font-mono tabular-nums text-xs">
          {isApproachingPulse && (
            <span
              aria-label="Giá đang tiếp cận vùng thanh lý mật độ cao"
              className={`w-2 h-2 rounded-full animate-ping shrink-0 ${
                row.side === 'SHORT_LIQ' ? 'bg-rose-400' : 'bg-emerald-400'
              }`}
            />
          )}
          <span
            data-testid={`risk-row-price-${row.id}`}
            className={`font-semibold whitespace-nowrap ${
              row.side === 'SHORT_LIQ' ? 'text-rose-300' : 'text-emerald-300'
            }`}
          >
            {isHovered || (isSelected && isHighDensity)
              ? precise.midFormatted
              : `$${row.midPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })}`}
          </span>
          <span className="text-[10px] text-slate-400">
            ({row.distancePct >= 0 ? `+${row.distancePct}%` : `${row.distancePct}%`})
          </span>
        </div>
        {(isHovered || (isSelected && isHighDensity)) && (
          <div className="text-[10px] font-mono tabular-nums text-amber-300 mt-0.5 truncate">
            {precise.lowFormatted} – {precise.highFormatted}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px] font-mono">
          <span className="text-slate-400">
            {row.leverageTier} · ~${row.estimatedPoolUsdM}M
          </span>
          {row.isMagnet && (
            <span className="text-amber-300 font-bold">· MAGNET</span>
          )}
          {row.nearH1Ema50 && (
            <span className="text-sky-300 font-semibold">· H1 EMA50</span>
          )}
          {row.containsActiveStopLoss && (
            <span className="text-rose-300 font-bold">· SL TRÙNG VÙNG</span>
          )}
        </div>
      </div>

      {/* 4 HTF Thermal Cells */}
      <div className="col-span-5 sm:col-span-6 grid grid-cols-4 gap-1.5 font-mono tabular-nums">
        {row.cells.map((cell) => (
          <div
            key={`${row.id}-${cell.timeframe}`}
            title={`${cell.label} (${cell.bias}): Mật độ ${cell.intensity}/100`}
            className={`px-1.5 py-1.5 rounded border text-center leading-tight ${getThermalCellStyle(cell.intensity)}`}
          >
            <span className="text-xs font-bold block">{cell.intensity}</span>
            <span className="text-[9px] opacity-80 block">
              {cell.alignedPressure ? `${cell.bias} ↑↓` : cell.bias}
            </span>
          </div>
        ))}
      </div>

      {/* Confluence Risk Score */}
      <div className="col-span-3 flex flex-col items-end gap-1 font-mono tabular-nums">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold text-slate-100">{row.confluenceRisk}/100</span>
          <span
            className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border whitespace-nowrap ${badge.badgeClass}`}
          >
            {badge.label}
          </span>
        </div>
        <div className="w-full max-w-[96px] h-1.5 rounded-sm bg-slate-800 overflow-hidden">
          <div
            style={{ width: `${row.confluenceRisk}%` }}
            className={
              row.riskLevel === 'EXTREME'
                ? 'h-full bg-rose-500'
                : row.riskLevel === 'HIGH'
                  ? 'h-full bg-orange-400'
                  : row.riskLevel === 'MODERATE'
                    ? 'h-full bg-amber-400'
                    : 'h-full bg-sky-400'
            }
          />
        </div>
      </div>
    </button>
  );
}

export function RiskHeatmapPanel({
  heatmap,
  candles = [],
  indicators,
  timeframe = '15m',
  htfContext,
  futuresMetrics,
  orderbookBids,
  orderbookAsks,
  activePosition = null,
}: RiskHeatmapPanelProps) {
  const [filter, setFilter] = useState<RiskHeatmapFilter>('ALL');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [hoveredZoneId, setHoveredZoneId] = useState<string | null>(null);

  const model = useMemo(
    () =>
      computeHtfRiskHeatmap({
        heatmap,
        candles,
        indicators,
        timeframe,
        htfContext,
        futuresMetrics,
        orderbookBids,
        orderbookAsks,
        activePosition,
      }),
    [
      heatmap,
      candles,
      indicators,
      timeframe,
      htfContext,
      futuresMetrics,
      orderbookBids,
      orderbookAsks,
      activePosition,
    ],
  );

  const filteredRows = useMemo(
    () => filterRiskHeatmapRows(model.rows, filter),
    [model.rows, filter],
  );

  const shortRows = useMemo(
    () => filteredRows.filter((r) => r.side === 'SHORT_LIQ'),
    [filteredRows],
  );
  const longRows = useMemo(
    () => filteredRows.filter((r) => r.side === 'LONG_LIQ'),
    [filteredRows],
  );

  const activeZone = useMemo(
    () =>
      filteredRows.find((r) => r.id === hoveredZoneId) ??
      filteredRows.find((r) => r.id === selectedZoneId) ??
      model.slConflictZone ??
      model.peakZone ??
      filteredRows[0] ??
      null,
    [filteredRows, hoveredZoneId, selectedZoneId, model.slConflictZone, model.peakZone],
  );

  const activeZonePrecision = useMemo(
    () =>
      activeZone
        ? formatPreciseZoneOrderLevels({
            side: activeZone.side,
            midPrice: activeZone.midPrice,
            priceLow: activeZone.priceLow,
            priceHigh: activeZone.priceHigh,
            spotPrice: model.spotPrice,
            density: activeZone.confluenceRisk,
          })
        : null,
    [activeZone, model.spotPrice],
  );

  const htfSourceLabel =
    model.htfSource === 'EXCHANGE_KLINES'
      ? 'Klines Đa Khung Sàn Thật'
      : model.htfSource === 'RESAMPLED_M15'
        ? 'Tái lấy mẫu từ Nến Cơ sở'
        : 'Ước lượng Nội bộ Cục bộ';

  return (
    <section
      aria-label="Bảng điều khiển Risk Heatmap Vùng Thanh lý theo HTF Context"
      data-testid="risk-heatmap-panel"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-5"
    >
      {/* Header + Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Flame className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              Risk Heatmap · Vùng Thanh lý Mật độ Cao (HTF Context)
            </h2>
            <span
              data-testid="risk-heatmap-score"
              className={`font-mono text-[11px] font-bold px-2.5 py-0.5 rounded border whitespace-nowrap ${
                model.overallRiskScore >= 75
                  ? 'bg-rose-500/18 text-rose-300 border-rose-400/45'
                  : model.overallRiskScore >= 58
                    ? 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                    : 'bg-sky-500/15 text-sky-300 border-sky-400/30'
              }`}
            >
              Mật độ Đỉnh: {model.overallRiskScore}/100 · {model.highRiskZoneCount} vùng rủi ro cao
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Nguồn HTF: <span className="text-slate-200">{htfSourceLabel}</span> · H1 RSI:{' '}
            <span className="font-mono text-slate-200 tabular-nums">{model.h1Rsi.toFixed(1)}</span> · H1 EMA50:{' '}
            <span className="font-mono text-sky-300 tabular-nums">
              ${model.h1Ema50.toLocaleString('en-US', { maximumFractionDigits: 0 })} (
              {model.h1EmaDistancePct >= 0 ? `+${model.h1EmaDistancePct}%` : `${model.h1EmaDistancePct}%`})
            </span>
          </p>
        </div>

        <div
          role="group"
          aria-label="Bộ lọc vùng thanh lý Risk Heatmap"
          className="flex flex-wrap items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10 self-start shrink-0"
        >
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`risk-heatmap-filter-${opt.id}`}
              onClick={() => setFilter(opt.id)}
              className={`px-2.5 py-1.5 text-xs font-mono font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                filter === opt.id
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* HTF Context Matrix Strip */}
      <div
        data-testid="risk-heatmap-htf-strip"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
      >
        {model.htfChips.map((chip) => (
          <div
            key={chip.timeframe}
            className="px-3.5 py-2.5 rounded-lg bg-[#070B12] border border-white/8 flex items-center justify-between gap-2 text-xs"
          >
            <div>
              <span className="text-[11px] text-slate-400 block">{chip.label}</span>
              <span className={`font-mono font-bold ${getBiasBadgeClass(chip.bias)}`}>
                {chip.bias}
              </span>
            </div>
            <div className="text-right font-mono tabular-nums text-[11px] text-slate-400">
              {chip.rsi14 !== null && (
                <span className="block text-slate-200">RSI {chip.rsi14.toFixed(1)}</span>
              )}
              <span className="block text-[10px] text-slate-500">
                {chip.candleCount > 0 ? `${chip.candleCount} nến` : chip.sufficientData ? 'Đã đồng bộ' : 'Suy diễn'}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Active Position SL Warning Banner if overlapping high-density cluster */}
      {model.slConflictZone && (
        <div
          data-testid="risk-heatmap-sl-warning"
          className="px-4 py-2.5 rounded-lg bg-rose-500/12 border border-rose-400/40 flex items-center gap-2.5 text-xs text-rose-200"
        >
          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
          <span>
            <strong className="font-semibold">Cảnh báo Đặt Stop-Loss:</strong> Mức SL vị thế đang
            nằm trong vùng thanh lý {model.slConflictZone.leverageTier} (
            <span className="font-mono tabular-nums">
              ${model.slConflictZone.priceLow.toLocaleString('en-US', { maximumFractionDigits: 0 })}–$
              {model.slConflictZone.priceHigh.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </span>
            , mật độ {model.slConflictZone.confluenceRisk}/100) — dễ bị quét râu trước khi đi đúng hướng.
          </span>
        </div>
      )}

      {/* 2D Thermal Liquidation Matrix */}
      {filteredRows.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-400 border-t border-white/8">
          Không có vùng thanh lý nào thỏa điều kiện lọc hiện tại.
        </div>
      ) : (
        <div className="space-y-2 overflow-x-auto">
          <div className="min-w-[600px] space-y-1.5">
            {/* Matrix Column Header */}
            <div className="grid grid-cols-12 items-center gap-2 px-3 pb-1.5 border-b border-white/8 text-[11px] font-sans text-slate-400">
              <div className="col-span-4 sm:col-span-3 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span>Vùng Giá &amp; Đòn bẩy</span>
              </div>
              <div className="col-span-5 sm:col-span-6 grid grid-cols-4 gap-1.5 text-center font-mono">
                <span>M15</span>
                <span>H1</span>
                <span>H4</span>
                <span>D1</span>
              </div>
              <div className="col-span-3 text-right">Hợp lưu Rủi ro HTF</div>
            </div>

            {/* Overhead Short Liquidation Zones */}
            {shortRows.map((row) =>
              renderZoneRow(
                row,
                activeZone?.id === row.id,
                hoveredZoneId === row.id,
                model.spotPrice,
                setSelectedZoneId,
                setHoveredZoneId,
              ),
            )}

            {/* Spot Price & H1 EMA50 Reference Divider */}
            {(shortRows.length > 0 || longRows.length > 0) && (
              <div className="my-1.5 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-400/35 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                <span className="font-sans font-semibold text-amber-300">
                  Mốc Giá Spot Hiện tại
                </span>
                <div className="flex items-center gap-3">
                  <span className="text-sky-300 text-[11px]">
                    H1 EMA50: ${model.h1Ema50.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                  </span>
                  <span className="font-bold text-amber-200">
                    ${model.spotPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            )}

            {/* Below Long Liquidation Zones */}
            {longRows.map((row) =>
              renderZoneRow(
                row,
                activeZone?.id === row.id,
                hoveredZoneId === row.id,
                model.spotPrice,
                setSelectedZoneId,
                setHoveredZoneId,
              ),
            )}
          </div>
        </div>
      )}

      {/* Selected Zone Inspector & Thermal Scale Legend */}
      {activeZone && activeZonePrecision && (
        <div
          data-testid="risk-heatmap-inspector"
          className="pt-3 border-t border-white/8 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
        >
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
              <span className="font-sans text-slate-400">
                {hoveredZoneId === activeZone.id ? 'Đang rê chuột:' : 'Vùng đang soi:'}
              </span>
              <span
                className={
                  activeZone.side === 'SHORT_LIQ'
                    ? 'font-bold text-rose-300'
                    : 'font-bold text-emerald-300'
                }
              >
                {activeZone.side === 'SHORT_LIQ' ? 'SHORT LIQ' : 'LONG LIQ'} ({activeZone.leverageTier})
              </span>
              <span className="text-slate-100">
                {activeZonePrecision.lowFormatted} – {activeZonePrecision.highFormatted}
              </span>
              <span className="text-sky-300">
                · Lõi {activeZonePrecision.midFormatted} ({activeZonePrecision.deltaUsdFormatted})
              </span>
              <span className="text-amber-300">
                · Limit {activeZonePrecision.frontRunFormatted} · SL Clear {activeZonePrecision.clearanceStopFormatted}
              </span>
            </div>
            <p className="text-slate-300">{activeZone.advisoryNote}</p>
          </div>

          {/* Thermal Legend */}
          <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400 shrink-0">
            <span>Thấp</span>
            <span className="w-4 h-2.5 rounded-xs bg-slate-800/70 border border-white/10" />
            <span className="w-4 h-2.5 rounded-xs bg-sky-500/25 border border-sky-400/35" />
            <span className="w-4 h-2.5 rounded-xs bg-amber-500/35 border border-amber-400/45" />
            <span className="w-4 h-2.5 rounded-xs bg-orange-500/45 border border-orange-400/55" />
            <span className="w-4 h-2.5 rounded-xs bg-rose-500/60 border border-rose-400/65" />
            <span>Cực đại</span>
          </div>
        </div>
      )}
    </section>
  );
}
