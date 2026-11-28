export type MarketScenario =
  | 'auto_live'
  | 'bull_breakout'
  | 'liquidity_sweep'
  | 'bear_flush'
  | 'choppy_range';

export type MarketVenue = 'BINANCE_SPOT' | 'BINANCE_FUTURES';

export type ExchangeId = 'binance' | 'bybit' | 'okx' | 'bitget' | 'coinbase' | 'kraken';

export type ExecutionMode = 'SIMULATION' | 'PAPER' | 'TESTNET' | 'LIVE';

export type FeedHealthStatus = 'HEALTHY' | 'STALE' | 'INCOMPLETE' | 'DISCONNECTED';

export type DataClassificationStatus =
  | 'LIVE_DATA'
  | 'STALE_DATA'
  | 'ESTIMATED_DATA'
  | 'SIMULATED_DATA'
  | 'UNAVAILABLE';

export type StreamClassification =
  | 'LIVE'
  | 'STALE'
  | 'DEGRADED'
  | 'ESTIMATED'
  | 'SIMULATED'
  | 'UNAVAILABLE';

export type MarketStreamKey =
  | 'ticker'
  | 'orderbook'
  | 'trades'
  | 'candles'
  | 'funding'
  | 'openInterest'
  | 'markPrice'
  | 'indexPrice';

export interface StreamHealthEntry {
  status: StreamClassification;
  updatedAt: number | null;
  ageMs: number | null;
  maxAgeMs: number;
  source: string;
  detail?: string;
}

export type StreamHealthMap = Record<MarketStreamKey, StreamHealthEntry>;

export type TimeframeKey = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d';

export type TimeframeGroup = 'MINUTE' | 'HOUR' | 'DAY';

export type AutoTradeProfile =
  | 'TIMEFRAME_ADAPTIVE'
  | 'SNIPER_HIGH_WINRATE'
  | 'MOMENTUM_FOLLOW';

export type AutoEntryMode = 'ADAPTIVE_HYBRID' | 'PULLBACK_LIMIT' | 'MARKET_IMMEDIATE';

export type AgentId =
  | 'macro_scout'
  | 'quant_analyst'
  | 'orderflow_radar'
  | 'liquidity_hunter'
  | 'regime_sentinel'
  | 'strategy_architect'
  | 'risk_guardian'
  | 'execution_commander';

export type VoteDirection = 'LONG' | 'SHORT' | 'NEUTRAL' | 'VETO' | 'UNAVAILABLE';

export type PipelineStage =
  | 'INGEST_MARKET'
  | 'QUANT_CONFLUENCE'
  | 'ORDERFLOW_SCAN'
  | 'LIQUIDITY_HUNT'
  | 'REGIME_AUDIT'
  | 'STRATEGY_SYNTHESIS'
  | 'RISK_VETO_GATE'
  | 'EXECUTION_SYNC';

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed?: boolean;
}

export interface MarketMetadata {
  symbol: string;
  market_type: 'SPOT' | 'FUTURES';
  timeframe: TimeframeKey;
  exchange_timestamp: number;
  received_timestamp: number;
  sequence_number: number;
  data_status: DataClassificationStatus;
  quality_flags: string[];
}

export interface HtfTimeframeSummary {
  timeframe: TimeframeKey;
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  emaFast: number;
  emaSlow: number;
  rsi14: number;
  candleCount: number;
  sufficientData: boolean;
}

export interface HtfContext {
  h1Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  h4Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  d1Bias?: 'LONG' | 'SHORT' | 'NEUTRAL';
  m5Bias?: 'LONG' | 'SHORT' | 'NEUTRAL';
  h1Rsi: number;
  h1Ema50: number;
  source?: 'EXCHANGE_KLINES' | 'RESAMPLED_M15' | 'INSUFFICIENT';
  timeframes?: Partial<Record<TimeframeKey, HtfTimeframeSummary>>;
}

export interface VolumeProfileSummary {
  poc: number; // Point of Control (highest volume price level)
  vah: number; // Value Area High (70% volume upper boundary)
  val: number; // Value Area Low (70% volume lower boundary)
  lookbackBars: number;
}

