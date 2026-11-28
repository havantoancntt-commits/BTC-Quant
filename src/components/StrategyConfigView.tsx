import { Clock, Cpu, Gauge, Lock, OctagonAlert, RefreshCw, RotateCcw } from 'lucide-react';
import { getTimeframeMeta, TIMEFRAME_META } from '../engine/indicators';
import {
  DEFAULT_STRATEGY_CONFIG,
  normalizeAgentWeights,
  resolveEffectiveAutoStrategy,
  STRATEGY_PRESETS,
} from '../engine/multiAgentEngine';
import {
  clampRiskPerTradePct,
  computeRiskAppetiteProfile,
  RISK_APPETITE_MAX_PCT,
  RISK_APPETITE_MIN_PCT,
  RISK_APPETITE_PRESET_STOPS,
  RISK_APPETITE_STEP_PCT,
} from '../engine/riskAppetite';
import type {
  AutoEntryMode,
  AutoTradeProfile,
  Candle,
  ClosedTrade,
  ExchangeConnectorStatus,
  ExchangeId,
  ExchangeVerificationResult,
  ExecutionMode,
  ExecutionOrderRecord,
  HealthDependencyEntry,
  MarketVenue,
  PaperReconciliationReport,
  PipelineCycle,
  RiskAccountState,
  SetupGrade,
  StrategyConfig,
  TimeframeKey,
} from '../engine/types';
import { CorrelationMatrixPanel } from './CorrelationMatrixPanel';
import { ExchangeConnectivityHub } from './ExchangeConnectivityHub';
import { PnlDistributionHeatmapPanel } from './PnlDistributionHeatmapPanel';
import { RealTimeVolatilityIndexPanel } from './RealTimeVolatilityIndexPanel';
import { SignalCorrelationHeatmapPanel } from './SignalCorrelationHeatmapPanel';
import { SystemLatencyThroughputPanel } from './SystemLatencyThroughputPanel';

export interface CredentialsStatus {
  testnetSpotConfigured: boolean;
  testnetFuturesConfigured: boolean;
  liveTradingAllowedByEnv: boolean;
  liveCredentialsConfigured: boolean;
  geminiConfigured: boolean;
}

export interface SystemLogItem {
  id: number;
  level: 'INFO' | 'WARN' | 'ERROR' | 'SECURITY';
  category: string;
  message: string;
  createdAt: number;
}

interface StrategyConfigViewProps {
  config: StrategyConfig;
  onUpdateConfig: (next: StrategyConfig | ((prev: StrategyConfig) => StrategyConfig)) => void;
  accountState: RiskAccountState;
  credentials: CredentialsStatus | null;
  exchangeConnectors: ExchangeConnectorStatus[];
  consensusMedianPrice: number | null;
  maxDispersionBps: number | null;
  exchangesProbedAt: number | null;
  loadingExchanges: boolean;
  verifyingExchangeId: ExchangeId | null;
  lastExchangeVerification: ExchangeVerificationResult | null;
  onSelectExecutionMode: (mode: ExecutionMode) => void;
  onSelectExchangeFeed: (exchangeId: ExchangeId) => void;
  onRefreshAllExchanges: () => void;
  onVerifyExchange: (exchangeId: ExchangeId) => void;
  healthDependencies?: Record<string, HealthDependencyEntry> | null;
  reconciliation?: PaperReconciliationReport | null;
  schemaVersion?: number | null;
  systemLogs: SystemLogItem[];
  cycleHistory?: PipelineCycle[];
  orders?: ExecutionOrderRecord[];
  candles?: Candle[];
  liveTrades?: ClosedTrade[];
  onToggleEmergencyStop: () => void;
  onResetSession: () => void;
}

