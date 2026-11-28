import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, RefreshCw, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { computeATR } from '../engine/indicators';
import {
  computeRealTimeVolatilityIndex,
  resolveVolatilitySlTpAdjustment,
  type RealTimeVolatilityIndexReport,
  type VolatilityIndexPoint,
  type VolatilityRegime,
} from '../engine/volatilityIndex';
import type { Candle, MarketVenue, TimeframeKey } from '../engine/types';

interface RealTimeVolatilityIndexPanelProps {
  venue: MarketVenue;
  timeframe: TimeframeKey;
  candles: Candle[];
  slAtrMult: number;
  effectiveMinRr: number;
  autoAdjustEnabled: boolean;
  onToggleAutoAdjust: (next: boolean) => void;
}

function getRegimeToneClasses(regime: VolatilityRegime): {
  text: string;
  stroke: string;
  dot: string;
} {
  if (regime === 'EXTREME_SPIKE') {
    return { text: 'text-rose-400', stroke: '#FB7185', dot: 'bg-rose-400' };
  }
  if (regime === 'ELEVATED') {
    return { text: 'text-amber-300', stroke: '#FBBF24', dot: 'bg-amber-400' };
  }
  if (regime === 'COMPRESSED') {
    return { text: 'text-sky-300', stroke: '#38BDF8', dot: 'bg-sky-400' };
  }
  return { text: 'text-emerald-400', stroke: '#34D399', dot: 'bg-emerald-400' };
}

function VolatilityChartTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: VolatilityIndexPoint }>;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;
  const tone = getRegimeToneClasses(pt.regime);

  return (
    <div className="bg-[#0B1220] border border-white/15 rounded-lg px-3 py-2 text-xs font-mono tabular-nums shadow-xl space-y-1">
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-300 font-semibold">{pt.label} UTC</span>
        <span className={`font-bold ${tone.text}`}>RVI {pt.rviScore}/100</span>
      </div>
      <div className="text-slate-200">
        BTC: <span className="font-semibold">${pt.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
      </div>
      <div className="text-sky-300">
        Biến động 1H: {pt.realizedVol1hPct.toFixed(2)}% ({pt.parkinsonVolBps.toFixed(1)} bps/p)
      </div>
      <div className="text-amber-300 text-[11px]">
        Hệ số SL Agent: ×{pt.slMultiplier.toFixed(2)}
      </div>
    </div>
  );
}

const REGIME_TIERS: Array<{
  id: VolatilityRegime;
  title: string;
  range: string;
  multLabel: string;
}> = [
  { id: 'COMPRESSED', title: 'Nén Thấp', range: 'RVI 0–29', multLabel: 'SL ×0.88 · TP ×0.94' },
  { id: 'NORMAL', title: 'Ổn định', range: 'RVI 30–61', multLabel: 'SL ×1.00 · TP ×1.00' },
  { id: 'ELEVATED', title: 'Mở rộng', range: 'RVI 62–81', multLabel: 'SL ×1.15 · TP ×1.18' },
  { id: 'EXTREME_SPIKE', title: 'Đột biến', range: 'RVI 82–100', multLabel: 'SL ×1.28 · TP ×1.25' },
];