export interface SupportResistanceLevels {
  nearestSupport: number;
  nearestResistance: number;
  supports: number[];
  resistances: number[];
}

export type StructureEvent = 'BOS_BULL' | 'BOS_BEAR' | 'CHOCH_BULL' | 'CHOCH_BEAR' | 'NONE';

export type RsiDivergenceSignal = 'BULL_DIV' | 'BEAR_DIV' | 'NONE';

export type SetupGrade = 'S+' | 'A' | 'B' | 'C';

export interface TechnicalIndicators {
  sma20: number;
  sma50: number;
  sma200: number;
  ema9: number;
  ema21: number;
  ema50: number;
  ema200: number;
  emaWarmupValid: boolean;
  rsi14: number;
  macdLine: number;
  macdSignal: number;
  macdHistogram: number;
  macdWarmupValid: boolean;
  atr14: number;
  atrPct: number;
  atrWarmupValid: boolean;
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  bbBandwidth: number;
  vwap24: number;
  obv: number;
  obvSlope: number; // positive = accumulation volume slope
  volumeRatio: number;
  volumeZScore: number;
  adx14: number; // True Wilder ADX(14)
  plusDi14: number;
  minusDi14: number;
  adxProxy: number; // Kept as alias to adx14 for compatibility
  orderbookImbalance: number; // -1 (ask heavy) to +1 (bid heavy); 0 when unavailable
  orderbookSource: 'EXCHANGE_DEPTH' | 'UNAVAILABLE';
  spreadBps: number;
  spotCvdDelta: number; // Aggressor CVD delta or candle-body volume proxy (USD millions)
  cvdSource: 'EXCHANGE_TRADES' | 'CANDLE_BODY_PROXY' | 'UNAVAILABLE';
  fundingRate: number | null; // null on pure Spot venue without Futures overlay
  sweepSignal: 'BULL_SWEEP' | 'BEAR_SWEEP' | 'NONE';
  structureBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  structureEvent: StructureEvent;
  htfBias: 'LONG' | 'SHORT' | 'NEUTRAL';
  h1Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  h4Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  d1Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  m5Bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  htfSource: 'EXCHANGE_KLINES' | 'RESAMPLED_M15' | 'INSUFFICIENT';
  volumeProfile: VolumeProfileSummary;
  srLevels: SupportResistanceLevels;
  kaufmanEr: number; // Kaufman Efficiency Ratio (0..1): trend cleanliness vs choppy noise
  priceZScore20: number; // Z-Score of close relative to SMA20 & std20
  bbPercentile: number; // Trailing 40-bar Bollinger Bandwidth percentile rank (0..100)
  fvgSignal: 'BULL_FVG' | 'BEAR_FVG' | 'NONE'; // Recent unmitigated 3-bar Fair Value Gap
  wickRejectionRatio: number; // Max directional rejection wick fraction of bar range (0..1)
  rsiDivergence?: RsiDivergenceSignal; // Causal swing RSI divergence
  atrExpansionRatio?: number; // Short ATR(5) / Baseline ATR(20) volatility expansion factor
  dataValid: boolean;
  dataStatus: DataClassificationStatus;
  dataIssues: string[];
  qualityFlags: string[];
}

export type MarketRegime =
  | 'Mở rộng Xu hướng Tăng'
  | 'Mở rộng Xu hướng Giảm'
  | 'Quét Thanh khoản & Hấp thụ'
  | 'Tích lũy Nén Biến động'
  | 'Sideway Nhiễu Rủi ro';

export interface RegimeClassification {
  regime: MarketRegime;
  confidence: number; // 0-100
  evidence: string[];
  classifiedAt: number;
}

export interface AgentSignal {
  agentId: AgentId;
  name: string;
  role: string;
  direction: VoteDirection;
  confidence: number; // Signal alignment strength 0-100 (NOT empirical win probability)
  scoreContribution: number; // 0-100
  summary: string;
  metrics: Array<{ label: string; value: string }>;
  evidence: string[];
  riskFlags: string[];
  dataQuality: DataClassificationStatus;
  errorState: string | null;
  latencyMs: number;
  timestamp: number;
}

