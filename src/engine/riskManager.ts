import { getTimeframeMeta, type TimeframeMetadata } from './indicators';
import {
  computeRviScoreFromIndicators,
  resolveVolatilitySlTpAdjustment,
} from './volatilityIndex';
import type {
  AgentDebateSummary,
  AgentSignal,
  AutoTradeProfile,
  ClosedTrade,
  FeedHealthStatus,
  MarketRegime,
  MarketVenue,
  ReconciliationStatus,
  RiskAccountState,
  RiskEvaluation,
  StrategyConfig,
  TechnicalIndicators,
} from './types';

export interface EffectiveAutoStrategy {
  timeframeMeta: TimeframeMetadata;
  profile: AutoTradeProfile;
  effectiveMinConsensus: number;
  effectiveMinRr: number;
  slAtrMult: number;
  trailingAtrMult: number;
  maxAtrPct: number;
}

export function resolveEffectiveAutoStrategy(
  config: Partial<StrategyConfig>,
): EffectiveAutoStrategy {
  const tfMeta = getTimeframeMeta(config.tradingTimeframe);
  const profile: AutoTradeProfile = config.autoTradeProfile ?? 'TIMEFRAME_ADAPTIVE';
  const baseConsensus = Number.isFinite(config.minConsensusScore)
    ? Number(config.minConsensusScore)
    : 70;
  const baseRr = Number.isFinite(config.minRewardRisk) ? Number(config.minRewardRisk) : 2.0;

  let effectiveMinConsensus = baseConsensus;
  let effectiveMinRr = baseRr;
  let slAtrMult = tfMeta.slAtrMult;
  let trailingAtrMult = tfMeta.trailingAtrMult;

  if (profile === 'SNIPER_HIGH_WINRATE') {
    effectiveMinConsensus = Math.min(92, baseConsensus + Math.max(4, tfMeta.defaultConsensusDelta + 4));
    effectiveMinRr = Number(Math.max(baseRr + 0.2, tfMeta.defaultRrFloor + 0.15).toFixed(2));
    slAtrMult = Number((tfMeta.slAtrMult * 0.94).toFixed(2));
    trailingAtrMult = Number((tfMeta.trailingAtrMult * 0.9).toFixed(2));
  } else if (profile === 'MOMENTUM_FOLLOW') {
    effectiveMinConsensus = Math.max(58, Math.min(90, baseConsensus - 2));
    effectiveMinRr = baseRr;
    slAtrMult = Number((tfMeta.slAtrMult * 1.05).toFixed(2));
    trailingAtrMult = tfMeta.trailingAtrMult;
  } else {
    // TIMEFRAME_ADAPTIVE
    effectiveMinConsensus = Math.max(58, Math.min(92, baseConsensus + tfMeta.defaultConsensusDelta));
    effectiveMinRr = Math.max(baseRr, tfMeta.defaultRrFloor);
  }

  return {
    timeframeMeta: tfMeta,
    profile,
    effectiveMinConsensus,
    effectiveMinRr,
    slAtrMult,
    trailingAtrMult,
    maxAtrPct: tfMeta.maxAtrPct,
  };
}

export const TAKER_FEE_RATE = 0.0004; // 0.04% per side
export const MAKER_FEE_RATE = 0.0002; // 0.02% maker fee per resting Limit side
export const DEFAULT_SLIPPAGE_RATE = 0.0002; // 0.02% conservative market fill slippage

function utcDayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function utcWeekKey(ts: number): string {
  const d = new Date(ts);
  const day = d.getUTCDay();
  const diff = d.getUTCDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), diff));
  return monday.toISOString().slice(0, 10);
}

export function createInitialRiskAccountState(
  initialCapital: number,
  now = Date.now(),
): RiskAccountState {
  const safeEq = Number.isFinite(initialCapital) && initialCapital > 0 ? initialCapital : 100000;
  return {
    equity: safeEq,
    peakEquity: safeEq,
    dailyStartEquity: safeEq,
    weeklyStartEquity: safeEq,
    dailyPnlUsd: 0,
    weeklyPnlUsd: 0,
    consecutiveLosses: 0,
    cooldownUntil: null,
    emergencyStopActive: false,
    lastOrderAt: null,
    lastDayKey: utcDayKey(now),
    lastWeekKey: utcWeekKey(now),
    autoTradesToday: 0,
    lastAutoTradeAt: null,
  };
}

export function rolloverRiskPeriods(
  state: RiskAccountState,
  currentEquity: number,
  now = Date.now(),
): RiskAccountState {
  const dayKey = utcDayKey(now);
  const weekKey = utcWeekKey(now);
  let next = { ...state, equity: currentEquity };

  if (currentEquity > next.peakEquity) {
    next.peakEquity = currentEquity;
  }
  if (dayKey !== next.lastDayKey) {
    next.lastDayKey = dayKey;
    next.dailyStartEquity = currentEquity;
    next.dailyPnlUsd = 0;
    next.autoTradesToday = 0;
  }
  if (weekKey !== next.lastWeekKey) {
    next.lastWeekKey = weekKey;
    next.weeklyStartEquity = currentEquity;
    next.weeklyPnlUsd = 0;
  }
  return next;
}

