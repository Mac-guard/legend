// Indicadores técnicos puros: ATR, RSI, ADX, EMA, SMA, Supertrend, ZigZag, VWAP, OBV, RVOL.
// Mirror de src/lib/engine/indicators.js + confluence.server.js.

import { round } from "../utils/format.js";

export function computeSMA(values, period) {
  if (!values || values.length < period) return null;
  return values.slice(-period).reduce((s, v) => s + v, 0) / period;
}

export function computeEMA(values, period) {
  if (!values || values.length < period) return null;
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < values.length; i++) ema = values[i] * k + ema * (1 - k);
  return ema;
}

export function computeATR(candles, period = 10) {
  if (!candles || candles.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const h = Number(candles[i].h), l = Number(candles[i].l), pc = Number(candles[i - 1].c);
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  let atr = trs.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < trs.length; i++) atr = (atr * (period - 1) + trs[i]) / period;
  return atr;
}

export function computeRSI(candles, period = 14) {
  if (!candles || candles.length < period + 1) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = Number(candles[i].c) - Number(candles[i - 1].c);
    if (diff >= 0) gains += diff; else losses -= diff;
  }
  let avgGain = gains / period, avgLoss = losses / period;
  for (let i = period + 1; i < candles.length; i++) {
    const diff = Number(candles[i].c) - Number(candles[i - 1].c);
    if (diff >= 0) { avgGain = (avgGain * (period - 1) + diff) / period; avgLoss = (avgLoss * (period - 1)) / period; }
    else { avgLoss = (avgLoss * (period - 1) - diff) / period; avgGain = (avgGain * (period - 1)) / period; }
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function computeADX(candles, period = 14) {
  if (!candles || candles.length < period * 2) return { adx: null, plusDI: null, minusDI: null };
  const plusDM = [], minusDM = [], tr = [];
  for (let i = 1; i < candles.length; i++) {
    const up = Number(candles[i].h) - Number(candles[i - 1].h);
    const down = Number(candles[i - 1].l) - Number(candles[i].l);
    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
    const h = Number(candles[i].h), l = Number(candles[i].l), pc = Number(candles[i - 1].c);
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  let atr = tr.slice(0, period).reduce((s, v) => s + v, 0) / period;
  let pDM = plusDM.slice(0, period).reduce((s, v) => s + v, 0) / period;
  let mDM = minusDM.slice(0, period).reduce((s, v) => s + v, 0) / period;
  const dx = [];
  let lastPDI = 0, lastMDI = 0;
  for (let i = period; i < tr.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    pDM = (pDM * (period - 1) + plusDM[i]) / period;
    mDM = (mDM * (period - 1) + minusDM[i]) / period;
    lastPDI = atr > 0 ? (pDM / atr) * 100 : 0;
    lastMDI = atr > 0 ? (mDM / atr) * 100 : 0;
    const sum = lastPDI + lastMDI;
    dx.push(sum > 0 ? (Math.abs(lastPDI - lastMDI) / sum) * 100 : 0);
  }
  let adx = dx.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < dx.length; i++) adx = (adx * (period - 1) + dx[i]) / period;
  return { adx: round(adx, 2), plusDI: round(lastPDI, 2), minusDI: round(lastMDI, 2) };
}

export function computeVWAP(candles, period = 30) {
  if (!candles || !candles.length) return null;
  const slice = candles.slice(-period);
  let pv = 0, vol = 0;
  slice.forEach((c) => { const tp = (Number(c.h) + Number(c.l) + Number(c.c)) / 3; pv += tp * Number(c.v); vol += Number(c.v); });
  return vol > 0 ? pv / vol : null;
}

export function computeRVOL(candles, lookback = 20) {
  if (!candles || candles.length < lookback + 1) return 1;
  const avgVol = candles.slice(-lookback - 1, -1).reduce((s, c) => s + Number(c.v), 0) / lookback;
  const currentVol = Number(candles[candles.length - 1].v);
  return avgVol > 0 ? currentVol / avgVol : 1;
}

export function computeOBV(candles) {
  if (!candles || !candles.length) return 0;
  let obv = 0;
  for (let i = 1; i < candles.length; i++) {
    if (Number(candles[i].c) > Number(candles[i - 1].c)) obv += Number(candles[i].v);
    else if (Number(candles[i].c) < Number(candles[i - 1].c)) obv -= Number(candles[i].v);
  }
  return obv;
}

export function computeSupertrend(candles, atrPeriod = 10, mult = 3) {
  if (!candles || candles.length < atrPeriod + 1) return { value: null, direction: null, atr: null };
  const atr = computeATR(candles, atrPeriod);
  if (!atr) return { value: null, direction: null, atr: null };
  let trend = 1, upperBand = 0, lowerBand = 0, supertrend = 0;
  for (let i = atrPeriod; i < candles.length; i++) {
    const hl2 = (Number(candles[i].h) + Number(candles[i].l)) / 2;
    const basicUpper = hl2 + mult * atr;
    const basicLower = hl2 - mult * atr;
    const prevClose = Number(candles[i - 1].c);
    upperBand = (basicUpper < upperBand || prevClose > upperBand) ? basicUpper : upperBand;
    lowerBand = (basicLower > lowerBand || prevClose < lowerBand) ? basicLower : lowerBand;
    if (Number(candles[i].c) <= upperBand) { trend = -1; supertrend = upperBand; }
    else { trend = 1; supertrend = lowerBand; }
  }
  return { value: round(supertrend), direction: trend, atr: round(atr) };
}

// ZigZag sem lookahead: só retorna swings confirmados (idx < lastIdx).
export function computeZigZagNoLookahead(candles, minATRMult = 2.5) {
  if (!candles || candles.length < 10) return { lastSwingHigh: null, lastSwingLow: null, leg: null, swings: [] };
  const atr = computeATR(candles, 14) || 0;
  const threshold = atr * minATRMult;
  let lastHigh = { price: -Infinity, ts: null, idx: -1 };
  let lastLow = { price: Infinity, ts: null, idx: -1 };
  const swings = [];
  let dir = 0;
  const lastIdx = candles.length - 1;

  for (let i = 0; i < candles.length; i++) {
    const h = Number(candles[i].h), l = Number(candles[i].l);
    if (dir >= 0 && h > lastHigh.price) lastHigh = { price: h, ts: candles[i].t, idx: i };
    if (dir <= 0 && l < lastLow.price) lastLow = { price: l, ts: candles[i].t, idx: i };
    if (dir !== -1 && l < lastHigh.price - threshold && lastHigh.idx < lastIdx) {
      swings.push({ type: "HIGH", price: lastHigh.price, ts: lastHigh.ts, idx: lastHigh.idx });
      dir = -1; lastLow = { price: l, ts: candles[i].t, idx: i };
    }
    if (dir !== 1 && h > lastLow.price + threshold && lastLow.idx < lastIdx) {
      swings.push({ type: "LOW", price: lastLow.price, ts: lastLow.ts, idx: lastLow.idx });
      dir = 1; lastHigh = { price: h, ts: candles[i].t, idx: i };
    }
  }

  const lastSwingHigh = swings.filter((s) => s.type === "HIGH").pop() || null;
  const lastSwingLow = swings.filter((s) => s.type === "LOW").pop() || null;
  let leg = null;
  if (lastSwingHigh && lastSwingLow) {
    const from = lastSwingHigh.idx > lastSwingLow.idx ? lastSwingLow : lastSwingHigh;
    const to = lastSwingHigh.idx > lastSwingLow.idx ? lastSwingHigh : lastSwingLow;
    leg = {
      from: from.price, to: to.price, fromTs: from.ts, toTs: to.ts,
      direction: to.price > from.price ? "UP" : "DOWN",
    };
  }
  return { lastSwingHigh, lastSwingLow, leg, swings };
}

export function fibRetracement(leg) {
  if (!leg) return null;
  const diff = Math.abs(leg.to - leg.from);
  const isUp = leg.direction === "UP";
  const levels = {};
  for (const r of [0.382, 0.5, 0.618, 0.786]) {
    levels[r] = isUp ? leg.to - diff * r : leg.to + diff * r;
  }
  return levels;
}

// Volume Profile: POC, VAH, VAL (50 bins, 70% value area).
export function computeVolumeProfile(candles, binCount = 50, valueAreaPct = 0.70) {
  if (!candles || candles.length < 10) return { poc: null, vah: null, val: null };
  const lows = candles.map((c) => Number(c.l));
  const highs = candles.map((c) => Number(c.h));
  const min = Math.min(...lows), max = Math.max(...highs);
  if (max <= min) return { poc: min, vah: max, val: min };
  const binSize = (max - min) / binCount;
  const bins = new Array(binCount).fill(0);
  candles.forEach((c) => {
    const cLow = Number(c.l), cHigh = Number(c.h), vol = Number(c.v);
    const startBin = Math.floor((cLow - min) / binSize);
    const endBin = Math.floor((cHigh - min) / binSize);
    const span = Math.max(1, endBin - startBin + 1);
    const volPerBin = vol / span;
    for (let b = startBin; b <= endBin && b < binCount; b++) {
      if (b >= 0) bins[b] += volPerBin;
    }
  });
  let pocBin = 0, pocVol = 0;
  bins.forEach((v, i) => { if (v > pocVol) { pocVol = v; pocBin = i; } });
  const poc = min + (pocBin + 0.5) * binSize;
  const totalVol = bins.reduce((s, v) => s + v, 0);
  const targetVol = totalVol * valueAreaPct;
  let cumVol = pocVol, lowBin = pocBin, highBin = pocBin;
  while (cumVol < targetVol && (lowBin > 0 || highBin < binCount - 1)) {
    const below = lowBin > 0 ? bins[lowBin - 1] : -1;
    const above = highBin < binCount - 1 ? bins[highBin + 1] : -1;
    if (below >= above) { cumVol += bins[lowBin - 1] || 0; lowBin -= 1; }
    else { cumVol += bins[highBin + 1] || 0; highBin += 1; }
  }
  return { poc, vah: min + (highBin + 1) * binSize, val: min + lowBin * binSize };
}