export interface DebateChallenge {
  id: string;
  challenger: AgentId;
  target: AgentId | 'PROPOSED_TRADE';
  stance: 'SUPPORT' | 'CHALLENGE' | 'VETO_TRIGGER';
  impactScore: number;
  title: string;
  argument: string;
}

export interface AgentDebateSummary {
  preDebateScore: number;
  postDebateScore: number;
  scoreDelta: number;
  challengesCount: number;
  criticalVetoTriggered: boolean;
  verdict: string;
  turns: DebateChallenge[];
}

export interface CouncilIntelligenceSummary {
  setupGrade: SetupGrade;
  alignedCount: number;
  dissentingCount: number;
  regimeWeightProfile: string;
  optimalEntryZone: [number, number] | null;
  entryZoneStatus: 'DISCOUNT_VALUE' | 'FAIR_VALUE' | 'EXTENDED_CHASE';
  reflexionAdjustment: number;
  reflexionNote: string;
  rsiDivergence: RsiDivergenceSignal;
  atrExpansionRatio: number;
  cohesionScore?: number;
  effectiveWeightsPct?: {
    macro_scout: number;
    quant_analyst: number;
    orderflow_radar: number;
    liquidity_hunter: number;
    regime_sentinel: number;
  };
  voteSplitPct?: {
    long: number;
    neutral: number;
    short: number;
  };
  dominantPlaybook?: string;
  synergySignals?: string[];
}

export interface AutoEntryChecklistItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface AutoEntryPlan {
  status: 'EXECUTE_MARKET' | 'STAGE_PULLBACK_LIMIT' | 'WAIT_BETTER_ENTRY' | 'BLOCKED' | 'HOLDING';
  entryOrderType: 'MARKET' | 'LIMIT';
  side: 'LONG' | 'SHORT' | 'NONE';
  targetEntryPrice: number;
  marketPrice: number;
  pullbackDiscountBps: number;
  estimatedMakerSavingsUsd: number;
  setupGrade: SetupGrade;
  minRequiredGrade: SetupGrade;
  expiryBars: number;
  reason: string;
  checklist: AutoEntryChecklistItem[];
}

export interface PendingAutoOrder {
  id: string;
  side: 'LONG' | 'SHORT';
  limitPrice: number;
  marketPriceAtStage: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  liquidationPrice: number | null;
  sizeBtc: number;
  marginRequiredUsd: number;
  leverageUsed: number;
  effectiveRiskPct: number;
  consensusScore: number;
  setupGrade: SetupGrade;
  regime: MarketRegime;
  createdAt: number;
  createdCandleTime: number;
  lastEvaluatedCandleTime?: number;
  expiresAfterBars: number;
  barsRemaining: number;
  pullbackDiscountBps: number;
}

export type PositionSizingMethod = 'ADAPTIVE_QUANT' | 'FIXED_FRACTIONAL' | 'HALF_KELLY';

export interface RiskEvaluation {
  approved: boolean;
  vetoReason: string | null;
  vetoCodes: string[];
  side: 'LONG' | 'SHORT' | 'NONE';
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  liquidationPrice: number | null;
  rewardRiskRatio: number;
  netRewardRiskRatio: number;
  sizingMethod: PositionSizingMethod;
  kellyFractionPct: number;
  effectiveRiskPct: number;
  positionSizeBtc: number;
  positionNotionalUsd: number;
  marginRequiredUsd: number;
  effectiveLeverage: number;
  assignedLeverage: number;
  liquidationBufferPct: number | null;
  volatilityScale: number;
  drawdownThrottle: number;
  convictionScale: number;
  sizingRationale: string;
  riskAmountUsd: number;
  estFeeUsd: number;
  fundingEstimateUsd: number;
  confidenceDisclaimer: string;
}

export interface RiskAccountState {
  equity: number;
  peakEquity: number;
  dailyStartEquity: number;
  weeklyStartEquity: number;
  dailyPnlUsd: number;
  weeklyPnlUsd: number;
  consecutiveLosses: number;
  cooldownUntil: number | null;
  emergencyStopActive: boolean;
  lastOrderAt: number | null;
  lastDayKey: string;
  lastWeekKey: string;
  autoTradesToday?: number;
  lastAutoTradeAt?: number | null;
}

