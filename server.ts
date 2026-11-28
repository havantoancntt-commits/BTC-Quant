import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_STRATEGY_CONFIG,
  resolveEffectiveAutoStrategy,
} from './src/engine/multiAgentEngine';
import {
  createInitialRiskAccountState,
  rolloverRiskPeriods,
} from './src/engine/riskManager';
import { computeATR } from './src/engine/indicators';
import {
  buildMultiTimeframeVolatilitySamples,
  resolvePnlHeatmapTimeframes,
  type PnlHeatmapTradeSample,
} from './src/engine/pnlDistributionHeatmap';
import type {
  AutoEntryMode,
  AutoTradeProfile,
  ClosedTrade,
  ExchangeId,
  ExecutionMode,
  HealthDependencyEntry,
  MarketVenue,
  Position,
  RiskAccountState,
  RiskEventRecord,
  SetupGrade,
  StrategyConfig,
  TimeframeKey,
} from './src/engine/types';
import {
  ExchangeExecutionService,
  getExchangeCredentialsStatus,
} from './src/server/exchangeExecutor';
import {
  getMultiExchangeCredentialsSummary,
  MultiExchangeHub,
  VALID_EXCHANGE_IDS,
} from './src/server/exchangeConnectors';
import {
  correlationAndSecurityMiddleware,
  createSimpleRateLimiter,
  isOriginAllowed,
  ServerAuthManager,
  type RequestWithContext,
} from './src/server/auth';
import { generateGeminiQuantAdvisory } from './src/server/geminiAdvisor';
import {
  fetchMultiAssetCorrelationMatrix,
  fetchRealTimeVolatilityIndex,
  MarketDataHub,
} from './src/server/marketDataService';
import { QuantRepository } from './src/server/repository';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

const VALID_VENUES = new Set<MarketVenue>(['BINANCE_SPOT', 'BINANCE_FUTURES']);
const VALID_MODES = new Set<ExecutionMode>(['SIMULATION', 'PAPER', 'TESTNET', 'LIVE']);
const VALID_INTERVALS = new Set<TimeframeKey>(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);
const VALID_AUTO_PROFILES = new Set<AutoTradeProfile>([
  'TIMEFRAME_ADAPTIVE',
  'SNIPER_HIGH_WINRATE',
  'MOMENTUM_FOLLOW',
]);
const VALID_AUTO_ENTRY_MODES = new Set<AutoEntryMode>([
  'ADAPTIVE_HYBRID',
  'PULLBACK_LIMIT',
  'MARKET_IMMEDIATE',
]);
const VALID_SETUP_GRADES = new Set<SetupGrade>(['S+', 'A', 'B', 'C']);

function sanitizeConfigInput(raw: unknown, base: StrategyConfig): StrategyConfig {
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<StrategyConfig>;
  const clamp = (val: unknown, min: number, max: number, fallback: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };

  return {
    initialCapital: clamp(r.initialCapital, 1000, 10000000, base.initialCapital),
    sizingMethod:
      r.sizingMethod === 'ADAPTIVE_QUANT' ||
      r.sizingMethod === 'HALF_KELLY' ||
      r.sizingMethod === 'FIXED_FRACTIONAL'
        ? r.sizingMethod
        : base.sizingMethod,
    riskPerTradePct: clamp(r.riskPerTradePct, 0.25, 3.0, base.riskPerTradePct),
    maxLeverage: clamp(r.maxLeverage, 1, 5, base.maxLeverage),
    dynamicLeverageEnabled:
      typeof r.dynamicLeverageEnabled === 'boolean'
        ? r.dynamicLeverageEnabled
        : (base.dynamicLeverageEnabled ?? true),
    maxDailyLossPct: clamp(r.maxDailyLossPct, 0.5, 15, base.maxDailyLossPct),
    maxWeeklyLossPct: clamp(r.maxWeeklyLossPct, 1, 30, base.maxWeeklyLossPct),
    maxDrawdownPct: clamp(r.maxDrawdownPct, 2, 40, base.maxDrawdownPct),
    maxConsecutiveLosses: Math.round(
      clamp(r.maxConsecutiveLosses, 1, 10, base.maxConsecutiveLosses),
    ),
    cooldownMinutesAfterLoss: Math.round(
      clamp(r.cooldownMinutesAfterLoss, 1, 240, base.cooldownMinutesAfterLoss),
    ),
    maxSpreadBps: clamp(r.maxSpreadBps, 2, 100, base.maxSpreadBps),
    minConsensusScore: Math.round(clamp(r.minConsensusScore, 50, 95, base.minConsensusScore)),
    minRewardRisk: clamp(r.minRewardRisk, 1.2, 5.0, base.minRewardRisk),
    autoExecute: typeof r.autoExecute === 'boolean' ? r.autoExecute : base.autoExecute,
    tradingTimeframe:
      r.tradingTimeframe && VALID_INTERVALS.has(r.tradingTimeframe)
        ? r.tradingTimeframe
        : base.tradingTimeframe,
    autoTradeProfile:
      r.autoTradeProfile && VALID_AUTO_PROFILES.has(r.autoTradeProfile)
        ? r.autoTradeProfile
        : base.autoTradeProfile,
    autoEntryMode:
      r.autoEntryMode && VALID_AUTO_ENTRY_MODES.has(r.autoEntryMode)
        ? r.autoEntryMode
        : (base.autoEntryMode ?? 'ADAPTIVE_HYBRID'),
    autoMinSetupGrade:
      r.autoMinSetupGrade && VALID_SETUP_GRADES.has(r.autoMinSetupGrade)
        ? r.autoMinSetupGrade
        : (base.autoMinSetupGrade ?? 'B'),
    enableTrailingStopAfterTp1:
      typeof r.enableTrailingStopAfterTp1 === 'boolean'
        ? r.enableTrailingStopAfterTp1
        : base.enableTrailingStopAfterTp1,
    autoAdjustSlTpByVolatility:
      typeof r.autoAdjustSlTpByVolatility === 'boolean'
        ? r.autoAdjustSlTpByVolatility
        : (base.autoAdjustSlTpByVolatility ?? true),
    autoCooldownMinutes: Math.round(
      clamp(r.autoCooldownMinutes, 0, 240, base.autoCooldownMinutes),
    ),
    maxDailyAutoTrades: Math.round(
      clamp(r.maxDailyAutoTrades, 1, 100, base.maxDailyAutoTrades),
    ),
    useBreakEvenAfterTp1:
      typeof r.useBreakEvenAfterTp1 === 'boolean'
        ? r.useBreakEvenAfterTp1
        : base.useBreakEvenAfterTp1,
    vetoChoppyMarket:
      typeof r.vetoChoppyMarket === 'boolean' ? r.vetoChoppyMarket : base.vetoChoppyMarket,
    requireClosedCandle:
      typeof r.requireClosedCandle === 'boolean'
        ? r.requireClosedCandle
        : base.requireClosedCandle,
    marketVenue:
      r.marketVenue && VALID_VENUES.has(r.marketVenue) ? r.marketVenue : base.marketVenue,
    exchangeId:
      r.exchangeId && VALID_EXCHANGE_IDS.has(r.exchangeId)
        ? r.exchangeId
        : (base.exchangeId ?? 'binance'),
    executionMode:
      r.executionMode && VALID_MODES.has(r.executionMode) ? r.executionMode : base.executionMode,
    agentWeights: {
      macro_scout: clamp(r.agentWeights?.macro_scout, 0.05, 0.8, base.agentWeights.macro_scout),
      quant_analyst: clamp(
        r.agentWeights?.quant_analyst,
        0.05,
        0.8,
        base.agentWeights.quant_analyst,
      ),
      orderflow_radar: clamp(
        r.agentWeights?.orderflow_radar,
        0.05,
        0.8,
        base.agentWeights.orderflow_radar,
      ),
      liquidity_hunter: clamp(
        r.agentWeights?.liquidity_hunter,
        0.05,
        0.8,
        base.agentWeights.liquidity_hunter ?? 0.15,
      ),
      regime_sentinel: clamp(
        r.agentWeights?.regime_sentinel,
        0.05,
        0.8,
        base.agentWeights.regime_sentinel ?? 0.15,
      ),
    },
  };
}

