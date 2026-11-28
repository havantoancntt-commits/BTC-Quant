import type { ClosedTrade } from './types';

export type StrategyHeatmapMetric = 'NET_PNL' | 'WIN_RATE' | 'EXPECTANCY';
export type StrategyHeatmapTimestampMode = 'OPENED_AT' | 'CLOSED_AT';

export interface StrategyHeatmapSlotDef {
  index: number;
  startHour: number;
  endHour: number;
  label: string;
}

export interface StrategyHeatmapDayDef {
  index: number;
  jsDay: number;
  shortLabel: string;
  fullLabel: string;
}

export interface StrategyHeatmapCell {
  id: string;
  dayIndex: number;
  dayShortLabel: string;
  dayFullLabel: string;
  slotIndex: number;
  slotLabel: string;
  startHour: number;
  endHour: number;
  tradeCount: number;
  wins: number;
  losses: number;
  breakevens: number;
  longCount: number;
  shortCount: number;
  winRatePct: number;
  netPnlUsd: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  avgPnlUsd: number;
  avgR: number;
  profitFactor: number | null;
}

export interface StrategyHeatmapAggregateTotal {
  label: string;
  tradeCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  avgPnlUsd: number;
}

export interface StrategyHeatmapSessionSummary {
  id: 'ASIA' | 'LONDON' | 'NEW_YORK' | 'ROLLOVER';
  label: string;
  utcWindow: string;
  tradeCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  avgPnlUsd: number;
}

export interface StrategyHeatmapReport {
  days: StrategyHeatmapDayDef[];
  slots: StrategyHeatmapSlotDef[];
  matrix: StrategyHeatmapCell[][];
  cells: StrategyHeatmapCell[];
  dayTotals: StrategyHeatmapAggregateTotal[];
  slotTotals: StrategyHeatmapAggregateTotal[];
  sessionSummaries: StrategyHeatmapSessionSummary[];
  bestWindow: StrategyHeatmapCell | null;
  worstWindow: StrategyHeatmapCell | null;
  mostActiveWindow: StrategyHeatmapCell | null;
  totalTrades: number;
  totalNetPnlUsd: number;
  overallWinRatePct: number;
  activeCellCount: number;
  maxAbsNetPnlUsd: number;
  maxAbsAvgPnlUsd: number;
  timezoneOffsetMinutes: number;
  timestampMode: StrategyHeatmapTimestampMode;
}

export const STRATEGY_HEATMAP_DAYS: StrategyHeatmapDayDef[] = [
  { index: 0, jsDay: 1, shortLabel: 'T2', fullLabel: 'Thứ 2' },
  { index: 1, jsDay: 2, shortLabel: 'T3', fullLabel: 'Thứ 3' },
  { index: 2, jsDay: 3, shortLabel: 'T4', fullLabel: 'Thứ 4' },
  { index: 3, jsDay: 4, shortLabel: 'T5', fullLabel: 'Thứ 5' },
  { index: 4, jsDay: 5, shortLabel: 'T6', fullLabel: 'Thứ 6' },
  { index: 5, jsDay: 6, shortLabel: 'T7', fullLabel: 'Thứ 7' },
  { index: 6, jsDay: 0, shortLabel: 'CN', fullLabel: 'Chủ Nhật' },
];

export const STRATEGY_HEATMAP_SLOTS: StrategyHeatmapSlotDef[] = Array.from(
  { length: 8 },
  (_, index) => {
    const startHour = index * 3;
    const endHour = startHour + 3;
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      index,
      startHour,
      endHour,
      label: `${pad(startHour)}–${pad(endHour)}`,
    };
  },
);

function normalizeEpochMs(rawTimestamp: number): number | null {
  if (!Number.isFinite(rawTimestamp) || rawTimestamp <= 0) return null;
  // Normalize seconds-precision timestamps (< year 5138 in seconds) to ms
  return rawTimestamp < 1e11 ? rawTimestamp * 1000 : rawTimestamp;
}

function classifyUtcSession(utcHour: number): 'ASIA' | 'LONDON' | 'NEW_YORK' | 'ROLLOVER' {
  if (utcHour >= 0 && utcHour < 8) return 'ASIA';
  if (utcHour >= 8 && utcHour < 13) return 'LONDON';
  if (utcHour >= 13 && utcHour < 21) return 'NEW_YORK';
  return 'ROLLOVER';
}

