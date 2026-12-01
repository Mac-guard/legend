// Heartbeat — grava timestamp em arquivo local + SystemState (se WRITE MODE).
// O healthcheck do Docker verifica se o heartbeat foi atualizado nos últimos 3 min.

import fs from "fs";
import path from "path";
import { config, isWriteMode } from "./config/settings.js";
import { base44, readEntities } from "./api/base44.js";
import { log } from "./logs.js";

const HEARTBEAT_FILE = path.join(config.logDir || "./logs", "heartbeat.json");

export async function heartbeat(cycle = "tick", stats = {}) {
  const ts = Date.now();
  const record = { ts, cycle, stats, at: new Date(ts).toISOString() };

  // Escreve em arquivo local (sempre — para Docker healthcheck)
  try {
    fs.mkdirSync(path.dirname(HEARTBEAT_FILE), { recursive: true });
    fs.writeFileSync(HEARTBEAT_FILE, JSON.stringify(record, null, 2));
  } catch (e) {
    log.warn("Heartbeat: falha ao escrever arquivo", e.message);
  }

  // Escreve em SystemState (se WRITE MODE)
  if (isWriteMode()) {
    try {
      const rows = await readEntities("SystemState", {}, { sort: "-created_date", limit: 1 });
      const items = Array.isArray(rows) ? rows : rows?.items ?? [];
      if (items[0]) {
        await base44.entities.SystemState.update(items[0].id, {
          schedulerHeartbeatAt: new Date(ts).toISOString(),
        });
      }
    } catch (e) {
      log.warn("Heartbeat: falha ao atualizar SystemState", e.message);
    }
  }

  // Log heartbeat (EngineLog em WRITE MODE)
  if (isWriteMode()) {
    try {
      await base44.entities.EngineLog.create({
        level: "INFO", scope: "monitor",
        message: `Worker heartbeat · ${cycle} · ${JSON.stringify(stats)}`,
        at: new Date(ts).toISOString(),
      });
    } catch { /* best-effort */ }
  }

  log.debug(`Heartbeat ${cycle}`, stats);
  return record;
}

export function readHeartbeatFile() {
  try {
    if (!fs.existsSync(HEARTBEAT_FILE)) return null;
    return JSON.parse(fs.readFileSync(HEARTBEAT_FILE, "utf-8"));
  } catch { return null; }
}

export function isAlive() {
  const h = readHeartbeatFile();
  if (!h) return false;
  return Date.now() - h.ts < config.heartbeatAlertMs;
}