export function createQuantServerApp(options?: {
  dbPath?: string;
  startMarketFeeds?: boolean;
  sessionSecret?: string;
  exchangeFetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}) {
  const feedsEnabled = options?.startMarketFeeds !== false;
  const app = express();
  const repo = new QuantRepository(options?.dbPath);
  const marketHub = new MarketDataHub();
  const multiExchangeHub = new MultiExchangeHub(options?.exchangeFetch);
  const executor = new ExchangeExecutionService(repo);
  const authManager = new ServerAuthManager(options?.sessionSecret);
  const requireOperatorAuth = authManager.requireRole('OPERATOR');
  const savedConfig = repo.getConfig();
  marketHub.setVenue(savedConfig.marketVenue);
  marketHub.setExchangeId(savedConfig.exchangeId ?? 'binance');
  marketHub.setTimeframe(savedConfig.tradingTimeframe ?? '15m');

  app.use(express.json({ limit: '512kb' }));
  app.use(correlationAndSecurityMiddleware);

  const postLimiter = createSimpleRateLimiter({ maxRequests: 60, windowMs: 60_000 });
  const aiLimiter = createSimpleRateLimiter({ maxRequests: 12, windowMs: 60_000 });

  // Operator Session & CSRF Token Bootstrap (Origin-verified, never leaks secrets)
  app.get('/api/auth/session', (req: RequestWithContext, res) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
    if (!isOriginAllowed(origin, host)) {
      res.status(403).json({
        ok: false,
        code: 'CORS_ORIGIN_DENIED',
        error: 'Origin không được phép cấp phiên thao tác.',
        correlationId: req.correlationId ?? null,
      });
      return;
    }
    const issued = authManager.issueSession('OPERATOR');
    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').toLowerCase();
    const isHttps = req.secure || forwardedProto === 'https';
    res.cookie('aegis_session', issued.sessionToken, {
      httpOnly: true,
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
      path: '/',
      maxAge: 12 * 60 * 60 * 1000,
    });
    res.json({
      ok: true,
      role: issued.role,
      sessionToken: issued.sessionToken,
      csrfToken: issued.csrfToken,
      expiresAt: issued.expiresAt,
      correlationId: req.correlationId ?? null,
    });
  });

  // Readiness Check Endpoint (DB Integrity + Feed Readiness)
  app.get('/api/ready', (req: RequestWithContext, res) => {
    const dbPing = repo.ping();
    const integrity = repo.runIntegrityCheck();
    const activeVenue = marketHub.getVenue();
    const snap = marketHub.getSnapshot(activeVenue);
    const feedOk = !feedsEnabled || ((snap?.health.status === 'HEALTHY') && (snap?.candles.length ?? 0) >= 30);
    const ready = dbPing && integrity.ok && (req.query.strict === '1' ? feedOk : true);
    res.status(ready ? 200 : 503).json({
      ok: ready,
      dbPing,
      dbIntegrity: integrity,
      schemaVersion: repo.getSchemaVersion(),
      feedReady: feedOk,
      correlationId: req.correlationId ?? null,
    });
  });

  // Granular Per-Stream Market Health Endpoint
  app.get('/api/market-health', (req: RequestWithContext, res) => {
    const activeVenue = marketHub.getVenue();
    const snap = marketHub.getSnapshot(activeVenue);
    const health = snap?.health ?? marketHub.getAllHealth()[activeVenue];
    res.json({
      ok: health.status === 'HEALTHY' || !feedsEnabled,
      venue: activeVenue,
      status: health.status,
      dataStatus: health.dataStatus,
      streams: health.streams ?? null,
      crossesRejected: health.crossesRejected ?? 0,
      reconnectCount: health.reconnectCount,
      candlesCount: snap?.candles.length ?? 0,
      allVenues: marketHub.getAllHealth(),
      correlationId: req.correlationId ?? null,
    });
  });

  // Execution & Reconciliation Health Endpoint
  app.get('/api/execution/health', (req: RequestWithContext, res) => {
    const cfg = repo.getConfig();
    const reconcile = executor.getPaperReconciliation();
    const creds = getExchangeCredentialsStatus();
    res.json({
      ok: reconcile.consistent,
      executionMode: cfg.executionMode,
      liveStatus: creds.liveTradingAllowedByEnv ? 'LIVE_ENV_ENABLED' : 'LIVE_LOCKED',
      venue: cfg.marketVenue,
      filters: executor.getCachedFilters(cfg.marketVenue),
      reconciliation: reconcile,
      protectionStatus: executor.getLastProtectionStatus(),
      credentials: creds,
      correlationId: req.correlationId ?? null,
    });
  });

  // Health & Readiness Endpoint with Real Dependency Checks
  app.get('/api/health', (req, res) => {
    const activeVenue = marketHub.getVenue();
    const snap = marketHub.getSnapshot(activeVenue);
    const venueHealth = snap?.health ?? marketHub.getAllHealth()[activeVenue];
    const dbOk = repo.ping();
    const acc = repo.getAccountState();
    const reconcile = executor.getPaperReconciliation();

    const dependencies: Record<string, HealthDependencyEntry> = {
      apiServer: { status: 'HEALTHY', detail: 'Express API đang phản hồi' },
      database: dbOk
        ? { status: 'HEALTHY', detail: 'SQLite WAL sẵn sàng' }
        : { status: 'DOWN', detail: 'Lỗi kết nối SQLite' },
      marketDataRest: !feedsEnabled
        ? { status: 'STANDBY', detail: 'Tắt feed nền (Chế độ kiểm thử)' }
        : snap && snap.candles.length >= 30
          ? { status: 'HEALTHY', detail: `${snap.candles.length} nến · Nguồn ${snap.source}` }
          : { status: 'DEGRADED', detail: 'Đang đồng bộ nến REST từ sàn' },
      marketDataWs: !feedsEnabled
        ? { status: 'STANDBY', detail: 'Tắt WS nền (Chế độ kiểm thử)' }
        : venueHealth.wsConnected
          ? { status: 'HEALTHY', detail: `WS Open · Seq #${venueHealth.sequenceNumber}` }
          : { status: 'DEGRADED', detail: `WS chưa mở (Reconnects: ${venueHealth.reconnectCount})` },
      orderbookFeed: !feedsEnabled
        ? { status: 'STANDBY', detail: 'Orderbook standby' }
        : snap?.orderbookSource === 'EXCHANGE_DEPTH'
          ? { status: 'HEALTHY', detail: `Top-20 Depth sẵn sàng (${snap.orderbookImbalance})` }
          : { status: 'DEGRADED', detail: 'Chưa nhận được sổ lệnh Depth20' },
      fundingFeed:
        activeVenue === 'BINANCE_SPOT'
          ? { status: 'STANDBY', detail: 'Spot 1x không dùng Funding' }
          : snap?.fundingRate !== null && snap?.fundingRate !== undefined
            ? { status: 'HEALTHY', detail: `Funding ${(snap.fundingRate * 100).toFixed(4)}%` }
            : { status: feedsEnabled ? 'DEGRADED' : 'STANDBY', detail: 'Chờ dữ liệu MarkPrice/Funding' },
      agentEngine: { status: 'HEALTHY', detail: 'Hội đồng 8 Agents & Phản biện sẵn sàng' },
      riskEngine: acc.emergencyStopActive
        ? { status: 'DEGRADED', detail: 'Kill Switch đang khóa mở lệnh mới' }
        : { status: 'HEALTHY', detail: 'Khiên VETO & Circuit Breakers đang hoạt động' },
      paperTradingEngine: reconcile.consistent
        ? { status: 'HEALTHY', detail: `Sổ cái cân bằng ($${reconcile.equityUsd.toLocaleString('en-US')})` }
        : { status: 'DEGRADED', detail: `Chênh lệch đối soát $${reconcile.discrepancyUsd.toFixed(2)}` },
      executionEngine: { status: 'HEALTHY', detail: 'Adapter Simulation / Paper / Testnet / Locked Live sẵn sàng' },
    };

    const feedReady = !feedsEnabled || (venueHealth.status === 'HEALTHY' && (snap?.candles.length ?? 0) >= 30);
    const overallOk = dbOk && feedReady;
    const overallStatus = !dbOk ? 'DOWN' : overallOk ? 'HEALTHY' : 'DEGRADED';

    const statusCode = !dbOk || (req.query.strict === '1' && !overallOk) ? 503 : 200;

    res.status(statusCode).json({
      ok: overallOk,
      status: overallStatus,
      venue: activeVenue,
      exchangeId: marketHub.getExchangeId(),
      source: snap?.source ?? 'quant_engine_sim',
      health: venueHealth,
      allVenues: marketHub.getAllHealth(),
      dependencies,
      credentials: {
        ...getExchangeCredentialsStatus(),
        exchanges: getMultiExchangeCredentialsSummary(),
      },
      schemaVersion: repo.getSchemaVersion(),
      updatedAt: snap?.updatedAt ?? Date.now(),
    });
  });

  // Top-6 Multi-Exchange Connectivity Status & Real Live Ticker Probe (zero raw secrets exposed)
  app.get('/api/exchanges/status', async (req: RequestWithContext, res) => {
    const cfg = repo.getConfig();
    const shouldProbe = req.query.probe === '1' || (req.query.probe !== '0' && feedsEnabled);
    if (shouldProbe) {
      const probed = await multiExchangeHub.probeAllQuotes(req.query.refresh === '1');
      res.json({
        ok: true,
        activeExchangeId: cfg.exchangeId ?? marketHub.getExchangeId(),
        executionMode: cfg.executionMode,
        ...probed,
        credentials: {
          ...getExchangeCredentialsStatus(),
          exchanges: getMultiExchangeCredentialsSummary(),
        },
        correlationId: req.correlationId ?? null,
      });
      return;
    }

    res.json({
      ok: true,
      activeExchangeId: cfg.exchangeId ?? marketHub.getExchangeId(),
      executionMode: cfg.executionMode,
      connectors: multiExchangeHub.getConnectorStatuses(),
      consensusMedianPrice: null,
      maxDispersionBps: null,
      probedAt: null,
      credentials: {
        ...getExchangeCredentialsStatus(),
        exchanges: getMultiExchangeCredentialsSummary(),
      },
      correlationId: req.correlationId ?? null,
    });
  });

  // Server-Side Exchange API Key & Live Feed Verification (Operator-authenticated, redacted audit log)
  app.post('/api/exchanges/verify', requireOperatorAuth, postLimiter, async (req: RequestWithContext, res) => {
    const rawId = String((req.body as { exchangeId?: string })?.exchangeId ?? '').toLowerCase() as ExchangeId;
    if (!VALID_EXCHANGE_IDS.has(rawId)) {
      res.status(400).json({ ok: false, error: 'exchangeId không hợp lệ (binance, bybit, okx, bitget, coinbase, kraken).' });
      return;
    }

    const verification = await multiExchangeHub.verifyExchangeConnection(rawId);
    repo.log(
      verification.authAttempted && !verification.authVerified ? 'WARN' : 'INFO',
      'EXCHANGE_CONNECTOR',
      `[${req.correlationId ?? '-'}] Verify ${rawId}: public=${verification.publicFeedOk} auth=${verification.authAttempted ? (verification.authVerified ? 'VERIFIED' : 'FAILED') : 'ENV_MISSING'} (${verification.detail})`,
    );

    res.json({
      ok: true,
      verification,
      connectors: multiExchangeHub.getConnectorStatuses(),
      correlationId: req.correlationId ?? null,
    });
  });

  // Live Spot or Futures Market Snapshot (Multi-Exchange Aware)
  app.get('/api/btc-market', async (req, res) => {
    const requestedVenue = String(req.query.venue || marketHub.getVenue()) as MarketVenue;
    const venue: MarketVenue = VALID_VENUES.has(requestedVenue)
      ? requestedVenue
      : marketHub.getVenue();
    const requestedExchange = String(req.query.exchangeId || marketHub.getExchangeId()) as ExchangeId;
    const exchangeId: ExchangeId = VALID_EXCHANGE_IDS.has(requestedExchange)
      ? requestedExchange
      : marketHub.getExchangeId();
    const requestedInterval = String(req.query.interval || marketHub.getTimeframe()) as TimeframeKey;
    const interval: TimeframeKey = VALID_INTERVALS.has(requestedInterval)
      ? requestedInterval
      : marketHub.getTimeframe();

    const venueChanged = venue !== marketHub.getVenue();
    if (venueChanged) {
      marketHub.setVenue(venue);
    }
    const exchangeChanged = marketHub.setExchangeId(exchangeId);
    const tfChanged = marketHub.setTimeframe(interval);

    if ((venueChanged || exchangeChanged || tfChanged) && feedsEnabled) {
      marketHub.restartWebSocket(venue);
    }

    const current = marketHub.getSnapshot(venue);
    if (
      feedsEnabled &&
      (!current || exchangeChanged || tfChanged || Date.now() - current.updatedAt > 6000)
    ) {
      await Promise.race([
        marketHub.refreshRestSnapshot(venue).catch(() => null),
        new Promise((resolve) => setTimeout(resolve, 2800)),
      ]);
    }

    const snap = marketHub.getSnapshot(venue);
    if (snap && snap.candles.length > 0) {
      executor.matchOpenPaperOrders(snap.price);
      res.json(snap);
      return;
    }

    const emptyHealth = marketHub.getAllHealth()[venue];
    res.json({
      venue,
      exchangeId,
      source: 'quant_engine_sim',
      metadata: {
        symbol: 'BTCUSDT',
        market_type: venue === 'BINANCE_FUTURES' ? 'FUTURES' : 'SPOT',
        timeframe: marketHub.getTimeframe(),
        exchange_timestamp: Date.now(),
        received_timestamp: Date.now(),
        sequence_number: emptyHealth.sequenceNumber,
        data_status: 'UNAVAILABLE',
        quality_flags: ['NO_MARKET_FEED'],
      },
      health: emptyHealth,
      orderbookSource: 'UNAVAILABLE',
      aggTradeCvdDelta: null,
      candles: [],
      updatedAt: Date.now(),
    });
  });

  // Real Historical BTC Klines Loader for Mode B Historical Backtest
  app.get('/api/historical-klines', postLimiter, async (req, res) => {
    const reqVenue = String(req.query.venue || 'BINANCE_SPOT') as MarketVenue;
    const venue: MarketVenue = VALID_VENUES.has(reqVenue) ? reqVenue : 'BINANCE_SPOT';
    const reqInterval = String(req.query.interval || '15m') as TimeframeKey;
    const interval: TimeframeKey = VALID_INTERVALS.has(reqInterval) ? reqInterval : '15m';
    const limit = Math.max(100, Math.min(1000, Number(req.query.limit) || 1000));

    try {
      const data = await marketHub.fetchHistoricalKlines({ venue, interval, limit });
      repo.log(
        'INFO',
        'BACKTEST_DATA',
        `Fetched ${data.candles.length} historical ${interval} candles from ${venue}`,
      );
      res.json({ ok: true, venue, interval, ...data });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load historical BTC klines',
      });
    }
  });

  // Cross-Pair Correlation Matrix (BTC/USDT vs ETH/USDT, SOL/USDT, BNB/USDT, XRP/USDT)
  const correlationCache = new Map<
    string,
    { expiresAt: number; report: Awaited<ReturnType<typeof fetchMultiAssetCorrelationMatrix>> }
  >();
  app.get('/api/market/correlations', async (req, res) => {
    const reqInterval = String(req.query.interval || marketHub.getTimeframe() || '15m') as TimeframeKey;
    const interval: TimeframeKey = VALID_INTERVALS.has(reqInterval) ? reqInterval : '15m';
    const rawWindow = Number(req.query.window || 48);
    const lookbackBars = Number.isFinite(rawWindow)
      ? Math.max(16, Math.min(200, Math.round(rawWindow)))
      : 48;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const cacheKey = `${interval}:${lookbackBars}`;
    const cached = correlationCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      res.json({ ok: true, cached: true, report: cached.report });
      return;
    }

    const activeSnap =
      marketHub.getSnapshot(marketHub.getVenue()) ??
      marketHub.getSnapshot('BINANCE_SPOT') ??
      marketHub.getSnapshot('BINANCE_FUTURES');

    try {
      const report = await fetchMultiAssetCorrelationMatrix({
        interval,
        lookbackBars,
        fallbackCandles: activeSnap?.candles,
        skipRemoteFetch: !feedsEnabled,
      });
      correlationCache.set(cacheKey, {
        expiresAt: Date.now() + 15_000,
        report,
      });
      res.json({ ok: true, cached: false, report });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to compute cross-pair correlations',
      });
    }
  });

  // Real-time 1-Hour Volatility Index & Adaptive SL/TP Telemetry
  const volatilityCache = new Map<
    string,
    { expiresAt: number; report: Awaited<ReturnType<typeof fetchRealTimeVolatilityIndex>> }
  >();
  app.get('/api/market/volatility-index', async (req, res) => {
    const currentCfg = repo.getConfig();
    const reqVenue = String(req.query.venue || currentCfg.marketVenue || 'BINANCE_SPOT') as MarketVenue;
    const venue: MarketVenue = VALID_VENUES.has(reqVenue) ? reqVenue : currentCfg.marketVenue;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const effective = resolveEffectiveAutoStrategy(currentCfg);
    const autoAdjustEnabled = currentCfg.autoAdjustSlTpByVolatility !== false;
    const cacheKey = `${venue}:${currentCfg.tradingTimeframe}:${autoAdjustEnabled ? '1' : '0'}:${effective.slAtrMult}:${effective.effectiveMinRr}`;

    const cached = volatilityCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      res.json({ ok: true, cached: true, report: cached.report });
      return;
    }

    const activeSnap =
      marketHub.getSnapshot(venue) ??
      marketHub.getSnapshot('BINANCE_SPOT') ??
      marketHub.getSnapshot('BINANCE_FUTURES');
    const snapCandles = activeSnap?.candles ?? [];
    const currentAtr14 = snapCandles.length >= 16 ? computeATR(snapCandles, 14) : undefined;

    try {
      const report = await fetchRealTimeVolatilityIndex({
        venue,
        autoAdjustEnabled,
        slAtrMult: effective.slAtrMult,
        effectiveMinRr: effective.effectiveMinRr,
        currentAtr14,
        timeframe: currentCfg.tradingTimeframe,
        fallbackCandles: snapCandles,
        skipRemoteFetch: !feedsEnabled,
      });
      volatilityCache.set(cacheKey, {
        expiresAt: Date.now() + 10_000,
        report,
      });
      res.json({ ok: true, cached: false, report });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to compute 1H volatility index',
      });
    }
  });

  // Multi-Timeframe x Volatility PnL Distribution Ledger (cached per venue & timeframe set)
  const pnlDistributionCache = new Map<
    string,
    { expiresAt: number; samples: PnlHeatmapTradeSample[] }
  >();
  app.get('/api/market/pnl-distribution', (req, res) => {
    const currentCfg = repo.getConfig();
    const reqVenue = String(req.query.venue || currentCfg.marketVenue || 'BINANCE_SPOT') as MarketVenue;
    const venue: MarketVenue = VALID_VENUES.has(reqVenue) ? reqVenue : currentCfg.marketVenue;
    const reqTf = String(req.query.activeTf || currentCfg.tradingTimeframe || '15m') as TimeframeKey;
    const activeTf: TimeframeKey = VALID_INTERVALS.has(reqTf) ? reqTf : currentCfg.tradingTimeframe;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    const timeframes = resolvePnlHeatmapTimeframes(activeTf);
    const activeSnap =
      marketHub.getSnapshot(venue) ??
      marketHub.getSnapshot('BINANCE_SPOT') ??
      marketHub.getSnapshot('BINANCE_FUTURES');
    const anchorPrice = activeSnap?.price && activeSnap.price > 1000 ? activeSnap.price : 95_000;
    const anchorBucket = Math.round(anchorPrice / 2500) * 2500;
    const cacheKey = `${venue}:${timeframes.join(',')}:${anchorBucket}`;

    const cached = pnlDistributionCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      res.json({ ok: true, cached: true, venue, timeframes, samples: cached.samples });
      return;
    }

    try {
      const samples = buildMultiTimeframeVolatilitySamples({
        venue,
        timeframes,
        anchorPrice,
      });
      pnlDistributionCache.set(cacheKey, {
        expiresAt: Date.now() + 120_000,
        samples,
      });
      res.json({ ok: true, cached: false, venue, timeframes, samples });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to compute PnL distribution samples',
      });
    }
  });

  // Real-time Server-Sent Events Stream (with max client limit)
  const MAX_SSE_CLIENTS = 50;
  const sseClients = new Set<express.Response>();
  let lastBroadcastAt = 0;

  const pushSseSnapshot = (
    snap: ReturnType<MarketDataHub['getSnapshot']>,
    force = false,
    matchedPaperOrders: ReturnType<ExchangeExecutionService['matchOpenPaperOrders']> = [],
  ) => {
    if (!snap || sseClients.size === 0) return;
    const now = Date.now();
    if (!force && now - lastBroadcastAt < 450) return;
    lastBroadcastAt = now;

    const payload = `data: ${JSON.stringify({
      venue: snap.venue,
      exchangeId: snap.exchangeId ?? marketHub.getExchangeId(),
      source: snap.source,
      metadata: snap.metadata,
      health: snap.health,
      price: snap.price,
      change24hPct: snap.change24hPct,
      high24h: snap.high24h,
      low24h: snap.low24h,
      volume24hUsd: snap.volume24hUsd,
      bestBid: snap.bestBid,
      bestAsk: snap.bestAsk,
      orderbookImbalance: snap.orderbookImbalance,
      orderbookSource: snap.orderbookSource ?? 'UNAVAILABLE',
      orderbookBids: snap.orderbookBids,
      orderbookAsks: snap.orderbookAsks,
      aggTradeCvdDelta: snap.aggTradeCvdDelta ?? null,
      fundingRate: snap.fundingRate,
      futuresMetrics: snap.futuresMetrics,
      htfContext: snap.htfContext,
      updatedAt: snap.updatedAt,
      latestCandle: snap.candles[snap.candles.length - 1] ?? null,
      ...(matchedPaperOrders.length > 0
        ? {
            matchedPaperOrders,
            reconciliation: executor.getPaperReconciliation(),
          }
        : {}),
    })}\n\n`;

    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  marketHub.subscribe((snap, force) => {
    const matched = snap.price > 0 ? executor.matchOpenPaperOrders(snap.price) : [];
    pushSseSnapshot(snap, force || matched.length > 0, matched);
  });

  app.get('/api/btc-stream', (req, res) => {
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      res.status(503).json({ ok: false, error: 'Quá giới hạn kết nối SSE đồng thời.' });
      return;
    }

    const reqVenue = String(req.query.venue || marketHub.getVenue()) as MarketVenue;
    const venueChanged = VALID_VENUES.has(reqVenue) && reqVenue !== marketHub.getVenue();
    if (venueChanged) {
      marketHub.setVenue(reqVenue);
    }
    const reqEx = String(req.query.exchangeId || marketHub.getExchangeId()) as ExchangeId;
    const exChanged = VALID_EXCHANGE_IDS.has(reqEx) ? marketHub.setExchangeId(reqEx) : false;
    const reqInterval = String(req.query.interval || marketHub.getTimeframe()) as TimeframeKey;
    const tfChanged = VALID_INTERVALS.has(reqInterval)
      ? marketHub.setTimeframe(reqInterval)
      : false;
    if ((venueChanged || exChanged || tfChanged) && feedsEnabled) {
      const targetVenue = marketHub.getVenue();
      marketHub.restartWebSocket(targetVenue);
      void marketHub.refreshRestSnapshot(targetVenue);
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    const snap = marketHub.getSnapshot(marketHub.getVenue());
    if (snap) pushSseSnapshot(snap, true);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  // Persisted State & Audit Endpoints
  app.get('/api/state', (_req, res) => {
    res.json({
      ok: true,
      ...repo.getFullSnapshot(),
      reconciliation: executor.getPaperReconciliation(),
      credentials: {
        ...getExchangeCredentialsStatus(),
        exchanges: getMultiExchangeCredentialsSummary(),
      },
      systemLogs: repo.getSystemLogs(40),
    });
  });

  app.put('/api/config', requireOperatorAuth, postLimiter, (req: RequestWithContext, res) => {
    const current = repo.getConfig();
    const sanitized = sanitizeConfigInput(req.body, current);
    repo.saveConfig(sanitized);
    let syncedAccountState: RiskAccountState | undefined;
    if (
      sanitized.initialCapital !== current.initialCapital &&
      repo.getTrades(1).length === 0 &&
      !repo.getActivePosition() &&
      executor.getPaperReconciliation().openLimitOrdersCount === 0
    ) {
      const prevAcc = repo.getAccountState();
      syncedAccountState = {
        ...createInitialRiskAccountState(sanitized.initialCapital),
        emergencyStopActive: prevAcc.emergencyStopActive,
      };
      repo.saveAccountState(syncedAccountState);
    }
    const venueChanged = sanitized.marketVenue !== marketHub.getVenue();
    if (venueChanged) {
      marketHub.setVenue(sanitized.marketVenue);
    }
    const exChanged = marketHub.setExchangeId(sanitized.exchangeId ?? 'binance');
    const tfChanged = marketHub.setTimeframe(sanitized.tradingTimeframe);
    if ((venueChanged || exChanged || tfChanged) && feedsEnabled) {
      marketHub.restartWebSocket(sanitized.marketVenue);
      void marketHub.refreshRestSnapshot(sanitized.marketVenue);
    }
    repo.log(
      'INFO',
      'CONFIG',
      `[${req.correlationId ?? '-'}] Updated strategy config (exchange=${sanitized.exchangeId ?? 'binance'}, venue=${sanitized.marketVenue}, tf=${sanitized.tradingTimeframe}, auto=${sanitized.autoExecute}/${sanitized.autoTradeProfile}, mode=${sanitized.executionMode}, sizing=${sanitized.sizingMethod} ${sanitized.riskPerTradePct}%)`,
    );
    res.json({ ok: true, config: sanitized, ...(syncedAccountState ? { accountState: syncedAccountState } : {}) });
  });

  app.post('/api/state/sync', requireOperatorAuth, postLimiter, (req: RequestWithContext, res) => {
    const body = req.body as {
      accountState?: RiskAccountState;
      activePosition?: Position | null;
      newTrade?: ClosedTrade | null;
      riskEvent?: RiskEventRecord | null;
    };
    if (!body || typeof body !== 'object') {
      res.status(400).json({ ok: false, error: 'Payload đồng bộ không hợp lệ.' });
      return;
    }
    if (body.accountState) {
      if (
        !Number.isFinite(body.accountState.equity) ||
        body.accountState.equity < 0 ||
        !Number.isFinite(body.accountState.peakEquity) ||
        body.accountState.peakEquity < 0 ||
        !Number.isFinite(body.accountState.dailyPnlUsd) ||
        !Number.isFinite(body.accountState.weeklyPnlUsd)
      ) {
        res.status(400).json({ ok: false, error: 'Dữ liệu accountState không hợp lệ.' });
        return;
      }
      repo.saveAccountState(body.accountState);
    }
    if (body.activePosition !== undefined) {
      if (
        body.activePosition !== null &&
        (!Number.isFinite(body.activePosition.sizeBtc) ||
          body.activePosition.sizeBtc < 0 ||
          !Number.isFinite(body.activePosition.entryPrice) ||
          body.activePosition.entryPrice <= 0)
      ) {
        res.status(400).json({ ok: false, error: 'Dữ liệu activePosition không hợp lệ.' });
        return;
      }
      repo.saveActivePosition(body.activePosition);
    }
    if (
      body.newTrade &&
      typeof body.newTrade.id === 'string' &&
      body.newTrade.id.trim().length > 0 &&
      Number.isFinite(body.newTrade.pnlUsd) &&
      Number.isFinite(body.newTrade.entryPrice) &&
      body.newTrade.entryPrice > 0
    ) {
      repo.upsertTrade(body.newTrade);
    }
    if (
      body.riskEvent &&
      typeof body.riskEvent.id === 'string' &&
      body.riskEvent.id.trim().length > 0 &&
      typeof body.riskEvent.message === 'string'
    ) {
      repo.addRiskEvent(body.riskEvent);
    }
    res.json({ ok: true });
  });

  app.post('/api/risk/emergency-stop', requireOperatorAuth, postLimiter, (req: RequestWithContext, res) => {
    const active = Boolean((req.body as { active?: boolean })?.active ?? true);
    const acc = repo.getAccountState();
    const nextAcc: RiskAccountState = {
      ...acc,
      emergencyStopActive: active,
    };
    repo.saveAccountState(nextAcc);
    repo.addRiskEvent({
      id: `EV-KILL-${Date.now()}`,
      eventType: 'EMERGENCY_STOP',
      message: active
        ? 'KÍCH HOẠT KILL SWITCH: Khóa toàn bộ lệnh mở mới (Auto & Manual).'
        : 'ĐÃ GỠ KILL SWITCH: Cho phép hệ thống đánh giá lại điều kiện vào lệnh.',
      createdAt: Date.now(),
    });
    repo.log('SECURITY', 'KILL_SWITCH', `[${req.correlationId ?? '-'}] Emergency stop set to ${active}`);
    res.json({ ok: true, accountState: nextAcc });
  });

  app.post('/api/risk/reset', requireOperatorAuth, postLimiter, (req: RequestWithContext, res) => {
    const initialCapital = Number((req.body as { initialCapital?: number })?.initialCapital);
    const snapshot = repo.resetSession(
      Number.isFinite(initialCapital) && initialCapital >= 1000 ? initialCapital : undefined,
    );
    res.json({ ok: true, ...snapshot });
  });

  // Staged Order Execution Adapter with Mandatory Server-Side Risk Gate
  app.post('/api/execution/order', requireOperatorAuth, postLimiter, async (req: RequestWithContext, res) => {
    const body = req.body as {
      clientOrderId?: string;
      mode?: ExecutionMode;
      venue?: MarketVenue;
      side?: 'BUY' | 'SELL';
      positionSide?: 'LONG' | 'SHORT';
      orderType?: 'MARKET' | 'LIMIT';
      qtyBtc?: number;
      referencePrice?: number;
      limitPrice?: number;
      stopLossPrice?: number;
      takeProfitPrice?: number;
      expiresInMs?: number;
      assignedLeverage?: number;
      reduceOnly?: boolean;
      orderRole?: 'ENTRY' | 'TP1_PARTIAL' | 'FINAL_EXIT';
      confirmLiveOverride?: boolean;
    };

    if (
      !body ||
      typeof body.clientOrderId !== 'string' ||
      !/^[A-Za-z0-9_-]{4,64}$/.test(body.clientOrderId) ||
      (body.side !== 'BUY' && body.side !== 'SELL') ||
      (body.positionSide !== 'LONG' && body.positionSide !== 'SHORT') ||
      !Number.isFinite(Number(body.qtyBtc)) ||
      Number(body.qtyBtc) <= 0 ||
      !Number.isFinite(Number(body.referencePrice)) ||
      Number(body.referencePrice) <= 0
    ) {
      res.status(400).json({ ok: false, error: 'Tham số đặt lệnh không hợp lệ.' });
      return;
    }

    const cfg = repo.getConfig();
    const rawAcc = repo.getAccountState();
    const acc = rolloverRiskPeriods(rawAcc, rawAcc.equity, Date.now());
    if (acc.lastDayKey !== rawAcc.lastDayKey || acc.lastWeekKey !== rawAcc.lastWeekKey) {
      repo.saveAccountState(acc);
    }
    const mode: ExecutionMode = body.mode && VALID_MODES.has(body.mode) ? body.mode : cfg.executionMode;
    const venue: MarketVenue =
      body.venue && VALID_VENUES.has(body.venue) ? body.venue : cfg.marketVenue;
    const orderType: 'MARKET' | 'LIMIT' = body.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
    const reduceOnly = Boolean(body.reduceOnly);
    const orderRole =
      body.orderRole === 'TP1_PARTIAL' || body.orderRole === 'FINAL_EXIT'
        ? body.orderRole
        : 'ENTRY';
    const qtyBtc = Number(body.qtyBtc);
    const refPrice = Number(body.referencePrice);
    const effectivePrice =
      orderType === 'LIMIT' && body.limitPrice && Number(body.limitPrice) > 0
        ? Number(body.limitPrice)
        : refPrice;

    // Server-side Risk Gate (cannot be bypassed by direct API calls)
    // Reduce-Only exit / TP1 partial orders reduce exposure and are exempt from new-entry blocks.
    const serverRiskViolations: string[] = [];
    const reconcile = executor.getPaperReconciliation();

    if (!reduceOnly) {
      if (venue === 'BINANCE_SPOT' && body.positionSide === 'SHORT') {
        serverRiskViolations.push('SPOT_SHORT_BLOCKED: Thị trường Spot 1x không cho phép mở vị thế SHORT.');
      }
      if (acc.emergencyStopActive) {
        serverRiskViolations.push('EMERGENCY_STOP: Kill Switch đang bật — server chặn toàn bộ lệnh mới.');
      }
      if (reconcile.status === 'DEGRADED') {
        serverRiskViolations.push('RECONCILIATION_DEGRADED: Đối soát sổ cái/sàn đang DEGRADED.');
      }
      const lastProt = executor.getLastProtectionStatus();
      if (lastProt && !lastProt.protected && repo.getActivePosition()) {
        serverRiskViolations.push('UNPROTECTED_POSITION: Vị thế đang mở chưa có bảo vệ Stop Loss hợp lệ.');
      }
      if (orderType === 'LIMIT' && reconcile.openLimitOrdersCount >= 4) {
        serverRiskViolations.push('MAX_PENDING_ORDERS: Đã đạt trần 4 lệnh Limit chờ.');
      }
      if (acc.cooldownUntil !== null && Date.now() < acc.cooldownUntil) {
        serverRiskViolations.push('CONSECUTIVE_LOSS_COOLDOWN: Tài khoản đang trong thời gian nghỉ sau chuỗi thua.');
      }
      const dailyLimitUsd = (acc.dailyStartEquity * cfg.maxDailyLossPct) / 100;
      if (dailyLimitUsd > 0 && acc.dailyPnlUsd <= -dailyLimitUsd) {
        serverRiskViolations.push(`DAILY_LOSS_LIMIT: Đã chạm giới hạn lỗ ngày (-${cfg.maxDailyLossPct}%).`);
      }
      const weeklyLimitUsd = (acc.weeklyStartEquity * cfg.maxWeeklyLossPct) / 100;
      if (weeklyLimitUsd > 0 && acc.weeklyPnlUsd <= -weeklyLimitUsd) {
        serverRiskViolations.push(`WEEKLY_LOSS_LIMIT: Đã chạm giới hạn lỗ tuần (-${cfg.maxWeeklyLossPct}%).`);
      }
      const currentDdPct = acc.peakEquity > 0 ? ((acc.peakEquity - acc.equity) / acc.peakEquity) * 100 : 0;
      if (currentDdPct >= cfg.maxDrawdownPct) {
        serverRiskViolations.push(`MAX_DRAWDOWN_BREAKER: Drawdown ${currentDdPct.toFixed(2)}% vượt ngưỡng.`);
      }

      const maxAllowedLev = venue === 'BINANCE_SPOT' ? 1 : Math.max(1, cfg.maxLeverage);
      const requestedLev = Number(body.assignedLeverage);
      const effLev =
        Number.isFinite(requestedLev) && requestedLev >= 1
          ? Math.min(maxAllowedLev, requestedLev)
          : maxAllowedLev;
      const requestedNotional = effectivePrice * qtyBtc;
      const reqMargin = requestedNotional / effLev;
      const estFee = requestedNotional * 0.0008;
      const maxAllowedNotional = acc.equity * maxAllowedLev;
      if (requestedNotional > maxAllowedNotional) {
        serverRiskViolations.push(
          `LEVERAGE_EXCEEDED: Giá trị lệnh ($${requestedNotional.toFixed(0)}) vượt trần đòn bẩy ${maxAllowedLev}x ($${maxAllowedNotional.toFixed(0)}).`,
        );
      } else if (reqMargin + estFee > reconcile.availableBalanceUsd + 1) {
        serverRiskViolations.push(
          `INSUFFICIENT_MARGIN: Ký quỹ khả dụng ($${reconcile.availableBalanceUsd.toFixed(0)}) không đủ.`,
        );
      }

      if (feedsEnabled && (mode === 'PAPER' || mode === 'TESTNET' || mode === 'LIVE')) {
        const mHealth = marketHub.getAllHealth()[venue];
        if (mHealth.status === 'STALE' || mHealth.status === 'DISCONNECTED') {
          serverRiskViolations.push(`DATA_STALE: Nguồn giá ${venue} đang ở trạng thái ${mHealth.status}.`);
        }
        const liveSnap = marketHub.getSnapshot(venue);
        if (liveSnap && liveSnap.bestBid && liveSnap.bestAsk && liveSnap.bestBid > 0) {
          const liveSpreadBps = ((liveSnap.bestAsk - liveSnap.bestBid) / liveSnap.bestBid) * 10000;
          if (liveSnap.bestBid >= liveSnap.bestAsk || liveSpreadBps > cfg.maxSpreadBps * 2.5) {
            serverRiskViolations.push(
              `SPREAD_ANOMALY: Spread thị trường (${liveSpreadBps.toFixed(1)} bps) bất thường — tạm khóa mở lệnh mới.`,
            );
          }
        }
      }
    } else if (feedsEnabled && (mode === 'TESTNET' || mode === 'LIVE')) {
      const mHealth = marketHub.getAllHealth()[venue];
      if (mHealth.status === 'DISCONNECTED') {
        serverRiskViolations.push(`DATA_DISCONNECTED: Kết nối sàn ${venue} đang gián đoạn khi đóng lệnh.`);
      }
    }

    if (serverRiskViolations.length > 0) {
      const msg = serverRiskViolations.join(' ');
      repo.addRiskEvent({
        id: `EV-SRV-VETO-${Date.now()}`,
        eventType: 'MANUAL_REJECTED',
        message: `[Server Gate] ${msg}`,
        createdAt: Date.now(),
      });
      repo.log('SECURITY', 'SERVER_RISK_GATE', `[${req.correlationId ?? '-'}] Blocked order ${body.clientOrderId}: ${msg}`);
      res.status(422).json({
        ok: false,
        code: 'RISK_REJECTED',
        error: msg,
        violations: serverRiskViolations,
        reconciliation: reconcile,
        correlationId: req.correlationId ?? null,
      });
      return;
    }

    const record = await executor.executeOrder({
      clientOrderId: body.clientOrderId,
      correlationId: req.correlationId,
      mode,
      venue,
      side: body.side,
      positionSide: body.positionSide,
      orderType,
      qtyBtc,
      referencePrice: refPrice,
      limitPrice:
        body.limitPrice !== undefined && Number.isFinite(Number(body.limitPrice))
          ? Number(body.limitPrice)
          : undefined,
      stopLossPrice:
        body.stopLossPrice !== undefined && Number.isFinite(Number(body.stopLossPrice))
          ? Number(body.stopLossPrice)
          : undefined,
      takeProfitPrice:
        body.takeProfitPrice !== undefined && Number.isFinite(Number(body.takeProfitPrice))
          ? Number(body.takeProfitPrice)
          : undefined,
      expiresInMs:
        body.expiresInMs !== undefined && Number.isFinite(Number(body.expiresInMs))
          ? Number(body.expiresInMs)
          : undefined,
      reduceOnly,
      orderRole,
      confirmLiveOverride: Boolean(body.confirmLiveOverride),
    });

    res.status(record.status === 'REJECTED' ? 422 : 200).json({
      ok: record.status !== 'REJECTED',
      order: record,
      reconciliation: executor.getPaperReconciliation(),
      protectionStatus: executor.getLastProtectionStatus(),
      correlationId: req.correlationId ?? null,
    });
  });

  app.post('/api/execution/cancel', requireOperatorAuth, postLimiter, async (req: RequestWithContext, res) => {
    const body = req.body as { clientOrderId?: string };
    if (!body || typeof body.clientOrderId !== 'string' || body.clientOrderId.length < 4) {
      res.status(400).json({ ok: false, error: 'clientOrderId không hợp lệ.' });
      return;
    }
    const result = await executor.cancelOrder(body.clientOrderId);
    res.status(result.ok ? 200 : 400).json({
      ...result,
      reconciliation: executor.getPaperReconciliation(),
      correlationId: req.correlationId ?? null,
    });
  });

  app.get('/api/execution/reconcile', async (req: RequestWithContext, res) => {
    const matchPrice = Number(req.query.price);
    if (Number.isFinite(matchPrice) && matchPrice > 0) {
      executor.matchOpenPaperOrders(matchPrice);
    }
    const reconcile = await executor.reconcileWithExchange();
    res.json({
      ok: true,
      reconciliation: reconcile,
      orders: repo.getOrders(50),
      correlationId: req.correlationId ?? null,
    });
  });

  app.post('/api/execution/reconcile', requireOperatorAuth, postLimiter, async (req: RequestWithContext, res) => {
    const reconcile = await executor.reconcileWithExchange();
    res.json({
      ok: reconcile.consistent,
      reconciliation: reconcile,
      orders: repo.getOrders(50),
      correlationId: req.correlationId ?? null,
    });
  });

  // Optional Server-Side Gemini AI Quantitative Advisory (Never bypasses Risk Guardian)
  app.post('/api/ai/analyze', requireOperatorAuth, aiLimiter, async (req: RequestWithContext, res) => {
    const body = req.body as {
      price?: number;
      venue?: MarketVenue;
      regime?: StrategyConfig['marketVenue'] | string;
      indicators?: Parameters<typeof generateGeminiQuantAdvisory>[0]['indicators'];
      councilDirection?: 'LONG' | 'SHORT' | 'NEUTRAL';
      councilScore?: number;
    };

    if (
      !body ||
      !Number.isFinite(Number(body.price)) ||
      Number(body.price) <= 0 ||
      !body.indicators
    ) {
      res.status(400).json({ ok: false, error: 'Thiếu dữ liệu chỉ báo hợp lệ để phân tích AI.' });
      return;
    }

    const result = await generateGeminiQuantAdvisory({
      price: Number(body.price),
      venue: body.venue && VALID_VENUES.has(body.venue) ? body.venue : DEFAULT_STRATEGY_CONFIG.marketVenue,
      regime: (body.regime as Parameters<typeof generateGeminiQuantAdvisory>[0]['regime']) ?? 'Tích lũy Nén Biến động',
      indicators: body.indicators,
      councilDirection:
        body.councilDirection === 'LONG' || body.councilDirection === 'SHORT'
          ? body.councilDirection
          : 'NEUTRAL',
      councilScore: Number.isFinite(Number(body.councilScore)) ? Number(body.councilScore) : 50,
    });
    res.json({ ok: true, advisory: result, correlationId: req.correlationId ?? null });
  });

  return { app, repo, marketHub, executor, authManager };
}

async function startServer() {
  const { app, marketHub, repo } = createQuantServerApp({ startMarketFeeds: true });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`AegisBTC Quant server listening on http://0.0.0.0:${PORT}`);

    // Warm both Spot & Futures non-blocking after binding port 3000
    const initVenue = marketHub.getVenue();
    void marketHub.refreshRestSnapshot(initVenue).finally(() => {
      marketHub.startWebSocket(initVenue);
    });

    const restPollTimer = setInterval(async () => {
      const v = marketHub.getVenue();
      const exId = marketHub.getExchangeId();
      const health = marketHub.getAllHealth()[v];
      if (exId !== 'binance' || !health.wsConnected) {
        await marketHub.refreshRestSnapshot(v);
      } else if (v === 'BINANCE_FUTURES') {
        // Refresh Open Interest + HTF context periodically even when WS is up
        await marketHub.refreshRestSnapshot(v);
      }
    }, 4500);

    const shutdown = () => {
      clearInterval(restPollTimer);
      marketHub.stop();
      repo.close();
      server.close(() => process.exit(0));
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  });
}

// Start server only when executed as entrypoint
const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);
if (isEntrypoint) {
  void startServer();
}
