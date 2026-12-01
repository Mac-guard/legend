// Universo de ativos, perfis, timeframes e pesos do MAC GUARD ALPHA V2.
// Mirror de src/lib/engine/universe.js do app — mantenha sincronizado.

export const UNIVERSE = [
  { symbol: "BTC-USDT-SWAP", base: "BTC", gateContract: "BTC_USDT", layer: "A" },
  { symbol: "ETH-USDT-SWAP", base: "ETH", gateContract: "ETH_USDT", layer: "A" },
  { symbol: "BNB-USDT-SWAP", base: "BNB", gateContract: "BNB_USDT", layer: "A" },
  { symbol: "SOL-USDT-SWAP", base: "SOL", gateContract: "SOL_USDT", layer: "A" },
  { symbol: "XRP-USDT-SWAP", base: "XRP", gateContract: "XRP_USDT", layer: "A" },
  { symbol: "DOGE-USDT-SWAP", base: "DOGE", gateContract: "DOGE_USDT", layer: "A" },
  { symbol: "ADA-USDT-SWAP", base: "ADA", gateContract: "ADA_USDT", layer: "A" },
  { symbol: "AVAX-USDT-SWAP", base: "AVAX", gateContract: "AVAX_USDT", layer: "A" },
  { symbol: "LINK-USDT-SWAP", base: "LINK", gateContract: "LINK_USDT", layer: "A" },
  { symbol: "DOT-USDT-SWAP", base: "DOT", gateContract: "DOT_USDT", layer: "B" },
  { symbol: "ATOM-USDT-SWAP", base: "ATOM", gateContract: "ATOM_USDT", layer: "B" },
  { symbol: "TRX-USDT-SWAP", base: "TRX", gateContract: "TRX_USDT", layer: "A" },
  { symbol: "SUI-USDT-SWAP", base: "SUI", gateContract: "SUI_USDT", layer: "B" },
  { symbol: "BCH-USDT-SWAP", base: "BCH", gateContract: "BCH_USDT", layer: "B" },
  { symbol: "INJ-USDT-SWAP", base: "INJ", gateContract: "INJ_USDT", layer: "B" },
  { symbol: "APT-USDT-SWAP", base: "APT", gateContract: "APT_USDT", layer: "B" },
  { symbol: "ARB-USDT-SWAP", base: "ARB", gateContract: "ARB_USDT", layer: "B" },
  { symbol: "OP-USDT-SWAP", base: "OP", gateContract: "OP_USDT", layer: "B" },
  { symbol: "NEAR-USDT-SWAP", base: "NEAR", gateContract: "NEAR_USDT", layer: "B" },
  { symbol: "SEI-USDT-SWAP", base: "SEI", gateContract: "SEI_USDT", layer: "B" },
];

export const TIMEFRAMES = ["1D", "4H", "2H", "30m"];
export const CONTEXT_TFS = ["1D", "4H", "2H", "30m"];

export const SCORE_WEIGHTS = { daily: 25, h4: 25, structure: 20, volume: 15, retest: 10, candle: 5 };
export const COMPOSITE_WEIGHTS = { technical: 0.5, volume: 0.15, openInterest: 0.15, funding: 0.1, cvd: 0.1 };

export const LEVELS = {
  A_PLUS: { key: "A_PLUS", label: "A+", minScore: 85, minVolume: 1.5, requireAll: true },
  A: { key: "A", label: "A", minScore: 75, minVolume: 1.2, allowLateCandle: 2 },
  PRE: { key: "PRE", label: "PRÉ", minScore: 70, minVolume: 0, allowIncompleteStructure: true },
};

export function classifyLevel({ readyStrict, readyRelaxed, score, volumeRelative }) {
  const vr = Number(volumeRelative) || 0;
  if (readyStrict && score >= LEVELS.A_PLUS.minScore && vr >= LEVELS.A_PLUS.minVolume) return LEVELS.A_PLUS.key;
  if (readyRelaxed && score >= LEVELS.A.minScore && vr >= LEVELS.A.minVolume) return LEVELS.A.key;
  if (score >= LEVELS.PRE.minScore) return LEVELS.PRE.key;
  return null;
}

export const DATA_HEALTH_TIERS = {
  NORMAL: { key: "NORMAL", label: "Normal", min: 85, block: false, minSignalScore: null },
  DEGRADED: { key: "DEGRADED", label: "Degradado", min: 75, block: false, minSignalScore: null, warn: true },
  LIMITED: { key: "LIMITED", label: "Limitado", min: 65, block: false, minSignalScore: 85 },
  BLOCKED: { key: "BLOCKED", label: "Bloqueado", min: 0, block: true },
};

export function classifyDataHealth(score) {
  const s = Number(score) || 0;
  if (s >= 85) return DATA_HEALTH_TIERS.NORMAL;
  if (s >= 75) return DATA_HEALTH_TIERS.DEGRADED;
  if (s >= 65) return DATA_HEALTH_TIERS.LIMITED;
  return DATA_HEALTH_TIERS.BLOCKED;
}

