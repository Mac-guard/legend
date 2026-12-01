// Scheduler — orquestra os ciclos do Worker (1m / 5m / 30m).
// Substitui o useScheduler do app (que dependia da aba aberta).

import { config } from "./config/settings.js";
import { tickerDue, scanDue, nextScanClose, sleep } from "./utils/time.js";
import { fetchTickerMap } from "./exchanges/failover.js";
import { runScan } from "./engine/scan.js";
import { evaluatePositions } from "./engine/positions.js";
import { expireProposals, autoApprovePending } from "./engine/proposals.js";
import { runConfluenceShadow } from "./engine/confluence.js";
import { heartbeat } from "./heartbeat.js";
import { readEntities } from "./api/base44.js";
import { log } from "./logs.js";

let running = false;
let lastTickerAt = null;

export async function tick(force = false) {
  if (running) { log.debug("Tick pulado: ciclo anterior ainda em execução"); return; }
  running = true;
  const stats = { positions: 0, closed: 0, expired: 0, scan: null, autoOpened: 0 };

  try {
    // 1. Avaliar posições (1m) — sempre
    const pos = await evaluatePositions();
    stats.positions = pos.evaluated;
    stats.closed = pos.closed;

    // 2. Expirar propostas (1m) — sempre
    stats.expired = await expireProposals();

    // 3. Refresh tickers (5m) — se devido
    if (tickerDue(lastTickerAt, Date.now(), config.tickerIntervalMs)) {
      try {
        await fetchTickerMap();
        lastTickerAt = new Date().toISOString();
        log.debug("Tickers atualizados");
      } catch (e) {
        log.warn("Refresh tickers falhou", e.message);
      }
    }

    // 4. Scanner (30m + margem) — se devido
    const stateRows = await readEntities("SystemState", {}, { sort: "-created_date", limit: 1 });
    const stateItems = Array.isArray(stateRows) ? stateRows : stateRows?.items ?? [];
    const state = stateItems[0] || {};
    const scannerOn = state.automationEnabled !== false && state.scannerEnabled !== false;

    if (scannerOn && (force || scanDue(state.lastScanAt))) {
      try {
        stats.scan = await runScan({ trigger: "automation" });
        // 5. Confluência shadow (junto com scan)
        await runConfluenceShadow();
        // 6. AUTO_TEST (após scan, se ligado)
        if (state.autoTest === true) {
          const auto = await autoApprovePending();
          stats.autoOpened = auto.opened || 0;
        }
      } catch (e) {
        log.error("Scan falhou", e.message);
        stats.scan = { error: e.message };
      }
    }

    // 7. Heartbeat (sempre)
    await heartbeat("tick", stats);

    const nextClose = nextScanClose().nextClose;
    log.debug(`Tick completo. Próximo scan: ${new Date(nextClose).toISOString()}`, stats);
  } catch (e) {
    log.error("Tick falhou", e.message);
  } finally {
    running = false;
  }
}

// Loop principal — roda para sempre
export async function startScheduler() {
  log.info("Scheduler iniciado", {
    mode: config.workerMode,
    tickMs: config.tickIntervalMs,
    tickerMs: config.tickerIntervalMs,
    scanMarginMs: config.scanMarginMs,
  });

  // Primeiro tick imediato (bootstrap)
  log.info("Executando primeiro tick (bootstrap)...");
  await tick(true);

  // Loop contínuo
  while (true) {
    await sleep(config.tickIntervalMs);
    await tick(false);
  }
}