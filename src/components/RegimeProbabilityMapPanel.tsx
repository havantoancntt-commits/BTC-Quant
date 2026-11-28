import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Compass, GitBranch, Sparkles } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  computeRegimeProbabilityMap,
  REGIME_STATE_META,
  REGIME_STATES_ORDER,
  type MacroRegimeState,
  type RegimeTrajectoryPoint,
  type TransitionMatrixCell,
} from '../engine/regimeProbabilityMap';
import type { PipelineCycle, TechnicalIndicators } from '../engine/types';

interface RegimeProbabilityMapPanelProps {
  indicators: TechnicalIndicators;
  currentCycle: PipelineCycle | null;
  cycleHistory: PipelineCycle[];
}

function getStateTheme(state: MacroRegimeState): {
  text: string;
  bar: string;
  dot: string;
  borderActive: string;
  bgActive: string;
  hex: string;
} {
  if (state === 'TRENDING') {
    return {
      text: 'text-emerald-400',
      bar: 'bg-emerald-400',
      dot: 'bg-emerald-400',
      borderActive: 'border-emerald-400/50',
      bgActive: 'bg-emerald-500/10',
      hex: '#34D399',
    };
  }
  if (state === 'VOLATILE') {
    return {
      text: 'text-amber-300',
      bar: 'bg-amber-400',
      dot: 'bg-amber-400',
      borderActive: 'border-amber-400/50',
      bgActive: 'bg-amber-500/10',
      hex: '#FBBF24',
    };
  }
  return {
    text: 'text-sky-300',
    bar: 'bg-sky-400',
    dot: 'bg-sky-400',
    borderActive: 'border-sky-400/50',
    bgActive: 'bg-sky-500/10',
    hex: '#38BDF8',
  };
}

function getTransitionCellStyle(
  cell: TransitionMatrixCell,
  isSelected: boolean,
): string {
  const ring = isSelected
    ? 'ring-2 ring-amber-400/90 border-amber-300/80'
    : '';

  if (cell.to === 'TRENDING') {
    if (cell.probabilityPct >= 45) {
      return `bg-emerald-500/24 border-emerald-400/40 text-emerald-100 hover:bg-emerald-500/32 ${ring}`;
    }
    return `bg-emerald-500/10 border-emerald-400/20 text-emerald-200 hover:bg-emerald-500/18 ${ring}`;
  }
  if (cell.to === 'VOLATILE') {
    if (cell.probabilityPct >= 45) {
      return `bg-amber-500/24 border-amber-400/40 text-amber-100 hover:bg-amber-500/32 ${ring}`;
    }
    return `bg-amber-500/10 border-amber-400/20 text-amber-200 hover:bg-amber-500/18 ${ring}`;
  }
  if (cell.probabilityPct >= 45) {
    return `bg-sky-500/24 border-sky-400/40 text-sky-100 hover:bg-sky-500/32 ${ring}`;
  }
  return `bg-sky-500/10 border-sky-400/20 text-sky-200 hover:bg-sky-500/18 ${ring}`;
}

function RegimeTrajectoryTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: RegimeTrajectoryPoint }>;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;

  return (
    <div className="bg-[#0B1220] border border-white/15 rounded-lg px-3 py-2 text-xs font-mono tabular-nums shadow-xl space-y-1">
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-200 font-semibold">Chu kỳ {pt.label}</span>
        <span className="text-slate-400">
          {pt.price > 0 ? `$${pt.price.toLocaleString('en-US')}` : ''}
        </span>
      </div>
      <div className="text-emerald-400">Trending: {pt.pTrending}%</div>
      <div className="text-amber-300">Volatile: {pt.pVolatile}%</div>
      <div className="text-sky-300">Sideways: {pt.pSideways}%</div>
    </div>
  );
}

