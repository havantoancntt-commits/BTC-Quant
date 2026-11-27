import { useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { evaluateCrossExchangeRouter } from '../engine/smartOrderRouter';
import type {
  ExchangeConnectorStatus,
  ExchangeId,
  ExchangeVerificationResult,
  ExecutionMode,
} from '../engine/types';

interface ExchangeConnectivityHubProps {
  executionMode: ExecutionMode;
  activeExchangeId: ExchangeId;
  connectors: ExchangeConnectorStatus[];
  consensusMedianPrice: number | null;
  maxDispersionBps: number | null;
  probedAt: number | null;
  loadingQuotes: boolean;
  verifyingExchangeId: ExchangeId | null;
  lastVerification: ExchangeVerificationResult | null;
  liveTradingAllowedByEnv: boolean;
  onSelectExecutionMode: (mode: ExecutionMode) => void;
  onSelectExchangeFeed: (exchangeId: ExchangeId) => void;
  onRefreshAllQuotes: () => void;
  onVerifyExchange: (exchangeId: ExchangeId) => void;
}

function formatUsd(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '--';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

const MODE_CARDS: Array<{
  mode: ExecutionMode;
  title: string;
  subtitle: string;
  detail: string;
}> = [
  {
    mode: 'PAPER',
    title: 'Mô phỏng Giá Thật',
    subtitle: 'PAPER · REAL MARKET',
    detail: 'Khớp lệnh giả lập trên dữ liệu thị trường thật theo thời gian thực (giá Bid/Ask, trượt giá & phí thật, rủi ro 0đ).',
  },
  {
    mode: 'SIMULATION',
    title: 'Kịch bản Stress',
    subtitle: 'SIMULATION · OFFLINE',
    detail: 'Kiểm thử 8-Agent theo các kịch bản bứt phá, quét thanh khoản hoặc thị trường sideway nhiễu.',
  },
  {
    mode: 'TESTNET',
    title: 'Testnet API',
    subtitle: 'EXCHANGE SANDBOX',
    detail: 'Gửi lệnh ký HMAC-SHA256 thực tế lên máy chủ Testnet của sàn đối tác (Binance / Bybit / OKX).',
  },
  {
    mode: 'LIVE',
    title: 'Giao dịch Thật',
    subtitle: 'REAL CAPITAL · GATED',
    detail: 'Thực thi lệnh tiền thật. Khóa mặc định cho đến khi ENV server bật ALLOW_LIVE_TRADING=true và xác nhận 2 bước.',
  },
];

export function ExchangeConnectivityHub({
  executionMode,
  activeExchangeId,
  connectors,
  consensusMedianPrice,
  maxDispersionBps,
  probedAt,
  loadingQuotes,
  verifyingExchangeId,
  lastVerification,
  liveTradingAllowedByEnv,
  onSelectExecutionMode,
  onSelectExchangeFeed,
  onRefreshAllQuotes,
  onVerifyExchange,
}: ExchangeConnectivityHubProps) {
  const [copiedEnvFor, setCopiedEnvFor] = useState<ExchangeId | null>(null);
  const routerSnapshot = useMemo(
    () => evaluateCrossExchangeRouter(connectors, activeExchangeId),
    [connectors, activeExchangeId],
  );

  const handleCopyEnvTemplate = (connector: ExchangeConnectorStatus) => {
    const lines = [
      `# ${connector.name} Server Environment Keys (Add to .env or Server Secrets, NEVER frontend)`,
      `${connector.envVarNames.apiKey.split('/')[0].trim()}=""`,
      `${connector.envVarNames.apiSecret.split('/')[0].trim()}=""`,
    ];
    if (connector.envVarNames.passphrase) {
      lines.push(`${connector.envVarNames.passphrase}=""`);
    }
    if (connector.envVarNames.testnetFlag) {
      lines.push(`${connector.envVarNames.testnetFlag}="true"`);
    }
    void navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    setCopiedEnvFor(connector.exchangeId);
    window.setTimeout(() => setCopiedEnvFor(null), 1800);
  };

  return (
    <section
      data-testid="exchange-connectivity-hub"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-6"
    >
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/8 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-amber-400 font-medium mb-1">
            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Môi trường Khớp lệnh &amp; Kết nối Top 6 Sàn Toàn cầu</span>
          </div>
          <h2 className="font-display text-lg font-semibold text-slate-50">
            Chuyển đổi Giao dịch Thật / Mô phỏng &amp; Hạ tầng API Sàn
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Chọn nguồn giá thị trường thật cho Paper Trading và theo dõi trạng thái API Key server-side của Binance, Bybit, OKX, Bitget, Coinbase, Kraken.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefreshAllQuotes}
            disabled={loadingQuotes}
            data-testid="probe-all-exchanges-btn"
            className="px-3.5 py-2 rounded-lg bg-[#111827] hover:bg-slate-800 border border-white/12 text-xs font-medium text-slate-100 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-amber-400 ${loadingQuotes ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{loadingQuotes ? 'Đang quét 6 sàn...' : 'Quét Giá & Độ trễ 6 Sàn'}</span>
          </button>
        </div>
      </div>

      {/* Mode Selector: Paper Real-Market vs Simulation vs Testnet vs Live */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-200">
            1. Tùy chọn Môi trường Giao dịch (Mô phỏng Giá Thật vs Giao dịch Thật)
          </span>
          <span className="font-mono text-[11px] tabular-nums text-slate-400">
            Trạng thái hiện tại:{' '}
            <strong className="text-amber-300">
              {executionMode === 'LIVE' && !liveTradingAllowedByEnv ? 'LIVE_LOCKED' : executionMode}
            </strong>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {MODE_CARDS.map((card) => {
            const isSelected = executionMode === card.mode;
            const isLive = card.mode === 'LIVE';
            return (
              <button
                key={card.mode}
                type="button"
                data-testid={`mode-card-${card.mode}`}
                aria-pressed={isSelected}
                onClick={() => onSelectExecutionMode(card.mode)}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-between gap-2 ${
                  isSelected
                    ? isLive
                      ? 'bg-rose-500/14 border-rose-400/70'
                      : card.mode === 'PAPER'
                        ? 'bg-emerald-500/12 border-emerald-400/65'
                        : 'bg-amber-500/12 border-amber-400/65'
                    : 'bg-[#070B12] border-white/10 hover:border-white/25'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-100">{card.title}</span>
                    <span
                      className={`text-[10px] font-mono font-semibold ${
                        isLive
                          ? liveTradingAllowedByEnv
                            ? 'text-rose-300'
                            : 'text-slate-400'
                          : isSelected
                            ? 'text-emerald-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {isLive && !liveTradingAllowedByEnv ? 'LOCKED' : card.mode}
                    </span>
                  </div>
                  <p className="text-[10px] font-mono text-amber-300/90 mt-0.5">{card.subtitle}</p>
                  <p className="text-[11px] text-slate-400 mt-1.5 leading-snug">{card.detail}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Cross-Exchange Consensus Reference Strip */}
      <div className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
          <div>
            <span className="text-[11px] text-slate-400 font-sans block">Giá Trung vị Liên sàn (BTC)</span>
            <span data-testid="cross-exchange-median" className="text-sm font-bold text-slate-50">
              ${formatUsd(consensusMedianPrice)}
            </span>
          </div>
          <div className="h-6 w-px bg-white/10 hidden sm:block" aria-hidden="true" />
          <div>
            <span className="text-[11px] text-slate-400 font-sans block">Độ lệch Chênh lệch Sàn</span>
            <span className="text-xs font-semibold text-sky-300">
              {maxDispersionBps !== null ? `${maxDispersionBps.toFixed(2)} bps` : '--'}
            </span>
          </div>
          <div className="h-6 w-px bg-white/10 hidden sm:block" aria-hidden="true" />
          <div>
            <span className="text-[11px] text-slate-400 font-sans block">Sàn Cấp Giá Paper / Live</span>
            <span data-testid="active-exchange-label" className="text-xs font-semibold text-amber-300">
              {connectors.find((c) => c.exchangeId === activeExchangeId)?.name ?? activeExchangeId}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
          <span>
            API Keys giữ 100% ở ENV backend
            {probedAt ? ` · Cập nhật ${new Date(probedAt).toLocaleTimeString('vi-VN')}` : ''}
          </span>
        </div>
      </div>

      {/* Exclusive Feature: Cross-Exchange Smart Order Router (NBBO 6 Sàn) */}
      <div
        data-testid="smart-order-router-panel"
        className="p-4 rounded-xl bg-[#070B12] border border-white/10 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2.5">
          <div>
            <h3 className="text-xs font-semibold text-slate-100">
              Smart Order Router (NBBO 6 Sàn) &amp; Quét Chênh lệch Arbitrage
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {routerSnapshot.recommendationNote}
            </p>
          </div>
          <span
            data-testid="sor-status-label"
            className={`font-mono text-[11px] font-semibold whitespace-nowrap ${
              routerSnapshot.status === 'ARB_SIGNAL'
                ? 'text-emerald-400'
                : routerSnapshot.status === 'WIDE_DISPERSION'
                  ? 'text-amber-300'
                  : routerSnapshot.status === 'EFFICIENT'
                    ? 'text-sky-300'
                    : 'text-slate-400'
            }`}
          >
            {routerSnapshot.status === 'ARB_SIGNAL'
              ? `ARB +${routerSnapshot.netArbBps.toFixed(1)} bps`
              : routerSnapshot.status === 'WIDE_DISPERSION'
                ? `PHÂN TÁN ${routerSnapshot.grossArbBps.toFixed(1)} bps`
                : routerSnapshot.status === 'EFFICIENT'
                  ? `ĐỒNG BỘ (${routerSnapshot.onlineCount}/6 sàn)`
                  : 'CHỜ QUÉT 6 SÀN'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
          <div className="p-3 rounded-lg bg-[#0C121E] border border-white/8 flex items-center justify-between gap-2">
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Best Ask · Mua Rẻ nhất
              </span>
              <span className="text-sm font-bold text-emerald-400">
                {routerSnapshot.bestBuyVenue
                  ? `${routerSnapshot.bestBuyVenue.name} · $${formatUsd(routerSnapshot.bestBuyVenue.ask)}`
                  : '--'}
              </span>
              {routerSnapshot.buyAdvantageBps > 0 && (
                <span className="text-[10px] text-emerald-300 block">
                  Rẻ hơn {routerSnapshot.buyAdvantageBps.toFixed(1)} bps ($
                  {routerSnapshot.buyAdvantageUsd.toFixed(1)}/BTC)
                </span>
              )}
            </div>
            {routerSnapshot.bestBuyVenue &&
              routerSnapshot.bestBuyVenue.exchangeId !== activeExchangeId && (
                <button
                  type="button"
                  data-testid="sor-route-best-buy"
                  onClick={() => onSelectExchangeFeed(routerSnapshot.bestBuyVenue!.exchangeId)}
                  className="px-2.5 py-1.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-300 text-[11px] font-sans font-semibold whitespace-nowrap cursor-pointer shrink-0"
                >
                  Định tuyến
                </button>
              )}
          </div>

          <div className="p-3 rounded-lg bg-[#0C121E] border border-white/8 flex items-center justify-between gap-2">
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">
                Best Bid · Bán Cao nhất
              </span>
              <span className="text-sm font-bold text-rose-300">
                {routerSnapshot.bestSellVenue
                  ? `${routerSnapshot.bestSellVenue.name} · $${formatUsd(routerSnapshot.bestSellVenue.bid)}`
                  : '--'}
              </span>
              {routerSnapshot.sellAdvantageBps > 0 && (
                <span className="text-[10px] text-amber-300 block">
                  Lợi hơn {routerSnapshot.sellAdvantageBps.toFixed(1)} bps ($
                  {routerSnapshot.sellAdvantageUsd.toFixed(1)}/BTC)
                </span>
              )}
            </div>
            {routerSnapshot.bestSellVenue &&
              routerSnapshot.bestSellVenue.exchangeId !== activeExchangeId && (
                <button
                  type="button"
                  data-testid="sor-route-best-sell"
                  onClick={() => onSelectExchangeFeed(routerSnapshot.bestSellVenue!.exchangeId)}
                  className="px-2.5 py-1.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-300 text-[11px] font-sans font-semibold whitespace-nowrap cursor-pointer shrink-0"
                >
                  Định tuyến
                </button>
              )}
          </div>

          <div className="p-3 rounded-lg bg-[#0C121E] border border-white/8">
            <span className="font-sans text-[11px] text-slate-500 block">
              Chênh lệch Gộp / Ròng (Hurdle {routerSnapshot.takerHurdleBps}bps)
            </span>
            <span
              className={`text-sm font-bold block ${
                routerSnapshot.netArbBps > 0
                  ? 'text-emerald-400'
                  : routerSnapshot.grossArbBps >= 12
                    ? 'text-amber-300'
                    : 'text-slate-200'
              }`}
            >
              {routerSnapshot.onlineCount >= 2
                ? `${routerSnapshot.grossArbBps >= 0 ? '+' : ''}${routerSnapshot.grossArbBps.toFixed(1)} bps · Net ${routerSnapshot.netArbBps >= 0 ? '+' : ''}${routerSnapshot.netArbBps.toFixed(1)} bps`
                : '--'}
            </span>
            <span className="font-sans text-[10px] text-slate-400 block">
              Sàn độ trễ thấp nhất:{' '}
              {routerSnapshot.rankedVenues[0]
                ? `${routerSnapshot.rankedVenues[0].name} (${routerSnapshot.rankedVenues[0].latencyMs ?? '--'}ms)`
                : '--'}
            </span>
          </div>
        </div>
      </div>

      {/* Verification Output Banner */}
      {lastVerification && (
        <div
          data-testid="exchange-verification-result"
          className={`p-3.5 rounded-lg border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            lastVerification.authVerified
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
              : lastVerification.publicFeedOk
                ? 'bg-sky-500/10 border-sky-500/30 text-slate-200'
                : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
          }`}
        >
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span>
                Kết quả kiểm tra {lastVerification.name} ({lastVerification.environment})
              </span>
            </div>
            <p className="text-[11px] text-slate-300">{lastVerification.detail}</p>
          </div>
          <div className="font-mono text-[11px] tabular-nums text-right shrink-0">
            {lastVerification.publicPrice !== null && (
              <span className="block text-slate-100">
                BTC ${formatUsd(lastVerification.publicPrice)} · {lastVerification.publicLatencyMs ?? '--'}ms
              </span>
            )}
            {lastVerification.accountSummary && (
              <span className="block text-emerald-300">{lastVerification.accountSummary}</span>
            )}
          </div>
        </div>
      )}

      {/* Top 6 Global Exchange Connectors Grid */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">
            2. Danh mục Kết nối Top 6 Sàn Tiền mã hóa Hàng đầu
          </span>
          <span className="text-[11px] text-slate-400">
            Nhấn &ldquo;Dùng Nguồn Giá&rdquo; để Paper Trade theo đúng sổ lệnh sàn đó
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {connectors.map((c) => {
            const isActiveFeed = activeExchangeId === c.exchangeId;
            const quote = c.quote;
            const isOnline = quote?.feedStatus === 'ONLINE';
            const isVerifying = verifyingExchangeId === c.exchangeId;
            const envTag =
              c.authStatus === 'READY_LIVE'
                ? 'LIVE KEY READY'
                : c.authStatus === 'READY_TESTNET'
                  ? 'TESTNET KEY READY'
                  : c.authStatus === 'PARTIAL_ENV'
                    ? 'THIẾU SECRET/PASSPHRASE'
                    : 'ENV_MISSING';

            return (
              <div
                key={c.exchangeId}
                data-testid={`exchange-card-${c.exchangeId}`}
                className={`p-4 rounded-xl border flex flex-col justify-between gap-3 transition-colors ${
                  isActiveFeed
                    ? 'bg-[#101827] border-amber-400/60'
                    : 'bg-[#070B12] border-white/10'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-50 flex items-center gap-1.5">
                        <span>{c.name}</span>
                        {isActiveFeed && (
                          <span className="text-[10px] font-mono text-amber-400 font-semibold">
                            · ACTIVE FEED
                          </span>
                        )}
                      </h3>
                      <p className="text-[11px] text-slate-400">{c.tierLabel}</p>
                    </div>
                    <span
                      className={`text-[10px] font-mono font-semibold whitespace-nowrap ${
                        isOnline ? 'text-emerald-400' : quote ? 'text-rose-400' : 'text-slate-400'
                      }`}
                    >
                      {isOnline
                        ? `ONLINE · ${quote?.latencyMs ?? '--'}ms`
                        : quote
                          ? 'OFFLINE'
                          : 'STANDBY'}
                    </span>
                  </div>

                  {/* Real Live Ticker Row */}
                  <div className="grid grid-cols-3 gap-2 py-2 border-y border-white/8 text-[11px] font-mono tabular-nums">
                    <div>
                      <span className="text-[10px] text-slate-500 font-sans block">Giá {c.symbol}</span>
                      <span className="text-slate-100 font-semibold">
                        ${formatUsd(quote?.price)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 font-sans block">Spread</span>
                      <span className="text-sky-300">
                        {quote?.spreadBps !== null && quote?.spreadBps !== undefined
                          ? `${quote.spreadBps.toFixed(1)} bps`
                          : '--'}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-slate-500 font-sans block">24h</span>
                      <span
                        className={
                          (quote?.change24hPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }
                      >
                        {quote?.change24hPct !== null && quote?.change24hPct !== undefined
                          ? `${quote.change24hPct >= 0 ? '+' : ''}${quote.change24hPct.toFixed(2)}%`
                          : '--'}
                      </span>
                    </div>
                  </div>

                  {/* ENV Credential Telemetry (Never exposes raw keys) */}
                  <div className="space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="text-slate-400">API Auth:</span>
                      <span
                        className={`font-semibold ${
                          c.authStatus === 'READY_LIVE'
                            ? 'text-emerald-400'
                            : c.authStatus === 'READY_TESTNET'
                              ? 'text-sky-300'
                              : c.authStatus === 'PARTIAL_ENV'
                                ? 'text-amber-300'
                                : 'text-slate-500'
                        }`}
                      >
                        {envTag}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
                      <span className="truncate" title={c.envVarNames.apiKey}>
                        ENV: {c.envVarNames.apiKey}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyEnvTemplate(c)}
                        className="text-slate-400 hover:text-amber-300 flex items-center gap-1 shrink-0 cursor-pointer"
                        title="Sao chép mẫu biến .env cho server"
                      >
                        {copiedEnvFor === c.exchangeId ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            <span className="text-emerald-400">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Mẫu .env</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Action Row */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onSelectExchangeFeed(c.exchangeId)}
                    data-testid={`select-feed-${c.exchangeId}`}
                    className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                      isActiveFeed
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-[#0C121E] text-slate-200 border border-white/15 hover:border-amber-400/50'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{isActiveFeed ? 'Đang lấy Giá' : 'Dùng Nguồn Giá'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isVerifying}
                    onClick={() => onVerifyExchange(c.exchangeId)}
                    data-testid={`verify-exchange-${c.exchangeId}`}
                    className="py-1.5 px-2.5 rounded-lg bg-[#0C121E] border border-white/15 hover:border-sky-400/60 text-xs font-medium text-sky-300 flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Wifi className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{isVerifying ? 'Đang test...' : 'Kiểm tra API'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
