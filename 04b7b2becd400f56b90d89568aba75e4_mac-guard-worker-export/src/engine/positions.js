// Engine Positions — avaliação e auto-close de posições abertas.
// Mirror de paper.server.js (evaluatePositions + closePayload).

import { DEFAULT_SETTINGS, ENGINE_VERSION, HARD_STOP_R } from "../config/universe.js";
import { fetchCandlesWithFailover, fetchTickerMap } from "../exchanges/failover.js";
import { reconcile1m, slippageR } from "./risk.js";
import { round } from "../utils/format.js";
import { mapLimit } from "../utils/time.js";
import { base44, readEntities } from "../api/base44.js";
import { isWriteMode } from "../config/settings.js";
import { log } from "../logs.js";

function closePayload(position, exitMark, reason) {
  const dir = position.side === "LONG" ? 1 : -1;
  const exitPrice = exitMark;
  const feeRate = (Number(position.feeRatePct ?? DEFAULT_SETTINGS.takerFeePct) || 0) / 100;
  const entryFee = Number(position.fees) || Number(position.notional || 0) * feeRate;
  const exitFee = Math.abs(exitPrice * (position.size || 0)) * feeRate;
  const fees = entryFee + exitFee;
  const openedAt = position.openedAt ? new Date(position.openedAt).getTime() : Date.now();
  const hours = Math.max(0, (Date.now() - openedAt) / 3600000);
  const fundingRate = (Number(position.fundingRatePct ?? DEFAULT_SETTINGS.fundingRatePct) || 0) / 100;
  const funding = Math.abs(position.notional || 0) * fundingRate * (hours / 8);
  const gross = (exitPrice - position.entryPrice) * (position.size || 0) * dir;
  const net = gross - fees - funding;
  const size = Number(position.size) || 0;
  const rDistance = Math.abs(Number(position.entryPrice) - Number(position.initialStop ?? position.stop));
  let risk = Number(position.riskAmount) || 0;
  if ((!risk || risk <= 0) && rDistance > 0 && size > 0) risk = rDistance * size;
  const entry = Number(position.entryPrice) || exitPrice;
  const hw = Number(position.highWater ?? entry);
  const lw = Number(position.lowWater ?? entry);
  const mfePrice = Math.max(0, dir > 0 ? hw - entry : entry - lw);
  const maePrice = Math.min(0, dir > 0 ? lw - entry : entry - hw);
  const mfe = Math.max(Number(position.mfe) || 0, mfePrice);
  const mae = Math.min(Number(position.mae) || 0, maePrice);
  const mfeR = risk > 0 ? round((mfe * size) / risk, 3) : 0;
  const maeR = risk > 0 ? round((mae * size) / risk, 3) : 0;
  const rMultiple = risk > 0 ? round(net / risk, 3) : 0;
  return {
    status: "CLOSED", exitPrice: round(exitPrice), exitReason: reason,
    closedAt: new Date().toISOString(), durationMinutes: Math.round(hours * 60),
    fees: round(fees, 4), funding: round(funding, 4), grossPnl: round(gross, 4),
    netPnl: round(net, 4), rMultiple, unrealizedPnl: 0,
    mfe: round(mfe, 6), mae: round(mae, 6), mfeR, maeR,
  };
}