export function RealTimeVolatilityIndexPanel({
  venue,
  timeframe,
  candles,
  slAtrMult,
  effectiveMinRr,
  autoAdjustEnabled,
  onToggleAutoAdjust,
}: RealTimeVolatilityIndexPanelProps) {
  const [loading, setLoading] = useState(false);
  const [serverReport, setServerReport] = useState<RealTimeVolatilityIndexReport | null>(null);

  const currentAtr14 = useMemo(
    () => (candles.length >= 16 ? computeATR(candles, 14) : undefined),
    [candles],
  );
  const latestPrice = candles[candles.length - 1]?.close;

  const fallbackReport = useMemo<RealTimeVolatilityIndexReport>(
    () =>
      computeRealTimeVolatilityIndex({
        fallbackCandles: candles,
        dataStatus: 'CANDLE_PROXY',
        sourceLabel: 'Chuỗi Nến Phiên',
        autoAdjustEnabled,
        slAtrMult,
        effectiveMinRr,
        currentAtr14,
        timeframe,
      }),
    [candles, autoAdjustEnabled, slAtrMult, effectiveMinRr, currentAtr14, timeframe],
  );

  const fetchVolatility = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/market/volatility-index?venue=${encodeURIComponent(venue)}${
            forceRefresh ? '&refresh=1' : ''
          }`,
        );
        if (!res.ok) return;
        const json = (await res.json()) as {
          ok?: boolean;
          report?: RealTimeVolatilityIndexReport;
        };
        if (json.ok && json.report) {
          setServerReport(json.report);
        }
      } catch {
        // Keep session candle proxy report cleanly when backend fetch fails
      } finally {
        setLoading(false);
      }
    },
    [venue],
  );

  useEffect(() => {
    void fetchVolatility(false);
  }, [fetchVolatility]);

  const baseReport = serverReport ?? fallbackReport;
  const activePrice =
    latestPrice && Number.isFinite(latestPrice) && latestPrice > 0
      ? latestPrice
      : baseReport.currentPrice;

  // Recompute exact SL/TP distance instantaneously against active config toggle, timeframe ATR & price
  const liveAdjustment = useMemo(
    () =>
      resolveVolatilitySlTpAdjustment({
        rviScore: baseReport.currentRviScore,
        slAtrMult,
        effectiveMinRr,
        currentAtr14,
        currentPrice: activePrice,
        enabled: autoAdjustEnabled,
      }),
    [
      baseReport.currentRviScore,
      slAtrMult,
      effectiveMinRr,
      currentAtr14,
      activePrice,
      autoAdjustEnabled,
    ],
  );

  const tone = getRegimeToneClasses(baseReport.regime);
  const isLiveKlines = baseReport.dataStatus === 'EXCHANGE_1M_KLINES';

  return (
    <section
      data-testid="volatility-index-panel"
      aria-labelledby="volatility-index-heading"
      className="bg-[#0C121E] border border-white/10 rounded-xl p-6 space-y-5"
    >
      {/* Header Row */}
      <div className="space-y-3 border-b border-white/8 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <h2
              id="volatility-index-heading"
              className="font-display text-base font-semibold text-slate-100"
            >
              Real-time Volatility Index (Biến động 1 Giờ &amp; Tự điều chỉnh SL/TP)
            </h2>
          </div>

          <div
            data-testid="vol-data-source"
            className="flex items-center gap-1.5 text-[11px] font-mono text-slate-300"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isLiveKlines ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
              aria-hidden="true"
            />
            <span>{baseReport.sourceLabel}</span>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <p className="text-xs text-slate-400 max-w-2xl">
            Đo lường biến động giá thực tế từng phút trong 60 phút gần nhất (Parkinson Range &amp; Log-Return) để các Agent tự động co giãn khoảng cách Stop Loss &amp; Take Profit theo nhịp thị trường.
          </p>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              data-testid="vol-auto-adjust-toggle"
              aria-pressed={autoAdjustEnabled}
              onClick={() => onToggleAutoAdjust(!autoAdjustEnabled)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                autoAdjustEnabled
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/22'
                  : 'bg-[#070B12] border-white/12 text-slate-300 hover:border-white/25'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {autoAdjustEnabled ? 'Tự động SL/TP: BẬT' : 'Tự động SL/TP: TẮT'}
              </span>
            </button>

            <button
              type="button"
              data-testid="vol-refresh-btn"
              disabled={loading}
              onClick={() => void fetchVolatility(true)}
              className="px-2.5 py-1.5 rounded-lg bg-[#070B12] hover:bg-slate-800 border border-white/12 text-xs font-medium text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-amber-400 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Làm mới</span>
            </button>
          </div>
        </div>
      </div>

      {/* KPI Telemetry Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
        <div className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 block">
            Chỉ số RVI Hiện tại (1H)
          </span>
          <div className="flex items-baseline gap-2">
            <span
              data-testid="vol-kpi-rvi"
              className={`text-xl font-bold ${tone.text}`}
            >
              {baseReport.currentRviScore}
            </span>
            <span className="text-[11px] text-slate-500">/ 100</span>
          </div>
          <span className={`font-sans text-[11px] block font-medium ${tone.text}`}>
            {baseReport.regimeLabel}
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 block">
            Biến động Thực tế 60 Phút
          </span>
          <div
            data-testid="vol-kpi-realized"
            className="text-xl font-bold text-slate-100"
          >
            {baseReport.realizedVol1hPct.toFixed(2)}%
          </div>
          <span className="text-[11px] text-slate-400 block">
            {baseReport.parkinsonVolBps.toFixed(1)} bps/p · Đỉnh {baseReport.peakRviScore}
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 block">
            Hệ số Co giãn SL / TP Agent
          </span>
          <div
            data-testid="vol-kpi-multipliers"
            className="text-sm xl:text-base font-bold text-sky-300 whitespace-nowrap"
          >
            SL ×{liveAdjustment.slMultiplier.toFixed(2)} · TP ×{liveAdjustment.tpMultiplier.toFixed(2)}
          </div>
          <span className="text-[11px] text-slate-400 block">
            ATR SL {liveAdjustment.baselineSlAtrMult}x → {liveAdjustment.effectiveSlAtrMult}x ({baseReport.expansionRatio.toFixed(2)}x xung)
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-[#070B12] border border-white/8 space-y-1">
          <span className="font-sans text-[11px] text-slate-400 block">
            Biên độ SL / TP2 Áp dụng ({timeframe})
          </span>
          <div
            data-testid="vol-kpi-distances"
            className="text-sm font-bold text-slate-100"
          >
            <span className="text-rose-400">
              -${liveAdjustment.effectiveSlUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </span>
            <span className="text-slate-500 mx-1">/</span>
            <span className="text-emerald-400">
              +${liveAdjustment.effectiveTp2Usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </span>
          </div>
          <span className="text-[11px] text-slate-400 block">
            -{liveAdjustment.effectiveSlPct.toFixed(2)}% SL · +{liveAdjustment.effectiveTp2Pct.toFixed(2)}% TP2
          </span>
        </div>
      </div>

      {/* 1-Hour Real-time Volatility Trajectory Chart */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
          <div className="flex flex-wrap items-center gap-4">
            <span className={tone.text}>— Quỹ đạo RVI 60 phút qua (0–100)</span>
            <span className="text-sky-300">--- Ngưỡng Nén (30)</span>
            <span className="text-amber-300">--- Mở rộng (62)</span>
            <span className="text-rose-400">--- Đột biến (82)</span>
          </div>
          <span className="tabular-nums text-slate-500">
            TB 1H: {baseReport.avgRviScore} · Thấp nhất: {baseReport.minRviScore}
          </span>
        </div>

        <div
          data-testid="volatility-index-chart-box"
          className="w-full h-56 min-w-0 bg-[#070B12] rounded-lg border border-white/8 pt-3 pr-2 pb-1 pl-1"
        >
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={190}>
            <AreaChart
              data={baseReport.series}
              margin={{ top: 8, right: 24, left: 0, bottom: 4 }}
            >
              <defs>
                <linearGradient id="rviAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={tone.stroke} stopOpacity={0.38} />
                  <stop offset="95%" stopColor={tone.stroke} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                stroke="rgba(148,163,184,0.10)"
                strokeDasharray="3 3"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{
                  fill: '#94A3B8',
                  fontSize: 10,
                  fontFamily: 'ui-monospace, monospace',
                }}
                axisLine={{ stroke: 'rgba(148,163,184,0.18)' }}
                tickLine={false}
                minTickGap={34}
              />
              <YAxis
                domain={[0, 100]}
                width={38}
                ticks={[0, 30, 62, 82, 100]}
                tick={{
                  fill: '#94A3B8',
                  fontSize: 10,
                  fontFamily: 'ui-monospace, monospace',
                }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<VolatilityChartTooltip />} />
              <ReferenceLine
                y={30}
                stroke="rgba(56,189,248,0.45)"
                strokeDasharray="4 4"
              />
              <ReferenceLine
                y={62}
                stroke="rgba(251,191,36,0.5)"
                strokeDasharray="4 4"
              />
              <ReferenceLine
                y={82}
                stroke="rgba(251,113,133,0.55)"
                strokeDasharray="4 4"
              />
              <Area
                type="monotone"
                dataKey="rviScore"
                stroke={tone.stroke}
                strokeWidth={2}
                fill="url(#rviAreaGrad)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 4-Tier Adaptive Rule Matrix & Council Rationale */}
      <div className="space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
          {REGIME_TIERS.map((tier) => {
            const active = baseReport.regime === tier.id;
            return (
              <div
                key={tier.id}
                className={`p-3 rounded-lg border transition-colors ${
                  active && autoAdjustEnabled
                    ? 'bg-amber-500/10 border-amber-400/50 text-slate-100'
                    : 'bg-[#070B12] border-white/8 text-slate-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span className={active && autoAdjustEnabled ? 'text-amber-300 font-semibold' : 'text-slate-300 font-medium'}>
                    {tier.title}
                  </span>
                  <span>{tier.range}</span>
                </div>
                <span className="font-mono text-[11px] block mt-1 tabular-nums text-slate-200">
                  {tier.multLabel}
                </span>
              </div>
            );
          })}
        </div>

        <div
          data-testid="vol-agent-note"
          className="p-3 rounded-lg bg-[#070B12] border border-white/8 flex items-start gap-2.5 text-xs text-slate-300"
        >
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{liveAdjustment.agentNote}</span>
        </div>
      </div>
    </section>
  );
}
