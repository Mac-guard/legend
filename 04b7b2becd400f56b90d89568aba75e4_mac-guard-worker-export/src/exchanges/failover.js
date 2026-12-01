// Failover: OKX primária → Gate.io fallback. Mirror de exchanges.js (sem Binance — geo-block 451 no BR).
// Cache em memória + registro de saúde.

import { STALE_THRESHOLD_MS } from "../config/universe.js";
import { fetchOkxCandles, fetchOkxTickers, fetchOkxInstruments, fetchOkxOpenInterestHistory, fetchOkxFundingRate, fetchOkxLiquidationsBulk } from "./okx.js";
import { fetchGateCandles, fetchGateTickers } from "./gate.js";
import { log } from "../logs.js";

const HEALTH = {
  OKX: { attempts: 0, ok: 0, fail: 0, lastLatency: 0, lastUpdate: 0, lastError: null, lastOk: null },
  GATE: { attempts: 0, ok: 0, fail: 0, lastLatency: 0, lastUpdate: 0, lastError: null, lastOk: null },
};

export function recordHealth(exchange, { ok, latencyMs = 0, error = null }) {
  const h = HEALTH[exchange];
  if (!h) return;
  h.attempts += 1;
  if (ok) { h.ok += 1; h.lastOk = true; h.lastLatency = Math.round(latencyMs); h.lastError = null; }
  else { h.fail += 1; h.lastOk = false; h.lastError = (error?.message || String(error)).slice(0, 240); }
  h.lastUpdate = Date.now();
}

export function getHealthSummary() {
  const out = {};
  for (const [k, h] of Object.entries(HEALTH)) {
    const failRate = h.attempts ? h.fail / h.attempts : 0;
    let status = "UNKNOWN";
    if (h.attempts === 0) status = "UNKNOWN";
    else if (!h.lastOk && failRate > 0.5) status = "OFFLINE";
    else if (!h.lastOk) status = "DEGRADED";
    else if (h.lastLatency > 1500) status = "DEGRADED";
    else status = "ONLINE";
    out[k] = {
      exchange: k, status, attempts: h.attempts, successCount: h.ok, failureCount: h.fail,
      uptimePct: h.attempts ? Math.round((h.ok / h.attempts) * 100) : 0,
      latencyMs: h.lastLatency,
      lastUpdate: h.lastUpdate ? new Date(h.lastUpdate).toISOString() : null,
      lastError: h.lastError,
    };
  }
  return out;
}

const CACHE = new Map();
const CACHE_TTL = { candles: 18000, ticker: 8000, funding: 25000, oi: 25000, mark: 20000 };

function getCached(key) {
  const entry = CACHE.get(key);
  if (!entry) return null;
  if (entry.expires < Date.now()) { CACHE.delete(key); return null; }
  return entry.value;
}

function setCached(key, value, ttl) {
  CACHE.set(key, { value, expires: Date.now() + ttl });
  if (CACHE.size > 600) { CACHE.delete(CACHE.keys().next().value); }
}

export function isStale(candles, bar) {
  if (!candles || !candles.length) return true;
  const last = candles[candles.length - 1];
  const threshold = STALE_THRESHOLD_MS[bar] ?? 90 * 60 * 1000;
  return Date.now() - last.t > threshold;
}

// Failover: OKX → Gate
export async function fetchCandlesWithFailover(asset, bar, limit = 300) {
  const okxStart = Date.now();
  try {
    const key = `okx:kl:${asset.symbol}:${bar}:${limit}`;
    const cached = getCached(key);
    if (cached) return { source: "OKX", candles: cached, stale: isStale(cached, bar) };
    const c = await fetchOkxCandles(asset.symbol, bar, limit);
    recordHealth("OKX", { ok: true, latencyMs: Date.now() - okxStart });
    if (c.length) { setCached(key, c, CACHE_TTL.candles); return { source: "OKX", candles: c, stale: isStale(c, bar) }; }
  } catch (error) {
    recordHealth("OKX", { ok: false, latencyMs: Date.now() - okxStart, error });
    log.warn(`OKX candles falhou para ${asset.symbol} ${bar}: ${error.message}`);
  }
  // Gate fallback
  if (asset.gateContract) {
    const gateStart = Date.now();
    try {
      const key = `gate:kl:${asset.gateContract}:${bar}:${limit}`;
      const cached = getCached(key);
      if (cached) return { source: "GATE", candles: cached, stale: isStale(cached, bar) };
      const c = await fetchGateCandles(asset.gateContract, bar, limit);
      recordHealth("GATE", { ok: true, latencyMs: Date.now() - gateStart });
      if (c.length) { setCached(key, c, CACHE_TTL.candles); return { source: "GATE", candles: c, stale: isStale(c, bar) }; }
    } catch (error) {
      recordHealth("GATE", { ok: false, latencyMs: Date.now() - gateStart, error });
      log.warn(`Gate candles falhou para ${asset.gateContract} ${bar}: ${error.message}`);
    }
  }
  return { source: null, candles: [], stale: true };
}

// Mapa unificado de tickers: OKX primária → Gate fallback.
export async function fetchTickerMap() {
  const [okxR, gateR] = await Promise.allSettled([
    (async () => { const s = Date.now(); const v = await fetchOkxTickers(); recordHealth("OKX", { ok: true, latencyMs: Date.now() - s }); return v; })(),
    (async () => { const s = Date.now(); const v = await fetchGateTickers(); recordHealth("GATE", { ok: true, latencyMs: Date.now() - s }); return v; })(),
  ]);
  const map = new Map();
  const ensure = (key) => { if (!map.has(key)) map.set(key, {}); return map.get(key); };

  if (okxR.status === "fulfilled") {
    for (const [instId, t] of okxR.value) {
      const e = ensure(instId);
      e.bid = t.bid; e.ask = t.ask; e.last = t.last; e.open24h = t.open24h;
      e.volume24h = t.volume24h; e.source = "OKX";
    }
  } else {
    recordHealth("OKX", { ok: false, error: okxR.reason });
  }
  if (gateR.status === "fulfilled") {
    for (const [contract, t] of gateR.value) {
      const instId = contract.replace("_", "-") + "-SWAP";
      const e = ensure(instId);
      if (e.bid == null) e.bid = t.bid;
      if (e.ask == null) e.ask = t.ask;
      if (e.last == null) e.last = t.last;
      if (e.fundingRate == null) e.fundingRate = t.fundingRate;
      if (e.volume24h == null) e.volume24h = t.volume24h;
      if (!e.source) e.source = "GATE";
    }
  } else {
    recordHealth("GATE", { ok: false, error: gateR.reason });
  }
  return map;
}

export function reconnectExchanges() {
  CACHE.clear();
  for (const k of Object.keys(HEALTH)) {
    HEALTH[k] = { attempts: 0, ok: 0, fail: 0, lastLatency: 0, lastUpdate: 0, lastError: null, lastOk: null };
  }
  return getHealthSummary();
}

export async function fetchMarks(symbols) {
  const tickers = await fetchTickerMap();
  if (!symbols || !symbols.length) return tickers;
  const out = new Map();
  for (const sym of symbols) {
    const t = tickers.get(sym);
    if (t) out.set(sym, t);
  }
  return out;
}

export {
  fetchOkxTickers, fetchGateTickers, fetchOkxInstruments,
  fetchOkxOpenInterestHistory, fetchOkxFundingRate, fetchOkxLiquidationsBulk,
};