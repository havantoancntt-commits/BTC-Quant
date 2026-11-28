import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Pause,
  Play,
  Radio,
  ShieldAlert,
} from 'lucide-react';
import {
  computePipelineStageFlowState,
  getPipelineStageIndex,
  stepPipelineStage,
  type PipelineStageNodeStatus,
} from '../engine/pipelineStageFlow';
import type { PipelineCycle, PipelineStage, RiskEventRecord } from '../engine/types';

interface PipelineStageFlowDeckProps {
  liveStage: PipelineStage;
  viewedStage: PipelineStage;
  cycle: PipelineCycle | null;
  riskEvents: RiskEventRecord[];
  onSelectStage: (stage: PipelineStage) => void;
}

function getNodeStatusClasses(status: PipelineStageNodeStatus, isSelected: boolean): string {
  const base =
    'relative z-10 rounded-lg border px-2.5 py-2 text-left transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] cursor-pointer select-none';
  if (isSelected) {
    if (status === 'VETOED') {
      return `${base} bg-rose-500/20 border-rose-400/75 text-rose-100 shadow-[0_0_18px_rgba(244,63,94,0.22)] -translate-y-0.5`;
    }
    return `${base} bg-amber-500/18 border-amber-400/75 text-amber-100 shadow-[0_0_18px_rgba(245,158,11,0.18)] -translate-y-0.5`;
  }
  if (status === 'COMPLETED') {
    return `${base} bg-emerald-500/10 border-emerald-500/30 text-emerald-100 hover:border-emerald-400/55`;
  }
  if (status === 'VETOED') {
    return `${base} bg-rose-500/10 border-rose-500/35 text-rose-200 hover:border-rose-400/60`;
  }
  if (status === 'UNAVAILABLE') {
    return `${base} bg-amber-500/10 border-amber-500/30 text-amber-200 hover:border-amber-400/50`;
  }
  return `${base} bg-[#070B12] border-white/10 text-slate-400 hover:border-white/25 hover:text-slate-200`;
}

function getDirectionBadgeClass(direction: string): string {
  if (direction === 'LONG' || direction === 'APPROVED') {
    return 'text-emerald-300 bg-emerald-500/15 border-emerald-400/40';
  }
  if (direction === 'SHORT' || direction === 'VETO') {
    return 'text-rose-300 bg-rose-500/15 border-rose-400/40';
  }
  if (direction === 'UNAVAILABLE') {
    return 'text-amber-300 bg-amber-500/15 border-amber-400/40';
  }
  return 'text-slate-300 bg-slate-700/40 border-white/15';
}

