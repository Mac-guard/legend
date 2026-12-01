// Sistema de logs — console colorido + arquivo rotativo.
// Níveis: debug, info, warn, error, shadow.

import { config } from "./config/settings.js";
import fs from "fs";
import path from "path";

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3, shadow: 4 };
const COLORS = {
  debug: "\x1b[90m", info: "\x1b[36m", warn: "\x1b[33m",
  error: "\x1b[31m", shadow: "\x1b[35m", reset: "\x1b[0m",
};

function ensureLogDir() {
  if (!config.logToFile) return;
  try { fs.mkdirSync(config.logDir, { recursive: true }); } catch { /* ignore */ }
}

function writeToFile(level, message, meta) {
  if (!config.logToFile) return;
  const ts = new Date().toISOString();
  const line = `${ts} [${level.toUpperCase()}] ${message}${meta ? " " + JSON.stringify(meta) : ""}\n`;
  try {
    fs.appendFileSync(path.join(config.logDir, "worker.log"), line);
  } catch { /* ignore */ }
}

function logFn(level, message, meta) {
  if (LEVELS[level] < LEVELS[config.logLevel]) return;
  const ts = new Date().toISOString();
  const color = COLORS[level] || "";
  const reset = COLORS.reset;
  const metaStr = meta ? ` ${JSON.stringify(meta)}` : "";
  console.log(`${color}${ts} [${level.toUpperCase()}]${reset} ${message}${metaStr}`);
  writeToFile(level, message, meta);
}

export const log = {
  debug: (msg, meta) => logFn("debug", msg, meta),
  info: (msg, meta) => logFn("info", msg, meta),
  warn: (msg, meta) => logFn("warn", msg, meta),
  error: (msg, meta) => logFn("error", msg, meta),
  shadow: (msg, entity, detail) => logFn("shadow", `[SHADOW] ${msg} ${entity}: ${detail || ""}`),
};

ensureLogDir();