export function StrategyConfigView({
  config,
  onUpdateConfig,
  accountState,
  credentials,
  exchangeConnectors,
  consensusMedianPrice,
  maxDispersionBps,
  exchangesProbedAt,
  loadingExchanges,
  verifyingExchangeId,
  lastExchangeVerification,
  onSelectExecutionMode,
  onSelectExchangeFeed,
  onRefreshAllExchanges,
  onVerifyExchange,
  healthDependencies,
  reconciliation,
  schemaVersion,
  systemLogs,
  cycleHistory = [],
  orders = [],
  candles = [],
  liveTrades = [],
  onToggleEmergencyStop,
  onResetSession,
}: StrategyConfigViewProps) {
  const updateField = <K extends keyof StrategyConfig>(key: K, val: StrategyConfig[K]) => {
    onUpdateConfig((prev) => ({ ...prev, [key]: val }));
  };

  const updateWeight = (
    agent: keyof StrategyConfig['agentWeights'],
    val: number,
  ) => {
    onUpdateConfig((prev) => ({
      ...prev,
      agentWeights: {
        ...prev.agentWeights,
        [agent]: val,
      },
    }));
  };

  const normalizedShares = normalizeAgentWeights(config.agentWeights);
  const effectiveMaxLev = config.marketVenue === 'BINANCE_SPOT' ? 1 : config.maxLeverage;
  const currentTf: TimeframeKey = config.tradingTimeframe ?? '15m';
  const tfMeta = getTimeframeMeta(currentTf);
  const effectiveAuto = resolveEffectiveAutoStrategy(config);
  const riskAppetite = computeRiskAppetiteProfile({
    riskPerTradePct: config.riskPerTradePct,
    equity: accountState.equity > 0 ? accountState.equity : config.initialCapital,
    maxDailyLossPct: config.maxDailyLossPct,
    maxDrawdownPct: config.maxDrawdownPct,
  });

  const TIMEFRAME_GROUPS: Array<{
    groupLabel: string;
    subtitle: string;
    keys: TimeframeKey[];
  }> = [
    { groupLabel: 'Khung Phút', subtitle: 'Scalping & Intraday', keys: ['1m', '5m', '15m', '30m'] },
    { groupLabel: 'Khung Giờ', subtitle: 'Swing Ngắn – Trung hạn', keys: ['1h', '4h'] },
    { groupLabel: 'Khung Ngày', subtitle: 'Macro Position', keys: ['1d'] },
  ];

  const AUTO_PROFILES: Array<{
    id: AutoTradeProfile;
    name: string;
    detail: string;
  }> = [
    {
      id: 'TIMEFRAME_ADAPTIVE',
      name: 'Thích ứng Đa Khung',
      detail: 'Tự điều chỉnh R:R, SL ATR và ngưỡng điểm theo từng khung Phút/Giờ/Ngày.',
    },
    {
      id: 'SNIPER_HIGH_WINRATE',
      name: 'Sniper Tỷ lệ Thắng Cao',
      detail: 'Tăng +4đ đồng thuận, giữ TP thực tế hơn và siết bộ lọc nhiễu.',
    },
    {
      id: 'MOMENTUM_FOLLOW',
      name: 'Momentum Bứt phá',
      detail: 'Nới SL/Trailing ATR rộng hơn để giữ sóng lớn trên khung xu hướng.',
    },
  ];

  const AUTO_ENTRY_MODES: Array<{
    id: AutoEntryMode;
    name: string;
    detail: string;
  }> = [
    {
      id: 'ADAPTIVE_HYBRID',
      name: 'Lai Thông minh (Hybrid)',
      detail: 'Khớp Market tại vùng giá trị hoặc Squeeze; tự chuyển Pullback Maker Limit khi giá giãn.',
    },
    {
      id: 'PULLBACK_LIMIT',
      name: 'Săn Pullback Maker (0.02%)',
      detail: 'Luôn kê Limit tại EMA21/POC/FVG để hưởng phí Maker 0.02% và 0% trượt giá.',
    },
    {
      id: 'MARKET_IMMEDIATE',
      name: 'Khớp Market Ngay',
      detail: 'Thực thi tức thì bằng Market ngay khi Hội đồng đạt chuẩn đồng thuận.',
    },
  ];

  const AUTO_MIN_GRADES: Array<{
    id: SetupGrade;
    name: string;
    detail: string;
  }> = [
    { id: 'S+', name: 'Hạng S+ (≥86đ)', detail: 'Kèo tinh hoa hiếm' },
    { id: 'A', name: 'Hạng A (≥78đ)', detail: 'Kèo chất lượng cao' },
    { id: 'B', name: 'Hạng B (≥70đ)', detail: 'Chuẩn cân bằng Quỹ' },
  ];

  const activeEntryMode: AutoEntryMode = config.autoEntryMode ?? 'ADAPTIVE_HYBRID';
  const activeMinGrade: SetupGrade = config.autoMinSetupGrade ?? 'B';

  return (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <p className="text-xs font-medium text-amber-400 mb-1">
            Kiến trúc Thực thi, Bảo vệ Tài khoản &amp; Persistence SQLite
          </p>
          <h1 className="font-display text-2xl md:text-3xl font-bold text-slate-50">
            Cấu hình Chiến lược &amp; Sàn Giao dịch
          </h1>
          <p className="text-sm text-slate-400 mt-1.5">
            Tất cả thông số được kiểm tra, đồng bộ backend và lưu bền vững qua SQLite. API Keys chỉ tồn tại ở biến môi trường server.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onToggleEmergencyStop}
            data-testid="config-kill-switch-btn"
            className={`px-3.5 py-2 border text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              accountState.emergencyStopActive
                ? 'bg-rose-600 text-white border-rose-400'
                : 'bg-[#111827] text-rose-300 border-rose-500/35 hover:border-rose-400'
            }`}
          >
            <OctagonAlert className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{accountState.emergencyStopActive ? 'Gỡ Kill Switch' : 'Kill Switch'}</span>
          </button>
          <button
            type="button"
            onClick={onResetSession}
            className="px-3.5 py-2 bg-[#111827] hover:bg-slate-800 border border-white/12 text-xs font-medium text-slate-200 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>Reset Phiên</span>
          </button>
          <button
            type="button"
            onClick={() => onUpdateConfig(DEFAULT_STRATEGY_CONFIG)}
            className="px-3.5 py-2 bg-[#111827] hover:bg-slate-800 border border-white/12 text-xs font-medium text-slate-200 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>Chuẩn Quỹ</span>
          </button>
        </div>
      </div>

      {/* Institutional Presets Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {STRATEGY_PRESETS.map((preset) => {
          const isMatched =
            config.riskPerTradePct === preset.config.riskPerTradePct &&
            config.minConsensusScore === preset.config.minConsensusScore &&
            config.maxLeverage === preset.config.maxLeverage;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onUpdateConfig((prev) => ({ ...prev, ...preset.config }))}
              className={`text-left px-4 py-3 rounded-xl border transition-colors cursor-pointer ${
                isMatched
                  ? 'bg-amber-500/12 border-amber-400/60'
                  : 'bg-[#0C121E] border-white/10 hover:border-white/25'
              }`}
            >
              <span className="text-sm font-semibold text-slate-100 block">{preset.name}</span>
              <span className="text-xs text-slate-400 font-mono tabular-nums mt-0.5 block">
                {preset.subtitle}
              </span>
            </button>
          );
        })}
      </div>

      {/* Flagship Multi-Exchange API & Live vs Paper Switcher */}
      <ExchangeConnectivityHub
        executionMode={config.executionMode}
        activeExchangeId={config.exchangeId ?? 'binance'}
        connectors={exchangeConnectors}
        consensusMedianPrice={consensusMedianPrice}
        maxDispersionBps={maxDispersionBps}
        probedAt={exchangesProbedAt}
        loadingQuotes={loadingExchanges}
        verifyingExchangeId={verifyingExchangeId}
        lastVerification={lastExchangeVerification}
        liveTradingAllowedByEnv={Boolean(credentials?.liveTradingAllowedByEnv)}
        onSelectExecutionMode={onSelectExecutionMode}
        onSelectExchangeFeed={onSelectExchangeFeed}
        onRefreshAllQuotes={onRefreshAllExchanges}
        onVerifyExchange={onVerifyExchange}
      />

      {/* Timeframe (Phút / Giờ / Ngày) & Agent Auto-Trading Controls */}
      <div
        data-testid="timeframe-autobot-panel"
        className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-400" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              Khung Thời Gian Giao Dịch (Phút · Giờ · Ngày) &amp; Tự Động Hóa Agent
            </h2>
          </div>
          <span
            data-testid="active-tf-summary"
            className="text-xs font-mono text-amber-300 tabular-nums"
          >
            {tfMeta.shortLabel} ({tfMeta.groupLabel}) · {tfMeta.recommendedStyle}
          </span>
        </div>

        {/* Grouped Timeframe Selector */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {TIMEFRAME_GROUPS.map((grp) => (
            <div
              key={grp.groupLabel}
              className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 space-y-2.5"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">{grp.groupLabel}</span>
                <span className="text-[11px] text-slate-400">{grp.subtitle}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-2 gap-2">
                {grp.keys.map((tfKey) => {
                  const meta = TIMEFRAME_META[tfKey];
                  const active = currentTf === tfKey;
                  return (
                    <button
                      key={tfKey}
                      type="button"
                      data-testid={`cfg-tf-${tfKey}`}
                      aria-pressed={active}
                      onClick={() => updateField('tradingTimeframe', tfKey)}
                      className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-semibold'
                          : 'bg-[#0C121E] text-slate-200 border-white/10 hover:border-amber-400/50'
                      }`}
                    >
                      <span className="font-mono text-xs font-bold block">{meta.key}</span>
                      <span
                        className={`text-[10px] block ${
                          active ? 'text-slate-900' : 'text-slate-400'
                        }`}
                      >
                        {meta.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Auto-Trade Profile */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <Cpu className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>Hồ sơ Chiến lược Auto-Bot (8-Agent Execution Profile)</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {AUTO_PROFILES.map((prof) => {
              const selected = (config.autoTradeProfile ?? 'TIMEFRAME_ADAPTIVE') === prof.id;
              return (
                <button
                  key={prof.id}
                  type="button"
                  data-testid={`cfg-profile-${prof.id}`}
                  aria-pressed={selected}
                  onClick={() => updateField('autoTradeProfile', prof.id)}
                  className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-sky-500/12 border-sky-400/60 text-slate-100'
                      : 'bg-[#070B12] border-white/10 text-slate-300 hover:border-white/25'
                  }`}
                >
                  <span className="text-xs font-semibold block">{prof.name}</span>
                  <span className="text-[11px] text-slate-400 mt-1 block leading-snug">
                    {prof.detail}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Auto-Entry Execution Architecture & Setup Grade Gate */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
          <div className="lg:col-span-8 space-y-2">
            <span className="text-xs font-medium text-slate-300 block">
              Cơ chế Vào lệnh Tự động (Smart Order Routing)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {AUTO_ENTRY_MODES.map((m) => {
                const selected = activeEntryMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    data-testid={`cfg-entry-mode-${m.id}`}
                    aria-pressed={selected}
                    onClick={() => updateField('autoEntryMode', m.id)}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-emerald-500/12 border-emerald-400/60 text-slate-100'
                        : 'bg-[#070B12] border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <span className="text-xs font-semibold block">{m.name}</span>
                    <span className="text-[11px] text-slate-400 mt-1 block leading-snug">
                      {m.detail}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-4 space-y-2">
            <span className="text-xs font-medium text-slate-300 block">
              Ngưỡng Hạng Kèo Tối thiểu (Auto Gate)
            </span>
            <div className="grid grid-cols-3 lg:grid-cols-1 gap-2">
              {AUTO_MIN_GRADES.map((g) => {
                const selected = activeMinGrade === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    data-testid={`cfg-min-grade-${g.id}`}
                    aria-pressed={selected}
                    onClick={() => updateField('autoMinSetupGrade', g.id)}
                    className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer flex flex-col lg:flex-row lg:items-center lg:justify-between gap-0.5 ${
                      selected
                        ? 'bg-amber-500/15 border-amber-400/60 text-amber-200'
                        : 'bg-[#070B12] border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <span className="text-xs font-mono font-semibold">{g.name}</span>
                    <span className="text-[10px] text-slate-400">{g.detail}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Auto-Trading Frequency & Cooldown Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1">
          <div>
            <label
              htmlFor="cfg-auto-cooldown"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Giãn cách Giữa 2 Lệnh Auto (Auto Cooldown)</span>
              <span className="font-mono tabular-nums text-amber-400">
                {config.autoCooldownMinutes ?? 5} phút
              </span>
            </label>
            <input
              id="cfg-auto-cooldown"
              type="range"
              min={0}
              max={120}
              step={1}
              value={config.autoCooldownMinutes ?? 5}
              onChange={(e) => updateField('autoCooldownMinutes', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-max-daily-auto"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Giới hạn Lệnh Auto / Ngày (UTC)</span>
              <span className="font-mono tabular-nums text-amber-400">
                {accountState.autoTradesToday ?? 0} / {config.maxDailyAutoTrades ?? 8} lệnh
              </span>
            </label>
            <input
              id="cfg-max-daily-auto"
              type="range"
              min={1}
              max={30}
              step={1}
              value={config.maxDailyAutoTrades ?? 8}
              onChange={(e) => updateField('maxDailyAutoTrades', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>
        </div>

        {/* Live Adapted Threshold Readout */}
        <div
          data-testid="effective-auto-readout"
          className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono tabular-nums"
        >
          <div>
            <span className="font-sans text-[11px] text-slate-400 block">Ngưỡng Hiệu dụng</span>
            <span className="text-amber-300 font-semibold">{effectiveAuto.effectiveMinConsensus}/100</span>
          </div>
          <div>
            <span className="font-sans text-[11px] text-slate-400 block">Biên R:R Hiệu dụng</span>
            <span className="text-emerald-400 font-semibold">1 : {effectiveAuto.effectiveMinRr}</span>
          </div>
          <div>
            <span className="font-sans text-[11px] text-slate-400 block">Hệ số SL / Trail</span>
            <span className="text-sky-300 font-semibold">
              {effectiveAuto.slAtrMult}x / {effectiveAuto.trailingAtrMult}x ATR
            </span>
          </div>
          <div>
            <span className="font-sans text-[11px] text-slate-400 block">Trần Biến động ATR</span>
            <span className="text-slate-200 font-semibold">≤ {effectiveAuto.maxAtrPct}%</span>
          </div>
          <div>
            <span className="font-sans text-[11px] text-slate-400 block">Vào lệnh &amp; Hạng</span>
            <span className="text-emerald-300 font-semibold">
              {activeEntryMode === 'PULLBACK_LIMIT'
                ? 'Pullback LMT'
                : activeEntryMode === 'MARKET_IMMEDIATE'
                  ? 'Market Ngay'
                  : 'Hybrid Smart'}{' '}
              · ≥{activeMinGrade}
            </span>
          </div>
          <div>
            <span className="font-sans text-[11px] text-slate-400 block">Chế độ Auto-Bot</span>
            <span className={config.autoExecute ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
              {config.autoExecute ? 'ĐANG BẬT' : 'ĐANG TẮT'}
            </span>
          </div>
        </div>
      </div>

      {/* Venue & Execution Mode */}
      <div className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Nguồn Dữ liệu Sàn (Spot / Futures) &amp; Chế độ Khớp lệnh
          </h2>
          <span className="text-xs font-mono text-slate-400">
            Đòn bẩy hiệu dụng: {effectiveMaxLev}x (
            {config.marketVenue === 'BINANCE_SPOT'
              ? 'Spot khóa 1x'
              : (config.dynamicLeverageEnabled ?? true)
                ? 'USDⓈ-M Tự thích ứng ≤ trần'
                : 'USDⓈ-M Cố định'}
            )
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div>
            <label htmlFor="cfg-venue" className="text-xs font-medium text-slate-300 block mb-2">
              Thị trường Dữ liệu (Tách biệt Spot/Futures)
            </label>
            <select
              id="cfg-venue"
              data-testid="config-venue-select"
              value={config.marketVenue}
              onChange={(e) => updateField('marketVenue', e.target.value as MarketVenue)}
              className="w-full bg-[#070B12] border border-white/12 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              <option value="BINANCE_SPOT">BINANCE_SPOT (Không Funding / 1x)</option>
              <option value="BINANCE_FUTURES">BINANCE_FUTURES (Mark/Index/OI/Funding)</option>
            </select>
          </div>

          <div>
            <label htmlFor="cfg-exec-mode" className="text-xs font-medium text-slate-300 block mb-2">
              Tầng Thực thi Lệnh (Staged Execution)
            </label>
            <select
              id="cfg-exec-mode"
              data-testid="config-exec-mode-select"
              value={config.executionMode}
              onChange={(e) => onSelectExecutionMode(e.target.value as ExecutionMode)}
              className="w-full bg-[#070B12] border border-white/12 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              <option value="SIMULATION">SIMULATION (Mô phỏng cục bộ)</option>
              <option value="PAPER">PAPER (Giá sàn thực · Sổ lệnh giả lập)</option>
              <option value="TESTNET">TESTNET (Binance Testnet API đã ký HMAC)</option>
              <option value="LIVE">
                LIVE (Khóa an toàn mặc định {credentials?.liveTradingAllowedByEnv ? '· Đã mở Env' : '· Disabled'})
              </option>
            </select>
          </div>

          <div>
            <label htmlFor="cfg-sizing" className="text-xs font-medium text-slate-300 block mb-2">
              Phương pháp Tính Cỡ Lệnh (Position Sizing)
            </label>
            <select
              id="cfg-sizing"
              data-testid="config-sizing-select"
              value={config.sizingMethod}
              onChange={(e) =>
                updateField('sizingMethod', e.target.value as StrategyConfig['sizingMethod'])
              }
              className="w-full bg-[#070B12] border border-white/12 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              <option value="ADAPTIVE_QUANT">ADAPTIVE_QUANT (Vol + ER + DD Throttle)</option>
              <option value="FIXED_FRACTIONAL">FIXED_FRACTIONAL (Chuẩn bảo toàn vốn)</option>
              <option value="HALF_KELLY">HALF_KELLY (Có trần cap Risk %)</option>
            </select>
          </div>
        </div>

        <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer select-none p-3 rounded-lg bg-[#070B12] border border-white/8">
          <input
            type="checkbox"
            data-testid="cfg-dynamic-lev-toggle"
            checked={config.dynamicLeverageEnabled !== false}
            onChange={(e) => updateField('dynamicLeverageEnabled', e.target.checked)}
            className="mt-0.5 rounded border-white/20 bg-[#070B12] text-amber-500 accent-amber-500"
          />
          <span>
            <strong className="text-slate-100 block">
              Đòn bẩy Động Thông minh theo Stop-Loss &amp; Chế độ Thị trường (Dynamic Isolated Leverage)
            </strong>
            <span className="text-[11px] text-slate-400 block mt-0.5">
              Trên Futures, tự động phân tầng đòn bẩy theo bước 0.5x sao cho giá thanh lý luôn cách xa Stop-Loss ít nhất 2.2x khoảng dừng lỗ và tự hạ trần đòn bẩy khi thị trường nén/đảo chiều. Spot luôn giữ 1x.
            </span>
          </span>
        </label>

        {/* Credentials Status Read-Only Telemetry (Zero Secret Exposure) */}
        <div className="p-3 rounded-lg bg-[#070B12] border border-white/8 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono">
          <span className="flex items-center gap-1.5 text-slate-400">
            <Lock className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>Trạng thái ENV Backend (Không lộ khóa ra Frontend):</span>
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <span className={credentials?.testnetSpotConfigured ? 'text-emerald-400' : 'text-slate-500'}>
              Testnet Spot: {credentials?.testnetSpotConfigured ? 'READY' : 'UNCONFIGURED'}
            </span>
            <span className={credentials?.testnetFuturesConfigured ? 'text-emerald-400' : 'text-slate-500'}>
              Testnet Futures: {credentials?.testnetFuturesConfigured ? 'READY' : 'UNCONFIGURED'}
            </span>
            <span className={credentials?.geminiConfigured ? 'text-emerald-400' : 'text-slate-500'}>
              Gemini AI: {credentials?.geminiConfigured ? 'READY' : 'OPTIONAL/OFF'}
            </span>
            <span className={credentials?.liveTradingAllowedByEnv ? 'text-amber-400' : 'text-rose-400'}>
              LIVE GATE: {credentials?.liveTradingAllowedByEnv ? 'LIVE_ENV_ENABLED' : 'LIVE_LOCKED'}
            </span>
            {typeof schemaVersion === 'number' && (
              <span className="text-sky-400">SQLite v{schemaVersion}</span>
            )}
          </div>
        </div>
      </div>

      {/* Capital & Institutional Risk Controls */}
      <div className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Quản trị Vốn &amp; Circuit Breakers Risk Guardian
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            Sizing: {config.sizingMethod} · Trần Đòn bẩy: {effectiveMaxLev}x
          </span>
        </div>

        {/* Dynamic Risk Appetite Slider Controlling riskPerTradePct System-Wide */}
        <div
          data-testid="risk-appetite-panel"
          className="p-4 sm:p-5 rounded-lg bg-[#070B12] border border-white/10 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <label
                htmlFor="cfg-risk-pct"
                className="flex items-center gap-2 text-sm font-semibold text-slate-100"
              >
                <Gauge className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                <span>Risk Appetite · Khẩu vị Rủi ro Hệ thống</span>
              </label>
              <p className="text-xs text-slate-400">
                {riskAppetite.tierDescription}
              </p>
            </div>

            <div className="flex items-baseline gap-3 shrink-0 font-mono tabular-nums">
              <span
                data-testid="risk-appetite-tier"
                className={`text-xs font-sans font-semibold ${
                  riskAppetite.tier === 'CONSERVATIVE'
                    ? 'text-sky-300'
                    : riskAppetite.tier === 'BALANCED'
                      ? 'text-emerald-300'
                      : riskAppetite.tier === 'GROWTH'
                        ? 'text-amber-300'
                        : 'text-rose-300'
                }`}
              >
                {riskAppetite.tierLabel}
              </span>
              <span
                data-testid="risk-appetite-value"
                className="text-lg font-bold text-amber-400"
              >
                {riskAppetite.riskPerTradePct.toFixed(2)}%
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="relative flex items-center">
              <input
                id="cfg-risk-pct"
                data-testid="risk-appetite-slider"
                aria-label="Risk Appetite"
                type="range"
                min={RISK_APPETITE_MIN_PCT}
                max={RISK_APPETITE_MAX_PCT}
                step={RISK_APPETITE_STEP_PCT}
                value={riskAppetite.riskPerTradePct}
                onChange={(e) =>
                  updateField('riskPerTradePct', clampRiskPerTradePct(Number(e.target.value)))
                }
                className={`w-full cursor-pointer ${
                  riskAppetite.tier === 'CONSERVATIVE'
                    ? 'accent-sky-400'
                    : riskAppetite.tier === 'BALANCED'
                      ? 'accent-emerald-400'
                      : riskAppetite.tier === 'GROWTH'
                        ? 'accent-amber-400'
                        : 'accent-rose-500'
                }`}
              />
            </div>

            <div className="h-1.5 w-full rounded-full bg-slate-800/90 overflow-hidden">
              <div
                className={`h-full transition-all duration-150 ${
                  riskAppetite.tier === 'CONSERVATIVE'
                    ? 'bg-sky-400'
                    : riskAppetite.tier === 'BALANCED'
                      ? 'bg-emerald-400'
                      : riskAppetite.tier === 'GROWTH'
                        ? 'bg-amber-400'
                        : 'bg-rose-500'
                }`}
                style={{ width: `${riskAppetite.intensityPct}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
              <span>0.25% (Tối thiểu)</span>
              <span>Cường độ: {riskAppetite.intensityPct}/100</span>
              <span>3.00% (Trần Quỹ)</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {RISK_APPETITE_PRESET_STOPS.map((stop) => {
              const isSelected =
                Math.abs(riskAppetite.riskPerTradePct - stop.riskPerTradePct) < 0.01;
              return (
                <button
                  key={stop.id}
                  type="button"
                  data-testid={`risk-appetite-stop-${stop.id.toLowerCase()}`}
                  aria-pressed={isSelected}
                  onClick={() => updateField('riskPerTradePct', stop.riskPerTradePct)}
                  className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isSelected
                      ? 'bg-amber-500 text-slate-950 border-amber-400 font-semibold'
                      : 'bg-[#0C121E] text-slate-300 border-white/10 hover:border-white/25 hover:text-white'
                  }`}
                >
                  {stop.label} ({stop.riskPerTradePct}%)
                </button>
              );
            })}
          </div>

          <div
            data-testid="risk-appetite-impact"
            className="pt-3 border-t border-white/8 grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono tabular-nums"
          >
            <div>
              <span className="font-sans text-[11px] text-slate-400 block">Rủi ro Chuẩn / Lệnh</span>
              <span className="text-slate-100 font-semibold">
                ${riskAppetite.riskUsdPerTrade.toLocaleString('en-US', { maximumFractionDigits: 0 })}
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-400 block">Hệ số Quy mô Cỡ lệnh</span>
              <span className="text-amber-300 font-semibold">
                {riskAppetite.scaleMultiplier.toFixed(2)}x (vs 1.25%)
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-400 block">
                Ngân sách Cắt mạch Ngày
              </span>
              <span className="text-sky-300 font-semibold">
                ~{riskAppetite.dailyStopBudgetTrades} lệnh -1R
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-400 block">
                Đệm MaxDD (-{config.maxDrawdownPct}%)
              </span>
              <span className="text-emerald-300 font-semibold">
                ~{riskAppetite.maxDdStopBudgetTrades} lệnh -1R
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div>
            <label
              htmlFor="cfg-capital"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Vốn Khởi tạo (USD)</span>
              <span className="font-mono tabular-nums text-amber-400">
                ${config.initialCapital.toLocaleString('en-US')}
              </span>
            </label>
            <input
              id="cfg-capital"
              type="number"
              min={1000}
              max={10000000}
              step={5000}
              value={config.initialCapital}
              onChange={(e) =>
                updateField('initialCapital', Math.max(1000, Number(e.target.value) || 10000))
              }
              className="w-full bg-[#070B12] border border-white/12 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-400"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-leverage"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Đòn bẩy Trần (Futures)</span>
              <span className="font-mono tabular-nums text-amber-400">
                {config.maxLeverage}x
              </span>
            </label>
            <input
              id="cfg-leverage"
              type="range"
              min={1}
              max={5}
              step={0.5}
              value={config.maxLeverage}
              onChange={(e) => updateField('maxLeverage', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-consensus"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Ngưỡng Đồng thuận</span>
              <span className="font-mono tabular-nums text-amber-400">
                {config.minConsensusScore}/100
              </span>
            </label>
            <input
              id="cfg-consensus"
              type="range"
              min={58}
              max={88}
              step={2}
              value={config.minConsensusScore}
              onChange={(e) => updateField('minConsensusScore', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-min-rr"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Tỷ lệ R:R Tối thiểu</span>
              <span className="font-mono tabular-nums text-amber-400">
                1 : {config.minRewardRisk}
              </span>
            </label>
            <input
              id="cfg-min-rr"
              type="range"
              min={1.6}
              max={3.5}
              step={0.1}
              value={config.minRewardRisk}
              onChange={(e) => updateField('minRewardRisk', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-daily-loss"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Giới hạn Lỗ Ngày / MaxDD</span>
              <span className="font-mono tabular-nums text-rose-400">
                -{config.maxDailyLossPct}% / -{config.maxDrawdownPct}%
              </span>
            </label>
            <input
              id="cfg-daily-loss"
              type="range"
              min={1}
              max={10}
              step={0.5}
              value={config.maxDailyLossPct}
              onChange={(e) => updateField('maxDailyLossPct', Number(e.target.value))}
              className="w-full accent-rose-500 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-max-dd"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Ngắt Mạch Max Drawdown</span>
              <span className="font-mono tabular-nums text-rose-400">
                -{config.maxDrawdownPct}%
              </span>
            </label>
            <input
              id="cfg-max-dd"
              type="range"
              min={4}
              max={25}
              step={1}
              value={config.maxDrawdownPct}
              onChange={(e) => updateField('maxDrawdownPct', Number(e.target.value))}
              className="w-full accent-rose-500 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-consec-loss"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Chuỗi Thua Cooldown ({config.cooldownMinutesAfterLoss}p)</span>
              <span className="font-mono tabular-nums text-amber-400">
                {config.maxConsecutiveLosses} lệnh
              </span>
            </label>
            <input
              id="cfg-consec-loss"
              type="range"
              min={2}
              max={6}
              step={1}
              value={config.maxConsecutiveLosses}
              onChange={(e) => updateField('maxConsecutiveLosses', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-spread"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Spread Trần (bps)</span>
              <span className="font-mono tabular-nums text-slate-200">
                {config.maxSpreadBps} bps
              </span>
            </label>
            <input
              id="cfg-spread"
              type="range"
              min={5}
              max={50}
              step={1}
              value={config.maxSpreadBps}
              onChange={(e) => updateField('maxSpreadBps', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>
        </div>

        {/* Protection Toggles */}
        <div className="pt-4 border-t border-white/8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={config.autoExecute}
              onChange={(e) => updateField('autoExecute', e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <span>
              <strong className="block font-medium">Tự động Khớp lệnh (Auto-Bot)</strong>
              <span className="text-slate-400">Cho phép Agent tự vào lệnh trên khung {tfMeta.shortLabel} khi đạt chuẩn.</span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={config.useBreakEvenAfterTp1}
              onChange={(e) => updateField('useBreakEvenAfterTp1', e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <span>
              <strong className="block font-medium">Dời SL Hòa vốn sau TP1</strong>
              <span className="text-slate-400">Chốt 50% tại TP1 và kéo Stop về Entry.</span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              data-testid="cfg-trailing-toggle"
              checked={config.enableTrailingStopAfterTp1 !== false}
              onChange={(e) => updateField('enableTrailingStopAfterTp1', e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <span>
              <strong className="block font-medium">Trailing Stop ATR sau TP1</strong>
              <span className="text-slate-400">Khóa lãi tiếp tục theo {effectiveAuto.trailingAtrMult}x ATR khi giá đi đúng hướng.</span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={config.vetoChoppyMarket}
              onChange={(e) => updateField('vetoChoppyMarket', e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <span>
              <strong className="block font-medium">VETO Vùng Sideway Nhiễu</strong>
              <span className="text-slate-400">Cấm mở lệnh khi ADX và độ nén kém.</span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={config.requireClosedCandle}
              onChange={(e) => updateField('requireClosedCandle', e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <span>
              <strong className="block font-medium">Chờ Nến Đóng Cửa</strong>
              <span className="text-slate-400">Không mở lệnh mới trên nến {tfMeta.shortLabel} chưa đóng.</span>
            </span>
          </label>
        </div>
      </div>

      {/* Real-time 1H Volatility Index & Agent SL/TP Adaptive Chart */}
      <RealTimeVolatilityIndexPanel
        venue={config.marketVenue}
        timeframe={currentTf}
        candles={candles}
        slAtrMult={effectiveAuto.slAtrMult}
        effectiveMinRr={effectiveAuto.effectiveMinRr}
        autoAdjustEnabled={config.autoAdjustSlTpByVolatility !== false}
        onToggleAutoAdjust={(next) => updateField('autoAdjustSlTpByVolatility', next)}
      />

      {/* PnL Distribution Heatmap across Market Volatility Levels x Timeframes */}
      <PnlDistributionHeatmapPanel
        config={config}
        candles={candles}
        liveTrades={liveTrades}
        onSelectTimeframe={(tf) => updateField('tradingTimeframe', tf)}
      />

      {/* Agent Weight Matrix */}
      <div className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Trọng số Biểu quyết của 5 Chuyên gia Phân tích
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            Chuẩn hóa: {normalizedShares.macro_scout}% / {normalizedShares.quant_analyst}% /{' '}
            {normalizedShares.orderflow_radar}% / {normalizedShares.liquidity_hunter}% /{' '}
            {normalizedShares.regime_sentinel}%
          </span>
        </div>

        <div className="h-2 w-full rounded-full overflow-hidden flex bg-slate-800">
          <div
            className="bg-sky-400 h-full transition-all"
            style={{ width: `${normalizedShares.macro_scout}%` }}
          />
          <div
            className="bg-indigo-400 h-full transition-all"
            style={{ width: `${normalizedShares.quant_analyst}%` }}
          />
          <div
            className="bg-teal-400 h-full transition-all"
            style={{ width: `${normalizedShares.orderflow_radar}%` }}
          />
          <div
            className="bg-cyan-400 h-full transition-all"
            style={{ width: `${normalizedShares.liquidity_hunter}%` }}
          />
          <div
            className="bg-purple-400 h-full transition-all"
            style={{ width: `${normalizedShares.regime_sentinel}%` }}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-5">
          <div>
            <label
              htmlFor="w-macro"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Trinh sát Vĩ mô</span>
              <span className="font-mono tabular-nums text-sky-400">
                {(config.agentWeights.macro_scout * 100).toFixed(0)}%
              </span>
            </label>
            <input
              id="w-macro"
              type="range"
              min={0.05}
              max={0.6}
              step={0.05}
              value={config.agentWeights.macro_scout}
              onChange={(e) => updateWeight('macro_scout', Number(e.target.value))}
              className="w-full accent-sky-400 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="w-quant"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Định lượng</span>
              <span className="font-mono tabular-nums text-indigo-400">
                {(config.agentWeights.quant_analyst * 100).toFixed(0)}%
              </span>
            </label>
            <input
              id="w-quant"
              type="range"
              min={0.1}
              max={0.7}
              step={0.05}
              value={config.agentWeights.quant_analyst}
              onChange={(e) => updateWeight('quant_analyst', Number(e.target.value))}
              className="w-full accent-indigo-400 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="w-orderflow"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Radar Sổ lệnh</span>
              <span className="font-mono tabular-nums text-teal-400">
                {(config.agentWeights.orderflow_radar * 100).toFixed(0)}%
              </span>
            </label>
            <input
              id="w-orderflow"
              type="range"
              min={0.05}
              max={0.6}
              step={0.05}
              value={config.agentWeights.orderflow_radar}
              onChange={(e) => updateWeight('orderflow_radar', Number(e.target.value))}
              className="w-full accent-teal-400 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="w-liquidity"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Săn Thanh khoản</span>
              <span className="font-mono tabular-nums text-cyan-400">
                {((config.agentWeights.liquidity_hunter ?? 0.15) * 100).toFixed(0)}%
              </span>
            </label>
            <input
              id="w-liquidity"
              type="range"
              min={0.05}
              max={0.5}
              step={0.05}
              value={config.agentWeights.liquidity_hunter ?? 0.15}
              onChange={(e) => updateWeight('liquidity_hunter', Number(e.target.value))}
              className="w-full accent-cyan-400 cursor-pointer"
            />
          </div>

          <div>
            <label
              htmlFor="w-regime"
              className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2"
            >
              <span>Giám sát Chế độ</span>
              <span className="font-mono tabular-nums text-purple-400">
                {((config.agentWeights.regime_sentinel ?? 0.15) * 100).toFixed(0)}%
              </span>
            </label>
            <input
              id="w-regime"
              type="range"
              min={0.05}
              max={0.5}
              step={0.05}
              value={config.agentWeights.regime_sentinel ?? 0.15}
              onChange={(e) => updateWeight('regime_sentinel', Number(e.target.value))}
              className="w-full accent-purple-400 cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* Cross-Pair Market Correlation Matrix */}
      <CorrelationMatrixPanel
        activeTimeframe={currentTf}
        candles={candles}
      />

      {/* Technical Indicator Signal Correlation Heatmap (Multi-Collinearity / VIF) */}
      <SignalCorrelationHeatmapPanel
        candles={candles}
        activeTimeframe={currentTf}
      />

      {/* System Latency & Multi-Agent Throughput Telemetry */}
      <SystemLatencyThroughputPanel
        cycleHistory={cycleHistory}
        orders={orders}
      />

      {/* Dependency Health Matrix (/api/health) */}
      {healthDependencies && (
        <div
          data-testid="dependency-health-matrix"
          className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Ma trận Sức khỏe Hệ thống &amp; Phụ thuộc (/api/health)
            </h2>
            {reconciliation && (
              <span
                className={`text-xs font-mono tabular-nums ${
                  reconciliation.consistent && reconciliation.status !== 'DEGRADED'
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                Ledger Reconciliation: {reconciliation.status ?? (reconciliation.consistent ? 'CONSISTENT' : 'DEGRADED')} ($
                {reconciliation.availableBalanceUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} khả dụng)
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            {Object.entries(healthDependencies).map(([key, entry]) => (
              <div
                key={key}
                className="p-3 rounded-lg bg-[#070B12] border border-white/8 space-y-1"
              >
                <div className="flex items-center justify-between gap-2 font-mono">
                  <span className="text-slate-300 truncate">{key}</span>
                  <span
                    className={`font-semibold shrink-0 ${
                      entry.status === 'HEALTHY'
                        ? 'text-emerald-400'
                        : entry.status === 'DOWN'
                          ? 'text-rose-400'
                          : entry.status === 'DEGRADED'
                            ? 'text-amber-400'
                            : 'text-slate-400'
                    }`}
                  >
                    {entry.status}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">{entry.detail}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Risk Account State & Persisted Audit Logs */}
      <div className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Trạng thái Tài khoản Rủi ro &amp; Nhật ký Hệ thống (SQLite)
          </h2>
          <span className="font-mono text-xs tabular-nums text-slate-400">
            Daily PnL: {accountState.dailyPnlUsd >= 0 ? '+' : ''}${accountState.dailyPnlUsd.toFixed(2)} ·
            Weekly PnL: {accountState.weeklyPnlUsd >= 0 ? '+' : ''}${accountState.weeklyPnlUsd.toFixed(2)} ·
            Chuỗi thua: {accountState.consecutiveLosses}
          </span>
        </div>

        <div className="divide-y divide-white/8 text-xs font-mono max-h-56 overflow-y-auto">
          {systemLogs.length === 0 ? (
            <p className="text-slate-400 py-3 font-sans">Chưa có bản ghi kiểm toán hệ thống.</p>
          ) : (
            systemLogs.slice(0, 15).map((log) => (
              <div key={log.id} className="py-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={
                      log.level === 'SECURITY' || log.level === 'ERROR'
                        ? 'text-rose-400 font-semibold'
                        : log.level === 'WARN'
                          ? 'text-amber-400 font-semibold'
                          : 'text-sky-400'
                    }
                  >
                    [{log.level}]
                  </span>
                  <span className="text-slate-400">{log.category}</span>
                  <span className="text-slate-200 truncate font-sans">{log.message}</span>
                </div>
                <span className="text-slate-500 whitespace-nowrap tabular-nums">
                  {new Date(log.createdAt).toLocaleTimeString('vi-VN')}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
