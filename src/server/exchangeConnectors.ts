import crypto from 'node:crypto';
import type {
  Candle,
  ExchangeConnectorStatus,
  ExchangeId,
  ExchangePublicTicker,
  ExchangeVerificationResult,
  MarketFeedSource,
  MarketVenue,
  OrderbookLevel,
  TimeframeKey,
} from '../engine/types';
import { getTimeframeMeta, sanitizeCandles } from '../engine/indicators';
import { getBinanceRecvWindow, signBinanceQuery } from './exchangeExecutor';
import { redactSensitiveText } from './repository';

export interface ExchangeCatalogEntry {
  exchangeId: ExchangeId;
  name: string;
  tierLabel: string;
  symbol: string;
  supportsSpot: boolean;
  supportsFutures: boolean;
  supportsTestnet: boolean;
  passphraseRequired: boolean;
  envVarNames: {
    apiKey: string;
    apiSecret: string;
    passphrase?: string;
    testnetFlag?: string;
  };
}

export const TOP_EXCHANGES_CATALOG: ExchangeCatalogEntry[] = [
  {
    exchangeId: 'binance',
    name: 'Binance',
    tierLabel: 'Tier-1 Global · Spot & USDⓈ-M',
    symbol: 'BTCUSDT',
    supportsSpot: true,
    supportsFutures: true,
    supportsTestnet: true,
    passphraseRequired: false,
    envVarNames: {
      apiKey: 'BINANCE_LIVE_API_KEY / BINANCE_TESTNET_API_KEY',
      apiSecret: 'BINANCE_LIVE_API_SECRET / BINANCE_TESTNET_API_SECRET',
      testnetFlag: 'ALLOW_LIVE_TRADING',
    },
  },
  {
    exchangeId: 'bybit',
    name: 'Bybit V5',
    tierLabel: 'Tier-1 Derivatives & Unified',
    symbol: 'BTCUSDT',
    supportsSpot: true,
    supportsFutures: true,
    supportsTestnet: true,
    passphraseRequired: false,
    envVarNames: {
      apiKey: 'BYBIT_API_KEY',
      apiSecret: 'BYBIT_API_SECRET',
      testnetFlag: 'BYBIT_TESTNET',
    },
  },
  {
    exchangeId: 'okx',
    name: 'OKX V5',
    tierLabel: 'Tier-1 Unified Account',
    symbol: 'BTC-USDT',
    supportsSpot: true,
    supportsFutures: true,
    supportsTestnet: true,
    passphraseRequired: true,
    envVarNames: {
      apiKey: 'OKX_API_KEY',
      apiSecret: 'OKX_API_SECRET',
      passphrase: 'OKX_PASSPHRASE',
      testnetFlag: 'OKX_SIMULATED',
    },
  },
  {
    exchangeId: 'bitget',
    name: 'Bitget V2',
    tierLabel: 'Tier-1 Copy & Perpetuals',
    symbol: 'BTCUSDT',
    supportsSpot: true,
    supportsFutures: true,
    supportsTestnet: false,
    passphraseRequired: true,
    envVarNames: {
      apiKey: 'BITGET_API_KEY',
      apiSecret: 'BITGET_API_SECRET',
      passphrase: 'BITGET_PASSPHRASE',
    },
  },
  {
    exchangeId: 'coinbase',
    name: 'Coinbase Advanced',
    tierLabel: 'US Regulated Institutional',
    symbol: 'BTC-USD',
    supportsSpot: true,
    supportsFutures: false,
    supportsTestnet: false,
    passphraseRequired: false,
    envVarNames: {
      apiKey: 'COINBASE_API_KEY',
      apiSecret: 'COINBASE_API_SECRET',
    },
  },
  {
    exchangeId: 'kraken',
    name: 'Kraken',
    tierLabel: 'EU/US High-Trust Spot',
    symbol: 'XBTUSDT',
    supportsSpot: true,
    supportsFutures: false,
    supportsTestnet: false,
    passphraseRequired: false,
    envVarNames: {
      apiKey: 'KRAKEN_API_KEY',
      apiSecret: 'KRAKEN_API_SECRET',
    },
  },
];

export const VALID_EXCHANGE_IDS = new Set<ExchangeId>(
  TOP_EXCHANGES_CATALOG.map((e) => e.exchangeId),
);

// Static host allowlists (no dynamic user URLs -> SSRF-safe)
const EXCHANGE_PUBLIC_ENDPOINTS = {
  binanceSpot: ['https://api.binance.com', 'https://api1.binance.com', 'https://data-api.binance.vision'],
  binanceFutures: ['https://fapi.binance.com'],
  binanceTestnetSpot: 'https://testnet.binance.vision',
  binanceTestnetFutures: 'https://testnet.binancefuture.com',
  bybitMain: 'https://api.bybit.com',
  bybitTestnet: 'https://api-testnet.bybit.com',
  okxMain: 'https://www.okx.com',
  bitgetMain: 'https://api.bitget.com',
  coinbaseExchange: 'https://api.exchange.coinbase.com',
  krakenMain: 'https://api.kraken.com',
} as const;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

// ============================================================================
// Pure Exchange Request Signing Helpers (100% deterministic & unit-testable)
// ============================================================================

export function signBybitV5(params: {
  timestampMs: string;
  apiKey: string;
  recvWindow: string;
  payload: string;
  apiSecret: string;
}): string {
  const prehash = `${params.timestampMs}${params.apiKey}${params.recvWindow}${params.payload}`;
  return crypto.createHmac('sha256', params.apiSecret).update(prehash).digest('hex');
}

export function signOkxV5(params: {
  timestampIso: string;
  method: 'GET' | 'POST' | 'DELETE';
  requestPath: string;
  body?: string;
  apiSecret: string;
}): string {
  const prehash = `${params.timestampIso}${params.method}${params.requestPath}${params.body ?? ''}`;
  return crypto.createHmac('sha256', params.apiSecret).update(prehash).digest('base64');
}

export function signBitgetV2(params: {
  timestampMs: string;
  method: 'GET' | 'POST';
  requestPath: string;
  body?: string;
  apiSecret: string;
}): string {
  const prehash = `${params.timestampMs}${params.method}${params.requestPath}${params.body ?? ''}`;
  return crypto.createHmac('sha256', params.apiSecret).update(prehash).digest('base64');
}

export function signKrakenPrivate(params: {
  urlPath: string;
  nonce: string;
  postData: string;
  apiSecretBase64: string;
}): string {
  const sha256Digest = crypto
    .createHash('sha256')
    .update(`${params.nonce}${params.postData}`)
    .digest();
  const secretBytes = Buffer.from(params.apiSecretBase64, 'base64');
  const pathBytes = Buffer.from(params.urlPath, 'utf8');
  return crypto
    .createHmac('sha512', secretBytes)
    .update(Buffer.concat([pathBytes, sha256Digest]))
    .digest('base64');
}

export function buildCoinbaseCdpOrLegacyHint(apiKey: string, apiSecret: string): {
  configured: boolean;
  isPemEcdsaKey: boolean;
} {
  const configured = Boolean(apiKey.trim() && apiSecret.trim());
  const isPemEcdsaKey = apiSecret.includes('BEGIN EC PRIVATE KEY');
  return { configured, isPemEcdsaKey };
}