export function updateRiskAccountOnTradeClose(
  state: RiskAccountState,
  trade: ClosedTrade,
  equityAfter: number,
  config: StrategyConfig,
  now = Date.now(),
): RiskAccountState {
  const rolled = rolloverRiskPeriods(state, equityAfter, now);
  const nextDailyPnl = Number((rolled.dailyPnlUsd + trade.pnlUsd).toFixed(2));
  const nextWeeklyPnl = Number((rolled.weeklyPnlUsd + trade.pnlUsd).toFixed(2));

  let consecutiveLosses = rolled.consecutiveLosses;
  let cooldownUntil = rolled.cooldownUntil;

  if (trade.outcome === 'LOSS') {
    consecutiveLosses += 1;
    if (consecutiveLosses >= config.maxConsecutiveLosses) {
      cooldownUntil = now + Math.max(1, config.cooldownMinutesAfterLoss) * 60 * 1000;
    }
  } else if (trade.outcome === 'WIN') {
    consecutiveLosses = 0;
    cooldownUntil = null;
  }

  return {
    ...rolled,
    equity: equityAfter,
    peakEquity: Math.max(rolled.peakEquity, equityAfter),
    dailyPnlUsd: nextDailyPnl,
    weeklyPnlUsd: nextWeeklyPnl,
    consecutiveLosses,
    cooldownUntil,
  };
}

export interface SmartSizingBreakdown {
  volatilityScale: number;
  drawdownThrottle: number;
  convictionScale: number;
  kellyFractionPct: number;
  fullKelly: number;
  effectiveRiskPct: number;
  assignedLeverage: number;
  rationale: string;
}

