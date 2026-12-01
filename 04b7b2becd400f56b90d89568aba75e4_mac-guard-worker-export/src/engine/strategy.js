// Avaliação de setup direcional: estrutura, candle, volume, CVD, scoring, levels.
// Mirror de src/lib/engine/strategy.js (simplificado para o Worker).

import { classifyLevel } from "../config/universe.js";

const CONDITION_LABELS = {
  structure: "Estrutura alinhada", candle: "Candle de confirmação",
  volume: "Volume relativo > 1.2", retest: "Reteste confirmado",
  cvd: "CVD alinhado", regime: "Regime favorável",
};

export function evaluateSetup({ direction, candles, analysis, profile, edgeDiscovery = false, confirmationWindow = 2, cvdTrend = "FLAT" }) {
  if (!candles || !analysis || !analysis.atr) return { ready: false, score: 0, conditions: [], missing: ["dados insuficientes"] };

  const long = direction === "LONG";
  const price = analysis.price;
  const structure = analysis.structure || {};
  const conditions = [];
  const missing = [];

  // 1. Estrutura
  const structOk = long
    ? structure.trend === "TREND_UP" || (structure.lastPivotLow && price > structure.lastPivotLow)
    : structure.trend === "TREND_DOWN" || (structure.lastPivotHigh && price < structure.lastPivotHigh);
  conditions.push({ key: "structure", label: CONDITION_LABELS.structure, ok: structOk, detail: `Tendência: ${structure.trend || "—"}` });
  if (!structOk) missing.push("Estrutura não alinhada");

  // 2. Candle de confirmação (última vela)
  const last = candles[candles.length - 1];
  const body = Math.abs(Number(last.c) - Number(last.o));
  const range = Number(last.h) - Number(last.l) || body || 0.0001;
  const bodyPct = body / range;
  const bullish = Number(last.c) > Number(last.o);
  const candleOk = long ? bullish && bodyPct > 0.4 : !bullish && bodyPct > 0.4;
  conditions.push({ key: "candle", label: CONDITION_LABELS.candle, ok: candleOk, detail: `Body: ${(bodyPct * 100).toFixed(0)}%` });
  if (!candleOk) missing.push("Candle sem confirmação");

  // 3. Volume relativo
  const volOk = analysis.volumeRelative >= (edgeDiscovery ? 0.8 : 1.2);
  conditions.push({ key: "volume", label: CONDITION_LABELS.volume, ok: volOk, detail: `VR: ${analysis.volumeRelative?.toFixed(2)}` });
  if (!volOk) missing.push(`Volume ${analysis.volumeRelative?.toFixed(2)} < 1.2`);

  // 4. Reteste (preço perto de suporte/resistência)
  const retestLevel = long ? analysis.support : analysis.resistance;
  const distPct = retestLevel ? Math.abs(price - retestLevel) / price * 100 : 100;
  const retestOk = distPct < (edgeDiscovery ? 2 : 1.5);
  conditions.push({ key: "retest", label: CONDITION_LABELS.retest, ok: retestOk, detail: `Dist: ${distPct.toFixed(2)}%` });
  if (!retestOk) missing.push(`Sem reteste (${distPct.toFixed(2)}% do nível)`);

  // 5. CVD alinhado
  const cvdOk = long ? cvdTrend !== "FALLING" : cvdTrend !== "RISING";
  conditions.push({ key: "cvd", label: CONDITION_LABELS.cvd, ok: cvdOk, detail: `CVD: ${cvdTrend}` });
  if (!cvdOk) missing.push(`CVD contrário (${cvdTrend})`);

  // 6. Regime favorável
  const regimeOk = long
    ? analysis.regime !== "TREND_DOWN"
    : analysis.regime !== "TREND_UP";
  conditions.push({ key: "regime", label: CONDITION_LABELS.regime, ok: regimeOk, detail: `Regime: ${analysis.regime}` });
  if (!regimeOk) missing.push(`Regime contrário (${analysis.regime})`);

  // Scoring (0-100): estrutura 25 + regime 25 + candle 20 + volume 15 + retest 10 + cvd 5
  const weights = { structure: 25, regime: 25, candle: 20, volume: 15, retest: 10, cvd: 5 };
  const scoreComponents = {};
  let score = 0;
  for (const c of conditions) {
    const w = weights[c.key] || 0;
    scoreComponents[c.key] = c.ok ? w : 0;
    score += c.ok ? w : 0;
  }

  const passedCount = conditions.filter((c) => c.ok).length;
  const readyStrict = conditions.every((c) => c.ok);
  const readyRelaxed = passedCount >= 5; // permite 1 falha

  const level = classifyLevel({ readyStrict, readyRelaxed, score, volumeRelative: analysis.volumeRelative });
  const structureStop = long ? analysis.support : analysis.resistance;

  return {
    ready: readyStrict,
    readyRelaxed,
    score: Math.round(score * 10) / 10,
    level,
    conditions,
    missing,
    scoreComponents,
    breakout: structOk && candleOk,
    retested: retestOk,
    rejected: !candleOk,
    structureStop: structureStop || null,
    discoveryTags: edgeDiscovery ? [`tf_eval`, `relaxed_filters`] : [],
  };
}