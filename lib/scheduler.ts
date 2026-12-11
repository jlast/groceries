import { db, readState, updateState } from "./db";
import { plusDays } from "./planning";

export function runScheduledPreparation(now = new Date()) {
  const state = readState();
  if (!state.settings.automationEnabled) return;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: state.settings.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (key: string) => parts.find(p => p.type === key)!.value;
  const date = `${part("year")}-${part("month")}-${part("day")}`;
  if (new Date(`${date}T12:00Z`).getUTCDay() !== state.settings.preparationDay || `${part("hour")}:${part("minute")}` < state.settings.preparationTime) return;
  const key = `prepare:${date}`;
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    if (!database.prepare("SELECT id FROM jobs WHERE id=?").get(key)) {
      const day = new Date(`${date}T12:00Z`).getUTCDay();
      const week = plusDays(date, 7 - (day + 6) % 7);
      updateState(state.revision, next => { next.lastPreparation = { at: now.toISOString(), week, source: "schedule" }; });
      database.prepare("INSERT INTO jobs VALUES (?,?,?)").run(key, now.toISOString(), `Local shopping draft refreshed for ${week}. No basket writes or order submission.`);
    }
    database.exec("COMMIT");
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}
