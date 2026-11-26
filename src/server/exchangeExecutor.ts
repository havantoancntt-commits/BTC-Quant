import crypto from 'node:crypto';
import type {
  ClosedTrade,
  ExecutionMode,
  ExecutionOrderRecord,
  ExecutionOrderStatus,
  MarketVenue,
  PaperReconciliationReport,
  Position,
  PositionProtectionStatus,
  ReconciliationStatus,
  RiskAccountState,
  StrategyConfig,
} from '../engine/types';
import { MAKER_FEE_RATE, TAKER_FEE_RATE } from '../engine/riskManager';
import type { QuantRepository } from './repository';
export { MAKER_FEE_RATE };

export interface ExchangeSymbolFilters {
  tickSize: number;
  stepSize: number;
  minQty: number;
  minNotional: number;
  symbolStatus: string;
  source: 'EXCHANGE_INFO' | 'DEFAULT_FALLBACK';
  fetchedAt: number;
}

export const DEFAULT_BTC_FILTERS: ExchangeSymbolFilters = {
  tickSize: 0.01,
  stepSize: 0.00001,
  minQty: 0.00001,
  minNotional: 10,
  symbolStatus: 'TRADING',
  source: 'DEFAULT_FALLBACK',
  fetchedAt: 0,
};

const EXCHANGE_INFO_TTL_MS = 15 * 60 * 1000;

function stepDecimals(step: number): number {
  const str = step.toString();
  if (str.includes('e-')) {
    return Number(str.split('e-')[1] ?? 8);
  }
  const idx = str.indexOf('.');
  return idx >= 0 ? str.length - idx - 1 : 0;
}

export function roundToTickSize(price: number, tickSize: number): number {
  if (!Number.isFinite(price) || price <= 0 || tickSize <= 0) return 0;
  const decimals = stepDecimals(tickSize);
  const rounded = Math.round(price / tickSize) * tickSize;
  return Number(rounded.toFixed(decimals));
}

export function floorToStepSize(qty: number, stepSize: number): number {
  if (!Number.isFinite(qty) || qty <= 0 || stepSize <= 0) return 0;
  const decimals = stepDecimals(stepSize);
  const floored = Math.floor(qty / stepSize + 1e-10) * stepSize;
  return Number(floored.toFixed(decimals));
}

export function quantizeAndValidateOrder(params: {
  price: number;
  qtyBtc: number;
  filters?: ExchangeSymbolFilters;
}): {
  valid: boolean;
  quantizedPrice: number;
  quantizedQtyBtc: number;
  notionalUsd: number;
  error: string | null;
} {
  const filters = params.filters ?? DEFAULT_BTC_FILTERS;
  if (filters.symbolStatus && filters.symbolStatus !== 'TRADING') {
    return {
      valid: false,
      quantizedPrice: 0,
      quantizedQtyBtc: 0,
      notionalUsd: 0,
      error: `Cặp BTCUSDT đang ở trạng thái ${filters.symbolStatus} trên sàn.`,
    };
  }

  const quantizedPrice = roundToTickSize(params.price, filters.tickSize);
  const quantizedQtyBtc = floorToStepSize(params.qtyBtc, filters.stepSize);
  const notionalUsd = Number((quantizedPrice * quantizedQtyBtc).toFixed(2));

  if (quantizedPrice <= 0) {
    return {
      valid: false,
      quantizedPrice: 0,
      quantizedQtyBtc: 0,
      notionalUsd: 0,
      error: 'Giá không hợp lệ.',
    };
  }
  if (quantizedQtyBtc < filters.minQty) {
    return {
      valid: false,
      quantizedPrice,
      quantizedQtyBtc,
      notionalUsd,
      error: `Khối lượng ${quantizedQtyBtc} BTC nhỏ hơn minQty (${filters.minQty}).`,
    };
  }
  if (notionalUsd < filters.minNotional) {
    return {
      valid: false,
      quantizedPrice,
      quantizedQtyBtc,
      notionalUsd,
      error: `Giá trị lệnh ($${notionalUsd}) nhỏ hơn minNotional ($${filters.minNotional}).`,
    };
  }

  return {
    valid: true,
    quantizedPrice,
    quantizedQtyBtc,
    notionalUsd,
    error: null,
  };
}

export function signBinanceQuery(queryString: string, apiSecret: string): string {
  return crypto.createHmac('sha256', apiSecret).update(queryString).digest('hex');
}

export function getBinanceRecvWindow(): string {
  const raw = Number(process.env.BINANCE_RECV_WINDOW ?? 5000);
  if (!Number.isFinite(raw)) return '5000';
  return String(Math.max(1000, Math.min(15000, Math.round(raw))));
}

export function getExchangeCredentialsStatus() {
  return {
    testnetSpotConfigured: Boolean(
      process.env.BINANCE_TESTNET_API_KEY && process.env.BINANCE_TESTNET_API_SECRET,
    ),
    testnetFuturesConfigured: Boolean(
      (process.env.BINANCE_FUTURES_TESTNET_API_KEY || process.env.BINANCE_TESTNET_API_KEY) &&
        (process.env.BINANCE_FUTURES_TESTNET_API_SECRET || process.env.BINANCE_TESTNET_API_SECRET),
    ),
    liveTradingAllowedByEnv: process.env.ALLOW_LIVE_TRADING === 'true',
    liveCredentialsConfigured: Boolean(
      process.env.BINANCE_LIVE_API_KEY && process.env.BINANCE_LIVE_API_SECRET,
    ),
    geminiConfigured: Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
    ),
  };
}

export function mapBinanceOrderStatus(rawStatus: string | undefined): ExecutionOrderStatus {
  switch (String(rawStatus ?? '').toUpperCase()) {
    case 'NEW':
      return 'ACKNOWLEDGED';
    case 'PARTIALLY_FILLED':
      return 'PARTIALLY_FILLED';
    case 'FILLED':
      return 'FILLED';
    case 'PENDING_CANCEL':
      return 'CANCEL_PENDING';
    case 'CANCELED':
      return 'CANCELED';
    case 'EXPIRED':
    case 'EXPIRED_IN_MATCH':
      return 'EXPIRED';
    case 'REJECTED':
      return 'REJECTED';
    default:
      return 'UNKNOWN';
  }
}

export function isOrderOpenStatus(status: ExecutionOrderStatus): boolean {
  return (
    status === 'NEW' ||
    status === 'ACKNOWLEDGED' ||
    status === 'SUBMITTED' ||
    status === 'PARTIALLY_FILLED' ||
    status === 'CANCEL_PENDING'
  );
}

