// MAC GUARD WORKER — Entry point.
// Inicia o scheduler que roda 24/7, independente de navegador.

import { config } from "./config/settings.js";
import { log } from "./logs.js";
import { startScheduler } from "./scheduler.js";
import { isAlive } from "./heartbeat.js";

// Graceful shutdown
let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info(`Worker encerrando (${signal})...`);
  // O scheduler loop terminará naturalmente no próximo sleep
  setTimeout(() => {
    log.info("Worker encerrado.");
    process.exit(0);
  }, 2000);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("uncaughtException", (err) => {
  log.error("Uncaught exception", err.message);
  log.error(err.stack || "");
});
process.on("unhandledRejection", (reason) => {
  log.error("Unhandled rejection", String(reason));
});

// Banner
log.info("═══════════════════════════════════════════════════════════");
log.info("  MAC GUARD ALPHA V2 — Worker Externo 24/7");
log.info("  Paper Trading Only — Nenhuma ordem real");
log.info(`  Modo: ${config.workerMode.toUpperCase()}`);
log.info(`  Engine: 2.6.0`);
log.info("═══════════════════════════════════════════════════════════");

if (config.workerMode === "shadow") {
  log.info("⚠ SHADOW MODE ativo: nenhuma escrita em Base44. Validação apenas.");
} else if (config.workerMode === "write") {
  log.info("✓ WRITE MODE ativo: o Worker cria propostas, sinais e posições em Base44.");
  if (!config.base44AppId || !config.base44Pat) {
    log.error("FATAL: BASE44_APP_ID e BASE44_PAT são obrigatórios em WRITE MODE.");
    log.error("Crie um Personal Access Token em Workspace settings → Secrets → Personal access tokens.");
    process.exit(1);
  }
}

// Inicia o scheduler
startScheduler().catch((err) => {
  log.error("Erro fatal ao iniciar scheduler", err.message);
  process.exit(1);
});