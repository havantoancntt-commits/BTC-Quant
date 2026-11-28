import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  DEFAULT_BTC_FILTERS,
  ExchangeExecutionService,
  MAKER_FEE_RATE,
  floorToStepSize,
  parseBinanceExchangeInfoFilters,
  quantizeAndValidateOrder,
  roundToTickSize,
  signBinanceQuery,
} from './exchangeExecutor';
import {
  buildExchangeHtfContext,
  computeFeedHealthStatus,
  fetchMultiAssetCorrelationMatrix,
  fetchRealTimeVolatilityIndex,
  validateOrderbookTop,
} from './marketDataService';
import { QuantRepository, redactSensitiveText } from './repository';
import {
  MultiExchangeHub,
  TOP_EXCHANGES_CATALOG,
  buildCoinbaseCdpOrLegacyHint,
  signBitgetV2,
  signBybitV5,
  signKrakenPrivate,
  signOkxV5,
} from './exchangeConnectors';
import { createQuantServerApp } from '../../server';

test('Exchange precision filters: tickSize, stepSize floor, minQty, minNotional validation & exchangeInfo parsing', () => {
  assert.equal(roundToTickSize(92345.678, 0.01), 92345.68);
  assert.equal(floorToStepSize(0.123456, 0.00001), 0.12345);

  const validOrder = quantizeAndValidateOrder({
    price: 92500.123,
    qtyBtc: 0.025678,
    filters: DEFAULT_BTC_FILTERS,
  });
  assert.equal(validOrder.valid, true);
  assert.equal(validOrder.quantizedPrice, 92500.12);
  assert.equal(validOrder.quantizedQtyBtc, 0.02567);

  const tinyOrder = quantizeAndValidateOrder({
    price: 90000,
    qtyBtc: 0.00005, // ~$4.5 < $10 minNotional
    filters: DEFAULT_BTC_FILTERS,
  });
  assert.equal(tinyOrder.valid, false);
  assert.ok(tinyOrder.error?.includes('minNotional'));

  const parsedFilters = parseBinanceExchangeInfoFilters({
    status: 'TRADING',
    filters: [
      { filterType: 'PRICE_FILTER', tickSize: '0.10' },
      { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
      { filterType: 'MIN_NOTIONAL', minNotional: '5' },
    ],
  });
  assert.equal(parsedFilters.tickSize, 0.1);
  assert.equal(parsedFilters.stepSize, 0.001);
  assert.equal(parsedFilters.minNotional, 5);
  assert.equal(parsedFilters.source, 'EXCHANGE_INFO');
});

test('HMAC-SHA256 Binance query signature matches expected deterministic hex output', () => {
  const sig = signBinanceQuery(
    'symbol=BTCUSDT&side=BUY&type=MARKET&quantity=0.01&timestamp=1700000000000',
    'test_secret',
  );
  assert.equal(sig.length, 64);
  assert.match(sig, /^[0-9a-f]{64}$/);
  assert.equal(
    sig,
    signBinanceQuery(
      'symbol=BTCUSDT&side=BUY&type=MARKET&quantity=0.01&timestamp=1700000000000',
      'test_secret',
    ),
  );
});

test('redactSensitiveText scrubs API keys, secrets, tokens, and headers from logs', () => {
  const raw = 'Error calling Binance X-MBX-APIKEY: myTopSecretKey123&apiKey=abc123&secret=xyz987';
  const scrubbed = redactSensitiveText(raw);
  assert.equal(scrubbed.includes('myTopSecretKey123'), false);
  assert.equal(scrubbed.includes('abc123'), false);
  assert.equal(scrubbed.includes('xyz987'), false);
  assert.ok(scrubbed.includes('[REDACTED]'));
});

test('MarketDataService HTF context, orderbook cross validation, and feed health statuses', () => {
  const risingCloses = Array.from({ length: 60 }, (_, i) => 85000 + i * 250);
  const htf = buildExchangeHtfContext({
    m5Closes: risingCloses,
    h1Closes: risingCloses,
    h4Closes: risingCloses,
    d1Closes: risingCloses,
  });
  assert.equal(htf.source, 'EXCHANGE_KLINES');
  assert.equal(htf.h1Bias, 'LONG');
  assert.equal(htf.h4Bias, 'LONG');
  assert.equal(htf.d1Bias, 'LONG');

  assert.equal(validateOrderbookTop(92000, 92001).valid, true);
  assert.equal(validateOrderbookTop(92005, 92000).valid, false); // crossed book rejected
  assert.equal(validateOrderbookTop(92000, 92000).valid, false); // locked zero-spread crossed rejected
  assert.equal(validateOrderbookTop(NaN, 92000).valid, false);

  const now = 1_700_000_000_000;
  assert.equal(
    computeFeedHealthStatus({ lastMessageAt: 0, candlesCount: 0, wsConnected: false, hasError: true, now }),
    'DISCONNECTED',
  );
  assert.equal(
    computeFeedHealthStatus({ lastMessageAt: now - 5000, candlesCount: 20, wsConnected: true, hasError: false, now }),
    'INCOMPLETE',
  );
  assert.equal(
    computeFeedHealthStatus({ lastMessageAt: now - 35000, candlesCount: 200, wsConnected: false, hasError: false, now }),
    'STALE',
  );
  assert.equal(
    computeFeedHealthStatus({ lastMessageAt: now - 2000, candlesCount: 200, wsConnected: true, hasError: false, now }),
    'HEALTHY',
  );
});

test('SQLite QuantRepository persists config/trades, schema_migrations v3, integrity check, backup, and log redaction', () => {
  const tmpFile = path.join(os.tmpdir(), `aegis-repo-test-${Date.now()}.sqlite`);
  const backupFile = path.join(os.tmpdir(), `aegis-repo-bak-${Date.now()}.sqlite`);
  try {
    const repo1 = new QuantRepository(tmpFile);
    assert.equal(repo1.ping(), true);
    assert.ok(repo1.getSchemaVersion() >= 3, 'Schema migrations must apply through v3');
    assert.equal(repo1.runIntegrityCheck().ok, true);

    const cfg = repo1.getConfig();
    repo1.saveConfig({ ...cfg, marketVenue: 'BINANCE_FUTURES', maxLeverage: 4 });
    repo1.upsertTrade({
      id: 'TRD-SQL-1',
      side: 'LONG',
      entryPrice: 90000,
      exitPrice: 91200,
      sizeBtc: 0.1,
      grossPnlUsd: 120,
      pnlUsd: 112.75,
      feesPaidUsd: 7.25,
      fundingPaidUsd: 0,
      slippagePaidUsd: 0,
      pnlPct: 1.25,
      rMultiple: 1.5,
      holdMinutes: 45,
      outcome: 'WIN',
      exitReason: 'TP2_TARGET',
      openedAt: Date.now() - 45 * 60000,
      closedAt: Date.now(),
      consensusScore: 80,
      regime: 'Mở rộng Xu hướng Tăng',
    });
    repo1.log('WARN', 'AUTH_TEST', 'apiKey=SECRET_TOKEN_XYZ failed');
    const backedUp = repo1.backupTo(backupFile);
    assert.equal(backedUp.ok, true);
    assert.equal(backedUp.path, backupFile);
    assert.ok(fs.existsSync(backupFile));
    repo1.close();

    // Re-open fresh instance from same SQLite file
    const repo2 = new QuantRepository(tmpFile);
    const snap = repo2.getFullSnapshot();
    assert.equal(snap.config.marketVenue, 'BINANCE_FUTURES');
    assert.equal(snap.config.maxLeverage, 4);
    assert.equal(snap.trades.length, 1);
    assert.equal(snap.trades[0].id, 'TRD-SQL-1');

    const logs = repo2.getSystemLogs(10);
    assert.ok(logs.some((l) => l.message.includes('[REDACTED]') && !l.message.includes('SECRET_TOKEN_XYZ')));
    repo2.close();
  } finally {
    fs.rmSync(tmpFile, { force: true });
    fs.rmSync(`${tmpFile}-wal`, { force: true });
    fs.rmSync(`${tmpFile}-shm`, { force: true });
    fs.rmSync(backupFile, { force: true });
  }
});

test('ExchangeExecutionService: Paper LIMIT ACKNOWLEDGED/matching/EXPIRED, LIVE locked, and mocked Binance Testnet LIMIT/SL/TP/Cancel/Reconcile', async () => {
  const repo = new QuantRepository(':memory:');
  const execSvc = new ExchangeExecutionService(repo);

  const paper1 = await execSvc.executeOrder({
    clientOrderId: 'ORD-PAPER-001',
    mode: 'PAPER',
    venue: 'BINANCE_SPOT',
    side: 'BUY',
    positionSide: 'LONG',
    qtyBtc: 0.05,
    referencePrice: 91000,
  });
  assert.equal(paper1.status, 'FILLED');
  assert.equal(paper1.executedQtyBtc, 0.05);
  assert.ok(paper1.feeUsd > 0);

  // Duplicate clientOrderId must return idempotent existing record without re-executing
  const paperDup = await execSvc.executeOrder({
    clientOrderId: 'ORD-PAPER-001',
    mode: 'PAPER',
    venue: 'BINANCE_SPOT',
    side: 'BUY',
    positionSide: 'LONG',
    qtyBtc: 0.05,
    referencePrice: 91000,
  });
  assert.equal(paperDup.exchangeOrderId, paper1.exchangeOrderId);
  assert.equal(repo.getOrders(10).length, 1);

  // Resting BUY LIMIT below market -> ACKNOWLEDGED + locks pending margin
  const restingLimit = await execSvc.executeOrder({
    clientOrderId: 'ORD-LIMIT-REST',
    mode: 'PAPER',
    venue: 'BINANCE_SPOT',
    side: 'BUY',
    positionSide: 'LONG',
    orderType: 'LIMIT',
    qtyBtc: 0.1,
    referencePrice: 91000,
    limitPrice: 89000,
  });
  assert.equal(restingLimit.status, 'ACKNOWLEDGED');
  assert.equal(restingLimit.limitPrice, 89000);
  assert.equal(restingLimit.executedQtyBtc, 0);

  const recBefore = execSvc.getPaperReconciliation();
  assert.equal(recBefore.pendingOrdersMarginUsd, 8900);
  assert.equal(recBefore.openLimitOrdersCount, 1);
  assert.equal(recBefore.consistent, true);

  // Market drops to 88950 -> crosses resting BUY LIMIT @ 89000 -> fills at limitPrice with MAKER_FEE_RATE
  const matched = execSvc.matchOpenPaperOrders(88950, Date.now());
  assert.equal(matched.length, 1);
  assert.equal(matched[0].status, 'FILLED');
  assert.equal(matched[0].executedPrice, 89000);
  assert.equal(matched[0].feeUsd, Number((89000 * 0.1 * MAKER_FEE_RATE).toFixed(2)));

  // Resting SELL LIMIT above market that expires -> EXPIRED
  const expOrder = await execSvc.executeOrder({
    clientOrderId: 'ORD-LIMIT-EXP',
    mode: 'PAPER',
    venue: 'BINANCE_SPOT',
    side: 'SELL',
    positionSide: 'SHORT',
    orderType: 'LIMIT',
    qtyBtc: 0.05,
    referencePrice: 90000,
    limitPrice: 94000,
    expiresInMs: 60_000,
  });
  assert.equal(expOrder.status, 'ACKNOWLEDGED');
  const expiredRes = execSvc.matchOpenPaperOrders(90500, expOrder.expiresAt! + 5000);
  assert.equal(expiredRes.length, 1);
  assert.equal(expiredRes[0].status, 'EXPIRED');

  // Marketable BUY LIMIT >= refPrice fills immediately
  const mktLimit = await execSvc.executeOrder({
    clientOrderId: 'ORD-LIMIT-MKT',
    mode: 'PAPER',
    venue: 'BINANCE_SPOT',
    side: 'BUY',
    positionSide: 'LONG',
    orderType: 'LIMIT',
    qtyBtc: 0.05,
    referencePrice: 91000,
    limitPrice: 91500,
  });
  assert.equal(mktLimit.status, 'FILLED');

  // LIVE trading must be REJECTED by default
  const prevAllow = process.env.ALLOW_LIVE_TRADING;
  delete process.env.ALLOW_LIVE_TRADING;
  const liveBlocked = await execSvc.executeOrder({
    clientOrderId: 'ORD-LIVE-BLOCKED',
    mode: 'LIVE',
    venue: 'BINANCE_SPOT',
    side: 'BUY',
    positionSide: 'LONG',
    qtyBtc: 0.05,
    referencePrice: 91000,
    confirmLiveOverride: false,
  });
  assert.equal(liveBlocked.status, 'REJECTED');
  assert.ok(liveBlocked.reason?.includes('LIVE'));
  if (prevAllow !== undefined) process.env.ALLOW_LIVE_TRADING = prevAllow;
  repo.close();

  // Mocked Binance Testnet Futures: verifies LIMIT params, SL/TP STOP_MARKET creation, DELETE cancel, and mismatch reconciliation
  const prevKey = process.env.BINANCE_FUTURES_TESTNET_API_KEY;
  const prevSec = process.env.BINANCE_FUTURES_TESTNET_API_SECRET;
  process.env.BINANCE_FUTURES_TESTNET_API_KEY = 'mock_testnet_key';
  process.env.BINANCE_FUTURES_TESTNET_API_SECRET = 'mock_testnet_secret';

  const recordedCalls: Array<{ url: string; method: string }> = [];
  const mockFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    recordedCalls.push({ url, method });

    if (url.includes('/fapi/v1/exchangeInfo')) {
      return new Response(
        JSON.stringify({
          symbols: [
            {
              symbol: 'BTCUSDT',
              status: 'TRADING',
              filters: [
                { filterType: 'PRICE_FILTER', tickSize: '0.10' },
                { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
                { filterType: 'MIN_NOTIONAL', minNotional: '5' },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url.includes('/fapi/v1/order') && method === 'POST') {
      if (url.includes('type=LIMIT')) {
        return new Response(
          JSON.stringify({ orderId: 77001, status: 'NEW', executedQty: '0', cumQuote: '0' }),
          { status: 200 },
        );
      }
      if (url.includes('type=STOP_MARKET')) {
        return new Response(JSON.stringify({ orderId: 77002, status: 'NEW' }), { status: 200 });
      }
      if (url.includes('type=TAKE_PROFIT_MARKET')) {
        return new Response(JSON.stringify({ orderId: 77003, status: 'NEW' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ orderId: 77004, status: 'FILLED', executedQty: '0.020', cumQuote: '1800.00' }),
        { status: 200 },
      );
    }

    if (url.includes('/fapi/v1/order') && method === 'DELETE') {
      return new Response(JSON.stringify({ orderId: 77001, status: 'CANCELED' }), { status: 200 });
    }

    if (url.includes('/fapi/v2/account')) {
      return new Response(
        JSON.stringify({ totalWalletBalance: '10000.00', availableBalance: '9500.00' }),
        { status: 200 },
      );
    }
    if (url.includes('/fapi/v1/openOrders')) {
      // Simulate open position without STOP_MARKET on exchange -> must flag UNPROTECTED / DEGRADED!
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes('/fapi/v2/positionRisk')) {
      return new Response(
        JSON.stringify([{ symbol: 'BTCUSDT', positionAmt: '0.020' }]),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  try {
    const repoMock = new QuantRepository(':memory:');
    const testExec = new ExchangeExecutionService(repoMock, mockFetch);

    // 1. Testnet LIMIT order must preserve LIMIT type, GTC, quantized price
    const lmtRes = await testExec.executeOrder({
      clientOrderId: 'TN-LMT-1',
      mode: 'TESTNET',
      venue: 'BINANCE_FUTURES',
      side: 'BUY',
      positionSide: 'LONG',
      orderType: 'LIMIT',
      qtyBtc: 0.025,
      referencePrice: 91000,
      limitPrice: 89500.43,
    });
    assert.equal(lmtRes.status, 'ACKNOWLEDGED');
    assert.equal(lmtRes.exchangeOrderId, '77001');
    const postLmtCall = recordedCalls.find((c) => c.method === 'POST' && c.url.includes('TN-LMT-1'));
    assert.ok(postLmtCall?.url.includes('type=LIMIT'));
    assert.ok(postLmtCall?.url.includes('timeInForce=GTC'));
    assert.ok(postLmtCall?.url.includes('price=89500.4'));

    // 2. Testnet remote DELETE cancel
    const cancelRes = await testExec.cancelOrder('TN-LMT-1');
    assert.equal(cancelRes.ok, true);
    assert.equal(cancelRes.order?.status, 'CANCELED');
    assert.ok(recordedCalls.some((c) => c.method === 'DELETE' && c.url.includes('origClientOrderId=TN-LMT-1')));

    // 3. Testnet Futures MARKET fill attaches SL + TP STOP_MARKET/TAKE_PROFIT_MARKET orders
    const mktRes = await testExec.executeOrder({
      clientOrderId: 'TN-MKT-1',
      mode: 'TESTNET',
      venue: 'BINANCE_FUTURES',
      side: 'BUY',
      positionSide: 'LONG',
      orderType: 'MARKET',
      qtyBtc: 0.02,
      referencePrice: 90000,
      stopLossPrice: 88500,
      takeProfitPrice: 92500,
    });
    assert.equal(mktRes.status, 'FILLED');
    assert.equal(mktRes.protectionVerified, true);
    assert.equal(mktRes.protectionSlOrderId, '77002');
    assert.equal(mktRes.protectionTpOrderId, '77003');

    // 4. Reconciliation detects unprotected Futures position on exchange -> status DEGRADED
    const recon = await testExec.reconcileWithExchange({
      config: { ...repoMock.getConfig(), executionMode: 'TESTNET', marketVenue: 'BINANCE_FUTURES' },
      activePosition: null,
    });
    assert.equal(recon.status, 'DEGRADED');
    assert.equal(recon.consistent, false);
    assert.equal(recon.protectionStatus?.protected, false);
    assert.ok(recon.mismatches.length >= 1);
    repoMock.close();
  } finally {
    if (prevKey !== undefined) process.env.BINANCE_FUTURES_TESTNET_API_KEY = prevKey;
    else delete process.env.BINANCE_FUTURES_TESTNET_API_KEY;
    if (prevSec !== undefined) process.env.BINANCE_FUTURES_TESTNET_API_SECRET = prevSec;
    else delete process.env.BINANCE_FUTURES_TESTNET_API_SECRET;
  }
});

test('HTTP Server API: RBAC/CSRF Auth, CORS Allowlist, Readiness/MarketHealth, Server Risk Gate Bypass Prevention, Paper Order & AI Fallback', async () => {
  const { app, repo, marketHub } = createQuantServerApp({
    dbPath: ':memory:',
    startMarketFeeds: false,
    sessionSecret: 'test-v3-secret-key',
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const requestJson = (
    urlPath: string,
    method = 'GET',
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; data: any }>((resolve, reject) => {
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: urlPath,
          method,
          agent: false,
          headers: {
            ...(payload
              ? {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(payload).toString(),
                }
              : {}),
            Connection: 'close',
            ...extraHeaders,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => {
            try {
              const raw = Buffer.concat(chunks).toString('utf8');
              resolve({
                status: res.statusCode ?? 0,
                headers: res.headers,
                data: raw ? JSON.parse(raw) : {},
              });
            } catch (err) {
              reject(err);
            }
          });
        },
      );
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });

  try {
    // 1. Unauthenticated writes MUST return 401 UNAUTHORIZED
    const unauthCfg = await requestJson('/api/config', 'PUT', { maxLeverage: 2 });
    assert.equal(unauthCfg.status, 401);
    const unauthOrder = await requestJson('/api/execution/order', 'POST', {
      clientOrderId: 'UNAUTH-1',
      side: 'BUY',
      positionSide: 'LONG',
      qtyBtc: 0.01,
      referencePrice: 92000,
    });
    assert.equal(unauthOrder.status, 401);

    // 2. Disallowed external CORS origin MUST be rejected (403)
    const badOrigin = await requestJson('/api/health', 'GET', undefined, {
      Origin: 'https://evil-attacker.example.com',
    });
    assert.equal(badOrigin.status, 403);

    // 3. Bootstrap operator session + CSRF headers
    const sessRes = await requestJson('/api/auth/session');
    assert.equal(sessRes.status, 200);
    assert.ok(sessRes.data.sessionToken && sessRes.data.csrfToken);
    const opHeaders = {
      'X-Session-Token': sessRes.data.sessionToken,
      'X-CSRF-Token': sessRes.data.csrfToken,
    };

    // Missing CSRF token MUST still return 401
    const noCsrfRes = await requestJson('/api/config', 'PUT', { maxLeverage: 2 }, {
      'X-Session-Token': sessRes.data.sessionToken,
    });
    assert.equal(noCsrfRes.status, 401);

    // 4. Readiness & Market Health endpoints
    const readyRes = await requestJson('/api/ready');
    assert.equal(readyRes.status, 200);
    assert.equal(readyRes.data.dbPing, true);
    assert.equal(readyRes.data.dbIntegrity.ok, true);
    assert.ok(readyRes.data.schemaVersion >= 3);

    const mHealthRes = await requestJson('/api/market-health');
    assert.equal(mHealthRes.status, 200);
    assert.ok(mHealthRes.data.streams);
    assert.ok('orderbook' in mHealthRes.data.streams);

    const execHealthRes = await requestJson('/api/execution/health');
    assert.equal(execHealthRes.status, 200);
    assert.equal(execHealthRes.data.liveStatus, 'LIVE_LOCKED');

    // 5. Health endpoint with 10 dependencies + security headers
    const healthRes = await requestJson('/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.data.ok, true);
    assert.equal(healthRes.data.status, 'HEALTHY');
    assert.ok(healthRes.headers['x-correlation-id']);
    assert.equal(healthRes.headers['x-content-type-options'], 'nosniff');
    const depKeys = [
      'apiServer',
      'database',
      'marketDataRest',
      'marketDataWs',
      'orderbookFeed',
      'fundingFeed',
      'agentEngine',
      'riskEngine',
      'paperTradingEngine',
      'executionEngine',
    ];
    for (const k of depKeys) {
      assert.ok(healthRes.data.dependencies?.[k], `/api/health must include dependency ${k}`);
    }

    // 6. Update config with operator auth & verify clamping + persistence
    const cfgRes = await requestJson(
      '/api/config',
      'PUT',
      {
        marketVenue: 'BINANCE_FUTURES',
        maxLeverage: 99,
        riskPerTradePct: 1.5,
      },
      opHeaders,
    );
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.data.config.marketVenue, 'BINANCE_FUTURES');
    assert.equal(cfgRes.data.config.maxLeverage, 5, 'Server must clamp excessive leverage <= 5');

    // 7. Server-Side Risk Gate blocks bypass attempt exceeding Spot 1x leverage
    const excessLevRes = await requestJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'HTTP-BYPASS-LEV',
        mode: 'PAPER',
        venue: 'BINANCE_SPOT',
        side: 'BUY',
        positionSide: 'LONG',
        qtyBtc: 2.5, // $230k notional > $100k Spot 1x cap!
        referencePrice: 92000,
      },
      opHeaders,
    );
    assert.equal(excessLevRes.status, 422);
    assert.equal(excessLevRes.data.code, 'RISK_REJECTED');

    // 8. Server-Side Risk Gate blocks orders when Emergency Stop Kill Switch is active
    const stopOn = await requestJson('/api/risk/emergency-stop', 'POST', { active: true }, opHeaders);
    assert.equal(stopOn.status, 200);
    assert.equal(stopOn.data.accountState.emergencyStopActive, true);

    const blockedByKill = await requestJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'HTTP-KILL-BLOCK',
        mode: 'PAPER',
        venue: 'BINANCE_SPOT',
        side: 'BUY',
        positionSide: 'LONG',
        qtyBtc: 0.02,
        referencePrice: 92000,
      },
      opHeaders,
    );
    assert.equal(blockedByKill.status, 422);
    assert.equal(blockedByKill.data.code, 'RISK_REJECTED');

    // Disarm Kill Switch before placing legitimate orders
    await requestJson('/api/risk/emergency-stop', 'POST', { active: false }, opHeaders);

    // 9. Paper Market Execution Order endpoint
    const ordRes = await requestJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'HTTP-PAPER-1',
        mode: 'PAPER',
        venue: 'BINANCE_SPOT',
        side: 'BUY',
        positionSide: 'LONG',
        qtyBtc: 0.02,
        referencePrice: 92000,
      },
      opHeaders,
    );
    assert.equal(ordRes.status, 200);
    assert.equal(ordRes.data.order.status, 'FILLED');

    // 10. Resting Paper LIMIT order (ACKNOWLEDGED) + Reconcile + Cancel endpoint
    const lmtRes = await requestJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'HTTP-LIMIT-1',
        mode: 'PAPER',
        venue: 'BINANCE_SPOT',
        side: 'BUY',
        positionSide: 'LONG',
        orderType: 'LIMIT',
        qtyBtc: 0.05,
        referencePrice: 92000,
        limitPrice: 88000,
      },
      opHeaders,
    );
    assert.equal(lmtRes.status, 200);
    assert.equal(lmtRes.data.order.status, 'ACKNOWLEDGED');
    assert.equal(lmtRes.data.reconciliation.openLimitOrdersCount, 1);
    assert.equal(lmtRes.data.reconciliation.pendingOrdersMarginUsd, 880);

    const recRes = await requestJson('/api/execution/reconcile');
    assert.equal(recRes.status, 200);
    assert.equal(recRes.data.reconciliation.consistent, true);
    assert.equal(recRes.data.reconciliation.openLimitOrdersCount, 1);

    const cancelRes = await requestJson(
      '/api/execution/cancel',
      'POST',
      { clientOrderId: 'HTTP-LIMIT-1' },
      opHeaders,
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.order.status, 'CANCELED');
    assert.equal(cancelRes.data.reconciliation.pendingOrdersMarginUsd, 0);

    // 11. Invalid LIVE order must fail with 422
    const liveRes = await requestJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'HTTP-LIVE-1',
        mode: 'LIVE',
        venue: 'BINANCE_SPOT',
        side: 'BUY',
        positionSide: 'LONG',
        qtyBtc: 0.02,
        referencePrice: 92000,
      },
      opHeaders,
    );
    assert.equal(liveRes.status, 422);

    // 12. Bearer AEGIS_API_TOKEN env auth + State retrieval verifies persistence
    const prevApiToken = process.env.AEGIS_API_TOKEN;
    process.env.AEGIS_API_TOKEN = 'ci_operator_bearer_token_v3';
    try {
      const bearerCfg = await requestJson(
        '/api/config',
        'PUT',
        { riskPerTradePct: 1.25 },
        { Authorization: 'Bearer ci_operator_bearer_token_v3' },
      );
      assert.equal(bearerCfg.status, 200);
      assert.equal(bearerCfg.data.config.riskPerTradePct, 1.25);
    } finally {
      if (prevApiToken !== undefined) process.env.AEGIS_API_TOKEN = prevApiToken;
      else delete process.env.AEGIS_API_TOKEN;
    }

    const stateRes = await requestJson('/api/state');
    assert.equal(stateRes.data.accountState.emergencyStopActive, false);
    assert.equal(stateRes.data.orders.length, 3);
    assert.ok(stateRes.data.reconciliation);

    // 12b. Multi-timeframe & Agent Auto-Trading config persistence + ?interval endpoint query
    const tfCfgRes = await requestJson(
      '/api/config',
      'PUT',
      {
        tradingTimeframe: '1h',
        autoTradeProfile: 'SNIPER_HIGH_WINRATE',
        enableTrailingStopAfterTp1: false,
        autoCooldownMinutes: 999,
        maxDailyAutoTrades: 0,
      },
      opHeaders,
    );
    assert.equal(tfCfgRes.status, 200);
    assert.equal(tfCfgRes.data.config.tradingTimeframe, '1h');
    assert.equal(tfCfgRes.data.config.autoTradeProfile, 'SNIPER_HIGH_WINRATE');
    assert.equal(tfCfgRes.data.config.enableTrailingStopAfterTp1, false);
    assert.equal(tfCfgRes.data.config.autoCooldownMinutes, 240, 'Cooldown must clamp to max 240m');
    assert.equal(tfCfgRes.data.config.maxDailyAutoTrades, 1, 'Daily quota must clamp to min 1');

    const badTfRes = await requestJson(
      '/api/config',
      'PUT',
      { tradingTimeframe: '2w' },
      opHeaders,
    );
    assert.equal(badTfRes.status, 200);
    assert.equal(badTfRes.data.config.tradingTimeframe, '1h', 'Invalid timeframe must fall back to prior valid value');

    const marketDailyRes = await requestJson('/api/btc-market?venue=BINANCE_SPOT&interval=1d');
    assert.equal(marketDailyRes.status, 200);
    assert.equal(marketDailyRes.data.health?.timeframe, '1d');

    // 13. Gemini advisory without key returns graceful unavailable payload
    const prevGem = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const aiRes = await requestJson(
      '/api/ai/analyze',
      'POST',
      {
        price: 92000,
        venue: 'BINANCE_SPOT',
        regime: 'Tích lũy Nén Biến động',
        indicators: {
          ema21: 91900,
          ema50: 91500,
          ema200: 90000,
          rsi14: 55,
          adx14: 22,
          atr14: 350,
          atrPct: 0.38,
          spreadBps: 1.2,
          orderbookImbalance: 0.1,
          volumeRatio: 1.1,
          htfSource: 'EXCHANGE_KLINES',
          h1Bias: 'LONG',
          h4Bias: 'LONG',
          d1Bias: 'LONG',
          volumeProfile: { poc: 91800, vah: 92200, val: 91200, lookbackBars: 96 },
          fundingRate: null,
        },
        councilDirection: 'LONG',
        councilScore: 72,
      },
      opHeaders,
    );
    assert.equal(aiRes.status, 200);
    assert.equal(aiRes.data.advisory.configured, false);
    if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;

    // 14. Multi-Exchange Status & Server-Side Verification (/api/exchanges/status & /api/exchanges/verify)
    const exStatusRes = await requestJson('/api/exchanges/status?probe=0');
    assert.equal(exStatusRes.status, 200);
    assert.equal(exStatusRes.data.ok, true);
    assert.equal(exStatusRes.data.connectors.length, 6);
    assert.deepEqual(
      exStatusRes.data.connectors.map((c: { exchangeId: string }) => c.exchangeId),
      ['binance', 'bybit', 'okx', 'bitget', 'coinbase', 'kraken'],
    );

    // Unauthenticated POST /api/exchanges/verify MUST fail with 401
    const unauthVerify = await requestJson('/api/exchanges/verify', 'POST', { exchangeId: 'bybit' });
    assert.equal(unauthVerify.status, 401);

    // Invalid exchangeId with operator auth MUST fail with 400
    const badVerify = await requestJson('/api/exchanges/verify', 'POST', { exchangeId: 'ftx' }, opHeaders);
    assert.equal(badVerify.status, 400);

    // Persist exchangeId selection in config & guard invalid exchangeId fallback
    const okxCfgRes = await requestJson('/api/config', 'PUT', { exchangeId: 'okx' }, opHeaders);
    assert.equal(okxCfgRes.status, 200);
    assert.equal(okxCfgRes.data.config.exchangeId, 'okx');
    const badExCfgRes = await requestJson('/api/config', 'PUT', { exchangeId: 'invalid_ex' }, opHeaders);
    assert.equal(badExCfgRes.status, 200);
    assert.equal(badExCfgRes.data.config.exchangeId, 'okx');

    // 15. ADAPTIVE_QUANT + dynamicLeverageEnabled config persistence & Reduce-Only exit bypasses Kill Switch
    const smartCfgRes = await requestJson(
      '/api/config',
      'PUT',
      {
        sizingMethod: 'ADAPTIVE_QUANT',
        dynamicLeverageEnabled: false,
        marketVenue: 'BINANCE_FUTURES',
        maxLeverage: 3,
      },
      opHeaders,
    );
    assert.equal(smartCfgRes.status, 200);
    assert.equal(smartCfgRes.data.config.sizingMethod, 'ADAPTIVE_QUANT');
    assert.equal(smartCfgRes.data.config.dynamicLeverageEnabled, false);

    // Enable Emergency Kill Switch -> normal entry is blocked, but Reduce-Only TP1/EXIT MUST still execute
    const killOn = await requestJson('/api/risk/emergency-stop', 'POST', { active: true }, opHeaders);
    assert.equal(killOn.status, 200);

    const blockedEntry = await requestJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'HTTP-ENTRY-BLOCKED',
        mode: 'PAPER',
        venue: 'BINANCE_FUTURES',
        side: 'BUY',
        positionSide: 'LONG',
        qtyBtc: 0.02,
        referencePrice: 92000,
        orderRole: 'ENTRY',
      },
      opHeaders,
    );
    assert.equal(blockedEntry.status, 422);

    const reduceExit = await requestJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'HTTP-REDUCE-EXIT-1',
        mode: 'PAPER',
        venue: 'BINANCE_FUTURES',
        side: 'SELL',
        positionSide: 'LONG',
        qtyBtc: 0.02,
        referencePrice: 93000,
        reduceOnly: true,
        orderRole: 'FINAL_EXIT',
      },
      opHeaders,
    );
    assert.equal(reduceExit.status, 200);
    assert.equal(reduceExit.data.order.status, 'FILLED');
    assert.equal(reduceExit.data.order.reduceOnly, true);
    assert.equal(reduceExit.data.order.orderRole, 'FINAL_EXIT');

    // 16. Security & Server Risk Gate parity: Spot SHORT blocked, Weekly Loss Limit enforced, backupTo confines paths
    await requestJson('/api/risk/emergency-stop', 'POST', { active: false }, opHeaders);
    const spotShortBlock = await requestJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'HTTP-SPOT-SHORT-BLOCK',
        mode: 'PAPER',
        venue: 'BINANCE_SPOT',
        side: 'SELL',
        positionSide: 'SHORT',
        qtyBtc: 0.02,
        referencePrice: 92000,
      },
      opHeaders,
    );
    assert.equal(spotShortBlock.status, 422);
    assert.ok(String(spotShortBlock.data.error).includes('SPOT_SHORT_BLOCKED'));

    const accWeeklyBreach = {
      ...repo.getAccountState(),
      weeklyStartEquity: 100000,
      weeklyPnlUsd: -7000,
    };
    const syncWeekly = await requestJson('/api/state/sync', 'POST', { accountState: accWeeklyBreach }, opHeaders);
    assert.equal(syncWeekly.status, 200);

    const weeklyLossBlock = await requestJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'HTTP-WEEKLY-LOSS-BLOCK',
        mode: 'PAPER',
        venue: 'BINANCE_FUTURES',
        side: 'BUY',
        positionSide: 'LONG',
        qtyBtc: 0.02,
        referencePrice: 92000,
      },
      opHeaders,
    );
    assert.equal(weeklyLossBlock.status, 422);
    assert.ok(String(weeklyLossBlock.data.error).includes('WEEKLY_LOSS_LIMIT'));

    assert.throws(() => {
      repo.backupTo('/etc/aegis-escape-backup.sqlite');
    }, /escapes|must reside/i);

    // 17. GET /api/market/correlations returns computed symmetric 5x5 matrix report cleanly
    const corrRes = await requestJson('/api/market/correlations?interval=1h&window=48');
    assert.equal(corrRes.status, 200);
    assert.equal(corrRes.data.ok, true);
    assert.equal(corrRes.data.report.timeframe, '1h');
    assert.equal(corrRes.data.report.lookbackBars, 48);
    assert.equal(corrRes.data.report.matrix.length, 5);
    assert.equal(corrRes.data.report.matrix[0][0].r, 1);
    assert.equal(corrRes.data.report.matrix[0][1].r, corrRes.data.report.matrix[1][0].r);

    // 18. GET /api/market/volatility-index & autoAdjustSlTpByVolatility persistence
    const volRes = await requestJson('/api/market/volatility-index');
    assert.equal(volRes.status, 200);
    assert.equal(volRes.data.ok, true);
    assert.ok(volRes.data.report.currentRviScore >= 4 && volRes.data.report.currentRviScore <= 100);
    assert.ok(volRes.data.report.series.length > 20);

    const toggleOffCfg = await requestJson(
      '/api/config',
      'PUT',
      { autoAdjustSlTpByVolatility: false },
      opHeaders,
    );
    assert.equal(toggleOffCfg.status, 200);
    assert.equal(toggleOffCfg.data.config.autoAdjustSlTpByVolatility, false);

    const volOffRes = await requestJson('/api/market/volatility-index');
    assert.equal(volOffRes.status, 200);
    assert.equal(volOffRes.data.report.adjustment.enabled, false);
    assert.equal(volOffRes.data.report.adjustment.slMultiplier, 1);

    // 19. GET /api/market/pnl-distribution returns multi-timeframe volatility trade ledger + caches cleanly
    const pnlDistRes = await requestJson('/api/market/pnl-distribution?venue=BINANCE_SPOT&activeTf=15m');
    assert.equal(pnlDistRes.status, 200);
    assert.equal(pnlDistRes.data.ok, true);
    assert.deepEqual(pnlDistRes.data.timeframes, ['5m', '15m', '1h', '4h', '1d']);
    assert.ok(Array.isArray(pnlDistRes.data.samples) && pnlDistRes.data.samples.length > 0);
    const pnlDistCached = await requestJson('/api/market/pnl-distribution?venue=BINANCE_SPOT&activeTf=15m');
    assert.equal(pnlDistCached.status, 200);
    assert.equal(pnlDistCached.data.cached, true);
  } finally {
    marketHub.stop();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    repo.close();
  }
});

