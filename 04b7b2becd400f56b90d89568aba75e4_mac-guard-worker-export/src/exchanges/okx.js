// OKX REST client — APIs públicas (sem chave). Mirror de src/lib/engine/candles.js.
// Rate limiting: spacing + jitter + backoff exponencial + Retry-After.

import { config } from "../config/settings.js";

const OKX_BASE = config.okxBaseUrl;
const SPACING_MS = 160;
let nextSlot = 0;

async function waitTurn() {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + SPACING_MS + Math.floor(Math.random() * 40);
  const delay = slot - now;
  if (delay > 0) await new Promise((r) => setTimeout(r, delay));
}

async function requestJson(url, attempt = 0) {
  await waitTurn();
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "MacGuardWorker/2.6 (paper)" },
      signal: AbortSignal.timeout(9000),
    });
    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get("retry-after") || 0);
      throw Object.assign(new Error(`HTTP ${res.status}`), { retryable: true, retryAfter });
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (error) {
    if (attempt < 3 && (error.retryable || error.name === "TimeoutError" || error.name === "AbortError")) {
      const base = error.retryAfter ? error.retryAfter * 1000 : 500 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, base + Math.floor(Math.random() * 250)));
      return requestJson(url, attempt + 1);
    }
    throw error;
  }
}

export async function fetchOkxCandles(instId, bar, limit = 300) {
  const url = `${OKX_BASE}/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${bar}&limit=${limit}`;
  const json = await requestJson(url);
  if (json?.code !== "0" || !Array.isArray(json.data)) throw new Error(json?.msg || "OKX candles indisponíveis");
  return json.data
    .filter((row) => row[8] === "1")
    .map((row) => ({
      t: Number(row[0]), o: Number(row[1]), h: Number(row[2]),
      l: Number(row[3]), c: Number(row[4]), v: Number(row[7]) || Number(row[5]) || 0,
    }))
    .filter((c) => Number.isFinite(c.c) && c.c > 0)
    .sort((a, b) => a.t - b.t);
}

export async function fetchOkxTickers() {
  const json = await requestJson(`${OKX_BASE}/api/v5/market/tickers?instType=SWAP`);
  if (json?.code !== "0" || !Array.isArray(json.data)) throw new Error(json?.msg || "OKX tickers indisponíveis");
  const map = new Map();
  json.data.forEach((t) => {
    map.set(t.instId, {
      last: Number(t.last), bid: Number(t.bidPx), ask: Number(t.askPx),
      open24h: Number(t.open24h), volume24h: Number(t.volCcy24h) || Number(t.vol24h) || 0, ts: Number(t.ts),
    });
  });
  return map;
}

export async function fetchOkxInstruments() {
  const json = await requestJson(`${OKX_BASE}/api/v5/public/instruments?instType=SWAP`);
  if (json?.code !== "0" || !Array.isArray(json.data)) throw new Error(json?.msg || "OKX instruments indisponíveis");
  const map = new Map();
  json.data.forEach((inst) => {
    map.set(inst.instId, { ctVal: Number(inst.ctVal) || 1, ctValCcy: inst.ctValCcy, settleCcy: inst.settleCcy });
  });
  return map;
}

export async function fetchOkxOpenInterestHistory(instId, limit = 4) {
  const url = `${OKX_BASE}/api/v5/rubik/stat/contracts/open-interest-history?instId=${encodeURIComponent(instId)}&period=1H&limit=${limit}`;
  const json = await requestJson(url);
  if (json?.code !== "0" || !Array.isArray(json.data)) return [];
  return json.data
    .map((row) => ({ ts: Number(row[0]), oi: Number(row[1]), oiUsd: Number(row[3]) }))
    .filter((r) => Number.isFinite(r.oi))
    .sort((a, b) => a.ts - b.ts);
}

export async function fetchOkxFundingRate(instId) {
  const url = `${OKX_BASE}/api/v5/public/funding-rate?instId=${encodeURIComponent(instId)}`;
  const json = await requestJson(url);
  if (json?.code !== "0" || !Array.isArray(json.data) || !json.data.length) return null;
  return Number(json.data[0].fundingRate);
}

export async function fetchOkxLiquidationsBulk() {
  const url = `${OKX_BASE}/api/v5/public/liquidation-orders?instType=SWAP&state=filled&limit=100`;
  let json;
  try { json = await requestJson(url); } catch { return new Map(); }
  if (json?.code !== "0" || !Array.isArray(json.data)) return new Map();
  const map = new Map();
  json.data.forEach((row) => {
    const instId = row.instId;
    if (!instId) return;
    const details = Array.isArray(row.details) ? row.details : [row];
    details.forEach((d) => {
      const px = Number(d.bkPx || d.px || 0);
      const sz = Number(d.sz || 0);
      const usd = px * sz;
      if (!Number.isFinite(usd) || usd <= 0) return;
      const entry = map.get(instId) || { longUsd: 0, shortUsd: 0, count: 0 };
      const side = row.posSide || row.side;
      if (side === "long") entry.longUsd += usd;
      else if (side === "short") entry.shortUsd += usd;
      entry.count += 1;
      map.set(instId, entry);
    });
  });
  return map;
}