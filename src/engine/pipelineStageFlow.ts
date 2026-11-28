import type {
  AgentId,
  PipelineCycle,
  PipelineStage,
  RiskEventRecord,
  VoteDirection,
} from './types';

export interface PipelineStageFlowDef {
  index: number;
  stepNumber: string;
  stage: PipelineStage;
  shortCode: string;
  title: string;
  agentKey: AgentId;
  agentNameVi: string;
  inputArtifact: string;
  outputArtifact: string;
}

export type PipelineStageNodeStatus =
  | 'COMPLETED'
  | 'ACTIVE'
  | 'UPCOMING'
  | 'VETOED'
  | 'UNAVAILABLE';

export interface PipelineStageFlowNode extends PipelineStageFlowDef {
  status: PipelineStageNodeStatus;
  direction: VoteDirection | 'APPROVED' | 'VETO' | 'NEUTRAL';
  confidence: number;
  latencyMs: number;
  summary: string;
  metrics: Array<{ label: string; value: string }>;
  evidence: string[];
  riskFlags: string[];
}

export interface PipelineStageFlowSnapshot {
  activeStage: PipelineStage;
  activeIndex: number;
  progressPct: number;
  nodes: PipelineStageFlowNode[];
  activeNode: PipelineStageFlowNode;
  previousNode: PipelineStageFlowNode | null;
  nextNode: PipelineStageFlowNode | null;
}

export const PIPELINE_STAGE_FLOW_DEFS: PipelineStageFlowDef[] = [
  {
    index: 0,
    stepNumber: '01',
    stage: 'INGEST_MARKET',
    shortCode: 'INGEST',
    title: 'Thu thập Vĩ mô & Đa khung M5–D1',
    agentKey: 'macro_scout',
    agentNameVi: 'Trinh sát Vĩ mô',
    inputArtifact: 'Klines M5–D1 + Funding + CVD',
    outputArtifact: 'Bối cảnh HTF & Xu hướng Vĩ mô',
  },
  {
    index: 1,
    stepNumber: '02',
    stage: 'QUANT_CONFLUENCE',
    shortCode: 'QUANT',
    title: 'Hội tụ Đa Chỉ báo & Cấu trúc',
    agentKey: 'quant_analyst',
    agentNameVi: 'Chuyên gia Định lượng',
    inputArtifact: 'Chuỗi Nến + HTF Context',
    outputArtifact: 'Điểm Hội tụ & BOS/CHoCH',
  },
  {
    index: 2,
    stepNumber: '03',
    stage: 'ORDERFLOW_SCAN',
    shortCode: 'ORDERFLOW',
    title: 'Quét Sổ lệnh Depth20 & Spread',
    agentKey: 'orderflow_radar',
    agentNameVi: 'Radar Sổ lệnh',
    inputArtifact: 'Sổ lệnh L2 + AggTrades',
    outputArtifact: 'Mất cân bằng Bid/Ask & Sweep',
  },
  {
    index: 3,
    stepNumber: '04',
    stage: 'LIQUIDITY_HUNT',
    shortCode: 'LIQUIDITY',
    title: 'Thợ săn Thanh khoản & FVG',
    agentKey: 'liquidity_hunter',
    agentNameVi: 'Thợ săn Thanh khoản',
    inputArtifact: 'Sweep + Cụm Thanh lý + FVG',
    outputArtifact: 'Bản đồ Stop-Hunt & Cung/Cầu',
  },
  {
    index: 4,
    stepNumber: '05',
    stage: 'REGIME_AUDIT',
    shortCode: 'REGIME',
    title: 'Kiểm định Chế độ & Độ giãn',
    agentKey: 'regime_sentinel',
    agentNameVi: 'Giám sát Chế độ',
    inputArtifact: 'Kaufman ER + BB% + Z-Score',
    outputArtifact: 'Phân loại Regime & Chống Đuổi',
  },
  {
    index: 5,
    stepNumber: '06',
    stage: 'STRATEGY_SYNTHESIS',
    shortCode: 'STRATEGY',
    title: 'Tổng hợp Hội đồng & Playbook R:R',
    agentKey: 'strategy_architect',
    agentNameVi: 'Kiến trúc Chiến lược',
    inputArtifact: '5 Tín hiệu + Phản biện Chéo',
    outputArtifact: 'Playbook Entry / SL / TP1 / TP2',
  },
  {
    index: 6,
    stepNumber: '07',
    stage: 'RISK_VETO_GATE',
    shortCode: 'RISK VETO',
    title: 'Cổng Kiểm soát Rủi ro & Cỡ Lệnh',
    agentKey: 'risk_guardian',
    agentNameVi: 'Giám đốc Rủi ro',
    inputArtifact: 'Kèo Đề xuất + Trạng thái Vốn',
    outputArtifact: 'Cỡ BTC, Đòn bẩy & VETO Gate',
  },
  {
    index: 7,
    stepNumber: '08',
    stage: 'EXECUTION_SYNC',
    shortCode: 'EXECUTION',
    title: 'Đồng bộ Khớp lệnh & Bảo vệ SL/TP',
    agentKey: 'execution_commander',
    agentNameVi: 'Chỉ huy Khớp lệnh',
    inputArtifact: 'Lệnh Đã Duyệt Risk Gate',
    outputArtifact: 'Thực thi Sổ cái & Reduce-Only',
  },
];

