import type { AgentId, ExecutionOrderRecord, PipelineCycle } from './types';

export type ThroughputDisplayMode = 'OBSERVED_OPS' | 'ENGINE_CAPACITY';

export interface SystemLatencyChartPoint {
  cycleId: number;
  label: string;
  timestamp: number;
  totalLatencyMs: number;
  avgAgentLatencyMs: number;
  p95AgentLatencyMs: number;
  observedOpsPerSec: number;
  engineCapacityOpsPerSec: number;
  ordersInWindow: number;
  signalsProcessed: number;
  actionTaken: PipelineCycle['actionTaken'];
}

export interface AgentLatencySummaryRow {
  agentId: AgentId;
  name: string;
  latestLatencyMs: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  sharePct: number;
}

export interface SystemTelemetryReport {
  series: SystemLatencyChartPoint[];
  agentBreakdown: AgentLatencySummaryRow[];
  sampleCount: number;
  latestCycleLatencyMs: number;
  avgCycleLatencyMs: number;
  p95CycleLatencyMs: number;
  minCycleLatencyMs: number;
  maxCycleLatencyMs: number;
  observedOpsPerSec: number;
  engineCapacityOpsPerSec: number;
  totalSignalsProcessed: number;
  totalOrdersProcessed: number;
  recentOrdersLastMinute: number;
  bottleneckAgent: AgentLatencySummaryRow | null;
}

const ORDERED_AGENTS: Array<{ id: AgentId; name: string }> = [
  { id: 'macro_scout', name: 'Trinh sát Vĩ mô' },
  { id: 'quant_analyst', name: 'Chuyên gia Định lượng' },
  { id: 'orderflow_radar', name: 'Radar Sổ lệnh' },
  { id: 'liquidity_hunter', name: 'Thợ săn Thanh khoản' },
  { id: 'regime_sentinel', name: 'Giám sát Chế độ' },
  { id: 'strategy_architect', name: 'Kiến trúc Chiến lược' },
  { id: 'risk_guardian', name: 'Giám đốc Rủi ro' },
  { id: 'execution_commander', name: 'Chỉ huy Khớp lệnh' },
];

function round1(val: number): number {
  return Number(val.toFixed(1));
}

function round2(val: number): number {
  return Number(val.toFixed(2));
}

function computePercentile(sortedAsc: number[], pct: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((pct / 100) * sortedAsc.length) - 1),
  );
  return sortedAsc[idx];
}