test('MultiExchangeHub: Deterministic Top-6 Exchange Signers, Secret Non-Exposure, and Mocked Auth Verification', async () => {
  assert.equal(TOP_EXCHANGES_CATALOG.length, 6);

  // 1. Deterministic HMAC / SHA512 signature checks
  const bybitSig = signBybitV5({
    timestampMs: '1700000000000',
    apiKey: 'bybit_pub',
    recvWindow: '5000',
    payload: 'accountType=UNIFIED',
    apiSecret: 'bybit_sec',
  });
  assert.match(bybitSig, /^[0-9a-f]{64}$/);
  assert.equal(
    bybitSig,
    signBybitV5({
      timestampMs: '1700000000000',
      apiKey: 'bybit_pub',
      recvWindow: '5000',
      payload: 'accountType=UNIFIED',
      apiSecret: 'bybit_sec',
    }),
  );

  const okxSig = signOkxV5({
    timestampIso: '2026-11-24T12:00:00.000Z',
    method: 'GET',
    requestPath: '/api/v5/account/balance',
    apiSecret: 'okx_sec',
  });
  assert.ok(okxSig.endsWith('=') || okxSig.length >= 40);

  const bitgetSig = signBitgetV2({
    timestampMs: '1700000000000',
    method: 'GET',
    requestPath: '/api/v2/spot/account/assets',
    apiSecret: 'bitget_sec',
  });
  assert.ok(bitgetSig.length >= 40);

  const krakenSig = signKrakenPrivate({
    urlPath: '/0/private/Balance',
    nonce: '1700000000000000',
    postData: 'nonce=1700000000000000',
    apiSecretBase64: Buffer.from('kraken_secret_bytes_123456').toString('base64'),
  });
  assert.ok(krakenSig.length >= 60);

  assert.equal(buildCoinbaseCdpOrLegacyHint('cb_key', '-----BEGIN EC PRIVATE KEY-----\nabc').isPemEcdsaKey, true);

  // 2. Mocked MultiExchangeHub verification ensures secrets never leak in output and auth routes work
  const prevBybitKey = process.env.BYBIT_API_KEY;
  const prevBybitSec = process.env.BYBIT_API_SECRET;
  const prevBybitTest = process.env.BYBIT_TESTNET;
  const prevOkxKey = process.env.OKX_API_KEY;
  const prevOkxSec = process.env.OKX_API_SECRET;
  const prevOkxPass = process.env.OKX_PASSPHRASE;

  process.env.BYBIT_API_KEY = 'TEST_BYBIT_KEY_TOPSECRET';
  process.env.BYBIT_API_SECRET = 'TEST_BYBIT_SECRET_TOPSECRET';
  process.env.BYBIT_TESTNET = 'true';
  delete process.env.OKX_API_KEY;
  delete process.env.OKX_API_SECRET;
  delete process.env.OKX_PASSPHRASE;

  const mockFetch = async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/v5/market/tickers')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          result: {
            list: [{ lastPrice: '92500.50', bid1Price: '92500.00', ask1Price: '92501.00', price24hPcnt: '0.021', turnover24h: '125000000' }],
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes('/v5/account/wallet-balance')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          result: { list: [{ totalEquity: '25000.00' }] },
        }),
        { status: 200 },
      );
    }
    if (url.includes('/api/v5/market/ticker')) {
      return new Response(
        JSON.stringify({
          code: '0',
          data: [{ last: '92510.00', bidPx: '92509.00', askPx: '92511.00', open24h: '91000.00', volCcy24h: '98000000' }],
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  try {
    const hub = new MultiExchangeHub(mockFetch);
    const statuses = hub.getConnectorStatuses();
    const bybitStatus = statuses.find((s) => s.exchangeId === 'bybit')!;
    assert.equal(bybitStatus.authStatus, 'READY_TESTNET');
    // Must NEVER expose raw secret or apiKey in status serialization
    const serializedStatus = JSON.stringify(statuses);
    assert.equal(serializedStatus.includes('TEST_BYBIT_KEY_TOPSECRET'), false);
    assert.equal(serializedStatus.includes('TEST_BYBIT_SECRET_TOPSECRET'), false);

    const verifiedBybit = await hub.verifyExchangeConnection('bybit');
    assert.equal(verifiedBybit.publicFeedOk, true);
    assert.equal(verifiedBybit.publicPrice, 92500.5);
    assert.equal(verifiedBybit.authAttempted, true);
    assert.equal(verifiedBybit.authVerified, true);
    assert.equal(verifiedBybit.environment, 'TESTNET');
    assert.ok(verifiedBybit.accountSummary?.includes('25000.00'));
    assert.equal(JSON.stringify(verifiedBybit).includes('TEST_BYBIT_SECRET_TOPSECRET'), false);

    const unconfiguredOkx = await hub.verifyExchangeConnection('okx');
    assert.equal(unconfiguredOkx.publicFeedOk, true);
    assert.equal(unconfiguredOkx.authAttempted, false);
    assert.equal(unconfiguredOkx.environment, 'PUBLIC_ONLY');
  } finally {
    if (prevBybitKey !== undefined) process.env.BYBIT_API_KEY = prevBybitKey;
    else delete process.env.BYBIT_API_KEY;
    if (prevBybitSec !== undefined) process.env.BYBIT_API_SECRET = prevBybitSec;
    else delete process.env.BYBIT_API_SECRET;
    if (prevBybitTest !== undefined) process.env.BYBIT_TESTNET = prevBybitTest;
    else delete process.env.BYBIT_TESTNET;
    if (prevOkxKey !== undefined) process.env.OKX_API_KEY = prevOkxKey;
    if (prevOkxSec !== undefined) process.env.OKX_API_SECRET = prevOkxSec;
    if (prevOkxPass !== undefined) process.env.OKX_PASSPHRASE = prevOkxPass;
  }
});

test('fetchMultiAssetCorrelationMatrix computes EXCHANGE_KLINES correlations from Binance REST rows and cleanly falls back on network failure', async () => {
  const pastNow = Date.now() - 120_000;
  const makeKlines = (mult: number, base: number) =>
    Array.from({ length: 30 }, (_, i) => {
      const openTime = pastNow - (30 - i) * 900_000;
      const closeTime = openTime + 899_999;
      const drift = Math.sin(i * 0.55) * 0.015 * mult + i * 0.002 * mult;
      const close = Number((base * Math.exp(drift)).toFixed(4));
      return [openTime, String(close), String(close), String(close), String(close), '100', closeTime];
    });

  const liveMockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('symbol=BTCUSDT')) return new Response(JSON.stringify(makeKlines(1.0, 92000)), { status: 200 });
    if (url.includes('symbol=ETHUSDT')) return new Response(JSON.stringify(makeKlines(0.95, 3200)), { status: 200 });
    if (url.includes('symbol=SOLUSDT')) return new Response(JSON.stringify(makeKlines(1.25, 210)), { status: 200 });
    if (url.includes('symbol=BNBUSDT')) return new Response(JSON.stringify(makeKlines(0.7, 640)), { status: 200 });
    if (url.includes('symbol=XRPUSDT')) return new Response(JSON.stringify(makeKlines(-0.8, 1.5)), { status: 200 });
    return new Response(JSON.stringify([]), { status: 404 });
  }) as unknown as typeof fetch;

  const liveReport = await fetchMultiAssetCorrelationMatrix({
    interval: '15m',
    lookbackBars: 24,
    fetchImpl: liveMockFetch,
  });
  assert.equal(liveReport.dataStatus, 'EXCHANGE_KLINES');
  assert.ok(liveReport.ethBtcCorrelation > 0.99);
  assert.ok(liveReport.solBtcCorrelation > 0.99);
  assert.ok(liveReport.matrix[0][4].r < -0.95);

  const failingFetch = (async () => {
    throw new Error('Network unreachable');
  }) as unknown as typeof fetch;
  const fallbackReport = await fetchMultiAssetCorrelationMatrix({
    interval: '4h',
    lookbackBars: 32,
    fetchImpl: failingFetch,
  });
  assert.equal(fallbackReport.dataStatus, 'SIMULATED_MODEL');
  assert.equal(fallbackReport.timeframe, '4h');
  assert.equal(fallbackReport.matrix.length, 5);
});