export function getPipelineStageIndex(stage: PipelineStage): number {
  const found = PIPELINE_STAGE_FLOW_DEFS.findIndex((d) => d.stage === stage);
  return found >= 0 ? found : 0;
}

export function stepPipelineStage(current: PipelineStage, delta: 1 | -1): PipelineStage {
  const idx = getPipelineStageIndex(current);
  const nextIdx =
    (idx + delta + PIPELINE_STAGE_FLOW_DEFS.length) % PIPELINE_STAGE_FLOW_DEFS.length;
  return PIPELINE_STAGE_FLOW_DEFS[nextIdx].stage;
}

export function computePipelineStageFlowState(params: {
  stage: PipelineStage;
  cycle: PipelineCycle | null;
  riskEvents?: RiskEventRecord[];
}): PipelineStageFlowSnapshot {
  const { stage, cycle, riskEvents = [] } = params;
  const activeIndex = getPipelineStageIndex(stage);
  const total = PIPELINE_STAGE_FLOW_DEFS.length;
  const progressPct = Math.round(((activeIndex + 1) / total) * 100);

  const nodes: PipelineStageFlowNode[] = PIPELINE_STAGE_FLOW_DEFS.map((def) => {
    const sig = cycle?.signals?.[def.agentKey];
    let status: PipelineStageNodeStatus =
      def.index < activeIndex
        ? 'COMPLETED'
        : def.index === activeIndex
          ? 'ACTIVE'
          : 'UPCOMING';

    const rawDirection: VoteDirection = sig?.direction ?? 'NEUTRAL';
    let direction: PipelineStageFlowNode['direction'] = rawDirection;
    let summary = sig?.summary ?? 'Đang chờ dữ liệu chu kỳ phân tích...';
    let metrics = sig?.metrics ? [...sig.metrics] : [];
    let evidence = sig?.evidence ? [...sig.evidence] : [];
    const riskFlags = sig?.riskFlags ? [...sig.riskFlags] : [];

    // Enrich Stage 06/07/08 with debate, risk evaluation, and execution context when available
    if (cycle && def.stage === 'STRATEGY_SYNTHESIS') {
      summary = cycle.debate?.verdict ?? summary;
      if (cycle.councilIntelligence) {
        metrics = [
          { label: 'Điểm Sau Phản biện', value: `${cycle.consensusScore}/100` },
          { label: 'Hạng Kèo', value: cycle.councilIntelligence.setupGrade },
          { label: 'Quorum', value: `${cycle.councilIntelligence.alignedCount}/5` },
        ];
        if (cycle.debate?.turns?.length) {
          evidence = cycle.debate.turns
            .slice(0, 3)
            .map((t) => `[${t.stance}] ${t.title}`);
        }
      }
    } else if (cycle && def.stage === 'RISK_VETO_GATE') {
      if (!cycle.risk.approved) {
        direction = 'VETO';
        if (def.index <= activeIndex) {
          status = 'VETOED';
        }
        summary = cycle.risk.vetoReason ?? summary;
      } else {
        direction = 'APPROVED';
        summary = cycle.risk.sizingRationale || summary;
      }
      metrics = [
        { label: 'Cỡ rủi ro', value: `${cycle.risk.effectiveRiskPct}%` },
        { label: 'Khối lượng', value: `${cycle.risk.positionSizeBtc} BTC` },
        {
          label: 'Net R:R',
          value: `1:${cycle.risk.netRewardRiskRatio.toFixed(2)}`,
        },
      ];
      if (!cycle.risk.approved && riskEvents.length > 0) {
        evidence = riskEvents.slice(0, 2).map((ev) => `${ev.eventType}: ${ev.message}`);
      }
    } else if (cycle && def.stage === 'EXECUTION_SYNC') {
      summary = cycle.actionNote || summary;
      metrics = [
        { label: 'Hành động', value: cycle.actionTaken },
        { label: 'Độ sạch Dữ liệu', value: cycle.dataQuality },
        {
          label: 'Chu kỳ',
          value: `#${cycle.cycleId}`,
        },
      ];
    }

    if (sig?.direction === 'UNAVAILABLE' && def.index <= activeIndex) {
      status = 'UNAVAILABLE';
    } else if (rawDirection === 'VETO' && def.index <= activeIndex) {
      status = 'VETOED';
    }

    return {
      ...def,
      status,
      direction,
      confidence: sig?.confidence ?? 0,
      latencyMs: sig?.latencyMs ?? 0,
      summary,
      metrics,
      evidence,
      riskFlags,
    };
  });

  const activeNode = nodes[activeIndex] ?? nodes[0];
  const previousNode = activeIndex > 0 ? nodes[activeIndex - 1] : null;
  const nextNode = activeIndex < total - 1 ? nodes[activeIndex + 1] : null;

  return {
    activeStage: activeNode.stage,
    activeIndex,
    progressPct,
    nodes,
    activeNode,
    previousNode,
    nextNode,
  };
}
