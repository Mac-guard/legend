// Formatação: round, sessões BRL, hora/dia da semana em Brasília.

const BRL_TZ = "America/Sao_Paulo";

const dtf = (() => {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: BRL_TZ, hour: "2-digit", hour12: false, weekday: "short",
    });
  } catch { return null; }
})();

export function brlParts(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return { hour: -1, weekday: -1 };
  if (dtf) {
    try {
      const parts = dtf.formatToParts(d);
      let hour = -1, weekday = -1;
      parts.forEach((p) => {
        if (p.type === "hour") hour = Number(p.value);
        else if (p.type === "weekday") {
          const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
          weekday = map[p.value] ?? -1;
        }
      });
      if (hour === 24) hour = 0;
      return { hour, weekday };
    } catch { /* fallback */ }
  }
  const utc = d.getUTCHours();
  const utcDay = d.getUTCDay();
  const brl = (utc - 3 + 24) % 24;
  let day = utcDay;
  if (utc < 3) day = (utcDay - 1 + 7) % 7;
  else if (utc >= 21) day = (utcDay + 1) % 7;
  return { hour: brl, weekday: day };
}

export function getBrazilHour(date) { return brlParts(date).hour; }
export function getBrazilWeekday(date) { return brlParts(date).weekday; }

export const SESSIONS = {
  ASIAN_SESSION: "ASIAN_SESSION", EUROPE_SESSION: "EUROPE_SESSION",
  OVERLAP_SESSION: "OVERLAP_SESSION", USA_SESSION: "USA_SESSION",
  POST_US_SESSION: "POST_US_SESSION", WEEKEND_SESSION: "WEEKEND_SESSION",
};

export function classifySession(date) {
  const { hour, weekday } = brlParts(date);
  if (weekday === 0 || weekday === 6) return SESSIONS.WEEKEND_SESSION;
  if (hour >= 21 || hour < 5) return SESSIONS.ASIAN_SESSION;
  if (hour < 10) return SESSIONS.EUROPE_SESSION;
  if (hour < 13) return SESSIONS.OVERLAP_SESSION;
  if (hour < 18) return SESSIONS.USA_SESSION;
  return SESSIONS.POST_US_SESSION;
}

export function round(value, digits = 6) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  return Number(Number(value).toFixed(digits));
}

export const WEEKDAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];