function round2(val: number): number {
  return Number(val.toFixed(2));
}

function round1(val: number): number {
  return Number(val.toFixed(1));
}

interface RawBucket {
  tradeCount: number;
  wins: number;
  losses: number;
  breakevens: number;
  longCount: number;
  shortCount: number;
  netPnlUsd: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  sumR: number;
}

function emptyBucket(): RawBucket {
  return {
    tradeCount: 0,
    wins: 0,
    losses: 0,
    breakevens: 0,
    longCount: 0,
    shortCount: 0,
    netPnlUsd: 0,
    grossProfitUsd: 0,
    grossLossUsd: 0,
    sumR: 0,
  };
}

function accumulateBucket(bucket: RawBucket, trade: ClosedTrade): void {
  const pnl = Number.isFinite(trade.pnlUsd) ? trade.pnlUsd : 0;
  const rMult = Number.isFinite(trade.rMultiple) ? trade.rMultiple : 0;

  bucket.tradeCount += 1;
  if (trade.outcome === 'WIN') {
    bucket.wins += 1;
  } else if (trade.outcome === 'LOSS') {
    bucket.losses += 1;
  } else {
    bucket.breakevens += 1;
  }

  if (trade.side === 'LONG') {
    bucket.longCount += 1;
  } else {
    bucket.shortCount += 1;
  }

  bucket.netPnlUsd += pnl;
  if (pnl > 0) {
    bucket.grossProfitUsd += pnl;
  } else if (pnl < 0) {
    bucket.grossLossUsd += Math.abs(pnl);
  }
  bucket.sumR += rMult;
}

function computeWinRate(wins: number, losses: number, total: number): number {
  const decided = wins + losses;
  if (decided > 0) return round1((wins / decided) * 100);
  if (total > 0) return round1((wins / total) * 100);
  return 0;
}