export interface ManualOrderResult {
  approved: boolean;
  rejectionReason: string | null;
  vetoCodes: string[];
  riskEvaluation: RiskEvaluation;
  position: Position | null;
  entryFeeUsd: number;
  equityAfter: number;
}

export interface ManualOrderSidePreview {
  side: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT';
  isRestingMaker: boolean;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  liquidationPrice: number | null;
  positionSizeBtc: number;
  positionNotionalUsd: number;
  marginRequiredUsd: number;
  effectiveLeverage: number;
  assignedLeverage: number;
  liquidationBufferPct: number | null;
  volatilityScale: number;
  drawdownThrottle: number;
  convictionScale: number;
  sizingRationale: string;
  effectiveRiskPct: number;
  riskAmountUsd: number;
  estEntryFeeUsd: number;
  estRoundTripFeeUsd: number;
  netRewardRiskRatio: number;
  calibratedScore: number;
  approved: boolean;
  vetoReason: string | null;
  vetoCodes: string[];
  spotShortBlocked: boolean;
}

export interface ManualOrderPreFlight {
  marketPrice: number;
  long: ManualOrderSidePreview;
  short: ManualOrderSidePreview;
}

export interface PipelineCycle {
  cycleId: number;
  timestamp: number;
  stage: PipelineStage;
  regime: MarketRegime;
  regimeConfidence: number;
  consensusScore: number; // post-debate calibrated score (0-100)
  preDebateScore: number;
  dominantDirection: 'LONG' | 'SHORT' | 'NEUTRAL';
  signals: Record<AgentId, AgentSignal>;
  debate: AgentDebateSummary;
  councilIntelligence?: CouncilIntelligenceSummary;
  autoEntryPlan?: AutoEntryPlan;
  pendingAutoOrder?: PendingAutoOrder | null;
  liquidationMap?: LiquidationHeatmapSummary;
  risk: RiskEvaluation;
  actionTaken: 'OPEN_LONG' | 'OPEN_SHORT' | 'STAGE_PULLBACK_LIMIT' | 'HOLD_POSITION' | 'VETO_SKIP' | 'NO_SETUP';
  actionNote: string;
  dataQuality: FeedHealthStatus;
  dataStatus: DataClassificationStatus;
}

export interface Position {
  id: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  stopLoss: number;
  initialStopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  liquidationPrice: number | null;
  marginUsedUsd: number;
  leverageUsed?: number;
  sizeBtc: number;
  remainingBtc: number;
  notionalUsd: number;
  tp1Hit: boolean;
  realizedPartialPnl: number;
  realizedPartialGrossPnl?: number;
  feesPaidUsd: number;
  fundingPaidUsd: number;
  slippagePaidUsd: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  openedAt: number;
  openedCandleTime: number;
  consensusScore: number;
  regime: MarketRegime;
  executionMode: ExecutionMode;
  venue: MarketVenue;
}

export type ClosedTradeExitReason =
  | 'TP2_TARGET'
  | 'TP1_TRAILING'
  | 'BREAKEVEN_STOP'
  | 'STOP_LOSS'
  | 'GAP_STOP_LOSS'
  | 'MANUAL_CLOSE'
  | 'EMERGENCY_FLATTEN';

export interface ClosedTrade {
  id: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  sizeBtc: number;
  grossPnlUsd: number;
  pnlUsd: number; // Net PnL after fees, funding, slippage
  feesPaidUsd: number;
  fundingPaidUsd: number;
  slippagePaidUsd: number;
  pnlPct: number;
  rMultiple: number;
  holdMinutes: number;
  outcome: 'WIN' | 'LOSS' | 'BREAKEVEN';
  exitReason: ClosedTradeExitReason;
  openedAt: number;
  closedAt: number;
  consensusScore: number;
  regime: MarketRegime;
}