export function parseBinanceExchangeInfoFilters(
  symbolObj: {
    status?: string;
    filters?: Array<Record<string, unknown>>;
  } | null,
  now = Date.now(),
): ExchangeSymbolFilters {
  if (!symbolObj || !Array.isArray(symbolObj.filters)) {
    return { ...DEFAULT_BTC_FILTERS, fetchedAt: now };
  }
  const priceFilter = symbolObj.filters.find((f) => f.filterType === 'PRICE_FILTER');
  const lotFilter = symbolObj.filters.find((f) => f.filterType === 'LOT_SIZE');
  const notionalFilter =
    symbolObj.filters.find((f) => f.filterType === 'NOTIONAL') ??
    symbolObj.filters.find((f) => f.filterType === 'MIN_NOTIONAL');

  const tickSize = Number(priceFilter?.tickSize ?? DEFAULT_BTC_FILTERS.tickSize);
  const stepSize = Number(lotFilter?.stepSize ?? DEFAULT_BTC_FILTERS.stepSize);
  const minQty = Number(lotFilter?.minQty ?? DEFAULT_BTC_FILTERS.minQty);
  const minNotional = Number(
    notionalFilter?.minNotional ?? notionalFilter?.notional ?? DEFAULT_BTC_FILTERS.minNotional,
  );

  return {
    tickSize: Number.isFinite(tickSize) && tickSize > 0 ? tickSize : DEFAULT_BTC_FILTERS.tickSize,
    stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : DEFAULT_BTC_FILTERS.stepSize,
    minQty: Number.isFinite(minQty) && minQty > 0 ? minQty : DEFAULT_BTC_FILTERS.minQty,
    minNotional:
      Number.isFinite(minNotional) && minNotional > 0 ? minNotional : DEFAULT_BTC_FILTERS.minNotional,
    symbolStatus: String(symbolObj.status ?? 'TRADING'),
    source: 'EXCHANGE_INFO',
    fetchedAt: now,
  };
}

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class ExchangeExecutionService {
  private repo: QuantRepository;
  private fetchImpl: FetchLike;
  private inflightOrderLocks = new Set<string>();
  private filterCache: Record<MarketVenue, ExchangeSymbolFilters | null> = {
    BINANCE_SPOT: null,
    BINANCE_FUTURES: null,
  };
  private lastProtectionStatus: PositionProtectionStatus | null = null;
  private lastReconciliationStatus: ReconciliationStatus = 'CONSISTENT';
  private lastReconciliationMismatches: string[] = [];

  constructor(repo: QuantRepository, fetchImpl: FetchLike = fetch) {
    this.repo = repo;
    this.fetchImpl = fetchImpl;
  }

  public getLastReconciliationStatus(): {
    status: ReconciliationStatus;
    mismatches: string[];
  } {
    return {
      status: this.lastReconciliationStatus,
      mismatches: this.lastReconciliationMismatches,
    };
  }

  public getLastProtectionStatus(): PositionProtectionStatus | null {
    return this.lastProtectionStatus;
  }

  public getCachedFilters(venue: MarketVenue): ExchangeSymbolFilters {
    return this.filterCache[venue] ?? DEFAULT_BTC_FILTERS;
  }

  private resolveCredentials(mode: ExecutionMode, venue: MarketVenue): {
    apiKey: string | undefined;
    apiSecret: string | undefined;
    baseUrl: string;
    orderEndpoint: string;
    accountEndpoint: string;
    openOrdersEndpoint: string;
    positionRiskEndpoint: string | null;
  } {
    const isFutures = venue === 'BINANCE_FUTURES';
    const apiKey =
      mode === 'LIVE'
        ? process.env.BINANCE_LIVE_API_KEY
        : isFutures
          ? process.env.BINANCE_FUTURES_TESTNET_API_KEY || process.env.BINANCE_TESTNET_API_KEY
          : process.env.BINANCE_TESTNET_API_KEY;
    const apiSecret =
      mode === 'LIVE'
        ? process.env.BINANCE_LIVE_API_SECRET
        : isFutures
          ? process.env.BINANCE_FUTURES_TESTNET_API_SECRET || process.env.BINANCE_TESTNET_API_SECRET
          : process.env.BINANCE_TESTNET_API_SECRET;
    const baseUrl =
      mode === 'LIVE'
        ? isFutures
          ? 'https://fapi.binance.com'
          : 'https://api.binance.com'
        : isFutures
          ? 'https://testnet.binancefuture.com'
          : 'https://testnet.binance.vision';

    return {
      apiKey,
      apiSecret,
      baseUrl,
      orderEndpoint: isFutures ? '/fapi/v1/order' : '/api/v3/order',
      accountEndpoint: isFutures ? '/fapi/v2/account' : '/api/v3/account',
      openOrdersEndpoint: isFutures ? '/fapi/v1/openOrders' : '/api/v3/openOrders',
      positionRiskEndpoint: isFutures ? '/fapi/v2/positionRisk' : null,
    };
  }

  public async refreshExchangeFilters(venue: MarketVenue): Promise<ExchangeSymbolFilters> {
    const cached = this.filterCache[venue];
    const now = Date.now();
    if (cached && cached.source === 'EXCHANGE_INFO' && now - cached.fetchedAt < EXCHANGE_INFO_TTL_MS) {
      return cached;
    }

    const url =
      venue === 'BINANCE_FUTURES'
        ? 'https://fapi.binance.com/fapi/v1/exchangeInfo'
        : 'https://data-api.binance.vision/api/v3/exchangeInfo?symbol=BTCUSDT';

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await this.fetchImpl(url, { signal: controller.signal }).finally(() =>
        clearTimeout(timeout),
      );
      if (!res.ok) {
        return cached ?? DEFAULT_BTC_FILTERS;
      }
      const data = (await res.json()) as {
        symbols?: Array<{ symbol?: string; status?: string; filters?: Array<Record<string, unknown>> }>;
      };
      const sym = data.symbols?.find((s) => s.symbol === 'BTCUSDT') ?? data.symbols?.[0] ?? null;
      const parsed = parseBinanceExchangeInfoFilters(sym, now);
      this.filterCache[venue] = parsed;
      return parsed;
    } catch {
      return cached ?? DEFAULT_BTC_FILTERS;
    }
  }

  public async executeOrder(params: {
    clientOrderId: string;
    correlationId?: string;
    mode: ExecutionMode;
    venue: MarketVenue;
    side: 'BUY' | 'SELL';
    positionSide: 'LONG' | 'SHORT';
    orderType?: 'MARKET' | 'LIMIT';
    qtyBtc: number;
    referencePrice: number;
    limitPrice?: number;
    stopLossPrice?: number;
    takeProfitPrice?: number;
    expiresInMs?: number;
    reduceOnly?: boolean;
    orderRole?: 'ENTRY' | 'TP1_PARTIAL' | 'FINAL_EXIT';
    confirmLiveOverride?: boolean;
  }): Promise<ExecutionOrderRecord> {
    const existing = this.repo.getOrderByClientId(params.clientOrderId);
    if (existing) {
      return existing;
    }

    if (this.inflightOrderLocks.has(params.clientOrderId)) {
      const lockedNow = Date.now();
      return {
        clientOrderId: params.clientOrderId,
        exchangeOrderId: null,
        correlationId: params.correlationId ?? null,
        mode: params.mode,
        venue: params.venue,
        side: params.side,
        positionSide: params.positionSide,
        orderType: params.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
        requestedQtyBtc: params.qtyBtc,
        executedQtyBtc: 0,
        requestedPrice: params.referencePrice,
        limitPrice: params.limitPrice ?? null,
        executedPrice: null,
        status: 'REJECTED',
        feeUsd: 0,
        reason: 'Lệnh trùng clientOrderId đang được xử lý (Duplicate In-Flight Guard).',
        expiresAt: null,
        createdAt: lockedNow,
        updatedAt: lockedNow,
      };
    }

    this.inflightOrderLocks.add(params.clientOrderId);
    try {
      const now = Date.now();
      const orderType: 'MARKET' | 'LIMIT' = params.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
      const reduceOnly = Boolean(params.reduceOnly);
      const orderRole = params.orderRole ?? 'ENTRY';
      const filters =
        params.mode === 'TESTNET' || params.mode === 'LIVE'
          ? await this.refreshExchangeFilters(params.venue)
          : this.getCachedFilters(params.venue);

      const targetPrice =
        orderType === 'LIMIT' &&
        typeof params.limitPrice === 'number' &&
        Number.isFinite(params.limitPrice)
          ? params.limitPrice
          : params.referencePrice;

      const q = quantizeAndValidateOrder({
        price: targetPrice,
        qtyBtc: params.qtyBtc,
        filters,
      });

      if (!q.valid || (orderType === 'LIMIT' && (!params.limitPrice || params.limitPrice <= 0))) {
        const rejected: ExecutionOrderRecord = {
          clientOrderId: params.clientOrderId,
          exchangeOrderId: null,
          correlationId: params.correlationId ?? null,
          mode: params.mode,
          venue: params.venue,
          side: params.side,
          positionSide: params.positionSide,
          orderType,
          requestedQtyBtc: params.qtyBtc,
          executedQtyBtc: 0,
          requestedPrice: params.referencePrice,
          limitPrice: orderType === 'LIMIT' ? (params.limitPrice ?? null) : null,
          executedPrice: null,
          status: 'REJECTED',
          feeUsd: 0,
          reason:
            orderType === 'LIMIT' && (!params.limitPrice || params.limitPrice <= 0)
              ? 'Giá Limit không hợp lệ.'
              : q.error,
          expiresAt: null,
          createdAt: now,
          updatedAt: now,
        };
        this.repo.saveOrder(rejected);
        this.repo.log(
          'WARN',
          'EXECUTION',
          `[${params.correlationId ?? '-'}] Order ${params.clientOrderId} rejected: ${rejected.reason}`,
        );
        return rejected;
      }

      if (params.mode === 'SIMULATION' || params.mode === 'PAPER') {
        if (orderType === 'LIMIT') {
          const refRounded = roundToTickSize(params.referencePrice, filters.tickSize);
          const isMarketable =
            (params.side === 'BUY' && q.quantizedPrice >= refRounded) ||
            (params.side === 'SELL' && q.quantizedPrice <= refRounded);

          if (isMarketable) {
            const feeUsd = Number((refRounded * q.quantizedQtyBtc * TAKER_FEE_RATE).toFixed(2));
            const filledLimit: ExecutionOrderRecord = {
              clientOrderId: params.clientOrderId,
              exchangeOrderId: `${params.mode === 'PAPER' ? 'PPR-LMT' : 'SIM-LMT'}-${now.toString(36).toUpperCase()}`,
              correlationId: params.correlationId ?? null,
              mode: params.mode,
              venue: params.venue,
              side: params.side,
              positionSide: params.positionSide,
              orderType: 'LIMIT',
              requestedQtyBtc: q.quantizedQtyBtc,
              executedQtyBtc: q.quantizedQtyBtc,
              requestedPrice: refRounded,
              limitPrice: q.quantizedPrice,
              executedPrice: refRounded,
              status: params.mode === 'PAPER' ? 'FILLED' : 'SIMULATED',
              feeUsd,
              reason: 'Lệnh Limit chạm ngay giá thị trường — khớp tức thì (Marketable Limit).',
              protectionVerified: true,
              expiresAt: null,
              createdAt: now,
              updatedAt: now,
            };
            this.repo.saveOrder(filledLimit);
            this.repo.log(
              'INFO',
              'EXECUTION',
              `[${params.correlationId ?? '-'}] ${params.mode} LIMIT filled immediately ${params.side} ${q.quantizedQtyBtc} @ $${refRounded}`,
            );
            return filledLimit;
          }

          const expiresAt =
            now + Math.max(60_000, Math.min(86_400_000, params.expiresInMs ?? 3_600_000));
          const resting: ExecutionOrderRecord = {
            clientOrderId: params.clientOrderId,
            exchangeOrderId: `${params.mode === 'PAPER' ? 'PPR-LMT' : 'SIM-LMT'}-${now.toString(36).toUpperCase()}`,
            correlationId: params.correlationId ?? null,
            mode: params.mode,
            venue: params.venue,
            side: params.side,
            positionSide: params.positionSide,
            orderType: 'LIMIT',
            requestedQtyBtc: q.quantizedQtyBtc,
            executedQtyBtc: 0,
            requestedPrice: refRounded,
            limitPrice: q.quantizedPrice,
            executedPrice: null,
            status: 'ACKNOWLEDGED',
            feeUsd: 0,
            reason: `Lệnh Limit đang treo chờ khớp tại $${q.quantizedPrice.toLocaleString('en-US')}.`,
            expiresAt,
            createdAt: now,
            updatedAt: now,
          };
          this.repo.saveOrder(resting);
          this.repo.log(
            'INFO',
            'EXECUTION',
            `[${params.correlationId ?? '-'}] ${params.mode} LIMIT resting ACKNOWLEDGED ${params.side} ${q.quantizedQtyBtc} BTC @ $${q.quantizedPrice}`,
          );
          return resting;
        }

        const slippage = q.quantizedPrice * 0.0002;
        const fillPrice = Number(
          (params.side === 'BUY' ? q.quantizedPrice + slippage : q.quantizedPrice - slippage).toFixed(
            2,
          ),
        );
        const feeUsd = Number((fillPrice * q.quantizedQtyBtc * TAKER_FEE_RATE).toFixed(2));
        const record: ExecutionOrderRecord = {
          clientOrderId: params.clientOrderId,
          exchangeOrderId: `${params.mode === 'PAPER' ? 'PPR' : 'SIM'}-${now.toString(36).toUpperCase()}`,
          correlationId: params.correlationId ?? null,
          mode: params.mode,
          venue: params.venue,
          side: params.side,
          positionSide: params.positionSide,
          orderType: 'MARKET',
          requestedQtyBtc: q.quantizedQtyBtc,
          executedQtyBtc: q.quantizedQtyBtc,
          requestedPrice: q.quantizedPrice,
          limitPrice: null,
          executedPrice: fillPrice,
          status: params.mode === 'PAPER' ? 'FILLED' : 'SIMULATED',
          feeUsd,
          reason: reduceOnly
            ? orderRole === 'TP1_PARTIAL'
              ? `Khớp Reduce-Only chốt 50% TP1 & dời SL BE (${params.mode}).`
              : `Khớp Reduce-Only tất toán vị thế (${params.mode}).`
            : params.mode === 'PAPER'
              ? 'Khớp Paper Trading trên sổ lệnh thời gian thực (tính trượt giá & phí).'
              : 'Khớp mô phỏng cục bộ (SIMULATION).',
          protectionVerified: true,
          reduceOnly,
          orderRole,
          expiresAt: null,
          createdAt: now,
          updatedAt: now,
        };
        this.repo.saveOrder(record);
        this.repo.log(
          'INFO',
          'EXECUTION',
          `[${params.correlationId ?? '-'}] ${params.mode} ${reduceOnly ? 'REDUCE_ONLY ' : ''}${params.side} ${q.quantizedQtyBtc} BTC @ $${fillPrice} (${params.venue})`,
        );
        return record;
      }

      if (params.mode === 'LIVE') {
        const creds = getExchangeCredentialsStatus();
        if (
          !creds.liveTradingAllowedByEnv ||
          !creds.liveCredentialsConfigured ||
          !params.confirmLiveOverride
        ) {
          const blocked: ExecutionOrderRecord = {
            clientOrderId: params.clientOrderId,
            exchangeOrderId: null,
            correlationId: params.correlationId ?? null,
            mode: 'LIVE',
            venue: params.venue,
            side: params.side,
            positionSide: params.positionSide,
            orderType,
            requestedQtyBtc: q.quantizedQtyBtc,
            executedQtyBtc: 0,
            requestedPrice: q.quantizedPrice,
            limitPrice: orderType === 'LIMIT' ? q.quantizedPrice : null,
            executedPrice: null,
            status: 'REJECTED',
            feeUsd: 0,
            reason:
              'Chế độ LIVE Trading bị khóa an toàn mặc định (yêu cầu ALLOW_LIVE_TRADING=true, API Key backend và xác nhận thủ công).',
            expiresAt: null,
            createdAt: now,
            updatedAt: now,
          };
          this.repo.saveOrder(blocked);
          this.repo.log(
            'SECURITY',
            'EXECUTION',
            `[${params.correlationId ?? '-'}] Blocked LIVE order attempt ${params.clientOrderId}`,
          );
          return blocked;
        }
      }

      const resolved = this.resolveCredentials(params.mode, params.venue);
      if (!resolved.apiKey || !resolved.apiSecret) {
        const missingCreds: ExecutionOrderRecord = {
          clientOrderId: params.clientOrderId,
          exchangeOrderId: null,
          correlationId: params.correlationId ?? null,
          mode: params.mode,
          venue: params.venue,
          side: params.side,
          positionSide: params.positionSide,
          orderType,
          requestedQtyBtc: q.quantizedQtyBtc,
          executedQtyBtc: 0,
          requestedPrice: params.referencePrice,
          limitPrice: orderType === 'LIMIT' ? q.quantizedPrice : null,
          executedPrice: null,
          status: 'REJECTED',
          feeUsd: 0,
          reason: `Chưa cấu hình ${params.mode} API Key / Secret trên biến môi trường server.`,
          createdAt: now,
          updatedAt: now,
        };
        this.repo.saveOrder(missingCreds);
        return missingCreds;
      }

      // Persist pre-dispatch SUBMITTED state for crash/timeout reconciliation auditability
      const submittedState: ExecutionOrderRecord = {
        clientOrderId: params.clientOrderId,
        exchangeOrderId: null,
        correlationId: params.correlationId ?? null,
        mode: params.mode,
        venue: params.venue,
        side: params.side,
        positionSide: params.positionSide,
        orderType,
        requestedQtyBtc: q.quantizedQtyBtc,
        executedQtyBtc: 0,
        requestedPrice: params.referencePrice,
        limitPrice: orderType === 'LIMIT' ? q.quantizedPrice : null,
        executedPrice: null,
        status: 'SUBMITTED',
        feeUsd: 0,
        reduceOnly,
        orderRole,
        reason: `Đang gửi lệnh ${reduceOnly ? 'Reduce-Only ' : ''}${orderType} tới ${params.mode}...`,
        createdAt: now,
        updatedAt: now,
      };
      this.repo.saveOrder(submittedState);

      const queryObj: Record<string, string> = {
        symbol: 'BTCUSDT',
        side: params.side,
        type: orderType,
        quantity: q.quantizedQtyBtc.toString(),
        newClientOrderId: params.clientOrderId,
        recvWindow: getBinanceRecvWindow(),
        timestamp: Date.now().toString(),
      };
      if (reduceOnly && params.venue === 'BINANCE_FUTURES') {
        queryObj.reduceOnly = 'true';
      }
      if (orderType === 'LIMIT') {
        queryObj.timeInForce = 'GTC';
        queryObj.price = q.quantizedPrice.toString();
      }

      const queryParams = new URLSearchParams(queryObj);
      const signature = signBinanceQuery(queryParams.toString(), resolved.apiSecret);
      queryParams.append('signature', signature);

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        const res = await this.fetchImpl(
          `${resolved.baseUrl}${resolved.orderEndpoint}?${queryParams.toString()}`,
          {
            method: 'POST',
            headers: {
              'X-MBX-APIKEY': resolved.apiKey,
            },
            signal: controller.signal,
          },
        ).finally(() => clearTimeout(timeout));

        const data = (await res.json()) as Record<string, unknown>;
        if (!res.ok) {
          const errMsg = typeof data.msg === 'string' ? data.msg : `HTTP ${res.status}`;
          const rejected: ExecutionOrderRecord = {
            ...submittedState,
            status: 'REJECTED',
            reason: `Sàn từ chối lệnh: ${errMsg}`,
            updatedAt: Date.now(),
          };
          this.repo.saveOrder(rejected);
          this.repo.log(
            'ERROR',
            'EXECUTION',
            `[${params.correlationId ?? '-'}] ${params.mode} ${orderType} rejected: ${errMsg}`,
          );
          return rejected;
        }

        const mappedStatus = mapBinanceOrderStatus(String(data.status ?? 'NEW'));
        const execQty = Number(data.executedQty ?? 0);
        const cummQuote = Number(data.cummulativeQuoteQty ?? data.cumQuote ?? 0);
        const avgFill =
          execQty > 0 && cummQuote > 0
            ? Number((cummQuote / execQty).toFixed(2))
            : orderType === 'LIMIT'
              ? q.quantizedPrice
              : params.referencePrice;

        let accepted: ExecutionOrderRecord = {
          ...submittedState,
          exchangeOrderId: data.orderId ? String(data.orderId) : null,
          executedQtyBtc: Number.isFinite(execQty) ? execQty : 0,
          executedPrice: execQty > 0 ? avgFill : null,
          status: mappedStatus,
          feeUsd: Number((cummQuote * TAKER_FEE_RATE).toFixed(2)),
          reason: `Phản hồi sàn ${params.mode}: ${mappedStatus}`,
          updatedAt: Date.now(),
        };

        // Attach protective SL/TP orders on Futures Testnet/Live after fill (entry orders only)
        if (
          !reduceOnly &&
          params.venue === 'BINANCE_FUTURES' &&
          (mappedStatus === 'FILLED' || mappedStatus === 'PARTIALLY_FILLED') &&
          params.stopLossPrice &&
          params.takeProfitPrice
        ) {
          const prot = await this.submitFuturesProtectionOrders({
            mode: params.mode,
            venue: params.venue,
            positionSide: params.positionSide,
            qtyBtc: execQty > 0 ? execQty : q.quantizedQtyBtc,
            stopLossPrice: params.stopLossPrice,
            takeProfitPrice: params.takeProfitPrice,
            filters,
          });
          accepted = {
            ...accepted,
            protectionSlOrderId: prot.slOrderId,
            protectionTpOrderId: prot.tpOrderId,
            protectionVerified: prot.protected,
          };
          this.lastProtectionStatus = prot;
        }

        this.repo.saveOrder(accepted);
        return accepted;
      } catch (err) {
        // Network timeout / disconnect leaves exchange state uncertain -> flag RECONCILIATION_REQUIRED
        const unknownState: ExecutionOrderRecord = {
          ...submittedState,
          status: 'RECONCILIATION_REQUIRED',
          reason: `Lỗi/Timeout kết nối sàn ${params.mode} (trạng thái cần đối soát): ${err instanceof Error ? err.message : 'Timeout'}`,
          updatedAt: Date.now(),
        };
        this.lastReconciliationStatus = 'DEGRADED';
        this.repo.saveOrder(unknownState);
        this.repo.log(
          'ERROR',
          'EXECUTION',
          `[${params.correlationId ?? '-'}] ${params.clientOrderId} moved to RECONCILIATION_REQUIRED`,
        );
        return unknownState;
      }
    } finally {
      this.inflightOrderLocks.delete(params.clientOrderId);
    }
  }

  public async submitFuturesProtectionOrders(params: {
    mode: ExecutionMode;
    venue: MarketVenue;
    positionSide: 'LONG' | 'SHORT';
    qtyBtc: number;
    stopLossPrice: number;
    takeProfitPrice: number;
    filters?: ExchangeSymbolFilters;
  }): Promise<PositionProtectionStatus> {
    const now = Date.now();
    const filters = params.filters ?? this.getCachedFilters(params.venue);
    const slPx = roundToTickSize(params.stopLossPrice, filters.tickSize);
    const tpPx = roundToTickSize(params.takeProfitPrice, filters.tickSize);
    const qty = floorToStepSize(params.qtyBtc, filters.stepSize);

    if (params.mode === 'PAPER' || params.mode === 'SIMULATION') {
      const status: PositionProtectionStatus = {
        protected: true,
        slOrderId: `${params.mode}-SL-${now.toString(36)}`,
        tpOrderId: `${params.mode}-TP-${now.toString(36)}`,
        slPrice: slPx,
        tpPrice: tpPx,
        mode: params.mode === 'PAPER' ? 'PAPER_MONITORED' : 'SIMULATED_MONITORED',
        checkedAt: now,
      };
      this.lastProtectionStatus = status;
      return status;
    }

    const resolved = this.resolveCredentials(params.mode, params.venue);
    if (!resolved.apiKey || !resolved.apiSecret || params.venue !== 'BINANCE_FUTURES') {
      const status: PositionProtectionStatus = {
        protected: false,
        slOrderId: null,
        tpOrderId: null,
        slPrice: slPx,
        tpPrice: tpPx,
        mode: 'UNPROTECTED',
        checkedAt: now,
        reason: 'Không thể đặt lệnh SL/TP bảo vệ: thiếu credentials hoặc không phải Futures.',
      };
      this.lastProtectionStatus = status;
      return status;
    }

    const closeSide = params.positionSide === 'LONG' ? 'SELL' : 'BUY';
    const placeTrigger = async (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', stopPrice: number) => {
      const qp = new URLSearchParams({
        symbol: 'BTCUSDT',
        side: closeSide,
        type,
        quantity: qty.toString(),
        stopPrice: stopPrice.toString(),
        reduceOnly: 'true',
        workingType: 'MARK_PRICE',
        recvWindow: getBinanceRecvWindow(),
        timestamp: Date.now().toString(),
      });
      qp.append('signature', signBinanceQuery(qp.toString(), resolved.apiSecret!));
      const res = await this.fetchImpl(`${resolved.baseUrl}/fapi/v1/order?${qp.toString()}`, {
        method: 'POST',
        headers: { 'X-MBX-APIKEY': resolved.apiKey! },
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { orderId?: string | number };
      return body.orderId ? String(body.orderId) : null;
    };

    try {
      const [slOrderId, tpOrderId] = await Promise.all([
        placeTrigger('STOP_MARKET', slPx),
        placeTrigger('TAKE_PROFIT_MARKET', tpPx),
      ]);
      const ok = Boolean(slOrderId);
      const status: PositionProtectionStatus = {
        protected: ok,
        slOrderId,
        tpOrderId,
        slPrice: slPx,
        tpPrice: tpPx,
        mode: ok ? 'EXCHANGE_BRACKET' : 'UNPROTECTED',
        checkedAt: Date.now(),
        reason: ok ? undefined : 'Đặt lệnh Stop Market bảo vệ trên sàn thất bại.',
      };
      this.lastProtectionStatus = status;
      if (!ok) {
        this.repo.log('SECURITY', 'PROTECTION', 'Unprotected Futures position detected after fill!');
      }
      return status;
    } catch {
      const status: PositionProtectionStatus = {
        protected: false,
        slOrderId: null,
        tpOrderId: null,
        slPrice: slPx,
        tpPrice: tpPx,
        mode: 'UNPROTECTED',
        checkedAt: Date.now(),
        reason: 'Lỗi kết nối khi đặt lệnh bảo vệ Stop Loss trên sàn.',
      };
      this.lastProtectionStatus = status;
      return status;
    }
  }

  public async cancelOrder(clientOrderId: string): Promise<{
    ok: boolean;
    order: ExecutionOrderRecord | null;
    error: string | null;
  }> {
    const existing = this.repo.getOrderByClientId(clientOrderId);
    if (!existing) {
      return { ok: false, order: null, error: 'Không tìm thấy lệnh với clientOrderId này.' };
    }
    if (!isOrderOpenStatus(existing.status)) {
      return {
        ok: false,
        order: existing,
        error: `Không thể hủy lệnh ở trạng thái ${existing.status}.`,
      };
    }

    if (existing.mode === 'TESTNET' || existing.mode === 'LIVE') {
      const resolved = this.resolveCredentials(existing.mode, existing.venue);
      if (!resolved.apiKey || !resolved.apiSecret) {
        return {
          ok: false,
          order: existing,
          error: `Thiếu credentials để hủy lệnh ${existing.mode} trên sàn.`,
        };
      }

      const cancelPending: ExecutionOrderRecord = {
        ...existing,
        status: 'CANCEL_PENDING',
        updatedAt: Date.now(),
      };
      this.repo.saveOrder(cancelPending);

      const qp = new URLSearchParams({
        symbol: 'BTCUSDT',
        origClientOrderId: existing.clientOrderId,
        recvWindow: getBinanceRecvWindow(),
        timestamp: Date.now().toString(),
      });
      qp.append('signature', signBinanceQuery(qp.toString(), resolved.apiSecret));

      try {
        const res = await this.fetchImpl(
          `${resolved.baseUrl}${resolved.orderEndpoint}?${qp.toString()}`,
          {
            method: 'DELETE',
            headers: { 'X-MBX-APIKEY': resolved.apiKey },
          },
        );
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { msg?: string };
          const flagged: ExecutionOrderRecord = {
            ...existing,
            status: 'RECONCILIATION_REQUIRED',
            reason: `Hủy lệnh trên sàn thất bại: ${errData.msg ?? `HTTP ${res.status}`}`,
            updatedAt: Date.now(),
          };
          this.repo.saveOrder(flagged);
          return { ok: false, order: flagged, error: flagged.reason };
        }
      } catch (err) {
        const flagged: ExecutionOrderRecord = {
          ...existing,
          status: 'RECONCILIATION_REQUIRED',
          reason: `Lỗi mạng khi hủy lệnh trên sàn: ${err instanceof Error ? err.message : 'Timeout'}`,
          updatedAt: Date.now(),
        };
        this.repo.saveOrder(flagged);
        return { ok: false, order: flagged, error: flagged.reason };
      }
    }

    const updated: ExecutionOrderRecord = {
      ...existing,
      status: 'CANCELED',
      reason: 'Người dùng hủy lệnh chờ (Canceled).',
      updatedAt: Date.now(),
    };
    this.repo.saveOrder(updated);
    this.repo.log('INFO', 'EXECUTION', `Canceled order ${clientOrderId}`);
    return { ok: true, order: updated, error: null };
  }

  public async syncOrderStatus(clientOrderId: string): Promise<ExecutionOrderRecord | null> {
    const existing = this.repo.getOrderByClientId(clientOrderId);
    if (!existing) return null;
    if (existing.mode !== 'TESTNET' && existing.mode !== 'LIVE') return existing;

    const resolved = this.resolveCredentials(existing.mode, existing.venue);
    if (!resolved.apiKey || !resolved.apiSecret) return existing;

    const qp = new URLSearchParams({
      symbol: 'BTCUSDT',
      origClientOrderId: existing.clientOrderId,
      recvWindow: getBinanceRecvWindow(),
      timestamp: Date.now().toString(),
    });
    qp.append('signature', signBinanceQuery(qp.toString(), resolved.apiSecret));

    try {
      const res = await this.fetchImpl(
        `${resolved.baseUrl}${resolved.orderEndpoint}?${qp.toString()}`,
        {
          method: 'GET',
          headers: { 'X-MBX-APIKEY': resolved.apiKey },
        },
      );
      if (!res.ok) return existing;
      const data = (await res.json()) as Record<string, unknown>;
      const mapped = mapBinanceOrderStatus(String(data.status ?? existing.status));
      const execQty = Number(data.executedQty ?? existing.executedQtyBtc);
      const cummQuote = Number(data.cummulativeQuoteQty ?? data.cumQuote ?? 0);
      const execPrice =
        execQty > 0 && cummQuote > 0
          ? Number((cummQuote / execQty).toFixed(2))
          : existing.executedPrice;

      const next: ExecutionOrderRecord = {
        ...existing,
        exchangeOrderId: data.orderId ? String(data.orderId) : existing.exchangeOrderId,
        status: mapped,
        executedQtyBtc: Number.isFinite(execQty) ? execQty : existing.executedQtyBtc,
        executedPrice: execPrice,
        updatedAt: Date.now(),
      };
      this.repo.saveOrder(next);
      return next;
    } catch {
      return existing;
    }
  }

  public matchOpenPaperOrders(marketPrice: number, now = Date.now()): ExecutionOrderRecord[] {
    if (!Number.isFinite(marketPrice) || marketPrice <= 0) return [];
    const openOrders = this.repo.getOpenLimitOrders();
    const updatedOrders: ExecutionOrderRecord[] = [];

    for (const order of openOrders) {
      if (order.mode !== 'PAPER' && order.mode !== 'SIMULATION') continue;

      if (order.expiresAt && now > order.expiresAt) {
        const expired: ExecutionOrderRecord = {
          ...order,
          status: 'EXPIRED',
          reason: 'Lệnh Limit hết hạn (Expired).',
          updatedAt: now,
        };
        this.repo.saveOrder(expired);
        this.repo.log('INFO', 'EXECUTION', `Expired LIMIT order ${order.clientOrderId}`);
        updatedOrders.push(expired);
        continue;
      }

      const limitPrice = order.limitPrice ?? order.requestedPrice;
      if (limitPrice <= 0) continue;

      const crossed =
        (order.side === 'BUY' && marketPrice <= limitPrice) ||
        (order.side === 'SELL' && marketPrice >= limitPrice);

      if (crossed) {
        const feeUsd = Number((limitPrice * order.requestedQtyBtc * MAKER_FEE_RATE).toFixed(2));
        const filled: ExecutionOrderRecord = {
          ...order,
          executedQtyBtc: order.requestedQtyBtc,
          executedPrice: limitPrice,
          status: order.mode === 'PAPER' ? 'FILLED' : 'SIMULATED',
          feeUsd,
          protectionVerified: true,
          reason: `Khớp Paper LIMIT @ $${limitPrice.toLocaleString('en-US')} (giá TT $${marketPrice.toLocaleString('en-US')}).`,
          updatedAt: now,
        };
        this.repo.saveOrder(filled);
        this.repo.log(
          'INFO',
          'EXECUTION',
          `Matched LIMIT ${order.side} ${order.requestedQtyBtc} BTC @ $${limitPrice}`,
        );
        updatedOrders.push(filled);
      }
    }

    return updatedOrders;
  }

  public async reconcileWithExchange(params?: {
    config?: StrategyConfig;
    accountState?: RiskAccountState;
    activePosition?: Position | null;
    trades?: ClosedTrade[];
  }): Promise<PaperReconciliationReport> {
    const config = params?.config ?? this.repo.getConfig();
    const base = this.getPaperReconciliation(params);
    if (config.executionMode !== 'TESTNET' && config.executionMode !== 'LIVE') {
      return base;
    }

    const resolved = this.resolveCredentials(config.executionMode, config.marketVenue);
    if (!resolved.apiKey || !resolved.apiSecret) {
      return {
        ...base,
        status: 'UNAVAILABLE',
        notes: [
          ...base.notes,
          `Chế độ ${config.executionMode}: chưa cấu hình API key server nên không thể đối soát sàn.`,
        ],
      };
    }

    const mismatches: string[] = [...base.mismatches];
    let exchangeBalanceUsd: number | null = null;
    let exchangeOpenOrdersCount: number | null = null;
    let protectionStatus: PositionProtectionStatus | null = this.lastProtectionStatus;

    try {
      const signUrl = (endpoint: string) => {
        const qp = new URLSearchParams({
          recvWindow: getBinanceRecvWindow(),
          timestamp: Date.now().toString(),
        });
        if (endpoint === resolved.openOrdersEndpoint) qp.append('symbol', 'BTCUSDT');
        qp.append('signature', signBinanceQuery(qp.toString(), resolved.apiSecret!));
        return `${resolved.baseUrl}${endpoint}?${qp.toString()}`;
      };

      const headers = { 'X-MBX-APIKEY': resolved.apiKey };
      const [acctRes, openRes] = await Promise.all([
        this.fetchImpl(signUrl(resolved.accountEndpoint), { headers }),
        this.fetchImpl(signUrl(resolved.openOrdersEndpoint), { headers }),
      ]);

      if (!acctRes.ok || !openRes.ok) {
        this.lastReconciliationStatus = 'DEGRADED';
        mismatches.push(`Sàn trả lỗi đối soát HTTP ${acctRes.status}/${openRes.status}.`);
        return {
          ...base,
          status: 'DEGRADED',
          consistent: false,
          mismatches,
          notes: [...base.notes, ...mismatches],
        };
      }

      const acctData = (await acctRes.json()) as {
        balances?: Array<{ asset?: string; free?: string; locked?: string }>;
        totalWalletBalance?: string;
        availableBalance?: string;
      };
      const openOrders = (await openRes.json()) as Array<{
        orderId?: string | number;
        clientOrderId?: string;
        type?: string;
        side?: string;
      }>;

      exchangeOpenOrdersCount = Array.isArray(openOrders) ? openOrders.length : 0;

      if (config.marketVenue === 'BINANCE_SPOT') {
        const usdt = acctData.balances?.find((b) => b.asset === 'USDT');
        exchangeBalanceUsd = usdt ? Number(usdt.free ?? 0) + Number(usdt.locked ?? 0) : null;
      } else {
        exchangeBalanceUsd = acctData.totalWalletBalance
          ? Number(acctData.totalWalletBalance)
          : null;
      }

      // Check Futures positions & active SL protection order on exchange
      if (config.marketVenue === 'BINANCE_FUTURES' && resolved.positionRiskEndpoint) {
        const posRes = await this.fetchImpl(signUrl(resolved.positionRiskEndpoint), { headers });
        if (posRes.ok) {
          const risks = (await posRes.json()) as Array<{ symbol?: string; positionAmt?: string }>;
          const btcPos = risks.find((p) => p.symbol === 'BTCUSDT');
          const exchAmt = btcPos ? Number(btcPos.positionAmt ?? 0) : 0;
          const localSigned = base.openPositionNotionalUsd > 0 && params?.activePosition
            ? params.activePosition.side === 'LONG'
              ? params.activePosition.remainingBtc
              : -params.activePosition.remainingBtc
            : 0;
          if (Math.abs(exchAmt - localSigned) > 0.0002) {
            mismatches.push(
              `Lệch vị thế Futures BTC: sàn=${exchAmt} BTC vs local=${localSigned} BTC.`,
            );
          }
          if (Math.abs(exchAmt) > 0.0001) {
            const hasStopOrder = Array.isArray(openOrders)
              ? openOrders.some((o) => o.type === 'STOP_MARKET' || o.type === 'STOP')
              : false;
            protectionStatus = {
              protected: hasStopOrder,
              slOrderId: hasStopOrder ? 'EXCHANGE_VERIFIED' : null,
              tpOrderId: openOrders.some((o) => o.type === 'TAKE_PROFIT_MARKET')
                ? 'EXCHANGE_VERIFIED'
                : null,
              slPrice: params?.activePosition?.stopLoss ?? null,
              tpPrice: params?.activePosition?.takeProfit2 ?? null,
              mode: hasStopOrder ? 'EXCHANGE_BRACKET' : 'UNPROTECTED',
              checkedAt: Date.now(),
              reason: hasStopOrder ? undefined : 'Vị thế Futures trên sàn thiếu lệnh STOP_MARKET bảo vệ.',
            };
            this.lastProtectionStatus = protectionStatus;
            if (!hasStopOrder) {
              mismatches.push('Phát hiện vị thế Futures mở trên sàn không có lệnh Stop Loss bảo vệ!');
            }
          }
        }
      }

      const localOrdersNeedingSync = this.repo
        .getOrders(50)
        .filter((o) => o.status === 'RECONCILIATION_REQUIRED');
      if (localOrdersNeedingSync.length > 0) {
        mismatches.push(`${localOrdersNeedingSync.length} lệnh đang ở trạng thái RECONCILIATION_REQUIRED.`);
      }

      const status: ReconciliationStatus = mismatches.length === 0 ? 'CONSISTENT' : 'DEGRADED';
      this.lastReconciliationStatus = status;
      this.lastReconciliationMismatches = mismatches;
      if (status === 'DEGRADED') {
        this.repo.log('SECURITY', 'RECONCILIATION', `DEGRADED: ${mismatches.join(' | ')}`);
      }

      return {
        ...base,
        status,
        consistent: base.consistent && status === 'CONSISTENT',
        exchangeBalanceUsd,
        exchangeOpenOrdersCount,
        protectionStatus,
        mismatches,
        notes: mismatches.length === 0 ? [...base.notes, 'Đã đối soát khớp với sàn Binance.'] : mismatches,
      };
    } catch (err) {
      this.lastReconciliationStatus = 'DEGRADED';
      const msg = err instanceof Error ? err.message : 'Exchange reconciliation network failure';
      mismatches.push(msg);
      return {
        ...base,
        status: 'DEGRADED',
        consistent: false,
        mismatches,
        notes: [...base.notes, msg],
      };
    }
  }

  public getPaperReconciliation(params?: {
    config?: StrategyConfig;
    accountState?: RiskAccountState;
    activePosition?: Position | null;
    trades?: ClosedTrade[];
  }): PaperReconciliationReport {
    const config = params?.config ?? this.repo.getConfig();
    const accountState = params?.accountState ?? this.repo.getAccountState();
    const activePosition =
      params?.activePosition !== undefined ? params.activePosition : this.repo.getActivePosition();
    const trades = params?.trades ?? this.repo.getTrades(500);
    const openLimitOrders = this.repo.getOpenLimitOrders();

    const effLev =
      config.marketVenue === 'BINANCE_SPOT' ? 1 : Math.max(1, config.maxLeverage);

    const openPositionNotionalUsd = activePosition
      ? Number((activePosition.remainingBtc * activePosition.currentPrice).toFixed(2))
      : 0;
    const usedMarginUsd = activePosition
      ? Number(
          (
            activePosition.marginUsedUsd ??
            activePosition.notionalUsd / effLev
          ).toFixed(2),
        )
      : 0;

    const pendingOrdersMarginUsd = Number(
      openLimitOrders
        .reduce((acc, o) => {
          const px = o.limitPrice ?? o.requestedPrice;
          return acc + (px * Math.max(0, o.requestedQtyBtc - o.executedQtyBtc)) / effLev;
        }, 0)
        .toFixed(2),
    );

    const unrealizedPnlUsd = activePosition ? Number(activePosition.unrealizedPnl.toFixed(2)) : 0;
    const equityUsd = Number((accountState.equity + unrealizedPnlUsd).toFixed(2));
    const availableBalanceUsd = Math.max(
      0,
      Number((accountState.equity - usedMarginUsd - pendingOrdersMarginUsd).toFixed(2)),
    );

    const realizedPnlUsd = Number(trades.reduce((acc, t) => acc + t.pnlUsd, 0).toFixed(2));
    const totalFeesUsd = Number(
      (
        trades.reduce((acc, t) => acc + (t.feesPaidUsd ?? 0), 0) +
        (activePosition ? activePosition.feesPaidUsd : 0)
      ).toFixed(2),
    );

    const openCashDelta = activePosition ? activePosition.realizedPartialPnl : 0;
    const expectedCashEquity = Number(
      (config.initialCapital + realizedPnlUsd + openCashDelta).toFixed(2),
    );
    const discrepancyUsd = Number((accountState.equity - expectedCashEquity).toFixed(2));
    const ledgerConsistent = Math.abs(discrepancyUsd) <= 5.0;

    const reconcReqCount = this.repo
      .getOrders(50)
      .filter((o) => o.status === 'RECONCILIATION_REQUIRED').length;
    const mismatches: string[] = [];
    if (!ledgerConsistent) {
      mismatches.push(`Phát hiện chênh lệch đối soát $${discrepancyUsd.toFixed(2)} so với tổng PnL lịch sử.`);
    }
    if (reconcReqCount > 0) {
      mismatches.push(`Có ${reconcReqCount} lệnh cần đối soát (RECONCILIATION_REQUIRED).`);
    }

    const consistent = ledgerConsistent && reconcReqCount === 0 && this.lastReconciliationStatus !== 'DEGRADED';
    const status: ReconciliationStatus = consistent ? 'CONSISTENT' : 'DEGRADED';

    const protectionStatus: PositionProtectionStatus | null = activePosition
      ? this.lastProtectionStatus ?? {
          protected:
            activePosition.executionMode === 'PAPER' ||
            activePosition.executionMode === 'SIMULATION',
          slOrderId: null,
          tpOrderId: null,
          slPrice: activePosition.stopLoss,
          tpPrice: activePosition.takeProfit2,
          mode:
            activePosition.executionMode === 'PAPER'
              ? 'PAPER_MONITORED'
              : activePosition.executionMode === 'SIMULATION'
                ? 'SIMULATED_MONITORED'
                : 'UNPROTECTED',
          checkedAt: Date.now(),
        }
      : null;

    const notes: string[] = [];
    if (consistent) {
      notes.push('Sổ cái khớp cân bằng kế toán (Equity = Vốn gốc + PnL đã chốt + Chi phí vị thế mở).');
    } else {
      notes.push(...mismatches);
    }
    if (openLimitOrders.length > 0) {
      notes.push(`Đang khóa $${pendingOrdersMarginUsd.toFixed(2)} ký quỹ cho ${openLimitOrders.length} lệnh Limit treo.`);
    }

    return {
      timestamp: Date.now(),
      status,
      initialCapitalUsd: config.initialCapital,
      equityUsd,
      availableBalanceUsd,
      usedMarginUsd,
      pendingOrdersMarginUsd,
      openPositionNotionalUsd,
      realizedPnlUsd,
      unrealizedPnlUsd,
      totalFeesUsd,
      totalTrades: trades.length,
      openLimitOrdersCount: openLimitOrders.length,
      exchangeBalanceUsd: null,
      exchangeOpenOrdersCount: null,
      protectionStatus,
      discrepancyUsd,
      consistent,
      mismatches,
      notes,
    };
  }
}