export async function evaluatePositions() {
  const positions = await readEntities("PaperPosition", { status: "OPEN" });
  const items = Array.isArray(positions) ? positions : positions?.items ?? [];
  if (!items.length) return { evaluated: 0, closed: 0 };

  const tickers = await fetchTickerMap();
  const now = Date.now();
  const updates = [];
  let closed = 0;
  const closures = [];

  // Pré-busca de velas 1m para reconciliação
  const candlesByPos = new Map();
  await mapLimit(items, 3, async (pos) => {
    const sinceMs = pos.lastEvalAt ? new Date(pos.lastEvalAt).getTime() : (pos.openedAt ? new Date(pos.openedAt).getTime() : now - 120 * 60000);
    try {
      const r = await fetchCandlesWithFailover({ base: pos.base, symbol: pos.symbol, gateContract: null }, "1m", 120);
      candlesByPos.set(pos.id, (r.candles || []).filter((c) => c.t >= sinceMs && c.t < now));
    } catch { candlesByPos.set(pos.id, []); }
  });

  items.forEach((position) => {
    const ticker = tickers.get(position.symbol);
    const long = position.side === "LONG";
    const dir = long ? 1 : -1;

    if (!ticker || (!ticker.bid && !ticker.ask && !ticker.last)) {
      updates.push({ id: position.id, unmonitored: true, lastEvalAt: new Date(now).toISOString() });
      return;
    }

    const mark = long ? ticker.bid ?? ticker.last : ticker.ask ?? ticker.last;
    if (!mark) return;
    const refPrice = ticker.last ?? mark;

    const oneMin = candlesByPos.get(position.id) || [];
    const candleHigh = oneMin.length ? Math.max(...oneMin.map((c) => c.h)) : null;
    const candleLow = oneMin.length ? Math.min(...oneMin.map((c) => c.l)) : null;
    const highWater = Math.max(Number(position.highWater ?? position.entryPrice), refPrice, candleHigh ?? -Infinity);
    const lowWater = Math.min(Number(position.lowWater ?? position.entryPrice), refPrice, candleLow ?? Infinity);

    let stop = position.stop;
    let target1Hit = Boolean(position.target1Hit);
    if (!target1Hit && (long ? mark >= position.target1 : mark <= position.target1)) {
      target1Hit = true;
      stop = long ? Math.max(stop, position.entryPrice) : Math.min(stop, position.entryPrice);
    }
    let trailingStop = position.trailingStop;
    if (target1Hit && position.atr) {
      const candidate = long ? highWater - position.atr * 3 : lowWater + position.atr * 3;
      trailingStop = trailingStop == null ? candidate : long ? Math.max(trailingStop, candidate) : Math.min(trailingStop, candidate);
    }
    const effectiveStop = trailingStop ?? stop;

    const rDistance = Math.abs(Number(position.entryPrice) - Number(position.initialStop ?? position.stop));
    const hardStopPrice = Number(position.hardStop) || (rDistance > 0 ? (long ? position.entryPrice - HARD_STOP_R * rDistance : position.entryPrice + HARD_STOP_R * rDistance) : null);

    let exitReason = null;
    let exitMark = mark;
    const perceivedTs = new Date(now).toISOString();

    const openedMs = position.openedAt ? new Date(position.openedAt).getTime() : now;
    if (now - openedMs > 24 * 3600000) { exitReason = "TIME_24H"; }

    if (!exitReason && oneMin.length) {
      const r = reconcile1m({ side: position.side, entry: position.entryPrice, stop: effectiveStop, hardStop: hardStopPrice, target2: position.target2, target1Hit, candles: oneMin, slippageBps: Number(DEFAULT_SETTINGS.slippageBps) || 0 });
      if (r) { exitReason = r.reason; exitMark = r.fillPrice; }
    }

    if (!exitReason) {
      if (hardStopPrice != null) {
        if (long ? mark <= hardStopPrice : mark >= hardStopPrice) { exitReason = "HARD_STOP_R"; exitMark = hardStopPrice; }
      }
      if (!exitReason) {
        if (long) {
          if (mark <= effectiveStop) exitReason = target1Hit ? "TRAILING_STOP" : "STOP";
          else if (mark >= position.target2) exitReason = "TARGET_2";
        } else {
          if (mark >= effectiveStop) exitReason = target1Hit ? "TRAILING_STOP" : "STOP";
          else if (mark <= position.target2) exitReason = "TARGET_2";
        }
        if (exitReason) exitMark = mark;
      }
    }

    if (exitReason) {
      closed += 1;
      const cp = closePayload({ ...position, highWater, lowWater }, exitMark, exitReason);
      updates.push({ id: position.id, ...cp, markPrice: round(mark), highWater: round(highWater), lowWater: round(lowWater), trailingStop: round(trailingStop), target1Hit, lastEvalAt: perceivedTs, unmonitored: false });
      if (position.signalId) closures.push({ signalId: position.signalId, netPnl: cp.netPnl, rMultiple: cp.rMultiple, exitReason });
    } else {
      updates.push({
        id: position.id, markPrice: round(mark), highWater: round(highWater), lowWater: round(lowWater),
        mfe: round(Math.max(Number(position.mfe) || 0, dir > 0 ? highWater - position.entryPrice : position.entryPrice - lowWater), 6),
        mae: round(Math.min(Number(position.mae) || 0, dir > 0 ? lowWater - position.entryPrice : position.entryPrice - highWater), 6),
        stop: round(stop), trailingStop: round(trailingStop), target1Hit,
        unrealizedPnl: round((mark - position.entryPrice) * (position.size || 0) * dir, 4),
        lastEvalAt: perceivedTs, unmonitored: false,
      });
    }
  });

  if (isWriteMode() && updates.length) {
    try {
      await base44.entities.PaperPosition.bulkUpdate(updates);
      if (closures.length) {
        for (const c of closures) {
          try {
            const sigs = await readEntities("SignalLog", { signalId: c.signalId }, { limit: 1 });
            const sigItems = Array.isArray(sigs) ? sigs : sigs?.items ?? [];
            if (sigItems[0]) await base44.entities.SignalLog.update(sigItems[0].id, { status: "CLOSED", netPnl: c.netPnl, rMultiple: c.rMultiple, exitReason: c.exitReason, closedAt: new Date().toISOString() });
          } catch { /* best-effort */ }
        }
      }
    } catch (e) { log.error("BulkUpdate posições falhou", e.message); }
  }

  log.info(`evaluatePositions: ${items.length} avaliadas, ${closed} fechadas`, { mode: isWriteMode() ? "write" : "shadow", closed });
  return { evaluated: items.length, closed };
}