test('fetchRealTimeVolatilityIndex builds 1H RVI from mocked 1m Binance klines and falls back on error', async () => {
  const pastNow = Date.now() - 120_000;
  const rows1m = Array.from({ length: 75 }, (_, i) => {
    const openTime = pastNow - (75 - i) * 60_000;
    const closeTime = openTime + 59_999;
    const base = 92000 + Math.sin(i * 0.4) * 260;
    const high = base * 1.0022;
    const low = base * 0.9978;
    return [openTime, String(base), String(high), String(low), String(base + 45), '85', closeTime];
  });

  const liveMockFetch = (async () => new Response(JSON.stringify(rows1m), { status: 200 })) as unknown as typeof fetch;
  const liveVol = await fetchRealTimeVolatilityIndex({
    venue: 'BINANCE_SPOT',
    autoAdjustEnabled: true,
    slAtrMult: 1.5,
    effectiveMinRr: 2.0,
    fetchImpl: liveMockFetch,
  });
  assert.equal(liveVol.dataStatus, 'EXCHANGE_1M_KLINES');
  assert.ok(liveVol.series.length >= 50);
  assert.ok(liveVol.currentRviScore >= 30);

  const failingFetch = (async () => {
    throw new Error('offline');
  }) as unknown as typeof fetch;
  const proxyVol = await fetchRealTimeVolatilityIndex({
    venue: 'BINANCE_SPOT',
    autoAdjustEnabled: true,
    fetchImpl: failingFetch,
  });
  assert.equal(proxyVol.dataStatus, 'CANDLE_PROXY');
  assert.ok(proxyVol.series.length >= 50);
});

