import { useState } from 'react';
import { ArrowRight, CheckCircle2, ShieldAlert } from 'lucide-react';
import { getTimeframeMeta } from '../engine/indicators';
import { PIPELINE_STAGE_FLOW_DEFS } from '../engine/pipelineStageFlow';
import type {
  AgentId,
  Candle,
  FeedHealthTelemetry,
  FuturesMarketMetrics,
  HtfContext,
  OrderbookLevel,
  PendingAutoOrder,
  PipelineCycle,
  PipelineStage,
  Position,
  RiskEventRecord,
  StrategyConfig,
  TechnicalIndicators,
  TimeframeKey,
} from '../engine/types';
import { LiquidationHeatmapPanel } from './LiquidationHeatmapPanel';
import { PipelineStageFlowDeck } from './PipelineStageFlowDeck';
import { RegimeProbabilityMapPanel } from './RegimeProbabilityMapPanel';
import { RiskHeatmapPanel } from './RiskHeatmapPanel';

interface PipelineDeepDiveViewProps {
  cycle: PipelineCycle | null;
  activeStage?: PipelineStage;
  indicators: TechnicalIndicators;
  candles?: Candle[];
  htfContext?: HtfContext;
  futuresMetrics?: FuturesMarketMetrics;
  orderbookBids?: OrderbookLevel[];
  orderbookAsks?: OrderbookLevel[];
  cycleHistory: PipelineCycle[];
  riskEvents: RiskEventRecord[];
  healthTelemetry: FeedHealthTelemetry | null;
  timeframe?: TimeframeKey;
  activePosition?: Position | null;
  pendingAutoOrder?: PendingAutoOrder | null;
  config?: StrategyConfig;
  onTriggerScan: () => void;
}

const AGENT_VI_NAMES: Record<AgentId | 'PROPOSED_TRADE', string> = {
  macro_scout: 'Trinh sát Vĩ mô',
  quant_analyst: 'Chuyên gia Định lượng',
  orderflow_radar: 'Radar Sổ lệnh',
  liquidity_hunter: 'Thợ săn Thanh khoản',
  regime_sentinel: 'Giám sát Chế độ',
  strategy_architect: 'Kiến trúc Chiến lược',
  risk_guardian: 'Giám đốc Rủi ro',
  execution_commander: 'Chỉ huy Khớp lệnh',
  PROPOSED_TRADE: 'Đề xuất Lệnh',
};

const ARCHITECTURE_STEPS = [
  {
    code: '01. Bước A',
    agentKey: 'macro_scout' as const,
    title: 'Thu thập Vĩ mô & Đa khung M5–D1',
    detail:
      'Quét 200 nến M15 cùng klines thực đã đóng từ sàn (M5, H1, H4, D1), OBV slope, AggTrade CVD, Funding Futures (khi chọn Futures) và EMA200.',
  },
  {
    code: '02. Bước B',
    agentKey: 'quant_analyst' as const,
    title: 'Hội tụ Đa Chỉ báo & Cấu trúc BOS/CHoCH',
    detail:
      'Xác nhận hội tụ SMA/EMA chuẩn hóa, RSI(14), Wilder ADX(14), MACD(12,26,9), Bollinger Bands, VWAP, vùng giá POC/VAH/VAL và cấu trúc BOS/CHoCH.',
  },
  {
    code: '03. Bước C',
    agentKey: 'orderflow_radar' as const,
    title: 'Quét Sổ lệnh Depth20 & Thanh khoản',
    detail:
      'Đo chênh lệch Bid/Ask thực (trả UNAVAILABLE nếu mất sổ lệnh, tuyệt đối không giả lập bằng EMA), Spread bps, Z-Score khối lượng và Sweep.',
  },
  {
    code: '04. Bước D',
    agentKey: 'liquidity_hunter' as const,
    title: 'Thợ săn Thanh khoản SMC & Fair Value Gap',
    detail:
      'Phát hiện Fair Value Gap (FVG 3 nến), Stop-Hunt Sweep + Reclaim, tỷ lệ râu từ chối và vùng cung/cầu pivot để tránh bẫy thanh khoản.',
  },
  {
    code: '05. Bước E',
    agentKey: 'regime_sentinel' as const,
    title: 'Giám sát Hiệu suất Xu hướng & Độ giãn Thống kê',
    detail:
      'Đo Kaufman Efficiency Ratio (ER), phân vị nén Bollinger 40 nến và Z-Score20 để chặn nhiễu whipsaw và chặn hành vi đuổi giá quá giãn.',
  },
  {
    code: '06. Bước F',
    agentKey: 'strategy_architect' as const,
    title: 'Kiến trúc Chiến lược & Thiết kế Playbook R:R',
    detail:
      'Chọn Playbook tối ưu (Sweep+FVG / Squeeze Release / Pullback-to-Value / Trend), kiểm tra khoảng thoáng Pivot S/R và định vị Entry/SL/TP.',
  },
  {
    code: '07. Bước G',
    agentKey: 'risk_guardian' as const,
    title: 'Phản biện Chéo & Định cỡ Khối lượng / Đòn bẩy Động',
    detail:
      'Áp dụng cho cả Auto & Manual: điều chỉnh rủi ro theo Volatility Targeting (ATR), Drawdown/Loss Throttle, ER Conviction, cấp đòn bẩy động an toàn theo khoảng SL và R:R ròng.',
  },
  {
    code: '08. Bước H',
    agentKey: 'execution_commander' as const,
    title: 'Thực thi Phân tầng A–Z & Reduce-Only SL/TP',
    detail:
      'Khớp Market/Limit đồng bộ SQLite (Simulation / Paper / Testnet). Chạm TP1 tự động phát lệnh Reduce-Only chốt 50%, dời SL hòa vốn (BE) và kích hoạt Trailing ATR tới TP2.',
  },
];

