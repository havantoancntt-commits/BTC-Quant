import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, CheckCircle2, OctagonAlert, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { evaluateManualOrderPreFlight } from '../engine/multiAgentEngine';
import type {
  Candle,
  ClosedTrade,
  ExchangeId,
  ExecutionMode,
  ExecutionOrderRecord,
  FeedHealthStatus,
  MarketScenario,
  OrderbookLevel,
  PaperReconciliationReport,
  PendingAutoOrder,
  PipelineCycle,
  Position,
  RiskAccountState,
  StrategyConfig,
  TechnicalIndicators,
} from '../engine/types';

interface OrderExecutionDeskProps {
  activePosition: Position | null;
  pendingAutoOrder?: PendingAutoOrder | null;
  cycle: PipelineCycle | null;
  candles: Candle[];
  indicators?: TechnicalIndicators;
  currentPrice: number;
  bestBid?: number | null;
  bestAsk?: number | null;
  equity: number;
  accountState?: RiskAccountState;
  scenario?: MarketScenario;
  slippageRate?: number;
  config: StrategyConfig;
  emergencyStopActive: boolean;
  dataQuality: FeedHealthStatus;
  reconciliation?: PaperReconciliationReport | null;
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
  onCancelPendingAutoOrder?: () => void;
  onClosePosition: (closeRatio: 0.5 | 1) => void;
}

function clampPct(v: number): number {
  return Math.max(0, Math.min(100, v));
}

