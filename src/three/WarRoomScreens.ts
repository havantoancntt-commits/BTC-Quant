import * as THREE from 'three';
import { getTimeframeMeta } from '../engine/indicators';
import type {
  AgentId,
  AgentSignal,
  AutoTradeProfile,
  Candle,
  LiquidationHeatmapSummary,
  PendingAutoOrder,
  PipelineCycle,
  PipelineStage,
  TechnicalIndicators,
  TimeframeKey,
} from '../engine/types';

export interface ScreenRenderData {
  candles: Candle[];
  indicators?: TechnicalIndicators;
  cycle: PipelineCycle | null;
  activeStage: PipelineStage;
  selectedAgentId: AgentId | null;
  hasActivePosition: boolean;
  positionSide: 'LONG' | 'SHORT' | null;
  pendingAutoOrder?: PendingAutoOrder | null;
  liquidationHeatmap?: LiquidationHeatmapSummary | null;
  orderbookImbalanceRatio?: number;
  tradingTimeframe?: TimeframeKey;
  autoExecute?: boolean;
  autoTradeProfile?: AutoTradeProfile;
}

const AGENT_SHORT_TITLES: Record<AgentId, string> = {
  macro_scout: '01 · TRINH SÁT VĨ MÔ',
  quant_analyst: '02 · PHÂN TÍCH ĐỊNH LƯỢNG',
  orderflow_radar: '03 · RADAR SỔ LỆNH',
  liquidity_hunter: '04 · THỢ SĂN THANH KHOẢN',
  regime_sentinel: '05 · GIÁM SÁT CHẾ ĐỘ',
  strategy_architect: '06 · KIẾN TRÚC CHIẾN LƯỢC',
  risk_guardian: '07 · KHIÊN RỦI RO',
  execution_commander: '08 · CHỈ HUY KHỚP LỆNH',
};

const STAGE_INDEX_LABEL: Record<PipelineStage, string> = {
  INGEST_MARKET: '01/08 · THU THẬP VĨ MÔ',
  QUANT_CONFLUENCE: '02/08 · HỘI TỤ ĐỊNH LƯỢNG',
  ORDERFLOW_SCAN: '03/08 · QUÉT SỔ LỆNH DEPTH',
  LIQUIDITY_HUNT: '04/08 · SĂN THANH KHOẢN & FVG',
  REGIME_AUDIT: '05/08 · KIỂM TOÁN CHẾ ĐỘ ER/Z',
  STRATEGY_SYNTHESIS: '06/08 · THIẾT KẾ PLAYBOOK',
  RISK_VETO_GATE: '07/08 · CỔNG CHẶN RISK GUARDIAN',
  EXECUTION_SYNC: '08/08 · ĐỒNG BỘ KHỚP LỆNH',
};

const AGENT_ORDER: AgentId[] = [
  'macro_scout',
  'quant_analyst',
  'orderflow_radar',
  'liquidity_hunter',
  'regime_sentinel',
  'strategy_architect',
  'risk_guardian',
  'execution_commander',
];

function hexCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

