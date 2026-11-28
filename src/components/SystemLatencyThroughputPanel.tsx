import { useMemo, useState } from 'react';
import { Activity, Cpu, Zap } from 'lucide-react';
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
import {
  computeSystemLatencyThroughput,
  type SystemLatencyChartPoint,
  type ThroughputDisplayMode,
} from '../engine/systemTelemetry';
import type { ExecutionOrderRecord, PipelineCycle } from '../engine/types';

interface SystemLatencyThroughputPanelProps {
  cycleHistory: PipelineCycle[];
  orders: ExecutionOrderRecord[];
}

function LatencyChartTooltip({
  active,
  payload,
  mode,
}: {
  active?: boolean;
  payload?: Array<{ payload?: SystemLatencyChartPoint }>;
  mode: ThroughputDisplayMode;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;
  const throughputVal =
    mode === 'ENGINE_CAPACITY' ? pt.engineCapacityOpsPerSec : pt.observedOpsPerSec;

  return (
    <div className="bg-[#0B1220] border border-white/15 rounded-lg px-3 py-2 text-xs font-mono tabular-nums shadow-xl space-y-1">
      <div className="text-amber-300 font-semibold">{pt.label}</div>
      <div className="text-sky-300">
        Độ trễ Multi-Agent: <span className="font-semibold">{pt.totalLatencyMs} ms</span>
      </div>
      <div className="text-slate-300">
        TB / P95 Tác tử: {pt.avgAgentLatencyMs} ms · P95 {pt.p95AgentLatencyMs} ms
      </div>
      <div className="text-emerald-400">
        Thông lượng:{' '}
        <span className="font-semibold">
          {throughputVal} {mode === 'ENGINE_CAPACITY' ? 'ops/s (Engine)' : 'ops/s (Thực)'}
        </span>
      </div>
      <div className="text-slate-400 text-[11px]">
        {pt.signalsProcessed} tín hiệu · {pt.ordersInWindow} lệnh · {pt.actionTaken}
      </div>
    </div>
  );
}

export function SystemLatencyThroughputPanel({
  cycleHistory,
  orders,
}: SystemLatencyThroughputPanelProps) {
  const [throughputMode, setThroughputMode] =
    useState<ThroughputDisplayMode>('OBSERVED_OPS');

  const report = useMemo(
    () =>
      computeSystemLatencyThroughput({
        cycleHistory,
        orders,
        maxPoints: 24,
      }),
    [cycleHistory, orders],
  );

  const throughputKey =
    throughputMode === 'ENGINE_CAPACITY'
      ? 'engineCapacityOpsPerSec'
      : 'observedOpsPerSec';

  const maxAgentAvg = Math.max(
    1,
    ...report.agentBreakdown.map((a) => a.avgLatencyMs),
  );

  return (
    <section
      data-testid="system-latency-throughput-panel"
      aria-label="Biểu đồ Độ trễ Thực thi và Thông lượng Xử lý Hệ thống Multi-Agent"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-5"
    >
      {/* Header & Interactive Throughput Mode Toggle */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-white/8 pb-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              System Latency &amp; Throughput (Độ trễ ms &amp; Thông lượng Multi-Agent)
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Theo dõi trực tiếp tổng thời gian thực thi 8 tác tử (ms) và tốc độ xử lý tín hiệu/lệnh mỗi giây qua {report.sampleCount} chu kỳ gần nhất.
          </p>
        </div>

        <div
          role="group"
          aria-label="Chế độ hiển thị thông lượng"
          className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10 self-start md:self-auto"
        >
          <button
            type="button"
            data-testid="telemetry-mode-observed"
            aria-pressed={throughputMode === 'OBSERVED_OPS'}
            onClick={() => setThroughputMode('OBSERVED_OPS')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              throughputMode === 'OBSERVED_OPS'
                ? 'bg-emerald-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Nhịp Thực tế (ops/s)
          </button>
          <button
            type="button"
            data-testid="telemetry-mode-capacity"
            aria-pressed={throughputMode === 'ENGINE_CAPACITY'}
            onClick={() => setThroughputMode('ENGINE_CAPACITY')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              throughputMode === 'ENGINE_CAPACITY'
                ? 'bg-sky-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Năng lực Engine (ops/s)
          </button>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div
        data-testid="latency-throughput-kpis"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono tabular-nums"
      >
        <div className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 block">
            Độ trễ Chu kỳ (Mới nhất / TB)
          </span>
          <div className="text-sm font-semibold text-sky-300">
            {report.latestCycleLatencyMs} ms · TB {report.avgCycleLatencyMs} ms
          </div>
          <span className="text-[11px] text-slate-500 block">
            P95: {report.p95CycleLatencyMs} ms · Min {report.minCycleLatencyMs} ms
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 block">
            Thông lượng Chu kỳ Thực
          </span>
          <div className="text-sm font-semibold text-emerald-400">
            {report.observedOpsPerSec} ops/s
          </div>
          <span className="text-[11px] text-slate-500 block">
            {report.totalSignalsProcessed} tín hiệu · {report.totalOrdersProcessed} lệnh sổ cái
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 block">
            Thông lượng Engine (Định mức)
          </span>
          <div className="text-sm font-semibold text-amber-300 flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{report.engineCapacityOpsPerSec.toLocaleString('en-US')} ops/s</span>
          </div>
          <span className="text-[11px] text-slate-500 block">
            8 tác tử / {Math.max(1, report.avgCycleLatencyMs)} ms TB
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 block">
            Tác tử Tốn Trễ Nhất (Bottleneck)
          </span>
          <div className="font-sans text-sm font-semibold text-slate-100 truncate">
            {report.bottleneckAgent ? report.bottleneckAgent.name : 'Chưa ghi nhận'}
          </div>
          <span className="text-[11px] text-slate-500 block">
            {report.bottleneckAgent
              ? `${report.bottleneckAgent.avgLatencyMs} ms TB (${report.bottleneckAgent.sharePct}%)`
              : 'Đang chờ chu kỳ đầu tiên'}
          </span>
        </div>
      </div>

      {/* Empty State or Dual-Axis Recharts Chart */}
      {report.series.length === 0 ? (
        <div
          data-testid="system-telemetry-empty"
          className="bg-[#070B12] border border-white/8 rounded-lg py-10 px-6 text-center text-xs text-slate-400"
        >
          Chưa có chu kỳ Multi-Agent nào được ghi nhận trong phiên hiện tại. Biểu đồ độ trễ và thông lượng sẽ tự động cập nhật ngay khi chu kỳ đầu tiên hoàn tất.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
            <div className="flex items-center gap-4">
              <span className="text-sky-300">■ Độ trễ Chu kỳ (ms)</span>
              <span className="text-emerald-400">
                — Thông lượng ({throughputMode === 'ENGINE_CAPACITY' ? 'Engine ops/s' : 'Thực ops/s'})
              </span>
              <span className="text-amber-300">--- Ngưỡng P95 ({report.p95CycleLatencyMs} ms)</span>
            </div>
            <span className="tabular-nums text-slate-500">
              {report.sampleCount} chu kỳ gần nhất
            </span>
          </div>

          <div
            data-testid="system-latency-chart-box"
            className="w-full h-56 min-w-0 bg-[#070B12] rounded-lg border border-white/8 pt-3 pr-2 pb-1 pl-1"
          >
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={190}>
              <ComposedChart
                data={report.series}
                margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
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
                  minTickGap={34}
                />
                <YAxis
                  yAxisId="latency"
                  orientation="left"
                  width={46}
                  tickFormatter={(v) => `${v}ms`}
                  tick={{
                    fill: '#7DD3FC',
                    fontSize: 10,
                    fontFamily: 'ui-monospace, monospace',
                  }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="throughput"
                  orientation="right"
                  width={48}
                  tickFormatter={(v) => `${v}/s`}
                  tick={{
                    fill: '#34D399',
                    fontSize: 10,
                    fontFamily: 'ui-monospace, monospace',
                  }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<LatencyChartTooltip mode={throughputMode} />} />
                <ReferenceLine
                  yAxisId="latency"
                  y={report.p95CycleLatencyMs}
                  stroke="rgba(245, 158, 11, 0.5)"
                  strokeDasharray="3 3"
                />
                <Bar
                  yAxisId="latency"
                  dataKey="totalLatencyMs"
                  fill="#38BDF8"
                  fillOpacity={0.68}
                  radius={[3, 3, 0, 0]}
                  barSize={14}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="throughput"
                  type="monotone"
                  dataKey={throughputKey}
                  stroke="#10B981"
                  strokeWidth={2.2}
                  dot={{ r: 2.5, fill: '#10B981', strokeWidth: 0 }}
                  activeDot={{ r: 4, stroke: '#070B12', strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* 8-Agent Per-Node Latency Breakdown */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span className="flex items-center gap-1.5 font-medium">
                <Cpu className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                <span>Phân bổ Độ trễ Theo Từng Tác tử (8-Agent Execution Breakdown)</span>
              </span>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                Tổng TB: {report.avgCycleLatencyMs} ms/chu kỳ
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              {report.agentBreakdown.map((agent) => {
                const ratio = Math.max(
                  0.06,
                  Math.min(1, agent.avgLatencyMs / maxAgentAvg),
                );
                return (
                  <div
                    key={agent.agentId}
                    className="p-2.5 rounded-lg bg-[#070B12] border border-white/8 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-medium text-slate-200 truncate">
                        {agent.name}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-sky-300 shrink-0">
                        {agent.avgLatencyMs}ms
                      </span>
                    </div>
                    <div className="h-1 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        style={{ transform: `scaleX(${ratio})` }}
                        className="h-full w-full origin-left bg-sky-400 transition-transform duration-300"
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500">
                      <span>Max {agent.maxLatencyMs}ms</span>
                      <span>{agent.sharePct}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