export function RegimeProbabilityMapPanel({
  indicators,
  currentCycle,
  cycleHistory,
}: RegimeProbabilityMapPanelProps) {
  const report = useMemo(
    () =>
      computeRegimeProbabilityMap({
        indicators,
        currentCycle,
        cycleHistory,
      }),
    [indicators, currentCycle, cycleHistory],
  );

  const [selectedTransition, setSelectedTransition] = useState<{
    from: MacroRegimeState;
    to: MacroRegimeState;
  }>({
    from: report.topShift.from,
    to: report.topShift.to,
  });

  // Sync default focus cleanly when dominant state shifts unless user explicitly inspected a cell
  const [userPinned, setUserPinned] = useState(false);
  useEffect(() => {
    if (!userPinned) {
      setSelectedTransition({
        from: report.topShift.from,
        to: report.topShift.to,
      });
    }
  }, [report.topShift.from, report.topShift.to, userPinned]);

  const fromIdx = REGIME_STATES_ORDER.indexOf(selectedTransition.from);
  const toIdx = REGIME_STATES_ORDER.indexOf(selectedTransition.to);
  const activeCell =
    report.transitionMatrix[fromIdx]?.[toIdx] ?? report.transitionMatrix[0][0];

  const dominantTheme = getStateTheme(report.dominantState);

  return (
    <section
      data-testid="regime-probability-map"
      aria-labelledby="regime-probability-map-heading"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-5"
    >
      {/* Header */}
      <div className="space-y-2 border-b border-white/8 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Compass className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
            <h2
              id="regime-probability-map-heading"
              className="font-display text-lg font-semibold text-slate-100"
            >
              Regime Probability Map (Bản đồ Xác suất Chuyển dịch Trạng thái)
            </h2>
          </div>

          <div
            data-testid="regime-dominant-readout"
            className="flex items-center gap-2 text-xs font-mono tabular-nums"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${dominantTheme.dot}`}
              aria-hidden="true"
            />
            <span className="text-slate-400">Ưu thế:</span>
            <span className={`font-semibold ${dominantTheme.text}`}>
              {REGIME_STATE_META[report.dominantState].shortVi} (
              {report.probabilities[report.dominantState]}%)
            </span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-300">Chênh +{report.confidenceMarginPct}%</span>
          </div>
        </div>

        <p className="text-xs text-slate-400 max-w-3xl">
          Trực quan hóa phân phối xác suất thời gian thực giữa 3 chế độ thị trường (<strong className="text-sky-300 font-medium">Sideways</strong>, <strong className="text-amber-300 font-medium">Volatile</strong>, <strong className="text-emerald-300 font-medium">Trending</strong>) cùng ma trận chuyển dịch Markov 3×3 giúp Hội đồng Agent đón đầu điểm đảo pha.
        </p>
      </div>

      {/* Top 3 State Probability Distribution Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {REGIME_STATES_ORDER.map((stateKey) => {
          const meta = REGIME_STATE_META[stateKey];
          const theme = getStateTheme(stateKey);
          const pct = report.probabilities[stateKey];
          const isDominant = report.dominantState === stateKey;

          let driverSummary = '';
          if (stateKey === 'SIDEWAYS') {
            driverSummary = `ADX ${report.driverSignals.adx14} · BB ${report.driverSignals.bbPercentile}%ile`;
          } else if (stateKey === 'VOLATILE') {
            driverSummary = `ATR ×${report.driverSignals.atrExpansionRatio.toFixed(2)} · Sweep ${report.driverSignals.sweepSignal}`;
          } else {
            driverSummary = `ER ${report.driverSignals.kaufmanEr.toFixed(2)} · HTF ${report.driverSignals.htfBias}`;
          }

          return (
            <div
              key={stateKey}
              data-testid={`regime-prob-card-${stateKey}`}
              className={`rounded-xl border p-4 space-y-2.5 transition-colors ${
                isDominant
                  ? `${theme.bgActive} ${theme.borderActive}`
                  : 'bg-[#070B12] border-white/8'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className={`font-mono text-xs font-semibold block ${theme.text}`}>
                    {meta.shortVi.toUpperCase()}
                  </span>
                  <span className="text-[11px] text-slate-300 block">{meta.labelVi}</span>
                </div>
                <span
                  data-testid={`regime-prob-pct-${stateKey}`}
                  className={`font-mono text-2xl font-bold tabular-nums leading-none ${theme.text}`}
                >
                  {pct}%
                </span>
              </div>

              <div className="h-2 w-full rounded-sm overflow-hidden bg-slate-800/90">
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full transition-all duration-300 ${theme.bar}`}
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                <span>{driverSummary}</span>
                {isDominant && (
                  <span className={`${theme.text} font-sans font-semibold`}>
                    Chủ đạo
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Grid: 3x3 Markov Transition Matrix + Trajectory & Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: 3x3 Markov Transition Probability Matrix */}
        <div className="lg:col-span-6 space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <GitBranch className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <span>Ma trận Xác suất Chuyển dịch Chu kỳ Kế tiếp (3×3)</span>
            </div>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              Duy trì: {report.persistencePct}% · Đảo pha top: {report.topShift.label} ({report.topShift.probabilityPct}%)
            </span>
          </div>

          <div>
            <div
              role="grid"
              aria-label="Ma trận xác suất chuyển dịch giữa Sideways, Volatile và Trending"
              className="w-full space-y-1.5"
            >
              {/* Column Headers */}
              <div className="grid grid-cols-[72px_repeat(3,minmax(0,1fr))] sm:grid-cols-[96px_repeat(3,minmax(0,1fr))] gap-1 sm:gap-1.5 items-center text-[10px] sm:text-[11px] font-mono">
                <div className="text-slate-500 pl-1 sm:pl-2 truncate">Từ \ Sang</div>
                {REGIME_STATES_ORDER.map((colState) => (
                  <div
                    key={colState}
                    className={`text-center py-1 font-semibold truncate ${getStateTheme(colState).text}`}
                  >
                    → {REGIME_STATE_META[colState].shortVi}
                  </div>
                ))}
              </div>

              {/* Matrix Rows */}
              {report.transitionMatrix.map((rowCells, rowIdx) => {
                const fromState = REGIME_STATES_ORDER[rowIdx];
                const fromTheme = getStateTheme(fromState);
                const isRowActive = report.dominantState === fromState;

                return (
                  <div
                    key={fromState}
                    role="row"
                    className="grid grid-cols-[72px_repeat(3,minmax(0,1fr))] sm:grid-cols-[96px_repeat(3,minmax(0,1fr))] gap-1 sm:gap-1.5 items-stretch"
                  >
                    <div
                      className={`flex flex-col justify-center pl-1 sm:pl-2 pr-0.5 rounded min-w-0 ${
                        isRowActive ? fromTheme.text : 'text-slate-300'
                      }`}
                    >
                      <span className="font-mono text-[11px] sm:text-xs font-semibold leading-tight truncate">
                        {REGIME_STATE_META[fromState].shortVi}
                      </span>
                      <span className="text-[9px] sm:text-[10px] text-slate-500 leading-tight">
                        {isRowActive ? 'Pha hiện tại' : 'Giả định'}
                      </span>
                    </div>

                    {rowCells.map((cell) => {
                      const isSelected =
                        selectedTransition.from === cell.from &&
                        selectedTransition.to === cell.to;
                      return (
                        <button
                          key={`${cell.from}-${cell.to}`}
                          type="button"
                          data-testid={`regime-trans-${cell.from}-${cell.to}`}
                          aria-pressed={isSelected}
                          aria-label={`Từ ${REGIME_STATE_META[cell.from].shortVi} sang ${REGIME_STATE_META[cell.to].shortVi}: xác suất ${cell.probabilityPct} phần trăm`}
                          onMouseEnter={() => {
                            setUserPinned(true);
                            setSelectedTransition({ from: cell.from, to: cell.to });
                          }}
                          onFocus={() => {
                            setUserPinned(true);
                            setSelectedTransition({ from: cell.from, to: cell.to });
                          }}
                          onClick={() => {
                            setUserPinned(true);
                            setSelectedTransition({ from: cell.from, to: cell.to });
                          }}
                          className={`rounded-lg border px-1 sm:px-2 py-2 sm:py-2.5 text-center transition-all cursor-pointer min-w-0 ${getTransitionCellStyle(
                            cell,
                            isSelected,
                          )}`}
                        >
                          <span className="font-mono text-xs sm:text-sm font-bold tabular-nums block leading-tight">
                            {cell.probabilityPct}%
                          </span>
                          <span className="text-[9px] sm:text-[10px] opacity-80 block mt-0.5 truncate">
                            {cell.isPersistence
                              ? 'Duy trì'
                              : cell.isDominantShift
                                ? 'Mũi nhọn'
                                : 'Chuyển pha'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Probability Trajectory + Interactive Transition Inspector */}
        <div className="lg:col-span-6 space-y-3.5 min-w-0">
          <div className="bg-[#070B12] border border-white/8 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <span className="font-sans text-xs font-semibold text-slate-200">
                Diễn biến Xác suất Trạng thái qua {report.trajectory.length} Chu kỳ
              </span>
              <div className="flex items-center gap-3 text-slate-400">
                <span className="text-emerald-400">■ Trending</span>
                <span className="text-amber-300">■ Volatile</span>
                <span className="text-sky-300">■ Sideways</span>
              </div>
            </div>

            {report.trajectory.length >= 2 ? (
              <div
                data-testid="regime-trajectory-chart"
                className="w-full h-40 min-w-0"
              >
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={145}>
                  <AreaChart
                    data={report.trajectory}
                    margin={{ top: 8, right: 18, left: -8, bottom: 4 }}
                  >
                    <CartesianGrid
                      stroke="rgba(148,163,184,0.10)"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      tick={{
                        fill: '#94A3B8',
                        fontSize: 10,
                        fontFamily: 'ui-monospace, monospace',
                      }}
                      axisLine={{ stroke: 'rgba(148,163,184,0.18)' }}
                      tickLine={false}
                      minTickGap={24}
                    />
                    <YAxis
                      domain={[0, 100]}
                      ticks={[0, 50, 100]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{
                        fill: '#94A3B8',
                        fontSize: 10,
                        fontFamily: 'ui-monospace, monospace',
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<RegimeTrajectoryTooltip />} />
                    <Area
                      type="monotone"
                      dataKey="pSideways"
                      stackId="regime"
                      stroke="#38BDF8"
                      fill="#38BDF8"
                      fillOpacity={0.35}
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="pVolatile"
                      stackId="regime"
                      stroke="#FBBF24"
                      fill="#FBBF24"
                      fillOpacity={0.38}
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="pTrending"
                      stackId="regime"
                      stroke="#34D399"
                      fill="#34D399"
                      fillOpacity={0.42}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div
                data-testid="regime-trajectory-chart"
                className="py-5 space-y-2"
              >
                <div className="h-5 w-full rounded overflow-hidden flex bg-slate-800">
                  <div
                    style={{ width: `${report.probabilities.TRENDING}%` }}
                    className="h-full bg-emerald-400"
                  />
                  <div
                    style={{ width: `${report.probabilities.VOLATILE}%` }}
                    className="h-full bg-amber-400"
                  />
                  <div
                    style={{ width: `${report.probabilities.SIDEWAYS}%` }}
                    className="h-full bg-sky-400"
                  />
                </div>
                <p className="text-[11px] font-mono text-slate-400">
                  Chu kỳ đầu tiên: Trending {report.probabilities.TRENDING}% · Volatile{' '}
                  {report.probabilities.VOLATILE}% · Sideways {report.probabilities.SIDEWAYS}%
                </p>
              </div>
            )}
          </div>

          {/* Interactive Transition Playbook Inspector */}
          <div
            data-testid="regime-transition-inspector"
            className="bg-[#070B12] border border-white/10 rounded-xl p-4 space-y-2.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2.5">
              <div className="flex items-center gap-1.5 font-mono font-semibold text-amber-300">
                <span>{REGIME_STATE_META[activeCell.from].shortVi}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{REGIME_STATE_META[activeCell.to].shortVi}</span>
              </div>
              <div className="font-mono tabular-nums flex items-center gap-2">
                <span className="text-slate-400 text-[11px]">
                  Quan sát: {activeCell.empiricalCount} lần
                </span>
                <span className="text-sm font-bold text-slate-100">
                  {activeCell.probabilityPct}%
                </span>
              </div>
            </div>

            <p className="text-slate-200 leading-relaxed">{activeCell.playbookNote}</p>

            <div className="pt-1 flex items-start gap-2 text-[11px] text-slate-400">
              <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{report.agentForecastNote}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