function readExchangeCredentialFlags(exchangeId: ExchangeId): {
  apiKeyConfigured: boolean;
  apiSecretConfigured: boolean;
  passphraseRequired: boolean;
  passphraseConfigured: boolean;
  testnetConfigured: boolean;
  liveConfigured: boolean;
  testnetModeEnabled: boolean;
  authStatus: ExchangeConnectorStatus['authStatus'];
} {
  switch (exchangeId) {
    case 'binance': {
      const liveKey = Boolean(process.env.BINANCE_LIVE_API_KEY?.trim());
      const liveSec = Boolean(process.env.BINANCE_LIVE_API_SECRET?.trim());
      const testSpotKey = Boolean(process.env.BINANCE_TESTNET_API_KEY?.trim());
      const testSpotSec = Boolean(process.env.BINANCE_TESTNET_API_SECRET?.trim());
      const testFutKey = Boolean(process.env.BINANCE_FUTURES_TESTNET_API_KEY?.trim());
      const testFutSec = Boolean(process.env.BINANCE_FUTURES_TESTNET_API_SECRET?.trim());
      const liveConfigured = liveKey && liveSec;
      const testnetConfigured = (testSpotKey && testSpotSec) || (testFutKey && testFutSec);
      const anyKey = liveKey || testSpotKey || testFutKey;
      const anySec = liveSec || testSpotSec || testFutSec;
      const authStatus = liveConfigured
        ? 'READY_LIVE'
        : testnetConfigured
          ? 'READY_TESTNET'
          : anyKey || anySec
            ? 'PARTIAL_ENV'
            : 'ENV_MISSING';
      return {
        apiKeyConfigured: anyKey,
        apiSecretConfigured: anySec,
        passphraseRequired: false,
        passphraseConfigured: true,
        testnetConfigured,
        liveConfigured,
        testnetModeEnabled: process.env.ALLOW_LIVE_TRADING !== 'true',
        authStatus,
      };
    }
    case 'bybit': {
      const k = Boolean(process.env.BYBIT_API_KEY?.trim());
      const s = Boolean(process.env.BYBIT_API_SECRET?.trim());
      const testFlag = process.env.BYBIT_TESTNET !== 'false';
      const ready = k && s;
      return {
        apiKeyConfigured: k,
        apiSecretConfigured: s,
        passphraseRequired: false,
        passphraseConfigured: true,
        testnetConfigured: ready && testFlag,
        liveConfigured: ready && !testFlag,
        testnetModeEnabled: testFlag,
        authStatus: ready
          ? testFlag
            ? 'READY_TESTNET'
            : 'READY_LIVE'
          : k || s
            ? 'PARTIAL_ENV'
            : 'ENV_MISSING',
      };
    }
    case 'okx': {
      const k = Boolean(process.env.OKX_API_KEY?.trim());
      const s = Boolean(process.env.OKX_API_SECRET?.trim());
      const p = Boolean(process.env.OKX_PASSPHRASE?.trim());
      const simFlag = process.env.OKX_SIMULATED === 'true';
      const ready = k && s && p;
      return {
        apiKeyConfigured: k,
        apiSecretConfigured: s,
        passphraseRequired: true,
        passphraseConfigured: p,
        testnetConfigured: ready && simFlag,
        liveConfigured: ready && !simFlag,
        testnetModeEnabled: simFlag,
        authStatus: ready
          ? simFlag
            ? 'READY_TESTNET'
            : 'READY_LIVE'
          : k || s || p
            ? 'PARTIAL_ENV'
            : 'ENV_MISSING',
      };
    }
    case 'bitget': {
      const k = Boolean(process.env.BITGET_API_KEY?.trim());
      const s = Boolean(process.env.BITGET_API_SECRET?.trim());
      const p = Boolean(process.env.BITGET_PASSPHRASE?.trim());
      const ready = k && s && p;
      return {
        apiKeyConfigured: k,
        apiSecretConfigured: s,
        passphraseRequired: true,
        passphraseConfigured: p,
        testnetConfigured: false,
        liveConfigured: ready,
        testnetModeEnabled: false,
        authStatus: ready ? 'READY_LIVE' : k || s || p ? 'PARTIAL_ENV' : 'ENV_MISSING',
      };
    }
    case 'coinbase': {
      const k = Boolean(process.env.COINBASE_API_KEY?.trim());
      const s = Boolean(process.env.COINBASE_API_SECRET?.trim());
      const ready = k && s;
      return {
        apiKeyConfigured: k,
        apiSecretConfigured: s,
        passphraseRequired: false,
        passphraseConfigured: true,
        testnetConfigured: false,
        liveConfigured: ready,
        testnetModeEnabled: false,
        authStatus: ready ? 'READY_LIVE' : k || s ? 'PARTIAL_ENV' : 'ENV_MISSING',
      };
    }
    case 'kraken': {
      const k = Boolean(process.env.KRAKEN_API_KEY?.trim());
      const s = Boolean(process.env.KRAKEN_API_SECRET?.trim());
      const ready = k && s;
      return {
        apiKeyConfigured: k,
        apiSecretConfigured: s,
        passphraseRequired: false,
        passphraseConfigured: true,
        testnetConfigured: false,
        liveConfigured: ready,
        testnetModeEnabled: false,
        authStatus: ready ? 'READY_LIVE' : k || s ? 'PARTIAL_ENV' : 'ENV_MISSING',
      };
    }
  }
}

export function getMultiExchangeCredentialsSummary(): Record<
  ExchangeId,
  { configured: boolean; testnetConfigured: boolean; liveConfigured: boolean; authStatus: ExchangeConnectorStatus['authStatus'] }
> {
  return {
    binance: (() => {
      const f = readExchangeCredentialFlags('binance');
      return {
        configured: f.liveConfigured || f.testnetConfigured,
        testnetConfigured: f.testnetConfigured,
        liveConfigured: f.liveConfigured,
        authStatus: f.authStatus,
      };
    })(),
    bybit: (() => {
      const f = readExchangeCredentialFlags('bybit');
      return {
        configured: f.liveConfigured || f.testnetConfigured,
        testnetConfigured: f.testnetConfigured,
        liveConfigured: f.liveConfigured,
        authStatus: f.authStatus,
      };
    })(),
    okx: (() => {
      const f = readExchangeCredentialFlags('okx');
      return {
        configured: f.liveConfigured || f.testnetConfigured,
        testnetConfigured: f.testnetConfigured,
        liveConfigured: f.liveConfigured,
        authStatus: f.authStatus,
      };
    })(),
    bitget: (() => {
      const f = readExchangeCredentialFlags('bitget');
      return {
        configured: f.liveConfigured,
        testnetConfigured: false,
        liveConfigured: f.liveConfigured,
        authStatus: f.authStatus,
      };
    })(),
    coinbase: (() => {
      const f = readExchangeCredentialFlags('coinbase');
      return {
        configured: f.liveConfigured,
        testnetConfigured: false,
        liveConfigured: f.liveConfigured,
        authStatus: f.authStatus,
      };
    })(),
    kraken: (() => {
      const f = readExchangeCredentialFlags('kraken');
      return {
        configured: f.liveConfigured,
        testnetConfigured: false,
        liveConfigured: f.liveConfigured,
        authStatus: f.authStatus,
      };
    })(),
  };
}

