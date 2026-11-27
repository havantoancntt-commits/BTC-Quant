import type { ExchangeConnectorStatus, ExchangeId } from './types';

export interface SmartRouterVenueQuote {
  exchangeId: ExchangeId;
  name: string;
  symbol: string;
  price: number;
  bid: number;
  ask: number;
  spreadBps: number;
  latencyMs: number | null;
  hasTopOfBook: boolean;
  deltaVsMedianBps: number;
}

export type SmartRouterDispersionStatus =
  | 'ARB_SIGNAL'
  | 'WIDE_DISPERSION'
  | 'EFFICIENT'
  | 'UNAVAILABLE';

export interface SmartOrderRouterSnapshot {
  status: SmartRouterDispersionStatus;
  onlineCount: number;
  medianMidPrice: number | null;
  bestBuyVenue: SmartRouterVenueQuote | null;
  bestSellVenue: SmartRouterVenueQuote | null;
  activeVenue: SmartRouterVenueQuote | null;
  buyAdvantageBps: number;
  buyAdvantageUsd: number;
  sellAdvantageBps: number;
  sellAdvantageUsd: number;
  grossArbBps: number;
  netArbBps: number;
  takerHurdleBps: number;
  rankedVenues: SmartRouterVenueQuote[];
  recommendationNote: string;
}

const STANDARD_ROUND_TRIP_TAKER_BPS = 20;

