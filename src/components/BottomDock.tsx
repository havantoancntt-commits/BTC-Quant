import { Bot, ChevronDown, ChevronUp, Clock, Eye, Film, Layers, Play } from 'lucide-react';
import type { MarketScenario, TimeframeKey } from '../engine/types';
import type { CameraPreset, HologramLayerMode } from '../three/AgentWarRoomScene';

interface BottomDockProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  activePreset: CameraPreset;
  onSelectPreset: (preset: CameraPreset) => void;
  aiDirector: boolean;
  onToggleAiDirector: () => void;
  hologramLayer: HologramLayerMode;
  onChangeHologramLayer: (layer: HologramLayerMode) => void;
  simSpeed: number;
  onChangeSpeed: (speed: number) => void;
  scenario: MarketScenario;
  onChangeScenario: (scenario: MarketScenario) => void;
  timeframe: TimeframeKey;
  onChangeTimeframe: (tf: TimeframeKey) => void;
  autoExecute: boolean;
  onToggleAutoExecute: () => void;
  onTriggerScan: () => void;
}

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'overview', label: 'Toàn cảnh' },
  { id: 'command_wall', label: 'Màn Hình Lớn' },
  { id: 'btc_core', label: 'Lõi BTC' },
  { id: 'risk_desk', label: 'Khiên Risk' },
];

const SCENARIOS: Array<{ id: MarketScenario; label: string }> = [
  { id: 'auto_live', label: 'Thị trường Thực' },
  { id: 'bull_breakout', label: 'Bứt phá Tăng' },
  { id: 'liquidity_sweep', label: 'Quét Thanh khoản' },
  { id: 'choppy_range', label: 'Sideway Nhiễu' },
];