export interface StrategyConfig {
  initialCapital: number;
  sizingMethod: PositionSizingMethod;
  riskPerTradePct: number; // 0.25 - 3.0%
  maxLeverage: number; // 1 - 5x
  dynamicLeverageEnabled?: boolean;
  maxDailyLossPct: number; // e.g. 3.0%
  maxWeeklyLossPct: number; // e.g. 6.0%
  maxDrawdownPct: number; // e.g. 12.0%
  maxConsecutiveLosses: number; // e.g. 3
  cooldownMinutesAfterLoss: number; // e.g. 30
  maxSpreadBps: number; // e.g. 15 bps
  minConsensusScore: number; // 58 - 88
  minRewardRisk: number; // 1.6 - 3.5
  autoExecute: boolean;
  tradingTimeframe: TimeframeKey;
  autoTradeProfile: AutoTradeProfile;
  autoEntryMode?: AutoEntryMode;
  autoMinSetupGrade?: SetupGrade;
  enableTrailingStopAfterTp1: boolean;
  autoAdjustSlTpByVolatility?: boolean;
  autoCooldownMinutes: number;
  maxDailyAutoTrades: number;
  useBreakEvenAfterTp1: boolean;
  vetoChoppyMarket: boolean;
  requireClosedCandle: boolean;
  marketVenue: MarketVenue;
  exchangeId?: ExchangeId;
  executionMode: ExecutionMode;
  agentWeights: {
    macro_scout: number;
    quant_analyst: number;
    orderflow_radar: number;
    liquidity_hunter?: number;
    regime_sentinel?: number;
  };
}

export interface PerformanceStats {
  equity: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  netProfitUsd: number;
  totalPnlUsd: number;
  totalPnlPct: number;
  cagrPct: number;
  totalFeesUsd: number;
  totalFundingUsd: number;
  totalSlippageUsd: number;
  totalTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  profitFactor: number;
  expectancyUsd: number;
  expectancyR: number;
  avgWinUsd: number;
  avgLossUsd: number;
  avgHoldMinutes: number;
  maxDrawdownPct: number;
  maxDrawdownDurationBars: number;
  calmarRatio: number;
  recoveryFactor: number;
  exposurePct: number;
  turnoverRatio?: number;
  sharpeRatio: number;
  sharpeProxy: number; // Legacy alias synced to time-series annualized sharpeRatio
  sortinoRatio: number;
}

export interface RegimeBreakdownRow {
  regime: MarketRegime;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  avgR: number;
}

export interface SideBreakdownRow {
  side: 'LONG' | 'SHORT';
  trades: number;
  wins: number;
  winRatePct: number;
  netPnlUsd: number;
  avgR: number;
}

export interface WalkForwardSplit {
  label: string;
  candlesCount: number;
  stats: PerformanceStats;
}

export interface SensitivityPoint {
  minConsensusScore: number;
  riskPerTradePct: number;
  totalTrades: number;
  winRatePct: number;
  netProfitUsd: number;
  profitFactor: number;
  maxDrawdownPct: number;
}

export interface BacktestReport {
  mode: 'SIMULATED_DATA' | 'HISTORICAL_DATA';
  dataSourceLabel: string;
  isSimulatedData: boolean;
  candlesTested: number;
  barIntervalMinutes: number;
  dateRange: { startTime: number; endTime: number } | null;
  validationWarnings: string[];
  duplicatesRemoved: number;
  gapsDetected: number;
  stats: PerformanceStats;
  buyAndHoldReturnPct: number;
  benchmarkEmaReturnPct: number;
  alphaVsBuyAndHoldPct: number;
  alphaVsBenchmarkPct: number;
  longBreakdown: SideBreakdownRow;
  shortBreakdown: SideBreakdownRow;
  regimeBreakdown: RegimeBreakdownRow[];
  inSampleStats: PerformanceStats | null;
  validationStats: PerformanceStats | null;
  outOfSampleStats: PerformanceStats | null;
  walkForwardWindows: WalkForwardSplit[];
  overfittingRisk: 'LOW' | 'MODERATE' | 'HIGH' | 'INSUFFICIENT_SAMPLE';
  overfittingNotes: string;
  sensitivityGrid: SensitivityPoint[];
  equityCurve: Array<{
    time: number;
    equity: number;
    price: number;
    buyHoldEquity: number;
    benchmarkEquity: number;
  }>;
  trades: ClosedTrade[];
  vetoedSetups: number;
}

