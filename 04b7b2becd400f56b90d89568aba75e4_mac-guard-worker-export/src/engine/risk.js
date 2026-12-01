// Cálculos de risco puros: R, round-trip cost, hard stop com cap líquido, reconciliação 1m.
// Mirror de src/lib/engine/risk-math.js.

import { HARD_STOP_NET_CAP } from "../config/universe.js";

export function rDistance(entry, stop) {
  return Math.abs(Number(entry) - Number(stop));
}

export function roundTripCostPct(takerFeePct, slippageBps, fundingRatePct, fundingHours = 8) {
  const fee = (Number(takerFeePct) || 0) / 100;
  const slip = (Number(slippageBps) || 0) / 10000;
  const fund = (Number(fundingRatePct) || 0) / 100 * (fundingHours / 8);
  return fee * 2 + slip * 2 + fund;
}

// Hard stop que respeita o cap de -1.3R LÍQUIDO (após taxas+slippage).
export function hardStopLevelForNetCap(entryPrice, stop, side, rtCostPct, netCapR = HARD_STOP_NET_CAP) {
  const distance = Math.abs(Number(entryPrice) - Number(stop));
  if (!distance || distance <= 0) return { valid: false, level: null };
  const costPct = Number(rtCostPct) || 0;
  const costInR = (costPct * Number(entryPrice)) / distance;
  if (costInR >= netCapR) return { valid: false, level: null, reason: "Custos round-trip excedem o cap" };
  const usableR = netCapR - costInR;
  const stopDistance = usableR * distance;
  const level = side === "LONG" ? Number(entryPrice) - stopDistance : Number(entryPrice) + stopDistance;
  return { valid: true, level, usableR, costInR };
}

export function slippageR(fillPrice, stopPrice, entry, initialStop, side) {
  const r = Math.abs(Number(entry) - Number(initialStop || stop));
  if (!r || r <= 0) return 0;
  const slip = side === "LONG" ? Number(stopPrice) - Number(fillPrice) : Number(fillPrice) - Number(stopPrice);
  return Math.max(0, slip) / r;
}

// Reconciliação 1m: detecta primeiro toque de stop/target entre avaliações.
export function reconcile1m({ side, entry, stop, hardStop, target2, target1Hit, candles, slippageBps = 0 }) {
  if (!candles || !candles.length) return null;
  const long = side === "LONG";
  const slip = (Number(slippageBps) || 0) / 10000;
  for (const c of candles) {
    const h = Number(c.h), l = Number(c.l);
    // Hard stop
    if (hardStop != null) {
      const hit = long ? l <= hardStop : h >= hardStop;
      if (hit) {
        const fill = long ? hardStop * (1 - slip) : hardStop * (1 + slip);
        return { reason: "HARD_STOP_R", fillPrice: fill, firstTouchTs: c.t, gap: Math.abs(fill - hardStop) > Math.abs(hardStop - entry) * 0.1 };
      }
    }
    // Stop / trailing
    if (long ? l <= stop : h >= stop) {
      const fill = long ? stop * (1 - slip) : stop * (1 + slip);
      return { reason: target1Hit ? "TRAILING_STOP" : "STOP", fillPrice: fill, firstTouchTs: c.t, gap: false };
    }
    // Target 2
    if (long ? h >= target2 : l <= target2) {
      const fill = long ? target2 * (1 - slip) : target2 * (1 + slip);
      return { reason: "TARGET_2", fillPrice: fill, firstTouchTs: c.t, gap: false };
    }
  }
  return null;
}

export function computeLatencyCost({ signalPrice, fillPrice, entry, stop, side, atr }) {
  const sig = Number(signalPrice);
  const fill = Number(fillPrice);
  if (!Number.isFinite(sig) || !Number.isFinite(fill)) return { latencyCostPct: 0, latencyCostAtr: 0, latencyCostR: 0 };
  const diff = side === "LONG" ? fill - sig : sig - fill; // positivo = adverso
  const latencyCostPct = (diff / sig) * 100;
  const latencyCostAtr = atr ? diff / atr : 0;
  const r = Math.abs(Number(entry) - Number(stop));
  const latencyCostR = r > 0 ? diff / r : 0;
  return {
    latencyCostPct: Math.round(latencyCostPct * 10000) / 10000,
    latencyCostAtr: Math.round(latencyCostAtr * 1000) / 1000,
    latencyCostR: Math.round(latencyCostR * 1000) / 1000,
  };
}

export function isMissing(value) {
  return value == null || !Number.isFinite(Number(value));
}