function formatUsd(val: number, decimals = 2): string {
  return val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function summarizeVetoTag(vetoCodes: string[], fallbackReason: string | null): string {
  const code = vetoCodes[0];
  switch (code) {
    case 'EMERGENCY_STOP':
      return 'Kill Switch đang bật';
    case 'DATA_STALE':
    case 'INVALID_PRICE':
    case 'INVALID_DATA':
    case 'STALE_STREAM':
      return 'Nguồn giá chưa sẵn sàng';
    case 'SPOT_SHORT_UNSUPPORTED':
      return 'Spot 1x: Cấm Short';
    case 'CHOPPY_MARKET':
      return 'VETO: Sideway nhiễu';
    case 'LOW_CONSENSUS':
      return 'VETO: Đồng thuận thấp';
    case 'DEBATE_VETO':
      return 'VETO: Phản biện Hội đồng';
    case 'LOW_NET_RR':
      return 'VETO: R:R chưa đạt chuẩn';
    case 'LIMIT_PRICE_OUT_OF_RANGE':
      return 'Giá Limit lệch >25%';
    case 'INVALID_LIMIT_PRICE':
      return 'Nhập giá Limit > 0';
    case 'DUPLICATE_ORDER_GUARD':
      return 'Chờ giãn cách lệnh';
    case 'CONSECUTIVE_LOSS_COOLDOWN':
      return 'Đang nghỉ sau chuỗi thua';
    case 'DAILY_LOSS_LIMIT':
    case 'WEEKLY_LOSS_LIMIT':
    case 'MAX_DRAWDOWN_BREAKER':
      return 'Vượt giới hạn lỗ rủi ro';
    case 'INSUFFICIENT_MARGIN':
    case 'INSUFFICIENT_EQUITY':
      return 'Không đủ ký quỹ';
    default:
      return fallbackReason ? 'Risk Guardian: Chặn VETO' : 'Chờ đủ điều kiện';
  }
}

export function OrderExecutionDesk({
  activePosition,
  pendingAutoOrder = null,
  cycle,
  candles,
  indicators,
  currentPrice,
  bestBid = null,
  bestAsk = null,
  equity,
  accountState,
  scenario = 'auto_live',
  slippageRate = 0,
  config,
  emergencyStopActive,
  dataQuality,
  reconciliation,
  manualRejectionReason,
  liveTradingAllowedByEnv = false,
  canUseFutures = true,
  onSwitchToFutures,
  onSelectExecutionMode,
  onDismissRejection,
  onToggleEmergencyStop,
  onOpenOrder,
  onCancelPendingAutoOrder,
  onClosePosition,
}: OrderExecutionDeskProps) {
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [limitPriceInput, setLimitPriceInput] = useState<string>('');
  const [submittingSide, setSubmittingSide] = useState<'LONG' | 'SHORT' | null>(null);

  const parsedLimitNumber =
    orderType === 'LIMIT' && limitPriceInput.trim() !== '' ? Number(limitPriceInput) : undefined;
  const isLimitInputValid =
    orderType === 'MARKET' ||
    (parsedLimitNumber !== undefined && Number.isFinite(parsedLimitNumber) && parsedLimitNumber > 0);

  const preFlight = useMemo(() => {
    if (activePosition || candles.length === 0) return null;
    const bid = bestBid ?? null;
    const ask = bestAsk ?? null;
    const spreadBps =
      bid !== null && ask !== null && bid > 0 && ask >= bid
        ? ((ask - bid) / ((bid + ask) / 2)) * 10000
        : 1.5;
    return evaluateManualOrderPreFlight({
      candles,
      indicators,
      fundingRate: indicators?.fundingRate ?? null,
      equity,
      config,
      orderType,
      limitPrice: orderType === 'LIMIT' ? parsedLimitNumber : undefined,
      scenarioHint: scenario,
      spreadBps,
      accountState,
      dataQuality,
      hasActivePosition: false,
      slippageRate,
      pendingOrdersMarginUsd: reconciliation?.pendingOrdersMarginUsd ?? 0,
    });
  }, [
    activePosition,
    candles,
    indicators,
    bestBid,
    bestAsk,
    equity,
    config,
    orderType,
    parsedLimitNumber,
    scenario,
    accountState,
    dataQuality,
    slippageRate,
    reconciliation?.pendingOrdersMarginUsd,
  ]);

  if (activePosition) {
    const totalPnl = activePosition.unrealizedPnl + activePosition.realizedPartialPnl;
    const isProfit = totalPnl >= 0;
    const livePrice = activePosition.currentPrice || currentPrice;

    const isLong = activePosition.side === 'LONG';
    const minRef = isLong ? activePosition.initialStopLoss : activePosition.takeProfit2;
    const maxRef = isLong ? activePosition.takeProfit2 : activePosition.initialStopLoss;
    const span = Math.max(1, maxRef - minRef);

    const toPct = (price: number) => {
      const raw = isLong
        ? ((price - activePosition.initialStopLoss) / span) * 100
        : ((activePosition.initialStopLoss - price) / span) * 100;
      return clampPct(raw);
    };

    const entryPct = toPct(activePosition.entryPrice);
    const tp1Pct = toPct(activePosition.takeProfit1);
    const currentPct = toPct(livePrice);
    const currentSlPct = toPct(activePosition.stopLoss);

    return (
      <section
        aria-label="Quản trị lệnh đang mở"
        data-testid="active-order-desk"
        className="pt-3 border-t border-white/10 space-y-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              {isLong ? (
                <ArrowUpRight className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              ) : (
                <ArrowDownRight className="w-4 h-4 text-rose-400" aria-hidden="true" />
              )}
              <span className={isLong ? 'text-emerald-400' : 'text-rose-400'}>
                {isLong ? 'LỆNH MUA · LONG' : 'LỆNH BÁN · SHORT'}
              </span>
              <span className="text-slate-400 font-mono text-[10px]">
                {activePosition.executionMode} ·{' '}
                {activePosition.venue === 'BINANCE_FUTURES'
                  ? `FUTURES ${activePosition.leverageUsed ?? (activePosition.marginUsedUsd > 0 ? Math.max(1, Number((activePosition.notionalUsd / activePosition.marginUsedUsd).toFixed(1))) : config.maxLeverage)}x`
                  : 'SPOT 1x'}
              </span>
            </div>
            <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
              {activePosition.id} · Còn {activePosition.remainingBtc} / {activePosition.sizeBtc} BTC · $
              {formatUsd(activePosition.notionalUsd, 0)}
            </p>
          </div>

          <div className="text-right font-mono tabular-nums">
            <span
              data-testid="active-order-pnl"
              className={`text-sm font-bold block ${
                isProfit ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {isProfit ? '+' : ''}${formatUsd(totalPnl)}
            </span>
            <span
              className={`text-[11px] ${
                isProfit ? 'text-emerald-400/80' : 'text-rose-400/80'
              }`}
            >
              {activePosition.unrealizedPnlPct >= 0 ? '+' : ''}
              {activePosition.unrealizedPnlPct.toFixed(2)}%
            </span>
          </div>
        </div>

        {/* Institutional Risk-to-Reward Price Ladder */}
        <div className="space-y-1">
          <div className="relative h-2 w-full rounded-full bg-slate-800/90 overflow-visible">
            <div
              className="absolute top-0 bottom-0 bg-rose-500/35 rounded-l-full"
              style={{
                left: `${Math.min(currentSlPct, entryPct)}%`,
                width: `${Math.max(1, Math.abs(entryPct - currentSlPct))}%`,
              }}
            />
            <div
              className="absolute top-0 bottom-0 bg-emerald-500/30 rounded-r-full"
              style={{
                left: `${entryPct}%`,
                width: `${Math.max(1, 100 - entryPct)}%`,
              }}
            />
            <span
              className="absolute -top-0.5 w-0.5 h-3 bg-amber-400"
              style={{ left: `${entryPct}%` }}
              title={`Entry $${formatUsd(activePosition.entryPrice)}`}
            />
            <span
              className="absolute -top-0.5 w-0.5 h-3 bg-sky-400"
              style={{ left: `${tp1Pct}%` }}
              title={`TP1 $${formatUsd(activePosition.takeProfit1)}`}
            />
            <span
              className="absolute -top-1 w-2.5 h-4 -ml-1 rounded-sm bg-white border border-slate-950 shadow"
              style={{ left: `${currentPct}%` }}
              title={`Giá hiện tại $${formatUsd(livePrice)}`}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500">
            <span>SL</span>
            <span className="text-amber-400/90">Vào</span>
            <span className="text-sky-400/90">TP1 (50%)</span>
            <span className="text-emerald-400/90">TP2</span>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
          <div>
            <span className="text-slate-500 block font-sans">Giá vào</span>
            <span className="text-slate-100">${formatUsd(activePosition.entryPrice, 0)}</span>
          </div>
          <div>
            <span className="text-slate-500 block font-sans">
              Cắt lỗ {activePosition.tp1Hit ? '(BE)' : ''}
            </span>
            <span className={activePosition.tp1Hit ? 'text-amber-300' : 'text-rose-400'}>
              ${formatUsd(activePosition.stopLoss, 0)}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block font-sans">TP1</span>
            <span className={activePosition.tp1Hit ? 'text-slate-500 line-through' : 'text-sky-400'}>
              ${formatUsd(activePosition.takeProfit1, 0)}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block font-sans">TP2</span>
            <span className="text-emerald-400">${formatUsd(activePosition.takeProfit2, 0)}</span>
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
          <span>
            Ký quỹ: <strong className="text-slate-200">${formatUsd(activePosition.marginUsedUsd, 0)}</strong>
          </span>
          <span>
            Thanh lý:{' '}
            <strong className={activePosition.liquidationPrice ? 'text-amber-300' : 'text-slate-400'}>
              {activePosition.liquidationPrice
                ? `$${formatUsd(activePosition.liquidationPrice, 0)}`
                : 'Spot 1x (No Liq)'}
            </strong>
          </span>
        </div>

        {/* Live End-to-End Automated A-Z Trade Management Strip */}
        <div
          data-testid="active-az-lifecycle"
          className="grid grid-cols-4 gap-1 text-[10px] font-mono bg-[#070B12] border border-white/8 rounded-lg px-2 py-1.5 text-center"
        >
          <span className="text-emerald-400">1. Khớp OK</span>
          <span className="text-emerald-400">2. SL/TP On</span>
          <span className={activePosition.tp1Hit ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
            {activePosition.tp1Hit ? '3. TP1+BE ✓' : '3. Chờ TP1'}
          </span>
          <span className={activePosition.tp1Hit ? 'text-sky-300 font-semibold' : 'text-slate-500'}>
            {activePosition.tp1Hit && config.enableTrailingStopAfterTp1 !== false
              ? '4. Trail ATR'
              : '4. Chờ TP2'}
          </span>
        </div>

        <div className="flex items-center gap-2 pt-0.5">
          {!activePosition.tp1Hit && (
            <button
              type="button"
              onClick={() => onClosePosition(0.5)}
              className="flex-1 min-h-[42px] py-2 px-2.5 text-xs font-medium rounded-lg bg-sky-500/14 text-sky-300 border border-sky-400/30 hover:bg-sky-500/24 transition-colors cursor-pointer whitespace-nowrap"
            >
              Chốt 50% (Dời BE)
            </button>
          )}
          <button
            type="button"
            onClick={() => onClosePosition(1)}
            data-testid="close-position-btn"
            className="flex-1 min-h-[42px] py-2 px-2.5 text-xs font-medium rounded-lg bg-white/8 text-slate-100 border border-white/15 hover:bg-white/16 transition-colors flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5 text-slate-300" aria-hidden="true" />
            <span>Đóng lệnh ngay</span>
          </button>
        </div>
      </section>
    );
  }

  const risk = cycle?.risk;
  const isVetoed = cycle?.actionTaken === 'VETO_SKIP';
  const sizingLabel =
    config.sizingMethod === 'ADAPTIVE_QUANT'
      ? 'Adaptive Quant'
      : config.sizingMethod === 'FIXED_FRACTIONAL'
        ? 'Fixed Fractional'
        : 'Half-Kelly';
  const activeExLabel = (config.exchangeId ?? 'binance').toUpperCase();
  const isSpotVenue = config.marketVenue === 'BINANCE_SPOT';

  const longPreview = preFlight?.long;
  const shortPreview = preFlight?.short;
  const displayPreview =
    longPreview && (longPreview.approved || !shortPreview?.approved) ? longPreview : shortPreview;
  const smartAssignedLev =
    displayPreview?.assignedLeverage ??
    risk?.assignedLeverage ??
    displayPreview?.effectiveLeverage ??
    risk?.effectiveLeverage ??
    1;
  const volScale = displayPreview?.volatilityScale ?? risk?.volatilityScale ?? 1;
  const ddThrottle = displayPreview?.drawdownThrottle ?? risk?.drawdownThrottle ?? 1;
  const convScale = displayPreview?.convictionScale ?? risk?.convictionScale ?? 1;
  const liqBuffer = displayPreview?.liquidationBufferPct ?? risk?.liquidationBufferPct ?? null;

  const effectiveEntryDisplay =
    orderType === 'LIMIT' && isLimitInputValid && parsedLimitNumber
      ? parsedLimitNumber
      : currentPrice;
  const availableUsd = reconciliation?.availableBalanceUsd ?? equity;

  const limitPresets: Array<{ id: string; label: string; price: number }> = [];
  if (currentPrice > 0) {
    const rawBid = bestBid !== null && bestBid < currentPrice ? bestBid : currentPrice * 0.9995;
    const bidPx = Math.max(1, Math.min(Math.floor(rawBid), Math.floor(currentPrice) - 1));
    const rawAsk = bestAsk !== null && bestAsk > currentPrice ? bestAsk : currentPrice * 1.0005;
    const askPx = Math.max(bidPx + 1, Math.ceil(rawAsk));
    limitPresets.push({ id: 'bid', label: `Bid $${formatUsd(bidPx, 0)}`, price: bidPx });
    if (Math.abs(askPx - bidPx) >= 2) {
      limitPresets.push({ id: 'ask', label: `Ask $${formatUsd(askPx, 0)}`, price: askPx });
    }
    if (indicators?.dataValid && Number.isFinite(indicators.ema21) && indicators.ema21 > 0) {
      const emaPx = Math.round(indicators.ema21);
      if (Math.abs(emaPx - bidPx) >= 5) {
        limitPresets.push({ id: 'ema21', label: `EMA21 $${formatUsd(emaPx, 0)}`, price: emaPx });
      }
    }
    if (
      indicators?.dataValid &&
      indicators.srLevels.nearestSupport > 0 &&
      indicators.srLevels.nearestSupport < currentPrice * 0.999
    ) {
      const supPx = Math.round(indicators.srLevels.nearestSupport);
      limitPresets.push({ id: 'sup', label: `Hỗ trợ $${formatUsd(supPx, 0)}`, price: supPx });
    }
    if (
      !isSpotVenue &&
      indicators?.dataValid &&
      indicators.srLevels.nearestResistance > currentPrice * 1.001
    ) {
      const resPx = Math.round(indicators.srLevels.nearestResistance);
      limitPresets.push({ id: 'res', label: `Kháng cự $${formatUsd(resPx, 0)}`, price: resPx });
    }
  }

  const handleManualSubmit = async (side: 'LONG' | 'SHORT') => {
    if (submittingSide !== null) return;
    setSubmittingSide(side);
    try {
      await onOpenOrder(side, {
        orderType,
        limitPrice: orderType === 'LIMIT' ? Number(limitPriceInput) : undefined,
      });
    } finally {
      setSubmittingSide(null);
    }
  };

  return (
    <section
      aria-label="Bảng đặt lệnh Mua Bán BTC"
      data-testid="standby-order-desk"
      className="pt-3 border-t border-white/10 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between text-xs gap-x-2 gap-y-1">
        <span className="font-semibold text-slate-200">
          {sizingLabel} · {activeExLabel} ·{' '}
          {isSpotVenue
            ? 'SPOT 1x'
            : (config.dynamicLeverageEnabled ?? true)
              ? `FUTURES ${smartAssignedLev}x/${config.maxLeverage}x`
              : `FUTURES ${config.maxLeverage}x`}{' '}
          ·{' '}
          {config.executionMode === 'LIVE' && !liveTradingAllowedByEnv
            ? 'LIVE_LOCKED'
            : config.executionMode}
        </span>
        {(displayPreview || risk) && (
          <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
            {displayPreview?.positionSizeBtc ?? risk?.positionSizeBtc ?? 0} BTC · Net 1:
            {displayPreview?.netRewardRiskRatio ?? risk?.netRewardRiskRatio ?? 0}
          </span>
        )}
      </div>

      {onSelectExecutionMode && (
        <div
          role="group"
          aria-label="Chọn chế độ giao dịch Mô phỏng hoặc Thật"
          className="grid grid-cols-4 gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10"
        >
          {(
            [
              { id: 'PAPER', label: 'Paper Thật' },
              { id: 'SIMULATION', label: 'Mô phỏng' },
              { id: 'TESTNET', label: 'Testnet' },
              { id: 'LIVE', label: 'LIVE' },
            ] as Array<{ id: ExecutionMode; label: string }>
          ).map((m) => {
            const active = config.executionMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                data-testid={`desk-mode-${m.id}`}
                onClick={() => onSelectExecutionMode(m.id)}
                className={`min-h-[34px] py-1 px-1.5 rounded text-[10px] font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? m.id === 'LIVE'
                      ? 'bg-rose-500 text-white'
                      : m.id === 'PAPER'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Explicit Manual Rejection Alert */}
      {manualRejectionReason && (
        <div
          role="alert"
          data-testid="manual-order-rejection"
          className="p-2.5 rounded-lg bg-rose-500/12 border border-rose-500/35 text-[11px] text-rose-200 flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" aria-hidden="true" />
            <div className="space-y-1.5">
              <strong className="block font-semibold text-rose-300">RISK BLOCKED — Lệnh bị từ chối</strong>
              <span className="block leading-snug">{manualRejectionReason}</span>
              {manualRejectionReason.includes('Spot 1x') && canUseFutures && onSwitchToFutures && (
                <button
                  type="button"
                  onClick={onSwitchToFutures}
                  data-testid="switch-futures-shortcut"
                  className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  Chuyển sang Futures (Bật SHORT)
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissRejection}
            aria-label="Đóng thông báo từ chối"
            className="p-1 text-rose-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {emergencyStopActive && (
        <div
          data-testid="kill-switch-banner"
          className="p-2 rounded-lg bg-rose-500/15 border border-rose-500/40 text-[11px] text-rose-200 flex items-center justify-between gap-2"
        >
          <span className="font-semibold">KILL SWITCH ĐANG BẬT — Đã khóa mở lệnh mới</span>
          <button
            type="button"
            onClick={onToggleEmergencyStop}
            className="min-h-[32px] px-2.5 py-1 rounded bg-rose-500 text-white text-[10px] font-semibold cursor-pointer whitespace-nowrap"
          >
            Gỡ khóa
          </button>
        </div>
      )}

      {isVetoed && cycle?.actionNote && !manualRejectionReason && (
        <div className="flex items-start gap-2 text-[11px] text-amber-300 leading-snug">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
          <span>{cycle.actionNote}</span>
        </div>
      )}

      {dataQuality !== 'HEALTHY' && (
        <div className="text-[11px] text-amber-300 font-mono">
          Cảnh báo nguồn giá: {dataQuality} — Risk Guardian sẽ chặn mở lệnh nếu dữ liệu quá hạn.
        </div>
      )}

      {/* Smart Automated Order Entry Radar + Resting Pullback Maker Card */}
      {cycle?.autoEntryPlan && (
        <div
          data-testid="auto-entry-radar"
          className="p-2.5 rounded-lg bg-[#070B12] border border-white/10 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-slate-200">
              Radar Vào Lệnh Tự Động
            </span>
            <span
              data-testid="auto-entry-status-badge"
              className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded border whitespace-nowrap ${
                pendingAutoOrder || cycle.autoEntryPlan.status === 'STAGE_PULLBACK_LIMIT'
                  ? 'bg-sky-500/15 border-sky-400/45 text-sky-300'
                  : cycle.autoEntryPlan.status === 'EXECUTE_MARKET'
                    ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                    : cycle.autoEntryPlan.status === 'BLOCKED'
                      ? 'bg-rose-500/15 border-rose-400/45 text-rose-300'
                      : 'bg-white/6 border-white/15 text-slate-300'
              }`}
            >
              {pendingAutoOrder
                ? `CHỜ MAKER ${pendingAutoOrder.side}`
                : cycle.autoEntryPlan.status === 'EXECUTE_MARKET'
                  ? `KHỚP ${cycle.autoEntryPlan.side}`
                  : cycle.autoEntryPlan.status === 'STAGE_PULLBACK_LIMIT'
                    ? `SĂN LIMIT ${cycle.autoEntryPlan.side}`
                    : cycle.autoEntryPlan.status === 'BLOCKED'
                      ? 'RISK BLOCK'
                      : 'ĐANG SĂN ĐIỂM'}
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1 text-[9px] font-mono">
            {cycle.autoEntryPlan.checklist.map((item) => (
              <div
                key={item.id}
                title={`${item.label}: ${item.detail}`}
                className={`px-1 py-1 rounded border text-center truncate ${
                  item.passed
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-slate-900/80 border-white/10 text-slate-400'
                }`}
              >
                <span className="inline-flex items-center gap-0.5">
                  {item.passed && <CheckCircle2 className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />}
                  <span>
                    {item.id === 'data'
                      ? 'Data'
                      : item.id === 'regime'
                        ? 'Pha'
                        : item.id === 'grade'
                          ? `≥${cycle.autoEntryPlan?.minRequiredGrade ?? 'B'}`
                          : item.id === 'zone'
                            ? 'Vùng'
                            : 'Risk'}
                  </span>
                </span>
              </div>
            ))}
          </div>

          <p className="text-[10px] text-slate-400 leading-snug">
            {cycle.autoEntryPlan.reason}
          </p>

          {pendingAutoOrder && (
            <div
              data-testid="auto-pending-limit-card"
              className="p-2 rounded-md bg-sky-500/10 border border-sky-400/35 space-y-1.5 text-[10px] font-mono tabular-nums"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sky-300 font-semibold">
                  Pullback Maker {pendingAutoOrder.side} {pendingAutoOrder.sizeBtc} BTC @ $
                  {formatUsd(pendingAutoOrder.limitPrice, 0)}
                </span>
                <span className="text-emerald-300">
                  -{pendingAutoOrder.pullbackDiscountBps.toFixed(0)} bps · Phí 0.02%
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-slate-300">
                <span>
                  SL ${formatUsd(pendingAutoOrder.stopLoss, 0)} · TP2 $
                  {formatUsd(pendingAutoOrder.takeProfit2, 0)} · TTL {pendingAutoOrder.barsRemaining}/
                  {pendingAutoOrder.expiresAfterBars} nến
                </span>
                {onCancelPendingAutoOrder && (
                  <button
                    type="button"
                    data-testid="cancel-pending-auto-btn"
                    onClick={onCancelPendingAutoOrder}
                    className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 font-sans font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Hủy chờ Limit
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Dynamic Pre-Trade Price, Sizing & Margin Overview */}
      {(displayPreview || risk) && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums text-slate-300 bg-[#070B12]/80 border border-white/8 rounded-lg px-2.5 py-2">
            <div>
              <span className="text-slate-500 block font-sans">
                {orderType === 'LIMIT' ? 'Giá đặt (LMT)' : 'Giá khớp (MKT)'}
              </span>
              <span className="text-slate-100 font-semibold">
                {isLimitInputValid ? `$${formatUsd(effectiveEntryDisplay, 0)}` : '---'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block font-sans">Cỡ rủi ro · Đòn bẩy</span>
              <span className="text-amber-300">
                {displayPreview?.effectiveRiskPct ?? risk?.effectiveRiskPct}% · {smartAssignedLev}x
              </span>
            </div>
            <div>
              <span className="text-slate-500 block font-sans">Khả dụng</span>
              <span className="text-slate-200">${formatUsd(availableUsd, 0)}</span>
            </div>
          </div>

          <div
            data-testid="smart-sizing-diagnostics"
            className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] font-mono tabular-nums text-slate-400 px-1"
          >
            <span>
              Vol ×{volScale.toFixed(2)} · ER ×{convScale.toFixed(2)} · DD ×{ddThrottle.toFixed(2)}
            </span>
            <span
              className={
                isSpotVenue
                  ? 'text-slate-400'
                  : liqBuffer !== null && liqBuffer >= 20
                    ? 'text-emerald-400'
                    : 'text-amber-300'
              }
            >
              {isSpotVenue
                ? 'Spot 1x (No Liq)'
                : liqBuffer !== null
                  ? `Đệm Thanh lý +${liqBuffer.toFixed(1)}%`
                  : 'Đệm Thanh lý --'}
            </span>
          </div>
        </div>
      )}

      {/* Smart Order Type Toggle: MARKET vs LIMIT + Smart Price Presets */}
      <div className="space-y-2">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <div
            role="group"
            aria-label="Chọn loại lệnh Market hoặc Limit"
            className="grid grid-cols-2 gap-1 bg-[#070B12] p-1 rounded-lg border border-white/12 shrink-0"
          >
            {(['MARKET', 'LIMIT'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setOrderType(t);
                  if (t === 'LIMIT' && !limitPriceInput && currentPrice > 0) {
                    const rawBid = bestBid !== null && bestBid < currentPrice ? bestBid : currentPrice * 0.9995;
                    const defaultMakerBid = Math.max(1, Math.min(Math.floor(rawBid), Math.floor(currentPrice) - 1));
                    setLimitPriceInput(String(defaultMakerBid));
                  }
                }}
                data-testid={`order-type-${t.toLowerCase()}`}
                className={`min-h-[38px] px-3 py-1.5 text-[11px] font-mono font-semibold rounded-md transition-colors cursor-pointer ${
                  orderType === t
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {orderType === 'LIMIT' ? (
            <div className="flex-1 min-w-[140px] relative flex items-center">
              <input
                type="number"
                inputMode="decimal"
                step="10"
                min="1"
                aria-label="Giá Limit (USDT)"
                data-testid="limit-price-input"
                placeholder={String(Math.round(currentPrice))}
                value={limitPriceInput}
                onChange={(e) => setLimitPriceInput(e.target.value)}
                className={`w-full min-h-[46px] bg-[#070B12] border rounded-lg pl-2.5 pr-8 py-2 text-xs font-mono tabular-nums text-slate-100 focus:outline-none ${
                  isLimitInputValid
                    ? 'border-white/15 focus:border-amber-400'
                    : 'border-rose-500/60 focus:border-rose-400'
                }`}
              />
              {currentPrice > 0 && (
                <button
                  type="button"
                  onClick={() => setLimitPriceInput(String(Math.round(currentPrice)))}
                  aria-label="Đặt giá Limit về giá thị trường"
                  title="Đặt về giá hiện tại"
                  className="absolute right-1.5 p-1.5 text-slate-400 hover:text-amber-300 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
            <span className="text-[11px] font-mono text-slate-400 leading-snug">
              Khớp ngay thị trường · Phí Taker 0.04%
            </span>
          )}
        </div>

        {/* Smart Limit Price Chips + Live Maker/Marketable Diagnostics */}
        {orderType === 'LIMIT' && (
          <div className="space-y-1.5">
            {limitPresets.length > 0 && (
              <div
                data-testid="limit-smart-presets"
                className="flex flex-wrap items-center gap-1.5"
              >
                {limitPresets.map((preset) => {
                  const isActivePreset = Number(limitPriceInput) === preset.price;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`limit-preset-${preset.id}`}
                      onClick={() => setLimitPriceInput(String(preset.price))}
                      className={`min-h-[34px] px-2 py-1 rounded-md border text-[10px] font-mono tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                        isActivePreset
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 font-semibold'
                          : 'bg-[#070B12] border-white/12 text-slate-300 hover:border-amber-400/40 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            )}

            {!isLimitInputValid ? (
              <p data-testid="limit-price-error" className="text-[11px] font-mono text-rose-400">
                Giá Limit không hợp lệ — vui lòng nhập giá lớn hơn 0 USDT.
              </p>
            ) : (
              longPreview && (
                <div
                  data-testid="limit-execution-preview"
                  className="text-[10px] font-mono tabular-nums text-slate-400 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5"
                >
                  <span className={longPreview.isRestingMaker ? 'text-emerald-300' : 'text-amber-300'}>
                    Mua Limit:{' '}
                    {longPreview.isRestingMaker
                      ? `Treo Maker (0.02% · chờ ≤ $${formatUsd(longPreview.entryPrice, 0)})`
                      : `Marketable (khớp ngay Taker 0.04%)`}
                  </span>
                  <span>
                    SL ${formatUsd(longPreview.stopLoss, 0)} · TP2 ${formatUsd(longPreview.takeProfit2, 0)}
                  </span>
                </div>
              )
            )}
          </div>
        )}
      </div>

      {/* Side-by-Side Risk Pre-Flight Strip */}
      {preFlight && (
        <div
          data-testid="preflight-side-status"
          className="grid grid-cols-2 gap-2 text-[10px] font-mono tabular-nums"
        >
          <div
            className={`px-2 py-1.5 rounded-md border ${
              longPreview?.approved
                ? 'bg-emerald-500/8 border-emerald-500/25 text-emerald-300'
                : 'bg-[#070B12] border-white/10 text-slate-400'
            }`}
          >
            {longPreview?.approved ? (
              <span>
                MUA Sẵn sàng · SL ${formatUsd(longPreview.stopLoss, 0)} · Phí $
                {longPreview.estEntryFeeUsd.toFixed(1)}
              </span>
            ) : (
              <span>{summarizeVetoTag(longPreview?.vetoCodes ?? [], longPreview?.vetoReason ?? null)}</span>
            )}
          </div>
          <div
            className={`px-2 py-1.5 rounded-md border flex items-center justify-between gap-1 ${
              shortPreview?.approved
                ? 'bg-rose-500/8 border-rose-500/25 text-rose-300'
                : 'bg-[#070B12] border-white/10 text-slate-400'
            }`}
          >
            {shortPreview?.approved ? (
              <span>
                BÁN Sẵn sàng · SL ${formatUsd(shortPreview.stopLoss, 0)} · Phí $
                {shortPreview.estEntryFeeUsd.toFixed(1)}
              </span>
            ) : (
              <>
                <span className="leading-tight">
                  {summarizeVetoTag(shortPreview?.vetoCodes ?? [], shortPreview?.vetoReason ?? null)}
                </span>
                {shortPreview?.spotShortBlocked && canUseFutures && onSwitchToFutures && (
                  <button
                    type="button"
                    data-testid="preflight-switch-futures"
                    onClick={onSwitchToFutures}
                    className="text-amber-300 hover:text-amber-200 underline shrink-0 cursor-pointer font-semibold"
                  >
                    Futures
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Primary Buy / Sell Action Buttons (>= 48px Android Touch Target) */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={submittingSide !== null}
          onClick={() => void handleManualSubmit('LONG')}
          data-testid="manual-buy-btn"
          title={longPreview?.vetoReason ?? 'Gửi lệnh Mua (LONG) qua kiểm duyệt Risk Guardian'}
          className={`min-h-[48px] py-2 px-3 rounded-lg text-xs font-semibold flex flex-col items-center justify-center transition-colors cursor-pointer disabled:opacity-60 ${
            longPreview?.approved !== false
              ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-sm'
              : 'bg-emerald-500/14 hover:bg-emerald-500/22 border border-emerald-500/40 text-emerald-200'
          }`}
        >
          <span className="flex items-center gap-1 whitespace-nowrap">
            <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {submittingSide === 'LONG'
                ? 'Đang gửi...'
                : orderType === 'LIMIT'
                  ? 'Limit Mua'
                  : 'Đặt Lệnh Mua'}
            </span>
          </span>
          {longPreview && (
            <span
              className={`text-[10px] font-mono tabular-nums leading-tight mt-0.5 ${
                longPreview.approved ? 'text-slate-900/80' : 'text-emerald-300/80'
              }`}
            >
              {longPreview.approved
                ? `${longPreview.positionSizeBtc} BTC · R:R 1:${longPreview.netRewardRiskRatio}`
                : 'Guard: Chặn VETO'}
            </span>
          )}
        </button>

        <button
          type="button"
          disabled={submittingSide !== null}
          onClick={() => void handleManualSubmit('SHORT')}
          data-testid="manual-sell-btn"
          title={shortPreview?.vetoReason ?? 'Gửi lệnh Bán (SHORT) qua kiểm duyệt Risk Guardian'}
          className={`min-h-[48px] py-2 px-3 rounded-lg text-xs font-semibold flex flex-col items-center justify-center transition-colors cursor-pointer disabled:opacity-60 ${
            shortPreview?.approved && !shortPreview.spotShortBlocked
              ? 'bg-rose-500 hover:bg-rose-400 text-white shadow-sm'
              : 'bg-rose-500/14 hover:bg-rose-500/22 border border-rose-500/40 text-rose-200'
          }`}
        >
          <span className="flex items-center gap-1 whitespace-nowrap">
            <ArrowDownRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {submittingSide === 'SHORT'
                ? 'Đang gửi...'
                : orderType === 'LIMIT'
                  ? 'Limit Bán'
                  : 'Đặt Lệnh Bán'}
            </span>
          </span>
          {shortPreview && (
            <span
              className={`text-[10px] font-mono tabular-nums leading-tight mt-0.5 ${
                shortPreview.approved ? 'text-white/85' : 'text-rose-300/85'
              }`}
            >
              {shortPreview.spotShortBlocked
                ? 'Spot 1x (Cần Futures)'
                : shortPreview.approved
                  ? `${shortPreview.positionSizeBtc} BTC · R:R 1:${shortPreview.netRewardRiskRatio}`
                  : 'Guard: Chặn VETO'}
            </span>
          )}
        </button>
      </div>

      <button
        type="button"
        onClick={onToggleEmergencyStop}
        data-testid="kill-switch-btn"
        className={`w-full min-h-[40px] py-1.5 px-3 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
          emergencyStopActive
            ? 'bg-rose-600 text-white border-rose-400'
            : 'bg-[#070B12] text-rose-300 border-rose-500/30 hover:border-rose-400'
        }`}
      >
        <OctagonAlert className="w-3.5 h-3.5" aria-hidden="true" />
        <span>
          {emergencyStopActive ? 'Đang kích hoạt Emergency Kill Switch' : 'Emergency Stop / Kill Switch'}
        </span>
      </button>
    </section>
  );
}

interface OrderbookAndLedgerTabProps {
  bestBid: number | null;
  bestAsk: number | null;
  orderbookBids: OrderbookLevel[];
  orderbookAsks: OrderbookLevel[];
  orderbookImbalance: number;
  orderbookSource?: 'EXCHANGE_DEPTH' | 'UNAVAILABLE';
  activeExchangeId?: ExchangeId;
  liveTrades: ClosedTrade[];
  orders: ExecutionOrderRecord[];
  reconciliation?: PaperReconciliationReport | null;
  isUsingLiveStream: boolean;
  onCancelOrder?: (clientOrderId: string) => void;
}

export function OrderbookAndLedgerTab({
  bestBid,
  bestAsk,
  orderbookBids,
  orderbookAsks,
  orderbookImbalance,
  orderbookSource = 'UNAVAILABLE',
  activeExchangeId = 'binance',
  liveTrades,
  orders,
  reconciliation,
  isUsingLiveStream,
  onCancelOrder,
}: OrderbookAndLedgerTabProps) {
  const sortedAsks = orderbookAsks.slice(0, 5).reverse();
  const topBids = orderbookBids.slice(0, 5);

  const maxDepthTotal = Math.max(
    0.001,
    ...sortedAsks.map((a) => a.total),
    ...topBids.map((b) => b.total),
  );

  const spreadUsd =
    bestBid !== null && bestAsk !== null ? Math.max(0, bestAsk - bestBid) : 0;
  const midPrice =
    bestBid !== null && bestAsk !== null && bestBid > 0 ? (bestAsk + bestBid) / 2 : 0;
  const spreadBps = midPrice > 0 ? (spreadUsd / midPrice) * 10000 : 0;

  const bidPressurePct = Math.round(clampPct(((orderbookImbalance + 1) / 2) * 100));
  const askPressurePct = 100 - bidPressurePct;

  return (
    <div className="space-y-4">
      {/* Real-Time Top-5 Orderbook Depth Ladder */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">
            Sổ Lệnh Thực tế (Top 5 Bid / Ask)
          </span>
          <span className="font-mono text-[11px] tabular-nums text-slate-400">
            {isUsingLiveStream && orderbookSource === 'EXCHANGE_DEPTH'
              ? `${activeExchangeId.toUpperCase()} Depth`
              : orderbookSource === 'UNAVAILABLE'
                ? 'UNAVAILABLE'
                : 'Mô phỏng'}
          </span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
            <span className="text-emerald-400">Bid {bidPressurePct}%</span>
            <span className="text-rose-400">Ask {askPressurePct}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-rose-500/40 overflow-hidden flex">
            <div
              className="h-full bg-emerald-400 transition-all duration-300"
              style={{ width: `${bidPressurePct}%` }}
            />
          </div>
        </div>

        {sortedAsks.length > 0 || topBids.length > 0 ? (
          <div
            data-testid="orderbook-depth-ladder"
            className="text-[11px] font-mono tabular-nums space-y-0.5"
          >
            <div className="grid grid-cols-3 text-[10px] text-slate-500 pb-1 font-sans">
              <span>Giá (USDT)</span>
              <span className="text-right">KL (BTC)</span>
              <span className="text-right">Tích lũy</span>
            </div>

            {sortedAsks.map((ask) => {
              const barPct = clampPct((ask.total / maxDepthTotal) * 100);
              return (
                <div
                  key={`ask-${ask.price}`}
                  className="relative grid grid-cols-3 py-0.5 px-1.5 rounded overflow-hidden"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-rose-500/16 pointer-events-none"
                    style={{ width: `${barPct}%` }}
                  />
                  <span className="relative text-rose-400">${formatUsd(ask.price)}</span>
                  <span className="relative text-right text-slate-200">
                    {ask.qty.toFixed(4)}
                  </span>
                  <span className="relative text-right text-slate-400">
                    {ask.total.toFixed(3)}
                  </span>
                </div>
              );
            })}

            <div className="py-1 px-1.5 my-0.5 border-y border-white/10 flex items-center justify-between text-[10px] text-slate-400">
              <span>Spread thị trường</span>
              <span className="text-slate-200">
                ${spreadUsd.toFixed(2)} ({spreadBps.toFixed(1)} bps)
              </span>
            </div>

            {topBids.map((bid) => {
              const barPct = clampPct((bid.total / maxDepthTotal) * 100);
              return (
                <div
                  key={`bid-${bid.price}`}
                  className="relative grid grid-cols-3 py-0.5 px-1.5 rounded overflow-hidden"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-emerald-500/16 pointer-events-none"
                    style={{ width: `${barPct}%` }}
                  />
                  <span className="relative text-emerald-400">${formatUsd(bid.price)}</span>
                  <span className="relative text-right text-slate-200">
                    {bid.qty.toFixed(4)}
                  </span>
                  <span className="relative text-right text-slate-400">
                    {bid.total.toFixed(3)}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-slate-400 py-2">
            Đang đồng bộ thanh khoản Bid/Ask...
          </p>
        )}
      </div>

      {/* Paper & Exchange Balance Reconciliation Summary */}
      {reconciliation && (
        <div
          data-testid="paper-reconciliation-box"
          className="pt-3 border-t border-white/10 space-y-1.5 text-[11px] font-mono tabular-nums"
        >
          <div className="flex items-center justify-between text-xs font-sans">
            <span className="font-semibold text-slate-200">Đối soát Số dư &amp; Sàn (Ledger)</span>
            <span
              className={`font-mono font-semibold ${
                reconciliation.consistent && reconciliation.status !== 'DEGRADED'
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }`}
            >
              {reconciliation.status ?? (reconciliation.consistent ? 'CONSISTENT' : 'DEGRADED')}
              {!reconciliation.consistent ? ` ($${reconciliation.discrepancyUsd.toFixed(2)})` : ''}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-300">
            <span>Khả dụng: ${formatUsd(reconciliation.availableBalanceUsd, 0)}</span>
            <span className="text-right">Ký quỹ giữ: ${formatUsd(reconciliation.usedMarginUsd, 0)}</span>
            <span>Lệnh chờ: ${formatUsd(reconciliation.pendingOrdersMarginUsd, 0)}</span>
            <span className="text-right">Phí đã trừ: ${formatUsd(reconciliation.totalFeesUsd, 2)}</span>
          </div>
          {reconciliation.protectionStatus && (
            <div className="flex items-center justify-between text-[10px] pt-1 border-t border-white/6">
              <span className="text-slate-400 font-sans">Bảo vệ Vị thế (SL/TP):</span>
              <span
                className={
                  reconciliation.protectionStatus.protected ? 'text-emerald-400' : 'text-rose-400 font-semibold'
                }
              >
                {reconciliation.protectionStatus.protected ? 'SL/TP PROTECTED' : 'UNPROTECTED'}
              </span>
            </div>
          )}
          {reconciliation.mismatches && reconciliation.mismatches.length > 0 && (
            <p className="text-[10px] text-rose-300 font-sans leading-snug">
              {reconciliation.mismatches.join(' · ')}
            </p>
          )}
        </div>
      )}

      {/* Persisted Execution Orders */}
      {orders.length > 0 && (
        <div className="pt-3 border-t border-white/10 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-200">Lệnh Gửi Sàn / Adapter ({orders.length})</span>
            <span className="text-[11px] text-slate-500">SQLite</span>
          </div>
          <div className="divide-y divide-white/8 text-[11px] font-mono tabular-nums">
            {orders.slice(0, 6).map((o) => {
              const isOpenOrder =
                o.status === 'ACKNOWLEDGED' ||
                o.status === 'NEW' ||
                o.status === 'SUBMITTED' ||
                o.status === 'PARTIALLY_FILLED';
              const isFailure =
                o.status === 'REJECTED' ||
                o.status === 'RECONCILIATION_REQUIRED' ||
                o.status === 'EXPIRED';
              return (
                <div key={o.clientOrderId} className="py-1.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-slate-200">
                      {o.orderType} {o.side} {o.requestedQtyBtc} BTC
                      {o.reduceOnly
                        ? o.orderRole === 'TP1_PARTIAL'
                          ? ' · TP1 50%'
                          : ' · REDUCE-ONLY'
                        : ''}
                    </span>
                    <span className="block text-[10px] text-slate-500">
                      {o.mode} ·{' '}
                      <strong
                        className={
                          isOpenOrder
                            ? 'text-amber-300'
                            : isFailure
                              ? 'text-rose-400'
                              : o.status === 'FILLED' || o.status === 'SIMULATED'
                                ? 'text-emerald-400'
                                : 'text-slate-400'
                        }
                      >
                        {o.status}
                      </strong>
                      {o.protectionVerified ? ' · SL/TP OK' : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-300">
                      ${formatUsd(o.executedPrice ?? o.limitPrice ?? o.requestedPrice, 0)}
                    </span>
                    {isOpenOrder && onCancelOrder && (
                      <button
                        type="button"
                        onClick={() => onCancelOrder(o.clientOrderId)}
                        data-testid={`cancel-order-${o.clientOrderId}`}
                        className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 hover:bg-rose-500/35 border border-rose-500/30 text-[10px] cursor-pointer"
                      >
                        Hủy
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Session Execution History */}
      <div className="pt-3 border-t border-white/10 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">
            Nhật ký Tất toán ({liveTrades.length})
          </span>
          <span className="text-[11px] text-slate-500">Net PnL sau phí</span>
        </div>

        {liveTrades.length === 0 ? (
          <p className="text-xs text-slate-400 py-2 leading-relaxed">
            Chưa có lệnh tất toán. Mọi lệnh thủ công và tự động đều phải được Risk Guardian duyệt.
          </p>
        ) : (
          <div className="divide-y divide-white/8 text-[11px]">
            {liveTrades.slice(0, 8).map((t) => (
              <div key={`${t.id}-${t.closedAt}`} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 font-mono tabular-nums">
                    <span
                      className={`font-semibold ${
                        t.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {t.side === 'LONG' ? 'MUA' : 'BÁN'}
                    </span>
                    <span className="text-slate-500">{t.id}</span>
                  </div>
                  <div className="font-mono tabular-nums text-slate-400 mt-0.5">
                    ${formatUsd(t.entryPrice, 0)} → ${formatUsd(t.exitPrice, 0)} · Phí ${t.feesPaidUsd.toFixed(1)}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <span
                    className={`font-semibold block ${
                      t.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {t.pnlUsd >= 0 ? '+' : ''}${formatUsd(t.pnlUsd)}
                  </span>
                  <span className="text-slate-500">
                    {t.rMultiple >= 0 ? '+' : ''}
                    {t.rMultiple}R
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