export type MarketFeedSource =
  | 'binance_spot_ws_live'
  | 'binance_spot_rest_live'
  | 'binance_futures_ws_live'
  | 'binance_futures_rest_live'
  | 'binance_ws_live'
  | 'binance_rest_live'
  | 'bybit_live'
  | 'okx_live'
  | 'bitget_live'
  | 'coinbase_live'
  | 'kraken_live'
  | 'quant_engine_sim';

export interface OrderbookLevel {
  price: number;
  qty: number;
  total: number;
}

export interface FuturesMarketMetrics {
  markPrice: number | null;
  indexPrice: number | null;
  lastFundingRate: number | null;
  nextFundingTime: number | null;
  openInterestBtc: number | null;
  openInterestUsd: number | null;
}

export interface FeedHealthTelemetry {
  status: FeedHealthStatus;
  dataStatus: DataClassificationStatus;
  venue: MarketVenue;
  exchangeId?: ExchangeId;
  timeframe?: TimeframeKey;
  source: MarketFeedSource;
  lastMessageAt: number;
  exchangeTimestamp: number;
  serverTimeOffsetMs: number;
  sequenceNumber: number;
  ageMs: number;
  staleAfterMs: number;
  wsConnected: boolean;
  wsHeartbeatOk: boolean;
  reconnectCount: number;
  candleGapsDetected: number;
  duplicatesRemoved: number;
  rateLimit429Count: number;
  crossesRejected?: number;
  qualityFlags: string[];
  streams?: StreamHealthMap;
  lastError: string | null;
}

export interface MarketSnapshot {
  venue: MarketVenue;
  exchangeId?: ExchangeId;
  source: MarketFeedSource;
  metadata?: MarketMetadata;
  health: FeedHealthTelemetry;
  price: number;
  change24hPct: number;
  high24h: number;
  low24h: number;
  volume24hUsd: number;
  bestBid: number;
  bestAsk: number;
  orderbookImbalance: number;
  orderbookSource?: 'EXCHANGE_DEPTH' | 'UNAVAILABLE';
  orderbookBids?: OrderbookLevel[];
  orderbookAsks?: OrderbookLevel[];
  aggTradeCvdDelta?: number | null;
  fundingRate: number | null;
  futuresMetrics?: FuturesMarketMetrics;
  htfContext?: HtfContext;
  updatedAt: number;
  candles: Candle[];
  indicators?: TechnicalIndicators;
}

export type ExecutionOrderStatus =
  | 'CREATED'
  | 'VALIDATED'
  | 'RISK_APPROVED'
  | 'SUBMITTED'
  | 'ACKNOWLEDGED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCEL_PENDING'
  | 'CANCELED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'UNKNOWN'
  | 'RECONCILIATION_REQUIRED'
  | 'NEW'
  | 'SIMULATED';

export interface PositionProtectionStatus {
  protected: boolean;
  slOrderId: string | null;
  tpOrderId: string | null;
  slPrice: number | null;
  tpPrice: number | null;
  mode: 'EXCHANGE_BRACKET' | 'PAPER_MONITORED' | 'SIMULATED_MONITORED' | 'UNPROTECTED';
  checkedAt: number;
  reason?: string;
}