function clampRange(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function computeSmartPositionSizingAndLeverage(params: {
  sizingMethod: StrategyConfig['sizingMethod'];
  riskPerTradePct: number;
  maxLeverage: number;
  dynamicLeverageEnabled?: boolean;
  venue: MarketVenue;
  equity: number;
  availableMarginUsd: number;
  entryPrice: number;
  stopDist: number;
  rewardRiskRatio: number;
  consensusScore: number;
  effectiveAuto: EffectiveAutoStrategy;
  ind: TechnicalIndicators;
  regime: MarketRegime;
  accountState?: RiskAccountState;
}): SmartSizingBreakdown {
  const {
    sizingMethod,
    riskPerTradePct,
    maxLeverage,
    dynamicLeverageEnabled = true,
    venue,
    equity,
    entryPrice,
    stopDist,
    rewardRiskRatio,
    consensusScore,
    effectiveAuto,
    ind,
    regime,
    accountState,
  } = params;

  const baseRiskPct = clampRange(Number.isFinite(riskPerTradePct) ? riskPerTradePct : 1.25, 0.25, 3.0);
  const safeEquity = Number.isFinite(equity) && equity > 0 ? equity : 0;
  const safePrice = Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : 1;
  const safeConsensus = clampRange(Number.isFinite(consensusScore) ? consensusScore : 0, 0, 100);

  // 1. Volatility-Target Scaling (inverse-ATR vs baseline timeframe ATR)
  const atrUsd = Math.max(Number.isFinite(ind.atr14) ? ind.atr14 : 0, safePrice * 0.0025);
  const currentAtrPct = (atrUsd / safePrice) * 100;
  const targetAtrPct = Math.max(0.35, effectiveAuto.maxAtrPct * 0.35);
  const rawVolScale =
    currentAtrPct > targetAtrPct
      ? clampRange(targetAtrPct / currentAtrPct, 0.5, 1.0)
      : clampRange(1 + (1 - currentAtrPct / targetAtrPct) * 0.16, 1.0, 1.12);
  const volatilityScale = Number(rawVolScale.toFixed(2));

  // 2. Drawdown & Consecutive-Loss Equity Throttle
  const currentDdPct =
    accountState && accountState.peakEquity > 0
      ? Math.max(0, ((accountState.peakEquity - safeEquity) / accountState.peakEquity) * 100)
      : 0;
  const ddRef = Math.max(2, accountState ? currentDdPct : 0);
  const ddTierMult =
    currentDdPct >= 8 ? 0.5 : currentDdPct >= 5 ? 0.72 : currentDdPct >= 2.5 ? 0.88 : 1.0;
  const consecLosses = accountState?.consecutiveLosses ?? 0;
  const streakMult = Math.max(0.55, 1 - consecLosses * 0.18);
  const drawdownThrottle = Number(clampRange(ddTierMult * streakMult, 0.45, 1.0).toFixed(2));

  // 3. Conviction & Kaufman Efficiency Ratio Scaling (not a win-probability forecast)
  const scoreSurplus = (safeConsensus - effectiveAuto.effectiveMinConsensus) / 25;
  const scoreAdj = clampRange(scoreSurplus * 0.14, -0.12, 0.15);
  const er = Number.isFinite(ind.kaufmanEr) ? ind.kaufmanEr : 0.35;
  const erAdj = er >= 0.55 ? 0.1 : er < 0.22 ? -0.14 : 0;
  const regimeAdj =
    regime === 'Mở rộng Xu hướng Tăng' || regime === 'Mở rộng Xu hướng Giảm'
      ? 0.05
      : regime === 'Sideway Nhiễu Rủi ro' || regime === 'Tích lũy Nén Biến động'
        ? -0.06
        : 0;
  const convictionScale = Number(clampRange(0.95 + scoreAdj + erAdj + regimeAdj, 0.65, 1.2).toFixed(2));

  // 4. Kelly reference calculation (HALF_KELLY strict <= 0 VETO preserved)
  const calibrationProxy = Math.min(0.75, Math.max(0.25, 0.25 + (safeConsensus / 100) * 0.42));
  const fullKelly =
    rewardRiskRatio > 0 ? calibrationProxy - (1 - calibrationProxy) / rewardRiskRatio : 0;
  const rawHalfKellyPct =
    fullKelly <= 0 ? 0 : Math.min(baseRiskPct, fullKelly * 0.5 * 100 * drawdownThrottle);

  let effectiveRiskPct = baseRiskPct;
  if (sizingMethod === 'HALF_KELLY') {
    effectiveRiskPct = rawHalfKellyPct;
  } else if (sizingMethod === 'ADAPTIVE_QUANT') {
    effectiveRiskPct = clampRange(
      baseRiskPct * volatilityScale * drawdownThrottle * convictionScale,
      0.25,
      3.0,
    );
  }
  effectiveRiskPct = Number(effectiveRiskPct.toFixed(2));

  // 5. Smart Dynamic Leverage Tiering (Spot locked 1x; Futures tiered with SL-to-Liq Safety Guard)
  const effectiveMaxLev = venue === 'BINANCE_SPOT' ? 1 : Math.max(1, maxLeverage);
  let assignedLeverage = effectiveMaxLev;

  if (venue === 'BINANCE_FUTURES' && effectiveMaxLev > 1) {
    if (!dynamicLeverageEnabled) {
      assignedLeverage = Number(effectiveMaxLev.toFixed(1));
    } else {
      const maintMarginRate = 0.005;
      const stopPct = stopDist / safePrice;
      // Ensure Liquidation stays >= 2.2x Stop Distance away from Entry
      const maxSafeLevForStop =
        stopPct > 0
          ? Math.max(1, Math.floor((1 / (stopPct * 2.2 + maintMarginRate)) * 2) / 2)
          : effectiveMaxLev;
      const regimeFactor = clampRange(0.45 + volatilityScale * 0.3 + drawdownThrottle * 0.25, 0.45, 1.0);
      const regimeLevCap = Math.max(1, Math.floor(effectiveMaxLev * regimeFactor * 2) / 2);
      const levCeiling = Math.max(1, Math.min(effectiveMaxLev, maxSafeLevForStop, regimeLevCap));

      const estRiskUsd = (safeEquity * effectiveRiskPct) / 100;
      const targetNotional = stopDist > 0 ? (estRiskUsd / stopDist) * safePrice : 0;
      const neededLev = safeEquity > 0 ? targetNotional / safeEquity : 1;
      // Leave >=25% free-margin cushion on target tier when calm
      const desiredTier = Math.ceil(Math.max(1, neededLev * 1.3) * 2) / 2;
      assignedLeverage = Number(clampRange(desiredTier, 1, levCeiling).toFixed(1));
    }
  } else {
    assignedLeverage = 1;
  }

  const modeShort =
    sizingMethod === 'ADAPTIVE_QUANT'
      ? 'Adaptive Quant'
      : sizingMethod === 'HALF_KELLY'
        ? 'Half-Kelly'
        : 'Fixed Fractional';
  const ddNote = ddRef > 0 && drawdownThrottle < 1 ? `, DD×${drawdownThrottle}` : '';
  const rationale =
    venue === 'BINANCE_SPOT'
      ? `${modeShort}: Risk ${effectiveRiskPct}% (Vol×${volatilityScale}, ER×${convictionScale}${ddNote}) · Spot 1x`
      : `${modeShort}: Risk ${effectiveRiskPct}% (Vol×${volatilityScale}, ER×${convictionScale}${ddNote}) · Đòn bẩy ${assignedLeverage}x/${effectiveMaxLev}x`;

  return {
    volatilityScale,
    drawdownThrottle,
    convictionScale,
    kellyFractionPct: Number((fullKelly <= 0 ? 0 : Math.min(baseRiskPct, fullKelly * 0.5 * 100)).toFixed(2)),
    fullKelly,
    effectiveRiskPct,
    assignedLeverage,
    rationale,
  };
}

export function evaluateInstitutionalRisk(params: {
  price: number;
  ind: TechnicalIndicators;
  regime: MarketRegime;
  dominantDirection: 'LONG' | 'SHORT' | 'NEUTRAL';
  consensusScore: number;
  equity: number;
  config: StrategyConfig;
  hasActivePosition: boolean;
  now: number;
  debate?: AgentDebateSummary;
  accountState?: RiskAccountState;
  dataQuality?: FeedHealthStatus;
  venue?: MarketVenue;
  isLiveScenario?: boolean;
  orderCooldownMs?: number;
  pendingOrdersMarginUsd?: number;
  activeMarginUsedUsd?: number;
  reconciliationStatus?: ReconciliationStatus;
  positionProtected?: boolean;
  pendingOrdersCount?: number;
  maxPendingOrders?: number;
  staleStreams?: string[];
  isAutoExecution?: boolean;
  entryPriceOverride?: number;
  orderType?: 'MARKET' | 'LIMIT';
  volatilityRviScore?: number;
}): { signal: AgentSignal; risk: RiskEvaluation } {
  const startMs = Date.now();
  const {
    price,
    ind,
    regime,
    dominantDirection,
    consensusScore,
    equity,
    config,
    hasActivePosition,
    now,
    debate,
    accountState,
    dataQuality = 'HEALTHY',
    venue = config.marketVenue,
    isLiveScenario = false,
    orderCooldownMs = 4000,
    pendingOrdersMarginUsd = 0,
    activeMarginUsedUsd = 0,
    reconciliationStatus = 'CONSISTENT',
    positionProtected = true,
    pendingOrdersCount = 0,
    maxPendingOrders = 4,
    staleStreams = [],
    isAutoExecution = false,
    entryPriceOverride,
    orderType = 'MARKET',
    volatilityRviScore,
  } = params;
  const effectiveAuto = resolveEffectiveAutoStrategy(config);

  const vetoCodes: string[] = [];
  const vetoReasons: string[] = [];

  const addVeto = (code: string, reason: string) => {
    if (!vetoCodes.includes(code)) {
      vetoCodes.push(code);
      vetoReasons.push(reason);
    }
  };

  // Guard numeric sanity first
  const marketPriceValid = Number.isFinite(price) && price > 0;
  const hasEntryOverride =
    entryPriceOverride !== undefined && Number.isFinite(entryPriceOverride) && entryPriceOverride > 0;
  const effectiveEntryTarget = hasEntryOverride ? Number(entryPriceOverride) : price;
  const validPrice = Number.isFinite(effectiveEntryTarget) && effectiveEntryTarget > 0;
  const validEquity = Number.isFinite(equity) && equity > 0;
  const safePrice = validPrice ? effectiveEntryTarget : 1;
  const safeMarketPrice = marketPriceValid ? price : safePrice;
  const safeEquity = validEquity ? equity : 0;

  if (!marketPriceValid || !validPrice) {
    addVeto('INVALID_PRICE', 'VETO: Giá thị trường hoặc giá Limit không hợp lệ (<= 0 hoặc NaN).');
  }
  if (
    hasEntryOverride &&
    marketPriceValid &&
    Math.abs(effectiveEntryTarget - price) / price > 0.25
  ) {
    addVeto(
      'LIMIT_PRICE_OUT_OF_RANGE',
      'VETO: Giá Limit lệch quá 25% so với giá thị trường — kích hoạt khiên chống nhập nhầm giá (Fat-Finger).',
    );
  }
  if (!validEquity) {
    addVeto('INSUFFICIENT_EQUITY', 'VETO: Số dư vốn khả dụng bằng 0 hoặc không hợp lệ.');
  }
  if (!ind.dataValid) {
    addVeto(
      'INVALID_DATA',
      `VETO: Dữ liệu chỉ báo không đầy đủ (${ind.dataIssues.join('; ') || 'thiếu nến'}).`,
    );
  }
  if (isLiveScenario && dataQuality !== 'HEALTHY') {
    addVeto(
      'DATA_STALE',
      `VETO: Nguồn dữ liệu đang ở trạng thái ${dataQuality} — khóa mở vị thế mới để tránh khớp giá sai.`,
    );
  }
  if (isLiveScenario && staleStreams.length > 0) {
    addVeto(
      'STALE_STREAM',
      `VETO: Luồng dữ liệu thành phần bị quá hạn (${staleStreams.join(', ')}) — từ chối giao dịch.`,
    );
  }
  if (reconciliationStatus === 'DEGRADED') {
    addVeto(
      'RECONCILIATION_DEGRADED',
      'VETO: Trạng thái đối soát Sàn/Ledger đang DEGRADED — khóa mở rủi ro mới cho tới khi đồng bộ.',
    );
  }
  if (!positionProtected) {
    addVeto(
      'UNPROTECTED_POSITION',
      'VETO: Phát hiện vị thế mở chưa có lệnh bảo vệ Stop Loss hợp lệ trên sàn — khóa tăng phơi nhiễm.',
    );
  }
  if (pendingOrdersCount >= maxPendingOrders) {
    addVeto(
      'MAX_PENDING_ORDERS',
      `VETO: Số lệnh Limit đang chờ (${pendingOrdersCount}) đạt trần cho phép (${maxPendingOrders}).`,
    );
  }

  // Account-level circuit breakers & Kill Switch
  if (accountState) {
    if (accountState.emergencyStopActive) {
      addVeto('EMERGENCY_STOP', 'VETO: Công tắc Dừng khẩn cấp (Kill Switch) đang kích hoạt.');
    }
    if (accountState.lastOrderAt !== null && now - accountState.lastOrderAt < orderCooldownMs) {
      addVeto('DUPLICATE_ORDER_GUARD', 'VETO: Bảo vệ chống trùng lặp lệnh (chờ hết thời gian trễ ngắn).');
    }
    if (accountState.cooldownUntil !== null && now < accountState.cooldownUntil) {
      const remainMin = Math.ceil((accountState.cooldownUntil - now) / 60000);
      addVeto(
        'CONSECUTIVE_LOSS_COOLDOWN',
        `VETO: Đang trong thời gian nghỉ ${remainMin} phút sau chuỗi ${accountState.consecutiveLosses} lệnh thua liên tiếp.`,
      );
    }

    const dailyLimitUsd = (accountState.dailyStartEquity * config.maxDailyLossPct) / 100;
    if (dailyLimitUsd > 0 && accountState.dailyPnlUsd <= -dailyLimitUsd) {
      addVeto(
        'DAILY_LOSS_LIMIT',
        `VETO: Chạm ngưỡng lỗ tối đa ngày (-${config.maxDailyLossPct}% / -$${dailyLimitUsd.toFixed(0)}).`,
      );
    }

    const weeklyLimitUsd = (accountState.weeklyStartEquity * config.maxWeeklyLossPct) / 100;
    if (weeklyLimitUsd > 0 && accountState.weeklyPnlUsd <= -weeklyLimitUsd) {
      addVeto(
        'WEEKLY_LOSS_LIMIT',
        `VETO: Chạm ngưỡng lỗ tối đa tuần (-${config.maxWeeklyLossPct}% / -$${weeklyLimitUsd.toFixed(0)}).`,
      );
    }

    if (isAutoExecution) {
      const maxDailyAuto =
        typeof config.maxDailyAutoTrades === 'number' && config.maxDailyAutoTrades > 0
          ? config.maxDailyAutoTrades
          : 0;
      const autoTradesToday = accountState.autoTradesToday ?? 0;
      if (maxDailyAuto > 0 && autoTradesToday >= maxDailyAuto) {
        addVeto(
          'MAX_DAILY_AUTO_TRADES',
          `VETO: Bot đã chạm trần ${autoTradesToday}/${maxDailyAuto} lệnh tự động trong ngày (${effectiveAuto.timeframeMeta.shortLabel}).`,
        );
      }

      const autoCooldownMs =
        typeof config.autoCooldownMinutes === 'number' && config.autoCooldownMinutes > 0
          ? config.autoCooldownMinutes * 60_000
          : 0;
      if (
        autoCooldownMs > 0 &&
        accountState.lastAutoTradeAt !== undefined &&
        accountState.lastAutoTradeAt !== null &&
        now - accountState.lastAutoTradeAt < autoCooldownMs
      ) {
        const remainMin = Math.ceil((accountState.lastAutoTradeAt + autoCooldownMs - now) / 60000);
        addVeto(
          'AUTO_TRADE_COOLDOWN',
          `VETO: Bot đang giãn cách tự động còn ${remainMin} phút (chống nhồi lệnh khung ${effectiveAuto.timeframeMeta.shortLabel}).`,
        );
      }
    }

    const currentDdPct =
      accountState.peakEquity > 0
        ? ((accountState.peakEquity - safeEquity) / accountState.peakEquity) * 100
        : 0;
    if (currentDdPct >= config.maxDrawdownPct) {
      addVeto(
        'MAX_DRAWDOWN_BREAKER',
        `VETO: Drawdown tài khoản (${currentDdPct.toFixed(2)}%) vượt ngưỡng khóa ${config.maxDrawdownPct}%.`,
      );
    }
  }

  const atr = Math.max(Number.isFinite(ind.atr14) ? ind.atr14 : 0, safePrice * 0.0025);
  const resolvedRviScore =
    volatilityRviScore !== undefined && Number.isFinite(volatilityRviScore)
      ? volatilityRviScore
      : computeRviScoreFromIndicators(ind);
  const volAdjustment = resolveVolatilitySlTpAdjustment({
    rviScore: resolvedRviScore,
    slAtrMult: effectiveAuto.slAtrMult,
    effectiveMinRr: effectiveAuto.effectiveMinRr,
    currentAtr14: atr,
    currentPrice: safePrice,
    enabled: config.autoAdjustSlTpByVolatility !== false,
  });
  const baseStopDist = atr * volAdjustment.effectiveSlAtrMult;
  let stopDist = baseStopDist;

  // Structure-aware Stop-Loss placement: avoid resting SL trivially right above Support / below Resistance
  if (validPrice && ind.srLevels) {
    const rawSlPrice =
      dominantDirection === 'LONG' ? safePrice - baseStopDist : safePrice + baseStopDist;
    if (
      dominantDirection === 'LONG' &&
      ind.srLevels.nearestSupport > 0 &&
      ind.srLevels.nearestSupport < safePrice
    ) {
      const sup = ind.srLevels.nearestSupport;
      if (rawSlPrice >= sup - atr * 0.15 && rawSlPrice <= sup + atr * 0.45) {
        const structuralDist = safePrice - (sup - atr * 0.25);
        if (structuralDist > baseStopDist && structuralDist <= baseStopDist * 1.35 && structuralDist / safePrice <= 0.10) {
          stopDist = structuralDist;
        }
      }
    } else if (
      dominantDirection === 'SHORT' &&
      ind.srLevels.nearestResistance > safePrice
    ) {
      const res = ind.srLevels.nearestResistance;
      if (rawSlPrice <= res + atr * 0.15 && rawSlPrice >= res - atr * 0.45) {
        const structuralDist = res + atr * 0.25 - safePrice;
        if (structuralDist > baseStopDist && structuralDist <= baseStopDist * 1.35 && structuralDist / safePrice <= 0.10) {
          stopDist = structuralDist;
        }
      }
    }
  }

  const tp1Dist = stopDist * 1.45 * volAdjustment.tpMultiplier;
  const tp2Dist = stopDist * Math.max(effectiveAuto.effectiveMinRr, 2.55 * volAdjustment.tpMultiplier);

  if (stopDist <= 0 || !Number.isFinite(stopDist)) {
    addVeto('INVALID_STOP_LOSS', 'VETO: Khoảng cách Stop Loss không hợp lệ (<= 0).');
  } else if (validPrice && stopDist / safePrice > 0.12) {
    addVeto('STOP_LOSS_TOO_WIDE', 'VETO: Khoảng cách Stop Loss vượt 12% giá thị trường.');
  }

  const rewardRiskRatio = stopDist > 0 ? Number((tp2Dist / stopDist).toFixed(2)) : 0;
  const safeConsensus = Math.min(100, Math.max(0, Number.isFinite(consensusScore) ? consensusScore : 0));
  const availableMarginUsd = Math.max(0, safeEquity - pendingOrdersMarginUsd - activeMarginUsedUsd);

  const smartSizing = computeSmartPositionSizingAndLeverage({
    sizingMethod: config.sizingMethod,
    riskPerTradePct: config.riskPerTradePct,
    maxLeverage: config.maxLeverage,
    dynamicLeverageEnabled: config.dynamicLeverageEnabled,
    venue,
    equity: safeEquity,
    availableMarginUsd,
    entryPrice: safePrice,
    stopDist,
    rewardRiskRatio,
    consensusScore: safeConsensus,
    effectiveAuto,
    ind,
    regime,
    accountState,
  });

  if (config.sizingMethod === 'HALF_KELLY' && smartSizing.fullKelly <= 0) {
    addVeto(
      'NEGATIVE_KELLY',
      `VETO: Chỉ số Half-Kelly <= 0 (${(smartSizing.fullKelly * 100).toFixed(2)}%) — từ chối phân bổ vốn thay vì ép cỡ tối thiểu.`,
    );
  }

  const effectiveRiskPct = smartSizing.effectiveRiskPct;
  const riskAmountUsd = Number(((safeEquity * effectiveRiskPct) / 100).toFixed(2));
  const rawBtcSize = stopDist > 0 ? riskAmountUsd / stopDist : 0;

  // Spot venue enforces 1x leverage cap; Futures uses Smart Assigned Isolated Leverage <= config.maxLeverage
  const effectiveMaxLev = venue === 'BINANCE_SPOT' ? 1 : Math.max(1, config.maxLeverage);
  const assignedLeverage = venue === 'BINANCE_SPOT' ? 1 : smartSizing.assignedLeverage;
  const isRestingLimit =
    orderType === 'LIMIT' &&
    hasEntryOverride &&
    marketPriceValid &&
    ((dominantDirection === 'LONG' && safePrice < safeMarketPrice) ||
      (dominantDirection === 'SHORT' && safePrice > safeMarketPrice));
  const entryFeeRate = isRestingLimit ? MAKER_FEE_RATE : TAKER_FEE_RATE;
  const roundTripFeeRate = entryFeeRate + TAKER_FEE_RATE;
  const feeReserveFactor = 1 + assignedLeverage * roundTripFeeRate;
  const marginUtilizationCap =
    config.sizingMethod === 'ADAPTIVE_QUANT'
      ? venue === 'BINANCE_SPOT'
        ? 0.92
        : 0.84
      : 1.0;
  const maxNotional = Math.max(
    0,
    (safeEquity * assignedLeverage * marginUtilizationCap) / feeReserveFactor - 1,
  );
  const cappedNotional = Math.max(0, Math.min(maxNotional, rawBtcSize * safePrice));
  const positionSizeBtc = validPrice ? Number((cappedNotional / safePrice).toFixed(4)) : 0;
  const effectiveLeverage = safeEquity > 0 ? Number((cappedNotional / safeEquity).toFixed(2)) : 0;
  const marginRequiredUsd = Number((cappedNotional / Math.max(1, assignedLeverage)).toFixed(2));

  const estFeeUsd = Number((cappedNotional * roundTripFeeRate).toFixed(2));
  const fundingEstimateUsd =
    venue === 'BINANCE_FUTURES' && ind.fundingRate !== null
      ? Number((cappedNotional * Math.abs(ind.fundingRate)).toFixed(2))
      : 0;
  const grossRewardUsd = tp2Dist * positionSizeBtc;
  const grossRiskUsd = Math.max(1, stopDist * positionSizeBtc);
  const netRewardRiskRatio =
    grossRiskUsd > 0 && validPrice
      ? Number(Math.max(0, (grossRewardUsd - estFeeUsd) / (grossRiskUsd + estFeeUsd)).toFixed(2))
      : 0;

  if (marginRequiredUsd + estFeeUsd > availableMarginUsd + 0.01) {
    addVeto(
      'INSUFFICIENT_MARGIN',
      `VETO: Ký quỹ khả dụng ($${availableMarginUsd.toFixed(0)}) không đủ cho yêu cầu lệnh ($${(marginRequiredUsd + estFeeUsd).toFixed(0)}).`,
    );
  }
  if (hasActivePosition) {
    addVeto('ACTIVE_POSITION_EXISTS', 'Đang có vị thế mở — ưu tiên quản lý lệnh hiện tại, không chồng lệnh.');
  }
  if (venue === 'BINANCE_SPOT' && dominantDirection === 'SHORT' && !hasActivePosition) {
    addVeto(
      'SPOT_SHORT_UNSUPPORTED',
      'VETO: Thị trường Spot 1x không hỗ trợ bán khống (SHORT) — chuyển sang Futures để bật bán khống.',
    );
  }
  if (dominantDirection === 'NEUTRAL') {
    addVeto('NEUTRAL_CONSENSUS', 'Chưa xác lập hướng đi đồng thuận từ hội đồng phân tích.');
  }
  if (config.vetoChoppyMarket && regime === 'Sideway Nhiễu Rủi ro') {
    addVeto(
      'CHOPPY_MARKET',
      'VETO: Phát hiện vùng Sideway nhiễu thanh khoản thấp, rủi ro quét SL cao.',
    );
  }
  if (debate?.criticalVetoTriggered) {
    addVeto('DEBATE_VETO', `VETO Phản biện: ${debate.verdict}`);
  }
  if (safeConsensus < effectiveAuto.effectiveMinConsensus) {
    addVeto(
      'LOW_CONSENSUS',
      `VETO: Điểm đồng thuận (${safeConsensus}/100) thấp hơn ngưỡng (${effectiveAuto.effectiveMinConsensus} · ${effectiveAuto.timeframeMeta.shortLabel}).`,
    );
  }
  if (netRewardRiskRatio < effectiveAuto.effectiveMinRr * 0.9) {
    addVeto(
      'LOW_NET_RR',
      `VETO: R:R ròng sau phí (${netRewardRiskRatio}) thấp hơn chuẩn tối thiểu (${effectiveAuto.effectiveMinRr}).`,
    );
  }
  const maxAtrRatio = effectiveAuto.maxAtrPct / 100;
  if (marketPriceValid && ind.atr14 / safeMarketPrice > maxAtrRatio) {
    addVeto(
      'EXTREME_VOLATILITY',
      `VETO: Biến động ATR bất thường (>${effectiveAuto.maxAtrPct.toFixed(1)}% trên ${effectiveAuto.timeframeMeta.shortLabel}), kích hoạt khiên bảo vệ vốn.`,
    );
  }
  if (ind.spreadBps > config.maxSpreadBps) {
    addVeto(
      'WIDE_SPREAD',
      `VETO: Spread sổ lệnh quá rộng (${ind.spreadBps.toFixed(1)} bps > ${config.maxSpreadBps} bps).`,
    );
  }
  if (positionSizeBtc <= 0 || cappedNotional < 10) {
    addVeto(
      'SIZE_TOO_SMALL',
      'VETO: Kích thước lệnh tính ra <= 0 hoặc dưới mức tối thiểu sàn ($10).',
    );
  }
  if (effectiveLeverage > effectiveMaxLev + 0.01) {
    addVeto(
      'LEVERAGE_EXCEEDED',
      `VETO: Đòn bẩy thực tế (${effectiveLeverage}x) vượt trần (${effectiveMaxLev}x).`,
    );
  }

  const entryPrice = validPrice ? Number(safePrice.toFixed(2)) : 0;
  const stopLoss =
    dominantDirection === 'LONG'
      ? Number(Math.max(0.01, entryPrice - stopDist).toFixed(2))
      : Number((entryPrice + stopDist).toFixed(2));
  const takeProfit1 =
    dominantDirection === 'LONG'
      ? Number((entryPrice + tp1Dist).toFixed(2))
      : Number(Math.max(0.01, entryPrice - tp1Dist).toFixed(2));
  const takeProfit2 =
    dominantDirection === 'LONG'
      ? Number((entryPrice + tp2Dist).toFixed(2))
      : Number(Math.max(0.01, entryPrice - tp2Dist).toFixed(2));

  let liquidationPrice: number | null = null;
  let liquidationBufferPct: number | null = null;
  if (
    venue === 'BINANCE_FUTURES' &&
    assignedLeverage > 1 &&
    validPrice &&
    dominantDirection !== 'NEUTRAL'
  ) {
    const maintMarginRate = 0.005;
    liquidationPrice =
      dominantDirection === 'LONG'
        ? Number(Math.max(0.01, entryPrice * (1 - 1 / assignedLeverage + maintMarginRate)).toFixed(2))
        : Number((entryPrice * (1 + 1 / assignedLeverage - maintMarginRate)).toFixed(2));
    liquidationBufferPct =
      dominantDirection === 'LONG'
        ? Number((((stopLoss - liquidationPrice) / entryPrice) * 100).toFixed(2))
        : Number((((liquidationPrice - stopLoss) / entryPrice) * 100).toFixed(2));
    if (liquidationBufferPct < (stopDist / entryPrice) * 100 * 0.5) {
      addVeto(
        'LIQUIDATION_TOO_CLOSE',
        `VETO: Giá thanh lý ($${liquidationPrice.toLocaleString('en-US')}) nằm quá sát Stop Loss — giảm đòn bẩy hoặc thu hẹp khoảng cách SL.`,
      );
    }
  }

  const primaryVetoReason = vetoReasons[0] ?? null;
  const approved = vetoReasons.length === 0;

  const risk: RiskEvaluation = {
    approved,
    vetoReason: primaryVetoReason,
    vetoCodes,
    side: dominantDirection === 'NEUTRAL' ? 'NONE' : dominantDirection,
    entryPrice,
    stopLoss,
    takeProfit1,
    takeProfit2,
    liquidationPrice,
    rewardRiskRatio,
    netRewardRiskRatio,
    sizingMethod: config.sizingMethod,
    kellyFractionPct: smartSizing.kellyFractionPct,
    effectiveRiskPct: smartSizing.effectiveRiskPct,
    positionSizeBtc,
    positionNotionalUsd: Number(cappedNotional.toFixed(2)),
    marginRequiredUsd,
    effectiveLeverage,
    assignedLeverage,
    liquidationBufferPct,
    volatilityScale: smartSizing.volatilityScale,
    drawdownThrottle: smartSizing.drawdownThrottle,
    convictionScale: smartSizing.convictionScale,
    sizingRationale: smartSizing.rationale,
    riskAmountUsd,
    estFeeUsd,
    fundingEstimateUsd,
    confidenceDisclaimer:
      'Điểm đồng thuận thể hiện mức độ hội tụ kỹ thuật, không phải xác suất thắng thực nghiệm.',
  };

  const invalidDataState = !ind.dataValid || !validPrice;
  const sizingBadge =
    config.sizingMethod === 'ADAPTIVE_QUANT'
      ? 'Adaptive'
      : config.sizingMethod === 'FIXED_FRACTIONAL'
        ? 'Fixed'
        : 'Half-Kelly';
  const signal: AgentSignal = {
    agentId: 'risk_guardian',
    name: 'Giám đốc Rủi ro',
    role: 'Quản trị Rủi ro & VETO',
    direction: invalidDataState
      ? 'UNAVAILABLE'
      : approved
        ? dominantDirection === 'LONG'
          ? 'LONG'
          : 'SHORT'
        : 'VETO',
    confidence: invalidDataState ? 0 : approved ? Math.min(98, Math.round(70 + netRewardRiskRatio * 7.5)) : 93,
    scoreContribution: approved ? 100 : 0,
    summary: approved
      ? `DUYỆT LỆNH: ${sizingBadge} ${risk.effectiveRiskPct}% (${positionSizeBtc} BTC · ${assignedLeverage}x), Net R:R 1:${netRewardRiskRatio}, SL $${stopLoss.toLocaleString('en-US')}.`
      : primaryVetoReason ?? 'Từ chối mở lệnh.',
    metrics: [
      { label: 'Cỡ & Đòn bẩy', value: `${risk.effectiveRiskPct}% · ${assignedLeverage}x` },
      { label: 'Net R:R', value: `1:${netRewardRiskRatio}` },
      { label: 'Ký quỹ', value: `$${marginRequiredUsd.toFixed(0)}` },
    ],
    evidence: approved
      ? [
          smartSizing.rationale,
          `Cỡ lệnh ${positionSizeBtc} BTC (${risk.effectiveRiskPct}% rủi ro, đòn bẩy ${assignedLeverage}x, Net R:R 1:${netRewardRiskRatio})`,
          liquidationPrice
            ? `Thanh lý dự kiến $${liquidationPrice.toLocaleString('en-US')} (đệm +${liquidationBufferPct ?? 0}%)`
            : 'Spot 1x — không thanh lý đòn bẩy',
        ]
      : vetoReasons.slice(0, 3),
    riskFlags: vetoCodes,
    dataQuality: invalidDataState ? 'UNAVAILABLE' : ind.dataStatus,
    errorState: invalidDataState ? 'INVALID_RISK_INPUT' : null,
    latencyMs: Math.max(1, Date.now() - startMs),
    timestamp: now,
  };

  return { signal, risk };
}
