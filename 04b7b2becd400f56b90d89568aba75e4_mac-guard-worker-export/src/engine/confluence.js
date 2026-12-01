// Engine Confluence — motor de Confluência Shadow (5 famílias: T, L, M, F, D).
// Mirror de confluence.server.js. Em SHADOW MODE: não grava ConfluenceShadow.

import { ENGINE_VERSION, CONFLUENCE_WEIGHTS, MTF_WEIGHTS, classifyConfluenceGrade, classifyAdx } from "../config/universe.js";
import { computeSupertrend, computeEMA, computeZigZagNoLookahead, fibRetracement, computeVolumeProfile, computeRVOL, computeOBV } from "./indicators.js";
import { analyzeAsset } from "./analysis.js";
import { fetchCandlesWithFailover } from "../exchanges/failover.js";
import { classifySession, getBrazilHour, getBrazilWeekday, round } from "../utils/format.js";
import { base44, readEntities } from "../api/base44.js";
import { isWriteMode } from "../config/settings.js";
import { log } from "../logs.js";

export function classifyOiFlow({ priceChangePct, oiChangePct }) {
  const pc = Number(priceChangePct) || 0;
  const oc = Number(oiChangePct) || 0;
  if (pc >= 0 && oc >= 0) return "BULLISH";
  if (pc < 0 && oc >= 0) return "BEARISH";
  if (pc >= 0 && oc < 0) return "SHORT_COVERING";
  return "LONG_LIQUIDATION";
}

export function computeMarketAlignmentScore(analysisByTf) {
  let score = 0, totalWeight = 0;
  for (const [tf, analysis] of Object.entries(analysisByTf)) {
    const w = MTF_WEIGHTS[tf] || 0;
    if (!w || !analysis) continue;
    const bullScore = analysis.regime === "TREND_UP" ? 100 : analysis.regime === "TREND_DOWN" ? 0 : 50;
    score += bullScore * w;
    totalWeight += w;
  }
  return totalWeight > 0 ? Math.round(score / totalWeight) : 0;
}

export function evaluateConfluence({ analysis, candles, derivatives, direction, edgeDiscovery = false }) {
  if (!analysis || !candles || !analysis.atr) return null;
  const long = direction === "LONG";
  const families = {};

  // Família T (Tendência): Supertrend + EMA alignment + regime
  const st = computeSupertrend(candles, 10, 3);
  const ema9 = computeEMA(candles.map((c) => Number(c.c)), 9);
  const ema21 = computeEMA(candles.map((c) => Number(c.c)), 21);
  const ema50 = computeEMA(candles.map((c) => Number(c.c)), 50);
  const ema200 = computeEMA(candles.map((c) => Number(c.c)), 200);
  let tScore = 0;
  if (st.direction === 1 && long) tScore += 30; else if (st.direction === -1 && !long) tScore += 30;
  if (ema9 && ema21 && ((long && ema9 > ema21) || (!long && ema9 < ema21))) tScore += 25;
  if (ema21 && ema50 && ((long && ema21 > ema50) || (!long && ema21 < ema50))) tScore += 20;
  if (ema50 && ema200 && ((long && ema50 > ema200) || (!long && ema50 < ema200))) tScore += 25;
  families.T = { score: Math.min(100, tScore), detail: `Supertrend ${st.direction === 1 ? "↑" : "↓"}` };

  // Família L (Localização): ZigZag + Fibonacci + VWAP + Volume Profile
  const zz = computeZigZagNoLookahead(candles, 2.5);
  const fibs = fibRetracement(zz.leg);
  const vp = computeVolumeProfile(candles.slice(-100), 50, 0.70);
  let lScore = 0;
  if (fibs && analysis.price) {
    const fib382 = fibs[0.382];
    const fib618 = fibs[0.618];
    const nearFib = Math.abs(analysis.price - (long ? fib382 : fib618)) / analysis.price < 0.01;
    if (nearFib) lScore += 30;
  }
  if (analysis.vwap) {
    const aboveVwap = analysis.price > analysis.vwap;
    if ((long && aboveVwap) || (!long && !aboveVwap)) lScore += 30;
  }
  if (vp.poc) {
    const nearPoc = Math.abs(analysis.price - vp.poc) / analysis.price < 0.015;
    if (nearPoc) lScore += 20;
  }
  if (zz.leg) lScore += 20;
  families.L = { score: Math.min(100, lScore), detail: `VWAP ${analysis.price > (analysis.vwap || 0) ? "acima" : "abaixo"}` };

  // Família M (Momentum): RSI + ADX + rejection candle
  let mScore = 0;
  if (analysis.rsi != null) {
    if (long && analysis.rsi < 70 && analysis.rsi > 45) mScore += 25;
    else if (!long && analysis.rsi > 30 && analysis.rsi < 55) mScore += 25;
  }
  const adx = analysis.adx4h;
  const adxClass = classifyAdx(adx);
  if (adxClass.level !== "VETO") mScore += 25;
  if (adxClass.level === "FORTE" || adxClass.level === "EXCELENTE") mScore += 15;
  const last = candles[candles.length - 1];
  const bodyPct = Math.abs(Number(last.c) - Number(last.o)) / (Number(last.h) - Number(last.l) || 0.0001);
  const isRejection = (long && Number(last.c) > Number(last.o) && bodyPct > 0.5) || (!long && Number(last.c) < Number(last.o) && bodyPct > 0.5);
  if (isRejection) mScore += 35;
  families.M = { score: Math.min(100, mScore), detail: `RSI ${analysis.rsi?.toFixed(0)} ADX ${adx?.toFixed(0) || "—"}` };

  // Família F (Fluxo): RVOL + OBV + CVD + HEALTHY_PULLBACK
  let fScore = 0;
  const rvol = computeRVOL(candles, 20);
  if (rvol > 1.2) fScore += 30; else if (rvol > 0.8) fScore += 15;
  const obv = computeOBV(candles.slice(-40));
  const obvRising = obv > 0;
  if ((long && obvRising) || (!long && !obvRising)) fScore += 25;
  if (derivatives?.cvdTrend === "RISING" && long) fScore += 25;
  else if (derivatives?.cvdTrend === "FALLING" && !long) fScore += 25;
  else if (derivatives?.cvdTrend === "FLAT") fScore += 10;
  if (rvol < 1 && rvol > 0.3) fScore += 20; // pullback
  families.F = { score: Math.min(100, fScore), detail: `RVOL ${rvol.toFixed(2)} CVD ${derivatives?.cvdTrend || "—"}` };

  // Família D (Derivativos): OI flow + funding + liquidações
  let dScore = 0;
  const oiFlow = classifyOiFlow({ priceChangePct: analysis.change24h, oiChangePct: derivatives?.oiChangePct });
  if ((oiFlow === "BULLISH" && long) || (oiFlow === "BEARISH" && !long)) dScore += 40;
  else if (oiFlow === "SHORT_COVERING" && long) dScore += 30;
  else if (oiFlow === "LONG_LIQUIDATION" && !long) dScore += 30;
  if (derivatives?.fundingRate != null) {
    const fr = derivatives.fundingRate;
    if ((fr > 0 && !long) || (fr < 0 && long)) dScore += 30;
  }
  if (derivatives?.liquidationTotal > 0) dScore += 30;
  families.D = { score: Math.min(100, dScore), detail: `OI ${oiFlow}` };

  // Score final ponderado
  const w = CONFLUENCE_WEIGHTS;
  const total = (families.T.score * w.trend + families.L.score * w.location + families.M.score * w.momentum + families.F.score * w.flow + families.D.score * w.derivatives) / 100;
  const grade = classifyConfluenceGrade(total);
  const activeCount = Object.values(families).filter((f) => f.score >= 50).length;

  return {
    families, score: Math.round(total), grade, activeCount,
    indicators: { supertrend: st, ema9, ema21, ema50, ema200, zigZag: zz, fibs, volumeProfile: vp, rvol, obv },
  };
}