export interface ExecutionOrderRecord {
  clientOrderId: string;
  exchangeOrderId: string | null;
  correlationId?: string | null;
  mode: ExecutionMode;
  venue: MarketVenue;
  side: 'BUY' | 'SELL';
  positionSide: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT';
  requestedQtyBtc: number;
  executedQtyBtc: number;
  requestedPrice: number;
  limitPrice?: number | null;
  executedPrice: number | null;
  status: ExecutionOrderStatus;
  feeUsd: number;
  reason: string | null;
  protectionSlOrderId?: string | null;
  protectionTpOrderId?: string | null;
  protectionVerified?: boolean;
  reduceOnly?: boolean;
  orderRole?: 'ENTRY' | 'TP1_PARTIAL' | 'FINAL_EXIT';
  retryCount?: number;
  expiresAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export type ReconciliationStatus = 'CONSISTENT' | 'DEGRADED' | 'UNAVAILABLE';

export interface PaperReconciliationReport {
  timestamp: number;
  status: ReconciliationStatus;
  initialCapitalUsd: number;
  equityUsd: number;
  availableBalanceUsd: number;
  usedMarginUsd: number;
  pendingOrdersMarginUsd: number;
  openPositionNotionalUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalFeesUsd: number;
  totalTrades: number;
  openLimitOrdersCount: number;
  exchangeBalanceUsd?: number | null;
  exchangeOpenOrdersCount?: number | null;
  protectionStatus?: PositionProtectionStatus | null;
  discrepancyUsd: number;
  consistent: boolean;
  mismatches: string[];
  notes: string[];
}

export interface RiskEventRecord {
  id: string;
  eventType:
    | 'MANUAL_REJECTED'
    | 'AUTO_VETO'
    | 'DAILY_LOSS_BREAKER'
    | 'WEEKLY_LOSS_BREAKER'
    | 'MAX_DD_BREAKER'
    | 'CONSECUTIVE_LOSS_COOLDOWN'
    | 'EMERGENCY_STOP'
    | 'DATA_STALE_BLOCK';
  message: string;
  createdAt: number;
}

export interface HealthDependencyEntry {
  status: 'HEALTHY' | 'DEGRADED' | 'DOWN' | 'STANDBY';
  detail: string;
  latencyMs?: number;
}

export interface GeminiAdvisoryResponse {
  configured: boolean;
  model: string | null;
  generatedAt: number;
  verdict: 'LONG' | 'SHORT' | 'WAIT' | 'UNAVAILABLE';
  confidencePct: number;
  rationale: string;
  riskWarnings: string[];
  disclaimer: string;
}

export interface ExchangePublicTicker {
  exchangeId: ExchangeId;
  name: string;
  symbol: string;
  price: number | null;
  bid: number | null;
  ask: number | null;
  spreadBps: number | null;
  change24hPct: number | null;
  volume24hUsd: number | null;
  latencyMs: number | null;
  feedStatus: 'ONLINE' | 'DEGRADED' | 'OFFLINE';
  fetchedAt: number;
  error: string | null;
}

export interface ExchangeConnectorStatus {
  exchangeId: ExchangeId;
  name: string;
  tierLabel: string;
  symbol: string;
  supportsSpot: boolean;
  supportsFutures: boolean;
  supportsTestnet: boolean;
  apiKeyConfigured: boolean;
  apiSecretConfigured: boolean;
  passphraseRequired: boolean;
  passphraseConfigured: boolean;
  testnetConfigured: boolean;
  liveConfigured: boolean;
  testnetModeEnabled: boolean;
  envVarNames: {
    apiKey: string;
    apiSecret: string;
    passphrase?: string;
    testnetFlag?: string;
  };
  authStatus: 'READY_LIVE' | 'READY_TESTNET' | 'ENV_MISSING' | 'PARTIAL_ENV';
  quote: ExchangePublicTicker | null;
}

export interface ExchangeVerificationResult {
  exchangeId: ExchangeId;
  name: string;
  checkedAt: number;
  publicFeedOk: boolean;
  publicPrice: number | null;
  publicLatencyMs: number | null;
  authAttempted: boolean;
  authVerified: boolean;
  environment: 'TESTNET' | 'LIVE' | 'PUBLIC_ONLY';
  accountSummary: string | null;
  balancesCount: number | null;
  statusCode: number | null;
  detail: string;
}

export type LiquidationClusterSide = 'SHORT_LIQ' | 'LONG_LIQ';

export type LiquidationTacticalMode =
  | 'HUNT_RECLAIM'
  | 'AVOID_WICK_TRAP'
  | 'MAGNET_PULL'
  | 'NEUTRAL_EQUILIBRIUM';

export interface LiquidationPoolCluster {
  id: string;
  side: LiquidationClusterSide;
  leverageTier: '100x' | '50x' | '25x' | '10x';
  priceLow: number;
  priceHigh: number;
  midPrice: number;
  distancePct: number; // Signed distance from spot (%): positive above spot, negative below spot
  intensity: number; // 0-100 normalized cluster heat
  estimatedPoolUsdM: number; // Structural liquidity density estimate ($M)
  touchesCount: number;
  timeframeAnchor: TimeframeKey;
  isMagnet: boolean;
  sourceNote: string;
}

export interface MultiTimeframeLiqRow {
  timeframe: TimeframeKey;
  label: string;
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  nearestShortLiqPrice: number;
  nearestLongLiqPrice: number;
  shortDistPct: number;
  longDistPct: number;
  shortIntensity: number;
  longIntensity: number;
  stopHuntRisk: 'EXTREME' | 'ELEVATED' | 'BALANCED';
  agentActionNote: string;
}

export interface LiquidationHeatmapSummary {
  spotPrice: number;
  timeframe: TimeframeKey;
  magnetPrice: number;
  magnetSide: 'ABOVE_SHORTS' | 'BELOW_LONGS' | 'BALANCED';
  magnetDistancePct: number;
  magnetIntensity: number;
  nearestShortLiqPrice: number;
  nearestLongLiqPrice: number;
  sweepProbabilityPct: number;
  fundingCrowdSkew: 'LONG_CROWDED' | 'SHORT_CROWDED' | 'BALANCED';
  tacticalMode: LiquidationTacticalMode;
  tacticalAdvice: string;
  sourceKind: 'FUTURES_OI_DEPTH' | 'SPOT_ORDERBOOK_STRUCTURAL' | 'CANDLE_SWING_STRUCTURAL';
  clusters: LiquidationPoolCluster[]; // Sorted descending by midPrice
  timeframeMatrix: MultiTimeframeLiqRow[];
  updatedAt: number;
}

export type WalkForwardDriftStatus =
  | 'HEALTHY_ALPHA'
  | 'MILD_DRIFT'
  | 'ALPHA_DECAY_ALERT'
  | 'INSUFFICIENT_DATA';

export interface WalkForwardWindowTelemetry {
  windowIndex: number;
  label: string;
  candlesCount: number;
  tradesCount: number;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
  netProfitUsd: number;
  maxDrawdownPct: number;
  buyHoldReturnPct: number;
  alphaVsBuyHoldPct: number;
  dominantRegime: MarketRegime | 'Chưa phân pha';
}

export interface AgentWeightCandidateSummary {
  id: 'current' | 'trend_macro' | 'smc_liquidity' | 'chop_shield';
  name: string;
  rationale: string;
  weights: {
    macro_scout: number;
    quant_analyst: number;
    orderflow_radar: number;
    liquidity_hunter: number;
    regime_sentinel: number;
  };
  minConsensusScore: number;
  inSampleTrades: number;
  inSampleExpectancyR: number;
  oosTrades: number;
  oosWinRatePct: number;
  oosProfitFactor: number;
  oosExpectancyR: number;
  oosNetProfitUsd: number;
  oosMaxDrawdownPct: number;
  compositeScore: number;
}

export interface WalkForwardCalibrationReport {
  available: boolean;
  candlesEvaluated: number;
  driftStatus: WalkForwardDriftStatus;
  driftHeadline: string;
  driftNotes: string;
  expectancySlopeR: number; // Late windows avg ExpectancyR - Early windows avg ExpectancyR
  winRateDriftPct: number; // Late windows avg WinRate - Early windows avg WinRate
  earlyDominantRegime: MarketRegime | 'Chưa phân pha';
  latestDominantRegime: MarketRegime | 'Chưa phân pha';
  regimeShifted: boolean;
  windows: WalkForwardWindowTelemetry[];
  candidates: AgentWeightCandidateSummary[];
  currentCandidate: AgentWeightCandidateSummary;
  recommendedCandidate: AgentWeightCandidateSummary;
  hasBetterCalibration: boolean;
  oosExpectancyDeltaR: number;
  oosWinRateDeltaPct: number;
  oosNetProfitDeltaUsd: number;
}