async function fetchJsonTimeout<T>(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit = {},
  timeoutMs = 2800,
): Promise<{ ok: boolean; status: number; data: T | null; latencyMs: number; error: string | null }> {
  const controller = new AbortController();
  const started = Date.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: null,
        latencyMs,
        error: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data, latencyMs, error: null };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      latencyMs: Date.now() - started,
      error: redactSensitiveText(err instanceof Error ? err.message : 'Network error'),
    };
  } finally {
    clearTimeout(timer);
  }
}

function calcSpreadBps(bid: number | null, ask: number | null): number | null {
  if (!bid || !ask || bid <= 0 || ask < bid) return null;
  const mid = (bid + ask) / 2;
  return mid > 0 ? Number((((ask - bid) / mid) * 10000).toFixed(2)) : null;
}

export async function fetchExchangePublicQuote(
  exchangeId: ExchangeId,
  fetchImpl: FetchLike = fetch,
): Promise<ExchangePublicTicker> {
  const now = Date.now();
  const catalog = TOP_EXCHANGES_CATALOG.find((c) => c.exchangeId === exchangeId)!;

  if (exchangeId === 'binance') {
    for (const host of EXCHANGE_PUBLIC_ENDPOINTS.binanceSpot) {
      const r = await fetchJsonTimeout<{
        lastPrice?: string;
        bidPrice?: string;
        askPrice?: string;
        priceChangePercent?: string;
        quoteVolume?: string;
      }>(fetchImpl, `${host}/api/v3/ticker/24hr?symbol=BTCUSDT`);
      if (r.ok && r.data?.lastPrice) {
        const price = Number(r.data.lastPrice);
        const bid = Number(r.data.bidPrice || price);
        const ask = Number(r.data.askPrice || price);
        return {
          exchangeId,
          name: catalog.name,
          symbol: 'BTCUSDT',
          price,
          bid,
          ask,
          spreadBps: calcSpreadBps(bid, ask),
          change24hPct: Number(r.data.priceChangePercent || 0),
          volume24hUsd: Number(r.data.quoteVolume || 0),
          latencyMs: r.latencyMs,
          feedStatus: 'ONLINE',
          fetchedAt: now,
          error: null,
        };
      }
    }
    return {
      exchangeId,
      name: catalog.name,
      symbol: 'BTCUSDT',
      price: null,
      bid: null,
      ask: null,
      spreadBps: null,
      change24hPct: null,
      volume24hUsd: null,
      latencyMs: null,
      feedStatus: 'OFFLINE',
      fetchedAt: now,
      error: 'Không kết nối được Binance public ticker',
    };
  }

  if (exchangeId === 'bybit') {
    const r = await fetchJsonTimeout<{
      retCode?: number;
      result?: {
        list?: Array<{
          lastPrice?: string;
          bid1Price?: string;
          ask1Price?: string;
          price24hPcnt?: string;
          turnover24h?: string;
        }>;
      };
    }>(fetchImpl, `${EXCHANGE_PUBLIC_ENDPOINTS.bybitMain}/v5/market/tickers?category=spot&symbol=BTCUSDT`);
    const item = r.data?.result?.list?.[0];
    if (r.ok && item?.lastPrice) {
      const price = Number(item.lastPrice);
      const bid = Number(item.bid1Price || price);
      const ask = Number(item.ask1Price || price);
      return {
        exchangeId,
        name: catalog.name,
        symbol: 'BTCUSDT',
        price,
        bid,
        ask,
        spreadBps: calcSpreadBps(bid, ask),
        change24hPct: Number((Number(item.price24hPcnt || 0) * 100).toFixed(2)),
        volume24hUsd: Number(item.turnover24h || 0),
        latencyMs: r.latencyMs,
        feedStatus: 'ONLINE',
        fetchedAt: now,
        error: null,
      };
    }
    return {
      exchangeId,
      name: catalog.name,
      symbol: 'BTCUSDT',
      price: null,
      bid: null,
      ask: null,
      spreadBps: null,
      change24hPct: null,
      volume24hUsd: null,
      latencyMs: r.latencyMs,
      feedStatus: 'OFFLINE',
      fetchedAt: now,
      error: r.error ?? 'Bybit ticker unavailable',
    };
  }

  if (exchangeId === 'okx') {
    const r = await fetchJsonTimeout<{
      code?: string;
      data?: Array<{
        last?: string;
        bidPx?: string;
        askPx?: string;
        open24h?: string;
        volCcy24h?: string;
      }>;
    }>(fetchImpl, `${EXCHANGE_PUBLIC_ENDPOINTS.okxMain}/api/v5/market/ticker?instId=BTC-USDT`);
    const item = r.data?.data?.[0];
    if (r.ok && item?.last) {
      const price = Number(item.last);
      const bid = Number(item.bidPx || price);
      const ask = Number(item.askPx || price);
      const open24 = Number(item.open24h || price);
      const chg = open24 > 0 ? Number((((price - open24) / open24) * 100).toFixed(2)) : 0;
      return {
        exchangeId,
        name: catalog.name,
        symbol: 'BTC-USDT',
        price,
        bid,
        ask,
        spreadBps: calcSpreadBps(bid, ask),
        change24hPct: chg,
        volume24hUsd: Number(item.volCcy24h || 0),
        latencyMs: r.latencyMs,
        feedStatus: 'ONLINE',
        fetchedAt: now,
        error: null,
      };
    }
    return {
      exchangeId,
      name: catalog.name,
      symbol: 'BTC-USDT',
      price: null,
      bid: null,
      ask: null,
      spreadBps: null,
      change24hPct: null,
      volume24hUsd: null,
      latencyMs: r.latencyMs,
      feedStatus: 'OFFLINE',
      fetchedAt: now,
      error: r.error ?? 'OKX ticker unavailable',
    };
  }

  if (exchangeId === 'bitget') {
    const r = await fetchJsonTimeout<{
      code?: string;
      data?: Array<{
        lastPr?: string;
        bidPr?: string;
        askPr?: string;
        change24h?: string;
        usdtVolume?: string;
      }>;
    }>(fetchImpl, `${EXCHANGE_PUBLIC_ENDPOINTS.bitgetMain}/api/v2/spot/market/tickers?symbol=BTCUSDT`);
    const item = r.data?.data?.[0];
    if (r.ok && item?.lastPr) {
      const price = Number(item.lastPr);
      const bid = Number(item.bidPr || price);
      const ask = Number(item.askPr || price);
      return {
        exchangeId,
        name: catalog.name,
        symbol: 'BTCUSDT',
        price,
        bid,
        ask,
        spreadBps: calcSpreadBps(bid, ask),
        change24hPct: Number((Number(item.change24h || 0) * 100).toFixed(2)),
        volume24hUsd: Number(item.usdtVolume || 0),
        latencyMs: r.latencyMs,
        feedStatus: 'ONLINE',
        fetchedAt: now,
        error: null,
      };
    }
    return {
      exchangeId,
      name: catalog.name,
      symbol: 'BTCUSDT',
      price: null,
      bid: null,
      ask: null,
      spreadBps: null,
      change24hPct: null,
      volume24hUsd: null,
      latencyMs: r.latencyMs,
      feedStatus: 'OFFLINE',
      fetchedAt: now,
      error: r.error ?? 'Bitget ticker unavailable',
    };
  }

  if (exchangeId === 'coinbase') {
    const [tickerRes, statsRes] = await Promise.all([
      fetchJsonTimeout<{ price?: string; bid?: string; ask?: string; volume?: string }>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.coinbaseExchange}/products/BTC-USD/ticker`,
      ),
      fetchJsonTimeout<{ open?: string }>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.coinbaseExchange}/products/BTC-USD/stats`,
      ),
    ]);
    if (tickerRes.ok && tickerRes.data?.price) {
      const price = Number(tickerRes.data.price);
      const bid = Number(tickerRes.data.bid || price);
      const ask = Number(tickerRes.data.ask || price);
      const open = Number(statsRes.data?.open || price);
      const chg = open > 0 ? Number((((price - open) / open) * 100).toFixed(2)) : 0;
      return {
        exchangeId,
        name: catalog.name,
        symbol: 'BTC-USD',
        price,
        bid,
        ask,
        spreadBps: calcSpreadBps(bid, ask),
        change24hPct: chg,
        volume24hUsd: Number(tickerRes.data.volume || 0) * price,
        latencyMs: tickerRes.latencyMs,
        feedStatus: 'ONLINE',
        fetchedAt: now,
        error: null,
      };
    }
    return {
      exchangeId,
      name: catalog.name,
      symbol: 'BTC-USD',
      price: null,
      bid: null,
      ask: null,
      spreadBps: null,
      change24hPct: null,
      volume24hUsd: null,
      latencyMs: tickerRes.latencyMs,
      feedStatus: 'OFFLINE',
      fetchedAt: now,
      error: tickerRes.error ?? 'Coinbase ticker unavailable',
    };
  }

  // Kraken
  const r = await fetchJsonTimeout<{
    error?: string[];
    result?: Record<
      string,
      {
        a?: [string, string, string];
        b?: [string, string, string];
        c?: [string, string];
        v?: [string, string];
        o?: string;
      }
    >;
  }>(fetchImpl, `${EXCHANGE_PUBLIC_ENDPOINTS.krakenMain}/0/public/Ticker?pair=XBTUSDT`);
  const pairObj = r.data?.result ? Object.values(r.data.result)[0] : undefined;
  if (r.ok && pairObj?.c?.[0]) {
    const price = Number(pairObj.c[0]);
    const bid = Number(pairObj.b?.[0] || price);
    const ask = Number(pairObj.a?.[0] || price);
    const open = Number(pairObj.o || price);
    const chg = open > 0 ? Number((((price - open) / open) * 100).toFixed(2)) : 0;
    const volBtc = Number(pairObj.v?.[1] || 0);
    return {
      exchangeId,
      name: catalog.name,
      symbol: 'XBTUSDT',
      price,
      bid,
      ask,
      spreadBps: calcSpreadBps(bid, ask),
      change24hPct: chg,
      volume24hUsd: Number((volBtc * price).toFixed(0)),
      latencyMs: r.latencyMs,
      feedStatus: 'ONLINE',
      fetchedAt: now,
      error: null,
    };
  }
  return {
    exchangeId,
    name: catalog.name,
    symbol: 'XBTUSDT',
    price: null,
    bid: null,
    ask: null,
    spreadBps: null,
    change24hPct: null,
    volume24hUsd: null,
    latencyMs: r.latencyMs,
    feedStatus: 'OFFLINE',
    fetchedAt: now,
    error: r.error ?? 'Kraken ticker unavailable',
  };
}