export function PipelineDeepDiveView({
  cycle,
  activeStage,
  indicators,
  candles,
  htfContext,
  futuresMetrics,
  orderbookBids,
  orderbookAsks,
  cycleHistory,
  riskEvents,
  healthTelemetry,
  timeframe,
  activePosition,
  pendingAutoOrder = null,
  config,
  onTriggerScan,
}: PipelineDeepDiveViewProps) {
  const liveStage: PipelineStage = activeStage ?? cycle?.stage ?? 'INGEST_MARKET';
  const [viewedStage, setViewedStage] = useState<PipelineStage>(liveStage);
  const tfMeta = getTimeframeMeta(timeframe);
  const steps = ARCHITECTURE_STEPS.map((step) =>
    step.agentKey === 'macro_scout'
      ? {
          ...step,
          detail: `Quét tối đa 200 nến ${tfMeta.shortLabel} (${tfMeta.groupLabel}) cùng klines thực đã đóng từ sàn (M5, H1, H4, D1), OBV slope, AggTrade CVD, Funding Futures (khi chọn Futures) và EMA200.`,
        }
      : step,
  );

  const risk = cycle?.risk;
  const azStages = [
    {
      step: 'A',
      label: 'Quét & Phản biện',
      state: cycle ? (indicators.dataValid ? 'HOÀN TẤT' : 'LỖI DỮ LIỆU') : 'ĐANG CHỜ',
      active: Boolean(cycle && indicators.dataValid),
    },
    {
      step: 'B',
      label: 'Định cỡ & Đòn bẩy',
      state: risk
        ? `${risk.effectiveRiskPct}% · ${risk.assignedLeverage}x`
        : '--',
      active: Boolean(risk),
    },
    {
      step: 'C',
      label: 'Khớp Lệnh & Sổ cái',
      state: activePosition
        ? `${activePosition.side} ${activePosition.sizeBtc} BTC`
        : pendingAutoOrder
          ? `CHỜ LMT $${pendingAutoOrder.limitPrice.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
          : 'CHỜ TÍN HIỆU',
      active: Boolean(activePosition || pendingAutoOrder),
    },
    {
      step: 'D',
      label: 'Bảo vệ SL / TP',
      state: activePosition
        ? `SL $${activePosition.stopLoss.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
        : 'SẴN SÀNG',
      active: Boolean(activePosition),
    },
    {
      step: 'E',
      label: 'TP1 50% & Dời BE',
      state: activePosition?.tp1Hit ? 'ĐÃ CHỐT TP1' : activePosition ? 'ĐANG THEO DÕI' : '--',
      active: Boolean(activePosition?.tp1Hit),
    },
    {
      step: 'F',
      label: 'Trailing & Tất toán',
      state: activePosition?.tp1Hit
        ? 'TRAILING ATR BẬT'
        : cycleHistory.some((c) => c.actionTaken === 'OPEN_LONG' || c.actionTaken === 'OPEN_SHORT')
          ? 'TỰ ĐỘNG'
          : 'CHỜ',
      active: Boolean(activePosition?.tp1Hit),
    },
  ];

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <p className="text-xs font-medium text-amber-400 mb-1">
            Kiến trúc 8 Tác tử Phản biện Định lượng Chuyên sâu · Khung {tfMeta.shortLabel} ({tfMeta.groupLabel})
          </p>
          <h1 className="font-display text-2xl md:text-3xl font-bold text-slate-50">
            Quy trình Giao dịch Tự động Bitcoin từ A đến Z
          </h1>
          <p className="text-sm text-slate-400 mt-2 max-w-2xl">
            Mỗi đề xuất đều đi qua 8 lớp phản biện, tự động định cỡ khối lượng &amp; đòn bẩy theo biến động thực tế, bảo vệ SL/TP, chốt 50% TP1 + hòa vốn và đồng bộ SQLite.
          </p>
        </div>
        <button
          type="button"
          onClick={onTriggerScan}
          className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Chạy Chu kỳ Phân tích Mới
        </button>
      </div>

      {/* Smooth 8-Stage Decision Flow Stepper & Spotlight Transition (INGEST -> EXECUTION) */}
      <PipelineStageFlowDeck
        liveStage={liveStage}
        viewedStage={viewedStage}
        cycle={cycle}
        riskEvents={riskEvents}
        onSelectStage={setViewedStage}
      />

      {/* Real-Time A-Z Execution Lifecycle + Smart Sizing & Dynamic Leverage Matrix */}
      <div className="space-y-4">
        <div
          data-testid="az-lifecycle-tracker"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5"
        >
          {azStages.map((item) => (
            <div
              key={item.step}
              className={`px-3.5 py-2.5 rounded-xl border ${
                item.active
                  ? 'bg-emerald-500/10 border-emerald-400/40'
                  : 'bg-[#0C121E] border-white/10'
              }`}
            >
              <span className="text-[11px] font-mono text-amber-400 block">
                Bước {item.step} · {item.label}
              </span>
              <span
                className={`text-xs font-mono font-semibold mt-1 block tabular-nums ${
                  item.active ? 'text-emerald-300' : 'text-slate-300'
                }`}
              >
                {item.state}
              </span>
            </div>
          ))}
        </div>

        {risk && (
          <div
            data-testid="az-smart-sizing-card"
            className="bg-[#0C121E] border border-white/10 rounded-xl p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-100">
                Động cơ Định cỡ Khối lượng &amp; Đòn bẩy Động ({config?.sizingMethod ?? 'ADAPTIVE_QUANT'})
              </span>
              <span className="text-xs font-mono tabular-nums text-amber-300">
                Cỡ rủi ro: {risk.effectiveRiskPct}% · Đòn bẩy cấp: {risk.assignedLeverage}x (Thực tế{' '}
                {risk.effectiveLeverage}x / Trần{' '}
                {config?.marketVenue === 'BINANCE_SPOT' ? 1 : (config?.maxLeverage ?? 3)}x)
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums">
              <div>
                <span className="font-sans text-[11px] text-slate-500 block">Khối lượng / Ký quỹ</span>
                <span className="text-slate-100 font-semibold">
                  {risk.positionSizeBtc} BTC · ${risk.marginRequiredUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                </span>
              </div>
              <div>
                <span className="font-sans text-[11px] text-slate-500 block">Biến động (Vol Scale)</span>
                <span className="text-sky-300 font-semibold">×{risk.volatilityScale.toFixed(2)}</span>
              </div>
              <div>
                <span className="font-sans text-[11px] text-slate-500 block">Phanh Drawdown / Chuỗi</span>
                <span className={risk.drawdownThrottle < 1 ? 'text-amber-300 font-semibold' : 'text-emerald-400 font-semibold'}>
                  ×{risk.drawdownThrottle.toFixed(2)}
                </span>
              </div>
              <div>
                <span className="font-sans text-[11px] text-slate-500 block">Xung lực &amp; ER Scale</span>
                <span className="text-cyan-300 font-semibold">×{risk.convictionScale.toFixed(2)}</span>
              </div>
              <div>
                <span className="font-sans text-[11px] text-slate-500 block">Đệm Thanh lý</span>
                <span className="text-slate-200 font-semibold">
                  {risk.liquidationBufferPct !== null ? `+${risk.liquidationBufferPct.toFixed(1)}%` : 'Spot 1x'}
                </span>
              </div>
            </div>
            <p className="text-xs font-mono text-slate-400">{risk.sizingRationale}</p>
          </div>
        )}
      </div>

      {/* Live Quant Telemetry Matrix */}
      <div className="py-4 border-b border-white/10 space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-6">
          <div>
            <span className="text-xs text-slate-400 block">Chế độ Thị trường</span>
            <span className="text-sm font-semibold text-slate-100 mt-1 block">
              {cycle?.regime ?? 'Đang quét'} ({cycle?.regimeConfidence ?? 0}%)
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-400 block">RSI(14) / Wilder ADX(14)</span>
            <span className="text-sm font-mono font-semibold text-slate-100 tabular-nums mt-1 block">
              {indicators.rsi14.toFixed(1)} · {indicators.adx14.toFixed(1)}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-400 block">Volume Profile (POC / VAL–VAH)</span>
            <span className="text-sm font-mono font-semibold text-slate-100 tabular-nums mt-1 block">
              ${indicators.volumeProfile.poc.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-400 block">Điểm Sau Phản biện</span>
            <span className="text-sm font-mono font-semibold text-amber-400 tabular-nums mt-1 block">
              {cycle ? `${cycle.consensusScore}/100` : '--'}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-400 block">Trạng thái Dữ liệu</span>
            <span className="text-sm font-mono font-semibold text-slate-100 mt-1 block">
              {healthTelemetry?.status ?? cycle?.dataQuality ?? 'HEALTHY'}
            </span>
          </div>
        </div>

        <div className="pt-3 border-t border-white/8 grid grid-cols-2 md:grid-cols-6 gap-4 text-xs font-mono tabular-nums">
          <div>
            <span className="text-slate-500 font-sans block">SMA20 / SMA50</span>
            <span className="text-slate-200">
              ${indicators.sma20.toLocaleString('en-US', { maximumFractionDigits: 0 })} / $
              {indicators.sma50.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">EMA50 / EMA200</span>
            <span className="text-slate-200">
              ${indicators.ema50.toLocaleString('en-US', { maximumFractionDigits: 0 })} / $
              {indicators.ema200.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">
              Đa khung ({indicators.htfSource === 'EXCHANGE_KLINES' ? 'Sàn thực' : indicators.htfSource})
            </span>
            <span className="text-sky-400">
              M5:{indicators.m5Bias} H1:{indicators.h1Bias} H4:{indicators.h4Bias} D1:{indicators.d1Bias}
            </span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">Hỗ trợ / Kháng cự</span>
            <span className="text-slate-200">
              ${indicators.srLevels.nearestSupport.toLocaleString('en-US', { maximumFractionDigits: 0 })} / $
              {indicators.srLevels.nearestResistance.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">OBV Slope / Vol Z</span>
            <span className={indicators.obvSlope >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {indicators.obvSlope >= 0 ? '+' : ''}
              {indicators.obvSlope.toFixed(1)} · Z={indicators.volumeZScore.toFixed(1)}
            </span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">Funding / Spread</span>
            <span className="text-slate-200">
              {indicators.fundingRate !== null
                ? `${(indicators.fundingRate * 100).toFixed(4)}%`
                : 'Spot N/A'}{' '}
              · {indicators.spreadBps.toFixed(1)}bps
            </span>
          </div>
        </div>

        {/* V2 Extended Indicator & Data Integrity Telemetry */}
        <div className="pt-3 border-t border-white/8 grid grid-cols-2 md:grid-cols-6 gap-4 text-xs font-mono tabular-nums">
          <div>
            <span className="text-slate-500 font-sans block">MACD / Signal</span>
            <span className={indicators.macdHistogram >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {indicators.macdLine.toFixed(1)} / {indicators.macdSignal.toFixed(1)}
            </span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">BB Width (Pct) / VWAP24</span>
            <span className="text-slate-200">
              {(indicators.bbBandwidth * 100).toFixed(2)}% ({indicators.bbPercentile}%) · $
              {indicators.vwap24.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">Cấu trúc Sóng</span>
            <span className="text-amber-300">{indicators.structureEvent}</span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">Orderbook Source</span>
            <span className={indicators.orderbookSource === 'EXCHANGE_DEPTH' ? 'text-emerald-400' : 'text-slate-400'}>
              {indicators.orderbookSource}
            </span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">CVD ({indicators.cvdSource})</span>
            <span className={indicators.spotCvdDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {indicators.spotCvdDelta >= 0 ? '+' : ''}${indicators.spotCvdDelta.toFixed(2)}M
            </span>
          </div>
          <div>
            <span className="text-slate-500 font-sans block">ER / Z-Score20 / FVG</span>
            <span className="text-cyan-300">
              {indicators.kaufmanEr.toFixed(2)} · {indicators.priceZScore20 >= 0 ? '+' : ''}
              {indicators.priceZScore20.toFixed(2)}σ · {indicators.fvgSignal}
            </span>
          </div>
        </div>

        {/* V3 Per-Stream Freshness & Validation Telemetry */}
        {healthTelemetry?.streams && (
          <div
            data-testid="per-stream-freshness-matrix"
            className="pt-3 border-t border-white/8 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-200">
                Độ tươi Dữ liệu theo từng Stream (Market Feed Freshness)
              </span>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                Crossed Books Rejected: {healthTelemetry.crossesRejected ?? 0} · Reconnects: {healthTelemetry.reconnectCount}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-[11px] font-mono tabular-nums">
              {Object.entries(healthTelemetry.streams).map(([streamKey, entry]) => (
                <div
                  key={streamKey}
                  className="px-2.5 py-1.5 rounded-lg bg-[#0C121E] border border-white/8"
                >
                  <span className="text-slate-400 block capitalize">{streamKey}</span>
                  <span
                    className={`font-semibold block ${
                      entry.status === 'LIVE'
                        ? 'text-emerald-400'
                        : entry.status === 'STALE' || entry.status === 'DEGRADED'
                          ? 'text-rose-400'
                          : entry.status === 'SIMULATED'
                            ? 'text-amber-300'
                            : 'text-slate-500'
                    }`}
                  >
                    {entry.status}
                  </span>
                  <span className="text-[10px] text-slate-500 block">
                    {entry.ageMs !== null ? `${Math.round(entry.ageMs / 1000)}s` : '--'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {cycle?.risk.confidenceDisclaimer && (
          <p className="text-[11px] text-slate-400 italic pt-1">
            Lưu ý định lượng: {cycle.risk.confidenceDisclaimer}
          </p>
        )}
      </div>

      {/* Council Intelligence & Self-Reflexion Summary */}
      {cycle?.councilIntelligence && (
        <section
          aria-label="Hồ sơ Trí tuệ Hội đồng và Tự hiệu chỉnh"
          data-testid="council-intelligence-card"
          className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Hồ sơ Trí tuệ Hội đồng &amp; Tự hiệu chỉnh (Self-Reflexion)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {cycle.councilIntelligence.reflexionNote}
              </p>
            </div>
            <span
              className={`font-mono text-xs font-bold px-2.5 py-1 rounded-md border ${
                cycle.councilIntelligence.setupGrade === 'S+'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40'
                  : cycle.councilIntelligence.setupGrade === 'A'
                    ? 'bg-sky-500/15 text-sky-300 border-sky-400/40'
                    : cycle.councilIntelligence.setupGrade === 'B'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-400/40'
                      : 'bg-rose-500/15 text-rose-300 border-rose-400/35'
              }`}
            >
              Hạng Kèo {cycle.councilIntelligence.setupGrade}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-2 border-t border-white/8 text-xs font-mono tabular-nums">
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Quorum Chuyên gia
              </span>
              <span className="text-slate-100 font-semibold">
                {cycle.councilIntelligence.alignedCount}/5 đồng thuận
              </span>
              <span className="text-[11px] text-slate-400 block">
                {cycle.councilIntelligence.dissentingCount} phản đối
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Trọng số Thích nghi
              </span>
              <span className="font-sans text-sky-300 font-semibold">
                {cycle.councilIntelligence.regimeWeightProfile}
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Vùng Giá Vào Tối ưu
              </span>
              <span className="text-slate-100 font-semibold block">
                {cycle.councilIntelligence.optimalEntryZone
                  ? `$${cycle.councilIntelligence.optimalEntryZone[0].toLocaleString('en-US')}–$${cycle.councilIntelligence.optimalEntryZone[1].toLocaleString('en-US')}`
                  : 'Chờ xác nhận'}
              </span>
              <span
                className={`font-sans text-[11px] ${
                  cycle.councilIntelligence.entryZoneStatus === 'DISCOUNT_VALUE'
                    ? 'text-emerald-400'
                    : cycle.councilIntelligence.entryZoneStatus === 'EXTENDED_CHASE'
                      ? 'text-rose-400'
                      : 'text-amber-300'
                }`}
              >
                {cycle.councilIntelligence.entryZoneStatus}
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Phân kỳ RSI14
              </span>
              <span
                className={
                  cycle.councilIntelligence.rsiDivergence === 'BULL_DIV'
                    ? 'text-emerald-400 font-semibold'
                    : cycle.councilIntelligence.rsiDivergence === 'BEAR_DIV'
                      ? 'text-rose-400 font-semibold'
                      : 'text-slate-300 font-semibold'
                }
              >
                {cycle.councilIntelligence.rsiDivergence}
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Bùng nổ ATR(5/20)
              </span>
              <span className="text-cyan-300 font-semibold">
                ×{cycle.councilIntelligence.atrExpansionRatio.toFixed(2)}
              </span>
            </div>
          </div>

          {cycle.councilIntelligence.voteSplitPct && (
            <div
              data-testid="deepdive-council-telemetry"
              className="pt-3 border-t border-white/8 grid grid-cols-1 md:grid-cols-12 gap-4 items-center text-xs"
            >
              <div className="md:col-span-6 space-y-1.5">
                <div className="flex items-center justify-between gap-2 font-mono tabular-nums text-[11px]">
                  <span className="font-sans text-slate-400">
                    Bỏ phiếu theo Trọng số · Đoàn kết{' '}
                    <strong className="font-mono text-slate-100">
                      {cycle.councilIntelligence.cohesionScore ?? 0}/100
                    </strong>
                  </span>
                  <span>
                    <span className="text-emerald-400">
                      L {cycle.councilIntelligence.voteSplitPct.long}%
                    </span>
                    {' · '}
                    <span className="text-slate-400">
                      N {cycle.councilIntelligence.voteSplitPct.neutral}%
                    </span>
                    {' · '}
                    <span className="text-rose-400">
                      S {cycle.councilIntelligence.voteSplitPct.short}%
                    </span>
                  </span>
                </div>
                <div className="h-2 w-full rounded-sm overflow-hidden bg-slate-800/90 flex">
                  {cycle.councilIntelligence.voteSplitPct.long > 0 && (
                    <div
                      style={{ width: `${cycle.councilIntelligence.voteSplitPct.long}%` }}
                      className="h-full bg-emerald-400"
                    />
                  )}
                  {cycle.councilIntelligence.voteSplitPct.neutral > 0 && (
                    <div
                      style={{ width: `${cycle.councilIntelligence.voteSplitPct.neutral}%` }}
                      className="h-full bg-slate-600"
                    />
                  )}
                  {cycle.councilIntelligence.voteSplitPct.short > 0 && (
                    <div
                      style={{ width: `${cycle.councilIntelligence.voteSplitPct.short}%` }}
                      className="h-full bg-rose-400"
                    />
                  )}
                </div>
              </div>
              <div className="md:col-span-6 flex flex-wrap items-center md:justify-end gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums">
                {cycle.councilIntelligence.dominantPlaybook && (
                  <span className="text-slate-300">
                    <span className="font-sans text-slate-500">Playbook: </span>
                    <strong className="font-sans text-amber-300">
                      {cycle.councilIntelligence.dominantPlaybook}
                    </strong>
                  </span>
                )}
                {cycle.councilIntelligence.synergySignals &&
                  cycle.councilIntelligence.synergySignals.length > 0 && (
                    <span className="text-emerald-300 font-sans">
                      Cộng hưởng: {cycle.councilIntelligence.synergySignals.join(' · ')}
                    </span>
                  )}
              </div>
            </div>
          )}

          {cycle.autoEntryPlan && (
            <div
              data-testid="deepdive-auto-entry-plan"
              className="pt-3 border-t border-white/8 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-0.5">
                <span className="font-semibold text-slate-200 block">
                  Định tuyến Vào lệnh Tự động ({config?.autoEntryMode ?? 'ADAPTIVE_HYBRID'} · Hạng ≥
                  {cycle.autoEntryPlan.minRequiredGrade})
                </span>
                <span className="text-slate-400 block">{cycle.autoEntryPlan.reason}</span>
              </div>
              <div className="font-mono tabular-nums text-[11px] text-right shrink-0">
                <span className="text-emerald-400 font-semibold block">
                  Checklist {cycle.autoEntryPlan.checklist.filter((c) => c.passed).length}/
                  {cycle.autoEntryPlan.checklist.length} ĐẠT
                </span>
                <span className="text-slate-400">
                  {pendingAutoOrder
                    ? `Limit $${pendingAutoOrder.limitPrice.toLocaleString('en-US')} (-${pendingAutoOrder.pullbackDiscountBps.toFixed(0)} bps · TTL ${pendingAutoOrder.barsRemaining}/${pendingAutoOrder.expiresAfterBars})`
                    : cycle.autoEntryPlan.entryOrderType === 'LIMIT'
                      ? `Mục tiêu Limit $${cycle.autoEntryPlan.targetEntryPrice.toLocaleString('en-US')}`
                      : `Trạng thái: ${cycle.autoEntryPlan.status}`}
                </span>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Regime Probability Map (Sideways / Volatile / Trending Transitions) */}
      <RegimeProbabilityMapPanel
        indicators={indicators}
        currentCycle={cycle}
        cycleHistory={cycleHistory}
      />

      {/* HTF Context Risk Heatmap (High-Density Liquidation Zones) */}
      <RiskHeatmapPanel
        heatmap={cycle?.liquidationMap ?? null}
        candles={candles}
        indicators={indicators}
        timeframe={timeframe}
        htfContext={htfContext}
        futuresMetrics={futuresMetrics}
        orderbookBids={orderbookBids}
        orderbookAsks={orderbookAsks}
        activePosition={activePosition}
      />

      {/* Multi-Timeframe Liquidation Heatmap & Liquidity Magnet */}
      <LiquidationHeatmapPanel
        heatmap={cycle?.liquidationMap ?? null}
        candles={candles}
        indicators={indicators}
        timeframe={timeframe}
        htfContext={htfContext}
        futuresMetrics={futuresMetrics}
        orderbookBids={orderbookBids}
        orderbookAsks={orderbookAsks}
      />

      {/* Multi-Agent Cross-Examination Transcript */}
      {cycle?.debate && (
        <section
          aria-label="Biên bản Phản biện Đa Tác tử"
          data-testid="pipeline-debate-transcript"
          className="border border-white/10 rounded-xl bg-[#0C121E] overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-100">
                Biên bản Phản biện Đa Tác tử
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">{cycle.debate.verdict}</p>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono tabular-nums shrink-0">
              <span className="text-slate-400">
                Trước phản biện: <span className="text-slate-200">{cycle.debate.preDebateScore}đ</span>
              </span>
              <span
                className={
                  cycle.debate.scoreDelta > 0
                    ? 'text-emerald-400 font-semibold'
                    : cycle.debate.scoreDelta < 0
                      ? 'text-rose-400 font-semibold'
                      : 'text-amber-400 font-semibold'
                }
              >
                Hiệu chỉnh: {cycle.debate.scoreDelta >= 0 ? `+${cycle.debate.scoreDelta}` : cycle.debate.scoreDelta}đ →{' '}
                {cycle.debate.postDebateScore}/100
              </span>
            </div>
          </div>

          <div className="divide-y divide-white/8">
            {cycle.debate.turns.map((turn) => (
              <div
                key={turn.id}
                className="px-5 py-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-start"
              >
                <div className="md:col-span-3 text-xs">
                  <span className="font-semibold text-slate-200 block">
                    {AGENT_VI_NAMES[turn.challenger]}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Chất vấn → {AGENT_VI_NAMES[turn.target]}
                  </span>
                </div>
                <div className="md:col-span-7">
                  <h3 className="text-xs font-semibold text-slate-100">{turn.title}</h3>
                  <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">{turn.argument}</p>
                </div>
                <div className="md:col-span-2 flex md:justify-end items-center text-xs font-mono font-semibold tabular-nums">
                  <span
                    className={
                      turn.stance === 'SUPPORT'
                        ? 'text-emerald-400'
                        : turn.stance === 'VETO_TRIGGER'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                    }
                  >
                    {turn.stance === 'SUPPORT'
                      ? 'ỦNG HỘ'
                      : turn.stance === 'VETO_TRIGGER'
                        ? 'CHẶN VETO'
                        : 'PHẢN ĐỐI'}{' '}
                    ({turn.impactScore >= 0 ? `+${turn.impactScore}` : turn.impactScore}đ)
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 8-Stage Sequential Pipeline with Synchronized Transition Highlights */}
      <div className="divide-y divide-white/10 border border-white/10 rounded-xl bg-[#0C121E] overflow-hidden">
        {steps.map((step, idx) => {
          const sig = cycle?.signals[step.agentKey];
          const isVeto = sig?.direction === 'VETO';
          const stageDef = PIPELINE_STAGE_FLOW_DEFS[idx];
          const isStageSelected = stageDef?.stage === viewedStage;
          const viewedIdx = PIPELINE_STAGE_FLOW_DEFS.findIndex((d) => d.stage === viewedStage);
          const isUpcoming = viewedIdx >= 0 && idx > viewedIdx;
          const effWeights = cycle?.councilIntelligence?.effectiveWeightsPct;
          const specialistWeight =
            effWeights && step.agentKey in effWeights
              ? effWeights[step.agentKey as keyof typeof effWeights]
              : null;
          const confPct = Math.max(0, Math.min(100, sig?.confidence ?? 0));
          const barClass =
            sig?.direction === 'LONG'
              ? 'bg-emerald-400'
              : sig?.direction === 'SHORT' || isVeto
                ? 'bg-rose-400'
                : sig?.direction === 'UNAVAILABLE'
                  ? 'bg-amber-400'
                  : 'bg-slate-500';
          return (
            <div
              key={step.agentKey}
              data-stage-row={stageDef?.stage}
              data-stage-selected={isStageSelected ? 'true' : 'false'}
              className={`p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                isStageSelected
                  ? 'bg-amber-500/[0.06] ring-1 ring-inset ring-amber-400/45 opacity-100'
                  : isUpcoming
                    ? 'opacity-75 hover:opacity-100 hover:bg-white/[0.02]'
                    : 'opacity-100 hover:bg-white/[0.02]'
              }`}
            >
              <div className="lg:col-span-4">
                <div className="flex items-center gap-2 text-xs font-mono">
                  {stageDef ? (
                    <button
                      type="button"
                      onClick={() => setViewedStage(stageDef.stage)}
                      className={`text-left font-semibold transition-colors cursor-pointer ${
                        isStageSelected
                          ? 'text-amber-300 underline decoration-amber-400/60 underline-offset-4'
                          : 'text-amber-400 hover:text-amber-300'
                      }`}
                    >
                      {step.code} ({stageDef.shortCode})
                    </button>
                  ) : (
                    <span className="text-amber-400">{step.code}</span>
                  )}
                  {specialistWeight !== null && (
                    <span className="text-slate-400 tabular-nums">· Trọng số {specialistWeight}%</span>
                  )}
                </div>
                <h2 className="font-display text-base font-semibold text-slate-100 mt-0.5">
                  {step.title}
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Phụ trách: {sig?.name ?? step.agentKey} ({sig?.role})
                </p>
              </div>

              <div className="lg:col-span-5 text-sm text-slate-300 leading-relaxed">
                <p>{step.detail}</p>
                {sig && (
                  <p className="mt-2 text-xs font-mono text-slate-200 bg-[#070B12] px-3 py-2 rounded-lg border border-white/8">
                    Tín hiệu hiện tại: {sig.summary}
                  </p>
                )}
              </div>

              <div className="lg:col-span-3 flex flex-col lg:items-end justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-mono font-semibold tabular-nums">
                  {isVeto ? (
                    <ShieldAlert className="w-4 h-4 text-rose-400" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  )}
                  <span
                    className={
                      sig?.direction === 'LONG'
                        ? 'text-emerald-400'
                        : sig?.direction === 'SHORT' || isVeto
                          ? 'text-rose-400'
                          : sig?.direction === 'UNAVAILABLE'
                            ? 'text-amber-400'
                            : 'text-slate-300'
                    }
                  >
                    {sig?.direction ?? 'NEUTRAL'} · {sig?.confidence ?? 0}%
                  </span>
                </div>
                <div className="w-full lg:w-36 h-1 rounded-full bg-white/8 overflow-hidden">
                  <div
                    style={{ transform: `scaleX(${confPct / 100})` }}
                    className={`h-full w-full origin-left transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${barClass}`}
                  />
                </div>
                {sig && (
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {sig.dataQuality} · {sig.latencyMs}ms
                    {sig.riskFlags.length > 0 ? ` · ${sig.riskFlags[0]}` : ''}
                  </span>
                )}
                {idx < ARCHITECTURE_STEPS.length - 1 && stageDef && (
                  <button
                    type="button"
                    onClick={() => setViewedStage(PIPELINE_STAGE_FLOW_DEFS[idx + 1].stage)}
                    className="hidden lg:inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-amber-300 transition-colors cursor-pointer"
                  >
                    <span>Chuyển tiếp → {PIPELINE_STAGE_FLOW_DEFS[idx + 1].shortCode}</span>
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Risk Events Log */}
      {riskEvents.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-display text-lg font-semibold text-slate-100">
            Sự kiện Kiểm soát Rủi ro &amp; VETO (Persisted)
          </h2>
          <div className="border border-white/10 rounded-xl bg-[#0C121E] divide-y divide-white/8 text-xs">
            {riskEvents.slice(0, 12).map((ev) => (
              <div key={ev.id} className="px-4 py-2.5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-rose-400 font-semibold whitespace-nowrap">
                    {ev.eventType}
                  </span>
                  <span className="text-slate-300">{ev.message}</span>
                </div>
                <span className="font-mono text-slate-500 whitespace-nowrap tabular-nums">
                  {new Date(ev.createdAt).toLocaleTimeString('vi-VN')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Decision Audit Log */}
      <div className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-slate-100">
          Nhật ký Phối hợp Gần đây
        </h2>
        <div className="border border-white/10 rounded-xl bg-[#0C121E] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 text-slate-400">
              <tr>
                <th className="py-3 px-4 font-medium">Chu kỳ</th>
                <th className="py-3 px-4 font-medium">Trạng thái</th>
                <th className="py-3 px-4 font-medium text-right">Đồng thuận</th>
                <th className="py-3 px-4 font-medium">Hành động</th>
                <th className="py-3 px-4 font-medium">Diễn giải Hội đồng</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8">
              {cycleHistory.slice(0, 10).map((item) => (
                <tr key={`${item.cycleId}-${item.timestamp}`} className="hover:bg-white/3">
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                    #{item.cycleId} · {new Date(item.timestamp).toLocaleTimeString('vi-VN')}
                  </td>
                  <td className="py-2.5 px-4 text-slate-200 whitespace-nowrap">{item.regime}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-amber-400">
                    {item.consensusScore}/100
                  </td>
                  <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                    <span
                      className={
                        item.actionTaken === 'OPEN_LONG'
                          ? 'text-emerald-400'
                          : item.actionTaken === 'OPEN_SHORT'
                            ? 'text-rose-400'
                            : item.actionTaken === 'VETO_SKIP'
                              ? 'text-amber-400'
                              : 'text-slate-400'
                      }
                    >
                      {item.actionTaken}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-slate-300">{item.actionNote}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