test('Server audit: PUT /api/config syncs initialCapital on clean session, /api/health lists 8 Agents, and /api/execution/order rolls over stale UTC daily loss window', async () => {
  const { app, repo } = createQuantServerApp({
    dbPath: ':memory:',
    startMarketFeeds: false,
    sessionSecret: 'test-audit-secret',
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const reqJson = (
    urlPath: string,
    method = 'GET',
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ) =>
    new Promise<{ status: number; data: any }>((resolve, reject) => {
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: urlPath,
          method,
          agent: false,
          headers: {
            ...(payload
              ? {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(payload).toString(),
                }
              : {}),
            Connection: 'close',
            ...extraHeaders,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            resolve({ status: res.statusCode ?? 0, data: raw ? JSON.parse(raw) : {} });
          });
        },
      );
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });

  try {
    const sess = await reqJson('/api/auth/session');
    assert.equal(sess.status, 200);
    const opHeaders = {
      'X-Session-Token': sess.data.sessionToken,
      'X-CSRF-Token': sess.data.csrfToken,
    };

    // 1. /api/health reports 8 Agents
    const healthRes = await reqJson('/api/health');
    assert.equal(healthRes.status, 200);
    assert.ok(
      String(healthRes.data.dependencies.agentEngine.detail).includes('8 Agents'),
      'agentEngine health detail must reflect 8 Agents',
    );

    // 2. PUT /api/config updates initialCapital & syncs clean SQLite accountState
    const cfgRes = await reqJson(
      '/api/config',
      'PUT',
      { initialCapital: 250000 },
      opHeaders,
    );
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.data.config.initialCapital, 250000);
    assert.equal(cfgRes.data.accountState?.equity, 250000);

    const stateRes = await reqJson('/api/state');
    assert.equal(stateRes.data.accountState.equity, 250000);
    assert.equal(stateRes.data.accountState.dailyStartEquity, 250000);

    // 3. Stale UTC yesterday daily loss must roll over before Risk Gate blocks today's order
    const currAcc = repo.getAccountState();
    repo.saveAccountState({
      ...currAcc,
      lastDayKey: '2020-01-01',
      dailyPnlUsd: -50000,
    });

    const orderRes = await reqJson(
      '/api/execution/order',
      'POST',
      {
        clientOrderId: 'ORD-UTC-ROLLOVER-01',
        mode: 'PAPER',
        venue: 'BINANCE_SPOT',
        side: 'BUY',
        positionSide: 'LONG',
        orderType: 'MARKET',
        qtyBtc: 0.05,
        referencePrice: 92000,
      },
      opHeaders,
    );
    assert.equal(orderRes.status, 200, 'Order must pass after stale UTC day rollover');
    assert.equal(orderRes.data.ok, true);
    assert.equal(repo.getAccountState().dailyPnlUsd, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});





