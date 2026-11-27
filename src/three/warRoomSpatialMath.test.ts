import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRealisticBTCSeries, extractIndicators } from '../engine/indicators';
import { computeMultiTimeframeLiquidationHeatmap } from '../engine/liquidationHeatmap';
import type { Position } from '../engine/types';
import {
  clampSpatialTooltipCoords,
  computeOrderbook3DBars,
  computePriceOrbitLevels,
  selectAiDirectorShot,
} from './warRoomSpatialMath';

test('computeOrderbook3DBars produces finite normalized heights and accurate imbalance', () => {
  const res = computeOrderbook3DBars({
    referencePrice: 95000,
    barCount: 8,
    bids: [
      { price: 94990, qty: 6.0, total: 569940 },
      { price: 94980, qty: 4.0, total: 379920 },
    ],
    asks: [
      { price: 95010, qty: 2.0, total: 190020 },
      { price: 95020, qty: 1.0, total: 95020 },
    ],
  });

  assert.equal(res.bids.length, 2);
  assert.equal(res.asks.length, 2);
  assert.ok(res.imbalanceRatio > 0.3, `Expected bid-dominant imbalance > 0.3, got ${res.imbalanceRatio}`);
  for (const bar of [...res.bids, ...res.asks]) {
    assert.ok(Number.isFinite(bar.normalizedHeight) && bar.normalizedHeight >= 0.18);
    assert.ok(Number.isFinite(bar.distanceBps) && bar.distanceBps >= 0);
  }

  // Fallback symmetry when depth arrays are empty
  const fallback = computeOrderbook3DBars({ referencePrice: 0, barCount: 6, bids: [], asks: [] });
  assert.equal(fallback.bids.length, 6);
  assert.equal(fallback.asks.length, 6);
});

test('computePriceOrbitLevels maps activePosition TP/SL/Entry and liquidation clusters within BTC core bounds', () => {
  const candles = generateRealisticBTCSeries(80, 93000, 777, '15m');
  const price = candles[candles.length - 1].close;
  const ind = extractIndicators(candles, 0.0001, 'auto_live');
  const heatmap = computeMultiTimeframeLiquidationHeatmap({
    candles,
    price,
    indicators: ind,
    timeframe: '15m',
  });

  const pos: Position = {
    id: 'POS-3D-TEST',
    side: 'LONG',
    entryPrice: price,
    currentPrice: price,
    stopLoss: Number((price * 0.985).toFixed(2)),
    initialStopLoss: Number((price * 0.985).toFixed(2)),
    takeProfit1: Number((price * 1.015).toFixed(2)),
    takeProfit2: Number((price * 1.032).toFixed(2)),
    liquidationPrice: Number((price * 0.85).toFixed(2)),
    marginUsedUsd: 2000,
    leverageUsed: 5,
    sizeBtc: 0.1,
    remainingBtc: 0.1,
    notionalUsd: price * 0.1,
    tp1Hit: false,
    realizedPartialPnl: 0,
    feesPaidUsd: 4,
    fundingPaidUsd: 0,
    slippagePaidUsd: 0,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
    openedAt: Date.now(),
    openedCandleTime: candles[candles.length - 1].time,
    consensusScore: 80,
    regime: 'Mở rộng Xu hướng Tăng',
    executionMode: 'PAPER',
    venue: 'BINANCE_FUTURES',
  };

  const levels = computePriceOrbitLevels({
    candles,
    currentPrice: price,
    activePosition: pos,
    liquidationHeatmap: heatmap,
  });

  const kinds = new Set(levels.map((l) => l.kind));
  assert.ok(kinds.has('SPOT_PRICE'));
  assert.ok(kinds.has('ENTRY'));
  assert.ok(kinds.has('STOP_LOSS'));
  assert.ok(kinds.has('TP1'));
  assert.ok(kinds.has('TP2'));

  const slLevel = levels.find((l) => l.kind === 'STOP_LOSS')!;
  const tp2Level = levels.find((l) => l.kind === 'TP2')!;
  assert.ok(tp2Level.yWorld > slLevel.yWorld, 'TP2 altitude must sit above Stop Loss for LONG');

  for (const lvl of levels) {
    assert.ok(lvl.yWorld >= 0.45 && lvl.yWorld <= 2.75, `Altitude out of bounds: ${lvl.yWorld}`);
  }
});

test('selectAiDirectorShot routes intelligently by pipeline stage and risk veto', () => {
  const overviewShot = selectAiDirectorShot({
    activeStage: 'INGEST_MARKET',
    cycle: null,
    hasActivePosition: false,
    positionSide: null,
  });
  assert.equal(overviewShot.preset, 'overview');

  const wallShot = selectAiDirectorShot({
    activeStage: 'STRATEGY_SYNTHESIS',
    cycle: null,
    hasActivePosition: false,
    positionSide: null,
  });
  assert.equal(wallShot.preset, 'command_wall');

  const btcShot = selectAiDirectorShot({
    activeStage: 'EXECUTION_SYNC',
    cycle: null,
    hasActivePosition: true,
    positionSide: 'LONG',
  });
  assert.equal(btcShot.preset, 'btc_core');

  const agentShot = selectAiDirectorShot({
    activeStage: 'LIQUIDITY_HUNT',
    cycle: null,
    hasActivePosition: false,
    positionSide: null,
  });
  assert.equal(agentShot.preset, 'agent_focus');
  assert.equal(agentShot.agentId, 'liquidity_hunter');
});

test('clampSpatialTooltipCoords clamps inside viewport bounds and hides behind-camera points', () => {
  const hidden = clampSpatialTooltipCoords({
    ndcX: 0,
    ndcY: 0,
    ndcZ: 1.25,
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.equal(hidden.visible, false);

  const clamped = clampSpatialTooltipCoords({
    ndcX: 0.99,
    ndcY: 0.99,
    ndcZ: 0.4,
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.equal(clamped.visible, true);
  assert.ok(clamped.x <= 1440 - 252 - 16);
  assert.ok(clamped.y >= 82);
});
