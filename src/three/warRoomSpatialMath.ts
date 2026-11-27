import type {
  AgentId,
  Candle,
  LiquidationHeatmapSummary,
  OrderbookLevel,
  PendingAutoOrder,
  PipelineCycle,
  PipelineStage,
  Position,
} from '../engine/types';

export type CameraPreset =
  | 'overview'
  | 'btc_core'
  | 'risk_desk'
  | 'command_wall'
  | 'agent_focus';

export type HologramLayerMode = 'ALL' | 'ORDERFLOW' | 'MINIMAL';

export interface DepthBar3D {
  side: 'BID' | 'ASK';
  index: number;
  price: number;
  qtyBtc: number;
  notionalUsd: number;
  normalizedHeight: number;
  intensity: number;
  distanceBps: number;
}

export interface PriceOrbitLevel {
  kind:
    | 'SPOT_PRICE'
    | 'ENTRY'
    | 'STOP_LOSS'
    | 'TP1'
    | 'TP2'
    | 'PULLBACK_LIMIT'
    | 'SHORT_LIQ_MAGNET'
    | 'LONG_LIQ_MAGNET';
  label: string;
  price: number;
  yWorld: number;
  radius: number;
  colorHex: number;
  opacity: number;
}

export interface AiDirectorShot {
  preset: CameraPreset;
  agentId: AgentId | null;
  reason: string;
}

export interface ScreenProjectionBox {
  x: number;
  y: number;
  visible: boolean;
}

/**
 * Computes normalized 3D Orderbook Depth bars (Bid emerald towers vs Ask rose towers)
 * anchored cleanly around the central BTC Core. Never produces NaN/Infinity.
 */
export function computeOrderbook3DBars(params: {
  bids?: OrderbookLevel[];
  asks?: OrderbookLevel[];
  referencePrice: number;
  barCount?: number;
}): {
  bids: DepthBar3D[];
  asks: DepthBar3D[];
  maxNotionalUsd: number;
  imbalanceRatio: number;
} {
  const barCount = Math.max(4, Math.min(16, Math.floor(params.barCount ?? 10)));
  const refPx =
    Number.isFinite(params.referencePrice) && params.referencePrice > 0
      ? params.referencePrice
      : 92000;

  const cleanBids = (params.bids ?? [])
    .filter((b) => Number.isFinite(b.price) && b.price > 0 && Number.isFinite(b.qty) && b.qty > 0)
    .slice(0, barCount);
  const cleanAsks = (params.asks ?? [])
    .filter((a) => Number.isFinite(a.price) && a.price > 0 && Number.isFinite(a.qty) && a.qty > 0)
    .slice(0, barCount);

  // If exchange depth is unavailable (e.g., Simulation scenario before SSE), synthesize clean symmetric baseline rings marked mild
  const effectiveBids: OrderbookLevel[] =
    cleanBids.length > 0
      ? cleanBids
      : Array.from({ length: barCount }, (_, i) => {
          const price = Number((refPx * (1 - (i + 1) * 0.00045)).toFixed(2));
          const qty = Number((1.4 + ((i * 17) % 9) * 0.35).toFixed(3));
          return { price, qty, total: Number((price * qty).toFixed(2)) };
        });

  const effectiveAsks: OrderbookLevel[] =
    cleanAsks.length > 0
      ? cleanAsks
      : Array.from({ length: barCount }, (_, i) => {
          const price = Number((refPx * (1 + (i + 1) * 0.00045)).toFixed(2));
          const qty = Number((1.4 + ((i * 19) % 9) * 0.35).toFixed(3));
          return { price, qty, total: Number((price * qty).toFixed(2)) };
        });

  const rawBidNotionals = effectiveBids.map((b) => b.price * b.qty);
  const rawAskNotionals = effectiveAsks.map((a) => a.price * a.qty);
  const maxNotionalUsd = Math.max(
    1,
    ...rawBidNotionals,
    ...rawAskNotionals,
  );

  const sumBid = rawBidNotionals.reduce((s, v) => s + v, 0);
  const sumAsk = rawAskNotionals.reduce((s, v) => s + v, 0);
  const totalDepth = sumBid + sumAsk;
  const imbalanceRatio = totalDepth > 0 ? (sumBid - sumAsk) / totalDepth : 0;

  const mapLevel = (
    lvl: OrderbookLevel,
    idx: number,
    side: 'BID' | 'ASK',
  ): DepthBar3D => {
    const notionalUsd = lvl.price * lvl.qty;
    const ratio = Math.min(1, Math.max(0.08, notionalUsd / maxNotionalUsd));
    const distanceBps = Math.abs(((lvl.price - refPx) / refPx) * 10000);
    return {
      side,
      index: idx,
      price: lvl.price,
      qtyBtc: lvl.qty,
      notionalUsd,
      normalizedHeight: Number((0.18 + ratio * 1.42).toFixed(4)),
      intensity: Number((0.35 + ratio * 0.65).toFixed(4)),
      distanceBps: Number(distanceBps.toFixed(1)),
    };
  };

  return {
    bids: effectiveBids.map((b, i) => mapLevel(b, i, 'BID')),
    asks: effectiveAsks.map((a, i) => mapLevel(a, i, 'ASK')),
    maxNotionalUsd,
    imbalanceRatio: Number(imbalanceRatio.toFixed(4)),
  };
}

