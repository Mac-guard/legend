// Análise de ativo: regime, estrutura (HH/HL/LH/LL), suporte/resistência, ATR%, VWAP.
// Mirror de src/lib/engine/analysis.js + regimes.js (consolidado).

import { computeSMA, computeEMA, computeATR, computeRSI, computeADX, computeVWAP, computeRVOL } from "./indicators.js";
import { round } from "../utils/format.js";
import { STALE_THRESHOLD_MS } from "../config/universe.js";

function detectStructure(candles) {
  if (!candles || candles.length < 20) return { trend: "UNKNOWN", lastPivotHigh: null, lastPivotLow: null, lastPivotHighConfirmedAt: null, lastPivotLowConfirmedAt: null };
  const highs = [], lows = [];
  const lookback = 3;
  for (let i = lookback; i < candles.length - lookback; i++) {
    const isHigh = candles.slice(i - lookback, i).every((c, j) => Number(c.h) <= Number(candles[i - lookback + j + 1].h)) &&
                   candles.slice(i + 1, i + lookback + 1).every((c) => Number(c.h) < Number(candles[i].h));
    const isLow = candles.slice(i - lookback, i).every((c, j) => Number(c.l) >= Number(candles[i - lookback + j + 1].l)) &&
                  candles.slice(i + 1, i + lookback + 1).every((c) => Number(c.l) > Number(candles[i].l));
    if (isHigh) highs.push({ price: Number(candles[i].h), ts: candles[i].t, idx: i });
    if (isLow) lows.push({ price: Number(candles[i].l), ts: candles[i].t, idx: i });
  }
  const lastHigh = highs[highs.length - 1] || null;
  const prevHigh = highs[highs.length - 2] || null;
  const lastLow = lows[lows.length - 1] || null;
  const prevLow = lows[lows.length - 2] || null;
  let trend = "UNKNOWN";
  if (lastHigh && prevHigh && lastLow && prevLow) {
    const hh = lastHigh.price > prevHigh.price;
    const hl = lastLow.price > prevLow.price;
    const lh = lastHigh.price < prevHigh.price;
    const ll = lastLow.price < prevLow.price;
    if (hh && hl) trend = "TREND_UP";
    else if (lh && ll) trend = "TREND_DOWN";
    else trend = "RANGE";
  }
  return {
    trend, lastPivotHigh: lastHigh?.price ?? null, lastPivotLow: lastLow?.price ?? null,
    lastPivotHighConfirmedAt: lastHigh?.ts ?? null, lastPivotLowConfirmedAt: lastLow?.ts ?? null,
    pivots: { highs, lows },
  };
}

export function classifyRegime(candles, sma21, sma100, sma200, adx) {
  if (!sma21 || !sma100 || !sma200) return "UNKNOWN";
  const price = candles[candles.length - 1].c;
  if (price > sma200 && sma21 > sma100 && sma100 > sma200 && (adx || 0) > 20) return "TREND_UP";
  if (price < sma200 && sma21 < sma100 && sma100 < sma200 && (adx || 0) > 20) return "TREND_DOWN";
  if (Math.abs(price - sma200) / sma200 < 0.02 && (adx || 0) < 25) return "RANGE";
  return price > sma200 ? "TREND_UP" : "TREND_DOWN";
}

export function analyzeAsset({ asset, candlesByTf }) {
  const candles30m = candlesByTf["30m"] || [];
  const candles4h = candlesByTf["4H"] || [];
  const candles1d = candlesByTf["1D"] || [];
  const candles2h = candlesByTf["2H"] || [];

  if (!candles30m.length) return null;
  const price = Number(candles30m[candles30m.length - 1].c);
  const atr = computeATR(candles30m, 10);
  const atrPct = atr ? (atr / price) * 100 : null;
  const rsi = computeRSI(candles30m, 14);
  const vwap = computeVWAP(candles30m, 30);
  const volumeRelative = computeRVOL(candles30m, 20);

  const closes30m = candles30m.map((c) => Number(c.c));
  const sma21_4h = computeSMA(candles4h.map((c) => Number(c.c)), 21);
  const sma100_4h = computeSMA(candles4h.map((c) => Number(c.c)), 100);
  const sma200_4h = computeSMA(candles4h.map((c) => Number(c.c)), 200);
  const sma200Daily = computeSMA(candles1d.map((c) => Number(c.c)), 200);
  const adx4h = computeADX(candles4h, 14);
  const adxDaily = computeADX(candles1d, 14);

  const structure = detectStructure(candles30m);
  const regime = classifyRegime(candles30m, computeSMA(closes30m, 21), computeSMA(closes30m, 100), computeSMA(closes30m, 200), adx4h?.adx);
  const regimeDaily = candles1d.length ? classifyRegime(candles1d, computeSMA(candles1d.map((c) => Number(c.c)), 21), computeSMA(candles1d.map((c) => Number(c.c)), 100), sma200Daily, adxDaily?.adx) : "UNKNOWN";
  const regime4h = candles4h.length ? classifyRegime(candles4h, sma21_4h, sma100_4h, sma200_4h, adx4h?.adx) : "UNKNOWN";
  const regime2h = candles2h.length ? classifyRegime(candles2h, computeSMA(candles2h.map((c) => Number(c.c)), 21), computeSMA(candles2h.map((c) => Number(c.c)), 100), computeSMA(candles2h.map((c) => Number(c.c)), 200), null) : "UNKNOWN";

  const support = structure.lastPivotLow ?? Math.min(...candles30m.slice(-50).map((c) => Number(c.l)));
  const resistance = structure.lastPivotHigh ?? Math.max(...candles30m.slice(-50).map((c) => Number(c.h)));

  const lastCandle = candles30m[candles30m.length - 1];
  const lastClosedAt = lastCandle ? new Date(lastCandle.t).toISOString() : null;
  const stale = lastCandle ? Date.now() - lastCandle.t > STALE_THRESHOLD_MS["30m"] : true;

  return {
    asset, price: round(price, 6), atr: round(atr, 8), atrPct: round(atrPct, 3),
    rsi: round(rsi, 2), vwap: round(vwap, 6), volumeRelative: round(volumeRelative, 3),
    regime, regimeDaily, regime4h, regime2h,
    sma200Daily: round(sma200Daily, 6), sma21_4h: round(sma21_4h, 6), sma100_4h: round(sma100_4h, 6), sma200_4h: round(sma200_4h, 6),
    adx4h: adx4h?.adx ?? null, adxDaily: adxDaily?.adx ?? null,
    structure, support: round(support, 6), resistance: round(resistance, 6),
    distanceToSupport: round(Math.abs(price - support) / price * 100, 3),
    distanceToResistance: round(Math.abs(resistance - price) / price * 100, 3),
    lastClosedAt, stale,
  };
}