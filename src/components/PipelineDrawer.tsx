import { useState } from 'react';
import { PanelRightClose, PanelRightOpen, Sparkles } from 'lucide-react';
import type {
  AgentId,
  Candle,
  ClosedTrade,
  ExecutionMode,
  ExecutionOrderRecord,
  FeedHealthStatus,
  GeminiAdvisoryResponse,
  MarketScenario,
  OrderbookLevel,
  PaperReconciliationReport,
  PendingAutoOrder,
  PipelineCycle,
  PipelineStage,
  Position,
  RiskAccountState,
  StrategyConfig,
  TechnicalIndicators,
} from '../engine/types';
import { MarketMiniChart } from './MarketMiniChart';
import { OrderbookAndLedgerTab, OrderExecutionDesk } from './OrderExecutionPanel';

interface PipelineDrawerProps {
  open: boolean;
  onToggleOpen: () => void;
  candles: Candle[];
  indicators?: TechnicalIndicators;
  cycle: PipelineCycle | null;
  activeStage: PipelineStage;
  selectedAgentId: AgentId | null;
  onSelectAgent: (id: AgentId) => void;
  activePosition: Position | null;
  pendingAutoOrder?: PendingAutoOrder | null;
  currentPrice: number;
  bestBid: number | null;
  bestAsk: number | null;
  equity: number;
  accountState?: RiskAccountState;
  scenario?: MarketScenario;
  slippageRate?: number;
  orderbookBids: OrderbookLevel[];
  orderbookAsks: OrderbookLevel[];
  orderbookImbalance: number;
  orderbookSource?: 'EXCHANGE_DEPTH' | 'UNAVAILABLE';
  liveTrades: ClosedTrade[];
  orders: ExecutionOrderRecord[];
  reconciliation?: PaperReconciliationReport | null;
  isUsingLiveStream: boolean;
  config: StrategyConfig;
  emergencyStopActive: boolean;
  dataQuality: FeedHealthStatus;
  manualRejectionReason: string | null;
  liveTradingAllowedByEnv?: boolean;
  canUseFutures?: boolean;
  onSwitchToFutures?: () => void;
  onSelectExecutionMode?: (mode: ExecutionMode) => void;
  onDismissRejection: () => void;
  onToggleEmergencyStop: () => void;
  onOpenOrder: (
    side: 'LONG' | 'SHORT',
    options?: { orderType: 'MARKET' | 'LIMIT'; limitPrice?: number },
  ) => Promise<void> | void;
  onCancelOrder?: (clientOrderId: string) => void;
  onCancelPendingAutoOrder?: () => void;
  onClosePosition: (closeRatio: 0.5 | 1) => void;
  geminiAdvisory: GeminiAdvisoryResponse | null;
  geminiLoading: boolean;
  onRequestGeminiAdvisory: () => void;
  inlineTrigger?: boolean;
}

const STAGE_LABELS: Array<{ stage: PipelineStage; agentId: AgentId; step: string }> = [
  { stage: 'INGEST_MARKET', agentId: 'macro_scout', step: '01' },
  { stage: 'QUANT_CONFLUENCE', agentId: 'quant_analyst', step: '02' },
  { stage: 'ORDERFLOW_SCAN', agentId: 'orderflow_radar', step: '03' },
  { stage: 'LIQUIDITY_HUNT', agentId: 'liquidity_hunter', step: '04' },
  { stage: 'REGIME_AUDIT', agentId: 'regime_sentinel', step: '05' },
  { stage: 'STRATEGY_SYNTHESIS', agentId: 'strategy_architect', step: '06' },
  { stage: 'RISK_VETO_GATE', agentId: 'risk_guardian', step: '07' },
  { stage: 'EXECUTION_SYNC', agentId: 'execution_commander', step: '08' },
];

function directionTextColor(dir: string): string {
  if (dir === 'LONG') return 'text-emerald-400';
  if (dir === 'SHORT' || dir === 'VETO') return 'text-rose-400';
  if (dir === 'UNAVAILABLE') return 'text-amber-400';
  return 'text-slate-400';
}

