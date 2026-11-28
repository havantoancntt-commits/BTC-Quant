import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import {
  extractIndicators,
  generateNextSimulatedCandle,
  generateRealisticBTCSeries,
  getTimeframeMeta,
} from './engine/indicators';
import {
  closePositionAtMarket,
  computePerformanceStats,
  createInitialRiskAccountState,
  createManualPosition,
  DEFAULT_SLIPPAGE_RATE,
  DEFAULT_STRATEGY_CONFIG,
  runPipelineCycle,
  updateRiskAccountOnTradeClose,
} from './engine/multiAgentEngine';
import type {
  AgentId,
  Candle,
  ClosedTrade,
  DataClassificationStatus,
  ExchangeConnectorStatus,
  ExchangeId,
  ExchangeVerificationResult,
  ExecutionMode,
  ExecutionOrderRecord,
  FeedHealthStatus,
  FeedHealthTelemetry,
  FuturesMarketMetrics,
  GeminiAdvisoryResponse,
  HealthDependencyEntry,
  HtfContext,
  MarketFeedSource,
  MarketScenario,
  MarketVenue,
  OrderbookLevel,
  PaperReconciliationReport,
  PendingAutoOrder,
  PipelineCycle,
  PipelineStage,
  Position,
  RiskAccountState,
  RiskEventRecord,
  StrategyConfig,
  TimeframeKey,
} from './engine/types';
import { computeMultiTimeframeLiquidationHeatmap } from './engine/liquidationHeatmap';
import type { CameraPreset, HologramLayerMode } from './three/AgentWarRoomScene';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { WarRoom3DCanvas } from './components/WarRoom3DCanvas';
import { BottomDock } from './components/BottomDock';
import { PipelineDrawer } from './components/PipelineDrawer';
import { LiquidationLiquidityDepthPanel } from './components/LiquidationLiquidityDepthPanel';
import { PipelineDeepDiveView } from './components/PipelineDeepDiveView';
import { BacktestJournalView } from './components/BacktestJournalView';
import { TradingModeModal } from './components/TradingModeModal';
import { TrendStrengthMeter } from './components/TrendStrengthMeter';
import { AlertTriangle, X } from 'lucide-react';
import {
  StrategyConfigView,
  type CredentialsStatus,
  type SystemLogItem,
} from './components/StrategyConfigView';

const DISPERSION_ALERT_THRESHOLD_BPS = 50;

const STAGE_SEQUENCE: PipelineStage[] = [
  'INGEST_MARKET',
  'QUANT_CONFLUENCE',
  'ORDERFLOW_SCAN',
  'LIQUIDITY_HUNT',
  'REGIME_AUDIT',
  'STRATEGY_SYNTHESIS',
  'RISK_VETO_GATE',
  'EXECUTION_SYNC',
];

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary caught:', error.message, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#080C14] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md bg-[#0C121E] border border-rose-500/40 rounded-xl p-6 space-y-3">
            <h1 className="font-display text-lg font-bold text-rose-400">
              Lỗi hiển thị hệ thống đã được cô lập
            </h1>
            <p className="text-xs text-slate-300 font-mono">{this.state.message}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-4 py-2 bg-amber-500 text-slate-950 text-xs font-semibold rounded-lg cursor-pointer"
            >
              Khôi phục giao diện
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function formatFeedSourceLabel(source: MarketFeedSource, venue: MarketVenue): string {
  const venuePrefix = venue === 'BINANCE_FUTURES' ? 'Futures' : 'Spot';
  switch (source) {
    case 'binance_spot_ws_live':
    case 'binance_futures_ws_live':
    case 'binance_ws_live':
      return `Binance ${venuePrefix} WS`;
    case 'binance_spot_rest_live':
    case 'binance_futures_rest_live':
    case 'binance_rest_live':
      return `Binance ${venuePrefix} REST`;
    case 'bybit_live':
      return `Bybit ${venuePrefix} Live`;
    case 'okx_live':
      return `OKX ${venuePrefix} Live`;
    case 'bitget_live':
      return 'Bitget Spot Live';
    case 'coinbase_live':
      return 'Coinbase Spot Live';
    case 'kraken_live':
      return 'Kraken Spot Live';
    default:
      return 'Simulated Feed';
  }
}

interface LiveFeedSnapshot {
  venue: MarketVenue;
  exchangeId?: ExchangeId;
  timeframe?: TimeframeKey;
  source: MarketFeedSource;
  health?: FeedHealthTelemetry;
  candles: Candle[];
  price: number;
  change24hPct: number;
  bestBid: number;
  bestAsk: number;
  orderbookImbalance: number;
  orderbookSource: 'EXCHANGE_DEPTH' | 'UNAVAILABLE';
  aggTradeCvdDelta: number | null;
  fundingRate: number | null;
  futuresMetrics?: FuturesMarketMetrics;
  htfContext?: HtfContext;
  updatedAt: number;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('war_room_3d');
  const [botRunning, setBotRunning] = useState<boolean>(true);
  const [config, setConfig] = useState<StrategyConfig>(DEFAULT_STRATEGY_CONFIG);

  // Market & Feed Health State
  const [dataSource, setDataSource] = useState<MarketFeedSource>('quant_engine_sim');
  const [feedHealth, setFeedHealth] = useState<FeedHealthTelemetry | null>(null);
  const [candles, setCandles] = useState<Candle[]>(() =>
    generateRealisticBTCSeries(120, 92400, 20261115, DEFAULT_STRATEGY_CONFIG.tradingTimeframe),
  );
  const [livePrice, setLivePrice] = useState<number | null>(null);
  const [liveChange24hPct, setLiveChange24hPct] = useState<number | null>(null);
  const [bestBid, setBestBid] = useState<number | null>(null);
  const [bestAsk, setBestAsk] = useState<number | null>(null);
  const [orderbookBids, setOrderbookBids] = useState<OrderbookLevel[]>([]);
  const [orderbookAsks, setOrderbookAsks] = useState<OrderbookLevel[]>([]);
  const [orderbookSource, setOrderbookSource] = useState<'EXCHANGE_DEPTH' | 'UNAVAILABLE'>(
    'UNAVAILABLE',
  );
  const [liveOrderbookImbalance, setLiveOrderbookImbalance] = useState<number | undefined>(
    undefined,
  );
  const [aggTradeCvdDelta, setAggTradeCvdDelta] = useState<number | null>(null);
  const [lastTickAt, setLastTickAt] = useState<number | null>(null);
  const [fundingRate, setFundingRate] = useState<number | null>(null);
  const [futuresMetrics, setFuturesMetrics] = useState<FuturesMarketMetrics | undefined>(undefined);
  const [htfContext, setHtfContext] = useState<HtfContext | undefined>(undefined);
  const [scenario, setScenario] = useState<MarketScenario>('auto_live');

  // Persisted Portfolio, Orders, Reconciliation & Risk State
  const [equity, setEquity] = useState<number>(DEFAULT_STRATEGY_CONFIG.initialCapital);
  const [accountState, setAccountState] = useState<RiskAccountState>(() =>
    createInitialRiskAccountState(DEFAULT_STRATEGY_CONFIG.initialCapital),
  );
  const [activePosition, setActivePosition] = useState<Position | null>(null);
  const [pendingAutoOrder, setPendingAutoOrder] = useState<PendingAutoOrder | null>(null);
  const [liveTrades, setLiveTrades] = useState<ClosedTrade[]>([]);
  const [orders, setOrders] = useState<ExecutionOrderRecord[]>([]);
  const [reconciliation, setReconciliation] = useState<PaperReconciliationReport | null>(null);
  const [healthDependencies, setHealthDependencies] = useState<
    Record<string, HealthDependencyEntry> | null
  >(null);
  const [riskEvents, setRiskEvents] = useState<RiskEventRecord[]>([]);
  const [credentials, setCredentials] = useState<CredentialsStatus | null>(null);
  const [exchangeConnectors, setExchangeConnectors] = useState<ExchangeConnectorStatus[]>([]);
  const [consensusMedianPrice, setConsensusMedianPrice] = useState<number | null>(null);
  const [maxDispersionBps, setMaxDispersionBps] = useState<number | null>(null);
  const [exchangesProbedAt, setExchangesProbedAt] = useState<number | null>(null);
  const [loadingExchanges, setLoadingExchanges] = useState<boolean>(false);
  const [verifyingExchangeId, setVerifyingExchangeId] = useState<ExchangeId | null>(null);
  const [lastExchangeVerification, setLastExchangeVerification] =
    useState<ExchangeVerificationResult | null>(null);
  const [liveModalOpen, setLiveModalOpen] = useState<boolean>(false);
  const [schemaVersion, setSchemaVersion] = useState<number | null>(null);
  const [systemLogs, setSystemLogs] = useState<SystemLogItem[]>([]);
  const [equityHistory, setEquityHistory] = useState<number[]>([
    DEFAULT_STRATEGY_CONFIG.initialCapital,
  ]);
  const [manualRejectionReason, setManualRejectionReason] = useState<string | null>(null);
  const [liquidityToast, setLiquidityToast] = useState<{
    dispersionBps: number;
    triggeredAt: number;
  } | null>(null);
  const dismissedDispersionProbeRef = useRef<number | null>(null);

  // Gemini Advisory State
  const [geminiAdvisory, setGeminiAdvisory] = useState<GeminiAdvisoryResponse | null>(null);
  const [geminiLoading, setGeminiLoading] = useState<boolean>(false);

  const [cycleHistory, setCycleHistory] = useState<PipelineCycle[]>([]);
  const [currentCycle, setCurrentCycle] = useState<PipelineCycle | null>(null);
  const [activeStage, setActiveStage] = useState<PipelineStage>('INGEST_MARKET');

  // 3D War Room Controls
  const [selectedAgentId, setSelectedAgentId] = useState<AgentId | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [simSpeed, setSimSpeed] = useState<number>(1);
  const [activePreset, setActivePreset] = useState<CameraPreset>('overview');
  const [hologramLayer, setHologramLayer] = useState<HologramLayerMode>('ALL');
  const [aiDirector, setAiDirector] = useState<boolean>(false);
  const [cameraRequest, setCameraRequest] = useState<{
    preset: CameraPreset;
    agentId?: AgentId | null;
    seq: number;
  } | null>(null);

  const cycleCounterRef = useRef<number>(1);
  const stageIdxRef = useRef<number>(0);
  const liveSnapshotRef = useRef<LiveFeedSnapshot | null>(null);
  const configReqSeqRef = useRef<number>(0);
  const pendingLimitPositionsRef = useRef<Map<string, Position>>(new Map());
  const tp1SubmittedPosIdRef = useRef<string | null>(null);
  const closedSubmittedPosIdRef = useRef<string | null>(null);
  const lastEvaluatedClosedCandleRef = useRef<number>(0);
  const lastProtectiveTriggerAtRef = useRef<number>(0);
  const stateHydrationPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const botRunningRef = useRef<boolean>(botRunning);
  botRunningRef.current = botRunning;
  const executeCycleStepRef = useRef<
    (advanceCandle: boolean, scenarioOverride?: MarketScenario) => void
  >(() => {});

  const stateRef = useRef({
    candles,
    fundingRate,
    equity,
    accountState,
    activePosition,
    pendingAutoOrder,
    config,
    scenario,
    dataSource,
    feedHealth,
    bestBid,
    bestAsk,
    liveOrderbookImbalance,
    aggTradeCvdDelta,
    reconciliation,
    htfContext,
    liveTrades,
  });
  stateRef.current = {
    candles,
    fundingRate,
    equity,
    accountState,
    activePosition,
    pendingAutoOrder,
    config,
    scenario,
    dataSource,
    feedHealth,
    bestBid,
    bestAsk,
    liveOrderbookImbalance,
    aggTradeCvdDelta,
    reconciliation,
    htfContext,
    liveTrades,
  };

  const authSessionRef = useRef<{
    sessionToken: string;
    csrfToken: string;
    expiresAt: number;
  } | null>(null);
  const authInflightRef = useRef<Promise<{
    sessionToken: string;
    csrfToken: string;
    expiresAt: number;
  } | null> | null>(null);

  const ensureOperatorSession = useCallback(async (forceRefresh = false) => {
    const cached = authSessionRef.current;
    if (!forceRefresh && cached && Date.now() < cached.expiresAt - 60_000) {
      return cached;
    }
    if (!forceRefresh && authInflightRef.current) {
      return authInflightRef.current;
    }
    authInflightRef.current = (async () => {
      try {
        const res = await fetch('/api/auth/session', { credentials: 'include' });
        if (!res.ok) return null;
        const data = (await res.json()) as {
          ok?: boolean;
          sessionToken?: string;
          csrfToken?: string;
          expiresAt?: number;
        };
        if (data?.ok && data.sessionToken && data.csrfToken) {
          const next = {
            sessionToken: data.sessionToken,
            csrfToken: data.csrfToken,
            expiresAt: data.expiresAt ?? Date.now() + 10 * 60 * 60 * 1000,
          };
          authSessionRef.current = next;
          return next;
        }
        return null;
      } catch {
        return null;
      } finally {
        authInflightRef.current = null;
      }
    })();
    return authInflightRef.current;
  }, []);