export const PROFILES = {
  CONSERVADOR: { key: "CONSERVADOR", label: "Conservador", minScore: 85, riskPct: 0.5, maxAggregateRisk: 2, maxPositions: 4, volumeThreshold: 1.8 },
  MODERADO: { key: "MODERADO", label: "Moderado", minScore: 78, riskPct: 3, maxAggregateRisk: 60, maxPositions: 20, volumeThreshold: 1.5 },
  ARROJADO: { key: "ARROJADO", label: "Arrojado", minScore: 72, riskPct: 2, maxAggregateRisk: 4, maxPositions: 2, volumeThreshold: 1.3 },
};

export const DISCOVERY_TIMEFRAMES = ["5m", "10m", "15m", "30m"];
export const DISCOVERY_MIN_SCORE = 75;
export const DISCOVERY_VOLUME_MIN = 0.8;
export const DISCOVERY_RANGE_MIN_SCORE = 78;
export const DISCOVERY_RANGE_MIN_VOLUME = 1.0;
export const DISCOVERY_PRIORITY_SCORE = 85;

export const DIVERGENCE_LIMIT_PCT = 0.3;
export const STRATEGY_NAME = "ALPHA STRUCTURE";
export const ENGINE_VERSION = "2.6.0";

export const PRIMARY_EXCHANGE = "OKX";
export const EXCHANGE_SOURCES = ["BINANCE", "OKX", "GATE", "BYBIT"];

export const FEED_HEALTH_MIN = 85;
export const FEED_HEALTH_WEIGHTS = {
  recentData: 30, websocket: 20, heartbeat: 15, openInterest: 15, funding: 10, noGaps: 10,
};

export const CONFLUENCE_WEIGHTS = { trend: 25, location: 25, momentum: 20, flow: 20, derivatives: 10 };
export const MTF_WEIGHTS = { "4H": 40, "1H": 30, "30m": 20, "15m": 10 };

export const CONFLUENCE_GRADES = {
  A_PLUS: { min: 90, label: "A+" }, A: { min: 80, label: "A" },
  B: { min: 70, label: "B" }, C: { min: 60, label: "C" }, IGNORE: { min: 0, label: "IGNORAR" },
};

export function classifyConfluenceGrade(score) {
  if (score >= 90) return "A_PLUS";
  if (score >= 80) return "A";
  if (score >= 70) return "B";
  if (score >= 60) return "C";
  return "IGNORE";
}

export function classifyAdx(adx) {
  if (adx < 18) return { level: "VETO", label: "Veto (ADX < 18)" };
  if (adx > 35) return { level: "EXCELENTE", label: "Excelente (ADX > 35)" };
  if (adx > 25) return { level: "FORTE", label: "Forte (ADX > 25)" };
  return { level: "NORMAL", label: "Normal (18-25)" };
}

export const PROPOSAL_TTL_MINUTES = 90;
export const PROPOSAL_TTL_CANDLES = 2;

export const HARD_STOP_R = 1.3;
export const HARD_STOP_NET_CAP = 1.3;
export const DISABLED_SETUPS = ["VWAP_RECLAIM_SHORT"];
export const STALE_HARD_VETO = true;

export const TF_DURATION_MS = {
  "5m": 5 * 60 * 1000, "10m": 10 * 60 * 1000, "15m": 15 * 60 * 1000,
  "30m": 30 * 60 * 1000, "1h": 60 * 60 * 1000, "2H": 2 * 60 * 60 * 1000,
  "4H": 4 * 60 * 60 * 1000, "1D": 24 * 60 * 60 * 1000,
};

export const STALE_THRESHOLD_MS = {
  "30m": 90 * 60 * 1000, "2H": 5 * 60 * 60 * 1000,
  "4H": 9 * 60 * 60 * 1000, "1D": 26 * 60 * 60 * 1000,
};

export const DEFAULT_SETTINGS = {
  profile: "MODERADO", equity: 25000, automationEnabled: true, scannerEnabled: true,
  tickerIntervalMinutes: 5, maxSpreadPct: 0.2, takerFeePct: 0.05,
  slippageBps: 3, fundingRatePct: 0.01, liveTrading: false, engineVersion: ENGINE_VERSION,
};

export const EXIT_REASONS = {
  STOP: "Stop estrutural", TRAILING_STOP: "Trailing 3 ATR", TARGET_2: "Alvo 2 (4 ATR)",
  TIME_24H: "Tempo máximo 24h", EVICTED: "Substituída por setup melhor",
  MANUAL: "Encerramento manual", EXPIRED: "Expirada",
  HARD_STOP_R: `Stop duro ${HARD_STOP_R}R (cap absoluto)`,
};