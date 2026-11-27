import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { runWalkForwardAutoCalibrator } from '../engine/walkForwardCalibrator';
import type {
  Candle,
  StrategyConfig,
  WalkForwardDriftStatus,
  WalkForwardWindowTelemetry,
} from '../engine/types';

interface WalkForwardCalibratorPanelProps {
  candles: Candle[];
  config: StrategyConfig;
  onApplyCalibratedConfig?: (patch: Partial<StrategyConfig>) => void;
}

const DRIFT_STATUS_META: Record<
  WalkForwardDriftStatus,
  { label: string; badgeClass: string }
> = {
  HEALTHY_ALPHA: {
    label: 'ALPHA_HEALTHY',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
  },
  MILD_DRIFT: {
    label: 'MILD_DRIFT',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
  },
  ALPHA_DECAY_ALERT: {
    label: 'ALPHA_DECAY_ALERT',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-400/35',
  },
  INSUFFICIENT_DATA: {
    label: 'INSUFFICIENT_SAMPLE',
    badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-400/35',
  },
};

function WalkForwardChartTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: WalkForwardWindowTelemetry }>;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;
  return (
    <div className="rounded-lg bg-[#090F1A]/95 border border-white/15 px-3 py-2 shadow-xl text-xs font-mono tabular-nums space-y-1">
      <div className="text-amber-300 font-semibold">
        {pt.label} · {pt.candlesCount} nến ({pt.tradesCount} lệnh)
      </div>
      <div className={pt.expectancyR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
        Expectancy: {pt.expectancyR >= 0 ? '+' : ''}{pt.expectancyR}R
      </div>
      <div className="text-sky-300">Win Rate: {pt.winRatePct}% · PF {pt.profitFactor}</div>
      <div className={pt.netProfitUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
        Net PnL: {pt.netProfitUsd >= 0 ? '+' : ''}${Math.round(pt.netProfitUsd).toLocaleString('en-US')}
      </div>
      <div className="font-sans text-slate-400">Regime: {pt.dominantRegime}</div>
    </div>
  );
}

export function WalkForwardCalibratorPanel({
  candles,
  config,
  onApplyCalibratedConfig,
}: WalkForwardCalibratorPanelProps) {
  const [windowCount, setWindowCount] = useState<4 | 5>(4);
  const [appliedNonce, setAppliedNonce] = useState<string | null>(null);

  const report = useMemo(() => {
    return runWalkForwardAutoCalibrator({
      candles,
      config,
      windowCount,
    });
  }, [candles, config, windowCount]);

  const statusMeta = DRIFT_STATUS_META[report.driftStatus];
  const rec = report.recommendedCandidate;
  const cur = report.currentCandidate;

  const isAlreadyApplied =
    appliedNonce === rec.id ||
    (Math.abs(config.agentWeights.macro_scout - rec.weights.macro_scout) < 0.015 &&
      Math.abs(config.agentWeights.quant_analyst - rec.weights.quant_analyst) < 0.015 &&
      Math.abs((config.agentWeights.liquidity_hunter ?? 0.15) - rec.weights.liquidity_hunter) < 0.015 &&
      Math.abs((config.agentWeights.regime_sentinel ?? 0.15) - rec.weights.regime_sentinel) < 0.015 &&
      config.minConsensusScore === rec.minConsensusScore);

  const handleApply = () => {
    if (!onApplyCalibratedConfig) return;
    onApplyCalibratedConfig({
      agentWeights: { ...rec.weights },
      minConsensusScore: rec.minConsensusScore,
    });
    setAppliedNonce(rec.id);
  };

  const agentRows: Array<{
    key: keyof typeof rec.weights;
    label: string;
  }> = [
    { key: 'macro_scout', label: 'Trinh sát Vĩ mô' },
    { key: 'quant_analyst', label: 'Định lượng' },
    { key: 'orderflow_radar', label: 'Radar Sổ lệnh' },
    { key: 'liquidity_hunter', label: 'Săn Thanh khoản' },
    { key: 'regime_sentinel', label: 'Giám sát Chế độ' },
  ];

  return (
    <section
      aria-label="Walk-Forward Auto-Calibrator và Giám sát Suy giảm Alpha"
      data-testid="walk-forward-calibrator-panel"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Walk-Forward Auto-Calibrator &amp; Giám sát Suy giảm Alpha (Regime Drift)
            </h2>
            <span
              data-testid="wf-drift-status-badge"
              className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border whitespace-nowrap ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">{report.driftNotes}</p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          <div
            role="group"
            aria-label="Số cửa sổ Walk-Forward"
            className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10"
          >
            {([4, 5] as const).map((cnt) => (
              <button
                key={cnt}
                type="button"
                data-testid={`wf-windows-${cnt}`}
                onClick={() => setWindowCount(cnt)}
                className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  windowCount === cnt
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {cnt} Cửa sổ
              </button>
            ))}
          </div>
        </div>
      </div>

      {!report.available ? (
        <div className="py-8 text-center text-xs text-slate-400 border-t border-white/8">
          {report.driftNotes}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 py-3 px-4 rounded-lg bg-[#070B12] border border-white/8 text-xs font-mono tabular-nums">
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Độ dốc Alpha (Expectancy R)
              </span>
              <span
                className={`text-sm font-bold block mt-0.5 ${
                  report.expectancySlopeR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {report.expectancySlopeR >= 0 ? '+' : ''}
                {report.expectancySlopeR}R
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Biến thiên Win Rate (Đầu → Cuối)
              </span>
              <span
                className={`text-sm font-bold block mt-0.5 ${
                  report.winRateDriftPct >= 0 ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {report.winRateDriftPct >= 0 ? '+' : ''}
                {report.winRateDriftPct}%
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Chuyển dịch Regime Chủ đạo
              </span>
              <span className="font-sans text-xs font-semibold text-slate-100 block mt-1 leading-snug">
                {report.regimeShifted
                  ? `${report.earlyDominantRegime} → ${report.latestDominantRegime}`
                  : report.latestDominantRegime}
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Đề xuất OOS Holdout (35% cuối)
              </span>
              <span className="font-sans text-xs font-bold text-amber-300 block mt-1">
                {rec.name} ({report.oosExpectancyDeltaR >= 0 ? '+' : ''}
                {report.oosExpectancyDeltaR}R)
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Rolling Walk-Forward Expectancy & Net PnL Chart */}
            <div className="lg:col-span-7 space-y-2">
              <div className="w-full h-56 min-w-0 bg-[#070B12] rounded-lg border border-white/8 pt-3 pr-3 pb-1 pl-1">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={190}>
                  <ComposedChart
                    data={report.windows}
                    margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
                  >
                    <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke="#64748B"
                      tick={{ fill: '#94A3B8', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="left"
                      stroke="#64748B"
                      tick={{ fill: '#94A3B8', fontSize: 11 }}
                      tickFormatter={(v) => `${v}R`}
                      axisLine={false}
                      tickLine={false}
                      width={46}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      stroke="#64748B"
                      tick={{ fill: '#64748B', fontSize: 11 }}
                      tickFormatter={(v) => `${v}%`}
                      domain={[0, 100]}
                      axisLine={false}
                      tickLine={false}
                      width={42}
                    />
                    <ReferenceLine yAxisId="left" y={0} stroke="#475569" strokeDasharray="4 4" />
                    <Tooltip content={<WalkForwardChartTooltip />} />
                    <Bar
                      yAxisId="right"
                      dataKey="winRatePct"
                      name="Win Rate (%)"
                      fill="#1E3A5F"
                      radius={[4, 4, 0, 0]}
                      barSize={28}
                    />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="expectancyR"
                      name="Expectancy (R)"
                      stroke="#F59E0B"
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: '#F59E0B', strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                <span>Cột xanh: Win Rate (%) · Đường vàng: Expectancy (R-Multiple)</span>
                <span>{report.candlesEvaluated} nến đánh giá</span>
              </div>
            </div>

            {/* Right: Agent Weight Calibration Comparison + 1-Click Apply */}
            <div className="lg:col-span-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-1.5">
                <span className="text-xs font-semibold text-slate-100">
                  Tái cân bằng Trọng số 5 Chuyên gia
                </span>
                <span className="text-[11px] font-mono text-amber-300 tabular-nums whitespace-nowrap shrink-0">
                  OOS Win {rec.oosWinRatePct}% · PF {rec.oosProfitFactor}
                </span>
              </div>

              <table className="w-full text-left text-xs font-mono tabular-nums">
                <thead className="text-[11px] font-sans text-slate-500 border-b border-white/8">
                  <tr>
                    <th className="py-1.5">Chuyên gia</th>
                    <th className="py-1.5 text-right">Hiện tại</th>
                    <th className="py-1.5 text-right">Đề xuất ({rec.id === 'current' ? 'Giữ' : 'OOS+'})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8">
                  {agentRows.map((row) => {
                    const curPct = Math.round(cur.weights[row.key] * 100);
                    const recPct = Math.round(rec.weights[row.key] * 100);
                    const diff = recPct - curPct;
                    return (
                      <tr key={row.key}>
                        <td className="py-1.5 font-sans text-slate-200">{row.label}</td>
                        <td className="py-1.5 text-right text-slate-400">{curPct}%</td>
                        <td className="py-1.5 text-right font-semibold text-slate-100">
                          {recPct}%{' '}
                          {diff !== 0 && (
                            <span className={diff > 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              ({diff > 0 ? '+' : ''}{diff}%)
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td className="py-1.5 font-sans text-slate-200">Ngưỡng Đồng thuận</td>
                    <td className="py-1.5 text-right text-slate-400">{cur.minConsensusScore}/100</td>
                    <td className="py-1.5 text-right font-semibold text-amber-300">
                      {rec.minConsensusScore}/100
                    </td>
                  </tr>
                </tbody>
              </table>

              <p className="text-[11px] text-slate-400 leading-relaxed">{rec.rationale}</p>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  OOS Delta:{' '}
                  <strong className={report.oosNetProfitDeltaUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {report.oosNetProfitDeltaUsd >= 0 ? '+' : ''}$
                    {Math.round(report.oosNetProfitDeltaUsd).toLocaleString('en-US')}
                  </strong>
                </span>

                {onApplyCalibratedConfig && (
                  <button
                    type="button"
                    data-testid="wf-apply-weights-btn"
                    onClick={handleApply}
                    disabled={isAlreadyApplied}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isAlreadyApplied
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/35 cursor-default'
                        : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                    }`}
                  >
                    {isAlreadyApplied ? 'Đã đồng bộ Trọng số Quỹ' : 'Áp dụng Trọng số Đề xuất'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