  const operatorFetch = useCallback(
    async (url: string, init: RequestInit): Promise<Response> => {
      const session = await ensureOperatorSession(false);
      const baseHeaders = new Headers(init.headers);
      if (!baseHeaders.has('Content-Type') && init.body) {
        baseHeaders.set('Content-Type', 'application/json');
      }
      if (session) {
        baseHeaders.set('X-Session-Token', session.sessionToken);
        baseHeaders.set('X-CSRF-Token', session.csrfToken);
      }
      let res = await fetch(url, { ...init, credentials: 'include', headers: baseHeaders });
      if (res.status === 401) {
        const refreshed = await ensureOperatorSession(true);
        if (refreshed) {
          const retryHeaders = new Headers(baseHeaders);
          retryHeaders.set('X-Session-Token', refreshed.sessionToken);
          retryHeaders.set('X-CSRF-Token', refreshed.csrfToken);
          res = await fetch(url, { ...init, credentials: 'include', headers: retryHeaders });
        }
      }
      return res;
    },
    [ensureOperatorSession],
  );

  // Sync state transitions to SQLite backend
  const syncServerState = useCallback(
    (payload: {
      accountState?: RiskAccountState;
      activePosition?: Position | null;
      newTrade?: ClosedTrade | null;
      riskEvent?: RiskEventRecord | null;
    }) => {
      void operatorFetch('/api/state/sync', {
        method: 'POST',
        body: JSON.stringify(payload),
      }).catch(() => {});
    },
    [operatorFetch],
  );

  // Dispatch order to Execution Adapter (SIMULATION / PAPER / TESTNET)
  const submitExecutionOrder = useCallback(
    async (params: {
      clientOrderId: string;
      side: 'BUY' | 'SELL';
      positionSide: 'LONG' | 'SHORT';
      orderType?: 'MARKET' | 'LIMIT';
      qtyBtc: number;
      referencePrice: number;
      limitPrice?: number;
      stopLossPrice?: number;
      takeProfitPrice?: number;
      expiresInMs?: number;
      assignedLeverage?: number;
      reduceOnly?: boolean;
      orderRole?: 'ENTRY' | 'TP1_PARTIAL' | 'FINAL_EXIT';
    }): Promise<{ order: ExecutionOrderRecord | null; error: string | null }> => {
      try {
        const res = await operatorFetch('/api/execution/order', {
          method: 'POST',
          body: JSON.stringify({
            ...params,
            mode: stateRef.current.config.executionMode,
            venue: stateRef.current.config.marketVenue,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          order?: ExecutionOrderRecord;
          reconciliation?: PaperReconciliationReport;
        };
        if (data?.order) {
          setOrders((prev) => {
            const withoutDup = prev.filter((o) => o.clientOrderId !== data.order!.clientOrderId);
            return [data.order!, ...withoutDup].slice(0, 50);
          });
        }
        if (data?.reconciliation) {
          setReconciliation(data.reconciliation);
          stateRef.current.reconciliation = data.reconciliation;
        }
        return {
          order: data?.order ?? null,
          error: !res.ok ? (data?.order?.reason ?? data?.error ?? `HTTP ${res.status}`) : null,
        };
      } catch {
        return { order: null, error: 'Lỗi mạng khi gửi lệnh tới server.' };
      }
    },
    [operatorFetch],
  );

  const handleCancelOrder = useCallback(
    async (clientOrderId: string) => {
      try {
        const res = await operatorFetch('/api/execution/cancel', {
          method: 'POST',
          body: JSON.stringify({ clientOrderId }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          order?: ExecutionOrderRecord;
          reconciliation?: PaperReconciliationReport;
        };
        if (data?.order) {
          pendingLimitPositionsRef.current.delete(clientOrderId);
          setOrders((prev) =>
            prev.map((o) => (o.clientOrderId === clientOrderId ? data.order! : o)),
          );
        }
        if (data?.reconciliation) {
          setReconciliation(data.reconciliation);
          stateRef.current.reconciliation = data.reconciliation;
        }
        if (!res.ok || data?.ok === false) {
          setManualRejectionReason(data?.error ?? 'Không thể hủy lệnh chờ trên sàn/server.');
        }
      } catch {
        setManualRejectionReason('Lỗi mạng khi hủy lệnh chờ.');
      }
    },
    [operatorFetch],
  );

  // Hydrate persisted SQLite state + /api/health dependency matrix + operator session on mount
  useEffect(() => {
    let mounted = true;
    void ensureOperatorSession(false);

    stateHydrationPromiseRef.current = fetch('/api/state')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!mounted || !data?.ok) return;
        if (data.config) {
          setConfig(data.config);
          stateRef.current.config = data.config;
        }
        if (data.accountState) {
          setAccountState(data.accountState);
          setEquity(data.accountState.equity);
          stateRef.current.accountState = data.accountState;
          stateRef.current.equity = data.accountState.equity;
        }
        if (data.activePosition !== undefined) {
          setActivePosition(data.activePosition);
          stateRef.current.activePosition = data.activePosition;
        }
        if (Array.isArray(data.trades)) {
          setLiveTrades(data.trades);
          stateRef.current.liveTrades = data.trades;
          const startCap =
            data.config?.initialCapital ?? DEFAULT_STRATEGY_CONFIG.initialCapital;
          const chrono = [...data.trades].sort(
            (a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0),
          );
          if (chrono.length > 0) {
            let running = startCap;
            const rebuilt: number[] = [startCap];
            for (const t of chrono) {
              running = Number((running + (t.pnlUsd ?? 0)).toFixed(2));
              rebuilt.push(running);
            }
            setEquityHistory(rebuilt);
          } else if (typeof data.accountState?.equity === 'number') {
            setEquityHistory([data.accountState.equity]);
          }
        }
        if (Array.isArray(data.orders)) {
          setOrders(data.orders);
        }
        if (data.reconciliation) {
          setReconciliation(data.reconciliation);
          stateRef.current.reconciliation = data.reconciliation;
        }
        if (Array.isArray(data.riskEvents)) {
          setRiskEvents(data.riskEvents);
        }
        if (data.credentials) {
          setCredentials(data.credentials);
        }
        if (Array.isArray(data.systemLogs)) {
          setSystemLogs(data.systemLogs);
        }
      })
      .catch(() => {});

    const fetchHealth = () => {
      fetch('/api/health')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!mounted || !data) return;
          if (data.dependencies) setHealthDependencies(data.dependencies);
          if (data.credentials) setCredentials(data.credentials);
          if (typeof data.schemaVersion === 'number') setSchemaVersion(data.schemaVersion);
        })
        .catch(() => {});
    };
    fetchHealth();
    const healthTimer = window.setInterval(fetchHealth, 15000);

    fetch('/api/exchanges/status?probe=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!mounted || !data?.ok) return;
        if (Array.isArray(data.connectors)) setExchangeConnectors(data.connectors);
        if (typeof data.consensusMedianPrice === 'number') {
          setConsensusMedianPrice(data.consensusMedianPrice);
        }
        if (typeof data.maxDispersionBps === 'number') {
          setMaxDispersionBps(data.maxDispersionBps);
        }
        if (typeof data.probedAt === 'number') {
          setExchangesProbedAt(data.probedAt);
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
      window.clearInterval(healthTimer);
    };
  }, [ensureOperatorSession]);

  useEffect(() => {
    if (
      maxDispersionBps === null ||
      !Number.isFinite(maxDispersionBps) ||
      maxDispersionBps <= DISPERSION_ALERT_THRESHOLD_BPS
    ) {
      dismissedDispersionProbeRef.current = null;
      setLiquidityToast(null);
      return;
    }

    const probeSignature = exchangesProbedAt ?? maxDispersionBps;
    if (dismissedDispersionProbeRef.current === probeSignature) {
      return;
    }

    setLiquidityToast({
      dispersionBps: maxDispersionBps,
      triggeredAt: Date.now(),
    });
  }, [maxDispersionBps, exchangesProbedAt]);