export function evaluateCrossExchangeRouter(
  connectors: ExchangeConnectorStatus[],
  activeExchangeId: ExchangeId,
  takerHurdleBps = STANDARD_ROUND_TRIP_TAKER_BPS,
): SmartOrderRouterSnapshot {
  const validRaw: Array<Omit<SmartRouterVenueQuote, 'deltaVsMedianBps'>> = [];

  for (const conn of connectors) {
    const q = conn.quote;
    if (!q || q.feedStatus !== 'ONLINE' || q.price === null || !Number.isFinite(q.price) || q.price <= 0) {
      continue;
    }
    const hasTopOfBook =
      q.bid !== null &&
      q.ask !== null &&
      Number.isFinite(q.bid) &&
      Number.isFinite(q.ask) &&
      q.bid > 0 &&
      q.ask >= q.bid;
    const bid = hasTopOfBook ? (q.bid as number) : q.price;
    const ask = hasTopOfBook ? (q.ask as number) : q.price;
    const mid = (bid + ask) / 2;
    const spreadBps =
      q.spreadBps !== null && Number.isFinite(q.spreadBps)
        ? Math.max(0, Number(q.spreadBps.toFixed(2)))
        : mid > 0
          ? Number((((ask - bid) / mid) * 10000).toFixed(2))
          : 0;

    validRaw.push({
      exchangeId: conn.exchangeId,
      name: conn.name,
      symbol: conn.symbol,
      price: Number(q.price.toFixed(2)),
      bid: Number(bid.toFixed(2)),
      ask: Number(ask.toFixed(2)),
      spreadBps,
      latencyMs: q.latencyMs,
      hasTopOfBook,
    });
  }

  if (validRaw.length === 0) {
    return {
      status: 'UNAVAILABLE',
      onlineCount: 0,
      medianMidPrice: null,
      bestBuyVenue: null,
      bestSellVenue: null,
      activeVenue: null,
      buyAdvantageBps: 0,
      buyAdvantageUsd: 0,
      sellAdvantageBps: 0,
      sellAdvantageUsd: 0,
      grossArbBps: 0,
      netArbBps: 0,
      takerHurdleBps,
      rankedVenues: [],
      recommendationNote: 'Chưa có đủ nguồn giá trực tuyến từ 6 sàn để định tuyến NBBO.',
    };
  }

  const sortedMids = validRaw.map((v) => (v.bid + v.ask) / 2).sort((a, b) => a - b);
  const midIdx = Math.floor(sortedMids.length / 2);
  const medianMidPrice = Number(
    (sortedMids.length % 2 === 1
      ? sortedMids[midIdx]
      : (sortedMids[midIdx - 1] + sortedMids[midIdx]) / 2
    ).toFixed(2),
  );

  const rankedVenues: SmartRouterVenueQuote[] = validRaw
    .map((v) => {
      const venueMid = (v.bid + v.ask) / 2;
      const deltaVsMedianBps =
        medianMidPrice > 0 ? Number((((venueMid - medianMidPrice) / medianMidPrice) * 10000).toFixed(2)) : 0;
      return {
        ...v,
        deltaVsMedianBps,
      };
    })
    .sort((a, b) => {
      if (a.spreadBps !== b.spreadBps) return a.spreadBps - b.spreadBps;
      return (a.latencyMs ?? 9999) - (b.latencyMs ?? 9999);
    });

  const bestBuyVenue = [...rankedVenues].sort((a, b) => {
    if (a.ask !== b.ask) return a.ask - b.ask;
    return (a.latencyMs ?? 9999) - (b.latencyMs ?? 9999);
  })[0];

  const bestSellVenue = [...rankedVenues].sort((a, b) => {
    if (a.bid !== b.bid) return b.bid - a.bid;
    return (a.latencyMs ?? 9999) - (b.latencyMs ?? 9999);
  })[0];

  const activeVenue = rankedVenues.find((v) => v.exchangeId === activeExchangeId) ?? null;

  const buyAdvantageUsd =
    activeVenue && bestBuyVenue ? Number(Math.max(0, activeVenue.ask - bestBuyVenue.ask).toFixed(2)) : 0;
  const buyAdvantageBps =
    activeVenue && activeVenue.ask > 0 && buyAdvantageUsd > 0
      ? Number(((buyAdvantageUsd / activeVenue.ask) * 10000).toFixed(2))
      : 0;

  const sellAdvantageUsd =
    activeVenue && bestSellVenue ? Number(Math.max(0, bestSellVenue.bid - activeVenue.bid).toFixed(2)) : 0;
  const sellAdvantageBps =
    activeVenue && activeVenue.bid > 0 && sellAdvantageUsd > 0
      ? Number(((sellAdvantageUsd / activeVenue.bid) * 10000).toFixed(2))
      : 0;

  const refMid = medianMidPrice > 0 ? medianMidPrice : bestBuyVenue.ask;
  const grossArbBps =
    rankedVenues.length >= 2 && refMid > 0
      ? Number((((bestSellVenue.bid - bestBuyVenue.ask) / refMid) * 10000).toFixed(2))
      : 0;
  const netArbBps = Number((grossArbBps - takerHurdleBps).toFixed(2));

  const status: SmartRouterDispersionStatus =
    rankedVenues.length < 2
      ? 'UNAVAILABLE'
      : netArbBps > 0
        ? 'ARB_SIGNAL'
        : grossArbBps >= 12
          ? 'WIDE_DISPERSION'
          : 'EFFICIENT';

  let recommendationNote = '';
  if (rankedVenues.length < 2) {
    recommendationNote = `Đang có 1/${connectors.length} sàn trực tuyến (${bestBuyVenue.name}). Nhấn Quét Giá để kích hoạt NBBO đa sàn.`;
  } else if (status === 'ARB_SIGNAL') {
    recommendationNote = `Chênh lệch liên sàn vượt phí (${netArbBps.toFixed(1)} bps ròng): Mua tối ưu tại ${bestBuyVenue.name} ($${bestBuyVenue.ask.toLocaleString('en-US')}) · Bán tại ${bestSellVenue.name} ($${bestSellVenue.bid.toLocaleString('en-US')}).`;
  } else if (buyAdvantageBps >= 1.5 || sellAdvantageBps >= 1.5) {
    recommendationNote = `Sàn ${activeVenue?.name ?? activeExchangeId} chưa tối ưu giá khớp: ${
      buyAdvantageBps >= sellAdvantageBps
        ? `Mua trên ${bestBuyVenue.name} tiết kiệm ${buyAdvantageBps.toFixed(1)} bps ($${buyAdvantageUsd.toFixed(1)}/BTC).`
        : `Bán trên ${bestSellVenue.name} lợi hơn ${sellAdvantageBps.toFixed(1)} bps ($${sellAdvantageUsd.toFixed(1)}/BTC).`
    }`;
  } else {
    recommendationNote = `Thanh khoản 6 sàn đồng bộ chặt (${grossArbBps.toFixed(1)} bps chênh lệch gộp). Sàn đang chọn (${activeVenue?.name ?? activeExchangeId}) sát chuẩn NBBO.`;
  }

  return {
    status,
    onlineCount: rankedVenues.length,
    medianMidPrice,
    bestBuyVenue,
    bestSellVenue,
    activeVenue,
    buyAdvantageBps,
    buyAdvantageUsd,
    sellAdvantageBps,
    sellAdvantageUsd,
    grossArbBps,
    netArbBps,
    takerHurdleBps,
    rankedVenues,
    recommendationNote,
  };
}
