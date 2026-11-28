import { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  Cell,
  ComposedChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronDown, ChevronUp, Crosshair, Layers } from 'lucide-react';
import {
  computeLiquidationDepthProfile,
  type LiquidationDepthHuntBias,
  type LiquidationDepthLeverageFilter,
  type LiquidationDepthPoint,
} from '../engine/liquidationDepth';
import type { LiquidationHeatmapSummary, PipelineCycle } from '../engine/types';

type DepthMetricMode = 'CUMULATIVE' | 'DENSITY';

interface LiquidationLiquidityDepthPanelProps {
  heatmap: LiquidationHeatmapSummary;
  cycle: PipelineCycle | null;
  onFocusLiquidityHunter?: () => void;
  onEnableOrderflowLayer?: () => void;
}

const HUNT_BIAS_META: Record<
  LiquidationDepthHuntBias,
  { badge: string; textClass: string; borderClass: string }
> = {
  HUNT_SHORT_ABOVE: {
    badge: 'SĂN SHORT TRÊN',
    textClass: 'text-rose-300',
    borderClass: 'border-rose-400/35 bg-rose-500/10',
  },
  HUNT_LONG_BELOW: {
    badge: 'SĂN LONG DƯỚI',
    textClass: 'text-emerald-300',
    borderClass: 'border-emerald-400/35 bg-emerald-500/10',
  },
  DEFEND_WICK_TRAP: {
    badge: 'NÉ BẪY QUÉT RÂU',
    textClass: 'text-amber-300',
    borderClass: 'border-amber-400/35 bg-amber-500/10',
  },
  BALANCED_OBSERVE: {
    badge: 'CÂN BẰNG HAI ĐẦU',
    textClass: 'text-slate-300',
    borderClass: 'border-white/15 bg-white/5',
  },
};