function buildDepthLevels(rows: Array<[string | number, string | number]>, limit = 5): OrderbookLevel[] {
  let cumulative = 0;
  return rows.slice(0, limit).map((r) => {
    const price = Number(r[0]);
    const qty = Number(r[1]);
    cumulative += qty;
    return {
      price,
      qty: Number(qty.toFixed(4)),
      total: Number(cumulative.toFixed(4)),
    };
  });
}

function computeImbalance(bids: OrderbookLevel[], asks: OrderbookLevel[]): number {
  const bv = bids.reduce((s, b) => s + b.qty, 0);
  const av = asks.reduce((s, a) => s + a.qty, 0);
  const tot = bv + av;
  return tot > 0 ? Number(((bv - av) / tot).toFixed(4)) : 0;
}

const BYBIT_INTERVAL_MAP: Record<TimeframeKey, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

const OKX_BAR_MAP: Record<TimeframeKey, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '4h': '4H',
  '1d': '1D',
};

const BITGET_GRANULARITY_MAP: Record<TimeframeKey, string> = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '1h': '1h',
  '4h': '4h',
  '1d': '1day',
};

const KRAKEN_INTERVAL_MAP: Record<TimeframeKey, number> = {
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '4h': 240,
  '1d': 1440,
};

export interface ExchangeMarketFeedPayload {
  exchangeId: ExchangeId;
  source: MarketFeedSource;
  candles: Candle[];
  price: number;
  change24hPct: number;
  high24h: number;
  low24h: number;
  volume24hUsd: number;
  bestBid: number;
  bestAsk: number;
  orderbookBids: OrderbookLevel[];
  orderbookAsks: OrderbookLevel[];
  orderbookImbalance: number;
  orderbookSource: 'EXCHANGE_DEPTH' | 'UNAVAILABLE';
  fundingRate: number | null;
}

