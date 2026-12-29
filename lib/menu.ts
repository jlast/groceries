import { formatAiRecipeContent } from "./schema";
import { recipeStepGuidance } from "./recipe-steps";
import { z } from "zod";
import { ConflictError, db, newId, readState, updateState } from "./db";
import { localDateTime, menuProfile, weekday } from "./delivery";
import { plusDays } from "./planning";
import { mealSchema } from "./schema";
import { menuAssessmentSchema, menuDraftsSchema, type MenuDay, type MenuRun } from "./menu-schema";
import { requestMenuData } from "./menu-ai";
import { notify } from "./notifications";
import { dayLabels } from "./locale";

type Source = "manual" | "schedule";
// Bind explicit weekday requests before asking the model to assess individual dishes.
function preparationSchedule(preferences: string, dates: string[], today: string) {
  const names = dayLabels.map(day => day.toLowerCase());
  const daysIn = (clause: string) => names.flatMap((day, index) =>
    new RegExp(`\\b${day}s?\\b`, "i").test(clause) ? [index] : []);
  const noCook = new Set<number>();
  const prepDays = new Set<number>();
  for (const clause of preferences.split(/[,;.!?\n]/)) {
    const noCooking = clause.match(/\b(?:(?:niet|geen)\s+(?:zelf\s+)?koken|geen\s+kookdagen|alleen\s+opwarmen)\b/i);
    if (noCooking?.index !== undefined) {
      const before = daysIn(clause.slice(0, noCooking.index));
      const after = daysIn(clause.slice(noCooking.index + noCooking[0].length));
      for (const day of before.length ? before : after) noCook.add(day);
    }
    const prep = clause.match(/\b(?:voorbereiden|voorkoken|vooruit\s+koken)\b/i);
    if (prep?.index !== undefined) {
      const before = daysIn(clause.slice(0, prep.index).split(/\b(?:eten|maaltijden?|avondeten|gerechten)\s+voor\b/i)[0]);
      const after = daysIn(clause.slice(prep.index + prep[0].length).match(/^\s+op\s+([^.!?;]+)/i)?.[1] ?? "");
      for (const day of after.length ? after : before) if (!noCook.has(day)) prepDays.add(day);
    }
  }
  return new Map(dates.filter(date => noCook.has(weekday(date))).map(date => [
    date,
    dates.findLast(day => day >= today && day < date && !noCook.has(weekday(day)) && (!prepDays.size || prepDays.has(weekday(day)))) ?? null,
  ]));
}
function claim(week: string, source: Source, now: Date): string | null {
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const previous = database.prepare("SELECT * FROM menu_runs WHERE week=?").get(week) as unknown as MenuRun | undefined;
    if (previous?.status === "running" && previous.lease_until > now.getTime()) {
      if (source === "manual") throw new Error("Het avondmenu wordt al samengesteld. Wacht even en vernieuw de pagina.");
      database.exec("COMMIT"); return null;
    }
    if (source === "schedule" && previous && (previous.status === "completed" || previous.attempts >= 3 || (previous.status === "failed" && now.getTime() - Date.parse(previous.started_at) < 15 * 60000))) {
      if (previous.status === "running" && previous.attempts >= 3) database.prepare("UPDATE menu_runs SET status='failed',finished_at=?,message='Automatische planning is onderbroken. Probeer Vul lege dagen.',lease_until=0 WHERE week=?").run(now.toISOString(), week);
      database.exec("COMMIT"); return null;
    }
    const token = newId();
    database.prepare(`INSERT INTO menu_runs (week,status,started_at,finished_at,message,attempts,lease_until,source,token) VALUES (?,'running',?,NULL,'Avondmenu samenstellen…',?,?,?,?)
      ON CONFLICT(week) DO UPDATE SET status='running',started_at=excluded.started_at,finished_at=NULL,message=excluded.message,attempts=excluded.attempts,lease_until=excluded.lease_until,source=excluded.source,token=excluded.token`)
      .run(week, now.toISOString(), (previous?.attempts ?? 0) + 1, now.getTime() + 120000, source, token);
    database.exec("COMMIT"); return token;
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}

