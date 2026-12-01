// Configurações do Worker — lidas de variáveis de ambiente com fallback.

export const config = {
  workerMode: process.env.WORKER_MODE || "shadow", // shadow | write
  base44AppId: process.env.BASE44_APP_ID,
  base44Pat: process.env.BASE44_PAT,
  base44ApiUrl: process.env.BASE44_API_URL || "https://app.base44.com",
  okxBaseUrl: process.env.OKX_BASE_URL || "https://www.okx.com",
  gateBaseUrl: process.env.GATE_BASE_URL || "https://api.gateio.ws",
  tickIntervalMs: Number(process.env.TICK_INTERVAL_MS) || 60000,
  tickerIntervalMs: Number(process.env.TICKER_INTERVAL_MS) || 300000,
  scanMarginMs: Number(process.env.SCAN_MARGIN_MS) || 90000,
  logLevel: process.env.LOG_LEVEL || "info",
  logToFile: process.env.LOG_TO_FILE !== "false",
  logDir: process.env.LOG_DIR || "./logs",
  heartbeatAlertMs: Number(process.env.HEARTBEAT_ALERT_MS) || 180000,
};

export function isWriteMode() {
  return config.workerMode === "write";
}

export function isShadowMode() {
  return config.workerMode === "shadow";
}