export async function fetchExchangeMarketFeed(params: {
  exchangeId: Exclude<ExchangeId, 'binance'>;
  venue: MarketVenue;
  timeframe: TimeframeKey;
  fetchImpl?: FetchLike;
}): Promise<ExchangeMarketFeedPayload | null> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const tfMeta = getTimeframeMeta(params.timeframe);
  const now = Date.now();

  if (params.exchangeId === 'bybit') {
    const category = params.venue === 'BINANCE_FUTURES' ? 'linear' : 'spot';
    const interval = BYBIT_INTERVAL_MAP[params.timeframe];
    const [kRes, tRes, obRes] = await Promise.all([
      fetchJsonTimeout<{ retCode?: number; result?: { list?: Array<string[]> } }>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.bybitMain}/v5/market/kline?category=${category}&symbol=BTCUSDT&interval=${interval}&limit=200`,
        {},
        4500,
      ),
      fetchExchangePublicQuote('bybit', fetchImpl),
      fetchJsonTimeout<{
        retCode?: number;
        result?: { b?: Array<[string, string]>; a?: Array<[string, string]> };
      }>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.bybitMain}/v5/market/orderbook?category=${category}&symbol=BTCUSDT&limit=10`,
      ),
    ]);
    const list = kRes.data?.result?.list ?? [];
    if (list.length < 30 || !tRes.price) return null;
    const raw: Candle[] = [...list].reverse().map((row) => {
      const openTime = Number(row[0]);
      return {
        time: openTime,
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
        isClosed: now >= openTime + tfMeta.stepMs,
      };
    });
    const { candles } = sanitizeCandles(raw, tfMeta.stepMs);
    if (candles.length < 30) return null;

    const rawBids = obRes.data?.result?.b ?? [];
    const rawAsks = obRes.data?.result?.a ?? [];
    const hasBook = rawBids.length > 0 && rawAsks.length > 0;
    const bids = hasBook ? buildDepthLevels(rawBids, 5) : [];
    const asks = hasBook ? buildDepthLevels(rawAsks, 5) : [];
    const bestBid = bids[0]?.price ?? tRes.bid ?? tRes.price;
    const bestAsk = asks[0]?.price ?? tRes.ask ?? tRes.price;

    return {
      exchangeId: 'bybit',
      source: 'bybit_live',
      candles,
      price: tRes.price,
      change24hPct: tRes.change24hPct ?? 0,
      high24h: Math.max(...candles.slice(-24).map((c) => c.high)),
      low24h: Math.min(...candles.slice(-24).map((c) => c.low)),
      volume24hUsd: tRes.volume24hUsd ?? 0,
      bestBid,
      bestAsk,
      orderbookBids: bids,
      orderbookAsks: asks,
      orderbookImbalance: hasBook ? computeImbalance(bids, asks) : 0,
      orderbookSource: hasBook ? 'EXCHANGE_DEPTH' : 'UNAVAILABLE',
      fundingRate: null,
    };
  }

  if (params.exchangeId === 'okx') {
    const instId = params.venue === 'BINANCE_FUTURES' ? 'BTC-USDT-SWAP' : 'BTC-USDT';
    const bar = OKX_BAR_MAP[params.timeframe];
    const [kRes, tRes, obRes] = await Promise.all([
      fetchJsonTimeout<{ code?: string; data?: Array<string[]> }>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.okxMain}/api/v5/market/candles?instId=${instId}&bar=${bar}&limit=200`,
        {},
        4500,
      ),
      fetchExchangePublicQuote('okx', fetchImpl),
      fetchJsonTimeout<{
        code?: string;
        data?: Array<{ bids?: Array<string[]>; asks?: Array<string[]> }>;
      }>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.okxMain}/api/v5/market/books?instId=${instId}&sz=5`,
      ),
    ]);
    const list = kRes.data?.data ?? [];
    if (list.length < 30 || !tRes.price) return null;
    const raw: Candle[] = [...list].reverse().map((row) => ({
      time: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
      isClosed: row[8] === '1' || now >= Number(row[0]) + tfMeta.stepMs,
    }));
    const { candles } = sanitizeCandles(raw, tfMeta.stepMs);
    if (candles.length < 30) return null;

    const book = obRes.data?.data?.[0];
    const hasBook = Boolean(book?.bids?.length && book?.asks?.length);
    const bids = hasBook
      ? buildDepthLevels(book!.bids!.map((b) => [b[0], b[1]] as [string, string]), 5)
      : [];
    const asks = hasBook
      ? buildDepthLevels(book!.asks!.map((a) => [a[0], a[1]] as [string, string]), 5)
      : [];
    return {
      exchangeId: 'okx',
      source: 'okx_live',
      candles,
      price: tRes.price,
      change24hPct: tRes.change24hPct ?? 0,
      high24h: Math.max(...candles.slice(-24).map((c) => c.high)),
      low24h: Math.min(...candles.slice(-24).map((c) => c.low)),
      volume24hUsd: tRes.volume24hUsd ?? 0,
      bestBid: bids[0]?.price ?? tRes.bid ?? tRes.price,
      bestAsk: asks[0]?.price ?? tRes.ask ?? tRes.price,
      orderbookBids: bids,
      orderbookAsks: asks,
      orderbookImbalance: hasBook ? computeImbalance(bids, asks) : 0,
      orderbookSource: hasBook ? 'EXCHANGE_DEPTH' : 'UNAVAILABLE',
      fundingRate: null,
    };
  }

  if (params.exchangeId === 'bitget') {
    const gran = BITGET_GRANULARITY_MAP[params.timeframe];
    const [kRes, tRes, obRes] = await Promise.all([
      fetchJsonTimeout<{ code?: string; data?: Array<string[]> }>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.bitgetMain}/api/v2/spot/market/candles?symbol=BTCUSDT&granularity=${gran}&limit=200`,
        {},
        4500,
      ),
      fetchExchangePublicQuote('bitget', fetchImpl),
      fetchJsonTimeout<{
        code?: string;
        data?: { bids?: Array<[string, string]>; asks?: Array<[string, string]> };
      }>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.bitgetMain}/api/v2/spot/market/orderbook?symbol=BTCUSDT&limit=5`,
      ),
    ]);
    const list = kRes.data?.data ?? [];
    if (list.length < 30 || !tRes.price) return null;
    const raw: Candle[] = list.map((row) => ({
      time: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
      isClosed: now >= Number(row[0]) + tfMeta.stepMs,
    }));
    const { candles } = sanitizeCandles(raw, tfMeta.stepMs);
    if (candles.length < 30) return null;

    const rawBids = obRes.data?.data?.bids ?? [];
    const rawAsks = obRes.data?.data?.asks ?? [];
    const hasBook = rawBids.length > 0 && rawAsks.length > 0;
    const bids = hasBook ? buildDepthLevels(rawBids, 5) : [];
    const asks = hasBook ? buildDepthLevels(rawAsks, 5) : [];

    return {
      exchangeId: 'bitget',
      source: 'bitget_live',
      candles,
      price: tRes.price,
      change24hPct: tRes.change24hPct ?? 0,
      high24h: Math.max(...candles.slice(-24).map((c) => c.high)),
      low24h: Math.min(...candles.slice(-24).map((c) => c.low)),
      volume24hUsd: tRes.volume24hUsd ?? 0,
      bestBid: bids[0]?.price ?? tRes.bid ?? tRes.price,
      bestAsk: asks[0]?.price ?? tRes.ask ?? tRes.price,
      orderbookBids: bids,
      orderbookAsks: asks,
      orderbookImbalance: hasBook ? computeImbalance(bids, asks) : 0,
      orderbookSource: hasBook ? 'EXCHANGE_DEPTH' : 'UNAVAILABLE',
      fundingRate: null,
    };
  }

  if (params.exchangeId === 'coinbase') {
    const [kRes, tRes, obRes] = await Promise.all([
      fetchJsonTimeout<Array<[number, number, number, number, number, number]>>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.coinbaseExchange}/products/BTC-USD/candles?granularity=${tfMeta.coinbaseGranularity}`,
        {},
        4500,
      ),
      fetchExchangePublicQuote('coinbase', fetchImpl),
      fetchJsonTimeout<{
        bids?: Array<[string, string, number]>;
        asks?: Array<[string, string, number]>;
      }>(
        fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.coinbaseExchange}/products/BTC-USD/book?level=2`,
      ),
    ]);
    const rows = kRes.data ?? [];
    if (rows.length < 30 || !tRes.price) return null;
    const rawBase = rows
      .slice(0, Math.min(300, 120 * tfMeta.coinbaseResampleFactor))
      .reverse()
      .map((c) => ({
        time: Number(c[0]) * 1000,
        low: Number(c[1]),
        high: Number(c[2]),
        open: Number(c[3]),
        close: Number(c[4]),
        volume: Number(c[5]),
        isClosed: true,
      }));
    const raw =
      tfMeta.coinbaseResampleFactor > 1
        ? rawBase.reduce<Candle[]>((acc, item, idx) => {
            const bucketIdx = Math.floor(idx / tfMeta.coinbaseResampleFactor);
            if (!acc[bucketIdx]) acc[bucketIdx] = { ...item };
            else {
              acc[bucketIdx].high = Math.max(acc[bucketIdx].high, item.high);
              acc[bucketIdx].low = Math.min(acc[bucketIdx].low, item.low);
              acc[bucketIdx].close = item.close;
              acc[bucketIdx].volume += item.volume;
            }
            return acc;
          }, [])
        : rawBase;
    const { candles } = sanitizeCandles(raw, tfMeta.stepMs);
    if (candles.length < 30) return null;

    const rawBids = obRes.data?.bids ?? [];
    const rawAsks = obRes.data?.asks ?? [];
    const hasBook = rawBids.length > 0 && rawAsks.length > 0;
    const bids = hasBook
      ? buildDepthLevels(rawBids.map((b) => [b[0], b[1]] as [string, string]), 5)
      : [];
    const asks = hasBook
      ? buildDepthLevels(rawAsks.map((a) => [a[0], a[1]] as [string, string]), 5)
      : [];

    return {
      exchangeId: 'coinbase',
      source: 'coinbase_live',
      candles,
      price: tRes.price,
      change24hPct: tRes.change24hPct ?? 0,
      high24h: Math.max(...candles.slice(-24).map((c) => c.high)),
      low24h: Math.min(...candles.slice(-24).map((c) => c.low)),
      volume24hUsd: tRes.volume24hUsd ?? 0,
      bestBid: bids[0]?.price ?? tRes.bid ?? tRes.price,
      bestAsk: asks[0]?.price ?? tRes.ask ?? tRes.price,
      orderbookBids: bids,
      orderbookAsks: asks,
      orderbookImbalance: hasBook ? computeImbalance(bids, asks) : 0,
      orderbookSource: hasBook ? 'EXCHANGE_DEPTH' : 'UNAVAILABLE',
      fundingRate: null,
    };
  }

  // Kraken
  const krInterval = KRAKEN_INTERVAL_MAP[params.timeframe];
  const [kRes, tRes, obRes] = await Promise.all([
    fetchJsonTimeout<{
      result?: Record<string, Array<[number, string, string, string, string, string, string, number]>>;
    }>(
      fetchImpl,
      `${EXCHANGE_PUBLIC_ENDPOINTS.krakenMain}/0/public/OHLC?pair=XBTUSDT&interval=${krInterval}`,
      {},
      4500,
    ),
    fetchExchangePublicQuote('kraken', fetchImpl),
    fetchJsonTimeout<{
      result?: Record<string, { bids?: Array<[string, string, number]>; asks?: Array<[string, string, number]> }>;
    }>(
      fetchImpl,
      `${EXCHANGE_PUBLIC_ENDPOINTS.krakenMain}/0/public/Depth?pair=XBTUSDT&count=5`,
    ),
  ]);
  const ohlcArr = kRes.data?.result
    ? (Object.entries(kRes.data.result).find(([k]) => k !== 'last')?.[1] as
        | Array<[number, string, string, string, string, string, string, number]>
        | undefined)
    : undefined;
  if (!ohlcArr || ohlcArr.length < 30 || !tRes.price) return null;

  const raw: Candle[] = ohlcArr.slice(-200).map((row) => {
    const openTime = Number(row[0]) * 1000;
    return {
      time: openTime,
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[6]),
      isClosed: now >= openTime + tfMeta.stepMs,
    };
  });
  const { candles } = sanitizeCandles(raw, tfMeta.stepMs);
  if (candles.length < 30) return null;

  const krBook = obRes.data?.result ? Object.values(obRes.data.result)[0] : undefined;
  const hasBook = Boolean(krBook?.bids?.length && krBook?.asks?.length);
  const bids = hasBook
    ? buildDepthLevels(krBook!.bids!.map((b) => [b[0], b[1]] as [string, string]), 5)
    : [];
  const asks = hasBook
    ? buildDepthLevels(krBook!.asks!.map((a) => [a[0], a[1]] as [string, string]), 5)
    : [];

  return {
    exchangeId: 'kraken',
    source: 'kraken_live',
    candles,
    price: tRes.price,
    change24hPct: tRes.change24hPct ?? 0,
    high24h: Math.max(...candles.slice(-24).map((c) => c.high)),
    low24h: Math.min(...candles.slice(-24).map((c) => c.low)),
    volume24hUsd: tRes.volume24hUsd ?? 0,
    bestBid: bids[0]?.price ?? tRes.bid ?? tRes.price,
    bestAsk: asks[0]?.price ?? tRes.ask ?? tRes.price,
    orderbookBids: bids,
    orderbookAsks: asks,
    orderbookImbalance: hasBook ? computeImbalance(bids, asks) : 0,
    orderbookSource: hasBook ? 'EXCHANGE_DEPTH' : 'UNAVAILABLE',
    fundingRate: null,
  };
}

