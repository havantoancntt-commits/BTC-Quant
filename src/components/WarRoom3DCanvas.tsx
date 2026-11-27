import { useEffect, useRef, useState } from 'react';
import type { AgentId } from '../engine/types';
import {
  AgentWarRoomScene,
  type CameraPreset,
  type HoverAgentInfo,
  type SceneSyncPayload,
} from '../three/AgentWarRoomScene';

interface WarRoom3DCanvasProps {
  syncPayload: SceneSyncPayload;
  cameraRequest: { preset: CameraPreset; agentId?: AgentId | null; seq: number } | null;
  onSelectAgent: (agentId: AgentId | null) => void;
  onUserOrbitStart?: () => void;
}

export function WarRoom3DCanvas({
  syncPayload,
  cameraRequest,
  onSelectAgent,
  onUserOrbitStart,
}: WarRoom3DCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<AgentWarRoomScene | null>(null);
  const onSelectRef = useRef(onSelectAgent);
  onSelectRef.current = onSelectAgent;
  const onOrbitStartRef = useRef(onUserOrbitStart);
  onOrbitStartRef.current = onUserOrbitStart;

  const [hoverInfo, setHoverInfo] = useState<HoverAgentInfo | null>(null);

  // Mount WebGLRenderer once in dedicated empty ref container
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new AgentWarRoomScene(
      container,
      (agentId) => {
        onSelectRef.current(agentId);
      },
      {
        onHoverAgent: (info) => {
          setHoverInfo(info);
        },
        onUserOrbitStart: () => {
          onOrbitStartRef.current?.();
        },
      },
    );
    sceneRef.current = scene;

    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Sync live market & agent state without recreating WebGL context
  useEffect(() => {
    sceneRef.current?.syncData(syncPayload);
  }, [syncPayload]);

  // Smooth camera preset triggers
  useEffect(() => {
    if (!cameraRequest) return;
    sceneRef.current?.setCameraPreset(cameraRequest.preset, cameraRequest.agentId);
  }, [cameraRequest]);

  const hoveredSignal =
    hoverInfo && syncPayload.cycle?.signals
      ? syncPayload.cycle.signals[hoverInfo.agentId]
      : null;

  const dirColorClass =
    hoveredSignal?.direction === 'LONG'
      ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/15'
      : hoveredSignal?.direction === 'SHORT' || hoveredSignal?.direction === 'VETO'
        ? 'text-rose-300 border-rose-500/40 bg-rose-500/15'
        : 'text-slate-300 border-white/15 bg-white/5';

  return (
    <div className="w-full h-full relative overflow-hidden">
      <div
        ref={mountRef}
        data-testid="war-room-3d-canvas"
        className="w-full h-full relative select-none"
        aria-label="Mô phỏng không gian 3D đội Agents giao dịch Bitcoin"
      />

      {/* Spatial 3D Agent Hover Inspection Micro-Card (zero backdrop-filter, pointer-events-none) */}
      {hoverInfo && hoverInfo.visible && (
        <div
          data-testid="spatial-agent-tooltip"
          style={{
            transform: `translate3d(${hoverInfo.screenX}px, ${hoverInfo.screenY}px, 0)`,
          }}
          className="pointer-events-none absolute top-0 left-0 z-20 w-[248px] bg-[#0B1220]/96 border border-amber-400/35 rounded-xl p-3 shadow-2xl transition-opacity duration-150"
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-semibold text-slate-100 truncate">
              {hoverInfo.title}
            </span>
            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold ${dirColorClass}`}>
              {hoveredSignal?.direction ?? 'SCAN'}
            </span>
          </div>
          {hoveredSignal ? (
            <div className="space-y-1 text-[11px] font-mono tabular-nums">
              <div className="flex items-center justify-between text-slate-300">
                <span className="text-slate-400">Hội tụ</span>
                <span className="font-semibold text-amber-300">{hoveredSignal.confidence}%</span>
              </div>
              {hoveredSignal.metrics[0] && (
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400 truncate max-w-[110px]">
                    {hoveredSignal.metrics[0].label}
                  </span>
                  <span className="text-slate-100 truncate max-w-[110px]">
                    {hoveredSignal.metrics[0].value}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="text-[11px] text-slate-400">Đang sẵn sàng tiếp nhận dữ liệu</div>
          )}
          <div className="mt-2 pt-1.5 border-t border-white/10 text-[10px] text-slate-400">
            Nhấn để khóa góc nhìn chiến thuật
          </div>
        </div>
      )}
    </div>
  );
}
