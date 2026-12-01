// Utilitários de tempo: alinhamento de candle, scan due, duração de TF.

const TF_30M_MS = 30 * 60000;

export function nextScanClose(now = Date.now()) {
  const lastClose = Math.floor(now / TF_30M_MS) * TF_30M_MS;
  return { lastClose, nextClose: lastClose + TF_30M_MS };
}

export function scanDue(lastScanAt, now = Date.now(), marginMs = 90000) {
  const { lastClose } = nextScanClose(now);
  if (!lastScanAt) return true;
  const last = new Date(lastScanAt).getTime();
  return now >= lastClose + marginMs && last < lastClose;
}

export function tickerDue(lastTickerAt, now = Date.now(), intervalMs = 300000) {
  if (!lastTickerAt) return true;
  return now - new Date(lastTickerAt).getTime() >= intervalMs;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Concorrência limitada (mirror de mapLimit do app).
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const size = Math.max(1, Math.min(limit, items.length));
  const workers = Array.from({ length: size }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}