export async function runConfluenceShadow() {
  if (!isWriteMode()) { log.info("runConfluenceShadow: suprimido (SHADOW MODE)"); return { count: 0 }; }

  const snapshots = await readEntities("MarketSnapshot", {}, { sort: "-created_date", limit: 60 });
  const items = Array.isArray(snapshots) ? snapshots : snapshots?.items ?? [];
  if (!items.length) return { count: 0 };

  const records = [];
  for (const snap of items.slice(0, 20)) {
    if (!snap.score || snap.score < 70) continue;
    try {
      const asset = { symbol: snap.symbol, base: snap.base, gateContract: null };
      const r = await fetchCandlesWithFailover(asset, snap.scoreSide === "LONG" ? "30m" : "30m", 300);
      const candles = r.candles || [];
      if (candles.length < 80) continue;
      const analysis = analyzeAsset({ asset, candlesByTf: { "30m": candles } });
      const confluence = evaluateConfluence({
        analysis, candles, derivatives: { cvdTrend: snap.cvdTrend, oiChangePct: snap.openInterestChangePct, fundingRate: snap.fundingRate, liquidationTotal: snap.liquidationTotal },
        direction: snap.scoreSide || "LONG",
      });
      if (!confluence) continue;
      records.push({
        signalId: `SHADOW-${snap.base}-${Date.now()}`,
        symbol: snap.symbol, base: snap.base, side: snap.scoreSide || "LONG",
        setup: "ALPHA_STRUCTURE", timeframe: snap.timeframe || "30m",
        status: "SHADOW_OPEN",
        confluenceFamilies: confluence.families, confluenceCount: confluence.activeCount,
        score: confluence.score, regime: snap.regime,
        session: classifySession(new Date()), hourBrl: getBrazilHour(new Date()), weekdayBrl: getBrazilWeekday(new Date()),
        shadowEntry: snap.price, scannedAt: new Date().toISOString(),
        engineVersion: ENGINE_VERSION,
      });
    } catch (e) { /* best-effort */ }
  }

  if (records.length) {
    try { await base44.entities.ConfluenceShadow.bulkCreate(records); } catch (e) { log.warn("ConfluenceShadow bulkCreate falhou", e.message); }
  }
  log.info(`Confluence shadow: ${records.length} registros criados`);
  return { count: records.length };
}