/**
 * Maps live Spot Price, Active Position (Entry, SL, TP1, TP2), Pending Maker Limit,
 * and Top Liquidation Magnet Clusters into bounded 3D orbital torus levels around the BTC Core.
 */
export function computePriceOrbitLevels(params: {
  candles: Candle[];
  currentPrice: number;
  activePosition?: Position | null;
  pendingAutoOrder?: PendingAutoOrder | null;
  liquidationHeatmap?: LiquidationHeatmapSummary | null;
}): PriceOrbitLevel[] {
  const { candles, currentPrice, activePosition, pendingAutoOrder, liquidationHeatmap } = params;
  const refPrice =
    Number.isFinite(currentPrice) && currentPrice > 0
      ? currentPrice
      : candles[candles.length - 1]?.close ?? 92000;

  const recent = candles.slice(-24);
  const pricesToSpan: number[] = [refPrice];
  for (const c of recent) {
    if (Number.isFinite(c.low) && c.low > 0) pricesToSpan.push(c.low);
    if (Number.isFinite(c.high) && c.high > 0) pricesToSpan.push(c.high);
  }
  if (activePosition) {
    pricesToSpan.push(
      activePosition.entryPrice,
      activePosition.stopLoss,
      activePosition.takeProfit1,
      activePosition.takeProfit2,
    );
  }
  if (pendingAutoOrder && pendingAutoOrder.limitPrice > 0) {
    pricesToSpan.push(pendingAutoOrder.limitPrice);
  }
  if (liquidationHeatmap && liquidationHeatmap.magnetIntensity > 0) {
    if (liquidationHeatmap.nearestShortLiqPrice > 0) {
      pricesToSpan.push(liquidationHeatmap.nearestShortLiqPrice);
    }
    if (liquidationHeatmap.nearestLongLiqPrice > 0) {
      pricesToSpan.push(liquidationHeatmap.nearestLongLiqPrice);
    }
  }

  const minPx = Math.min(...pricesToSpan);
  const maxPx = Math.max(...pricesToSpan);
  const span = Math.max(maxPx - minPx, refPrice * 0.004, 1);

  const mapPriceToY = (px: number): number => {
    const t = Math.min(1.08, Math.max(-0.08, (px - minPx) / span));
    return Number((0.46 + Math.min(1, Math.max(0, t)) * 2.24).toFixed(4));
  };

  const levels: PriceOrbitLevel[] = [
    {
      kind: 'SPOT_PRICE',
      label: 'BTC Spot',
      price: refPrice,
      yWorld: mapPriceToY(refPrice),
      radius: 2.86,
      colorHex: 0x38bdf8,
      opacity: 0.55,
    },
  ];

  if (activePosition) {
    const isLong = activePosition.side === 'LONG';
    levels.push(
      {
        kind: 'ENTRY',
        label: `Entry ${activePosition.side}`,
        price: activePosition.entryPrice,
        yWorld: mapPriceToY(activePosition.entryPrice),
        radius: 2.74,
        colorHex: isLong ? 0x10b981 : 0xf43f5e,
        opacity: 0.78,
      },
      {
        kind: 'STOP_LOSS',
        label: 'Stop Loss',
        price: activePosition.stopLoss,
        yWorld: mapPriceToY(activePosition.stopLoss),
        radius: 2.94,
        colorHex: 0xef4444,
        opacity: 0.72,
      },
      {
        kind: 'TP1',
        label: 'TP1',
        price: activePosition.takeProfit1,
        yWorld: mapPriceToY(activePosition.takeProfit1),
        radius: 2.66,
        colorHex: 0x34d399,
        opacity: 0.68,
      },
      {
        kind: 'TP2',
        label: 'TP2',
        price: activePosition.takeProfit2,
        yWorld: mapPriceToY(activePosition.takeProfit2),
        radius: 2.58,
        colorHex: 0x2dd4bf,
        opacity: 0.62,
      },
    );
  } else if (pendingAutoOrder && pendingAutoOrder.limitPrice > 0) {
    levels.push({
      kind: 'PULLBACK_LIMIT',
      label: `Pullback ${pendingAutoOrder.side}`,
      price: pendingAutoOrder.limitPrice,
      yWorld: mapPriceToY(pendingAutoOrder.limitPrice),
      radius: 2.76,
      colorHex: 0x38bdf8,
      opacity: 0.78,
    });
  }

  if (liquidationHeatmap && liquidationHeatmap.magnetIntensity > 0) {
    if (liquidationHeatmap.nearestShortLiqPrice > 0) {
      levels.push({
        kind: 'SHORT_LIQ_MAGNET',
        label: 'Short Liq Magnet',
        price: liquidationHeatmap.nearestShortLiqPrice,
        yWorld: mapPriceToY(liquidationHeatmap.nearestShortLiqPrice),
        radius: 3.12,
        colorHex: 0x22d3ee,
        opacity: Math.min(0.82, 0.35 + liquidationHeatmap.magnetIntensity / 180),
      });
    }
    if (liquidationHeatmap.nearestLongLiqPrice > 0) {
      levels.push({
        kind: 'LONG_LIQ_MAGNET',
        label: 'Long Liq Magnet',
        price: liquidationHeatmap.nearestLongLiqPrice,
        yWorld: mapPriceToY(liquidationHeatmap.nearestLongLiqPrice),
        radius: 3.12,
        colorHex: 0xf59e0b,
        opacity: Math.min(0.82, 0.35 + liquidationHeatmap.magnetIntensity / 180),
      });
    }
  }

  return levels;
}

