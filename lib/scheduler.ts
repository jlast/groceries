import { db, readState, updateState, menuRuns } from "./db";
import { dueDeliveryWeek } from "./delivery";
import { generateDinnerMenu } from "./menu";
import { notify } from "./notifications";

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
  if (!due) return;
  try { return await generateDinnerMenu(due.week, state.revision, "schedule", now); }
  finally {
    const run = menuRuns().find(run => run.week === due.week);
    if (run?.status === "failed" && run.attempts >= 3) notify("preparation_failed", due.week, "Het automatische avondmenu kon na de beschikbare pogingen niet worden samengesteld. Je bestaande planning is behouden. Open Weektable om de melding te bekijken, opnieuw te proberen of handmatig maaltijden te kiezen.", now);
  }
}