export function computeStrategyPerformanceHeatmap(params: {
  trades: ClosedTrade[];
  timezoneOffsetMinutes?: number;
  timestampMode?: StrategyHeatmapTimestampMode;
}): StrategyHeatmapReport {
  const {
    trades,
    timezoneOffsetMinutes = 420, // UTC+7 default (Vietnam / Bangkok)
    timestampMode = 'OPENED_AT',
  } = params;

  const rawGrid: RawBucket[][] = STRATEGY_HEATMAP_DAYS.map(() =>
    STRATEGY_HEATMAP_SLOTS.map(() => emptyBucket()),
  );
  const rawDayTotals: RawBucket[] = STRATEGY_HEATMAP_DAYS.map(() => emptyBucket());
  const rawSlotTotals: RawBucket[] = STRATEGY_HEATMAP_SLOTS.map(() => emptyBucket());
  const rawSessions: Record<'ASIA' | 'LONDON' | 'NEW_YORK' | 'ROLLOVER', RawBucket> = {
    ASIA: emptyBucket(),
    LONDON: emptyBucket(),
    NEW_YORK: emptyBucket(),
    ROLLOVER: emptyBucket(),
  };

  let totalTrades = 0;
  let totalWins = 0;
  let totalLosses = 0;
  let totalNetPnlUsd = 0;

  for (const trade of trades) {
    const rawTs = timestampMode === 'CLOSED_AT' ? trade.closedAt : trade.openedAt;
    const epochMs = normalizeEpochMs(rawTs);
    if (epochMs === null) continue;

    const utcDate = new Date(epochMs);
    const utcHour = utcDate.getUTCHours();
    const sessionKey = classifyUtcSession(utcHour);

    const localDate = new Date(epochMs + timezoneOffsetMinutes * 60_000);
    const jsDay = localDate.getUTCDay();
    const dayIndex = jsDay === 0 ? 6 : jsDay - 1;
    const localHour = localDate.getUTCHours();
    const slotIndex = Math.min(7, Math.max(0, Math.floor(localHour / 3)));

    accumulateBucket(rawGrid[dayIndex][slotIndex], trade);
    accumulateBucket(rawDayTotals[dayIndex], trade);
    accumulateBucket(rawSlotTotals[slotIndex], trade);
    accumulateBucket(rawSessions[sessionKey], trade);

    totalTrades += 1;
    if (trade.outcome === 'WIN') totalWins += 1;
    if (trade.outcome === 'LOSS') totalLosses += 1;
    totalNetPnlUsd += Number.isFinite(trade.pnlUsd) ? trade.pnlUsd : 0;
  }

  let maxAbsNetPnlUsd = 0;
  let maxAbsAvgPnlUsd = 0;
  const cells: StrategyHeatmapCell[] = [];

  const matrix: StrategyHeatmapCell[][] = STRATEGY_HEATMAP_DAYS.map((day, dIdx) =>
    STRATEGY_HEATMAP_SLOTS.map((slot, sIdx) => {
      const b = rawGrid[dIdx][sIdx];
      const netPnlUsd = round2(b.netPnlUsd);
      const grossProfitUsd = round2(b.grossProfitUsd);
      const grossLossUsd = round2(b.grossLossUsd);
      const avgPnlUsd = b.tradeCount > 0 ? round2(b.netPnlUsd / b.tradeCount) : 0;
      const avgR = b.tradeCount > 0 ? round2(b.sumR / b.tradeCount) : 0;
      const winRatePct = computeWinRate(b.wins, b.losses, b.tradeCount);
      const profitFactor =
        b.tradeCount === 0
          ? null
          : grossLossUsd > 0
            ? round2(grossProfitUsd / grossLossUsd)
            : grossProfitUsd > 0
              ? 99.9
              : 0;

      if (b.tradeCount > 0) {
        maxAbsNetPnlUsd = Math.max(maxAbsNetPnlUsd, Math.abs(netPnlUsd));
        maxAbsAvgPnlUsd = Math.max(maxAbsAvgPnlUsd, Math.abs(avgPnlUsd));
      }

      const cell: StrategyHeatmapCell = {
        id: `${day.shortLabel}-${slot.label}`,
        dayIndex: dIdx,
        dayShortLabel: day.shortLabel,
        dayFullLabel: day.fullLabel,
        slotIndex: sIdx,
        slotLabel: slot.label,
        startHour: slot.startHour,
        endHour: slot.endHour,
        tradeCount: b.tradeCount,
        wins: b.wins,
        losses: b.losses,
        breakevens: b.breakevens,
        longCount: b.longCount,
        shortCount: b.shortCount,
        winRatePct,
        netPnlUsd,
        grossProfitUsd,
        grossLossUsd,
        avgPnlUsd,
        avgR,
        profitFactor,
      };
      cells.push(cell);
      return cell;
    }),
  );

  const activeCells = cells.filter((c) => c.tradeCount > 0);
  const multiTradeCells = activeCells.filter((c) => c.tradeCount >= 2);
  const candidateBestPool = multiTradeCells.length > 0 ? multiTradeCells : activeCells;

  const bestWindow =
    candidateBestPool.length > 0
      ? [...candidateBestPool].sort((a, b) => {
          if (b.netPnlUsd !== a.netPnlUsd) return b.netPnlUsd - a.netPnlUsd;
          if (b.winRatePct !== a.winRatePct) return b.winRatePct - a.winRatePct;
          return b.tradeCount - a.tradeCount;
        })[0]
      : null;

  const worstCandidates = activeCells.filter((c) => !bestWindow || c.id !== bestWindow.id);
  const worstWindow =
    worstCandidates.length > 0
      ? [...worstCandidates].sort((a, b) => {
          if (a.netPnlUsd !== b.netPnlUsd) return a.netPnlUsd - b.netPnlUsd;
          if (a.winRatePct !== b.winRatePct) return a.winRatePct - b.winRatePct;
          return b.tradeCount - a.tradeCount;
        })[0]
      : null;

  const mostActiveWindow =
    activeCells.length > 0
      ? [...activeCells].sort((a, b) => {
          if (b.tradeCount !== a.tradeCount) return b.tradeCount - a.tradeCount;
          return b.netPnlUsd - a.netPnlUsd;
        })[0]
      : null;

  const dayTotals: StrategyHeatmapAggregateTotal[] = STRATEGY_HEATMAP_DAYS.map((day, idx) => {
    const b = rawDayTotals[idx];
    return {
      label: day.shortLabel,
      tradeCount: b.tradeCount,
      wins: b.wins,
      losses: b.losses,
      winRatePct: computeWinRate(b.wins, b.losses, b.tradeCount),
      netPnlUsd: round2(b.netPnlUsd),
      avgPnlUsd: b.tradeCount > 0 ? round2(b.netPnlUsd / b.tradeCount) : 0,
    };
  });

  const slotTotals: StrategyHeatmapAggregateTotal[] = STRATEGY_HEATMAP_SLOTS.map((slot, idx) => {
    const b = rawSlotTotals[idx];
    return {
      label: slot.label,
      tradeCount: b.tradeCount,
      wins: b.wins,
      losses: b.losses,
      winRatePct: computeWinRate(b.wins, b.losses, b.tradeCount),
      netPnlUsd: round2(b.netPnlUsd),
      avgPnlUsd: b.tradeCount > 0 ? round2(b.netPnlUsd / b.tradeCount) : 0,
    };
  });

  const sessionMeta: Array<{
    id: 'ASIA' | 'LONDON' | 'NEW_YORK' | 'ROLLOVER';
    label: string;
    utcWindow: string;
  }> = [
    { id: 'ASIA', label: 'Phiên Á (Tokyo / Singapore)', utcWindow: '00:00–08:00 UTC' },
    { id: 'LONDON', label: 'Phiên Âu (London Open)', utcWindow: '08:00–13:00 UTC' },
    { id: 'NEW_YORK', label: 'Phiên Mỹ & Giao thoa Âu–Mỹ', utcWindow: '13:00–21:00 UTC' },
    { id: 'ROLLOVER', label: 'Chuyển giao Cuối ngày', utcWindow: '21:00–24:00 UTC' },
  ];

  const sessionSummaries: StrategyHeatmapSessionSummary[] = sessionMeta.map((meta) => {
    const b = rawSessions[meta.id];
    return {
      id: meta.id,
      label: meta.label,
      utcWindow: meta.utcWindow,
      tradeCount: b.tradeCount,
      wins: b.wins,
      losses: b.losses,
      winRatePct: computeWinRate(b.wins, b.losses, b.tradeCount),
      netPnlUsd: round2(b.netPnlUsd),
      avgPnlUsd: b.tradeCount > 0 ? round2(b.netPnlUsd / b.tradeCount) : 0,
    };
  });

  return {
    days: STRATEGY_HEATMAP_DAYS,
    slots: STRATEGY_HEATMAP_SLOTS,
    matrix,
    cells,
    dayTotals,
    slotTotals,
    sessionSummaries,
    bestWindow,
    worstWindow,
    mostActiveWindow,
    totalTrades,
    totalNetPnlUsd: round2(totalNetPnlUsd),
    overallWinRatePct: computeWinRate(totalWins, totalLosses, totalTrades),
    activeCellCount: activeCells.length,
    maxAbsNetPnlUsd: round2(maxAbsNetPnlUsd),
    maxAbsAvgPnlUsd: round2(maxAbsAvgPnlUsd),
    timezoneOffsetMinutes,
    timestampMode,
  };
}

/**
 * Returns normalized signed intensity in [-100, +100] for heatmap coloring.
 * 0 trades always yields 0.
 */
export function computeHeatmapCellSignedIntensity(
  cell: StrategyHeatmapCell,
  metric: StrategyHeatmapMetric,
  maxAbsNetPnlUsd: number,
  maxAbsAvgPnlUsd: number,
): number {
  if (cell.tradeCount === 0) return 0;

  if (metric === 'NET_PNL') {
    const denom = Math.max(1e-6, maxAbsNetPnlUsd);
    return Math.max(-100, Math.min(100, Math.round((cell.netPnlUsd / denom) * 100)));
  }

  if (metric === 'EXPECTANCY') {
    const denom = Math.max(1e-6, maxAbsAvgPnlUsd);
    return Math.max(-100, Math.min(100, Math.round((cell.avgPnlUsd / denom) * 100)));
  }

  // WIN_RATE: centered around 50% break-even pivot
  const centered = (cell.winRatePct - 50) * 2;
  return Math.max(-100, Math.min(100, Math.round(centered)));
}
