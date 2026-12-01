// Engine Scan — varredura completa do universo. Mirror de scan.server.js.
// Em SHADOW MODE: executa tudo mas NÃO cria propostas/sinais/snapshots em Base44.

import {
  UNIVERSE, CONTEXT_TFS, PROFILES, DEFAULT_SETTINGS, LEVELS, DISCOVERY_TIMEFRAMES,
  DISCOVERY_MIN_SCORE, DIVERGENCE_LIMIT_PCT, STRATEGY_NAME, ENGINE_VERSION,
  PROPOSAL_TTL_CANDLES, TF_DURATION_MS, HARD_STOP_R, DISABLED_SETUPS, STALE_HARD_VETO,
  classifyLevel, classifyDataHealth,
} from "../config/universe.js";
import { fetchCandlesWithFailover, fetchTickerMap, fetchGateTickers, getHealthSummary, fetchOkxInstruments, fetchOkxOpenInterestHistory, fetchOkxFundingRate, fetchOkxLiquidationsBulk } from "../exchanges/failover.js";
import { analyzeAsset } from "./analysis.js";
import { evaluateSetup } from "./strategy.js";
import { computeFeedHealth, buildFeedHealthComponents } from "./feed-health.js";
import { hardStopLevelForNetCap, roundTripCostPct, computeLatencyCost } from "./risk.js";
import { classifySession, getBrazilHour, getBrazilWeekday, round } from "../utils/format.js";
import { mapLimit } from "../utils/time.js";
import { base44, readEntities } from "../api/base44.js";
import { isWriteMode, config } from "../config/settings.js";
import { log } from "../logs.js";

export async function ensureUniverse() {
  const rows = await readEntities("Asset", {});
  const seen = new Map();
  rows.forEach((r) => { if (!seen.has(r.symbol)) seen.set(r.symbol, r); });
  const existing = [...seen.values()];
  const missing = UNIVERSE.filter((a) => !seen.has(a.symbol));
  if (missing.length && isWriteMode()) {
    await base44.entities.Asset.bulkCreate(missing.map((a) => ({ symbol: a.symbol, base: a.base, gateContract: a.gateContract, layer: a.layer, enabled: true })));
  }
  return existing.length ? existing : UNIVERSE;
}

async function getSystemState() {
  const rows = await readEntities("SystemState", {}, { sort: "-created_date", limit: 50 });
  const items = Array.isArray(rows) ? rows : rows?.items ?? [];
  if (!items.length) {
    if (isWriteMode()) return base44.entities.SystemState.create({ ...DEFAULT_SETTINGS, liveTrading: false });
    return { ...DEFAULT_SETTINGS, id: "shadow-state", liveTrading: false };
  }
  return items[0];
}

async function updateSystemState(id, patch) {
  if (!isWriteMode() || !id || id === "shadow-state") return;
  try { await base44.entities.SystemState.update(id, patch); } catch (e) { log.warn("updateSystemState falhou", e.message); }
}