function directionLabel(dir: string): string {
  if (dir === 'LONG') return 'MUA (LONG)';
  if (dir === 'SHORT') return 'BÁN (SHORT)';
  if (dir === 'VETO') return 'CHẶN (VETO)';
  if (dir === 'UNAVAILABLE') return 'UNAVAILABLE';
  return 'QUAN SÁT';
}

export function PipelineDrawer({
  open,
  onToggleOpen,
  candles,
  indicators,
  cycle,
  activeStage,
  selectedAgentId,
  onSelectAgent,
  activePosition,
  pendingAutoOrder = null,
  currentPrice,
  bestBid,
  bestAsk,
  equity,
  accountState,
  scenario = 'auto_live',
  slippageRate = 0,
  orderbookBids,
  orderbookAsks,
  orderbookImbalance,
  orderbookSource = 'UNAVAILABLE',
  liveTrades,
  orders,
  reconciliation,
  isUsingLiveStream,
  config,
  emergencyStopActive,
  dataQuality,
  manualRejectionReason,
  liveTradingAllowedByEnv,
  canUseFutures = true,
  onSwitchToFutures,
  onSelectExecutionMode,
  onDismissRejection,
  onToggleEmergencyStop,
  onOpenOrder,
  onCancelOrder,
  onCancelPendingAutoOrder,
  onClosePosition,
  geminiAdvisory,
  geminiLoading,
  onRequestGeminiAdvisory,
  inlineTrigger = false,
}: PipelineDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<'council' | 'orders'>('council');
  const [showAllDebateTurns, setShowAllDebateTurns] = useState<boolean>(false);
  const [agentFilter, setAgentFilter] = useState<'ALL' | 'ALIGNED' | 'ALERT'>('ALL');

  if (!open) {
    const focusedSignal = selectedAgentId ? cycle?.signals[selectedAgentId] : null;
    const netPosPnl = activePosition
      ? activePosition.unrealizedPnl + activePosition.realizedPartialPnl
      : 0;

    return (
      <button
        type="button"
        onClick={onToggleOpen}
        data-testid="council-drawer-toggle"
        aria-label="Mở bảng Hội đồng 8 Agents & Thực thi Lệnh (C)"
        className={`${
          inlineTrigger
            ? 'self-end sm:self-start pointer-events-auto shrink-0'
            : 'fixed top-28 md:top-16 right-3 md:right-4 z-20'
        } min-h-[42px] sm:min-h-[38px] px-3 md:px-3.5 py-2 bg-[#0C121E]/95 border border-white/14 hover:border-amber-400/50 rounded-lg text-xs font-medium text-slate-100 hover:text-white flex items-center gap-2 cursor-pointer shadow-xl transition-colors`}
      >
        <PanelRightOpen className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
        <span className="font-mono tabular-nums whitespace-nowrap">
          {activePosition
            ? `${activePosition.side} · ${netPosPnl >= 0 ? '+' : ''}$${netPosPnl.toFixed(0)} · Lệnh`
            : focusedSignal
              ? `${focusedSignal.name} · ${focusedSignal.confidence}%`
              : cycle
                ? `Hội đồng 8 Agents · ${cycle.consensusScore}/100`
                : 'Hội đồng & Lệnh'}
        </span>
        {(cycle || pendingAutoOrder) && !activePosition && (() => {
          const plan = cycle?.autoEntryPlan;
          const badgeState = pendingAutoOrder
            ? { label: `Chờ LMT ${pendingAutoOrder.side}`, cls: 'bg-sky-500/18 text-sky-300' }
            : !cycle?.risk.approved
              ? cycle?.dominantDirection === 'NEUTRAL'
                ? { label: 'Quan sát', cls: 'bg-white/8 text-slate-300' }
                : { label: 'VETO', cls: 'bg-rose-500/15 text-rose-300' }
              : plan?.status === 'STAGE_PULLBACK_LIMIT'
                ? { label: `Săn LMT ${plan.side}`, cls: 'bg-sky-500/18 text-sky-300' }
                : plan?.status === 'WAIT_BETTER_ENTRY'
                  ? { label: `Chờ ≥${plan.minRequiredGrade}`, cls: 'bg-amber-500/15 text-amber-300' }
                  : { label: `Mở ${cycle.risk.side}`, cls: 'bg-emerald-500/15 text-emerald-400' };
          return (
            <span
              className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded whitespace-nowrap ${badgeState.cls}`}
            >
              {badgeState.label}
            </span>
          );
        })()}
      </button>
    );
  }

  return (
    <>
      {/* Mobile outside dim backdrop for effortless 1-tap dismissal */}
      <div
        onClick={onToggleOpen}
        data-testid="council-drawer-backdrop"
        aria-hidden="true"
        className="md:hidden fixed inset-0 bg-black/55 backdrop-blur-[1px] z-20 pointer-events-auto"
      />
      <aside
        aria-label="Bảng điều phối Hội đồng Agents và Đặt lệnh"
        data-testid="council-drawer"
        className="fixed top-[6.75rem] sm:top-28 md:top-16 right-2 sm:right-4 bottom-2 md:bottom-24 w-[392px] max-w-[calc(100vw-1rem)] bg-[#0C121E] border border-white/14 rounded-xl z-30 flex flex-col overflow-hidden shadow-2xl pointer-events-auto"
      >
        {/* Sticky Drawer Header with >= 44px Android Touch Close Control */}
        <div className="sticky top-0 z-10 bg-[#0C121E]/98 px-4 py-2.5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-slate-100 leading-snug">
              Hội đồng Agents &amp; Thực thi Lệnh
            </h2>
            <p className="text-[11px] text-slate-400 tabular-nums leading-snug mt-0.5">
              {cycle
                ? `${cycle.regime} · ${config.tradingTimeframe.toUpperCase()} · Đồng thuận ${cycle.consensusScore}/100`
                : `Đang đồng bộ chu kỳ (${config.tradingTimeframe.toUpperCase()})...`}
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleOpen}
            data-testid="council-drawer-close"
            title="Thu gọn bảng (C / Esc)"
            aria-label="Đóng bảng Hội đồng và Đặt lệnh"
            className="min-h-[44px] sm:min-h-[38px] px-3 py-2 text-slate-100 hover:text-white bg-white/8 hover:bg-white/14 border border-white/15 hover:border-amber-400/50 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 shrink-0"
          >
            <PanelRightClose className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-medium whitespace-nowrap">Đóng</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4">
          <MarketMiniChart
            candles={candles}
            activePosition={activePosition}
            timeframe={config.tradingTimeframe}
          />

          <OrderExecutionDesk
            activePosition={activePosition}
            pendingAutoOrder={pendingAutoOrder}
            cycle={cycle}
            candles={candles}
            indicators={indicators}
            currentPrice={currentPrice}
            bestBid={bestBid}
            bestAsk={bestAsk}
            equity={equity}
            accountState={accountState}
            scenario={scenario}
            slippageRate={slippageRate}
            config={config}
            emergencyStopActive={emergencyStopActive}
            dataQuality={dataQuality}
            reconciliation={reconciliation}
            manualRejectionReason={manualRejectionReason}
            liveTradingAllowedByEnv={liveTradingAllowedByEnv}
            canUseFutures={canUseFutures}
            onSwitchToFutures={onSwitchToFutures}
            onSelectExecutionMode={onSelectExecutionMode}
            onDismissRejection={onDismissRejection}
            onToggleEmergencyStop={onToggleEmergencyStop}
            onOpenOrder={onOpenOrder}
            onCancelPendingAutoOrder={onCancelPendingAutoOrder}
            onClosePosition={onClosePosition}
          />

        {/* Segmented Switch: 8 Agents Council | Orderbook & Session Ledger */}
        <div className="pt-3 border-t border-white/10 space-y-3">
          <div
            role="tablist"
            aria-label="Chế độ xem Hội đồng và Sổ lệnh"
            className="grid grid-cols-2 gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10"
          >
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'council'}
              onClick={() => setDrawerTab('council')}
              className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                drawerTab === 'council'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Hội đồng 8 Agents
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'orders'}
              onClick={() => setDrawerTab('orders')}
              data-testid="tab-orderbook-ledger"
              className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                drawerTab === 'orders'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Sổ Lệnh &amp; Khớp
            </button>
          </div>

          {drawerTab === 'council' ? (
            <div className="space-y-3">
              {/* Optional Server-Side Gemini AI Advisory */}
              <div className="p-2.5 rounded-lg bg-[#070B12] border border-white/10 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-200 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                    <span>Gemini Advisory (Tham khảo)</span>
                  </span>
                  <button
                    type="button"
                    onClick={onRequestGeminiAdvisory}
                    disabled={geminiLoading}
                    className="px-2 py-1 text-[10px] font-semibold rounded bg-white/8 hover:bg-white/15 text-amber-300 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {geminiLoading ? 'Đang hỏi...' : 'Xin ý kiến AI'}
                  </button>
                </div>
                {geminiAdvisory ? (
                  <div className="text-[11px] text-slate-300 space-y-1">
                    <div className="font-mono tabular-nums flex items-center justify-between">
                      <span>
                        Khuyến nghị:{' '}
                        <strong className="text-amber-300">{geminiAdvisory.verdict}</strong>
                      </span>
                      {geminiAdvisory.configured && (
                        <span className="text-slate-400">{geminiAdvisory.confidencePct}%</span>
                      )}
                    </div>
                    <p className="text-slate-400 leading-snug">{geminiAdvisory.rationale}</p>
                    <p className="text-[10px] text-slate-500 italic">{geminiAdvisory.disclaimer}</p>
                  </div>
                ) : (
                  <p className="text-[10px] text-slate-500">
                    Độc lập với Risk Guardian — chỉ dùng tham khảo rủi ro thị trường.
                  </p>
                )}
              </div>

              {cycle?.debate && (
                <div
                  data-testid="drawer-debate-summary"
                  className="pt-1 pb-2.5 border-b border-white/10 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-slate-200 truncate">
                        Phiên Phản biện Chéo
                      </span>
                      {cycle.councilIntelligence && (
                        <span
                          data-testid="drawer-setup-grade"
                          className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap ${
                            cycle.councilIntelligence.setupGrade === 'S+'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : cycle.councilIntelligence.setupGrade === 'A'
                                ? 'bg-sky-500/20 text-sky-300'
                                : cycle.councilIntelligence.setupGrade === 'B'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          Hạng {cycle.councilIntelligence.setupGrade}
                        </span>
                      )}
                    </div>
                    <span className="font-mono tabular-nums text-slate-300 shrink-0">
                      Trước {cycle.debate.preDebateScore} →{' '}
                      <span
                        className={
                          cycle.debate.scoreDelta > 0
                            ? 'text-emerald-400 font-semibold'
                            : cycle.debate.scoreDelta < 0
                              ? 'text-rose-400 font-semibold'
                              : 'text-amber-400 font-semibold'
                        }
                      >
                        {cycle.debate.postDebateScore}đ
                      </span>
                    </span>
                  </div>

                  {cycle.councilIntelligence && (
                    <div className="p-2.5 rounded-lg bg-[#070B12] border border-white/8 text-[10px] font-mono tabular-nums space-y-2">
                      {cycle.councilIntelligence.voteSplitPct && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <span className="font-sans text-slate-400">
                              Phân bổ Trọng số{' '}
                              {typeof cycle.councilIntelligence.cohesionScore === 'number' && (
                                <strong className="text-slate-200 font-mono">
                                  · Đoàn kết {cycle.councilIntelligence.cohesionScore}/100
                                </strong>
                              )}
                            </span>
                            <span className="text-slate-300">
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
                          <div
                            aria-label="Thanh phân bổ lá phiếu theo trọng số chế độ"
                            className="h-1.5 w-full rounded-sm overflow-hidden bg-slate-800/90 flex"
                          >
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
                      )}

                      <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                        <div>
                          <span className="font-sans text-slate-500 block">Quorum &amp; Trọng số</span>
                          <span className="text-slate-200 font-semibold">
                            {cycle.councilIntelligence.alignedCount}/5 đồng thuận
                            {cycle.councilIntelligence.dissentingCount > 0
                              ? ` (${cycle.councilIntelligence.dissentingCount} phản)`
                              : ''}
                          </span>
                          <span className="font-sans text-[10px] text-sky-300 block truncate">
                            {cycle.councilIntelligence.regimeWeightProfile}
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-slate-500 block">Vùng Vào Tối ưu</span>
                          <span className="text-slate-200 font-semibold block">
                            {cycle.councilIntelligence.optimalEntryZone
                              ? `$${cycle.councilIntelligence.optimalEntryZone[0].toLocaleString('en-US')}–$${cycle.councilIntelligence.optimalEntryZone[1].toLocaleString('en-US')}`
                              : 'Quan sát'}
                          </span>
                          <span
                            className={`font-sans text-[10px] block ${
                              cycle.councilIntelligence.entryZoneStatus === 'DISCOUNT_VALUE'
                                ? 'text-emerald-400'
                                : cycle.councilIntelligence.entryZoneStatus === 'EXTENDED_CHASE'
                                  ? 'text-rose-400'
                                  : 'text-amber-300'
                            }`}
                          >
                            {cycle.councilIntelligence.entryZoneStatus === 'DISCOUNT_VALUE'
                              ? 'Chiết khấu đẹp'
                              : cycle.councilIntelligence.entryZoneStatus === 'EXTENDED_CHASE'
                                ? 'Giá giãn (Tránh đuổi)'
                                : 'Vùng giá hợp lý'}
                          </span>
                        </div>
                      </div>

                      {cycle.councilIntelligence.synergySignals &&
                        cycle.councilIntelligence.synergySignals.length > 0 && (
                          <div className="pt-1 border-t border-white/6 flex items-center justify-between gap-2 text-[10px]">
                            <span className="font-sans text-slate-500 shrink-0">Cộng hưởng:</span>
                            <span className="font-sans text-emerald-300 truncate text-right">
                              {cycle.councilIntelligence.synergySignals.join(' · ')}
                            </span>
                          </div>
                        )}

                      <div className="pt-1 border-t border-white/6 flex items-center justify-between gap-2 text-slate-400">
                        <span className="font-sans truncate">
                          {cycle.councilIntelligence.reflexionNote}
                        </span>
                        <span className="text-cyan-300 shrink-0">
                          ATR×{cycle.councilIntelligence.atrExpansionRatio.toFixed(2)}
                          {cycle.councilIntelligence.rsiDivergence !== 'NONE'
                            ? ` · ${cycle.councilIntelligence.rsiDivergence === 'BULL_DIV' ? 'RSI+Div' : 'RSI-Div'}`
                            : ''}
                        </span>
                      </div>
                    </div>
                  )}

                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    {cycle.debate.verdict}
                  </p>
                  <div className="divide-y divide-white/6">
                    {(showAllDebateTurns
                      ? cycle.debate.turns
                      : cycle.debate.turns.slice(0, 3)
                    ).map((turn) => (
                      <div key={turn.id} className="py-1.5 space-y-0.5 text-[11px]">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-slate-200 font-medium truncate">{turn.title}</span>
                          <span
                            className={`font-mono font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                              turn.stance === 'SUPPORT'
                                ? 'text-emerald-400'
                                : turn.stance === 'VETO_TRIGGER'
                                  ? 'text-rose-400'
                                  : 'text-amber-400'
                            }`}
                          >
                            {turn.stance === 'SUPPORT'
                              ? 'Ủng hộ'
                              : turn.stance === 'VETO_TRIGGER'
                                ? 'Chặn'
                                : 'Phản đối'}{' '}
                            {turn.impactScore >= 0 ? `+${turn.impactScore}` : turn.impactScore}đ
                          </span>
                        </div>
                        {showAllDebateTurns && (
                          <p className="text-[10px] text-slate-400 leading-snug">{turn.argument}</p>
                        )}
                      </div>
                    ))}
                  </div>
                  {cycle.debate.turns.length > 3 && (
                    <button
                      type="button"
                      onClick={() => setShowAllDebateTurns((prev) => !prev)}
                      data-testid="toggle-debate-turns"
                      className="text-[11px] font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      {showAllDebateTurns
                        ? 'Thu gọn biên bản'
                        : `Xem đủ ${cycle.debate.turns.length} lượt phản biện`}
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                  <span>Luồng cộng tác 8 Agents</span>
                  <span className="text-[11px] text-slate-500">Nhấn để soi 3D</span>
                </div>

                <div
                  role="group"
                  aria-label="Lọc danh sách Tác tử"
                  data-testid="agent-lens-filter"
                  className="grid grid-cols-3 gap-1 bg-[#070B12] p-0.5 rounded-md border border-white/8 text-[11px]"
                >
                  {(
                    [
                      { id: 'ALL', label: 'Tất cả (8)' },
                      { id: 'ALIGNED', label: 'Đồng pha' },
                      { id: 'ALERT', label: 'Cảnh báo · VETO' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAgentFilter(opt.id)}
                      className={`py-1 px-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                        agentFilter === opt.id
                          ? 'bg-white/12 text-amber-300 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-white/8">
                {STAGE_LABELS.filter(({ agentId }) => {
                  if (agentFilter === 'ALL' || !cycle) return true;
                  const sig = cycle.signals[agentId];
                  const dom = cycle.dominantDirection;
                  if (agentFilter === 'ALIGNED') {
                    return dom !== 'NEUTRAL' ? sig.direction === dom : sig.confidence >= 60;
                  }
                  const hasDebateChallenge = Boolean(
                    cycle.debate?.turns.some(
                      (t) =>
                        t.stance !== 'SUPPORT' && (t.challenger === agentId || t.target === agentId),
                    ),
                  );
                  return (
                    sig.direction === 'VETO' ||
                    sig.direction === 'UNAVAILABLE' ||
                    sig.riskFlags.length > 0 ||
                    hasDebateChallenge ||
                    (dom !== 'NEUTRAL' && sig.direction !== 'NEUTRAL' && sig.direction !== dom)
                  );
                }).map(({ stage, agentId, step }) => {
                  const sig = cycle?.signals[agentId];
                  const isStageActive = activeStage === stage;
                  const isSelected = selectedAgentId === agentId;
                  const effWeights = cycle?.councilIntelligence?.effectiveWeightsPct;
                  const agentWeight =
                    effWeights && agentId in effWeights
                      ? effWeights[agentId as keyof typeof effWeights]
                      : null;
                  const relatedTurns =
                    cycle?.debate?.turns.filter(
                      (t) => t.challenger === agentId || t.target === agentId,
                    ) ?? [];
                  const confPct = Math.max(0, Math.min(100, sig?.confidence ?? 0));
                  const barColor =
                    sig?.direction === 'LONG'
                      ? 'bg-emerald-400'
                      : sig?.direction === 'SHORT' || sig?.direction === 'VETO'
                        ? 'bg-rose-400'
                        : sig?.direction === 'UNAVAILABLE'
                          ? 'bg-amber-400'
                          : 'bg-slate-500';
                  return (
                    <button
                      key={agentId}
                      type="button"
                      onClick={() => onSelectAgent(agentId)}
                      className={`w-full text-left py-2.5 px-2.5 rounded-lg transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-amber-500/12'
                          : isStageActive
                            ? 'bg-white/5'
                            : 'hover:bg-white/4'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-100 whitespace-nowrap truncate">
                          {step} · {sig?.name ?? agentId}
                          {agentWeight !== null && (
                            <span className="ml-1.5 font-mono text-[10px] font-normal text-slate-400 tabular-nums">
                              w{agentWeight}%
                            </span>
                          )}
                        </span>
                        <span
                          className={`font-mono font-semibold tabular-nums whitespace-nowrap shrink-0 ${directionTextColor(
                            sig?.direction ?? 'NEUTRAL',
                          )}`}
                        >
                          {directionLabel(sig?.direction ?? 'NEUTRAL')} · {sig?.confidence ?? 50}%
                        </span>
                      </div>

                      {sig && (
                        <>
                          <div className="mt-1.5 h-0.5 w-full rounded-full bg-white/8 overflow-hidden">
                            <div
                              style={{ width: `${confPct}%` }}
                              className={`h-full ${barColor} transition-all duration-200`}
                            />
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                            {sig.summary}
                          </p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-300">
                            {sig.metrics.map((m, mIdx) => (
                              <span key={m.label}>
                                {mIdx > 0 && <span className="text-slate-600 mr-2">·</span>}
                                <span className="text-slate-500">{m.label}: </span>
                                <span>{m.value}</span>
                              </span>
                            ))}
                          </div>
                          {isSelected &&
                            (sig.evidence.length > 0 ||
                              sig.riskFlags.length > 0 ||
                              relatedTurns.length > 0) && (
                              <div
                                data-testid={`agent-evidence-${agentId}`}
                                className="mt-2 pt-2 border-t border-white/10 space-y-1.5"
                              >
                                {sig.evidence.length > 0 && (
                                  <ul className="space-y-0.5 text-[10px] text-slate-300 list-disc pl-3.5">
                                    {sig.evidence.slice(0, 4).map((ev, eIdx) => (
                                      <li key={eIdx} className="leading-snug">
                                        {ev}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                                {relatedTurns.length > 0 && (
                                  <div className="space-y-1 pt-1 border-t border-white/8 text-[10px]">
                                    <span className="text-slate-400 font-semibold block">
                                      Luận điểm phản biện liên quan:
                                    </span>
                                    {relatedTurns.slice(0, 2).map((t) => (
                                      <div
                                        key={t.id}
                                        className="flex items-start justify-between gap-2 text-slate-300"
                                      >
                                        <span className="leading-snug">{t.title}</span>
                                        <span
                                          className={`font-mono font-semibold shrink-0 tabular-nums ${
                                            t.stance === 'SUPPORT'
                                              ? 'text-emerald-400'
                                              : t.stance === 'VETO_TRIGGER'
                                                ? 'text-rose-400'
                                                : 'text-amber-400'
                                          }`}
                                        >
                                          {t.impactScore >= 0 ? `+${t.impactScore}` : t.impactScore}đ
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {sig.riskFlags.length > 0 && (
                                  <div className="text-[10px] font-mono text-rose-300 pt-0.5">
                                    Cảnh báo: {sig.riskFlags.join(' · ')}
                                  </div>
                                )}
                              </div>
                            )}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <OrderbookAndLedgerTab
              bestBid={bestBid}
              bestAsk={bestAsk}
              orderbookBids={orderbookBids}
              orderbookAsks={orderbookAsks}
              orderbookImbalance={orderbookImbalance}
              orderbookSource={orderbookSource}
              activeExchangeId={config.exchangeId ?? 'binance'}
              liveTrades={liveTrades}
              orders={orders}
              reconciliation={reconciliation}
              isUsingLiveStream={isUsingLiveStream}
              onCancelOrder={onCancelOrder}
            />
          )}
        </div>
      </div>
    </aside>
    </>
  );
}
