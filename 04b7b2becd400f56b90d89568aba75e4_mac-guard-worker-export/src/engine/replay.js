// Engine Replay — replay de trades fechados com velas de 1m para validação de stops.
// Mirror de replay.server.js. Read-only: nunca altera posições.

import { fetchCandlesWithFailover } from "../exchanges/failover.js";
import { reconcile1m, slippageR } from "./risk.js";
import { HARD_STOP_R } from "../config/universe.js";
import { round } from "../utils/format.js";
import { mapLimit } from "../utils/time.js";
import { readEntities } from "../api/base44.js";
import { log } from "../logs.js";

export async function replayClosedPositions() {
  const closed = await readEntities("PaperPosition", { status: "CLOSED" });
  const items = Array.isArray(closed) ? closed : closed?.items ?? [];
  if (!items.length) return { replayed: 0, capBreaches: 0 };

  const results = await mapLimit(items.slice(0, 100), 3, async (pos) => {
    try {
      const openedMs = pos.openedAt ? new Date(pos.openedAt).getTime() : 0;
      const closedMs = pos.closedAt ? new Date(pos.closedAt).getTime() : Date.now();
      const r = await fetchCandlesWithFailover({ base: pos.base, symbol: pos.symbol, gateContract: null }, "1m", 300);
      const candles = (r.candles || []).filter((c) => c.t >= openedMs && c.t <= closedMs);
      if (!candles.length) return { id: pos.id, ok: false, reason: "sem candles 1m" };

      const rDistance = Math.abs(Number(pos.entryPrice) - Number(pos.initialStop ?? pos.stop));
      const hardStop = Number(pos.hardStop) || (rDistance > 0 ? (pos.side === "LONG" ? pos.entryPrice - HARD_STOP_R * rDistance : pos.entryPrice + HARD_STOP_R * rDistance) : null);

      const recon = reconcile1m({
        side: pos.side, entry: pos.entryPrice, stop: pos.initialStop ?? pos.stop,
        hardStop, target2: pos.target2, target1Hit: pos.target1Hit, candles,
        slippageBps: 3,
      });

      const capBreach = recon?.reason === "HARD_STOP_R" && rDistance > 0
        ? Math.abs(recon.fillPrice - hardStop) / rDistance > 0.3
        : false;

      return {
        id: pos.id, ok: true, base: pos.base, side: pos.side,
        firstTouch: recon ? { reason: recon.reason, fillPrice: recon.fillPrice, ts: recon.firstTouchTs } : null,
        capBreach, candleCount: candles.length,
      };
    } catch (e) {
      return { id: pos.id, ok: false, reason: e.message };
    }
  });

  const replayed = results.filter((r) => r.ok).length;
  const capBreaches = results.filter((r) => r.capBreach).length;
  log.info(`Replay: ${replayed}/${items.length} trades, ${capBreaches} cap breaches`);
  return { replayed, capBreaches, results };
}