export async function generateDinnerMenu(week: string, revision: number, source: Source = "manual", now = new Date()) {
  mealSchema.shape.date.parse(week);
  const state = readState();
  if (state.revision !== revision) throw new ConflictError();
  if (weekday(week) !== state.settings.deliveryDay) throw new Error("Deze periode begint niet op je ingestelde bezorgdag. Vernieuw de pagina.");
  const token = claim(week, source, now);
  if (!token) return { week, skipped: true, message: "Deze bezorgweek is al voorbereid of wacht op een volgende poging." };
  const wallStart = Date.now();
  const finishedAt = () => new Date(now.getTime() + Date.now() - wallStart).toISOString();
  const finish = (status: "completed" | "failed", message: string) => db().prepare("UPDATE menu_runs SET status=?,finished_at=?,message=?,lease_until=0 WHERE week=? AND token=?").run(status, finishedAt(), message, week, token);
  try {
    const today = localDateTime(now, state.settings.timezone).date;
    const dates = Array.from({ length: 7 }, (_, index) => plusDays(week, index));
    const occupied = state.meals.filter(meal => meal.slot === "dinner" && dates.includes(meal.date));
    const profile = menuProfile(state.settings);
    const proposals = (state.menuProposals ?? []).filter(proposal => proposal.week === week && proposal.profile === profile && !occupied.some(meal => meal.date === proposal.date));
    const availableDates = dates.filter(date => date >= today && !occupied.some(meal => meal.date === date) && !proposals.some(proposal => proposal.date === date));
    const preparation = preparationSchedule(state.settings.preferences, dates, today);
    const openDates = availableDates.filter(date => preparation.get(date) !== null);
    const deferredDates = availableDates.filter(date => preparation.get(date) === null);
    const deferredNote = deferredDates.length ? `Geen beschikbare voorbereidingsdag voor ${deferredDates.join(", ")}.` : "";
    if (!openDates.length) {
      const message = deferredNote || "Er zijn geen lege komende avonden zonder voorstel in deze bezorgweek.";
      finish("completed", message); return { week, planned: 0, proposed: 0, message };
    }
    const used = new Set(occupied.map(meal => meal.recipeId));
    const candidates = state.recipes.filter(recipe => recipe.meal === "dinner" && !used.has(recipe.id));
    const signal = AbortSignal.timeout(50000);
    const refs = candidates.map((_, index) => `r${index}`);
    const assessment = candidates.length ? await requestMenuData({
      schema: menuAssessmentSchema(refs, openDates), name: "dinner_suitability", signal, revision,
      label: "De geschiktheid van je opgeslagen recepten kon niet worden beoordeeld",
      maxTokens: Math.min(6000, 1000 + candidates.length * 160),
      instruction: "Assess each saved dinner recipe against the household's eating preferences and exclusions using actual ingredients and tags. For EVERY supplied ref, give suitable true/false for general dietary fit, blockedDates for openDates on which the recipe conflicts with the household's planning preferences, and a concise Dutch reason. Interpret preferences as food requirements and scheduling constraints, including days without cooking and stated prep days. For a date in prepareAhead, exclude any dish that cannot be fully cooked on the given earlier date and served with reheating or simple assembly only. Use empty blockedDates when no date is excluded. Do not choose recipe IDs or create recipes. Do not mark an unsuitable recipe suitable just to fill a week.",
      context: { stage: "assessment", week, today, openDates, prepareAhead: Object.fromEntries(preparation), people: state.settings.people, preferences: state.settings.preferences, candidates: candidates.map(({ instructions, ...recipe }, index) => ({ ...recipe, ...(preparation.size ? { preparation: instructions.slice(0, 900) } : {}), ref: refs[index] })) },
    }) : { suitability: {} };
    const lastUsed = (id: string) => state.meals.filter(meal => meal.slot === "dinner" && meal.recipeId === id && meal.date < week).map(meal => meal.date).sort().at(-1) ?? "";
    const eligible = candidates.map((recipe, index) => ({ recipe, assessment: assessment.suitability[refs[index]] }))
      .filter(item => item.assessment.suitable).sort((a, b) => lastUsed(a.recipe.id).localeCompare(lastUsed(b.recipe.id)));
    const assignments = new Map<string, (typeof eligible)[number]>();
    function assign(item: (typeof eligible)[number], visited: Set<string>): boolean {
      const possible = openDates.filter(date => !visited.has(date) && !item.assessment.blockedDates.includes(date));
      const free = possible.find(date => !assignments.has(date));
      if (free) { assignments.set(free, item); return true; }
      for (const date of possible) {
        if (visited.has(date)) continue;
        visited.add(date);
        if (assign(assignments.get(date)!, visited)) { assignments.set(date, item); return true; }
      }
      return false;
    }
    for (const item of eligible) {
      if (assignments.size === openDates.length) break;
      assign(item, new Set());
    }
    if (/\bdubbele\s+porties\b/i.test(state.settings.preferences)) {
      const reused = new Set<string>();
      for (const date of openDates) {
        const prepDate = preparation.get(date);
        const batch = prepDate ? assignments.get(prepDate) : undefined;
        if (batch && !reused.has(batch.recipe.id) && !batch.assessment.blockedDates.includes(date)) {
          assignments.set(date, batch);
          reused.add(batch.recipe.id);
        }
      }
    }
    const selected = openDates.flatMap(date => {
      const item = assignments.get(date);
      return item ? [{ date, prepDate: preparation.get(date) ?? undefined, recipe_id: item.recipe.id, proposal: null, reason: item.assessment.reason }] : [];
    });
    const days: MenuDay[] = [...selected];
    const shortageDates = openDates.filter(date => !assignments.has(date));
    let warning = "";
    if (shortageDates.length) {
      const draftRefs = shortageDates.map((_, index) => `d${index}`);
      const existingTitles = [...state.recipes.map(recipe => recipe.title), ...proposals.map(proposal => proposal.recipe.title)];
      try {
        const drafts = await requestMenuData({
          schema: menuDraftsSchema(draftRefs), name: "dinner_proposals", signal, revision,
          label: "Nieuwe receptvoorstellen konden niet worden samengesteld", maxTokens: Math.min(10000, 1600 * shortageDates.length),
          instruction: `Create one NEW distinct Dutch dinner proposal for EVERY supplied ref. Respect the household's eating preferences, exclusions and exact people count. Apply scheduling preferences to the specific date for each ref. On a day when the household does not want to cook, propose a dish that can be prepared on a stated earlier prep day, no earlier than today, and only needs reheating or simple assembly on the serving day. For any slot with prepDate, use that exact preparation day and explain briefly how to serve the prepared dish on the serving day in the Dutch reason. If no prep day is feasible, choose a no-cook dinner for that date consistent with all food restrictions. Never reuse existingTitles or pendingTitles or duplicate a title within this response. These are unsaved drafts, not planned meals. Do not return recipe IDs or dates. Keep titles short, use explicit supported ingredient units, use capitalized singular Dutch ingredient names such as Ui, and keep collective names such as Linzen in their natural form, and write 3–5 concise numbered cooking steps. ${recipeStepGuidance} Do not use Jumbo, prices or orders.`,
          context: { stage: "proposals", week, today, openDates: shortageDates, slots: draftRefs.map((ref, index) => ({ ref, date: shortageDates[index], prepDate: preparation.get(shortageDates[index]) ?? null })), people: state.settings.people, preferences: state.settings.preferences, existingTitles },
          validate: value => {
            const titles = new Set(existingTitles.map(title => title.trim().toLowerCase()));
            for (const ref of draftRefs) {
              const recipe = value.proposals[ref].recipe, title = recipe.title.trim().toLowerCase();
              if (titles.has(title)) throw new Error("Receptvoorstellen hebben een dubbele of al bestaande naam. Geef elk voorstel een nieuwe, unieke naam.");
              if (recipe.servings !== state.settings.people) throw new Error(`Maak elk receptvoorstel voor precies ${state.settings.people} personen.`);
              titles.add(title);
            }
          },
        });
        for (const [index, ref] of draftRefs.entries()) days.push({ date: shortageDates[index], prepDate: preparation.get(shortageDates[index]) ?? undefined, recipe_id: null, proposal: drafts.proposals[ref].recipe, reason: drafts.proposals[ref].reason });
      } catch (error) {
        if (error instanceof ConflictError || readState().revision !== revision) throw new ConflictError();
        if (!days.length) throw error;
        const detail = error instanceof Error && error.name !== "AbortError" && error.name !== "TimeoutError" ? error.message : "Het maken van nieuwe receptvoorstellen duurde te lang.";
        warning = `${selected.length} ${selected.length === 1 ? "avond is" : "avonden zijn"} ingepland met passende opgeslagen recepten. Voor ${shortageDates.length} ${shortageDates.length === 1 ? "avond ontbreekt nog een voorstel" : "avonden ontbreken nog voorstellen"}. ${detail} Gebruik Vul lege dagen om de resterende avonden aan te vullen.`;
      }
    }
    const database = db();
    database.exec("BEGIN IMMEDIATE");
    try {
      const owner = database.prepare("SELECT token FROM menu_runs WHERE week=? AND status='running'").get(week) as { token: string } | undefined;
      if (owner?.token !== token) throw new Error("Deze menu-aanvraag is verlopen. Probeer het opnieuw.");
      updateState(revision, next => {
        next.menuProposals = (next.menuProposals ?? []).filter(proposal => !openDates.includes(proposal.date));
        for (const day of days) {
          if (next.meals.some(meal => meal.date === day.date && meal.slot === "dinner")) throw new ConflictError();
          if (day.recipe_id) next.meals.push({ id: newId(), date: day.date, slot: "dinner", recipeId: day.recipe_id, servings: next.settings.people, prepDate: day.prepDate });
          else next.menuProposals.push({ id: newId(), week, date: day.date, prepDate: day.prepDate, profile, recipe: formatAiRecipeContent(day.proposal!), reason: day.reason });
        }
        next.lastPreparation = { at: finishedAt(), week, source: `menu-${source}` };
      });
      finish(warning ? "failed" : "completed", warning || (days.some(day => day.proposal) ? "Het avondmenu is samengesteld. Nieuwe receptvoorstellen staan klaar om te kiezen." : "Je avondmenu is aangevuld met recepten uit je receptenboek."));
      database.exec("COMMIT");
    } catch (error) { database.exec("ROLLBACK"); throw error; }
    const overview = [...days].sort((a, b) => a.date.localeCompare(b.date)).map(day => `${day.date}: ${day.recipe_id ? candidates.find(recipe => recipe.id === day.recipe_id)!.title : `${day.proposal!.title} (voorstel, nog te kiezen)`}${day.prepDate ? ` · Voorbereiden op ${day.prepDate}` : ""}`).join("\n");
    if (!warning) notify("menu_ready", week, `${selected.length} avonden ingepland. ${days.length - selected.length} nieuwe receptvoorstellen wachten op je keuze.\n\n${overview}\n\nBestaande maaltijden zijn behouden. Nieuwe voorstellen worden pas opgeslagen en ingepland nadat je ze kiest.`, now);
    return { week, planned: selected.length, proposed: days.length - selected.length, partial: !!warning, message: warning || `${selected.length} ${selected.length === 1 ? "avond" : "avonden"} ingepland · ${days.length - selected.length} nieuwe receptvoorstellen.${deferredNote ? ` ${deferredNote}` : ""}` };
  } catch (error) {
    const invalid = error instanceof z.ZodError || error instanceof SyntaxError;
    const message = invalid ? "Het AI-menu bevatte ongeldige receptgegevens. Probeer het opnieuw; er is niets ingepland." : error instanceof Error ? error.message : "Het avondmenu kon niet worden samengesteld.";
    finish("failed", message); throw invalid ? new Error(message) : error;
  }
}