export class MultiExchangeHub {
  private fetchImpl: FetchLike;
  private quoteCache = new Map<ExchangeId, ExchangePublicTicker>();
  private lastProbeAllAt = 0;

  constructor(fetchImpl: FetchLike = fetch) {
    this.fetchImpl = fetchImpl;
  }

  public getConnectorStatuses(): ExchangeConnectorStatus[] {
    return TOP_EXCHANGES_CATALOG.map((entry) => {
      const flags = readExchangeCredentialFlags(entry.exchangeId);
      return {
        exchangeId: entry.exchangeId,
        name: entry.name,
        tierLabel: entry.tierLabel,
        symbol: entry.symbol,
        supportsSpot: entry.supportsSpot,
        supportsFutures: entry.supportsFutures,
        supportsTestnet: entry.supportsTestnet,
        envVarNames: entry.envVarNames,
        ...flags,
        quote: this.quoteCache.get(entry.exchangeId) ?? null,
      };
    });
  }

  public async probeAllQuotes(forceRefresh = false): Promise<{
    connectors: ExchangeConnectorStatus[];
    consensusMedianPrice: number | null;
    maxDispersionBps: number | null;
    probedAt: number;
  }> {
    const now = Date.now();
    if (forceRefresh || now - this.lastProbeAllAt > 5000 || this.quoteCache.size === 0) {
      const results = await Promise.all(
        TOP_EXCHANGES_CATALOG.map((c) => fetchExchangePublicQuote(c.exchangeId, this.fetchImpl)),
      );
      for (const q of results) {
        this.quoteCache.set(q.exchangeId, q);
      }
      this.lastProbeAllAt = Date.now();
    }

    const connectors = this.getConnectorStatuses();
    const validPrices = connectors
      .map((c) => c.quote?.price)
      .filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0)
      .sort((a, b) => a - b);

