import { useMemo } from 'react';
import { computeTrendStrength } from '../engine/trendStrength';
import type { TechnicalIndicators } from '../engine/types';

interface TrendStrengthMeterProps {
  indicators: TechnicalIndicators;
}

const BAR_HEIGHT_CLASSES = ['h-1.5', 'h-2', 'h-2.5', 'h-3', 'h-3.5'];

export function TrendStrengthMeter({ indicators }: TrendStrengthMeterProps) {
  const meter = useMemo(() => computeTrendStrength(indicators), [indicators]);

  const activeBarClass =
    meter.direction === 'BULLISH'
      ? 'bg-emerald-400'
      : meter.direction === 'BEARISH'
        ? 'bg-rose-400'
        : 'bg-amber-400';

  const labelColorClass =
    meter.direction === 'BULLISH'
      ? 'text-emerald-300'
      : meter.direction === 'BEARISH'
        ? 'text-rose-300'
        : 'text-amber-300';

  return (
    <div
      data-testid="trend-strength-meter"
      data-trend-score={meter.score}
      data-trend-direction={meter.direction}
      data-trend-tier={meter.tier}
      title={`${meter.tierLabelVi} — ${meter.rationale}`}
      aria-label={`Sức mạnh xu hướng: ${meter.compactLabelVi}, ${meter.score} trên 100 (${meter.rationale})`}
      className="flex flex-col justify-center min-w-[108px]"
    >
      <span className="text-[10px] sm:text-[11px] text-slate-400 block leading-tight">
        Sức mạnh Xu hướng
      </span>
      <div className="flex items-center gap-2 mt-0.5">
        <div className="flex items-end gap-[2.5px] h-3.5" aria-hidden="true">
          {BAR_HEIGHT_CLASSES.map((hClass, idx) => {
            const active = idx < meter.segmentsActive;
            return (
              <span
                key={hClass}
                className={`w-[3.5px] rounded-[1px] transition-colors ${hClass} ${
                  active ? activeBarClass : 'bg-white/12'
                }`}
              />
            );
          })}
        </div>
        <span
          data-testid="trend-strength-score"
          className="font-mono text-xs sm:text-sm font-bold text-slate-100 tabular-nums"
        >
          {meter.score}
        </span>
        <span
          data-testid="trend-strength-label"
          className={`font-mono text-[11px] font-semibold whitespace-nowrap ${labelColorClass}`}
        >
          {meter.compactLabelVi}
        </span>
      </div>
      <span className="hidden sm:block font-mono text-[10px] text-slate-400 tabular-nums mt-0.5">
        ADX {meter.adx14.toFixed(1)} · ER {meter.kaufmanEr.toFixed(2)}
      </span>
    </div>
  );
}
