// Engine Proposals — expiração de propostas + AUTO_TEST.
// Mirror de paper.server.js (expireProposals + autoApprovePending).

import { PROFILES, DEFAULT_SETTINGS, ENGINE_VERSION, DISCOVERY_PRIORITY_SCORE, HARD_STOP_R } from "../config/universe.js";
import { fetchTickerMap } from "../exchanges/failover.js";
import { hardStopLevelForNetCap, roundTripCostPct, computeLatencyCost } from "./risk.js";
import { round } from "../utils/format.js";
import { base44, readEntities } from "../api/base44.js";
import { isWriteMode } from "../config/settings.js";
import { log } from "../logs.js";

export async function expireProposals() {
  const pending = await readEntities("Proposal", { status: "PENDING" });
  const items = Array.isArray(pending) ? pending : pending?.items ?? [];
  const now = Date.now();
  const expired = items
    .filter((p) => p.expiresAt && new Date(p.expiresAt).getTime() < now)
    .map((p) => ({ id: p.id, status: "EXPIRED" }));
  if (expired.length && isWriteMode()) {
    try { await base44.entities.Proposal.bulkUpdate(expired); } catch (e) { log.warn("expireProposals falhou", e.message); }
  }
  return expired.length;
}

export async function autoApprovePending() {
  if (!isWriteMode()) {
    log.info("autoApprovePending: suprimido (SHADOW MODE)");
    return { opened: 0, reason: "shadow" };
  }

  const stateRows = await readEntities("SystemState", {}, { sort: "-created_date", limit: 1 });
  const stateItems = Array.isArray(stateRows) ? stateRows : stateRows?.items ?? [];
  const state = stateItems[0] || { ...DEFAULT_SETTINGS, autoTest: false, profile: "MODERADO" };
  if (state.autoTest !== true) return { opened: 0, reason: "autoTest OFF" };

  const profile = PROFILES[state.profile] || PROFILES.MODERADO;
  const tickers = await fetchTickerMap();

  let open = await readEntities("PaperPosition", { status: "OPEN" });
  let openItems = Array.isArray(open) ? open : open?.items ?? [];
  const pending = await readEntities("Proposal", { status: "PENDING" });
  const pendingItems = (Array.isArray(pending) ? pending : pending?.items ?? [])
    .filter((p) => !p.expiresAt || new Date(p.expiresAt).getTime() >= Date.now())
    .sort((a, b) => {
      const ap = Number(a.score) >= DISCOVERY_PRIORITY_SCORE ? 1 : 0;
      const bp = Number(b.score) >= DISCOVERY_PRIORITY_SCORE ? 1 : 0;
      return bp - ap || (Number(b.score) || 0) - (Number(a.score) || 0);
    });

  let opened = 0;
  for (const proposal of pendingItems) {
    if (openItems.some((p) => p.symbol === proposal.symbol)) continue;
    if (openItems.length >= profile.maxPositions) continue;

    const aggregate = openItems.reduce((s, p) => s + (Number(p.riskPct) || 0), 0);
    if (aggregate + profile.riskPct > profile.maxAggregateRisk + 1e-9) continue;

    const ticker = tickers.get(proposal.symbol);
    const rawEntry = proposal.side === "LONG" ? ticker?.ask ?? proposal.ask : ticker?.bid ?? proposal.bid;
    if (!rawEntry) continue;

    const slippage = (Number(state.slippageBps ?? DEFAULT_SETTINGS.slippageBps) || 0) / 10000;
    const entryPrice = proposal.side === "LONG" ? rawEntry * (1 + slippage) : rawEntry * (1 - slippage);
    const distance = Math.abs(entryPrice - proposal.stop);
    if (!distance) continue;

    const rtCost = roundTripCostPct(Number(state.takerFeePct ?? DEFAULT_SETTINGS.takerFeePct), Number(state.slippageBps ?? DEFAULT_SETTINGS.slippageBps), Number(state.fundingRatePct ?? DEFAULT_SETTINGS.fundingRatePct), 8);
    const hs = hardStopLevelForNetCap(entryPrice, proposal.stop, proposal.side, rtCost, 1.3);
    if (!hs.valid) continue;

    const equity = Number(state.equity) || DEFAULT_SETTINGS.equity;
    const riskAmount = (equity * profile.riskPct) / 100;
    const size = riskAmount / distance;
    const notional = size * entryPrice;
    const feeRatePct = Number(state.takerFeePct ?? DEFAULT_SETTINGS.takerFeePct);
    const fees = (notional * feeRatePct) / 100;
    const latencyCost = computeLatencyCost({ signalPrice: proposal.entry, fillPrice: entryPrice, entry: entryPrice, stop: proposal.stop, side: proposal.side, atr: proposal.atr });

    try {
      const position = await base44.entities.PaperPosition.create({
        signalId: proposal.signalId, proposalId: proposal.id,
        symbol: proposal.symbol, base: proposal.base, side: proposal.side,
        strategy: proposal.strategy, profile: profile.key, status: "OPEN",
        entryPrice: round(entryPrice), entryRawPrice: round(rawEntry), markPrice: round(rawEntry),
        stop: round(proposal.stop), initialStop: round(proposal.stop), hardStop: round(hs.level),
        trailingStop: null, target1: round(proposal.target1), target2: round(proposal.target2),
        target1Hit: false, atr: proposal.atr, size: round(size), notional: round(notional, 2),
        riskAmount: round(riskAmount, 2), riskPct: profile.riskPct, feeRatePct,
        fundingRatePct: Number(state.fundingRatePct ?? DEFAULT_SETTINGS.fundingRatePct),
        fees: round(fees, 4), funding: 0, mfe: 0, mae: 0,
        highWater: round(rawEntry), lowWater: round(rawEntry), unrealizedPnl: 0,
        dailyRegime: proposal.dailyRegime, fourHourRegime: proposal.fourHourRegime,
        vwap: proposal.vwap, volumeRelative: proposal.volumeRelative,
        structure: { support: proposal.support, resistance: proposal.resistance },
        entryScore: proposal.score, level: proposal.level ?? null, timeframe: proposal.timeframe ?? "30m",
        signalExchange: proposal.provider || "OKX", entryExchange: "OKX",
        tSignal: proposal.scannedAt || null, tFill: new Date().toISOString(),
        signalPrice: round(proposal.entry, 6),
        latencyCostR: latencyCost.latencyCostR, latencyCostPct: latencyCost.latencyCostPct, latencyCostAtr: latencyCost.latencyCostAtr,
        openedAt: new Date().toISOString(), engineVersion: ENGINE_VERSION,
        executionTimeframe: proposal.timeframe ?? "30m",
      });

      await base44.entities.Proposal.update(proposal.id, { status: "APPROVED", approvedAt: new Date().toISOString(), positionId: position.id });
      openItems.push(position);
      opened += 1;
    } catch (e) {
      log.error("autoApprovePending: erro ao criar posição", e.message);
    }
  }

  if (opened) {
    try {
      await base44.entities.SystemState.update(state.id, { autoTestTrades: (Number(state.autoTestTrades) || 0) + opened });
      await base44.entities.EngineLog.create({
        level: "INFO", scope: "auto-test",
        message: `Worker AUTO_TEST aprovou ${opened} sinais automaticamente (paper)`,
        at: new Date().toISOString(),
      });
    } catch { /* best-effort */ }
  }

  log.info(`autoApprovePending: ${opened} posições abertas`);
  return { opened };
}