  useEffect(() => {
    if (!liquidityToast) return;
    const timer = window.setTimeout(() => {
      setLiquidityToast(null);
    }, 15000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [liquidityToast]);

  const computeCurrentSpreadBps = (bid: number | null, ask: number | null): number => {
    if (bid === null || ask === null || bid <= 0 || ask < bid) return 0;
    const mid = (bid + ask) / 2;
    return mid > 0 ? ((ask - bid) / mid) * 10000 : 0;
  };

  // Execute one full A-to-Z pipeline cycle
  const executeCycleStep = useCallback(
    (advanceCandle: boolean, scenarioOverride?: MarketScenario) => {
      const s = stateRef.current;
      const activeScenario = scenarioOverride ?? s.scenario;
      const stepNum = cycleCounterRef.current++;
      const useLiveFeed =
        activeScenario === 'auto_live' && s.dataSource !== 'quant_engine_sim';

      let nextCandles = s.candles;
      if (useLiveFeed && liveSnapshotRef.current && liveSnapshotRef.current.candles.length >= 60) {
        nextCandles = liveSnapshotRef.current.candles;
      } else if (advanceCandle && !useLiveFeed) {
        const newCandle = generateNextSimulatedCandle(
          s.candles,
          activeScenario,
          stepNum,
          s.config.tradingTimeframe,
        );
        nextCandles = [...s.candles.slice(-199), newCandle];
        setCandles(nextCandles);
      }

      const liveImb = useLiveFeed
        ? liveSnapshotRef.current?.orderbookImbalance ?? s.liveOrderbookImbalance
        : undefined;
      const liveCvd = useLiveFeed
        ? liveSnapshotRef.current?.aggTradeCvdDelta ?? s.aggTradeCvdDelta
        : null;
      const liveHtf = useLiveFeed
        ? liveSnapshotRef.current?.htfContext ?? s.htfContext
        : undefined;
      const liveFunding =
        useLiveFeed && s.config.marketVenue === 'BINANCE_FUTURES'
          ? liveSnapshotRef.current?.fundingRate ?? s.fundingRate
          : activeScenario !== 'auto_live'
            ? 0.0001
            : null;
      const dataQuality: FeedHealthStatus =
        activeScenario !== 'auto_live'
          ? 'HEALTHY'
          : s.feedHealth?.status ?? (useLiveFeed ? 'HEALTHY' : 'INCOMPLETE');

      const spreadBps = useLiveFeed ? computeCurrentSpreadBps(s.bestBid, s.bestAsk) : 1.5;

      const result = runPipelineCycle({
        cycleId: stepNum,
        candles: nextCandles,
        fundingRate: liveFunding,
        equity: s.equity,
        activePosition: s.activePosition,
        pendingAutoOrder: s.pendingAutoOrder,
        config: s.config,
        scenarioHint: activeScenario,
        liveOrderbookImbalance: liveImb,
        spreadBps,
        realAggTradeCvdDelta: liveCvd,
        htfContext: liveHtf,
        accountState: s.accountState,
        dataQuality,
        slippageRate: s.config.executionMode === 'SIMULATION' ? 0 : DEFAULT_SLIPPAGE_RATE,
        pendingOrdersMarginUsd: s.reconciliation?.pendingOrdersMarginUsd ?? 0,
        recentTrades: s.liveTrades,
      });

      setCurrentCycle(result.cycle);
      setCycleHistory((prev) => [result.cycle, ...prev].slice(0, 30));
      setActivePosition(result.nextPosition);
      stateRef.current.activePosition = result.nextPosition;
      const nextPending = result.nextPendingAutoOrder ?? null;
      setPendingAutoOrder(nextPending);
      stateRef.current.pendingAutoOrder = nextPending;
      setEquity(result.equityAfter);
      stateRef.current.equity = result.equityAfter;

      const syncedAccount: RiskAccountState = {
        ...(result.nextAccountState ?? s.accountState),
        equity: result.equityAfter,
        peakEquity: Math.max(
          (result.nextAccountState ?? s.accountState).peakEquity,
          result.equityAfter,
        ),
      };
      setAccountState(syncedAccount);
      stateRef.current.accountState = syncedAccount;

      // Persist complete A-Z lifecycle: ENTRY -> TP1 Partial Reduce-Only -> Trailing SL -> FINAL_EXIT Reduce-Only
      const openedNewPosition =
        !s.activePosition &&
        result.nextPosition &&
        (result.cycle.actionTaken === 'OPEN_LONG' || result.cycle.actionTaken === 'OPEN_SHORT');

      if (openedNewPosition && result.nextPosition) {
        const filledFromPendingLimit =
          s.pendingAutoOrder !== null && result.nextPosition.id === s.pendingAutoOrder.id;
        tp1SubmittedPosIdRef.current = null;
        closedSubmittedPosIdRef.current = null;
        void submitExecutionOrder({
          clientOrderId: result.nextPosition.id,
          side: result.nextPosition.side === 'LONG' ? 'BUY' : 'SELL',
          positionSide: result.nextPosition.side,
          orderType: filledFromPendingLimit ? 'LIMIT' : 'MARKET',
          limitPrice: filledFromPendingLimit ? result.nextPosition.entryPrice : undefined,
          qtyBtc: result.nextPosition.sizeBtc,
          referencePrice: result.nextPosition.entryPrice,
          stopLossPrice: result.nextPosition.stopLoss,
          takeProfitPrice: result.nextPosition.takeProfit1,
          assignedLeverage:
            result.nextPosition.leverageUsed ?? result.cycle.risk.assignedLeverage,
          orderRole: 'ENTRY',
        }).finally(() => {
          syncServerState({
            accountState: syncedAccount,
            activePosition: result.nextPosition,
          });
        });
      }

      const hitTp1ThisCycle =
        s.activePosition &&
        !s.activePosition.tp1Hit &&
        result.nextPosition?.tp1Hit &&
        result.nextPosition.id === s.activePosition.id;

      if (hitTp1ThisCycle && result.nextPosition && s.activePosition) {
        const closedPartialQty = Number(
          Math.max(0, s.activePosition.remainingBtc - result.nextPosition.remainingBtc).toFixed(4),
        );
        if (closedPartialQty > 0 && tp1SubmittedPosIdRef.current !== result.nextPosition.id) {
          tp1SubmittedPosIdRef.current = result.nextPosition.id;
          void submitExecutionOrder({
            clientOrderId: `${result.nextPosition.id}-TP1`,
            side: result.nextPosition.side === 'LONG' ? 'SELL' : 'BUY',
            positionSide: result.nextPosition.side,
            orderType: 'MARKET',
            qtyBtc: closedPartialQty,
            referencePrice: result.nextPosition.takeProfit1,
            reduceOnly: true,
            orderRole: 'TP1_PARTIAL',
          }).finally(() => {
            syncServerState({
              accountState: syncedAccount,
              activePosition: result.nextPosition,
            });
          });
        } else {
          syncServerState({
            accountState: syncedAccount,
            activePosition: result.nextPosition,
          });
        }
      } else if (
        s.activePosition &&
        result.nextPosition &&
        result.nextPosition.id === s.activePosition.id &&
        result.nextPosition.stopLoss !== s.activePosition.stopLoss
      ) {
        syncServerState({
          accountState: syncedAccount,
          activePosition: result.nextPosition,
        });
      }

      if (result.closedTrade) {
        setLiveTrades((prev) => [result.closedTrade!, ...prev]);
        setEquityHistory((prev) => [...prev, result.equityAfter]);
        if (closedSubmittedPosIdRef.current !== result.closedTrade.id) {
          closedSubmittedPosIdRef.current = result.closedTrade.id;
          const exitQty = s.activePosition
            ? s.activePosition.remainingBtc
            : result.closedTrade.sizeBtc;
          if (exitQty > 0) {
            void submitExecutionOrder({
              clientOrderId: `${result.closedTrade.id}-EXIT`,
              side: result.closedTrade.side === 'LONG' ? 'SELL' : 'BUY',
              positionSide: result.closedTrade.side,
              orderType: 'MARKET',
              qtyBtc: exitQty,
              referencePrice: result.closedTrade.exitPrice,
              reduceOnly: true,
              orderRole: 'FINAL_EXIT',
            }).finally(() => {
              syncServerState({
                accountState: syncedAccount,
                activePosition: result.nextPosition,
                newTrade: result.closedTrade,
              });
            });
          } else {
            syncServerState({
              accountState: syncedAccount,
              activePosition: result.nextPosition,
              newTrade: result.closedTrade,
            });
          }
        } else {
          syncServerState({
            accountState: syncedAccount,
            activePosition: result.nextPosition,
            newTrade: result.closedTrade,
          });
        }
      }
    },
    [submitExecutionOrder, syncServerState],
  );
  executeCycleStepRef.current = executeCycleStep;

  // Hydrate market & subscribe to SSE for selected exchange + venue + trading timeframe
  const selectedVenue = config.marketVenue;
  const selectedExchangeId: ExchangeId = config.exchangeId ?? 'binance';
  const selectedTimeframe: TimeframeKey = config.tradingTimeframe ?? '15m';
  const prevTfRef = useRef<TimeframeKey>(selectedTimeframe);
  const prevExRef = useRef<ExchangeId>(selectedExchangeId);

  useEffect(() => {
    if (prevTfRef.current !== selectedTimeframe || prevExRef.current !== selectedExchangeId) {
      prevTfRef.current = selectedTimeframe;
      prevExRef.current = selectedExchangeId;
      setPendingAutoOrder(null);
      stateRef.current.pendingAutoOrder = null;
      if (
        liveSnapshotRef.current?.timeframe !== selectedTimeframe ||
        liveSnapshotRef.current?.exchangeId !== selectedExchangeId
      ) {
        liveSnapshotRef.current = null;
      }
      if (stateRef.current.scenario !== 'auto_live' || stateRef.current.dataSource === 'quant_engine_sim') {
        const anchor = stateRef.current.candles[stateRef.current.candles.length - 1]?.close ?? 92400;
        const seeded = generateRealisticBTCSeries(120, anchor, 20261115, selectedTimeframe);
        setCandles(seeded);
        stateRef.current.candles = seeded;
      }
    }
  }, [selectedTimeframe, selectedExchangeId]);

  useEffect(() => {
    let mounted = true;
    let eventSource: EventSource | null = null;
    let backfillingHistory = false;

    const hydrateMarketPayload = (
      data: {
        venue?: MarketVenue;
        exchangeId?: ExchangeId;
        source: MarketFeedSource;
        health?: FeedHealthTelemetry;
        candles?: Candle[];
        price?: number;
        change24hPct?: number;
        bestBid?: number;
        bestAsk?: number;
        orderbookImbalance?: number;
        orderbookSource?: 'EXCHANGE_DEPTH' | 'UNAVAILABLE';
        orderbookBids?: OrderbookLevel[];
        orderbookAsks?: OrderbookLevel[];
        aggTradeCvdDelta?: number | null;
        fundingRate?: number | null;
        futuresMetrics?: FuturesMarketMetrics;
        htfContext?: HtfContext;
        updatedAt?: number;
      },
      runInitialCycle: boolean,
    ): boolean => {
      if (data.health?.timeframe && data.health.timeframe !== selectedTimeframe) {
        return false;
      }
      if (!mounted || data.source === 'quant_engine_sim' || !data.candles || data.candles.length < 60) {
        if (data.health) setFeedHealth(data.health);
        return false;
      }
      const latestClose = data.price ?? data.candles[data.candles.length - 1].close;
      const hasDepth =
        data.orderbookSource === 'EXCHANGE_DEPTH' ||
        (Array.isArray(data.orderbookBids) && data.orderbookBids.length > 0);
      const snap: LiveFeedSnapshot = {
        venue: data.venue ?? selectedVenue,
        exchangeId: data.exchangeId ?? data.health?.exchangeId ?? selectedExchangeId,
        timeframe: data.health?.timeframe ?? selectedTimeframe,
        source: data.source,
        health: data.health,
        candles: data.candles,
        price: latestClose,
        change24hPct: data.change24hPct ?? 0,
        bestBid: data.bestBid ?? latestClose,
        bestAsk: data.bestAsk ?? latestClose,
        orderbookImbalance: data.orderbookImbalance ?? 0,
        orderbookSource: hasDepth ? 'EXCHANGE_DEPTH' : 'UNAVAILABLE',
        aggTradeCvdDelta: data.aggTradeCvdDelta ?? null,
        fundingRate: data.fundingRate ?? null,
        futuresMetrics: data.futuresMetrics,
        htfContext: data.htfContext,
        updatedAt: data.updatedAt ?? Date.now(),
      };
      liveSnapshotRef.current = snap;

      if (stateRef.current.scenario === 'auto_live') {
        setDataSource(snap.source);
        stateRef.current.dataSource = snap.source;
        if (snap.health) {
          setFeedHealth(snap.health);
          stateRef.current.feedHealth = snap.health;
        }
        setCandles(snap.candles);
        stateRef.current.candles = snap.candles;
        setLivePrice(snap.price);
        setLiveChange24hPct(snap.change24hPct);
        setBestBid(snap.bestBid);
        stateRef.current.bestBid = snap.bestBid;
        setBestAsk(snap.bestAsk);
        stateRef.current.bestAsk = snap.bestAsk;
        setOrderbookSource(snap.orderbookSource);
        setAggTradeCvdDelta(snap.aggTradeCvdDelta);
        stateRef.current.aggTradeCvdDelta = snap.aggTradeCvdDelta;
        if (Array.isArray(data.orderbookBids) && data.orderbookBids.length > 0) {
          setOrderbookBids(data.orderbookBids);
        }
        if (Array.isArray(data.orderbookAsks) && data.orderbookAsks.length > 0) {
          setOrderbookAsks(data.orderbookAsks);
        }
        const resolvedImb = hasDepth ? snap.orderbookImbalance : undefined;
        setLiveOrderbookImbalance(resolvedImb);
        stateRef.current.liveOrderbookImbalance = resolvedImb;
        setFundingRate(snap.fundingRate);
        stateRef.current.fundingRate = snap.fundingRate;
        setFuturesMetrics(snap.futuresMetrics);
        if (snap.htfContext) {
          setHtfContext(snap.htfContext);
          stateRef.current.htfContext = snap.htfContext;
        }
        setLastTickAt(snap.updatedAt);
      }

      if (runInitialCycle) {
        executeCycleStepRef.current(false);
      }
      return true;
    };

    const applyLiveTick = (tick: {
      venue?: MarketVenue;
      exchangeId?: ExchangeId;
      source?: MarketFeedSource;
      health?: FeedHealthTelemetry;
      price?: number;
      change24hPct?: number;
      bestBid?: number;
      bestAsk?: number;
      orderbookImbalance?: number;
      orderbookSource?: 'EXCHANGE_DEPTH' | 'UNAVAILABLE';
      orderbookBids?: OrderbookLevel[];
      orderbookAsks?: OrderbookLevel[];
      aggTradeCvdDelta?: number | null;
      fundingRate?: number | null;
      futuresMetrics?: FuturesMarketMetrics;
      htfContext?: HtfContext;
      updatedAt?: number;
      latestCandle?: Candle | null;
      matchedPaperOrders?: ExecutionOrderRecord[];
      reconciliation?: PaperReconciliationReport;
    }) => {
      if (!mounted) return;
      if (Array.isArray(tick.matchedPaperOrders) && tick.matchedPaperOrders.length > 0) {
        const matchedMap = new Map(tick.matchedPaperOrders.map((o) => [o.clientOrderId, o]));
        setOrders((prev) => {
          const updated = prev.map((o) => matchedMap.get(o.clientOrderId) ?? o);
          for (const mo of tick.matchedPaperOrders!) {
            if (!prev.some((o) => o.clientOrderId === mo.clientOrderId)) {
              updated.unshift(mo);
            }
          }
          return updated.slice(0, 50);
        });

        // Promote newly filled resting Paper/Simulation Limit order into activePosition
        for (const mo of tick.matchedPaperOrders) {
          if (mo.status === 'CANCELED' || mo.status === 'EXPIRED' || mo.status === 'REJECTED') {
            pendingLimitPositionsRef.current.delete(mo.clientOrderId);
            continue;
          }
          if (
            mo.orderType === 'LIMIT' &&
            (mo.status === 'FILLED' || mo.status === 'SIMULATED') &&
            !stateRef.current.activePosition
          ) {
            const fillPx = mo.executedPrice ?? mo.limitPrice ?? mo.requestedPrice;
            const qty = mo.executedQtyBtc > 0 ? mo.executedQtyBtc : mo.requestedQtyBtc;
            if (fillPx > 0 && qty > 0) {
              const template = pendingLimitPositionsRef.current.get(mo.clientOrderId);
              pendingLimitPositionsRef.current.delete(mo.clientOrderId);
              const s = stateRef.current;
              const isLong = mo.positionSide === 'LONG';
              const atrFallback = Math.max(fillPx * 0.008, 120);
              const slDist = template
                ? Math.abs(template.entryPrice - template.initialStopLoss)
                : atrFallback * 1.4;
              const tp1Dist = template
                ? Math.abs(template.takeProfit1 - template.entryPrice)
                : slDist * 1.45;
              const tp2Dist = template
                ? Math.abs(template.takeProfit2 - template.entryPrice)
                : slDist * 2.55;
              const effLev =
                template?.leverageUsed ??
                (mo.venue === 'BINANCE_SPOT' ? 1 : Math.max(1, s.config.maxLeverage));
              const notional = Number((fillPx * qty).toFixed(2));
              const liqPrice =
                mo.venue === 'BINANCE_FUTURES' && effLev > 1
                  ? Number(
                      (isLong
                        ? Math.max(0.01, fillPx * (1 - 1 / effLev + 0.005))
                        : fillPx * (1 + 1 / effLev - 0.005)
                      ).toFixed(2),
                    )
                  : null;
              const promoted: Position = {
                id: mo.clientOrderId,
                side: mo.positionSide,
                entryPrice: fillPx,
                currentPrice: fillPx,
                stopLoss: Number((isLong ? Math.max(0.01, fillPx - slDist) : fillPx + slDist).toFixed(2)),
                initialStopLoss: Number((isLong ? Math.max(0.01, fillPx - slDist) : fillPx + slDist).toFixed(2)),
                takeProfit1: Number((isLong ? fillPx + tp1Dist : Math.max(0.01, fillPx - tp1Dist)).toFixed(2)),
                takeProfit2: Number((isLong ? fillPx + tp2Dist : Math.max(0.01, fillPx - tp2Dist)).toFixed(2)),
                liquidationPrice: template?.liquidationPrice ?? liqPrice,
                marginUsedUsd: template?.marginUsedUsd ?? Number((notional / effLev).toFixed(2)),
                leverageUsed: effLev,
                sizeBtc: qty,
                remainingBtc: qty,
                notionalUsd: notional,
                tp1Hit: false,
                realizedPartialPnl: -mo.feeUsd,
                feesPaidUsd: mo.feeUsd,
                fundingPaidUsd: 0,
                slippagePaidUsd: 0,
                unrealizedPnl: 0,
                unrealizedPnlPct: 0,
                openedAt: mo.updatedAt,
                openedCandleTime: s.candles[s.candles.length - 1]?.time ?? mo.updatedAt,
                consensusScore: template?.consensusScore ?? 70,
                regime: template?.regime ?? 'Tích lũy Nén Biến động',
                executionMode: mo.mode,
                venue: mo.venue,
              };
              const nextEq = Number((s.equity - mo.feeUsd).toFixed(2));
              const nextAcc: RiskAccountState = {
                ...s.accountState,
                equity: nextEq,
                peakEquity: Math.max(s.accountState.peakEquity, nextEq),
                lastOrderAt: mo.updatedAt,
              };
              stateRef.current.activePosition = promoted;
              stateRef.current.equity = nextEq;
              stateRef.current.accountState = nextAcc;
              setActivePosition(promoted);
              setEquity(nextEq);
              setAccountState(nextAcc);
              syncServerState({
                accountState: nextAcc,
                activePosition: promoted,
              });
            }
          }
        }
      }
      if (tick.reconciliation) {
        setReconciliation(tick.reconciliation);
        stateRef.current.reconciliation = tick.reconciliation;
      }
      if (tick.health?.timeframe && tick.health.timeframe !== selectedTimeframe) return;
      const tickEx = tick.exchangeId ?? tick.health?.exchangeId;
      if (tickEx && tickEx !== (stateRef.current.config.exchangeId ?? 'binance')) return;
      if (tick.health) setFeedHealth(tick.health);
      if (!tick.source || tick.source === 'quant_engine_sim') return;
      if (tick.venue && tick.venue !== stateRef.current.config.marketVenue) return;

      const prevSnap = liveSnapshotRef.current;
      if (
        (!prevSnap ||
          prevSnap.venue !== selectedVenue ||
          prevSnap.exchangeId !== selectedExchangeId ||
          prevSnap.timeframe !== selectedTimeframe ||
          prevSnap.candles.length < 60) &&
        !backfillingHistory
      ) {
        backfillingHistory = true;
        fetch(
          `/api/btc-market?venue=${encodeURIComponent(selectedVenue)}&exchangeId=${encodeURIComponent(selectedExchangeId)}&interval=${encodeURIComponent(selectedTimeframe)}`,
        )
          .then((r) => (r.ok ? r.json() : null))
          .then((payload) => {
            if (payload) hydrateMarketPayload(payload, false);
          })
          .catch(() => {})
          .finally(() => {
            backfillingHistory = false;
          });
      }

      let nextCandles =
        prevSnap?.venue === selectedVenue &&
        prevSnap?.exchangeId === selectedExchangeId &&
        prevSnap?.timeframe === selectedTimeframe
          ? prevSnap.candles
          : [];
      if (tick.latestCandle && Number.isFinite(tick.latestCandle.close)) {
        const incoming = tick.latestCandle;
        const last = nextCandles[nextCandles.length - 1];
        if (last && last.time === incoming.time) {
          nextCandles = [...nextCandles.slice(0, -1), incoming];
        } else if (!last || incoming.time > last.time) {
          nextCandles = [...nextCandles.slice(-199), incoming];
        }
      } else if (typeof tick.price === 'number' && nextCandles.length > 0) {
        const last = nextCandles[nextCandles.length - 1];
        const updatedLast: Candle = {
          ...last,
          close: tick.price,
          high: Math.max(last.high, tick.price),
          low: Math.min(last.low, tick.price),
        };
        nextCandles = [...nextCandles.slice(0, -1), updatedLast];
      }

      const nextPrice =
        typeof tick.price === 'number'
          ? tick.price
          : nextCandles[nextCandles.length - 1]?.close ?? prevSnap?.price ?? 0;
      const tickHasDepth =
        tick.orderbookSource === 'EXCHANGE_DEPTH' ||
        (Array.isArray(tick.orderbookBids) && tick.orderbookBids.length > 0);

      const updatedSnap: LiveFeedSnapshot = {
        venue: tick.venue ?? selectedVenue,
        exchangeId: tickEx ?? selectedExchangeId,
        timeframe: tick.health?.timeframe ?? selectedTimeframe,
        source: tick.source,
        health: tick.health ?? prevSnap?.health,
        candles: nextCandles,
        price: nextPrice,
        change24hPct:
          typeof tick.change24hPct === 'number'
            ? tick.change24hPct
            : prevSnap?.change24hPct ?? 0,
        bestBid: typeof tick.bestBid === 'number' ? tick.bestBid : prevSnap?.bestBid ?? nextPrice,
        bestAsk: typeof tick.bestAsk === 'number' ? tick.bestAsk : prevSnap?.bestAsk ?? nextPrice,
        orderbookImbalance:
          typeof tick.orderbookImbalance === 'number'
            ? tick.orderbookImbalance
            : prevSnap?.orderbookImbalance ?? 0,
        orderbookSource: tick.orderbookSource ?? (tickHasDepth ? 'EXCHANGE_DEPTH' : prevSnap?.orderbookSource ?? 'UNAVAILABLE'),
        aggTradeCvdDelta:
          tick.aggTradeCvdDelta !== undefined
            ? tick.aggTradeCvdDelta
            : prevSnap?.aggTradeCvdDelta ?? null,
        fundingRate:
          tick.fundingRate !== undefined ? tick.fundingRate : prevSnap?.fundingRate ?? null,
        futuresMetrics: tick.futuresMetrics ?? prevSnap?.futuresMetrics,
        htfContext: tick.htfContext ?? prevSnap?.htfContext,
        updatedAt: typeof tick.updatedAt === 'number' ? tick.updatedAt : Date.now(),
      };
      liveSnapshotRef.current = updatedSnap;

      if (stateRef.current.scenario === 'auto_live') {
        setDataSource(updatedSnap.source);
        if (updatedSnap.candles.length >= 60) {
          setCandles(updatedSnap.candles);
        }
        setLivePrice(updatedSnap.price);
        setLiveChange24hPct(updatedSnap.change24hPct);
        setBestBid(updatedSnap.bestBid);
        setBestAsk(updatedSnap.bestAsk);
        setOrderbookSource(updatedSnap.orderbookSource);
        setAggTradeCvdDelta(updatedSnap.aggTradeCvdDelta);
        if (Array.isArray(tick.orderbookBids) && tick.orderbookBids.length > 0) {
          setOrderbookBids(tick.orderbookBids);
        }
        if (Array.isArray(tick.orderbookAsks) && tick.orderbookAsks.length > 0) {
          setOrderbookAsks(tick.orderbookAsks);
        }
        setLiveOrderbookImbalance(
          updatedSnap.orderbookSource === 'EXCHANGE_DEPTH'
            ? updatedSnap.orderbookImbalance
            : undefined,
        );
        setFundingRate(updatedSnap.fundingRate);
        setFuturesMetrics(updatedSnap.futuresMetrics);
        if (updatedSnap.htfContext) {
          setHtfContext(updatedSnap.htfContext);
        }
        setLastTickAt(updatedSnap.updatedAt);

        setActivePosition((prev) => {
          if (!prev) return prev;
          const unrealized =
            prev.side === 'LONG'
              ? (updatedSnap.price - prev.entryPrice) * prev.remainingBtc
              : (prev.entryPrice - updatedSnap.price) * prev.remainingBtc;
          return {
            ...prev,
            currentPrice: updatedSnap.price,
            unrealizedPnl: Number(unrealized.toFixed(2)),
            unrealizedPnlPct:
              prev.notionalUsd > 0
                ? Number(
                    (((unrealized + prev.realizedPartialPnl) / prev.notionalUsd) * 100).toFixed(2),
                  )
                : 0,
          };
        });

        // Immediate event-driven A-Z auto trigger on closed bar or live protective SL/TP touch
        if (botRunningRef.current && updatedSnap.candles.length >= 60) {
          const latestBar = updatedSnap.candles[updatedSnap.candles.length - 1];
          const prevBar = updatedSnap.candles[updatedSnap.candles.length - 2];
          const closedTime =
            latestBar?.isClosed === true ? latestBar.time : (prevBar?.time ?? 0);
          const pos = stateRef.current.activePosition;
          const isLongPos = pos?.side === 'LONG';
          const liveHitStop =
            pos &&
            updatedSnap.price > 0 &&
            (isLongPos ? updatedSnap.price <= pos.stopLoss : updatedSnap.price >= pos.stopLoss);
          const liveHitTp =
            pos &&
            updatedSnap.price > 0 &&
            ((!pos.tp1Hit &&
              (isLongPos ? updatedSnap.price >= pos.takeProfit1 : updatedSnap.price <= pos.takeProfit1)) ||
              (isLongPos ? updatedSnap.price >= pos.takeProfit2 : updatedSnap.price <= pos.takeProfit2));

          const nowMs = Date.now();
          if (
            (liveHitStop || liveHitTp) &&
            nowMs - lastProtectiveTriggerAtRef.current > 1500
          ) {
            lastProtectiveTriggerAtRef.current = nowMs;
            queueMicrotask(() => executeCycleStepRef.current(false));
          } else if (
            stateRef.current.config.autoExecute &&
            closedTime > lastEvaluatedClosedCandleRef.current
          ) {
            lastEvaluatedClosedCandleRef.current = closedTime;
            queueMicrotask(() => executeCycleStepRef.current(false));
          }
        }
      }
    };

    async function bootstrapMarket() {
      let hydratedLive = false;
      let marketData: Parameters<typeof hydrateMarketPayload>[0] | null = null;
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 3500);
        const [res] = await Promise.all([
          fetch(
            `/api/btc-market?venue=${encodeURIComponent(selectedVenue)}&exchangeId=${encodeURIComponent(selectedExchangeId)}&interval=${encodeURIComponent(selectedTimeframe)}`,
            {
              signal: controller.signal,
            },
          ),
          Promise.race([
            stateHydrationPromiseRef.current,
            new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
          ]),
        ]);
        window.clearTimeout(timer);
        if (res.ok && mounted) {
          marketData = await res.json();
          if (marketData && mounted) {
            hydratedLive = hydrateMarketPayload(marketData, true);
          }
        }
      } catch {
        // Fallback remains isolated until SSE completes
      }

      if (mounted && !hydratedLive) {
        executeCycleStep(false);
      }

      if (mounted && typeof EventSource !== 'undefined') {
        eventSource = new EventSource(
          `/api/btc-stream?venue=${encodeURIComponent(selectedVenue)}&exchangeId=${encodeURIComponent(selectedExchangeId)}&interval=${encodeURIComponent(selectedTimeframe)}`,
        );
        eventSource.onmessage = (event) => {
          try {
            const parsed = JSON.parse(event.data);
            applyLiveTick(parsed);
          } catch {
            // Ignore malformed SSE event
          }
        };
      }
    }

    bootstrapMarket();
    return () => {
      mounted = false;
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [executeCycleStep, selectedVenue, selectedExchangeId, selectedTimeframe]);

  // Continuous multi-agent pipeline pacing loop
  useEffect(() => {
    if (!botRunning) return;
    const intervalMs = Math.max(380, Math.round(1350 / simSpeed));
    const timer = window.setInterval(() => {
      const nextStageIdx = (stageIdxRef.current + 1) % STAGE_SEQUENCE.length;
      stageIdxRef.current = nextStageIdx;
      setActiveStage(STAGE_SEQUENCE[nextStageIdx]);

      if (nextStageIdx === 0) {
        executeCycleStep(true);
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [botRunning, simSpeed, executeCycleStep]);

  // Keyboard shortcuts: 'H' toggles Cinema HUD, 'C' toggles Council/Order drawer, '1'..'5' camera modes, 'Escape' closes drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'h') {
        setDockCollapsed((v) => !v);
      } else if (k === 'c') {
        setDrawerOpen((v) => !v);
      } else if (k === '1') {
        setAiDirector(false);
        setActivePreset('overview');
        setSelectedAgentId(null);
        setCameraRequest((prev) => ({ preset: 'overview', seq: (prev?.seq ?? 0) + 1 }));
      } else if (k === '2') {
        setAiDirector(false);
        setActivePreset('command_wall');
        setSelectedAgentId(null);
        setCameraRequest((prev) => ({ preset: 'command_wall', seq: (prev?.seq ?? 0) + 1 }));
      } else if (k === '3') {
        setAiDirector(false);
        setActivePreset('btc_core');
        setSelectedAgentId(null);
        setCameraRequest((prev) => ({ preset: 'btc_core', seq: (prev?.seq ?? 0) + 1 }));
      } else if (k === '4') {
        setAiDirector(false);
        setActivePreset('risk_desk');
        setSelectedAgentId(null);
        setCameraRequest((prev) => ({ preset: 'risk_desk', seq: (prev?.seq ?? 0) + 1 }));
      } else if (k === '5') {
        setAiDirector((v) => !v);
      } else if (e.key === 'Escape') {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSelectAgent = useCallback((agentId: AgentId | null) => {
    setSelectedAgentId(agentId);
    if (agentId) {
      setAiDirector(false);
      setActivePreset('agent_focus');
      setCameraRequest((prev) => ({
        preset: 'agent_focus',
        agentId,
        seq: (prev?.seq ?? 0) + 1,
      }));
    }
  }, []);

  const handleSelectCameraPreset = useCallback((preset: CameraPreset) => {
    setAiDirector(false);
    setActivePreset(preset);
    if (preset !== 'agent_focus') {
      setSelectedAgentId(null);
    }
    setCameraRequest((prev) => ({
      preset,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  const handleToggleAiDirector = useCallback(() => {
    setAiDirector((v) => !v);
  }, []);

  const handleTriggerScan = useCallback(() => {
    stageIdxRef.current = STAGE_SEQUENCE.length - 1;
    setActiveStage('EXECUTION_SYNC');
    executeCycleStep(true);
  }, [executeCycleStep]);

  const handleChangeScenario = useCallback(
    (next: MarketScenario) => {
      setManualRejectionReason(null);
      setScenario(next);
      stateRef.current.scenario = next;

      if (next === 'auto_live' && liveSnapshotRef.current) {
        const snap = liveSnapshotRef.current;
        setDataSource(snap.source);
        if (snap.candles.length >= 60) {
          setCandles(snap.candles);
          stateRef.current.candles = snap.candles;
        }
        setLivePrice(snap.price);
        setLiveChange24hPct(snap.change24hPct);
        setBestBid(snap.bestBid);
        setBestAsk(snap.bestAsk);
        setLiveOrderbookImbalance(snap.orderbookImbalance);
        setFundingRate(snap.fundingRate);
        setFuturesMetrics(snap.futuresMetrics);
        setLastTickAt(snap.updatedAt);
      }

      executeCycleStep(next !== 'auto_live', next);
    },
    [executeCycleStep],
  );

  const handleUpdateConfig = useCallback(
    (nextOrUpdater: StrategyConfig | ((prev: StrategyConfig) => StrategyConfig)) => {
      const prevCfg = stateRef.current.config;
      const nextCfg =
        typeof nextOrUpdater === 'function' ? nextOrUpdater(prevCfg) : nextOrUpdater;
      stateRef.current.config = nextCfg;
      setConfig(nextCfg);
      const capChanged = prevCfg.initialCapital !== nextCfg.initialCapital;
      if (capChanged && stateRef.current.liveTrades.length === 0 && !stateRef.current.activePosition) {
        setEquity(nextCfg.initialCapital);
        stateRef.current.equity = nextCfg.initialCapital;
        setEquityHistory([nextCfg.initialCapital]);
        const updatedAcc: RiskAccountState = {
          ...stateRef.current.accountState,
          equity: nextCfg.initialCapital,
          peakEquity: nextCfg.initialCapital,
          dailyStartEquity: nextCfg.initialCapital,
          weeklyStartEquity: nextCfg.initialCapital,
          dailyPnlUsd: 0,
          weeklyPnlUsd: 0,
        };
        stateRef.current.accountState = updatedAcc;
        setAccountState(updatedAcc);
      }
      const sizingChanged =
        prevCfg.sizingMethod !== nextCfg.sizingMethod ||
        prevCfg.riskPerTradePct !== nextCfg.riskPerTradePct ||
        prevCfg.maxLeverage !== nextCfg.maxLeverage ||
        prevCfg.dynamicLeverageEnabled !== nextCfg.dynamicLeverageEnabled ||
        prevCfg.marketVenue !== nextCfg.marketVenue ||
        prevCfg.minConsensusScore !== nextCfg.minConsensusScore ||
        prevCfg.minRewardRisk !== nextCfg.minRewardRisk ||
        prevCfg.autoTradeProfile !== nextCfg.autoTradeProfile ||
        prevCfg.autoAdjustSlTpByVolatility !== nextCfg.autoAdjustSlTpByVolatility ||
        prevCfg.vetoChoppyMarket !== nextCfg.vetoChoppyMarket ||
        prevCfg.agentWeights !== nextCfg.agentWeights;
      if (sizingChanged && stateRef.current.candles.length >= 25) {
        window.setTimeout(() => {
          executeCycleStepRef.current?.(false);
        }, 0);
      }
      const reqSeq = ++configReqSeqRef.current;
      void operatorFetch('/api/config', {
        method: 'PUT',
        body: JSON.stringify(nextCfg),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((res) => {
          if (reqSeq === configReqSeqRef.current) {
            if (res?.config) {
              stateRef.current.config = res.config;
              setConfig(res.config);
            }
            if (res?.accountState) {
              stateRef.current.accountState = res.accountState;
              stateRef.current.equity = res.accountState.equity;
              setAccountState(res.accountState);
              setEquity(res.accountState.equity);
            }
          }
        })
        .catch(() => {});
    },
    [operatorFetch],
  );

  const handleChangeTimeframe = useCallback(
    (nextTf: TimeframeKey) => {
      handleUpdateConfig((prev) => ({
        ...prev,
        tradingTimeframe: nextTf,
      }));
    },
    [handleUpdateConfig],
  );

  const handleToggleAutoExecute = useCallback(() => {
    handleUpdateConfig((prev) => ({
      ...prev,
      autoExecute: !prev.autoExecute,
    }));
  }, [handleUpdateConfig]);

  const applyExecutionModeImmediate = useCallback(
    (nextMode: ExecutionMode) => {
      handleUpdateConfig((prev) => ({
        ...prev,
        executionMode: nextMode,
      }));
      if (nextMode === 'PAPER' || nextMode === 'TESTNET' || nextMode === 'LIVE') {
        if (stateRef.current.scenario !== 'auto_live') {
          setScenario('auto_live');
          stateRef.current.scenario = 'auto_live';
        }
      }
    },
    [handleUpdateConfig],
  );

  const handleSelectExecutionMode = useCallback(
    (nextMode: ExecutionMode) => {
      if (nextMode === 'LIVE') {
        setLiveModalOpen(true);
        return;
      }
      applyExecutionModeImmediate(nextMode);
    },
    [applyExecutionModeImmediate],
  );

  const handleSelectExchangeFeed = useCallback(
    (exchangeId: ExchangeId) => {
      setScenario('auto_live');
      stateRef.current.scenario = 'auto_live';
      handleUpdateConfig((prev) => ({
        ...prev,
        exchangeId,
        marketVenue:
          exchangeId === 'coinbase' || exchangeId === 'kraken' || exchangeId === 'bitget'
            ? 'BINANCE_SPOT'
            : prev.marketVenue,
      }));
    },
    [handleUpdateConfig],
  );

  const handleSwitchToFutures = useCallback(() => {
    setManualRejectionReason(null);
    handleUpdateConfig((prev) => ({
      ...prev,
      marketVenue: 'BINANCE_FUTURES',
      maxLeverage: Math.max(2, prev.maxLeverage || 3),
    }));
  }, [handleUpdateConfig]);

  const handleRefreshAllExchanges = useCallback(async () => {
    setLoadingExchanges(true);
    try {
      const res = await fetch('/api/exchanges/status?probe=1&refresh=1');
      const data = await res.json();
      if (data?.ok) {
        if (Array.isArray(data.connectors)) setExchangeConnectors(data.connectors);
        if (typeof data.consensusMedianPrice === 'number') {
          setConsensusMedianPrice(data.consensusMedianPrice);
        }
        if (typeof data.maxDispersionBps === 'number') {
          setMaxDispersionBps(data.maxDispersionBps);
        }
        if (typeof data.probedAt === 'number') {
          setExchangesProbedAt(data.probedAt);
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoadingExchanges(false);
    }
  }, []);

  const handleVerifyExchange = useCallback(
    async (exchangeId: ExchangeId) => {
      setVerifyingExchangeId(exchangeId);
      try {
        const res = await operatorFetch('/api/exchanges/verify', {
          method: 'POST',
          body: JSON.stringify({ exchangeId }),
        });
        const data = await res.json();
        if (data?.verification) {
          setLastExchangeVerification(data.verification);
        }
        if (Array.isArray(data?.connectors)) {
          setExchangeConnectors(data.connectors);
        }
      } catch {
        // ignore transient errors
      } finally {
        setVerifyingExchangeId(null);
      }
    },
    [operatorFetch],
  );

  const handleToggleEmergencyStop = useCallback(() => {
    const nextActive = !stateRef.current.accountState.emergencyStopActive;
    const nextAcc: RiskAccountState = {
      ...stateRef.current.accountState,
      emergencyStopActive: nextActive,
    };
    setAccountState(nextAcc);
    stateRef.current.accountState = nextAcc;
    if (nextActive) {
      setPendingAutoOrder(null);
      stateRef.current.pendingAutoOrder = null;
    }

    const ev: RiskEventRecord = {
      id: `EV-KILL-${Date.now()}`,
      eventType: 'EMERGENCY_STOP',
      message: nextActive
        ? 'KÍCH HOẠT KILL SWITCH: Khóa toàn bộ lệnh mở mới (Auto & Manual).'
        : 'ĐÃ GỠ KILL SWITCH: Cho phép hệ thống đánh giá lại điều kiện vào lệnh.',
      createdAt: Date.now(),
    };
    setRiskEvents((prev) => [ev, ...prev].slice(0, 40));

    void operatorFetch('/api/risk/emergency-stop', {
      method: 'POST',
      body: JSON.stringify({ active: nextActive }),
    }).catch(() => {});
  }, [operatorFetch]);

  const handleCancelPendingAutoOrder = useCallback(() => {
    const cancelled = stateRef.current.pendingAutoOrder;
    setPendingAutoOrder(null);
    stateRef.current.pendingAutoOrder = null;
    if (cancelled) {
      setCurrentCycle((prev) =>
        prev
          ? {
              ...prev,
              pendingAutoOrder: null,
              actionTaken: 'NO_SETUP',
              actionNote: `Người vận hành đã hủy lệnh chờ Pullback Maker ${cancelled.side} @ $${cancelled.limitPrice.toLocaleString('en-US')}.`,
            }
          : prev,
      );
    }
  }, []);

  const handleResetSession = useCallback(() => {
    const cap = stateRef.current.config.initialCapital;
    const freshAcc = createInitialRiskAccountState(cap);
    pendingLimitPositionsRef.current.clear();
    tp1SubmittedPosIdRef.current = null;
    closedSubmittedPosIdRef.current = null;
    lastEvaluatedClosedCandleRef.current = 0;
    stateRef.current.accountState = freshAcc;
    stateRef.current.equity = cap;
    stateRef.current.activePosition = null;
    stateRef.current.pendingAutoOrder = null;
    stateRef.current.liveTrades = [];
    setAccountState(freshAcc);
    setEquity(cap);
    setActivePosition(null);
    setPendingAutoOrder(null);
    setLiveTrades([]);
    setOrders([]);
    setRiskEvents([]);
    setEquityHistory([cap]);
    setManualRejectionReason(null);

    void operatorFetch('/api/risk/reset', {
      method: 'POST',
      body: JSON.stringify({ initialCapital: cap }),
    }).catch(() => {});
  }, [operatorFetch]);

  // Manual LONG / SHORT strictly gated by Risk Guardian WITHOUT consensus inflation (supports MARKET + LIMIT)
  const handleOpenManualOrder = useCallback(
    async (
      side: 'LONG' | 'SHORT',
      options?: { orderType: 'MARKET' | 'LIMIT'; limitPrice?: number },
    ) => {
      const s = stateRef.current;
      if (s.activePosition) return;
      const orderType = options?.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
      const limitPrice = options?.limitPrice;
      if (orderType === 'LIMIT' && (!limitPrice || !Number.isFinite(limitPrice) || limitPrice <= 0)) {
        setManualRejectionReason('Giá Limit phải lớn hơn 0 USDT.');
        return;
      }

      const stepNum = cycleCounterRef.current++;
      const useLiveFeed =
        s.scenario === 'auto_live' && s.dataSource !== 'quant_engine_sim';
      const liveImb = useLiveFeed
        ? liveSnapshotRef.current?.orderbookImbalance ?? s.liveOrderbookImbalance
        : undefined;
      const liveCvd = useLiveFeed
        ? liveSnapshotRef.current?.aggTradeCvdDelta ?? s.aggTradeCvdDelta
        : null;
      const liveHtf = useLiveFeed
        ? liveSnapshotRef.current?.htfContext ?? s.htfContext
        : undefined;
      const spreadBps = useLiveFeed ? computeCurrentSpreadBps(s.bestBid, s.bestAsk) : 1.5;
      const dataQuality: FeedHealthStatus =
        s.scenario !== 'auto_live'
          ? 'HEALTHY'
          : s.feedHealth?.status ?? (useLiveFeed ? 'HEALTHY' : 'INCOMPLETE');

      const result = createManualPosition({
        id: `TRD-${stepNum.toString().padStart(4, '0')}`,
        side,
        orderType,
        limitPrice,
        candles: s.candles,
        fundingRate: s.config.marketVenue === 'BINANCE_FUTURES' ? s.fundingRate : null,
        equity: s.equity,
        config: s.config,
        scenarioHint: s.scenario,
        liveOrderbookImbalance: liveImb,
        spreadBps,
        realAggTradeCvdDelta: liveCvd,
        htfContext: liveHtf,
        accountState: s.accountState,
        dataQuality,
        hasActivePosition: Boolean(s.activePosition),
        slippageRate: s.config.executionMode === 'SIMULATION' ? 0 : DEFAULT_SLIPPAGE_RATE,
        pendingOrdersMarginUsd: s.reconciliation?.pendingOrdersMarginUsd ?? 0,
      });

      if (!result.approved || !result.position) {
        const reason =
          result.rejectionReason ?? 'Risk Guardian từ chối lệnh thủ công do không đạt chuẩn an toàn.';
        setManualRejectionReason(reason);
        const ev: RiskEventRecord = {
          id: `EV-MAN-${Date.now()}`,
          eventType: 'MANUAL_REJECTED',
          message: `Từ chối lệnh thủ công ${side}: ${reason}`,
          createdAt: Date.now(),
        };
        setRiskEvents((prev) => [ev, ...prev].slice(0, 40));
        syncServerState({ riskEvent: ev });
        return;
      }

      setManualRejectionReason(null);
      const refPrice = s.candles[s.candles.length - 1]?.close ?? result.position.entryPrice;
      const isRestingLimit =
        orderType === 'LIMIT' &&
        limitPrice !== undefined &&
        ((side === 'LONG' && limitPrice < refPrice) || (side === 'SHORT' && limitPrice > refPrice));

      if (isRestingLimit && limitPrice !== undefined) {
        pendingLimitPositionsRef.current.set(result.position.id, result.position);
        const { order: orderRecord, error: orderError } = await submitExecutionOrder({
          clientOrderId: result.position.id,
          side: side === 'LONG' ? 'BUY' : 'SELL',
          positionSide: side,
          orderType: 'LIMIT',
          qtyBtc: result.position.sizeBtc,
          referencePrice: refPrice,
          limitPrice,
          stopLossPrice: result.position.stopLoss,
          takeProfitPrice: result.position.takeProfit1,
          expiresInMs: 3600_000,
          assignedLeverage:
            result.position.leverageUsed ?? result.riskEvaluation.assignedLeverage,
          orderRole: 'ENTRY',
        });

        if (!orderRecord || orderRecord.status === 'REJECTED') {
          pendingLimitPositionsRef.current.delete(result.position.id);
          const rejectMsg =
            orderRecord?.reason ?? orderError ?? 'Server từ chối đặt lệnh chờ LIMIT.';
          setManualRejectionReason(rejectMsg);
          const ev: RiskEventRecord = {
            id: `EV-MAN-SRV-${Date.now()}`,
            eventType: 'MANUAL_REJECTED',
            message: `Từ chối Limit ${side}: ${rejectMsg}`,
            createdAt: Date.now(),
          };
          setRiskEvents((prev) => [ev, ...prev].slice(0, 40));
          return;
        }

        // Handle edge case where price crossed Limit during dispatch and filled immediately
        if (orderRecord.status === 'FILLED' || orderRecord.status === 'SIMULATED') {
          pendingLimitPositionsRef.current.delete(result.position.id);
          tp1SubmittedPosIdRef.current = null;
          closedSubmittedPosIdRef.current = null;
          const fillPx = orderRecord.executedPrice ?? result.position.entryPrice;
          const isLong = side === 'LONG';
          const slDist = Math.abs(result.position.entryPrice - result.position.initialStopLoss);
          const tp1Dist = Math.abs(result.position.takeProfit1 - result.position.entryPrice);
          const tp2Dist = Math.abs(result.position.takeProfit2 - result.position.entryPrice);
          const qty = orderRecord.executedQtyBtc > 0 ? orderRecord.executedQtyBtc : result.position.sizeBtc;
          const effLev =
            result.position.leverageUsed ??
            (s.config.marketVenue === 'BINANCE_SPOT' ? 1 : Math.max(1, s.config.maxLeverage));
          const notional = Number((fillPx * qty).toFixed(2));
          const liqPrice =
            s.config.marketVenue === 'BINANCE_FUTURES' && effLev > 1
              ? Number(
                  (isLong
                    ? Math.max(0.01, fillPx * (1 - 1 / effLev + 0.005))
                    : fillPx * (1 + 1 / effLev - 0.005)
                  ).toFixed(2),
                )
              : null;
          const nextSl = Number((isLong ? Math.max(0.01, fillPx - slDist) : fillPx + slDist).toFixed(2));
          const promoted: Position = {
            ...result.position,
            entryPrice: fillPx,
            currentPrice: fillPx,
            sizeBtc: qty,
            remainingBtc: qty,
            notionalUsd: notional,
            marginUsedUsd: Number((notional / effLev).toFixed(2)),
            liquidationPrice: liqPrice,
            stopLoss: nextSl,
            initialStopLoss: nextSl,
            takeProfit1: Number((isLong ? fillPx + tp1Dist : Math.max(0.01, fillPx - tp1Dist)).toFixed(2)),
            takeProfit2: Number((isLong ? fillPx + tp2Dist : Math.max(0.01, fillPx - tp2Dist)).toFixed(2)),
            feesPaidUsd: orderRecord.feeUsd,
            realizedPartialPnl: -orderRecord.feeUsd,
          };
          const nextEq = Number((s.equity - orderRecord.feeUsd).toFixed(2));
          const nextAcc: RiskAccountState = {
            ...s.accountState,
            equity: nextEq,
            peakEquity: Math.max(s.accountState.peakEquity, nextEq),
            lastOrderAt: promoted.openedAt,
          };
          setEquity(nextEq);
          stateRef.current.equity = nextEq;
          setAccountState(nextAcc);
          stateRef.current.accountState = nextAcc;
          setActivePosition(promoted);
          stateRef.current.activePosition = promoted;
          syncServerState({ accountState: nextAcc, activePosition: promoted });
          return;
        }

        setActiveStage('EXECUTION_SYNC');
        stageIdxRef.current = STAGE_SEQUENCE.length - 1;
        setCurrentCycle((prev) => {
          if (!prev) return prev;
          const updated: PipelineCycle = {
            ...prev,
            cycleId: stepNum,
            stage: 'EXECUTION_SYNC',
            actionNote: `Đặt lệnh chờ LIMIT ${side} ${result.position!.sizeBtc} BTC @ $${limitPrice.toLocaleString('en-US')} (${orderRecord.status}).`,
          };
          setCycleHistory((hist) => [updated, ...hist].slice(0, 30));
          return updated;
        });
        return;
      }

      const newPos = result.position;
      const nextEq = result.equityAfter;
      const nextAcc: RiskAccountState = {
        ...s.accountState,
        equity: nextEq,
        lastOrderAt: newPos.openedAt,
      };
      tp1SubmittedPosIdRef.current = null;
      closedSubmittedPosIdRef.current = null;

      setEquity(nextEq);
      stateRef.current.equity = nextEq;
      setAccountState(nextAcc);
      stateRef.current.accountState = nextAcc;
      setActivePosition(newPos);
      stateRef.current.activePosition = newPos;
      setActiveStage('EXECUTION_SYNC');
      stageIdxRef.current = STAGE_SEQUENCE.length - 1;

      void submitExecutionOrder({
        clientOrderId: newPos.id,
        side: side === 'LONG' ? 'BUY' : 'SELL',
        positionSide: side,
        orderType,
        qtyBtc: newPos.sizeBtc,
        referencePrice: newPos.entryPrice,
        limitPrice,
        stopLossPrice: newPos.stopLoss,
        takeProfitPrice: newPos.takeProfit1,
        assignedLeverage: newPos.leverageUsed ?? result.riskEvaluation.assignedLeverage,
        orderRole: 'ENTRY',
      }).finally(() => {
        syncServerState({
          accountState: nextAcc,
          activePosition: newPos,
        });
      });

      setCurrentCycle((prev) => {
        if (!prev) return prev;
        const updated: PipelineCycle = {
          ...prev,
          cycleId: stepNum,
          stage: 'EXECUTION_SYNC',
          actionTaken: side === 'LONG' ? 'OPEN_LONG' : 'OPEN_SHORT',
          actionNote: `Khớp lệnh thủ công ${side} ${newPos.sizeBtc} BTC @ $${newPos.entryPrice.toLocaleString('en-US')} (${newPos.leverageUsed ?? result.riskEvaluation.assignedLeverage}x) · SL $${newPos.stopLoss.toLocaleString('en-US')}.`,
        };
        setCycleHistory((hist) => [updated, ...hist].slice(0, 30));
        return updated;
      });
    },
    [submitExecutionOrder, syncServerState],
  );

  const handleClosePosition = useCallback(
    (closeRatio: 0.5 | 1) => {
      const s = stateRef.current;
      const prevPos = s.activePosition;
      if (!prevPos) return;

      const useLiveFeed =
        s.scenario === 'auto_live' && s.dataSource !== 'quant_engine_sim';
      const exitPrice =
        useLiveFeed && liveSnapshotRef.current?.price
          ? liveSnapshotRef.current.price
          : s.candles[s.candles.length - 1]?.close ?? prevPos.currentPrice;

      const res = closePositionAtMarket({
        position: prevPos,
        exitPrice,
        equity: s.equity,
        closeRatio,
        useBreakEvenAfterTp1: s.config.useBreakEvenAfterTp1,
        slippageRate: s.config.executionMode === 'SIMULATION' ? 0 : DEFAULT_SLIPPAGE_RATE,
      });

      setActivePosition(res.nextPosition);
      stateRef.current.activePosition = res.nextPosition;
      setEquity(res.equityAfter);
      stateRef.current.equity = res.equityAfter;

      let nextAcc: RiskAccountState = {
        ...s.accountState,
        equity: res.equityAfter,
        peakEquity: Math.max(s.accountState.peakEquity, res.equityAfter),
      };

      let dispatchedOrderPromise: Promise<unknown> | null = null;

      if (closeRatio === 0.5 && res.nextPosition?.tp1Hit) {
        const closedPartialQty = Number(
          Math.max(0, prevPos.remainingBtc - res.nextPosition.remainingBtc).toFixed(4),
        );
        if (closedPartialQty > 0 && tp1SubmittedPosIdRef.current !== prevPos.id) {
          tp1SubmittedPosIdRef.current = prevPos.id;
          dispatchedOrderPromise = submitExecutionOrder({
            clientOrderId: `${prevPos.id}-TP1`,
            side: prevPos.side === 'LONG' ? 'SELL' : 'BUY',
            positionSide: prevPos.side,
            orderType: 'MARKET',
            qtyBtc: closedPartialQty,
            referencePrice: exitPrice,
            reduceOnly: true,
            orderRole: 'TP1_PARTIAL',
          });
        }
        setAccountState(nextAcc);
        stateRef.current.accountState = nextAcc;
      }

      if (res.closedTrade) {
        nextAcc = updateRiskAccountOnTradeClose(
          s.accountState,
          res.closedTrade,
          res.equityAfter,
          s.config,
          Date.now(),
        );
        setAccountState(nextAcc);
        stateRef.current.accountState = nextAcc;
        setLiveTrades((prev) => [res.closedTrade!, ...prev]);
        setEquityHistory((prev) => [...prev, res.equityAfter]);
        if (closedSubmittedPosIdRef.current !== res.closedTrade.id && prevPos.remainingBtc > 0) {
          closedSubmittedPosIdRef.current = res.closedTrade.id;
          dispatchedOrderPromise = submitExecutionOrder({
            clientOrderId: `${res.closedTrade.id}-EXIT`,
            side: res.closedTrade.side === 'LONG' ? 'SELL' : 'BUY',
            positionSide: res.closedTrade.side,
            orderType: 'MARKET',
            qtyBtc: prevPos.remainingBtc,
            referencePrice: res.closedTrade.exitPrice,
            reduceOnly: true,
            orderRole: 'FINAL_EXIT',
          });
        }
      }

      const syncPayload = {
        accountState: nextAcc,
        activePosition: res.nextPosition,
        newTrade: res.closedTrade ?? undefined,
      };
      if (dispatchedOrderPromise) {
        void dispatchedOrderPromise.finally(() => syncServerState(syncPayload));
      } else {
        syncServerState(syncPayload);
      }
    },
    [submitExecutionOrder, syncServerState],
  );

  const activeTfMeta = getTimeframeMeta(config.tradingTimeframe);
  const isUsingLiveStream =
    scenario === 'auto_live' && dataSource !== 'quant_engine_sim';
  const currentPrice =
    isUsingLiveStream && livePrice !== null
      ? livePrice
      : candles[candles.length - 1]?.close ?? 92400;
  const open24h =
    candles[Math.max(0, candles.length - activeTfMeta.barsPer24h)]?.open ?? currentPrice;
  const change24hPct =
    isUsingLiveStream && liveChange24hPct !== null
      ? liveChange24hPct
      : ((currentPrice - open24h) / open24h) * 100;

  const indicators = useMemo(
    () =>
      extractIndicators(
        candles,
        config.marketVenue === 'BINANCE_FUTURES' ? fundingRate : null,
        scenario,
        isUsingLiveStream ? liveOrderbookImbalance : undefined,
        isUsingLiveStream ? htfContext : undefined,
        lastTickAt ?? undefined,
        isUsingLiveStream ? computeCurrentSpreadBps(bestBid, bestAsk) : 1.5,
        isUsingLiveStream ? aggTradeCvdDelta : null,
        config.tradingTimeframe,
      ),
    [
      candles,
      config.marketVenue,
      config.tradingTimeframe,
      fundingRate,
      scenario,
      isUsingLiveStream,
      liveOrderbookImbalance,
      htfContext,
      lastTickAt,
      bestBid,
      bestAsk,
      aggTradeCvdDelta,
    ],
  );

  const handleRequestGeminiAdvisory = useCallback(async () => {
    setGeminiLoading(true);
    try {
      const res = await operatorFetch('/api/ai/analyze', {
        method: 'POST',
        body: JSON.stringify({
          price: currentPrice,
          venue: config.marketVenue,
          regime: currentCycle?.regime ?? 'Tích lũy Nén Biến động',
          indicators,
          councilDirection: currentCycle?.dominantDirection ?? 'NEUTRAL',
          councilScore: currentCycle?.consensusScore ?? 50,
        }),
      });
      const data = await res.json();
      if (data?.advisory) {
        setGeminiAdvisory(data.advisory);
      }
    } catch {
      setGeminiAdvisory({
        configured: false,
        model: null,
        generatedAt: Date.now(),
        verdict: 'UNAVAILABLE',
        confidencePct: 0,
        rationale: 'Không thể kết nối dịch vụ AI Advisory backend.',
        riskWarnings: [],
        disclaimer: 'Chỉ mang tính tham khảo.',
      });
    } finally {
      setGeminiLoading(false);
    }
  }, [currentPrice, config.marketVenue, currentCycle, indicators, operatorFetch]);

  const liveStats = useMemo(
    () =>
      computePerformanceStats(
        config.initialCapital,
        equity + (activePosition ? activePosition.unrealizedPnl : 0),
        liveTrades,
        equityHistory,
      ),
    [config.initialCapital, equity, activePosition, liveTrades, equityHistory],
  );

  const liquidationHeatmap = useMemo(
    () =>
      computeMultiTimeframeLiquidationHeatmap({
        candles,
        price: currentPrice,
        indicators,
        timeframe: config.tradingTimeframe,
        htfContext: isUsingLiveStream ? htfContext : undefined,
        futuresMetrics: isUsingLiveStream ? futuresMetrics : undefined,
        orderbookBids: isUsingLiveStream ? orderbookBids : [],
        orderbookAsks: isUsingLiveStream ? orderbookAsks : [],
      }),
    [
      candles,
      currentPrice,
      indicators,
      config.tradingTimeframe,
      isUsingLiveStream,
      htfContext,
      futuresMetrics,
      orderbookBids,
      orderbookAsks,
    ],
  );

  const syncPayload = useMemo(
    () => ({
      candles,
      indicators,
      cycle: currentCycle,
      activeStage,
      selectedAgentId,
      simSpeed,
      hasActivePosition: activePosition !== null,
      positionSide: activePosition?.side ?? null,
      activePosition,
      pendingAutoOrder,
      orderbookBids: isUsingLiveStream ? orderbookBids : [],
      orderbookAsks: isUsingLiveStream ? orderbookAsks : [],
      liquidationHeatmap,
      hologramLayer,
      aiDirector,
      drawerOpen,
      tradingTimeframe: config.tradingTimeframe,
      autoExecute: config.autoExecute,
      autoTradeProfile: config.autoTradeProfile,
    }),
    [
      candles,
      indicators,
      currentCycle,
      activeStage,
      selectedAgentId,
      simSpeed,
      activePosition,
      pendingAutoOrder,
      isUsingLiveStream,
      orderbookBids,
      orderbookAsks,
      liquidationHeatmap,
      hologramLayer,
      aiDirector,
      drawerOpen,
      config.tradingTimeframe,
      config.autoExecute,
      config.autoTradeProfile,
    ],
  );

  const dataQualityStatus: FeedHealthStatus =
    scenario !== 'auto_live'
      ? 'HEALTHY'
      : feedHealth?.status ?? (isUsingLiveStream ? 'HEALTHY' : 'INCOMPLETE');

  const standardizedDataStatus: DataClassificationStatus =
    scenario !== 'auto_live'
      ? 'SIMULATED_DATA'
      : feedHealth?.dataStatus ?? indicators.dataStatus;

  return (
    <AppErrorBoundary>
      <div
        className="min-h-[100dvh] w-full bg-[#080C14] text-slate-100 flex flex-col"
        data-bot-state={botRunning ? 'running' : 'paused'}
      >
        <TopBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          botRunning={botRunning}
          onToggleBot={() => setBotRunning((v) => !v)}
        />

        {/* Compact Mobile Navigation Row (only shown on < md viewports, exact h-11 = 44px + h-14 = 56px = 6.25rem) */}
        <nav
          aria-label="Điều hướng di động"
          className="flex md:hidden items-center gap-1 h-11 px-3 bg-[#0A0F1A] border-b border-white/10 overflow-x-auto shrink-0"
        >
          {(
            [
              ['war_room_3d', '3D Agents'],
              ['pipeline_az', 'Quy trình A–Z'],
              ['backtest_journal', 'Backtest'],
              ['strategy_config', 'Cấu hình'],
            ] as Array<[WorkspaceTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === id
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 bg-white/5'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <main className="flex-1 relative">
          {activeTab === 'war_room_3d' && (
            <div className="relative w-full h-[calc(100dvh-6.25rem)] md:h-[calc(100dvh-3.5rem)] min-h-[420px] overflow-hidden">
              <WarRoom3DCanvas
                syncPayload={syncPayload}
                cameraRequest={cameraRequest}
                onSelectAgent={handleSelectAgent}
                onUserOrbitStart={() => setAiDirector(false)}
              />

              {/* Responsive Top Bar Overlay: Telemetry HUD + Council Drawer Toggle (hidden cleanly in Cinema Mode) */}
              {!dockCollapsed && (
              <div className="fixed top-[6.35rem] md:top-16 inset-x-2.5 sm:inset-x-3 md:inset-x-4 z-30 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-2 pointer-events-none">
              <div className="flex flex-col items-start gap-2 max-w-full sm:max-w-[calc(100%-16rem)] min-w-0 pointer-events-none">
              <div className="bg-[#0C121E]/95 border border-white/12 rounded-xl px-2.5 md:px-3.5 py-1.5 md:py-2 max-w-full shadow-xl pointer-events-auto self-start">
                <div className="flex flex-wrap items-center gap-1.5 mb-1 text-[10px] font-mono">
                  <span
                    data-testid="data-integrity-badge"
                    className={`px-1.5 py-0.5 rounded border font-semibold ${
                      standardizedDataStatus === 'SIMULATED_DATA'
                        ? 'border-amber-500/40 text-amber-300 bg-amber-500/10'
                        : standardizedDataStatus === 'LIVE_DATA'
                          ? 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
                          : 'border-rose-500/40 text-rose-300 bg-rose-500/10'
                    }`}
                  >
                    {standardizedDataStatus}
                  </span>
                  <span className="hidden sm:inline-block px-1.5 py-0.5 rounded border border-white/15 text-slate-300">
                    {`${
                      selectedExchangeId === 'bybit'
                        ? 'Bybit'
                        : selectedExchangeId === 'okx'
                          ? 'OKX'
                          : selectedExchangeId === 'bitget'
                            ? 'Bitget'
                            : selectedExchangeId === 'coinbase'
                              ? 'Coinbase'
                              : selectedExchangeId === 'kraken'
                                ? 'Kraken'
                                : 'Binance'
                    } ${config.marketVenue === 'BINANCE_FUTURES' ? 'Futures' : 'Spot'}`}
                  </span>
                  <span
                    data-testid="hud-timeframe-badge"
                    className="px-1.5 py-0.5 rounded border border-amber-400/40 bg-amber-500/10 text-amber-300 font-semibold"
                  >
                    {activeTfMeta.shortLabel} · {activeTfMeta.groupLabel}
                  </span>
                  <span
                    data-testid="hud-auto-badge"
                    className={`hidden sm:inline-block px-1.5 py-0.5 rounded border font-semibold ${
                      config.autoExecute
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-white/15 text-slate-400'
                    }`}
                  >
                    AUTO: {config.autoExecute ? 'BẬT' : 'TẮT'}
                  </span>
                  <span
                    data-testid="hud-execution-mode-badge"
                    className={`hidden sm:inline-block px-1.5 py-0.5 rounded border font-semibold ${
                      config.executionMode === 'LIVE' && !credentials?.liveTradingAllowedByEnv
                        ? 'border-rose-500/40 text-rose-300 bg-rose-500/10'
                        : config.executionMode === 'PAPER'
                          ? 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
                          : 'border-white/15 text-sky-300'
                    }`}
                  >
                    {config.executionMode === 'LIVE' && !credentials?.liveTradingAllowedByEnv
                      ? 'LIVE_LOCKED'
                      : config.executionMode}
                  </span>
                  {accountState.emergencyStopActive && (
                    <span className="px-1.5 py-0.5 rounded border border-rose-500/60 bg-rose-500/20 text-rose-300 font-semibold">
                      KILL SWITCH
                    </span>
                  )}

                  {/* Quick Live vs Real-Market Paper Switcher + Top Exchange Feed Selector */}
                  <div className="ml-auto flex items-center gap-1.5">
                    <div
                      role="group"
                      aria-label="Chuyển nhanh chế độ Mô phỏng Giá Thật và Giao dịch Thật"
                      className="flex items-center gap-0.5 bg-[#070B12] p-0.5 rounded border border-white/12"
                    >
                      {(
                        [
                          ['PAPER', 'Paper Thật'],
                          ['SIMULATION', 'Mô phỏng'],
                          ['LIVE', 'LIVE'],
                        ] as Array<[ExecutionMode, string]>
                      ).map(([mId, mLabel]) => {
                        const isAct = config.executionMode === mId;
                        return (
                          <button
                            key={mId}
                            type="button"
                            data-testid={`hud-mode-${mId}`}
                            onClick={() => handleSelectExecutionMode(mId)}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                              isAct
                                ? mId === 'LIVE'
                                  ? 'bg-rose-500 text-white'
                                  : mId === 'PAPER'
                                    ? 'bg-emerald-500 text-slate-950'
                                    : 'bg-amber-500 text-slate-950'
                                : 'text-slate-400 hover:text-slate-100'
                            }`}
                          >
                            {mLabel}
                          </button>
                        );
                      })}
                    </div>

                    <select
                      aria-label="Chọn sàn cung cấp giá thị trường thật"
                      data-testid="hud-exchange-select"
                      value={selectedExchangeId}
                      onChange={(e) => handleSelectExchangeFeed(e.target.value as ExchangeId)}
                      className="bg-[#070B12] border border-white/12 text-amber-300 text-[10px] font-mono font-semibold rounded px-1.5 py-0.5 focus:outline-none focus:border-amber-400 cursor-pointer"
                    >
                      <option value="binance">Binance</option>
                      <option value="bybit">Bybit</option>
                      <option value="okx">OKX</option>
                      <option value="bitget">Bitget</option>
                      <option value="coinbase">Coinbase</option>
                      <option value="kraken">Kraken</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <div>
                    <span
                      data-testid="btc-feed-source"
                      className="text-[10px] text-slate-400 block font-mono tabular-nums"
                    >
                      BTC/USDT · {formatFeedSourceLabel(dataSource, config.marketVenue)}
                      {isUsingLiveStream && lastTickAt
                        ? ` · ${new Date(lastTickAt).toLocaleTimeString('vi-VN', { hour12: false })}`
                        : ''}
                    </span>
                    <div className="flex items-baseline gap-2">
                      <span
                        data-testid="btc-live-price"
                        className="font-mono text-lg sm:text-xl font-bold text-slate-50 tabular-nums"
                      >
                        ${currentPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      <span
                        data-testid="btc-live-change"
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          change24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {change24hPct >= 0 ? '+' : ''}
                        {change24hPct.toFixed(2)}%
                      </span>
                    </div>
                    {isUsingLiveStream && bestBid !== null && bestAsk !== null && (
                      <span
                        data-testid="btc-live-spread"
                        className="hidden sm:block font-mono text-[10px] text-slate-400 tabular-nums mt-0.5"
                      >
                        Bid ${bestBid.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · Ask ${bestAsk.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        {config.marketVenue === 'BINANCE_FUTURES' && futuresMetrics?.markPrice
                          ? ` · Mark $${futuresMetrics.markPrice.toLocaleString('en-US', { maximumFractionDigits: 1 })}`
                          : ''}
                      </span>
                    )}
                  </div>

                  <div className="h-7 w-px bg-white/10 hidden sm:block" aria-hidden="true" />

                  <TrendStrengthMeter indicators={indicators} />

                  <div className="h-7 w-px bg-white/10 hidden sm:block" aria-hidden="true" />

                  <div>
                    <span className="text-[11px] text-slate-400 block">Vốn Phiên ({config.executionMode})</span>
                    <div className="flex items-baseline gap-2">
                      <span
                        data-testid="session-equity-value"
                        className="font-mono text-sm font-semibold text-slate-100 tabular-nums"
                      >
                        ${liveStats.equity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      {liveStats.totalPnlUsd !== 0 && (
                        <span
                          className={`font-mono text-[11px] font-semibold tabular-nums ${
                            liveStats.totalPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {liveStats.totalPnlUsd >= 0 ? '+' : ''}$
                          {liveStats.totalPnlUsd.toLocaleString('en-US', {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 0,
                          })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="hidden sm:block">
                    <span className="text-[11px] text-slate-400 block">
                      {config.marketVenue === 'BINANCE_FUTURES' ? 'Funding / Open Interest' : 'Spot Leverage Cap'}
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-200 tabular-nums">
                      {config.marketVenue === 'BINANCE_FUTURES'
                        ? `${fundingRate !== null ? `${(fundingRate * 100).toFixed(4)}%` : '--'} · OI ${
                            futuresMetrics?.openInterestBtc
                              ? `${Math.round(futuresMetrics.openInterestBtc).toLocaleString('en-US')} BTC`
                              : '--'
                          }`
                        : 'Spot 1x · N/A Funding'}
                    </span>
                  </div>
                </div>
              </div>
              <LiquidationLiquidityDepthPanel
                heatmap={liquidationHeatmap}
                cycle={currentCycle}
                onFocusLiquidityHunter={() => handleSelectAgent('liquidity_hunter')}
                onEnableOrderflowLayer={() => setHologramLayer('ORDERFLOW')}
              />
              </div>

              <PipelineDrawer
                open={drawerOpen}
                inlineTrigger
                onToggleOpen={() => setDrawerOpen((v) => !v)}
                candles={candles}
                indicators={indicators}
                cycle={currentCycle}
                activeStage={activeStage}
                selectedAgentId={selectedAgentId}
                onSelectAgent={handleSelectAgent}
                activePosition={activePosition}
                pendingAutoOrder={pendingAutoOrder}
                currentPrice={currentPrice}
                bestBid={bestBid}
                bestAsk={bestAsk}
                equity={equity}
                accountState={accountState}
                scenario={scenario}
                slippageRate={config.executionMode === 'SIMULATION' ? 0 : DEFAULT_SLIPPAGE_RATE}
                orderbookBids={orderbookBids}
                orderbookAsks={orderbookAsks}
                orderbookImbalance={indicators.orderbookImbalance}
                orderbookSource={isUsingLiveStream ? orderbookSource : 'UNAVAILABLE'}
                liveTrades={liveTrades}
                orders={orders}
                reconciliation={reconciliation}
                isUsingLiveStream={isUsingLiveStream}
                config={config}
                emergencyStopActive={accountState.emergencyStopActive}
                dataQuality={dataQualityStatus}
                manualRejectionReason={manualRejectionReason}
                liveTradingAllowedByEnv={Boolean(credentials?.liveTradingAllowedByEnv)}
                canUseFutures={
                  selectedExchangeId === 'binance' ||
                  selectedExchangeId === 'bybit' ||
                  selectedExchangeId === 'okx'
                }
                onSwitchToFutures={handleSwitchToFutures}
                onSelectExecutionMode={handleSelectExecutionMode}
                onDismissRejection={() => setManualRejectionReason(null)}
                onToggleEmergencyStop={handleToggleEmergencyStop}
                onOpenOrder={handleOpenManualOrder}
                onCancelOrder={handleCancelOrder}
                onCancelPendingAutoOrder={handleCancelPendingAutoOrder}
                onClosePosition={handleClosePosition}
                geminiAdvisory={geminiAdvisory}
                geminiLoading={geminiLoading}
                onRequestGeminiAdvisory={handleRequestGeminiAdvisory}
              />
              </div>
              )}

              <BottomDock
                collapsed={dockCollapsed}
                onToggleCollapse={() => setDockCollapsed((v) => !v)}
                activePreset={activePreset}
                onSelectPreset={handleSelectCameraPreset}
                aiDirector={aiDirector}
                onToggleAiDirector={handleToggleAiDirector}
                hologramLayer={hologramLayer}
                onChangeHologramLayer={setHologramLayer}
                simSpeed={simSpeed}
                onChangeSpeed={setSimSpeed}
                scenario={scenario}
                onChangeScenario={handleChangeScenario}
                timeframe={config.tradingTimeframe ?? '15m'}
                onChangeTimeframe={handleChangeTimeframe}
                autoExecute={Boolean(config.autoExecute)}
                onToggleAutoExecute={handleToggleAutoExecute}
                onTriggerScan={handleTriggerScan}
              />
            </div>
          )}

          {activeTab === 'pipeline_az' && (
            <PipelineDeepDiveView
              cycle={currentCycle}
              activeStage={activeStage}
              indicators={indicators}
              candles={candles}
              htfContext={htfContext}
              futuresMetrics={futuresMetrics}
              orderbookBids={orderbookBids}
              orderbookAsks={orderbookAsks}
              cycleHistory={cycleHistory}
              riskEvents={riskEvents}
              healthTelemetry={feedHealth}
              timeframe={config.tradingTimeframe}
              activePosition={activePosition}
              pendingAutoOrder={pendingAutoOrder}
              config={config}
              onTriggerScan={handleTriggerScan}
            />
          )}

          {activeTab === 'backtest_journal' && (
            <BacktestJournalView
              config={config}
              liveTrades={liveTrades}
              equityHistory={equityHistory}
              currentEquity={Number(
                (equity + (activePosition ? activePosition.unrealizedPnl : 0)).toFixed(2),
              )}
              activePosition={activePosition}
              onApplyCalibratedConfig={(patch) =>
                handleUpdateConfig((prev) => ({
                  ...prev,
                  ...patch,
                  agentWeights: patch.agentWeights ? { ...patch.agentWeights } : prev.agentWeights,
                }))
              }
            />
          )}

          {activeTab === 'strategy_config' && (
            <StrategyConfigView
              config={config}
              onUpdateConfig={handleUpdateConfig}
              accountState={accountState}
              credentials={credentials}
              exchangeConnectors={exchangeConnectors}
              consensusMedianPrice={consensusMedianPrice}
              maxDispersionBps={maxDispersionBps}
              exchangesProbedAt={exchangesProbedAt}
              loadingExchanges={loadingExchanges}
              verifyingExchangeId={verifyingExchangeId}
              lastExchangeVerification={lastExchangeVerification}
              onSelectExecutionMode={handleSelectExecutionMode}
              onSelectExchangeFeed={handleSelectExchangeFeed}
              onRefreshAllExchanges={handleRefreshAllExchanges}
              onVerifyExchange={handleVerifyExchange}
              healthDependencies={healthDependencies}
              reconciliation={reconciliation}
              schemaVersion={schemaVersion}
              systemLogs={systemLogs}
              cycleHistory={cycleHistory}
              orders={orders}
              candles={candles}
              liveTrades={liveTrades}
              onToggleEmergencyStop={handleToggleEmergencyStop}
              onResetSession={handleResetSession}
            />
          )}
        </main>

        <TradingModeModal
          open={liveModalOpen}
          onClose={() => setLiveModalOpen(false)}
          activeExchangeId={selectedExchangeId}
          connector={exchangeConnectors.find((c) => c.exchangeId === selectedExchangeId) ?? null}
          liveTradingAllowedByEnv={Boolean(credentials?.liveTradingAllowedByEnv)}
          emergencyStopActive={accountState.emergencyStopActive}
          onConfirmLive={() => applyExecutionModeImmediate('LIVE')}
          onSwitchToPaper={() => applyExecutionModeImmediate('PAPER')}
          onOpenExchangeConfig={() => setActiveTab('strategy_config')}
        />

        {liquidityToast && (
          <div
            role="alert"
            aria-live="assertive"
            data-testid="liquidity-dispersion-toast"
            className="fixed bottom-44 sm:bottom-24 left-3 right-3 sm:left-4 sm:right-auto sm:w-[376px] z-50 bg-[#0F172A]/95 backdrop-blur-md border border-rose-500/60 rounded-xl p-3.5 shadow-2xl flex items-start gap-3"
          >
            <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-400 shrink-0 mt-0.5">
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-rose-200">
                  Cảnh báo Mất Thanh khoản
                </span>
                <span
                  data-testid="liquidity-dispersion-toast-bps"
                  className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-300 tabular-nums whitespace-nowrap"
                >
                  {liquidityToast.dispersionBps.toFixed(2)} bps &gt; {DISPERSION_ALERT_THRESHOLD_BPS} bps
                </span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                Độ lệch giá BTC liên sàn đạt{' '}
                <span className="font-mono font-semibold text-rose-300">
                  {liquidityToast.dispersionBps.toFixed(2)} bps
                </span>{' '}
                (vượt ngưỡng {DISPERSION_ALERT_THRESHOLD_BPS} bps), báo hiệu thị trường đang mất thanh khoản và rủi ro trượt giá cao.
              </p>
              {activeTab !== 'strategy_config' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('strategy_config')}
                  className="mt-1 inline-flex items-center text-[11px] font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                >
                  Kiểm tra độ lệch các sàn →
                </button>
              )}
            </div>
            <button
              type="button"
              data-testid="liquidity-toast-close"
              aria-label="Đóng cảnh báo mất thanh khoản"
              onClick={() => {
                dismissedDispersionProbeRef.current = exchangesProbedAt ?? maxDispersionBps;
                setLiquidityToast(null);
              }}
              className="p-1.5 -m-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </AppErrorBoundary>
  );
}
