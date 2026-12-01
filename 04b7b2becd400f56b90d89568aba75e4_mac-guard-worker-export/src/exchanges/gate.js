// Gate.io REST client — fallback. APIs públicas (sem chave). Mirror de candles.js.

import { config } from "../config/settings.js";

const GATE_BASE = config.gateBaseUrl;
const GATE_INTERVALS = { "1D": "1d", "4H": "4h", "2H": null, "30m": "30m" };

async function requestJson(url, attempt = 0) {
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "MacGuardWorker/2.6 (paper)" },
      signal: AbortSignal.timeout(9000),
    });
    if (res.status === 429 || res.status >= 500) {
      throw Object.assign(new Error(`HTTP ${res.status}`), { retryable: true });
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (error) {
    if (attempt < 2 && (error.retryable || error.name === "TimeoutError")) {
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt) + Math.random() * 200));
      return requestJson(url, attempt + 1);
    }
    throw error;
  }
}

export async function fetchGateCandles(contract, bar, limit = 300) {
  const interval = GATE_INTERVALS[bar];
  if (!interval) return [];
  const url = `${GATE_BASE}/api/v4/futures/usdt/candlesticks?contract=${encodeURIComponent(contract)}&interval=${interval}&limit=${limit}`;
  const json = await requestJson(url);
  if (!Array.isArray(json)) throw new Error("Gate.io candles indisponíveis");
  return json
    .map((row) => ({
      t: Number(row.t) * 1000, o: Number(row.o), h: Number(row.h),
      l: Number(row.l), c: Number(row.c), v: Number(row.sum) || Number(row.v) || 0,
    }))
    .filter((c) => Number.isFinite(c.c) && c.c > 0)
    .sort((a, b) => a.t - b.t);
}

export async function fetchGateTickers() {
  const json = await requestJson(`${GATE_BASE}/api/v4/futures/usdt/tickers`);
  if (!Array.isArray(json)) throw new Error("Gate.io tickers indisponíveis");
  const map = new Map();
  json.forEach((t) => {
    map.set(t.contract, {
      last: Number(t.last), bid: Number(t.highest_bid) || Number(t.mark_price),
      ask: Number(t.lowest_ask) || Number(t.mark_price),
      fundingRate: Number(t.funding_rate), volume24h: Number(t.volume_24h_quote) || 0,
    });
  });
  return map;
}