function formatCompactTick(priceLabel: string): string {
  const num = Number(priceLabel.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(num) || num <= 0) return priceLabel;
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1)}k`;
  }
  return `${Math.round(num)}`;
}

interface DepthTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: LiquidationDepthPoint }>;
}

function DepthTooltip({ active, payload }: DepthTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  if (pt.kind === 'SPOT_PIVOT') {
    return (
      <div className="bg-[#070B12]/98 border border-amber-400/40 rounded-lg px-2.5 py-2 text-[11px] font-mono tabular-nums shadow-xl">
        <div className="font-semibold text-amber-300">Giá Spot Hiện Tại</div>
        <div className="text-slate-100 font-bold mt-0.5">{pt.priceLabel}</div>
        <div className="text-[10px] font-sans text-slate-400 mt-0.5">
          Ranh giới Long Liq (trái) ↔ Short Liq (phải)
        </div>
      </div>
    );
  }

  const isShort = pt.side === 'SHORT_LIQ';
  const cum = isShort ? pt.shortCumulativeUsdM : pt.longCumulativeUsdM;

  return (
    <div className="bg-[#070B12]/98 border border-white/15 rounded-lg px-2.5 py-2 text-[11px] font-mono tabular-nums shadow-xl max-w-[230px] space-y-1">
      <div className="flex items-center justify-between gap-3">
        <span className={`font-semibold ${isShort ? 'text-rose-400' : 'text-emerald-400'}`}>
          {isShort ? 'Short Liq' : 'Long Liq'} · {pt.leverageTier}
        </span>
        <span className="text-slate-200 font-bold">{pt.priceLabel}</span>
      </div>
      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
        <span>Mật độ: {pt.intensity}/100</span>
        <span>
          {pt.distancePct >= 0 ? `+${pt.distancePct}%` : `${pt.distancePct}%`}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
        <span>Bể cụm: ${pt.poolUsdM.toFixed(1)}M</span>
        <span>Tích lũy: ${(cum ?? 0).toFixed(1)}M</span>
      </div>
      <div className="pt-1 border-t border-white/10 text-[10px] text-slate-400 space-y-0.5">
        <div className="flex items-center justify-between">
          <span>Front-Run:</span>
          <span className="text-amber-300 font-semibold">{pt.frontRunFormatted}</span>
        </div>
        <div className="flex items-center justify-between">
          <span>Clearance SL:</span>
          <span className="text-slate-200">{pt.clearanceStopFormatted}</span>
        </div>
      </div>
      {pt.isHighDensity && (
        <div className="text-[10px] font-sans font-semibold text-amber-300">
          Vùng mật độ thanh khoản cao (≥ 68)
        </div>
      )}
    </div>
  );
}

export function LiquidationLiquidityDepthPanel({
  heatmap,
  cycle,
  onFocusLiquidityHunter,
  onEnableOrderflowLayer,
}: LiquidationLiquidityDepthPanelProps) {
  // Expanded by default on desktop (>= 1024px) so War Room 3D displays the chart immediately;
  // collapsed by default on mobile/narrow viewports to keep the 3D viewport & top HUD clean.
  const [expanded, setExpanded] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [metricMode, setMetricMode] = useState<DepthMetricMode>('CUMULATIVE');
  const [leverageFilter, setLeverageFilter] = useState<LiquidationDepthLeverageFilter>('ALL');
  const [selectedPocketId, setSelectedPocketId] = useState<string | null>(null);

  const profile = useMemo(
    () =>
      computeLiquidationDepthProfile({
        heatmap,
        leverageFilter,
      }),
    [heatmap, leverageFilter],
  );

  const activePocket = useMemo(() => {
    if (selectedPocketId) {
      const matched = profile.chartPoints.find(
        (p) => p.kind === 'CLUSTER' && p.id === selectedPocketId,
      );
      if (matched) return matched;
    }
    return profile.primaryTarget;
  }, [profile.chartPoints, profile.primaryTarget, selectedPocketId]);

  const liquidityHunterSig = cycle?.signals?.liquidity_hunter;
  const biasMeta = HUNT_BIAS_META[profile.huntBias];

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        data-testid="liq-depth-toggle"
        aria-expanded="false"
        className="pointer-events-auto bg-[#0C121E]/95 border border-white/14 hover:border-amber-400/50 rounded-lg px-3 py-2 text-xs font-medium text-slate-100 flex items-center gap-2 shadow-xl transition-colors cursor-pointer max-w-full"
      >
        <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
        <span className="whitespace-nowrap font-semibold">Độ sâu Thanh lý</span>
        <span className="font-mono text-[11px] tabular-nums text-emerald-400 whitespace-nowrap">
          L ${profile.totalLongLiqUsdM.toFixed(0)}M
        </span>
        <span className="text-slate-600">/</span>
        <span className="font-mono text-[11px] tabular-nums text-rose-400 whitespace-nowrap">
          S ${profile.totalShortLiqUsdM.toFixed(0)}M
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-0.5" aria-hidden="true" />
      </button>
    );
  }

  return (
    <>
      {/* Mobile outside dim backdrop for clean dismissal without colliding with BottomDock */}
      <div
        onClick={() => setExpanded(false)}
        data-testid="liq-depth-mobile-backdrop"
        aria-hidden="true"
        className="sm:hidden fixed inset-0 bg-black/55 backdrop-blur-[1px] z-30 pointer-events-auto"
      />
      <section
        aria-label="Biểu đồ Liquidation Liquidity Depth trong War Room 3D"
        data-testid="liquidation-liquidity-depth"
        className="pointer-events-auto max-sm:fixed max-sm:top-[6.35rem] max-sm:inset-x-2.5 max-sm:z-40 max-sm:w-auto max-sm:max-h-[calc(100dvh-21rem)] sm:w-[372px] xl:w-[396px] sm:max-w-[calc(100vw-1.25rem)] sm:max-h-[calc(100dvh-17.5rem)] overflow-y-auto overscroll-contain bg-[#0C121E]/98 sm:bg-[#0C121E]/95 border border-white/14 rounded-xl p-3 shadow-2xl space-y-2.5"
      >
        {/* Header Row */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
              <h2 className="font-display text-xs sm:text-[13px] font-semibold text-slate-100 truncate">
                Liquidation Liquidity Depth
              </h2>
            </div>
            <p className="text-[10px] text-slate-400 font-mono tabular-nums mt-0.5 flex flex-wrap items-center gap-x-1">
              <span>Spot {profile.spotLabel}</span>
              <span>· Sweep {profile.sweepProbabilityPct}%</span>
              <span className={biasMeta.textClass}>· {biasMeta.badge}</span>
            </p>
          </div>

        <div className="flex items-center gap-1 shrink-0">
          {onFocusLiquidityHunter && (
            <button
              type="button"
              onClick={() => {
                onEnableOrderflowLayer?.();
                onFocusLiquidityHunter();
              }}
              data-testid="liq-depth-focus-hunter"
              title="Soi 3D Tác tử Thợ săn Thanh khoản (#4) & Lớp thanh lý"
              className="px-2 py-1 text-[10px] font-medium rounded border border-white/12 bg-[#070B12] hover:border-amber-400/50 text-amber-300 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Crosshair className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>Agent #4</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded(false)}
            data-testid="liq-depth-collapse"
            aria-expanded="true"
            aria-label="Thu gọn biểu đồ Liquidation Liquidity Depth"
            className="p-1 text-slate-400 hover:text-white bg-[#070B12] border border-white/12 rounded cursor-pointer"
          >
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Single-line Compact Controls: Metric Mode + Leverage Filter */}
      <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono">
        <div
          role="group"
          aria-label="Chế độ hiển thị độ sâu thanh lý"
          className="flex items-center gap-0.5 bg-[#070B12] p-0.5 rounded border border-white/10"
        >
          {(
            [
              ['CUMULATIVE', 'Tích lũy $M'],
              ['DENSITY', 'Mật độ /100'],
            ] as Array<[DepthMetricMode, string]>
          ).map(([modeId, label]) => (
            <button
              key={modeId}
              type="button"
              data-testid={`liq-depth-mode-${modeId}`}
              onClick={() => setMetricMode(modeId)}
              className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
                metricMode === modeId
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          role="group"
          aria-label="Lọc cụm đòn bẩy"
          className="flex items-center gap-0.5 bg-[#070B12] p-0.5 rounded border border-white/10"
        >
          {(
            [
              ['ALL', 'Tất cả'],
              ['HIGH_LEV', '50–100x'],
              ['MACRO_LEV', '10–25x'],
            ] as Array<[LiquidationDepthLeverageFilter, string]>
          ).map(([filterId, label]) => (
            <button
              key={filterId}
              type="button"
              data-testid={`liq-depth-filter-${filterId}`}
              onClick={() => setLeverageFilter(filterId)}
              className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
                leverageFilter === filterId
                  ? 'bg-white/14 text-amber-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 3-Column Unboxed Liquidity Summary Strip */}
      <div className="grid grid-cols-3 gap-2 px-2.5 py-1.5 rounded-lg bg-[#070B12] border border-white/8 text-[10px] font-mono tabular-nums">
        <div>
          <span className="font-sans text-slate-500 block">Long Liq (Dưới)</span>
          <span className="text-xs font-bold text-emerald-400">
            ${profile.totalLongLiqUsdM.toFixed(1)}M
          </span>
        </div>
        <div>
          <span className="font-sans text-slate-500 block">Lệch S/L Depth</span>
          <span
            className={`text-xs font-bold ${
              profile.imbalancePct > 0
                ? 'text-rose-300'
                : profile.imbalancePct < 0
                  ? 'text-emerald-300'
                  : 'text-slate-200'
            }`}
          >
            {profile.imbalancePct >= 0 ? `+${profile.imbalancePct}%` : `${profile.imbalancePct}%`}
          </span>
        </div>
        <div className="text-right">
          <span className="font-sans text-slate-500 block">Short Liq (Trên)</span>
          <span className="text-xs font-bold text-rose-400">
            ${profile.totalShortLiqUsdM.toFixed(1)}M
          </span>
        </div>
      </div>

      {/* Recharts Liquidation Depth Curve */}
      {profile.chartPoints.length === 0 ? (
        <div className="h-[156px] flex items-center justify-center text-xs text-slate-400 bg-[#070B12] rounded-lg border border-white/8">
          Đang tổng hợp các vùng thanh khoản đòn bẩy...
        </div>
      ) : (
        <div
          data-testid="liq-depth-chart"
          className="h-[164px] w-full bg-[#070B12] rounded-lg border border-white/8 pt-2 pr-2 pb-0.5 pl-0"
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={profile.chartPoints}
              margin={{ top: 6, right: 6, left: -16, bottom: 0 }}
            >
              <defs>
                <linearGradient id="liqLongDepthFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10B981" stopOpacity={0.38} />
                  <stop offset="95%" stopColor="#10B981" stopOpacity={0.04} />
                </linearGradient>
                <linearGradient id="liqShortDepthFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#F43F5E" stopOpacity={0.38} />
                  <stop offset="95%" stopColor="#F43F5E" stopOpacity={0.04} />
                </linearGradient>
              </defs>

              <XAxis
                dataKey="priceLabel"
                tickFormatter={formatCompactTick}
                tick={{ fill: '#94A3B8', fontSize: 10 }}
                axisLine={{ stroke: 'rgba(255,255,255,0.1)' }}
                tickLine={false}
                interval={0}
              />
              <YAxis
                tick={{ fill: '#64748B', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
                domain={metricMode === 'DENSITY' ? [0, 100] : [0, 'auto']}
              />

              <Tooltip content={<DepthTooltip />} />

              <ReferenceLine
                x={profile.spotLabel}
                stroke="#F59E0B"
                strokeDasharray="3 3"
                strokeWidth={1.5}
              />

              {metricMode === 'DENSITY' && (
                <ReferenceLine
                  y={68}
                  stroke="#FBBF24"
                  strokeDasharray="2 3"
                  strokeOpacity={0.55}
                />
              )}

              {metricMode === 'CUMULATIVE' ? (
                <>
                  <Area
                    type="monotone"
                    dataKey="longCumulativeUsdM"
                    stroke="#34D399"
                    strokeWidth={2}
                    fill="url(#liqLongDepthFill)"
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="shortCumulativeUsdM"
                    stroke="#FB7185"
                    strokeWidth={2}
                    fill="url(#liqShortDepthFill)"
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="poolUsdM"
                    barSize={14}
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  >
                    {profile.chartPoints.map((entry) => {
                      if (entry.kind === 'SPOT_PIVOT') {
                        return <Cell key={entry.id} fill="transparent" />;
                      }
                      const fill =
                        entry.side === 'LONG_LIQ'
                          ? entry.isHighDensity
                            ? '#34D399'
                            : '#059669'
                          : entry.isHighDensity
                            ? '#FB7185'
                            : '#BE123C';
                      const stroke = entry.isHighDensity ? '#FDE68A' : 'none';
                      return (
                        <Cell
                          key={entry.id}
                          fill={fill}
                          fillOpacity={entry.isHighDensity ? 0.92 : 0.55}
                          stroke={stroke}
                          strokeWidth={entry.isHighDensity ? 1 : 0}
                        />
                      );
                    })}
                  </Bar>
                </>
              ) : (
                <Bar
                  dataKey="intensity"
                  barSize={18}
                  radius={[3, 3, 0, 0]}
                  isAnimationActive={false}
                >
                  {profile.chartPoints.map((entry) => {
                    if (entry.kind === 'SPOT_PIVOT') {
                      return <Cell key={entry.id} fill="transparent" />;
                    }
                    const fill =
                      entry.side === 'LONG_LIQ'
                        ? entry.isHighDensity
                          ? '#34D399'
                          : '#047857'
                        : entry.isHighDensity
                          ? '#FB7185'
                          : '#9F1239';
                    return (
                      <Cell
                        key={entry.id}
                        fill={fill}
                        fillOpacity={entry.isHighDensity ? 0.95 : 0.55}
                        stroke={entry.isHighDensity ? '#FCD34D' : 'none'}
                        strokeWidth={entry.isHighDensity ? 1 : 0}
                      />
                    );
                  })}
                </Bar>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* High-Density Pockets Selector Strip */}
      {profile.highDensityPockets.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>Vùng mật độ cao (≥ 68) để săn thanh khoản</span>
            <span className="font-mono tabular-nums text-amber-300">
              {profile.highDensityPockets.length} cụm nóng
            </span>
          </div>
          <div
            className={`grid gap-1.5 ${
              profile.highDensityPockets.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
            }`}
          >
            {profile.highDensityPockets.slice(0, 4).map((pocket) => {
              const selected = activePocket?.id === pocket.id;
              const isShort = pocket.side === 'SHORT_LIQ';
              return (
                <button
                  key={pocket.id}
                  type="button"
                  data-testid={`liq-depth-pocket-${pocket.id}`}
                  onClick={() => setSelectedPocketId(pocket.id)}
                  className={`text-left px-2 py-1.5 rounded-lg border font-mono tabular-nums transition-colors cursor-pointer ${
                    selected
                      ? 'border-amber-400/60 bg-amber-500/12'
                      : 'border-white/10 bg-[#070B12] hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[10px]">
                    <span
                      className={`font-semibold ${
                        isShort ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {isShort ? 'SHORT' : 'LONG'} {pocket.leverageTier}
                    </span>
                    <span className="text-amber-300 font-bold">{pocket.intensity}/100</span>
                  </div>
                  <div className="flex items-center justify-between gap-1 text-[11px] text-slate-100 font-semibold mt-0.5">
                    <span>{pocket.priceLabel}</span>
                    <span className="text-[10px] text-slate-400">${pocket.poolUsdM.toFixed(1)}M</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Liquidity Hunt Calibration Readout */}
      <div
        data-testid="liq-depth-hunt-strategy"
        className={`rounded-lg border px-2.5 py-2 space-y-1 text-[11px] ${biasMeta.borderClass}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className={`font-semibold ${biasMeta.textClass} truncate`}>
            {profile.huntHeadline}
          </span>
          {liquidityHunterSig && (
            <span className="font-mono text-[10px] text-slate-200 tabular-nums shrink-0">
              Hunter: {liquidityHunterSig.direction} {liquidityHunterSig.confidence}%
            </span>
          )}
        </div>
        {activePocket ? (
          <div className="font-mono text-[10px] tabular-nums text-slate-200 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            <span>
              Cụm chọn: <strong className="text-amber-300">{activePocket.priceLabel}</strong>
            </span>
            <span>
              Front-Run: <strong className="text-emerald-300">{activePocket.frontRunFormatted}</strong>
            </span>
            <span>
              SL thoát: <strong className="text-rose-300">{activePocket.clearanceStopFormatted}</strong>
            </span>
          </div>
        ) : (
          <p className="text-[10px] text-slate-300 leading-snug">{profile.huntInstruction}</p>
        )}
      </div>
      </section>
    </>
  );
}