export async function runScan({ trigger = "automation" } = {}) {
  const startedAt = new Date();
  const state = await getSystemState();
  const profile = PROFILES[state.profile] || PROFILES.MODERADO;
  const equity = Number(state.equity) || DEFAULT_SETTINGS.equity;
  const maxSpread = Number(state.maxSpreadPct ?? DEFAULT_SETTINGS.maxSpreadPct);
  const edgeDiscovery = state.edgeDiscovery === true;
  const evalTfs = edgeDiscovery ? DISCOVERY_TIMEFRAMES : ["30m"];

  const assets = (await ensureUniverse()).filter((a) => a.enabled !== false);
  const universe = assets.length ? assets : UNIVERSE;

  const [okxTickersR, gateTickersR, instrR, liqR] = await Promise.allSettled([
    fetchTickerMap(),
    fetchGateTickers(),
    fetchOkxInstruments(),
    fetchOkxLiquidationsBulk(),
  ]);
  const tickers = okxTickersR.status === "fulfilled" ? okxTickersR.value : new Map();
  const liquidations = liqR.status === "fulfilled" ? liqR.value : new Map();
  const instruments = instrR.status === "fulfilled" ? instrR.value : new Map();
  const gateTickers = gateTickersR.status === "fulfilled" ? gateTickersR.value : new Map();

  const fetchTfs = edgeDiscovery ? [...CONTEXT_TFS, "5m", "10m", "15m"] : CONTEXT_TFS;

  const results = await mapLimit(universe, 3, async (asset) => {
    try {
      const candlesByTf = {};
      const sourcesByTf = {};
      const staleByTf = {};
      for (const tf of fetchTfs) {
        const r = await fetchCandlesWithFailover(asset, tf, 300);
        candlesByTf[tf] = r.candles || [];
        sourcesByTf[tf] = r.source;
        staleByTf[tf] = r.stale;
      }
      if ((candlesByTf["30m"] || []).length < 80) throw new Error("candles 30m insuficientes");
      if ((candlesByTf["4H"] || []).length < 210) throw new Error("candles 4H insuficientes");
      if ((candlesByTf["1D"] || []).length < 200) throw new Error("candles 1D insuficientes");

      const analysis = analyzeAsset({ asset, candlesByTf });
      const okxTicker = tickers.get(asset.symbol) || {};
      const gateTicker = asset.gateContract ? gateTickers.get(asset.gateContract) || {} : {};
      const bid = okxTicker.bid ?? gateTicker.bid ?? null;
      const ask = okxTicker.ask ?? gateTicker.ask ?? null;
      const last = okxTicker.last ?? gateTicker.last ?? analysis.price;
      const mid = bid && ask ? (bid + ask) / 2 : last;
      const spreadPct = bid && ask && mid ? ((ask - bid) / mid) * 100 : null;
      const fundingRate = okxTicker.fundingRate ?? gateTicker.fundingRate ?? null;
      let fundingExchange = okxTicker.fundingRate != null ? "OKX" : gateTicker.fundingRate != null ? "GATE" : null;
      let finalFunding = fundingRate;
      if (finalFunding == null || !Number.isFinite(finalFunding)) {
        try { finalFunding = await fetchOkxFundingRate(asset.symbol); fundingExchange = "OKX"; } catch { finalFunding = null; }
      }
      const ctVal = instruments.get(asset.symbol)?.ctVal || 1;
      let oiContracts = null, oiUsd = null, oiChangePct = null, oiExchange = null;
      try {
        const hist = await fetchOkxOpenInterestHistory(asset.symbol, 4);
        if (hist.length) {
          const lastRow = hist[hist.length - 1];
          oiContracts = lastRow.oi; oiUsd = lastRow.oiUsd || oiContracts * ctVal * (last || 1);
          if (hist.length >= 2 && hist[hist.length - 2].oi) oiChangePct = ((lastRow.oi - hist[hist.length - 2].oi) / hist[hist.length - 2].oi) * 100;
          oiExchange = "OKX";
        }
      } catch { /* OI opcional */ }
      const liq = liquidations.get(asset.symbol) || { longUsd: 0, shortUsd: 0, count: 0 };

      // CVD simples
      const cvdCandles = candlesByTf["30m"] || [];
      let cvd = 0, cvdTrend = "FLAT";
      for (const c of cvdCandles.slice(-40)) {
        cvd += (Number(c.c) >= Number(c.o) ? 1 : -1) * Number(c.v);
      }
      cvdTrend = cvd > 0 ? "RISING" : cvd < 0 ? "FALLING" : "FLAT";

      const candidates = [];
      for (const tf of evalTfs) {
        const tfCandles = candlesByTf[tf] || [];
        if (tfCandles.length < 80) continue;
        const tfAnalysis = tf === "30m" ? analysis : analyzeAsset({ asset, candlesByTf: { "1D": candlesByTf["1D"], "4H": candlesByTf["4H"], "2H": candlesByTf["2H"], "30m": tfCandles } });
        for (const direction of ["LONG", "SHORT"]) {
          const setup = evaluateSetup({ direction, candles: tfCandles, analysis: tfAnalysis, profile, edgeDiscovery, confirmationWindow: LEVELS.A.allowLateCandle ?? 2, cvdTrend });
          const level = classifyLevel({ readyStrict: setup.ready, readyRelaxed: setup.readyRelaxed, score: setup.score, volumeRelative: tfAnalysis.volumeRelative });
          candidates.push({ tf, side: direction, setup, analysis: tfAnalysis, score: setup.score, level, cvdTrend });
        }
      }

      return {
        ok: true, asset, analysis, candidates,
        ticker: { bid, ask, last, mid, spreadPct, source: okxTicker.source || "OKX" },
        derivatives: { oiContracts, oiUsd, oiChangePct, fundingRate: finalFunding, oiExchange, fundingExchange, liquidationTotal: liq.longUsd + liq.shortUsd, cvd, cvdTrend, liquidationExchange: "OKX" },
        stale: Object.values(staleByTf).some(Boolean),
        staleByTf,
      };
    } catch (error) {
      return { ok: false, asset, error: error?.message || "falha" };
    }
  });

  const okResults = results.filter((r) => r.ok);
  const staleCount = okResults.filter((r) => r.stale).length;
  const healthSummary = getHealthSummary();
  const latencies = ["OKX", "GATE"].map((k) => healthSummary[k]).filter((h) => h.attempts > 0).map((h) => h.latencyMs);
  const avgLatencyMs = latencies.length ? latencies.reduce((s, v) => s + v, 0) / latencies.length : null;

  // Data Health (simplificado)
  const availability = okResults.length / (universe.length || 1);
  const dataHealthScore = Math.round((availability * 0.4 + (avgLatencyMs && avgLatencyMs < 800 ? 0.2 : 0.1) + (1 - staleCount / (universe.length || 1)) * 0.25 + 0.15 * (1 - staleCount / (universe.length || 1))) * 100);
  const dataHealthTier = classifyDataHealth(dataHealthScore);
  const dataHealthBlock = dataHealthTier.key === "BLOCKED";

  // Geração de propostas
  const openPositions = await readEntities("PaperPosition", { status: "OPEN" });
  const positionSymbols = new Set(openPositions.map((p) => p.symbol));
  const aggregateRisk = openPositions.reduce((s, p) => s + (Number(p.riskPct) || 0), 0);
  const minRequired = edgeDiscovery ? DISCOVERY_MIN_SCORE : (dataHealthTier.key === "LIMITED" ? 85 : profile.minScore);

  const proposals = [];
  const signals = [];
  const almostSignals = [];
  const scannedAt = new Date().toISOString();
  let generated = 0, blocked = 0;

  okResults.forEach((result) => {
    const { asset, analysis, candidates, ticker, derivatives, stale } = result;
    const best = candidates.reduce((acc, c) => (c.score > (acc?.score ?? -1) ? c : acc), null);

    candidates.forEach((cand) => {
      const { setup, analysis: tfAnalysis, score, level, tf, side } = cand;
      const blockReasons = [];
      if (stale) blockReasons.push("STALE veto duro");
      if (dataHealthBlock) blockReasons.push(`Data Health ${dataHealthScore}% — BLOQUEADO`);
      if (ticker.spreadPct != null && ticker.spreadPct > maxSpread) blockReasons.push(`Spread ${ticker.spreadPct.toFixed(2)}% > ${maxSpread}%`);

      const hardDataBlock = dataHealthBlock || stale;
      const qualifiesByScore = score >= minRequired;
      const actionable = level != null && qualifiesByScore && !hardDataBlock;

      if (actionable && tfAnalysis.atr) {
        const proposalBlockers = [...blockReasons];
        if (positionSymbols.has(asset.symbol)) proposalBlockers.push("Já existe posição aberta");
        if (openPositions.length >= profile.maxPositions) proposalBlockers.push(`Limite de ${profile.maxPositions} posições`);
        if (aggregateRisk + profile.riskPct > profile.maxAggregateRisk) proposalBlockers.push("Risco agregado excedido");

        const atr = tfAnalysis.atr;
        const rawEntry = side === "LONG" ? ticker.ask : ticker.bid;
        const entry = rawEntry || tfAnalysis.price;
        let stop = setup.structureStop ?? (side === "LONG" ? entry - 1.2 * atr : entry + 1.2 * atr);
        let distance = Math.abs(entry - stop);
        if (distance < atr * 0.75) { distance = atr * 0.75; stop = side === "LONG" ? entry - distance : entry + distance; }
        else if (distance > atr * 1.5) { distance = atr * 1.5; stop = side === "LONG" ? entry - distance : entry + distance; }
        const target1 = side === "LONG" ? entry + atr * 2 : entry - atr * 2;
        const target2 = side === "LONG" ? entry + atr * 4 : entry - atr * 4;
        const riskAmount = (equity * profile.riskPct) / 100;
        const size = distance > 0 ? riskAmount / distance : 0;
        const hardStop = side === "LONG" ? entry - HARD_STOP_R * distance : entry + HARD_STOP_R * distance;
        const ttlMs = PROPOSAL_TTL_CANDLES * (TF_DURATION_MS[tf] || 30 * 60000);

        const signalId = `MG-${Date.now().toString(36).toUpperCase()}-${asset.base}-${tf}`;
        const payload = {
          signalId, symbol: asset.symbol, base: asset.base, side, strategy: STRATEGY_NAME,
          status: proposalBlockers.length ? "BLOCKED" : "PENDING",
          provider: ticker.source || "OKX", level, timeframe: tf,
          bid: round(ticker.bid, 6), ask: round(ticker.ask, 6),
          spreadPct: round(ticker.spreadPct, 4), entry: round(entry, 6), stop: round(stop, 6),
          target1: round(target1, 6), target2: round(target2, 6), atr: round(atr, 8),
          volumeRelative: round(tfAnalysis.volumeRelative, 3), vwap: round(tfAnalysis.vwap, 6),
          support: round(tfAnalysis.support, 6), resistance: round(tfAnalysis.resistance, 6),
          dailyRegime: tfAnalysis.regimeDaily, fourHourRegime: tfAnalysis.regime4h,
          score, scoreComponents: setup.scoreComponents,
          conditions: setup.conditions, missingReasons: level === "PRE" ? setup.missing : [],
          openInterest: round(derivatives.oiUsd, 2), fundingRate: round(derivatives.fundingRate, 6),
          cvdTrend: derivatives.cvdTrend, liquidationTotal: round(derivatives.liquidationTotal, 2),
          riskAmount: round(riskAmount, 2), riskPct: profile.riskPct,
          rewardRisk: round(Math.abs(target1 - entry) / distance, 2), size: round(size, 6),
          notional: round(size * entry, 2), equity, profile: profile.key,
          blockReasons: proposalBlockers, expiresAt: new Date(Date.now() + ttlMs).toISOString(),
          scannedAt, engineVersion: ENGINE_VERSION,
        };

        if (proposalBlockers.length) { blocked += 1; } else { generated += 1; }
        proposals.push(payload);

        // SignalLog
        const heartbeatAge = state.schedulerHeartbeatAt ? Date.now() - new Date(state.schedulerHeartbeatAt).getTime() : null;
        const fh = computeFeedHealth(buildFeedHealthComponents({
          stale, dataHealthScore, oiAvailable: derivatives.oiUsd != null,
          fundingAvailable: derivatives.fundingRate != null, heartbeatAge, gaps: 0,
        }));
        signals.push({
          signalId, symbol: asset.symbol, base: asset.base, side, setup: cand.setup?.setupKey || "ALPHA_STRUCTURE",
          timeframe: tf, status: proposalBlockers.length ? "BLOCKED" : "GENERATED", level, score,
          scoreComponents: setup.scoreComponents, regime: tfAnalysis.regime,
          session: classifySession(new Date()), hourBrl: getBrazilHour(new Date()), weekdayBrl: getBrazilWeekday(new Date()),
          entry: round(entry, 6), stop: round(stop, 6), target1: round(target1, 6), target2: round(target2, 6),
          openInterest: round(derivatives.oiUsd, 2), fundingRate: round(derivatives.fundingRate, 6),
          cvd: round(derivatives.cvd, 2), cvdTrend: derivatives.cvdTrend, volumeRelative: round(tfAnalysis.volumeRelative, 3),
          atr: round(atr, 8), atrPct: round(tfAnalysis.atrPct, 3), vwap: round(tfAnalysis.vwap, 6),
          liquidationTotal: round(derivatives.liquidationTotal, 2), spreadPct: round(ticker.spreadPct, 4),
          signalExchange: ticker.source, oiExchange: derivatives.oiExchange, fundingExchange: derivatives.fundingExchange,
          liquidationExchange: derivatives.liquidationExchange, feedHealth: fh, tSignal: scannedAt,
          signalPrice: round(entry, 6), blockReasons: proposalBlockers, scannedAt, engineVersion: ENGINE_VERSION,
        });
      } else if (level) {
        almostSignals.push({
          symbol: asset.symbol, base: asset.base, side, level, regime: cand.analysis.regime,
          score, missing: setup.missing, missingCount: setup.missing.length,
          price: round(ticker.mid ?? tfAnalysis.price, 6), detail: `Pré-sinal ${tf}`, scannedAt,
        });
      }
    });
  });

  // Escritas (suprimidas em SHADOW)
  const finishedAt = new Date();
  const durationMs = finishedAt.getTime() - startedAt.getTime();

  if (isWriteMode()) {
    try {
      // Limpa snapshots antigos e cria novos
      await base44.entities.MarketSnapshot.deleteMany({});
      const snapshots = okResults.map((r) => ({
        symbol: r.asset.symbol, base: r.asset.base, layer: r.asset.layer,
        price: round(r.ticker.mid ?? r.analysis.price, 6),
        bid: round(r.ticker.bid, 6), ask: round(r.ticker.ask, 6),
        regime: r.analysis.regime, regimeDaily: r.analysis.regimeDaily, regime4h: r.analysis.regime4h,
        score: r.candidates[0]?.score || 0, scoreSide: r.candidates[0]?.side || null,
        atr: round(r.analysis.atr, 8), rsi: round(r.analysis.rsi, 2),
        vwap: round(r.analysis.vwap, 6), volumeRelative: round(r.analysis.volumeRelative, 3),
        openInterest: round(r.derivatives.oiUsd, 2), fundingRate: round(r.derivatives.fundingRate, 6),
        cvdTrend: r.derivatives.cvdTrend, dataSource: r.ticker.source || "OKX",
        stale: r.stale, dataStatus: r.stale ? "STALE" : "OK", scannedAt,
      }));
      if (snapshots.length) await base44.entities.MarketSnapshot.bulkCreate(snapshots);
      if (proposals.length) await base44.entities.Proposal.bulkCreate(proposals);
      await base44.entities.AlmostSignal.deleteMany({});
      if (almostSignals.length) await base44.entities.AlmostSignal.bulkCreate(almostSignals);
      if (signals.length) await base44.entities.SignalLog.bulkCreate(signals);
      await base44.entities.ScanRun.create({
        trigger, status: okResults.length ? "OK" : "FAILED",
        startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), durationMs,
        assetsRequested: universe.length, assetsOk: okResults.length, assetsFailed: universe.length - okResults.length,
        proposalsCreated: generated, proposalsBlocked: blocked, almostSignals: almostSignals.length,
        notes: `Worker ${ENGINE_VERSION} ${edgeDiscovery ? "· EDGE_DISCOVERY" : ""} · Data Health ${dataHealthScore}%`,
      });
      await updateSystemState(state.id, {
        lastScanAt: finishedAt.toISOString(),
        dataHealthScore, schedulerHeartbeatAt: finishedAt.toISOString(),
        engineVersion: ENGINE_VERSION, liveTrading: false,
      });
      await base44.entities.EngineLog.bulkCreate([{
        level: "INFO", scope: "scanner",
        message: `Worker scan: ${okResults.length}/${universe.length} ativos · ${generated} propostas · ${blocked} bloqueios · Data Health ${dataHealthScore}%`,
        meta: { trigger, durationMs, generated, blocked, dataHealthScore }, at: finishedAt.toISOString(),
      }]);
    } catch (e) { log.error("Escrita do scan falhou", e.message); }
  }

  log.info(`Scan ${trigger}: ${okResults.length}/${universe.length} ativos · ${generated} gerados · ${blocked} bloqueios · DH ${dataHealthScore}% · ${durationMs}ms`, { mode: config.workerMode });
  return { okResults: okResults.length, generated, blocked, dataHealthScore, durationMs, proposals, signals };
}