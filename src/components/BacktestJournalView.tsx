import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { AlertTriangle, Database, Download, TrendingUp, Upload } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatTradesAsCsv } from '../engine/multiAgentEngine';
import { generateRealisticBTCSeries } from '../engine/indicators';
import {
  runMonteCarloStressTest,
  type MonteCarloFanPoint,
} from '../engine/monteCarloEngine';
import {
  parseHistoricalCsv,
  runHistoricalBacktest,
  runSimulationBacktest,
} from '../engine/backtestEngine';
import type {
  BacktestReport,
  Candle,
  ClosedTrade,
  Position,
  StrategyConfig,
  TimeframeKey,
} from '../engine/types';
import { StrategyPerformanceHeatmapPanel } from './StrategyPerformanceHeatmapPanel';
import { WalkForwardCalibratorPanel } from './WalkForwardCalibratorPanel';

interface BacktestJournalViewProps {
  config: StrategyConfig;
  liveTrades: ClosedTrade[];
  equityHistory?: number[];
  currentEquity?: number;
  activePosition?: Position | null;
  initialBacktest?: BacktestReport;
  onApplyCalibratedConfig?: (patch: Partial<StrategyConfig>) => void;
}

interface LiveEquityChartPoint {
  idx: number;
  label: string;
  equity: number;
  deltaUsd: number;
  pctChange: number;
  event: string;
  timestamp: number;
}

interface BacktestCurvePoint {
  label: string;
  time: number;
  equity: number;
  benchmarkEquity: number;
  buyHoldEquity: number;
  price: number;
}

type TradeFilter = 'ALL' | 'WIN' | 'LOSS' | 'LONG' | 'SHORT';

function formatUsd(val: number, decimals = 0): string {
  return val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatAxisUsd(val: number): string {
  if (!Number.isFinite(val)) return '$0';
  if (Math.abs(val) >= 1000) {
    return `$${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k`;
  }
  return `$${val.toFixed(0)}`;
}

function LiveEquityTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: LiveEquityChartPoint }>;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;
  return (
    <div className="rounded-lg bg-[#090F1A]/95 border border-white/15 px-3 py-2 shadow-xl text-xs font-mono tabular-nums space-y-1">
      <div className="flex items-center justify-between gap-4 text-slate-300">
        <span className="font-sans font-semibold text-slate-100">{pt.event}</span>
        <span className="text-slate-400">
          {new Date(pt.timestamp).toLocaleTimeString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          })}
        </span>
      </div>
      <div className="text-sm font-bold text-slate-50">${formatUsd(pt.equity, 2)}</div>
      <div className={pt.deltaUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
        {pt.deltaUsd >= 0 ? '+' : ''}${formatUsd(pt.deltaUsd, 2)} ({pt.pctChange >= 0 ? '+' : ''}
        {pt.pctChange.toFixed(2)}%)
      </div>
    </div>
  );
}

function BacktestCurveTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: BacktestCurvePoint }>;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;
  return (
    <div className="rounded-lg bg-[#090F1A]/95 border border-white/15 px-3 py-2 shadow-xl text-xs font-mono tabular-nums space-y-1">
      <div className="text-amber-300 font-semibold">
        {new Date(pt.time).toLocaleString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })}
      </div>
      <div className="text-emerald-400">Chiến lược: ${formatUsd(pt.equity)}</div>
      <div className="text-sky-400">EMA21/50: ${formatUsd(pt.benchmarkEquity)}</div>
      <div className="text-slate-300">Buy &amp; Hold: ${formatUsd(pt.buyHoldEquity)}</div>
      <div className="text-slate-400">Giá BTC: ${formatUsd(pt.price)}</div>
    </div>
  );
}

function MonteCarloTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: MonteCarloFanPoint }>;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;
  return (
    <div className="rounded-lg bg-[#090F1A]/95 border border-white/15 px-3 py-2 shadow-xl text-xs font-mono tabular-nums space-y-1">
      <div className="text-amber-300 font-semibold">
        {pt.step === 0 ? 'Vốn Khởi điểm' : `Sau Lệnh thứ ${pt.step}`}
      </div>
      <div className="text-emerald-400">Tốt nhất (P95): ${formatUsd(pt.p95)}</div>
      <div className="text-amber-300 font-semibold">Trung vị (P50): ${formatUsd(pt.p50)}</div>
      <div className="text-rose-400">Đuôi rủi ro (P5): ${formatUsd(pt.p5)}</div>
    </div>
  );
}