export function BottomDock({
  collapsed,
  onToggleCollapse,
  activePreset,
  onSelectPreset,
  aiDirector,
  onToggleAiDirector,
  hologramLayer,
  onChangeHologramLayer,
  simSpeed,
  onChangeSpeed,
  scenario,
  onChangeScenario,
  timeframe,
  onChangeTimeframe,
  autoExecute,
  onToggleAutoExecute,
  onTriggerScan,
}: BottomDockProps) {
  return (
    <div
      className="fixed bottom-2 sm:bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center pointer-events-none w-[calc(100vw-1rem)] sm:w-auto"
      style={{ maxWidth: 'min(1380px, 96vw)' }}
    >
      {/* Collapse / Expand Cinema Mode tab attached to top edge of dock */}
      <button
        type="button"
        data-testid="dock-cinema-toggle"
        onClick={onToggleCollapse}
        aria-expanded={!collapsed}
        className="pointer-events-auto mb-1 sm:mb-1.5 px-3 py-1 bg-[#0E1525]/95 border border-white/12 rounded-t-lg text-[11px] sm:text-xs font-medium text-slate-300 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
      >
        {collapsed ? (
          <>
            <ChevronUp className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>Hiện HUD 3D (H)</span>
          </>
        ) : (
          <>
            <ChevronDown className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>Ẩn HUD Cinema (H)</span>
          </>
        )}
      </button>

      {!collapsed && (
        <div className="pointer-events-auto bg-[#0C121E]/95 border border-white/12 rounded-xl px-2.5 sm:px-3 py-1.5 sm:py-2 shadow-2xl flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
          {/* Camera Presets */}
          <div className="flex items-center gap-1 shrink-0">
            <Eye className="w-3.5 h-3.5 text-slate-400 mr-0.5 shrink-0 hidden sm:block" aria-hidden="true" />
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-center gap-1 bg-[#070B12] p-0.5 sm:p-1 rounded-lg border border-white/8">
              {CAMERA_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`camera-preset-${p.id}`}
                  onClick={() => onSelectPreset(p.id)}
                  className={`px-2 py-1 text-[11px] sm:text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    !aiDirector && activePreset === p.id
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                data-testid="dock-ai-director-btn"
                aria-pressed={aiDirector}
                onClick={onToggleAiDirector}
                className={`px-2 py-1 text-[11px] sm:text-xs font-medium rounded-md flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  aiDirector
                    ? 'bg-sky-400 text-slate-950 font-semibold'
                    : 'text-sky-300 hover:bg-sky-500/15'
                }`}
              >
                <Film className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Đạo diễn AI</span>
              </button>
            </div>
          </div>

          <div className="h-5 w-px bg-white/10 hidden sm:block" aria-hidden="true" />

          {/* 3D Hologram Layer Selector */}
          <div className="flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0 hidden sm:block" aria-hidden="true" />
            <label htmlFor="hologram-layer-select" className="sr-only">
              Lớp hiển thị 3D
            </label>
            <select
              id="hologram-layer-select"
              data-testid="dock-hologram-layer-select"
              value={hologramLayer}
              onChange={(e) => onChangeHologramLayer(e.target.value as HologramLayerMode)}
              className="bg-[#070B12] border border-white/12 text-sky-300 text-xs font-medium rounded-lg px-2 py-1.5 focus:outline-none focus:border-sky-400 cursor-pointer"
            >
              <option value="ALL">3D: Đầy đủ</option>
              <option value="ORDERFLOW">3D: Sổ lệnh & Thanh lý</option>
              <option value="MINIMAL">3D: Tối giản</option>
            </select>
          </div>

          {/* Simulation Speed */}
          <div className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/8">
            {[1, 2, 4].map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => onChangeSpeed(spd)}
                className={`px-2 py-1 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  simSpeed === spd
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>

          {/* Grouped Timeframe Selector */}
          <div className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0 hidden sm:block" aria-hidden="true" />
            <label htmlFor="trading-timeframe-select" className="text-xs text-slate-400 whitespace-nowrap sr-only sm:not-sr-only">
              Khung:
            </label>
            <select
              id="trading-timeframe-select"
              data-testid="dock-timeframe-select"
              value={timeframe}
              onChange={(e) => onChangeTimeframe(e.target.value as TimeframeKey)}
              className="bg-[#070B12] border border-white/12 text-amber-300 text-xs font-mono font-semibold rounded-lg px-2 py-1.5 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              <optgroup label="Khung Phút">
                <option value="1m">1m (Phút)</option>
                <option value="5m">5m (Phút)</option>
                <option value="15m">15m (Phút)</option>
                <option value="30m">30m (Phút)</option>
              </optgroup>
              <optgroup label="Khung Giờ">
                <option value="1h">1h (Giờ)</option>
                <option value="4h">4h (Giờ)</option>
              </optgroup>
              <optgroup label="Khung Ngày">
                <option value="1d">1d (Ngày)</option>
              </optgroup>
            </select>
          </div>

          {/* Agent Auto-Execute Quick Toggle */}
          <button
            type="button"
            onClick={onToggleAutoExecute}
            data-testid="dock-auto-toggle"
            aria-pressed={autoExecute}
            className={`px-2.5 py-1.5 text-xs font-mono font-semibold rounded-lg border flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              autoExecute
                ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-[#070B12] border-white/15 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Auto: {autoExecute ? 'BẬT' : 'TẮT'}</span>
          </button>

          {/* Market Regime / Scenario Selector */}
          <div className="flex items-center gap-1.5">
            <label htmlFor="market-scenario-select" className="text-xs text-slate-400 whitespace-nowrap sr-only sm:not-sr-only">
              Kịch bản:
            </label>
            <select
              id="market-scenario-select"
              value={scenario}
              onChange={(e) => onChangeScenario(e.target.value as MarketScenario)}
              className="bg-[#070B12] border border-white/12 text-slate-100 text-xs rounded-lg px-2 py-1.5 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              {SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          {/* Immediate Trigger */}
          <button
            type="button"
            onClick={onTriggerScan}
            className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Quét Chu kỳ Mới</span>
          </button>
        </div>
      )}
    </div>
  );
}