function directionColors(dir: AgentSignal['direction'] | undefined): {
  bg: string;
  fg: string;
  label: string;
} {
  switch (dir) {
    case 'LONG':
      return { bg: 'rgba(16, 185, 129, 0.22)', fg: '#34d399', label: 'LONG' };
    case 'SHORT':
      return { bg: 'rgba(244, 63, 94, 0.22)', fg: '#fb7185', label: 'SHORT' };
    case 'VETO':
      return { bg: 'rgba(239, 68, 68, 0.28)', fg: '#f87171', label: 'VETO' };
    case 'UNAVAILABLE':
      return { bg: 'rgba(100, 116, 139, 0.22)', fg: '#94a3b8', label: 'N/A' };
    default:
      return { bg: 'rgba(148, 163, 184, 0.16)', fg: '#cbd5e1', label: 'NEUTRAL' };
  }
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 4 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

export function createWorkstationScreenSurface(maxAnisotropy: number): {
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return { canvas, texture };
}

export function paintAgentWorkstationScreen(
  canvas: HTMLCanvasElement,
  texture: THREE.CanvasTexture,
  agentId: AgentId,
  accentHex: number,
  isActiveStage: boolean,
  isSelected: boolean,
  data: ScreenRenderData,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const accent = hexCss(accentHex);
  const sig = data.cycle?.signals[agentId];
  const dirStyle = directionColors(sig?.direction);

  // Dark cockpit obsidian glass surface
  const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
  bgGrad.addColorStop(0, '#070d19');
  bgGrad.addColorStop(1, '#0b1324');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle architectural grid lines
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  for (let x = 32; x < w; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 48);
    ctx.lineTo(x, h - 14);
    ctx.stroke();
  }
  for (let y = 64; y < h; y += 44) {
    ctx.beginPath();
    ctx.moveTo(14, y);
    ctx.lineTo(w - 14, y);
    ctx.stroke();
  }

  // Outer active border glow
  ctx.strokeStyle = isActiveStage || isSelected ? accent : 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = isActiveStage || isSelected ? 4 : 2;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  // Top Header Strip
  ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
  ctx.fillRect(6, 6, w - 12, 46);
  ctx.fillStyle = accent;
  ctx.fillRect(6, 6, 8, 46);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(AGENT_SHORT_TITLES[agentId], 24, 29);

  // Direction badge top-right
  ctx.fillStyle = dirStyle.bg;
  ctx.beginPath();
  ctx.roundRect(w - 118, 14, 102, 30, 6);
  ctx.fill();
  ctx.strokeStyle = dirStyle.fg;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = dirStyle.fg;
  ctx.font = '700 15px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(dirStyle.label, w - 67, 29);
  ctx.textAlign = 'left';

  // Confidence / Score gauge row
  const conf = sig?.confidence ?? 0;
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 13px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(`ĐỘ HỘI TỤ: ${conf}%`, 20, 74);
  if (isActiveStage) {
    ctx.fillStyle = accent;
    ctx.textAlign = 'right';
    ctx.fillText('ĐANG XỬ LÝ TÁC VỤ', w - 20, 74);
    ctx.textAlign = 'left';
  }

  // Progress bar
  ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
  ctx.beginPath();
  ctx.roundRect(20, 88, w - 40, 12, 6);
  ctx.fill();
  const barWidth = Math.max(8, ((w - 40) * Math.min(100, Math.max(0, conf))) / 100);
  ctx.fillStyle =
    sig?.direction === 'VETO'
      ? '#ef4444'
      : sig?.direction === 'LONG'
        ? '#10b981'
        : sig?.direction === 'SHORT'
          ? '#f43f5e'
          : accent;
  ctx.beginPath();
  ctx.roundRect(20, 88, barWidth, 12, 6);
  ctx.fill();

  // 3 Live Quantitative Metrics Cards
  const metrics = sig?.metrics?.slice(0, 3) ?? [
    { label: 'Trạng thái', value: 'Chờ chu kỳ' },
    { label: 'Dữ liệu', value: '--' },
    { label: 'Tín hiệu', value: 'IDLE' },
  ];
  const cardW = (w - 56) / 3;
  metrics.forEach((m, i) => {
    const cx = 20 + i * (cardW + 8);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cx, 114, cardW, 64, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 12px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(fitText(ctx, m.label, cardW - 14), cx + 10, 132);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 15px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(fitText(ctx, m.value, cardW - 14), cx + 10, 158);
  });

  // Mini live candle/sparkline strip on middle-bottom
  const sparkCandles = data.candles.slice(-24);
  if (sparkCandles.length > 2) {
    const sx = 20;
    const sy = 190;
    const sw = w - 40;
    const sh = 50;
    ctx.fillStyle = 'rgba(8, 13, 25, 0.85)';
    ctx.beginPath();
    ctx.roundRect(sx, sy, sw, sh, 6);
    ctx.fill();

    const lo = Math.min(...sparkCandles.map((c) => c.low));
    const hi = Math.max(...sparkCandles.map((c) => c.high));
    const span = Math.max(hi - lo, 1);

    ctx.beginPath();
    sparkCandles.forEach((c, idx) => {
      const px = sx + 8 + (idx / (sparkCandles.length - 1)) * (sw - 16);
      const py = sy + sh - 8 - ((c.close - lo) / span) * (sh - 16);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Debate challenge/support footer or concise job summary
  const debateTurn = data.cycle?.debate?.turns.find(
    (t) => t.challenger === agentId || t.target === agentId,
  );
  if (debateTurn) {
    const isChallenge = debateTurn.stance !== 'SUPPORT';
    const badgeColor =
      debateTurn.stance === 'VETO_TRIGGER'
        ? '#f87171'
        : isChallenge
          ? '#fbbf24'
          : '#34d399';
    ctx.fillStyle =
      debateTurn.stance === 'VETO_TRIGGER'
        ? 'rgba(239, 68, 68, 0.16)'
        : isChallenge
          ? 'rgba(245, 158, 11, 0.14)'
          : 'rgba(16, 185, 129, 0.14)';
    ctx.beginPath();
    ctx.roundRect(20, 250, w - 40, 52, 8);
    ctx.fill();
    ctx.strokeStyle = badgeColor;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = badgeColor;
    ctx.font = '700 13px ui-monospace, SFMono-Regular, monospace';
    const tag =
      debateTurn.stance === 'VETO_TRIGGER'
        ? `VETO (${debateTurn.impactScore}đ)`
        : isChallenge
          ? `PHẢN BIỆN (${debateTurn.impactScore}đ)`
          : `ỦNG HỘ (+${debateTurn.impactScore}đ)`;
    ctx.fillText(fitText(ctx, `${tag} · ${debateTurn.title}`, w - 60), 30, 268);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '500 12px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(fitText(ctx, debateTurn.argument, w - 60), 30, 289);
  } else {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.beginPath();
    ctx.roundRect(20, 250, w - 40, 52, 8);
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 13px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(
      fitText(ctx, sig?.summary ?? 'Đang sẵn sàng tiếp nhận dữ liệu BTC/USDT...', w - 60),
      30,
      276,
    );
  }

  texture.needsUpdate = true;
}

export function createMasterCommandWallSurface(maxAnisotropy: number): {
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 720;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return { canvas, texture };
}

export function paintMasterCommandWall(
  canvas: HTMLCanvasElement,
  texture: THREE.CanvasTexture,
  agentColors: Record<AgentId, number>,
  activeStageAgent: AgentId,
  data: ScreenRenderData,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const cycle = data.cycle;
  const ind = data.indicators;

  // Deep Slate Command Surface
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#050912');
  bg.addColorStop(0.5, '#09101f');
  bg.addColorStop(1, '#050912');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle horizontal & vertical telemetry grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
  ctx.lineWidth = 1;
  for (let x = 60; x < w; x += 80) {
    ctx.beginPath();
    ctx.moveTo(x, 76);
    ctx.lineTo(x, h - 24);
    ctx.stroke();
  }
  for (let y = 100; y < h; y += 64) {
    ctx.beginPath();
    ctx.moveTo(24, y);
    ctx.lineTo(w - 24, y);
    ctx.stroke();
  }

  // Outer luxury hairline frame
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  // Top Header Bar
  ctx.fillStyle = 'rgba(12, 18, 30, 0.96)';
  ctx.fillRect(10, 10, w - 20, 66);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(10, 10, 12, 66);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 24px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    fitText(ctx, 'TRUNG TÂM TÁC CHIẾN & PHẢN BIỆN 8 ROBOT ĐỊNH LƯỢNG', 840),
    36,
    43,
  );

  // Header status badges on right
  const tfMeta = getTimeframeMeta(data.tradingTimeframe);
  const stageText = STAGE_INDEX_LABEL[data.activeStage];
  const regimeText = cycle?.regime ?? 'ĐANG KHỞI TẠO CHU KỲ';
  const dataStatus = ind?.dataStatus ?? 'SIMULATED_DATA';
  const statusFg =
    dataStatus === 'LIVE_DATA'
      ? '#34d399'
      : dataStatus === 'SIMULATED_DATA'
        ? '#fbbf24'
        : '#f87171';

  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 17px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(
    fitText(
      ctx,
      `CHU KỲ #${cycle?.cycleId ?? 0} · ${stageText} · ${regimeText.toUpperCase()}`,
      720,
    ),
    w - 295,
    43,
  );

  ctx.fillStyle = statusFg;
  ctx.font = '700 18px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(`${tfMeta.shortLabel} · ${dataStatus}`, w - 32, 43);
  ctx.textAlign = 'left';

  // Panel Geometry
  const panelTop = 94;
  const panelHeight = h - 114;
  const leftX = 24;
  const leftW = 560;
  const centerX = 602;
  const centerW = 736;
  const rightX = 1356;
  const rightW = 540;

  // =========================================================================
  // LEFT PANEL: BTC/USDT Candlestick Chart & Quant Indicators
  // =========================================================================
  ctx.fillStyle = 'rgba(11, 17, 31, 0.9)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(leftX, panelTop, leftW, panelHeight, 12);
  ctx.fill();
  ctx.stroke();

  const lastCandle = data.candles[data.candles.length - 1];
  const firstCandle = data.candles[Math.max(0, data.candles.length - tfMeta.barsPer24h)];
  const curPrice = lastCandle?.close ?? 0;
  const chgPct =
    firstCandle && firstCandle.open > 0
      ? ((curPrice - firstCandle.open) / firstCandle.open) * 100
      : 0;

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 16px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    fitText(
      ctx,
      `THỊ TRƯỜNG BTC/USDT (${tfMeta.shortLabel} · ${tfMeta.groupLabel.toUpperCase()}) & CHỈ BÁO NHÂN QUẢ`,
      leftW - 40,
    ),
    leftX + 20,
    panelTop + 26,
  );

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 34px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(
    curPrice > 0 ? `$${curPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '--',
    leftX + 20,
    panelTop + 66,
  );
  ctx.fillStyle = chgPct >= 0 ? '#34d399' : '#fb7185';
  ctx.font = '700 22px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(`${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%`, leftX + 255, panelTop + 66);

  // Live Orderbook Bid/Ask Imbalance micro-bar inside Left Panel header
  const imbRatio = data.orderbookImbalanceRatio ?? ind?.orderbookImbalance ?? 0;
  const bidShare = Math.min(0.85, Math.max(0.15, 0.5 + imbRatio * 0.5));
  const obX = leftX + 388;
  const obY = panelTop + 56;
  const obW = leftW - 408;
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(
    `DEPTH ${(bidShare * 100).toFixed(0)}% BID`,
    leftX + leftW - 20,
    panelTop + 47,
  );
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f43f5e';
  ctx.beginPath();
  ctx.roundRect(obX, obY, obW, 12, 4);
  ctx.fill();
  ctx.fillStyle = '#10b981';
  ctx.beginPath();
  ctx.roundRect(obX, obY, Math.max(8, obW * bidShare), 12, 4);
  ctx.fill();

  // Candlestick plot box
  const chartX = leftX + 20;
  const chartY = panelTop + 100;
  const chartW = leftW - 40;
  const chartH = 290;
  ctx.fillStyle = 'rgba(5, 9, 18, 0.92)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.beginPath();
  ctx.roundRect(chartX, chartY, chartW, chartH, 8);
  ctx.fill();
  ctx.stroke();

  const chartBars = data.candles.slice(-34);
  if (chartBars.length > 2) {
    const minL = Math.min(...chartBars.map((c) => c.low));
    const maxH = Math.max(...chartBars.map((c) => c.high));
    const rng = Math.max(maxH - minL, 1);
    const barStep = (chartW - 24) / chartBars.length;

    // Horizontal reference dashed lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.setLineDash([5, 6]);
    for (let g = 1; g <= 3; g++) {
      const gy = chartY + (chartH * g) / 4;
      ctx.beginPath();
      ctx.moveTo(chartX + 8, gy);
      ctx.lineTo(chartX + chartW - 8, gy);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Draw candles
    chartBars.forEach((c, idx) => {
      const xCenter = chartX + 12 + idx * barStep + barStep * 0.5;
      const yHigh = chartY + 14 + ((maxH - c.high) / rng) * (chartH - 28);
      const yLow = chartY + 14 + ((maxH - c.low) / rng) * (chartH - 28);
      const yOpen = chartY + 14 + ((maxH - c.open) / rng) * (chartH - 28);
      const yClose = chartY + 14 + ((maxH - c.close) / rng) * (chartH - 28);
      const isBull = c.close >= c.open;
      const col = isBull ? '#10b981' : '#f43f5e';

      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(xCenter, yHigh);
      ctx.lineTo(xCenter, yLow);
      ctx.stroke();

      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(3, Math.abs(yClose - yOpen));
      ctx.fillStyle = col;
      ctx.fillRect(xCenter - barStep * 0.3, bodyTop, barStep * 0.6, bodyH);
    });

    // Draw simple EMA-like moving average line across chartBars
    ctx.beginPath();
    let ema = chartBars[0].close;
    const k = 2 / 10;
    chartBars.forEach((c, idx) => {
      ema = c.close * k + ema * (1 - k);
      const px = chartX + 12 + idx * barStep + barStep * 0.5;
      const py = chartY + 14 + ((maxH - ema) / rng) * (chartH - 28);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // 6 Quant Metric Cells under chart (2 rows x 3 cols)
  const rsiDivTag =
    ind?.rsiDivergence && ind.rsiDivergence !== 'NONE'
      ? ` · ${ind.rsiDivergence === 'BULL_DIV' ? 'DIV+' : 'DIV-'}`
      : '';
  const atrExpVal = ind?.atrExpansionRatio ?? 1;
  const qMetrics = [
    { k: 'KAUFMAN ER', v: ind ? ind.kaufmanEr.toFixed(2) : '--' },
    { k: 'Z-SCORE 20', v: ind ? `${ind.priceZScore20 >= 0 ? '+' : ''}${ind.priceZScore20.toFixed(2)}σ` : '--' },
    { k: 'BB PERCENTILE', v: ind ? `${ind.bbPercentile}%` : '--' },
    { k: 'SMC FVG', v: ind ? ind.fvgSignal : '--' },
    { k: 'RSI14 / ADX14', v: ind ? `${ind.rsi14.toFixed(0)} / ${ind.adx14.toFixed(0)}${rsiDivTag}` : '--' },
    { k: 'ATR & EXPANSION', v: ind ? `${ind.atrPct.toFixed(2)}% · ×${atrExpVal.toFixed(2)}` : '--' },
  ];
  const qW = (leftW - 56) / 3;
  qMetrics.forEach((item, idx) => {
    const row = Math.floor(idx / 3);
    const col = idx % 3;
    const bx = leftX + 20 + col * (qW + 8);
    const by = panelTop + 408 + row * 94;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.beginPath();
    ctx.roundRect(bx, by, qW, 82, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 13px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(item.k, bx + 12, by + 24);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 20px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(fitText(ctx, item.v, qW - 22), bx + 12, by + 56);
  });

  // =========================================================================
  // CENTER PANEL: 8-Robot Council Voting Matrix + Live Adversarial Debate
  // =========================================================================
  ctx.fillStyle = 'rgba(11, 17, 31, 0.92)';
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(centerX, panelTop, centerW, panelHeight, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f59e0b';
  ctx.font = '700 16px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('HỘI ĐỒNG 8 ROBOT & PHẢN BIỆN', centerX + 22, panelTop + 26);

  const debate = cycle?.debate;
  const intel = cycle?.councilIntelligence;
  if (debate) {
    const deltaSign = debate.scoreDelta >= 0 ? '+' : '';
    const gradeTag = intel ? `[HẠNG ${intel.setupGrade}] ` : '';
    const scoreText = `${gradeTag}${debate.preDebateScore}đ → ${deltaSign}${debate.scoreDelta}đ = ${debate.postDebateScore}/100`;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
    ctx.strokeStyle =
      intel?.setupGrade === 'S+'
        ? 'rgba(16, 185, 129, 0.7)'
        : intel?.setupGrade === 'A'
          ? 'rgba(56, 189, 248, 0.6)'
          : 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(centerX + centerW - 356, panelTop + 11, 334, 30, 6);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle =
      intel?.setupGrade === 'S+' ? '#34d399' : intel?.setupGrade === 'A' ? '#38bdf8' : '#f8fafc';
    ctx.font = '700 15px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(fitText(ctx, scoreText, 318), centerX + centerW - 189, panelTop + 26);
    ctx.textAlign = 'left';
  }

  // 8 Agent Voting Grid (2 cols x 4 rows)
  const cellW = (centerW - 56) / 2;
  const cellH = 58;
  const effWeights = intel?.effectiveWeightsPct;
  AGENT_ORDER.forEach((aId, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const ax = centerX + 22 + col * (cellW + 12);
    const ay = panelTop + 52 + row * (cellH + 8);
    const sig = cycle?.signals[aId];
    const dStyle = directionColors(sig?.direction);
    const aHex = hexCss(agentColors[aId]);
    const isAct = aId === activeStageAgent || aId === data.selectedAgentId;
    const wPct =
      effWeights && aId in effWeights ? effWeights[aId as keyof typeof effWeights] : null;

    ctx.fillStyle = isAct ? 'rgba(30, 41, 59, 0.92)' : 'rgba(15, 23, 42, 0.85)';
    ctx.strokeStyle = isAct ? aHex : 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = isAct ? 2 : 1;
    ctx.beginPath();
    ctx.roundRect(ax, ay, cellW, cellH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = aHex;
    ctx.fillRect(ax + 6, ay + 10, 6, cellH - 20);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(AGENT_SHORT_TITLES[aId], ax + 20, ay + 20);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 13px ui-monospace, SFMono-Regular, monospace';
    const wTag = wPct !== null ? ` · W${wPct}%` : '';
    ctx.fillText(
      `CONF ${sig?.confidence ?? 0}%${wTag} · ${fitText(ctx, sig?.metrics[0]?.value ?? '--', 100)}`,
      ax + 20,
      ay + 42,
    );

    ctx.fillStyle = dStyle.bg;
    ctx.beginPath();
    ctx.roundRect(ax + cellW - 86, ay + 15, 74, 28, 6);
    ctx.fill();
    ctx.fillStyle = dStyle.fg;
    ctx.font = '700 14px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(dStyle.label, ax + cellW - 49, ay + 29);
    ctx.textAlign = 'left';
  });

  // Live Debate Transcript Box inside Center Panel
  const debY = panelTop + 324;
  ctx.fillStyle = 'rgba(5, 9, 18, 0.9)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.beginPath();
  ctx.roundRect(centerX + 22, debY, centerW - 44, panelHeight - 340, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 15px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('BIÊN BẢN PHẢN BIỆN TRỰC TIẾP', centerX + 36, debY + 22);

  if (intel) {
    const zoneLabel = intel.optimalEntryZone
      ? `$${intel.optimalEntryZone[0].toLocaleString('en-US')}–$${intel.optimalEntryZone[1].toLocaleString('en-US')}`
      : 'Quan sát';
    const splitStr = intel.voteSplitPct
      ? `L${intel.voteSplitPct.long}/N${intel.voteSplitPct.neutral}/S${intel.voteSplitPct.short} · `
      : '';
    const cohStr = typeof intel.cohesionScore === 'number' ? `Unity ${intel.cohesionScore}% · ` : '';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = '600 13px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(
      fitText(
        ctx,
        `${cohStr}${splitStr}${intel.alignedCount}/5 đồng thuận · Vùng: ${zoneLabel}`,
        418,
      ),
      centerX + centerW - 36,
      debY + 22,
    );
    ctx.textAlign = 'left';
  }

  const turns = debate?.turns?.slice(0, 3) ?? [];
  turns.forEach((turn, idx) => {
    const ty = debY + 42 + idx * 58;
    const isVeto = turn.stance === 'VETO_TRIGGER';
    const isChallenge = turn.stance === 'CHALLENGE';
    const tCol = isVeto ? '#f87171' : isChallenge ? '#fbbf24' : '#34d399';
    const bgCol = isVeto
      ? 'rgba(239, 68, 68, 0.14)'
      : isChallenge
        ? 'rgba(245, 158, 11, 0.12)'
        : 'rgba(16, 185, 129, 0.12)';

    ctx.fillStyle = bgCol;
    ctx.beginPath();
    ctx.roundRect(centerX + 36, ty, centerW - 72, 50, 7);
    ctx.fill();

    ctx.fillStyle = tCol;
    ctx.font = '700 14px ui-monospace, SFMono-Regular, monospace';
    const deltaStr = `${turn.impactScore >= 0 ? '+' : ''}${turn.impactScore}đ`;
    const stanceTag = isVeto ? 'VETO' : isChallenge ? 'PHẢN BIỆN' : 'ỦNG HỘ';
    ctx.fillText(
      fitText(
        ctx,
        `[${stanceTag} ${deltaStr}] ${AGENT_SHORT_TITLES[turn.challenger]}: ${turn.title}`,
        centerW - 96,
      ),
      centerX + 48,
      ty + 17,
    );

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '500 13px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(fitText(ctx, turn.argument, centerW - 96), centerX + 48, ty + 37);
  });

  // Final verdict strip at bottom of debate box
  ctx.fillStyle = debate?.criticalVetoTriggered ? '#f87171' : '#f8fafc';
  ctx.font = '600 15px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    fitText(
      ctx,
      debate?.verdict ?? 'Đang chờ các Robot hoàn tất phản biện chu kỳ...',
      centerW - 72,
    ),
    centerX + 36,
    debY + panelHeight - 362,
  );

  // =========================================================================
  // RIGHT PANEL: Risk Guardian & Execution Blueprint
  // =========================================================================
  ctx.fillStyle = 'rgba(11, 17, 31, 0.9)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(rightX, panelTop, rightW, panelHeight, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 16px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    fitText(ctx, 'KHIÊN RISK GUARDIAN & KẾ HOẠCH LỆNH', rightW - 180),
    rightX + 20,
    panelTop + 26,
  );
  ctx.textAlign = 'right';
  ctx.fillStyle = data.autoExecute ? '#34d399' : '#94a3b8';
  ctx.font = '700 14px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(
    `AUTO: ${data.autoExecute ? 'BẬT' : 'TẮT'} · ${tfMeta.shortLabel}`,
    rightX + rightW - 20,
    panelTop + 26,
  );
  ctx.textAlign = 'left';

  const risk = cycle?.risk;
  const approved = Boolean(risk?.approved);
  const hasPendingLimitBanner = !data.hasActivePosition && Boolean(data.pendingAutoOrder);
  const autoPlan = cycle?.autoEntryPlan;
  const waitingGradeBanner = approved && autoPlan?.status === 'WAIT_BETTER_ENTRY';
  const stagingLimitBanner = approved && (hasPendingLimitBanner || autoPlan?.status === 'STAGE_PULLBACK_LIMIT');
  const bannerCol = hasPendingLimitBanner || stagingLimitBanner
    ? '#38bdf8'
    : waitingGradeBanner
      ? '#f59e0b'
      : approved
        ? '#10b981'
        : cycle?.dominantDirection !== 'NEUTRAL'
          ? '#f43f5e'
          : '#64748b';
  const bannerBg = hasPendingLimitBanner || stagingLimitBanner
    ? 'rgba(56, 189, 248, 0.16)'
    : waitingGradeBanner
      ? 'rgba(245, 158, 11, 0.16)'
      : approved
        ? 'rgba(16, 185, 129, 0.18)'
        : cycle?.dominantDirection !== 'NEUTRAL'
          ? 'rgba(244, 63, 94, 0.18)'
          : 'rgba(100, 116, 139, 0.16)';

  ctx.fillStyle = bannerBg;
  ctx.strokeStyle = bannerCol;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(rightX + 20, panelTop + 48, rightW - 40, 76, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = bannerCol;
  ctx.font = '700 26px ui-monospace, SFMono-Regular, monospace';
  const gateHeadline = data.pendingAutoOrder
    ? `CHỜ PULLBACK ${data.pendingAutoOrder.side}`
    : stagingLimitBanner
      ? `SĂN LIMIT ${risk?.side}`
      : waitingGradeBanner
        ? `CHỜ CHUẨN HẠNG ≥${autoPlan?.minRequiredGrade ?? 'B'}`
        : approved
          ? `CHẤP THUẬN MỞ ${risk?.side}`
          : cycle?.dominantDirection !== 'NEUTRAL'
            ? `VETO BẢO VỆ VỐN`
            : `QUAN SÁT THANH KHOẢN`;
  ctx.fillText(gateHeadline, rightX + 36, panelTop + 76);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '500 14px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    fitText(
      ctx,
      data.pendingAutoOrder
        ? `Maker Limit 0.02% @ $${data.pendingAutoOrder.limitPrice.toLocaleString('en-US')} (-${data.pendingAutoOrder.pullbackDiscountBps.toFixed(0)} bps · TTL ${data.pendingAutoOrder.barsRemaining}/${data.pendingAutoOrder.expiresAfterBars})`
        : waitingGradeBanner
          ? autoPlan?.reason ?? 'Chờ thiết lập đủ hạng chất lượng tối thiểu.'
          : approved
            ? `Playbook: ${cycle?.signals.strategy_architect.metrics[0]?.value ?? 'Trend'} · Hạng ${intel?.setupGrade ?? 'B'} · ${cycle?.consensusScore}/100`
            : risk?.vetoReason ?? 'Đợi điều kiện đồng thuận & biên R:R đạt chuẩn.',
      rightW - 72,
    ),
    rightX + 36,
    panelTop + 105,
  );

  // Key Trade Plan Rows
  const planRows: Array<[string, string, string?]> = [
    [
      'Điểm Vào (Entry)',
      risk && risk.entryPrice > 0 ? `$${risk.entryPrice.toLocaleString('en-US')}` : '--',
    ],
    [
      'Dừng Lỗ (Stop Loss)',
      risk && risk.stopLoss > 0 ? `$${risk.stopLoss.toLocaleString('en-US')}` : '--',
      '#fb7185',
    ],
    [
      'Chốt Lời TP1 / TP2',
      risk && risk.takeProfit1 > 0
        ? `$${risk.takeProfit1.toFixed(0)} / $${risk.takeProfit2.toFixed(0)}`
        : '--',
      '#34d399',
    ],
    [
      'Tỷ lệ Net R:R',
      risk ? `1 : ${risk.netRewardRiskRatio.toFixed(2)}` : '--',
      '#fbbf24',
    ],
    [
      'Phân bổ Kelly / Rủi ro',
      risk ? `Kelly ${risk.kellyFractionPct.toFixed(2)}% · Risk ${risk.effectiveRiskPct.toFixed(2)}%` : '--',
    ],
    [
      'Khối lượng / Margin',
      risk ? `${risk.positionSizeBtc.toFixed(4)} BTC · $${risk.marginRequiredUsd.toFixed(0)}` : '--',
    ],
  ];

  planRows.forEach(([label, val, valCol], idx) => {
    const ry = panelTop + 144 + idx * 54;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.beginPath();
    ctx.roundRect(rightX + 20, ry, rightW - 40, 44, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(label, rightX + 34, ry + 22);

    ctx.textAlign = 'right';
    ctx.fillStyle = valCol ?? '#f8fafc';
    ctx.font = '700 17px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(fitText(ctx, val, 260), rightX + rightW - 34, ry + 22);
    ctx.textAlign = 'left';
  });

  // Active Execution Footer Note
  const footY = panelTop + 478;
  const hasPendingLimit = !data.hasActivePosition && Boolean(data.pendingAutoOrder);
  const pending = data.pendingAutoOrder;
  ctx.fillStyle = data.hasActivePosition
    ? 'rgba(16, 185, 129, 0.15)'
    : hasPendingLimit
      ? 'rgba(56, 189, 248, 0.14)'
      : 'rgba(15, 23, 42, 0.92)';
  ctx.strokeStyle = data.hasActivePosition
    ? '#10b981'
    : hasPendingLimit
      ? '#38bdf8'
      : 'rgba(148, 163, 184, 0.2)';
  ctx.beginPath();
  ctx.roundRect(rightX + 20, footY, rightW - 40, panelHeight - 494, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = data.hasActivePosition ? '#34d399' : hasPendingLimit ? '#38bdf8' : '#94a3b8';
  ctx.font = '700 15px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    data.hasActivePosition
      ? `VỊ THẾ ĐANG MỞ (${data.positionSide ?? 'ACTIVE'})`
      : pending
        ? `SĂN PULLBACK MAKER (${pending.side}) @ $${pending.limitPrice.toLocaleString('en-US')} · TTL ${pending.barsRemaining}/${pending.expiresAfterBars}`
        : `RADAR VÀO LỆNH (${cycle?.autoEntryPlan?.status ?? 'SCAN'})`,
    rightX + 34,
    footY + 26,
  );
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '500 13px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    fitText(
      ctx,
      cycle?.actionNote ??
        cycle?.autoEntryPlan?.reason ??
        'Hệ thống đang quét cấu trúc đa khung & thanh khoản sàn.',
      rightW - 72,
    ),
    rightX + 34,
    footY + 56,
  );

  const liq = data.liquidationHeatmap;
  const liqLine =
    liq && liq.magnetIntensity > 0
      ? `LIQ MAGNET: Short $${liq.nearestShortLiqPrice.toLocaleString('en-US')} · Long $${liq.nearestLongLiqPrice.toLocaleString('en-US')} (${liq.tacticalMode})`
      : 'LIQ MAGNET: Đang thu thập bản đồ thanh lý đa khung...';
  ctx.fillStyle = liq && liq.magnetIntensity >= 65 ? '#fbbf24' : '#38bdf8';
  ctx.font = '600 12px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(fitText(ctx, liqLine, rightW - 72), rightX + 34, footY + 86);

  texture.needsUpdate = true;
}