export function BacktestJournalView({
  config,
  liveTrades,
  equityHistory,
  currentEquity,
  activePosition,
  initialBacktest,
  onApplyCalibratedConfig,
}: BacktestJournalViewProps) {
  const [simHorizon, setSimHorizon] = useState<number>(360);
  const [historicalCandles, setHistoricalCandles] = useState<Candle[] | null>(null);
  const [historicalMeta, setHistoricalMeta] = useState<
    | { kind: 'binance'; interval: TimeframeKey; count: number }
    | { kind: 'csv'; fileName: string; count: number }
    | null
  >(null);
  const [report, setReport] = useState<BacktestReport>(
    () => initialBacktest ?? runSimulationBacktest(config, 360),
  );
  const [histInterval, setHistInterval] = useState<TimeframeKey>(config.tradingTimeframe ?? '15m');
  const [loadingHist, setLoadingHist] = useState<boolean>(false);
  const [histError, setHistError] = useState<string | null>(null);
  const [filter, setFilter] = useState<TradeFilter>('ALL');
  const [sourceTab, setSourceTab] = useState<'backtest' | 'live'>('backtest');
  const [mcIterations, setMcIterations] = useState<500 | 1000 | 2500>(1000);
  const [liveMtMSamples, setLiveMtMSamples] = useState<
    Array<{ time: number; equity: number; label: string }>
  >([]);

  const calibratorCandles = useMemo(() => {
    if (historicalCandles && historicalCandles.length >= 80) {
      return historicalCandles;
    }
    return generateRealisticBTCSeries(
      simHorizon + 60,
      88400,
      20260915,
      config.tradingTimeframe ?? '15m',
    );
  }, [historicalCandles, simHorizon, config.tradingTimeframe]);

  useEffect(() => {
    setHistInterval(config.tradingTimeframe ?? '15m');
  }, [config.tradingTimeframe]);

  useEffect(() => {
    if (initialBacktest) {
      setReport(initialBacktest);
    } else if (historicalCandles && historicalCandles.length >= 80 && historicalMeta) {
      const label =
        historicalMeta.kind === 'binance'
          ? `HISTORICAL DATA · ${config.marketVenue} ${historicalMeta.interval} (${historicalMeta.count} nến thực)`
          : `HISTORICAL CSV · ${historicalMeta.fileName} (${historicalMeta.count} nến)`;
      setReport(
        runHistoricalBacktest({
          candles: historicalCandles,
          config,
          dataSourceLabel: label,
          fundingRate: config.marketVenue === 'BINANCE_FUTURES' ? 0.0001 : 0,
        }),
      );
    } else {
      setReport(runSimulationBacktest(config, simHorizon));
    }
  }, [config, simHorizon, initialBacktest, historicalCandles, historicalMeta]);

  const barTfBadge =
    report.barIntervalMinutes < 60
      ? `${report.barIntervalMinutes}m`
      : report.barIntervalMinutes < 1440
        ? `${report.barIntervalMinutes / 60}h`
        : '1d';

  const handleRunSimulation = (count: number) => {
    setHistError(null);
    setHistoricalCandles(null);
    setHistoricalMeta(null);
    setSimHorizon(count);
    setSourceTab('backtest');
  };

  const handleFetchBinanceHistorical = async () => {
    setLoadingHist(true);
    setHistError(null);
    try {
      const res = await fetch(
        `/api/historical-klines?venue=${encodeURIComponent(config.marketVenue)}&interval=${encodeURIComponent(histInterval)}&limit=1000`,
      );
      const data = await res.json();
      if (!res.ok || !data?.ok || !Array.isArray(data.candles) || data.candles.length < 80) {
        throw new Error(data?.error ?? 'Không tải đủ nến lịch sử từ sàn Binance.');
      }
      setHistoricalCandles(data.candles);
      setHistoricalMeta({ kind: 'binance', interval: histInterval, count: data.candles.length });
      setSourceTab('backtest');
    } catch (err) {
      setHistError(err instanceof Error ? err.message : 'Lỗi tải dữ liệu lịch sử.');
    } finally {
      setLoadingHist(false);
    }
  };

  const handleCsvUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setHistError(null);
    try {
      const text = await file.text();
      const parsed = parseHistoricalCsv(text);
      if (parsed.candles.length < 80) {
        setHistError(
          `CSV chỉ có ${parsed.candles.length} nến hợp lệ (cần tối thiểu 80 nến OHLCV). ${parsed.warnings.join(' ')}`,
        );
        return;
      }
      setHistoricalCandles(parsed.candles);
      setHistoricalMeta({ kind: 'csv', fileName: file.name, count: parsed.candles.length });
      setSourceTab('backtest');
    } catch (err) {
      setHistError(err instanceof Error ? err.message : 'Không thể đọc tệp CSV.');
    } finally {
      e.target.value = '';
    }
  };

  const activeTrades = sourceTab === 'live' ? liveTrades : report.trades;

  const filteredTrades = useMemo(() => {
    return activeTrades.filter((t) => {
      if (filter === 'WIN') return t.outcome === 'WIN';
      if (filter === 'LOSS') return t.outcome === 'LOSS';
      if (filter === 'LONG') return t.side === 'LONG';
      if (filter === 'SHORT') return t.side === 'SHORT';
      return true;
    });
  }, [activeTrades, filter]);

  const resolvedHistory = useMemo(() => {
    if (Array.isArray(equityHistory) && equityHistory.length > 0) {
      return equityHistory;
    }
    return [config.initialCapital];
  }, [equityHistory, config.initialCapital]);

  const initialSessionCapital = resolvedHistory[0] ?? config.initialCapital;
  const effectiveLiveEquity =
    typeof currentEquity === 'number' && Number.isFinite(currentEquity)
      ? currentEquity
      : resolvedHistory[resolvedHistory.length - 1] ?? initialSessionCapital;

  // Record rolling real-time MtM ticks when live equity fluctuates while holding an active position
  useEffect(() => {
    if (resolvedHistory.length <= 1 && !activePosition) {
      setLiveMtMSamples([]);
      return;
    }
    if (!activePosition) return;
    setLiveMtMSamples((prev) => {
      const last = prev[prev.length - 1];
      const now = Date.now();
      if (last && Math.abs(last.equity - effectiveLiveEquity) < 0.05 && now - last.time < 4000) {
        return prev;
      }
      const next = [
        ...prev.slice(-39),
        {
          time: now,
          equity: Number(effectiveLiveEquity.toFixed(2)),
          label: new Date(now).toLocaleTimeString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          }),
        },
      ];
      return next;
    });
  }, [effectiveLiveEquity, activePosition, resolvedHistory.length]);

  const liveEquityChart = useMemo(() => {
    const chronoTrades = [...liveTrades].sort((a, b) => a.closedAt - b.closedAt);
    const points: LiveEquityChartPoint[] = resolvedHistory.map((eq, idx) => {
      const rounded = Number(eq.toFixed(2));
      const deltaUsd = Number((rounded - initialSessionCapital).toFixed(2));
      const pctChange =
        initialSessionCapital > 0 ? (deltaUsd / initialSessionCapital) * 100 : 0;

      if (idx === 0) {
        return {
          idx,
          label: 'Khởi điểm',
          equity: rounded,
          deltaUsd: 0,
          pctChange: 0,
          event: 'Vốn Khởi tạo Phiên',
          timestamp: chronoTrades[0]?.openedAt ?? Date.now(),
        };
      }

      const trade = chronoTrades[idx - 1];
      const timeMs = trade?.closedAt ?? Date.now();
      return {
        idx,
        label: trade
          ? new Date(timeMs).toLocaleTimeString('vi-VN', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })
          : `#${idx}`,
        equity: rounded,
        deltaUsd,
        pctChange,
        event: trade ? `${trade.id} (${trade.side} · ${trade.outcome})` : `Mốc vốn #${idx}`,
        timestamp: timeMs,
      };
    });

    if (liveMtMSamples.length > 0 && activePosition) {
      liveMtMSamples.forEach((sample, sIdx) => {
        const deltaUsd = Number((sample.equity - initialSessionCapital).toFixed(2));
        const pctChange =
          initialSessionCapital > 0 ? (deltaUsd / initialSessionCapital) * 100 : 0;
        points.push({
          idx: points.length + sIdx,
          label: sample.label,
          equity: sample.equity,
          deltaUsd,
          pctChange,
          event: `Live MtM (${activePosition.side})`,
          timestamp: sample.time,
        });
      });
    } else {
      const lastRecorded = points[points.length - 1]?.equity ?? initialSessionCapital;
      if (points.length === 1 || Math.abs(effectiveLiveEquity - lastRecorded) >= 0.01) {
        const rounded = Number(effectiveLiveEquity.toFixed(2));
        const deltaUsd = Number((rounded - initialSessionCapital).toFixed(2));
        const pctChange =
          initialSessionCapital > 0 ? (deltaUsd / initialSessionCapital) * 100 : 0;
        const now = Date.now();
        points.push({
          idx: points.length,
          label: 'Hiện tại',
          equity: rounded,
          deltaUsd,
          pctChange,
          event: activePosition ? `Live MtM (${activePosition.side})` : 'Vốn Hiện tại',
          timestamp: now,
        });
      }
    }

    const values = points.map((p) => p.equity);
    const minEq = Math.min(...values, initialSessionCapital);
    const maxEq = Math.max(...values, initialSessionCapital);
    const pad = Math.max((maxEq - minEq) * 0.15, initialSessionCapital * 0.0025);

    let peak = initialSessionCapital;
    let maxDrawdownPct = 0;
    for (const val of values) {
      if (val > peak) peak = val;
      if (peak > 0) {
        const dd = ((peak - val) / peak) * 100;
        if (dd > maxDrawdownPct) maxDrawdownPct = dd;
      }
    }

    const totalDelta = Number((effectiveLiveEquity - initialSessionCapital).toFixed(2));
    const totalPct =
      initialSessionCapital > 0 ? (totalDelta / initialSessionCapital) * 100 : 0;

    return {
      points,
      domainMin: Number((minEq - pad).toFixed(2)),
      domainMax: Number((maxEq + pad).toFixed(2)),
      peakEquity: peak,
      maxDrawdownPct,
      totalDelta,
      totalPct,
      isPositive: totalDelta >= 0,
    };
  }, [
    resolvedHistory,
    liveTrades,
    liveMtMSamples,
    activePosition,
    effectiveLiveEquity,
    initialSessionCapital,
  ]);

  const backtestCurveData = useMemo(() => {
    const pts = report.equityCurve;
    if (pts.length < 2) return null;
    const rows: BacktestCurvePoint[] = pts.map((p) => ({
      label: new Date(p.time).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }),
      time: p.time,
      equity: Number(p.equity.toFixed(2)),
      benchmarkEquity: Number((p.benchmarkEquity ?? p.buyHoldEquity).toFixed(2)),
      buyHoldEquity: Number(p.buyHoldEquity.toFixed(2)),
      price: Number(p.price.toFixed(2)),
    }));
    const allVals = rows.flatMap((r) => [r.equity, r.benchmarkEquity, r.buyHoldEquity]);
    const minEq = Math.min(...allVals);
    const maxEq = Math.max(...allVals);
    const pad = Math.max((maxEq - minEq) * 0.08, 100);
    return {
      rows,
      minEq,
      maxEq,
      domainMin: Number((minEq - pad).toFixed(2)),
      domainMax: Number((maxEq + pad).toFixed(2)),
    };
  }, [report.equityCurve]);

  const monteCarloTrades =
    sourceTab === 'live' && liveTrades.length >= 2 ? liveTrades : report.trades;
  const monteCarloUsingLive = sourceTab === 'live' && liveTrades.length >= 2;
  const monteCarlo = useMemo(() => {
    const mcReport = runMonteCarloStressTest({
      trades: monteCarloTrades,
      initialCapital: config.initialCapital,
      iterations: mcIterations,
    });
    if (!mcReport.available || mcReport.fanSeries.length === 0) {
      return { report: mcReport, domainMin: config.initialCapital * 0.9, domainMax: config.initialCapital * 1.1 };
    }
    const minP5 = Math.min(...mcReport.fanSeries.map((p) => p.p5), config.initialCapital);
    const maxP95 = Math.max(...mcReport.fanSeries.map((p) => p.p95), config.initialCapital);
    const span = Math.max(maxP95 - minP5, config.initialCapital * 0.02);
    return {
      report: mcReport,
      domainMin: Number(Math.max(0, minP5 - span * 0.08).toFixed(0)),
      domainMax: Number((maxP95 + span * 0.08).toFixed(0)),
    };
  }, [monteCarloTrades, config.initialCapital, mcIterations]);

  const handleExportCsv = () => {
    const csv = formatTradesAsCsv(filteredTrades);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `aegisbtc-${sourceTab}-${report.mode.toLowerCase()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const totalCostsUsd =
    report.stats.totalFeesUsd + report.stats.totalFundingUsd + report.stats.totalSlippageUsd;

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-7">
      {/* Header & Dual Mode Controls */}
      <div className="flex flex-col gap-4 border-b border-white/10 pb-6">
        <div className="max-w-3xl">
          <p className="text-xs font-medium text-amber-400 mb-1">
            Kiểm chứng Định lượng Độc lập: Mode A (Mô phỏng) &amp; Mode B (Lịch sử Thực)
          </p>
          <h1 className="font-display text-2xl md:text-3xl font-bold text-slate-50">
            Hiệu suất Backtest &amp; Nhật ký Giao dịch
          </h1>
          <p className="text-sm text-slate-400 mt-1.5">
            Backtest tuân thủ quy tắc nhân quả nghiêm ngặt (chỉ đọc nến quá khứ, SL ưu tiên trước TP khi nến trùng, có Phí + Trượt giá + Funding).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleRunSimulation(360)}
            data-testid="backtest-sim-360"
            className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              report.isSimulatedData && simHorizon === 360
                ? 'bg-amber-500 text-slate-950'
                : 'bg-[#111827] text-slate-200 border border-white/12 hover:border-amber-400'
            }`}
          >
            Mode A: Mô phỏng 360 nến
          </button>
          <button
            type="button"
            onClick={() => handleRunSimulation(720)}
            className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              report.isSimulatedData && simHorizon === 720
                ? 'bg-amber-500 text-slate-950'
                : 'bg-[#111827] text-slate-200 border border-white/12 hover:border-amber-400'
            }`}
          >
            Mode A: Mô phỏng 720 nến
          </button>

          <select
            aria-label="Khung thời gian dữ liệu lịch sử"
            data-testid="backtest-interval-select"
            value={histInterval}
            onChange={(e) => setHistInterval(e.target.value as TimeframeKey)}
            className="px-2.5 py-2 text-xs font-mono bg-[#111827] text-slate-200 border border-white/12 rounded-lg focus:outline-none focus:border-amber-400 cursor-pointer"
          >
            <optgroup label="Khung Phút">
              <option value="1m">1m</option>
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="30m">30m</option>
            </optgroup>
            <optgroup label="Khung Giờ">
              <option value="1h">1h</option>
              <option value="4h">4h</option>
            </optgroup>
            <optgroup label="Khung Ngày">
              <option value="1d">1d</option>
            </optgroup>
          </select>

          <button
            type="button"
            onClick={handleFetchBinanceHistorical}
            disabled={loadingHist}
            data-testid="backtest-load-historical"
            className={`px-3 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
              !report.isSimulatedData
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-[#111827] text-emerald-300 border border-emerald-500/35 hover:border-emerald-400'
            }`}
          >
            <Database className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{loadingHist ? 'Đang tải...' : 'Mode B: 1,000 nến Binance Thực'}</span>
          </button>

          <label className="px-3 py-2 text-xs font-medium rounded-lg bg-[#111827] text-slate-200 border border-white/12 hover:border-amber-400 flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>Nhập CSV</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvUpload}
              className="sr-only"
              data-testid="backtest-csv-input"
            />
          </label>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredTrades.length === 0}
            className="px-3 py-2 text-xs font-medium rounded-lg bg-[#111827] text-slate-200 border border-white/12 hover:border-amber-400 disabled:opacity-40 flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>Xuất CSV</span>
          </button>
        </div>
      </div>

      {/* Explicit Data Integrity Banner */}
      <div
        data-testid="backtest-mode-banner"
        className={`px-4 py-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
          report.isSimulatedData
            ? 'bg-amber-500/10 border-amber-500/35 text-amber-200'
            : 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
        }`}
      >
        <div className="flex items-start sm:items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
          <span>
            <strong className="font-mono mr-2">
              [{report.isSimulatedData ? 'SIMULATED DATA' : 'HISTORICAL DATA'}]
            </strong>
            {report.isSimulatedData
              ? 'Kết quả từ chuỗi mô phỏng tổng hợp để kiểm tra logic engine — KHÔNG phải bằng chứng hiệu quả thực chiến.'
              : `${report.dataSourceLabel} · Đã kiểm tra thứ tự thời gian & nhân quả (${report.duplicatesRemoved} trùng lặp đã lọc, ${report.gapsDetected} gap).`}
          </span>
        </div>
        {report.dateRange && (
          <span className="font-mono text-[11px] tabular-nums whitespace-nowrap opacity-85">
            {new Date(report.dateRange.startTime).toLocaleDateString('vi-VN')} →{' '}
            {new Date(report.dateRange.endTime).toLocaleDateString('vi-VN')}
          </span>
        )}
      </div>

      {histError && (
        <div role="alert" className="px-4 py-2.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200">
          {histError}
        </div>
      )}

      {report.validationWarnings.length > 0 && (
        <div className="px-4 py-2.5 rounded-lg bg-[#0C121E] border border-white/10 text-xs text-slate-300">
          <strong className="text-amber-400">Cảnh báo dữ liệu:</strong>{' '}
          {report.validationWarnings.join(' · ')}
        </div>
      )}

      {/* Institutional KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4 py-4 px-5 bg-[#0C121E] border border-white/10 rounded-xl font-mono tabular-nums">
        <div>
          <span className="font-sans text-[11px] text-slate-400 block">Vốn cuối / Lợi nhuận ròng</span>
          <span className="text-base font-bold text-slate-50 mt-1 block">
            ${formatUsd(report.stats.equity)}
          </span>
          <span className={`text-[11px] ${report.stats.netProfitUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {report.stats.netProfitUsd >= 0 ? '+' : ''}${formatUsd(report.stats.netProfitUsd)} ({report.stats.totalPnlPct}%)
          </span>
        </div>

        <div>
          <span className="font-sans text-[11px] text-slate-400 block">Buy &amp; Hold / Alpha</span>
          <span className="text-base font-bold text-slate-200 mt-1 block">
            {report.buyAndHoldReturnPct >= 0 ? '+' : ''}{report.buyAndHoldReturnPct}%
          </span>
          <span className={`text-[11px] ${report.alphaVsBuyAndHoldPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            Alpha: {report.alphaVsBuyAndHoldPct >= 0 ? '+' : ''}{report.alphaVsBuyAndHoldPct}%
          </span>
        </div>

        <div>
          <span className="font-sans text-[11px] text-slate-400 block">Win Rate / Số lệnh</span>
          <span className="text-base font-bold text-emerald-400 mt-1 block">
            {report.stats.winRatePct}%
          </span>
          <span className="text-[11px] text-slate-400">
            {report.stats.wins}W · {report.stats.losses}L · {report.stats.breakevens}BE
          </span>
        </div>

        <div>
          <span className="font-sans text-[11px] text-slate-400 block">Profit Factor / Expectancy</span>
          <span className="text-base font-bold text-amber-400 mt-1 block">
            PF {report.stats.profitFactor}
          </span>
          <span className="text-[11px] text-slate-300">
            {report.stats.expectancyR >= 0 ? '+' : ''}{report.stats.expectancyR}R (${formatUsd(report.stats.expectancyUsd)})
          </span>
        </div>

        <div>
          <span className="font-sans text-[11px] text-slate-400 block">Sharpe / Sortino / MaxDD</span>
          <span className="text-base font-bold text-slate-100 mt-1 block">
            {report.stats.sharpeRatio} / {report.stats.sortinoRatio}
          </span>
          <span className="text-[11px] text-rose-400">
            MaxDD -{report.stats.maxDrawdownPct}% ({report.stats.maxDrawdownDurationBars} nến)
          </span>
        </div>

        <div>
          <span className="font-sans text-[11px] text-slate-400 block">Chi phí &amp; Giữ lệnh TB</span>
          <span className="text-base font-bold text-rose-300 mt-1 block">
            -${formatUsd(totalCostsUsd, 1)}
          </span>
          <span className="text-[11px] text-slate-400">
            Hold {report.stats.avgHoldMinutes}m · {report.vetoedSetups} VETO
          </span>
        </div>
      </div>

      {/* V2 Institutional Ratios + Cost Sub-Bar */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3 px-5 py-3 bg-[#0C121E] border border-white/10 rounded-xl text-xs font-mono tabular-nums">
        <div>
          <span className="font-sans text-slate-500 block">CAGR / Calmar Ratio</span>
          <span className="text-slate-100">
            {report.stats.cagrPct >= 0 ? '+' : ''}{report.stats.cagrPct}% · {report.stats.calmarRatio}
          </span>
        </div>
        <div>
          <span className="font-sans text-slate-500 block">Recovery / Exposure</span>
          <span className="text-sky-300">
            {report.stats.recoveryFactor}x · {report.stats.exposurePct}%
          </span>
        </div>
        <div>
          <span className="font-sans text-slate-500 block">EMA21/50 Benchmark</span>
          <span className={report.alphaVsBenchmarkPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
            {report.benchmarkEmaReturnPct >= 0 ? '+' : ''}{report.benchmarkEmaReturnPct}% (α {report.alphaVsBenchmarkPct >= 0 ? '+' : ''}{report.alphaVsBenchmarkPct}%)
          </span>
        </div>
        <div>
          <span className="font-sans text-slate-500 block">Gross Profit / Loss</span>
          <span className="text-emerald-400">+${formatUsd(report.stats.grossProfitUsd)}</span>
          <span className="text-slate-600"> / </span>
          <span className="text-rose-400">-${formatUsd(report.stats.grossLossUsd)}</span>
        </div>
        <div>
          <span className="font-sans text-slate-500 block">Avg Win / Avg Loss</span>
          <span className="text-emerald-400">+${formatUsd(report.stats.avgWinUsd)}</span>
          <span className="text-slate-600"> / </span>
          <span className="text-rose-400">-${formatUsd(report.stats.avgLossUsd)}</span>
        </div>
        <div>
          <span className="font-sans text-slate-500 block">Fees / Slip / Turnover</span>
          <span className="text-slate-200">
            ${formatUsd(report.stats.totalFeesUsd, 1)} / ${formatUsd(report.stats.totalSlippageUsd, 1)} ·{' '}
            {report.stats.turnoverRatio ?? 0}x
          </span>
        </div>
      </div>

      {/* Real-Time Live Equity History AreaChart (Recharts) */}
      <section
        aria-label="Biểu đồ diễn biến vốn thực tế theo thời gian thực"
        data-testid="live-equity-recharts-card"
        className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <TrendingUp className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Diễn biến Vốn Phiên Thực tế (Real-Time Equity History)
              </h2>
              <span
                className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded border whitespace-nowrap shrink-0 ${
                  activePosition
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                    : 'bg-white/6 text-slate-300 border-white/12'
                }`}
              >
                {activePosition
                  ? `LIVE MtM · ${activePosition.side}`
                  : `${resolvedHistory.length} mốc vốn`}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Cập nhật theo thời gian thực khi khớp lệnh, chốt từng phần TP1, tất toán hoặc biến động Mark-to-Market.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">Vốn hiện tại</span>
              <span className="text-sm font-bold text-slate-50">
                ${formatUsd(effectiveLiveEquity, 2)}
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">Biến động Phiên</span>
              <span
                className={`text-sm font-bold ${
                  liveEquityChart.isPositive ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {liveEquityChart.totalDelta >= 0 ? '+' : ''}$
                {formatUsd(liveEquityChart.totalDelta, 2)} ({liveEquityChart.totalPct >= 0 ? '+' : ''}
                {liveEquityChart.totalPct.toFixed(2)}%)
              </span>
            </div>
            <div>
              <span className="font-sans text-[11px] text-slate-500 block">Đỉnh / MaxDD Phiên</span>
              <span className="text-slate-200">
                ${formatUsd(liveEquityChart.peakEquity)} ·{' '}
                <span className="text-rose-400">-{liveEquityChart.maxDrawdownPct.toFixed(2)}%</span>
              </span>
            </div>
          </div>
        </div>

        <div className="w-full h-60 min-w-0 bg-[#070B12] rounded-lg border border-white/8 pt-3 pr-3 pb-1 pl-1">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
            <AreaChart
              data={liveEquityChart.points}
              margin={{ top: 10, right: 20, left: 6, bottom: 4 }}
            >
              <defs>
                <linearGradient id="liveEquityFill" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={liveEquityChart.isPositive ? '#10B981' : '#F43F5E'}
                    stopOpacity={0.34}
                  />
                  <stop
                    offset="100%"
                    stopColor={liveEquityChart.isPositive ? '#10B981' : '#F43F5E'}
                    stopOpacity={0.0}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(148,163,184,0.10)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                padding={{ left: 18, right: 22 }}
                tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'ui-monospace, monospace' }}
                axisLine={{ stroke: 'rgba(148,163,184,0.18)' }}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                domain={[liveEquityChart.domainMin, liveEquityChart.domainMax]}
                tickFormatter={formatAxisUsd}
                width={60}
                tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'ui-monospace, monospace' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<LiveEquityTooltip />} />
              <ReferenceLine
                y={initialSessionCapital}
                stroke="rgba(245, 158, 11, 0.55)"
                strokeDasharray="4 4"
                label={{
                  value: `Vốn gốc $${formatUsd(initialSessionCapital)}`,
                  position: 'insideTopRight',
                  fill: '#FBBF24',
                  fontSize: 10,
                }}
              />
              <Area
                type="monotone"
                dataKey="equity"
                name="Vốn Thực tế"
                stroke={liveEquityChart.isPositive ? '#10B981' : '#F43F5E'}
                strokeWidth={2.4}
                fill="url(#liveEquityFill)"
                isAnimationActive={false}
                activeDot={{ r: 5, stroke: '#070B12', strokeWidth: 2 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Equity Curve vs Buy & Hold (Recharts AreaChart) */}
      {backtestCurveData && (
        <div
          data-testid="backtest-equity-recharts-card"
          className="bg-[#0C121E] border border-white/10 rounded-xl p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex flex-wrap items-center gap-4">
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Đường cong Vốn Backtest vs Buy &amp; Hold ({report.candlesTested} nến · khung {barTfBadge})
              </h2>
              <div className="flex items-center gap-3 text-[11px] font-mono">
                <span className="text-emerald-400">— Chiến lược</span>
                <span className="text-sky-400">--- EMA21/50</span>
                <span className="text-slate-400">--- Buy &amp; Hold</span>
              </div>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              Min ${formatUsd(backtestCurveData.minEq)} · Max ${formatUsd(backtestCurveData.maxEq)}
            </span>
          </div>
          <div className="w-full h-60 min-w-0 bg-[#070B12] rounded-lg border border-white/8 pt-3 pr-3 pb-1 pl-1">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
              <AreaChart
                data={backtestCurveData.rows}
                margin={{ top: 10, right: 20, left: 6, bottom: 4 }}
              >
                <defs>
                  <linearGradient id="equityGradRecharts" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10B981" stopOpacity={0.30} />
                    <stop offset="100%" stopColor="#10B981" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(148,163,184,0.10)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  padding={{ left: 12, right: 16 }}
                  tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'ui-monospace, monospace' }}
                  axisLine={{ stroke: 'rgba(148,163,184,0.18)' }}
                  tickLine={false}
                  minTickGap={36}
                />
                <YAxis
                  domain={[backtestCurveData.domainMin, backtestCurveData.domainMax]}
                  tickFormatter={formatAxisUsd}
                  width={60}
                  tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'ui-monospace, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<BacktestCurveTooltip />} />
                <ReferenceLine
                  y={config.initialCapital}
                  stroke="rgba(245, 158, 11, 0.4)"
                  strokeDasharray="3 3"
                />
                <Line
                  type="monotone"
                  dataKey="buyHoldEquity"
                  stroke="#64748B"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="benchmarkEquity"
                  stroke="#38BDF8"
                  strokeWidth={1.5}
                  strokeDasharray="3 3"
                  dot={false}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="equity"
                  stroke="#10B981"
                  strokeWidth={2.2}
                  fill="url(#equityGradRecharts)"
                  isAnimationActive={false}
                  activeDot={{ r: 4, stroke: '#070B12', strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Exclusive Feature: Institutional Monte Carlo Stress-Test & CVaR Tail-Risk Engine */}
      <section
        aria-label="Phòng Thử nghiệm Áp lực Monte Carlo và CVaR"
        data-testid="monte-carlo-stress-lab"
        className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Kiểm thử Áp lực Monte Carlo &amp; Rủi ro Đuôi (95% VaR / CVaR)
              </h2>
              {monteCarlo.report.available && (
                <span
                  data-testid="monte-carlo-rating"
                  className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border whitespace-nowrap ${
                    monteCarlo.report.survivalRating === 'APEX_ROBUST'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                      : monteCarlo.report.survivalRating === 'INSTITUTIONAL'
                        ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                        : monteCarlo.report.survivalRating === 'MODERATE_TAIL'
                          ? 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                          : 'bg-rose-500/15 text-rose-300 border-rose-400/35'
                  }`}
                >
                  {monteCarlo.report.survivalRating}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {monteCarlo.report.available
                ? `Bootstrap ${monteCarlo.report.iterations.toLocaleString('en-US')} kịch bản hoán vị ngẫu nhiên qua ${monteCarlo.report.horizonTrades} lệnh từ mẫu ${monteCarlo.report.sampleTradesCount} lệnh (${monteCarloUsingLive ? 'Phiên Thực tế' : 'Backtest'}).`
                : 'Cần tối thiểu 2 lệnh đã đóng để chạy mô phỏng xác suất rủi ro đuôi Monte Carlo.'}
            </p>
          </div>

          <div
            role="group"
            aria-label="Số lượng kịch bản Monte Carlo"
            className="flex items-center gap-1 bg-[#070B12] p-1 rounded-lg border border-white/10 shrink-0 self-start sm:self-auto"
          >
            {([500, 1000, 2500] as const).map((iters) => (
              <button
                key={iters}
                type="button"
                data-testid={`mc-iter-${iters}`}
                onClick={() => setMcIterations(iters)}
                className={`px-2.5 py-1.5 text-xs font-mono font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  mcIterations === iters
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {iters.toLocaleString('en-US')} kịch bản
              </button>
            ))}
          </div>
        </div>

        {monteCarlo.report.available ? (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 py-3 px-4 rounded-lg bg-[#070B12] border border-white/8 text-xs font-mono tabular-nums">
              <div>
                <span className="font-sans text-[11px] text-slate-500 block">
                  Xác suất Có Lãi / Trung vị P50
                </span>
                <span className="text-sm font-bold text-emerald-400 block mt-0.5">
                  {monteCarlo.report.profitProbabilityPct}% · ${formatUsd(monteCarlo.report.p50TerminalEquity)}
                </span>
              </div>
              <div>
                <span className="font-sans text-[11px] text-slate-500 block">
                  95% VaR / CVaR (Đuôi xấu 5%)
                </span>
                <span className="text-sm font-bold text-rose-400 block mt-0.5">
                  {monteCarlo.report.var95Usd > 0 ? `-$${formatUsd(monteCarlo.report.var95Usd)}` : '$0'} /{' '}
                  {monteCarlo.report.cvar95Usd > 0 ? `-$${formatUsd(monteCarlo.report.cvar95Usd)}` : '$0'}
                </span>
              </div>
              <div>
                <span className="font-sans text-[11px] text-slate-500 block">
                  Xác suất Sụt giảm ≥{monteCarlo.report.ruinDrawdownPct}%
                </span>
                <span
                  className={`text-sm font-bold block mt-0.5 ${
                    monteCarlo.report.ruinProbabilityPct <= 3
                      ? 'text-emerald-400'
                      : monteCarlo.report.ruinProbabilityPct <= 10
                        ? 'text-amber-300'
                        : 'text-rose-400'
                  }`}
                >
                  {monteCarlo.report.ruinProbabilityPct}%
                </span>
              </div>
              <div>
                <span className="font-sans text-[11px] text-slate-500 block">
                  Median / P95 Stress MaxDD
                </span>
                <span className="text-sm font-bold text-slate-100 block mt-0.5">
                  -{monteCarlo.report.medianMaxDrawdownPct}% ·{' '}
                  <span className="text-rose-300">-{monteCarlo.report.p95MaxDrawdownPct}%</span>
                </span>
              </div>
            </div>

            <div className="w-full h-56 min-w-0 bg-[#070B12] rounded-lg border border-white/8 pt-3 pr-3 pb-1 pl-1">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={190}>
                <AreaChart
                  data={monteCarlo.report.fanSeries}
                  margin={{ top: 10, right: 20, left: 6, bottom: 4 }}
                >
                  <CartesianGrid stroke="rgba(148,163,184,0.10)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    padding={{ left: 10, right: 14 }}
                    tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'ui-monospace, monospace' }}
                    axisLine={{ stroke: 'rgba(148,163,184,0.18)' }}
                    tickLine={false}
                    minTickGap={28}
                  />
                  <YAxis
                    domain={[monteCarlo.domainMin, monteCarlo.domainMax]}
                    tickFormatter={formatAxisUsd}
                    width={60}
                    tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'ui-monospace, monospace' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip content={<MonteCarloTooltip />} />
                  <ReferenceLine
                    y={config.initialCapital}
                    stroke="rgba(148, 163, 184, 0.4)"
                    strokeDasharray="3 3"
                  />
                  <Area
                    type="monotone"
                    dataKey="rangeOuter"
                    stroke="none"
                    fill="#38BDF8"
                    fillOpacity={0.14}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="p95"
                    stroke="#34D399"
                    strokeWidth={1.4}
                    strokeDasharray="3 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="p50"
                    stroke="#F59E0B"
                    strokeWidth={2.4}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="p5"
                    stroke="#F43F5E"
                    strokeWidth={1.8}
                    strokeDasharray="4 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </>
        ) : null}
      </section>

      {/* Strategy Performance Heatmap (Day-of-Week × Hour-of-Day) */}
      <StrategyPerformanceHeatmapPanel
        backtestTrades={report.trades}
        liveTrades={liveTrades}
      />

      {/* Long/Short & Market Regime Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Hiệu suất Theo Chiều Lệnh (LONG vs SHORT)
          </h2>
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="border-b border-white/10 text-slate-400 font-sans">
              <tr>
                <th className="py-2">Chiều</th>
                <th className="py-2 text-right">Số lệnh</th>
                <th className="py-2 text-right">Win Rate</th>
                <th className="py-2 text-right">Avg R</th>
                <th className="py-2 text-right">Net PnL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8">
              {[report.longBreakdown, report.shortBreakdown].map((row) => (
                <tr key={row.side}>
                  <td className={`py-2.5 font-semibold ${row.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {row.side}
                  </td>
                  <td className="py-2.5 text-right text-slate-200">{row.trades}</td>
                  <td className="py-2.5 text-right text-slate-200">{row.winRatePct}%</td>
                  <td className="py-2.5 text-right text-slate-300">
                    {row.avgR >= 0 ? '+' : ''}{row.avgR}R
                  </td>
                  <td className={`py-2.5 text-right font-semibold ${row.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {row.netPnlUsd >= 0 ? '+' : ''}${formatUsd(row.netPnlUsd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Hiệu suất Theo Trạng thái Thị trường (Regime)
          </h2>
          {report.regimeBreakdown.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">Chưa có lệnh nào được thực thi trong chuỗi dữ liệu.</p>
          ) : (
            <table className="w-full text-left text-xs font-mono tabular-nums">
              <thead className="border-b border-white/10 text-slate-400 font-sans">
                <tr>
                  <th className="py-2">Regime</th>
                  <th className="py-2 text-right">Lệnh</th>
                  <th className="py-2 text-right">Win%</th>
                  <th className="py-2 text-right">Net PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {report.regimeBreakdown.map((r) => (
                  <tr key={r.regime}>
                    <td className="py-2 font-sans text-slate-200">{r.regime}</td>
                    <td className="py-2 text-right text-slate-300">{r.trades}</td>
                    <td className="py-2 text-right text-slate-200">{r.winRatePct}%</td>
                    <td className={`py-2 text-right font-semibold ${r.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {r.netPnlUsd >= 0 ? '+' : ''}${formatUsd(r.netPnlUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Walk-Forward, In-Sample / Out-of-Sample & Overfitting Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              In-Sample / Out-of-Sample &amp; Walk-Forward
            </h2>
            <span
              className={`px-2 py-0.5 text-[11px] font-mono font-semibold border rounded ${
                report.overfittingRisk === 'LOW'
                  ? 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
                  : report.overfittingRisk === 'HIGH'
                    ? 'border-rose-500/40 text-rose-300 bg-rose-500/10'
                    : 'border-amber-500/40 text-amber-300 bg-amber-500/10'
              }`}
            >
              OVERFIT RISK: {report.overfittingRisk}
            </span>
          </div>
          <p className="text-xs text-slate-400">{report.overfittingNotes}</p>

          {report.inSampleStats && report.outOfSampleStats && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-white/8 text-xs font-mono tabular-nums">
              <div>
                <span className="font-sans text-slate-400 block">Train (50% đầu)</span>
                <span className="text-slate-100">
                  {report.inSampleStats.totalTrades}L · Win {report.inSampleStats.winRatePct}% ·{' '}
                  {report.inSampleStats.totalPnlPct >= 0 ? '+' : ''}{report.inSampleStats.totalPnlPct}%
                </span>
              </div>
              {report.validationStats && (
                <div>
                  <span className="font-sans text-slate-400 block">Validation (25% giữa)</span>
                  <span className="text-slate-100">
                    {report.validationStats.totalTrades}L · Win {report.validationStats.winRatePct}% ·{' '}
                    {report.validationStats.totalPnlPct >= 0 ? '+' : ''}{report.validationStats.totalPnlPct}%
                  </span>
                </div>
              )}
              <div>
                <span className="font-sans text-slate-400 block">Out-of-Sample (25% cuối)</span>
                <span className="text-slate-100">
                  {report.outOfSampleStats.totalTrades}L · Win {report.outOfSampleStats.winRatePct}% ·{' '}
                  {report.outOfSampleStats.totalPnlPct >= 0 ? '+' : ''}{report.outOfSampleStats.totalPnlPct}%
                </span>
              </div>
            </div>
          )}

          {report.walkForwardWindows.length > 0 && (
            <div className="pt-2 border-t border-white/8 space-y-1.5 text-xs font-mono tabular-nums">
              {report.walkForwardWindows.map((wf) => (
                <div key={wf.label} className="flex items-center justify-between text-slate-300">
                  <span className="font-sans">{wf.label} ({wf.candlesCount} nến)</span>
                  <span>
                    {wf.stats.totalTrades}L · Win {wf.stats.winRatePct}% ·{' '}
                    <span className={wf.stats.netProfitUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {wf.stats.netProfitUsd >= 0 ? '+' : ''}${formatUsd(wf.stats.netProfitUsd)}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Parameter Sensitivity Grid */}
        <div className="bg-[#0C121E] border border-white/10 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Độ nhạy Tham số (Ngưỡng Đồng thuận ±6đ)
          </h2>
          {report.sensitivityGrid.length === 0 ? (
            <p className="text-xs text-slate-400">Không đủ dữ liệu cho kiểm tra độ nhạy.</p>
          ) : (
            <table className="w-full text-left text-xs font-mono tabular-nums">
              <thead className="border-b border-white/10 text-slate-400 font-sans">
                <tr>
                  <th className="py-2">Min Score</th>
                  <th className="py-2 text-right">Số lệnh</th>
                  <th className="py-2 text-right">Win Rate</th>
                  <th className="py-2 text-right">PF</th>
                  <th className="py-2 text-right">Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {report.sensitivityGrid.map((pt) => (
                  <tr key={pt.minConsensusScore}>
                    <td className="py-2 text-amber-300">
                      {pt.minConsensusScore}/100
                      {pt.minConsensusScore === config.minConsensusScore ? ' (Hiện tại)' : ''}
                    </td>
                    <td className="py-2 text-right text-slate-200">{pt.totalTrades}</td>
                    <td className="py-2 text-right text-slate-200">{pt.winRatePct}%</td>
                    <td className="py-2 text-right text-slate-300">{pt.profitFactor}</td>
                    <td className={`py-2 text-right font-semibold ${pt.netProfitUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {pt.netProfitUsd >= 0 ? '+' : ''}${formatUsd(pt.netProfitUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Exclusive Feature: Walk-Forward Auto-Calibrator & Regime Parameter Drift Monitor */}
      <WalkForwardCalibratorPanel
        candles={calibratorCandles}
        config={config}
        onApplyCalibratedConfig={onApplyCalibratedConfig}
      />

      {/* Trade Ledger Table */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-[#0C121E] p-1 rounded-lg border border-white/10 self-start">
            <button
              type="button"
              onClick={() => setSourceTab('backtest')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                sourceTab === 'backtest'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Sổ lệnh Backtest ({report.trades.length})
            </button>
            <button
              type="button"
              onClick={() => setSourceTab('live')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                sourceTab === 'live'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Lệnh Thực tế Phiên ({liveTrades.length})
            </button>
          </div>

          <div className="flex items-center gap-1 bg-[#0C121E] p-1 rounded-lg border border-white/10 self-start">
            {(
              [
                ['ALL', 'Tất cả'],
                ['WIN', 'Thắng'],
                ['LOSS', 'Thua'],
                ['LONG', 'LONG'],
                ['SHORT', 'SHORT'],
              ] as Array<[TradeFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  filter === key
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="border border-white/10 rounded-xl bg-[#0C121E] overflow-x-auto">
          {filteredTrades.length === 0 ? (
            <div className="py-12 px-6 text-center text-sm text-slate-400">
              {sourceTab === 'live'
                ? 'Chưa có lệnh tất toán trong phiên hiện tại. Dữ liệu phiên được lưu tự động vào SQLite.'
                : 'Không có giao dịch nào khớp với bộ lọc hiện tại.'}
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-slate-400">
                <tr>
                  <th className="py-3 px-4 font-medium">Mã lệnh</th>
                  <th className="py-3 px-4 font-medium">Chiều</th>
                  <th className="py-3 px-4 font-medium text-right">Giá vào</th>
                  <th className="py-3 px-4 font-medium text-right">Giá thoát</th>
                  <th className="py-3 px-4 font-medium text-right">Phí + Funding</th>
                  <th className="py-3 px-4 font-medium text-right">R-Multiple</th>
                  <th className="py-3 px-4 font-medium text-right">Net PnL (USD)</th>
                  <th className="py-3 px-4 font-medium">Lý do Thoát</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8 font-mono tabular-nums">
                {filteredTrades.slice(0, 50).map((t) => (
                  <tr key={`${t.id}-${t.closedAt}`} className="hover:bg-white/3">
                    <td className="py-2.5 px-4 text-slate-300">{t.id}</td>
                    <td
                      className={`py-2.5 px-4 font-semibold ${
                        t.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {t.side}
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-200">
                      ${t.entryPrice.toLocaleString('en-US')}
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-200">
                      ${t.exitPrice.toLocaleString('en-US')}
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-400">
                      ${((t.feesPaidUsd ?? 0) + (t.fundingPaidUsd ?? 0)).toFixed(2)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-semibold ${
                        t.rMultiple > 0
                          ? 'text-emerald-400'
                          : t.rMultiple < 0
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {t.rMultiple >= 0 ? '+' : ''}
                      {t.rMultiple}R
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-semibold ${
                        t.pnlUsd > 0
                          ? 'text-emerald-400'
                          : t.pnlUsd < 0
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {t.pnlUsd >= 0 ? '+' : ''}${t.pnlUsd.toLocaleString('en-US')}
                    </td>
                    <td className="py-2.5 px-4 font-sans text-slate-300">
                      {t.exitReason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