export function PipelineStageFlowDeck({
  liveStage,
  viewedStage,
  cycle,
  riskEvents,
  onSelectStage,
}: PipelineStageFlowDeckProps) {
  const [followLive, setFollowLive] = useState<boolean>(true);
  const [isReplaying, setIsReplaying] = useState<boolean>(false);
  const [transitionDir, setTransitionDir] = useState<'forward' | 'backward'>('forward');
  const prevIndexRef = useRef<number>(getPipelineStageIndex(viewedStage));

  // Sync viewed stage cleanly to liveStage when followLive is active and not replaying
  useEffect(() => {
    if (followLive && !isReplaying && liveStage !== viewedStage) {
      const prevIdx = prevIndexRef.current;
      const nextIdx = getPipelineStageIndex(liveStage);
      setTransitionDir(nextIdx >= prevIdx ? 'forward' : 'backward');
      prevIndexRef.current = nextIdx;
      onSelectStage(liveStage);
    }
  }, [followLive, isReplaying, liveStage, viewedStage, onSelectStage]);

  // Smooth replay timer across INGEST -> EXECUTION
  useEffect(() => {
    if (!isReplaying) return;
    const timer = window.setInterval(() => {
      const next = stepPipelineStage(viewedStage, 1);
      const nextIdx = getPipelineStageIndex(next);
      setTransitionDir(nextIdx >= prevIndexRef.current || nextIdx === 0 ? 'forward' : 'backward');
      prevIndexRef.current = nextIdx;
      onSelectStage(next);
    }, 1050);
    return () => window.clearInterval(timer);
  }, [isReplaying, viewedStage, onSelectStage]);

  const selectManualStage = (nextStage: PipelineStage) => {
    const nextIdx = getPipelineStageIndex(nextStage);
    setTransitionDir(nextIdx >= prevIndexRef.current ? 'forward' : 'backward');
    prevIndexRef.current = nextIdx;
    setFollowLive(false);
    setIsReplaying(false);
    onSelectStage(nextStage);
  };

  const handleStep = (delta: 1 | -1) => {
    const nextStage = stepPipelineStage(viewedStage, delta);
    const nextIdx = getPipelineStageIndex(nextStage);
    setTransitionDir(delta > 0 ? 'forward' : 'backward');
    prevIndexRef.current = nextIdx;
    setFollowLive(false);
    setIsReplaying(false);
    onSelectStage(nextStage);
  };

  const handleToggleReplay = () => {
    if (isReplaying) {
      setIsReplaying(false);
      return;
    }
    setFollowLive(false);
    setTransitionDir('forward');
    prevIndexRef.current = 0;
    onSelectStage('INGEST_MARKET');
    setIsReplaying(true);
  };

  const handleFollowLive = () => {
    setIsReplaying(false);
    setFollowLive(true);
    const nextIdx = getPipelineStageIndex(liveStage);
    setTransitionDir(nextIdx >= prevIndexRef.current ? 'forward' : 'backward');
    prevIndexRef.current = nextIdx;
    onSelectStage(liveStage);
  };

  const flow = computePipelineStageFlowState({
    stage: viewedStage,
    cycle,
    riskEvents,
  });

  const active = flow.activeNode;
  const enterAnimClass =
    transitionDir === 'forward'
      ? 'pipeline-stage-enter-forward'
      : 'pipeline-stage-enter-backward';

  return (
    <section
      data-testid="pipeline-stage-flow"
      aria-label="Luồng Chuyển cảnh Ra Quyết định 8 Tầng từ INGEST tới EXECUTION"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-5"
    >
      {/* Deck Header & Transport Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono text-amber-400">
            <span>LUỒNG RA QUYẾT ĐỊNH 8 TẦNG (INGEST → EXECUTION)</span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-300 tabular-nums">
              {active.stepNumber}/08 ({flow.progressPct}%)
            </span>
          </div>
          <h2 className="font-display text-base font-semibold text-slate-100">
            Theo dõi Chuyển tiếp Dữ liệu &amp; Thẩm định Giữa các Tác tử
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="pipeline-follow-live-btn"
            aria-pressed={followLive && !isReplaying}
            onClick={handleFollowLive}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
              followLive && !isReplaying
                ? 'bg-emerald-500/18 border-emerald-400/55 text-emerald-200'
                : 'bg-[#070B12] border-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <Radio className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Theo dõi Live</span>
          </button>

          <button
            type="button"
            data-testid="pipeline-replay-btn"
            aria-pressed={isReplaying}
            onClick={handleToggleReplay}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
              isReplaying
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-[#070B12] border-amber-400/40 text-amber-300 hover:bg-amber-500/15'
            }`}
          >
            {isReplaying ? (
              <>
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Tạm dừng Luồng</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Phát Tuần tự (01→08)</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10">
            <button
              type="button"
              data-testid="pipeline-prev-stage-btn"
              aria-label="Stage trước"
              onClick={() => handleStep(-1)}
              className="px-2.5 py-1 rounded text-xs text-slate-300 hover:text-white hover:bg-white/6 transition-colors cursor-pointer flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Trước</span>
            </button>
            <button
              type="button"
              data-testid="pipeline-next-stage-btn"
              aria-label="Stage tiếp theo"
              onClick={() => handleStep(1)}
              className="px-2.5 py-1 rounded text-xs text-slate-300 hover:text-white hover:bg-white/6 transition-colors cursor-pointer flex items-center gap-1"
            >
              <span>Tiếp</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Horizontal 8-Stage Stepper Rail with GPU ScaleX Progress Connector */}
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[780px] relative space-y-2.5">
          {/* Progress Rail */}
          <div className="relative h-1 w-full bg-slate-800/90 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-sky-400 origin-left transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
              style={{ transform: `scaleX(${flow.progressPct / 100})` }}
            />
          </div>

          <div className="grid grid-cols-8 gap-2">
            {flow.nodes.map((node) => {
              const isSelected = node.stage === flow.activeStage;
              return (
                <button
                  key={node.stage}
                  type="button"
                  data-testid={`pipeline-stage-node-${node.stage}`}
                  aria-current={isSelected ? 'step' : undefined}
                  onClick={() => selectManualStage(node.stage)}
                  className={getNodeStatusClasses(node.status, isSelected)}
                >
                  <div className="flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums">
                    <span className={isSelected ? 'text-amber-300 font-bold' : 'text-slate-400'}>
                      {node.stepNumber}
                    </span>
                    <span
                      className={
                        node.status === 'COMPLETED'
                          ? 'text-emerald-400'
                          : node.status === 'VETOED'
                            ? 'text-rose-400'
                            : isSelected
                              ? 'text-amber-300'
                              : 'text-slate-500'
                      }
                    >
                      {node.status === 'COMPLETED'
                        ? 'XONG'
                        : node.status === 'VETOED'
                          ? 'VETO'
                          : isSelected
                            ? 'ĐANG XÉT'
                            : 'CHỜ'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono font-semibold mt-1 truncate">
                    {node.shortCode}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate mt-0.5">
                    {node.agentNameVi}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Animated Transitioning Spotlight Stage Card */}
      <div
        key={`${active.stage}-${transitionDir}`}
        data-testid="pipeline-stage-spotlight"
        data-active-stage={active.stage}
        className={`bg-[#070B12] border border-white/10 rounded-xl p-4 sm:p-5 space-y-4 ${enterAnimClass}`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/8 pb-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="text-amber-400 font-semibold">
                Tầng {active.stepNumber}/08 · {active.shortCode}
              </span>
              <span className="text-slate-500">·</span>
              <span className="font-sans text-slate-300">
                Phụ trách: <strong className="text-slate-100">{active.agentNameVi}</strong>
              </span>
              {active.latencyMs > 0 && (
                <>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-400 tabular-nums">{active.latencyMs}ms</span>
                </>
              )}
            </div>
            <h3 className="font-display text-lg font-semibold text-slate-50">
              {active.title}
            </h3>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span
              className={`px-2.5 py-1 rounded-md border text-xs font-mono font-semibold tabular-nums inline-flex items-center gap-1.5 ${getDirectionBadgeClass(
                active.direction,
              )}`}
            >
              {active.direction === 'VETO' || active.direction === 'SHORT' ? (
                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {active.direction} · {active.confidence}%
              </span>
            </span>
          </div>
        </div>

        {/* Input -> Decision Processing -> Next Stage Handoff Flow */}
        <div className="grid grid-cols-1 md:grid-cols-11 gap-3 items-stretch text-xs">
          <div className="md:col-span-3 p-3 rounded-lg bg-[#0C121E] border border-white/8 space-y-1">
            <span className="text-[11px] text-slate-400 block">
              {flow.previousNode
                ? `Đầu vào từ ${flow.previousNode.stepNumber}. ${flow.previousNode.shortCode}`
                : 'Nguồn Dữ liệu Khởi tạo'}
            </span>
            <span className="font-medium text-slate-200 block">{active.inputArtifact}</span>
          </div>

          <div className="hidden md:flex md:col-span-1 items-center justify-center">
            <div className="w-full h-0.5 bg-white/10 relative overflow-hidden rounded-full">
              <div className="w-1/2 h-full bg-amber-400 pipeline-connector-stream" />
            </div>
          </div>

          <div className="md:col-span-3 p-3 rounded-lg bg-[#0C121E] border border-amber-400/35 space-y-1">
            <span className="text-[11px] text-amber-300 block">Kết luận Tác tử Hiện tại</span>
            <span className="text-slate-100 leading-snug block">{active.summary}</span>
          </div>

          <div className="hidden md:flex md:col-span-1 items-center justify-center">
            <div className="w-full h-0.5 bg-white/10 relative overflow-hidden rounded-full">
              <div className="w-1/2 h-full bg-emerald-400 pipeline-connector-stream" />
            </div>
          </div>

          <div className="md:col-span-3 p-3 rounded-lg bg-[#0C121E] border border-white/8 space-y-1">
            <span className="text-[11px] text-slate-400 block">
              {flow.nextNode
                ? `Chuyển giao → ${flow.nextNode.stepNumber}. ${flow.nextNode.shortCode}`
                : 'Đầu ra Cuối Chu kỳ'}
            </span>
            <span className="font-medium text-emerald-300 block">{active.outputArtifact}</span>
          </div>
        </div>

        {/* Active Stage Telemetry Metrics + Evidence */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 items-start">
          <div className="lg:col-span-5 grid grid-cols-3 gap-2.5 text-xs font-mono tabular-nums">
            {active.metrics.slice(0, 3).map((m) => (
              <div
                key={m.label}
                className="p-2.5 rounded-lg bg-[#0C121E] border border-white/8 space-y-0.5"
              >
                <span className="font-sans text-[11px] text-slate-400 block truncate">
                  {m.label}
                </span>
                <span className="text-slate-100 font-semibold block truncate">{m.value}</span>
              </div>
            ))}
          </div>

          <div className="lg:col-span-7 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#0C121E] border border-white/8 rounded-lg px-3.5 py-2.5 text-xs">
            <div className="space-y-1 text-slate-300 min-w-0">
              {active.evidence.length > 0 ? (
                active.evidence.slice(0, 2).map((ev, i) => (
                  <p key={i} className="truncate font-mono text-[11px]">
                    • {ev}
                  </p>
                ))
              ) : (
                <p className="text-slate-400">Đang đồng bộ bằng chứng định lượng...</p>
              )}
            </div>

            {flow.nextNode ? (
              <button
                type="button"
                data-testid="pipeline-spotlight-next-link"
                onClick={() => selectManualStage(flow.nextNode!.stage)}
                className="px-3 py-1.5 rounded-md bg-amber-500/15 border border-amber-400/40 text-amber-200 hover:bg-amber-500/25 text-xs font-medium whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>Sang {flow.nextNode.shortCode}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                data-testid="pipeline-spotlight-restart-link"
                onClick={() => selectManualStage('INGEST_MARKET')}
                className="px-3 py-1.5 rounded-md bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/25 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                Quay lại 01. INGEST
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
