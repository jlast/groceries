import { db, readState, updateState } from "./db";
import { dueDeliveryWeek } from "./delivery";
import { generateDinnerMenu } from "./menu";

export function runScheduledPreparation(now = new Date()) {
  const state = readState();
  if (!state.settings.automationEnabled) return;
  const due = dueDeliveryWeek(now, state.settings);
  if (!due) return;
  const key = `prepare:${due.preparationDate}`;
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    if (!database.prepare("SELECT id FROM jobs WHERE id=?").get(key)) {
      const week = due.week;
      updateState(state.revision, next => { next.lastPreparation = { at: now.toISOString(), week, source: "schedule" }; });
      database.prepare("INSERT INTO jobs VALUES (?,?,?)").run(key, now.toISOString(), `Local shopping draft refreshed for ${week}. No basket writes or order submission.`);
    }
    database.exec("COMMIT");
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}

export async function runScheduledMenu(now = new Date()) {
  const state = readState();
  if (!state.settings.menuAutomationEnabled) return;
  const due = dueDeliveryWeek(now, state.settings);
  if (due) return generateDinnerMenu(due.week, state.revision, "schedule", now);
}
