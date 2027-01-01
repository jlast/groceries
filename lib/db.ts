import { ingredientNameKey } from "./ingredient-names";
import { normalizeRecipeIngredientNames } from "./schema";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { defaultSettings, legacyStarterRecipes, starterRecipes } from "./seed";
export { weekShopping } from "./planning";
import type { Meal, PantryItem, Recipe, Settings, ShoppingItem, WeeklyRotation } from "./schema";
import type { JumboProduct } from "./jumbo-products";
import type { MenuProposal, MenuRun } from "./menu-schema";

const globalDb = globalThis as unknown as { weektableDb?: DatabaseSync };
export function db() {
  if (globalDb.weektableDb) return globalDb.weektableDb;
  const path = resolve(/* turbopackIgnore: true */ process.env.DATABASE_PATH || "./data/weektable.sqlite");
  mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);
  database.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS household_invites (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, member_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS usage (month TEXT PRIMARY KEY, input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, summary TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS menu_runs (week TEXT PRIMARY KEY, status TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, message TEXT NOT NULL, attempts INTEGER NOT NULL, lease_until INTEGER NOT NULL, source TEXT NOT NULL, token TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS recipe_images (recipe_id TEXT PRIMARY KEY, status TEXT NOT NULL, image_id TEXT, error TEXT NOT NULL, token TEXT NOT NULL, started_at TEXT NOT NULL, lease_until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS image_usage (month TEXT PRIMARY KEY, count INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS jumbo_suggestions (ingredient_key TEXT PRIMARY KEY, candidates TEXT NOT NULL, selected TEXT, checked_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_preferences (member_id TEXT PRIMARY KEY, data TEXT NOT NULL, token TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS email_events (id TEXT PRIMARY KEY, kind TEXT NOT NULL, week TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS email_deliveries (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL, member_id TEXT NOT NULL, token TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL, lease_until INTEGER NOT NULL DEFAULT 0, claim TEXT, last_error TEXT, UNIQUE(event_id,member_id));
    CREATE INDEX IF NOT EXISTS email_delivery_queue ON email_deliveries(status,available_at);
  `);
  if (!database.prepare("PRAGMA table_info(menu_runs)").all().some(column => column.name === "token")) database.exec("ALTER TABLE menu_runs ADD COLUMN token TEXT NOT NULL DEFAULT ''");
  if (!database.prepare("PRAGMA table_info(messages)").all().some(column => column.name === "recipe_proposal")) database.exec("ALTER TABLE messages ADD COLUMN recipe_proposal TEXT");
  if (!database.prepare("PRAGMA table_info(messages)").all().some(column => column.name === "recipe_id")) database.exec("ALTER TABLE messages ADD COLUMN recipe_id TEXT");
  database.prepare("INSERT OR IGNORE INTO state VALUES (1, 0, ?)").run(JSON.stringify({ settings: defaultSettings, recipes: starterRecipes, meals: [], pantry: [], manualItems: [], checked: {}, lastPreparation: null }));
  // Translate only the untouched English starter state, preserving any household edits.
  const initial = database.prepare("SELECT revision,data FROM state WHERE id=1").get() as { revision: number; data: string };
  const { menuAutomationEnabled: _newSetting, ...legacyDefaults } = defaultSettings;
  const legacyState = { settings: { ...legacyDefaults, name: "Our household", deliveryWindow: "Morning" }, recipes: legacyStarterRecipes, meals: [], pantry: [], manualItems: [], checked: {}, lastPreparation: null };
  if (initial.revision === 0 && initial.data === JSON.stringify(legacyState)) {
    database.prepare("UPDATE state SET data=?,revision=revision+1 WHERE id=1 AND revision=0").run(JSON.stringify({ ...legacyState, settings: defaultSettings, recipes: starterRecipes }));
  }
  globalDb.weektableDb = database;
  return database;
}
export type State = {
  settings: Settings; recipes: Recipe[]; meals: Meal[]; pantry: PantryItem[];
  manualItems: ShoppingItem[]; checked: Record<string, boolean>;
  lastPreparation: { at: string; week: string; source: string } | null;
  jumboProducts?: Record<string, JumboProduct>;
  weeklyRotations?: WeeklyRotation[];
  menuProposals?: MenuProposal[];
};
function normalizeStoredKeys<T>(values: Record<string, T>, normalize: (key: string) => string) {
  const result = { ...values };
  for (const [key, value] of Object.entries(values)) {
    const normalized = normalize(key);
    if (normalized === key) continue;
    if (!Object.hasOwn(result, normalized)) result[normalized] = value;
    delete result[key];
  }
  return result;
}

export function readState(): State & { revision: number } {
  const row = db().prepare("SELECT * FROM state WHERE id=1").get() as { revision: number; data: string };
  const state = JSON.parse(row.data) as State;
  state.recipes = state.recipes.map(normalizeRecipeIngredientNames);
  if (state.menuProposals) state.menuProposals = state.menuProposals.map(proposal => ({ ...proposal, recipe: normalizeRecipeIngredientNames(proposal.recipe) }));
  if (state.jumboProducts) state.jumboProducts = normalizeStoredKeys(state.jumboProducts, key => {
    const separator = key.lastIndexOf("|");
    return separator < 0 ? key : ingredientNameKey(key.slice(0, separator)) + key.slice(separator);
  });
  state.checked = normalizeStoredKeys(state.checked, key => key.replace(/^(\d{4}-\d{2}-\d{2}\|)(.+)(\|(?:g|ml|pcs|tsp|tbsp):.+)$/, (_, week, name, suffix) => week + ingredientNameKey(name) + suffix));
  return { ...state, revision: row.revision };
}
export class ConflictError extends Error { constructor() { super("Het huishouden is gewijzigd terwijl je aan het bewerken was. Vernieuw de pagina en probeer het opnieuw."); } }
export function menuRuns(): MenuRun[] { return db().prepare("SELECT week,status,started_at,finished_at,message,attempts,lease_until,source FROM menu_runs ORDER BY week DESC LIMIT 20").all() as unknown as MenuRun[]; }
export function updateState(revision: number, mutate: (state: State) => void) {
  const current = readState();
  if (current.revision !== revision) throw new ConflictError();
  mutate(current);
  const { revision: _, ...data } = current;
  const result = db().prepare("UPDATE state SET data=?, revision=revision+1 WHERE id=1 AND revision=?").run(JSON.stringify(data), revision);
  if (!result.changes) throw new ConflictError();
  return readState();
}
type ChatRecipeProposal = { recipe: Omit<Recipe, "id">; request: string };

export function addMessage(memberId: string, role: "user" | "assistant", content: string, options?: { recipeProposal?: ChatRecipeProposal; recipeId?: string }) {
  db().prepare("INSERT INTO messages (member_id,role,content,created_at,recipe_proposal,recipe_id) VALUES (?,?,?,?,?,?)")
    .run(memberId, role, content, new Date().toISOString(), options?.recipeProposal ? JSON.stringify(options.recipeProposal) : null, options?.recipeId ?? null);
}
export function messages(memberId: string, recipeId?: string) {
  const columns = "id,role,content,created_at,recipe_proposal,recipe_id AS recipeId";
  const rows = (recipeId
    ? db().prepare(`SELECT ${columns} FROM messages WHERE member_id=? AND recipe_id=? ORDER BY id DESC LIMIT 20`).all(memberId, recipeId)
    : db().prepare(`SELECT ${columns} FROM messages WHERE member_id=? ORDER BY id DESC LIMIT 20`).all(memberId)
  ) as { id: number; role: string; content: string; created_at: string; recipe_proposal: string | null; recipeId: string | null }[];
  return rows.reverse().map(({ recipe_proposal, ...message }) => ({ ...message, recipeProposal: recipe_proposal ? JSON.parse(recipe_proposal) as ChatRecipeProposal : null }));
}
export function newId() { return randomUUID(); }