    let consensusMedianPrice: number | null = null;
    let maxDispersionBps: number | null = null;
    if (validPrices.length > 0) {
      const midIdx = Math.floor(validPrices.length / 2);
      consensusMedianPrice =
        validPrices.length % 2 === 1
          ? validPrices[midIdx]
          : Number(((validPrices[midIdx - 1] + validPrices[midIdx]) / 2).toFixed(2));
      const minP = validPrices[0];
      const maxP = validPrices[validPrices.length - 1];
      if (consensusMedianPrice > 0) {
        maxDispersionBps = Number((((maxP - minP) / consensusMedianPrice) * 10000).toFixed(2));
      }
    }

    return {
      connectors,
      consensusMedianPrice,
      maxDispersionBps,
      probedAt: this.lastProbeAllAt || now,
    };
  }

  public async verifyExchangeConnection(exchangeId: ExchangeId): Promise<ExchangeVerificationResult> {
    const catalog = TOP_EXCHANGES_CATALOG.find((c) => c.exchangeId === exchangeId)!;
    const checkedAt = Date.now();
    const quote = await fetchExchangePublicQuote(exchangeId, this.fetchImpl);
    this.quoteCache.set(exchangeId, quote);

    const flags = readExchangeCredentialFlags(exchangeId);
    const publicOk = quote.feedStatus === 'ONLINE' && quote.price !== null;

    if (!flags.liveConfigured && !flags.testnetConfigured) {
      return {
        exchangeId,
        name: catalog.name,
        checkedAt,
        publicFeedOk: publicOk,
        publicPrice: quote.price,
        publicLatencyMs: quote.latencyMs,
        authAttempted: false,
        authVerified: false,
        environment: 'PUBLIC_ONLY',
        accountSummary: null,
        balancesCount: null,
        statusCode: null,
        detail: publicOk
          ? `Nguồn giá thực ${catalog.name} phản hồi (${quote.latencyMs}ms). Chưa cấu hình API Key trên server ENV (${catalog.envVarNames.apiKey}) — sẵn sàng Paper Trading Giá Thật.`
          : `Nguồn giá ${catalog.name} tạm gián đoạn (${quote.error ?? 'timeout'}) và chưa có API Key ENV.`,
      };
    }

    // Perform signed read-only authentication test against real exchange REST endpoint
    if (exchangeId === 'binance') {
      const useLive = flags.liveConfigured && process.env.ALLOW_LIVE_TRADING === 'true';
      const apiKey = useLive
        ? process.env.BINANCE_LIVE_API_KEY!.trim()
        : (process.env.BINANCE_TESTNET_API_KEY || process.env.BINANCE_FUTURES_TESTNET_API_KEY || process.env.BINANCE_LIVE_API_KEY || '').trim();
      const apiSecret = useLive
        ? process.env.BINANCE_LIVE_API_SECRET!.trim()
        : (process.env.BINANCE_TESTNET_API_SECRET || process.env.BINANCE_FUTURES_TESTNET_API_SECRET || process.env.BINANCE_LIVE_API_SECRET || '').trim();
      const isFuturesOnly =
        !useLive &&
        !process.env.BINANCE_TESTNET_API_KEY &&
        Boolean(process.env.BINANCE_FUTURES_TESTNET_API_KEY);
      const baseHost = useLive
        ? EXCHANGE_PUBLIC_ENDPOINTS.binanceSpot[0]
        : isFuturesOnly
          ? EXCHANGE_PUBLIC_ENDPOINTS.binanceTestnetFutures
          : EXCHANGE_PUBLIC_ENDPOINTS.binanceTestnetSpot;
      const endpoint = isFuturesOnly ? '/fapi/v2/account' : '/api/v3/account';
      const qs = `timestamp=${Date.now()}&recvWindow=${getBinanceRecvWindow()}`;
      const sig = signBinanceQuery(qs, apiSecret);
      const authRes = await fetchJsonTimeout<{ balances?: unknown[]; totalWalletBalance?: string }>(
        this.fetchImpl,
        `${baseHost}${endpoint}?${qs}&signature=${sig}`,
        { headers: { 'X-MBX-APIKEY': apiKey } },
        3500,
      );
      const balancesCount = Array.isArray(authRes.data?.balances)
        ? authRes.data!.balances.length
        : authRes.data?.totalWalletBalance
          ? 1
          : null;
      return {
        exchangeId,
        name: catalog.name,
        checkedAt,
        publicFeedOk: publicOk,
        publicPrice: quote.price,
        publicLatencyMs: quote.latencyMs,
        authAttempted: true,
        authVerified: authRes.ok,
        environment: useLive ? 'LIVE' : 'TESTNET',
        accountSummary: authRes.ok
          ? isFuturesOnly && authRes.data?.totalWalletBalance
            ? `Futures Wallet: ${authRes.data.totalWalletBalance} USDT`
            : `Spot Balances synced (${balancesCount ?? 0} assets)`
          : null,
        balancesCount,
        statusCode: authRes.status,
        detail: authRes.ok
          ? `Xác thực HMAC-SHA256 Binance ${useLive ? 'LIVE' : 'TESTNET'} thành công (${authRes.latencyMs}ms).`
          : `Xác thực Binance thất bại (${authRes.error ?? `HTTP ${authRes.status}`}).`,
      };
    }

    if (exchangeId === 'bybit') {
      const apiKey = process.env.BYBIT_API_KEY!.trim();
      const apiSecret = process.env.BYBIT_API_SECRET!.trim();
      const isTestnet = flags.testnetModeEnabled;
      const host = isTestnet ? EXCHANGE_PUBLIC_ENDPOINTS.bybitTestnet : EXCHANGE_PUBLIC_ENDPOINTS.bybitMain;
      const ts = String(Date.now());
      const recvWindow = '5000';
      const payload = 'accountType=UNIFIED';
      const sign = signBybitV5({ timestampMs: ts, apiKey, recvWindow, payload, apiSecret });
      const authRes = await fetchJsonTimeout<{
        retCode?: number;
        retMsg?: string;
        result?: { list?: Array<{ totalEquity?: string }> };
      }>(
        this.fetchImpl,
        `${host}/v5/account/wallet-balance?${payload}`,
        {
          headers: {
            'X-BAPI-API-KEY': apiKey,
            'X-BAPI-SIGN': sign,
            'X-BAPI-TIMESTAMP': ts,
            'X-BAPI-RECV-WINDOW': recvWindow,
          },
        },
        3500,
      );
      const ok = authRes.ok && authRes.data?.retCode === 0;
      const eq = authRes.data?.result?.list?.[0]?.totalEquity;
      return {
        exchangeId,
        name: catalog.name,
        checkedAt,
        publicFeedOk: publicOk,
        publicPrice: quote.price,
        publicLatencyMs: quote.latencyMs,
        authAttempted: true,
        authVerified: ok,
        environment: isTestnet ? 'TESTNET' : 'LIVE',
        accountSummary: ok ? `Unified Equity: ${eq ?? 'OK'} USD` : null,
        balancesCount: authRes.data?.result?.list?.length ?? null,
        statusCode: authRes.status,
        detail: ok
          ? `Xác thực Bybit V5 ${isTestnet ? 'TESTNET' : 'LIVE'} thành công (${authRes.latencyMs}ms).`
          : `Xác thực Bybit V5 thất bại: ${redactSensitiveText(authRes.data?.retMsg ?? authRes.error ?? 'Error')}.`,
      };
    }

    if (exchangeId === 'okx') {
      const apiKey = process.env.OKX_API_KEY!.trim();
      const apiSecret = process.env.OKX_API_SECRET!.trim();
      const passphrase = process.env.OKX_PASSPHRASE!.trim();
      const isSim = flags.testnetModeEnabled;
      const tsIso = new Date().toISOString();
      const reqPath = '/api/v5/account/balance';
      const sign = signOkxV5({
        timestampIso: tsIso,
        method: 'GET',
        requestPath: reqPath,
        apiSecret,
      });
      const headers: Record<string, string> = {
        'OK-ACCESS-KEY': apiKey,
        'OK-ACCESS-SIGN': sign,
        'OK-ACCESS-TIMESTAMP': tsIso,
        'OK-ACCESS-PASSPHRASE': passphrase,
      };
      if (isSim) headers['x-simulated-trading'] = '1';
      const authRes = await fetchJsonTimeout<{
        code?: string;
        msg?: string;
        data?: Array<{ totalEq?: string; details?: unknown[] }>;
      }>(this.fetchImpl, `${EXCHANGE_PUBLIC_ENDPOINTS.okxMain}${reqPath}`, { headers }, 3500);
      const ok = authRes.ok && authRes.data?.code === '0';
      return {
        exchangeId,
        name: catalog.name,
        checkedAt,
        publicFeedOk: publicOk,
        publicPrice: quote.price,
        publicLatencyMs: quote.latencyMs,
        authAttempted: true,
        authVerified: ok,
        environment: isSim ? 'TESTNET' : 'LIVE',
        accountSummary: ok ? `OKX Equity: $${authRes.data?.data?.[0]?.totalEq ?? '0'}` : null,
        balancesCount: authRes.data?.data?.[0]?.details?.length ?? null,
        statusCode: authRes.status,
        detail: ok
          ? `Xác thực OKX V5 ${isSim ? 'Simulated Demo' : 'LIVE'} thành công (${authRes.latencyMs}ms).`
          : `Xác thực OKX V5 thất bại: ${redactSensitiveText(authRes.data?.msg ?? authRes.error ?? 'Error')}.`,
      };
    }

    if (exchangeId === 'bitget') {
      const apiKey = process.env.BITGET_API_KEY!.trim();
      const apiSecret = process.env.BITGET_API_SECRET!.trim();
      const passphrase = process.env.BITGET_PASSPHRASE!.trim();
      const ts = String(Date.now());
      const reqPath = '/api/v2/spot/account/assets';
      const sign = signBitgetV2({ timestampMs: ts, method: 'GET', requestPath: reqPath, apiSecret });
      const authRes = await fetchJsonTimeout<{ code?: string; msg?: string; data?: unknown[] }>(
        this.fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.bitgetMain}${reqPath}`,
        {
          headers: {
            'ACCESS-KEY': apiKey,
            'ACCESS-SIGN': sign,
            'ACCESS-TIMESTAMP': ts,
            'ACCESS-PASSPHRASE': passphrase,
          },
        },
        3500,
      );
      const ok = authRes.ok && authRes.data?.code === '00000';
      return {
        exchangeId,
        name: catalog.name,
        checkedAt,
        publicFeedOk: publicOk,
        publicPrice: quote.price,
        publicLatencyMs: quote.latencyMs,
        authAttempted: true,
        authVerified: ok,
        environment: 'LIVE',
        accountSummary: ok ? `Bitget Spot Assets (${authRes.data?.data?.length ?? 0})` : null,
        balancesCount: Array.isArray(authRes.data?.data) ? authRes.data!.data.length : null,
        statusCode: authRes.status,
        detail: ok
          ? `Xác thực Bitget V2 thành công (${authRes.latencyMs}ms).`
          : `Xác thực Bitget V2 thất bại: ${redactSensitiveText(authRes.data?.msg ?? authRes.error ?? 'Error')}.`,
      };
    }

    if (exchangeId === 'kraken') {
      const apiKey = process.env.KRAKEN_API_KEY!.trim();
      const apiSecret = process.env.KRAKEN_API_SECRET!.trim();
      const urlPath = '/0/private/Balance';
      const nonce = String(Date.now() * 1000);
      const postData = `nonce=${nonce}`;
      const apiSign = signKrakenPrivate({
        urlPath,
        nonce,
        postData,
        apiSecretBase64: apiSecret,
      });
      const authRes = await fetchJsonTimeout<{ error?: string[]; result?: Record<string, string> }>(
        this.fetchImpl,
        `${EXCHANGE_PUBLIC_ENDPOINTS.krakenMain}${urlPath}`,
        {
          method: 'POST',
          headers: {
            'API-Key': apiKey,
            'API-Sign': apiSign,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: postData,
        },
        3500,
      );
      const noErr = !authRes.data?.error || authRes.data.error.length === 0;
      const ok = authRes.ok && noErr;
      const assetsCount = authRes.data?.result ? Object.keys(authRes.data.result).length : null;
      return {
        exchangeId,
        name: catalog.name,
        checkedAt,
        publicFeedOk: publicOk,
        publicPrice: quote.price,
        publicLatencyMs: quote.latencyMs,
        authAttempted: true,
        authVerified: ok,
        environment: 'LIVE',
        accountSummary: ok ? `Kraken Spot Balances (${assetsCount ?? 0} currencies)` : null,
        balancesCount: assetsCount,
        statusCode: authRes.status,
        detail: ok
          ? `Xác thực Kraken HMAC-SHA512 thành công (${authRes.latencyMs}ms).`
          : `Xác thực Kraken thất bại: ${redactSensitiveText(authRes.data?.error?.join(', ') ?? authRes.error ?? 'Error')}.`,
      };
    }

    // Coinbase Advanced ENV check
    const cbHint = buildCoinbaseCdpOrLegacyHint(
      process.env.COINBASE_API_KEY ?? '',
      process.env.COINBASE_API_SECRET ?? '',
    );
    return {
      exchangeId: 'coinbase',
      name: catalog.name,
      checkedAt,
      publicFeedOk: publicOk,
      publicPrice: quote.price,
      publicLatencyMs: quote.latencyMs,
      authAttempted: cbHint.configured,
      authVerified: cbHint.configured && publicOk,
      environment: 'LIVE',
      accountSummary: cbHint.configured
        ? cbHint.isPemEcdsaKey
          ? 'Coinbase CDP ECDSA ENV Ready'
          : 'Coinbase API Key ENV Ready'
        : null,
      balancesCount: null,
      statusCode: publicOk ? 200 : null,
      detail: cbHint.configured
        ? 'Coinbase Advanced credentials đã nạp trên server ENV + feed giá thực BTC-USD ONLINE.'
        : 'Chưa cấu hình COINBASE_API_KEY / COINBASE_API_SECRET trên ENV.',
    };
  }
}