function formatClockLabel(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function computeSystemLatencyThroughput(params: {
  cycleHistory: PipelineCycle[];
  orders?: ExecutionOrderRecord[];
  maxPoints?: number;
}): SystemTelemetryReport {
  const { cycleHistory, orders = [], maxPoints = 24 } = params;

  if (cycleHistory.length === 0) {
    return {
      series: [],
      agentBreakdown: ORDERED_AGENTS.map((a) => ({
        agentId: a.id,
        name: a.name,
        latestLatencyMs: 0,
        avgLatencyMs: 0,
        maxLatencyMs: 0,
        sharePct: 0,
      })),
      sampleCount: 0,
      latestCycleLatencyMs: 0,
      avgCycleLatencyMs: 0,
      p95CycleLatencyMs: 0,
      minCycleLatencyMs: 0,
      maxCycleLatencyMs: 0,
      observedOpsPerSec: 0,
      engineCapacityOpsPerSec: 0,
      totalSignalsProcessed: 0,
      totalOrdersProcessed: orders.length,
      recentOrdersLastMinute: 0,
      bottleneckAgent: null,
    };
  }

  // Normalize chronological ascending order (oldest -> newest)
  const chronological = [...cycleHistory]
    .sort((a, b) => a.timestamp - b.timestamp || a.cycleId - b.cycleId)
    .slice(-Math.max(1, maxPoints));

  const perAgentAccum: Record<
    AgentId,
    { sum: number; max: number; latest: number; count: number }
  > = {
    macro_scout: { sum: 0, max: 0, latest: 0, count: 0 },
    quant_analyst: { sum: 0, max: 0, latest: 0, count: 0 },
    orderflow_radar: { sum: 0, max: 0, latest: 0, count: 0 },
    liquidity_hunter: { sum: 0, max: 0, latest: 0, count: 0 },
    regime_sentinel: { sum: 0, max: 0, latest: 0, count: 0 },
    strategy_architect: { sum: 0, max: 0, latest: 0, count: 0 },
    risk_guardian: { sum: 0, max: 0, latest: 0, count: 0 },
    execution_commander: { sum: 0, max: 0, latest: 0, count: 0 },
  };

  let totalSignalsProcessed = 0;
  const series: SystemLatencyChartPoint[] = [];

  for (let i = 0; i < chronological.length; i++) {
    const cycle = chronological[i];
    const prevCycle = i > 0 ? chronological[i - 1] : null;

    const agentLatencies: number[] = [];
    let signalsInCycle = 0;

    for (const def of ORDERED_AGENTS) {
      const sig = cycle.signals?.[def.id];
      const lat =
        sig && Number.isFinite(sig.latencyMs) && sig.latencyMs >= 0
          ? sig.latencyMs
          : 0;
      if (sig) {
        signalsInCycle += 1;
        totalSignalsProcessed += 1;
        agentLatencies.push(lat);
        const acc = perAgentAccum[def.id];
        acc.sum += lat;
        acc.max = Math.max(acc.max, lat);
        acc.latest = lat;
        acc.count += 1;
      }
    }

    const effectiveSignals = Math.max(1, signalsInCycle);
    const totalLatencyMs = Math.max(
      1,
      Math.round(agentLatencies.reduce((a, b) => a + b, 0)),
    );
    const sortedLat = [...agentLatencies].sort((a, b) => a - b);
    const avgAgentLatencyMs = round2(totalLatencyMs / effectiveSignals);
    const p95AgentLatencyMs = round1(computePercentile(sortedLat, 95));

    const windowStartMs = prevCycle ? prevCycle.timestamp : cycle.timestamp - 1000;
    const ordersInWindow = orders.filter(
      (o) => o.createdAt > windowStartMs && o.createdAt <= cycle.timestamp,
    ).length;

    const hasDecisionCommand =
      cycle.actionTaken !== 'NO_SETUP' && cycle.actionTaken !== 'HOLD_POSITION' ? 1 : 0;
    const opsInCycle = effectiveSignals + hasDecisionCommand + ordersInWindow;

    const dtSec = prevCycle
      ? Math.max(0.25, (cycle.timestamp - prevCycle.timestamp) / 1000)
      : Math.max(1, totalLatencyMs / 1000);

    const observedOpsPerSec = round2(opsInCycle / dtSec);
    const engineCapacityOpsPerSec = Math.round(
      (opsInCycle * 1000) / Math.max(1, totalLatencyMs),
    );

    series.push({
      cycleId: cycle.cycleId,
      label: `#${cycle.cycleId} ${formatClockLabel(cycle.timestamp)}`,
      timestamp: cycle.timestamp,
      totalLatencyMs,
      avgAgentLatencyMs,
      p95AgentLatencyMs,
      observedOpsPerSec,
      engineCapacityOpsPerSec,
      ordersInWindow,
      signalsProcessed: effectiveSignals,
      actionTaken: cycle.actionTaken,
    });
  }

  const cycleLatenciesSorted = series
    .map((s) => s.totalLatencyMs)
    .sort((a, b) => a - b);
  const sumCycleLatencies = series.reduce((a, b) => a + b.totalLatencyMs, 0);
  const latestPoint = series[series.length - 1];
  const avgCycleLatencyMs = round1(sumCycleLatencies / series.length);
  const p95CycleLatencyMs = round1(computePercentile(cycleLatenciesSorted, 95));
  const minCycleLatencyMs = cycleLatenciesSorted[0];
  const maxCycleLatencyMs = cycleLatenciesSorted[cycleLatenciesSorted.length - 1];

  // Overall observed throughput across full captured window
  const firstTs = chronological[0].timestamp;
  const lastTs = chronological[chronological.length - 1].timestamp;
  const totalWindowSec = Math.max(1, (lastTs - firstTs) / 1000);
  const ordersInsideWindow = orders.filter(
    (o) => o.createdAt >= firstTs && o.createdAt <= lastTs,
  ).length;
  const observedOpsPerSec =
    chronological.length >= 2
      ? round2((totalSignalsProcessed + ordersInsideWindow) / totalWindowSec)
      : latestPoint.observedOpsPerSec;

  const engineCapacityOpsPerSec = Math.round(
    (ORDERED_AGENTS.length * 1000) / Math.max(1, avgCycleLatencyMs),
  );

  const recentOrdersLastMinute = orders.filter(
    (o) => o.createdAt >= lastTs - 60_000,
  ).length;

  const totalAgentAvgSum = ORDERED_AGENTS.reduce((acc, def) => {
    const a = perAgentAccum[def.id];
    return acc + (a.count > 0 ? a.sum / a.count : 0);
  }, 0);

  const agentBreakdown: AgentLatencySummaryRow[] = ORDERED_AGENTS.map((def) => {
    const acc = perAgentAccum[def.id];
    const avg = acc.count > 0 ? acc.sum / acc.count : 0;
    return {
      agentId: def.id,
      name: def.name,
      latestLatencyMs: Math.round(acc.latest),
      avgLatencyMs: round2(avg),
      maxLatencyMs: Math.round(acc.max),
      sharePct:
        totalAgentAvgSum > 0 ? round1((avg / totalAgentAvgSum) * 100) : 0,
    };
  });

  const bottleneckAgent =
    [...agentBreakdown].sort((a, b) => b.avgLatencyMs - a.avgLatencyMs)[0] ?? null;

  return {
    series,
    agentBreakdown,
    sampleCount: series.length,
    latestCycleLatencyMs: latestPoint.totalLatencyMs,
    avgCycleLatencyMs,
    p95CycleLatencyMs,
    minCycleLatencyMs,
    maxCycleLatencyMs,
    observedOpsPerSec,
    engineCapacityOpsPerSec,
    totalSignalsProcessed,
    totalOrdersProcessed: orders.length,
    recentOrdersLastMinute,
    bottleneckAgent:
      bottleneckAgent && bottleneckAgent.avgLatencyMs > 0 ? bottleneckAgent : null,
  };
}