const STAGE_DIRECTOR_AGENT: Record<PipelineStage, AgentId> = {
  INGEST_MARKET: 'macro_scout',
  QUANT_CONFLUENCE: 'quant_analyst',
  ORDERFLOW_SCAN: 'orderflow_radar',
  LIQUIDITY_HUNT: 'liquidity_hunter',
  REGIME_AUDIT: 'regime_sentinel',
  STRATEGY_SYNTHESIS: 'strategy_architect',
  RISK_VETO_GATE: 'risk_guardian',
  EXECUTION_SYNC: 'execution_commander',
};

/**
 * Intelligent AI Camera Director: automatically frames the highest-information
 * vantage point for the current pipeline phase, debate tension, or execution state.
 */
export function selectAiDirectorShot(params: {
  activeStage: PipelineStage;
  cycle: PipelineCycle | null;
  hasActivePosition: boolean;
  positionSide: 'LONG' | 'SHORT' | null;
}): AiDirectorShot {
  const { activeStage, cycle, hasActivePosition, positionSide } = params;

  if (cycle?.debate?.criticalVetoTriggered && activeStage === 'RISK_VETO_GATE') {
    return {
      preset: 'risk_desk',
      agentId: 'risk_guardian',
      reason: 'Risk Guardian vừa kích hoạt Cổng Veto bảo vệ vốn.',
    };
  }

  if (
    activeStage === 'EXECUTION_SYNC' &&
    (cycle?.actionTaken === 'OPEN_LONG' ||
      cycle?.actionTaken === 'OPEN_SHORT' ||
      hasActivePosition)
  ) {
    return {
      preset: 'btc_core',
      agentId: null,
      reason: hasActivePosition
        ? `Theo dõi trực tiếp Lõi BTC & vùng TP/SL vị thế ${positionSide ?? ''}.`
        : `Tín hiệu ${cycle?.actionTaken} — chuyển góc nhìn vào Lõi BTC & Sổ lệnh.`,
    };
  }

  if (activeStage === 'STRATEGY_SYNTHESIS') {
    return {
      preset: 'command_wall',
      agentId: null,
      reason: 'Tổng hợp ma trận 8 Agents trên Bảng Tác chiến Trung tâm.',
    };
  }

  if (activeStage === 'INGEST_MARKET') {
    return {
      preset: 'overview',
      agentId: null,
      reason: 'Toàn cảnh Hội trường 8 Agents & Dòng chảy Thanh khoản.',
    };
  }

  const stageAgent = STAGE_DIRECTOR_AGENT[activeStage];
  return {
    preset: 'agent_focus',
    agentId: stageAgent,
    reason: `Đang theo sát tác vụ của ${stageAgent}.`,
  };
}

/**
 * Clamps projected 3D screen-space tooltip coordinates cleanly inside the viewport
 * so floating spatial inspection cards never clip outside edges.
 */
export function clampSpatialTooltipCoords(params: {
  ndcX: number;
  ndcY: number;
  ndcZ: number;
  viewportWidth: number;
  viewportHeight: number;
  cardWidth?: number;
  cardHeight?: number;
}): ScreenProjectionBox {
  const { ndcX, ndcY, ndcZ, viewportWidth, viewportHeight } = params;
  const w = Math.max(320, viewportWidth);
  const h = Math.max(240, viewportHeight);
  const cardW = params.cardWidth ?? 252;
  const cardH = params.cardHeight ?? 116;

  if (!Number.isFinite(ndcX) || !Number.isFinite(ndcY) || !Number.isFinite(ndcZ) || ndcZ > 1 || ndcZ < -1) {
    return { x: 0, y: 0, visible: false };
  }

  const rawX = (ndcX * 0.5 + 0.5) * w;
  const rawY = (-ndcY * 0.5 + 0.5) * h;

  const pad = 16;
  const x = Math.min(w - cardW - pad, Math.max(pad, rawX + 18));
  const y = Math.min(h - cardH - 92, Math.max(82, rawY - cardH * 0.5));

  return {
    x: Math.round(x),
    y: Math.round(y),
    visible: true,
  };
}
