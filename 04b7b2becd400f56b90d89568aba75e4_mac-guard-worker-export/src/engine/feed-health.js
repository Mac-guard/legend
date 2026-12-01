// Feed Health Score 0-100: dados recentes + WS + heartbeat + OI + funding + sem gaps.
// < 85 = veto de entrada. Mirror de src/lib/engine/feed-health.js.

import { FEED_HEALTH_WEIGHTS } from "../config/universe.js";

export function buildFeedHealthComponents({ stale, dataHealthScore, oiAvailable, fundingAvailable, heartbeatAge, gaps }) {
  return {
    recentData: stale ? 0 : 100,
    websocket: 100, // REST polling — sem WS direto, assume ativo
    heartbeat: heartbeatAge != null && heartbeatAge < 120000 ? 100 : heartbeatAge != null && heartbeatAge < 300000 ? 60 : 0,
    openInterest: oiAvailable ? 100 : 0,
    funding: fundingAvailable ? 100 : 0,
    noGaps: (gaps || 0) === 0 ? 100 : Math.max(0, 100 - gaps * 20),
    dataHealthScore: Number(dataHealthScore) || 0,
  };
}

export function computeFeedHealth(components) {
  if (!components) return 0;
  const w = FEED_HEALTH_WEIGHTS;
  let score = 0;
  score += (components.recentData || 0) * w.recentData / 100;
  score += (components.websocket || 0) * w.websocket / 100;
  score += (components.heartbeat || 0) * w.heartbeat / 100;
  score += (components.openInterest || 0) * w.openInterest / 100;
  score += (components.funding || 0) * w.funding / 100;
  score += (components.noGaps || 0) * w.noGaps / 100;
  return Math.round(Math.min(100, Math.max(0, score)));
}

export function classifyStreamHealth({ drops = 0, reconnects = 0, silentMs = 0, backfills = 0, recoveryMs = 0 }) {
  if (drops === 0 && reconnects === 0 && silentMs === 0) return { status: "HEALTHY", detail: "Stream estável" };
  if (recoveryMs > 30000 || drops > 10) return { status: "OFFLINE", detail: `Stream instável: ${drops} quedas, recovery ${Math.round(recoveryMs / 1000)}s` };
  if (reconnects > 3 || silentMs > 60000) return { status: "UNSTABLE", detail: `Reconexões: ${reconnects}, silêncio: ${Math.round(silentMs / 1000)}s` };
  if (backfills > 0) return { status: "DEGRADED", detail: `${backfills} backfill(s)` };
  return { status: "DEGRADED", detail: "Stream degradado" };
}