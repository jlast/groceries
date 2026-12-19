import { randomBytes } from "node:crypto";
import { db, newId, readState } from "./db";
import { localDateTime, nextDeliveryDate } from "./delivery";
import { plusDays } from "./planning";
import { renderNotificationEmail } from "./notification-email";
import { defaultNotificationPreferences, notificationLabels, notificationPreferencesSchema, type NotificationKind, type NotificationPreferences } from "./notification-schema";

type PreferenceRow = { member_id: string; data: string; token: string };
type Delivery = { id: number; event_id: string; member_id: string; token: string; attempts: number; kind: NotificationKind; week: string; body: string };
export type NotificationMail = { to: string; subject: string; text: string; html: string; unsubscribeUrl: string };

export function emailConfigured() {
  try {
    const url = new URL(process.env.APP_URL || "");
    return !!process.env.AWS_REGION && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(process.env.EMAIL_FROM || "") && url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}
export function notificationPreferences(memberId: string): NotificationPreferences {
  const row = db().prepare("SELECT data FROM notification_preferences WHERE member_id=?").get(memberId) as { data: string } | undefined;
  return row ? notificationPreferencesSchema.parse(JSON.parse(row.data)) : structuredClone(defaultNotificationPreferences);
}
export function saveNotificationPreferences(memberId: string, input: unknown) {
  const data = notificationPreferencesSchema.parse(input);
  const previous = db().prepare("SELECT * FROM notification_preferences WHERE member_id=?").get(memberId) as PreferenceRow | undefined;
  const old = previous ? notificationPreferencesSchema.parse(JSON.parse(previous.data)) : null;
  const token = previous && old?.email === data.email && old.enabled === data.enabled ? previous.token : randomBytes(32).toString("base64url");
  db().prepare("INSERT INTO notification_preferences VALUES (?,?,?) ON CONFLICT(member_id) DO UPDATE SET data=excluded.data,token=excluded.token").run(memberId, JSON.stringify(data), token);
  db().prepare("UPDATE email_deliveries SET status='cancelled' WHERE member_id=? AND status='pending' AND (token<>? OR ?=0)").run(memberId, token, Number(data.enabled));
  for (const [kind, enabled] of Object.entries(data.categories)) if (!enabled) db().prepare("UPDATE email_deliveries SET status='cancelled' WHERE member_id=? AND status='pending' AND event_id IN (SELECT id FROM email_events WHERE kind=?)").run(memberId, kind);
  return data;
}
export function unsubscribeNotifications(token: string) {
  if (!/^[\w-]{43}$/.test(token)) return false;
  const row = db().prepare("SELECT * FROM notification_preferences WHERE token=?").get(token) as PreferenceRow | undefined;
  if (!row) return false;
  const data = notificationPreferencesSchema.parse(JSON.parse(row.data));
  db().prepare("UPDATE notification_preferences SET data=? WHERE token=?").run(JSON.stringify({ ...data, enabled: false }), token);
  db().prepare("UPDATE email_deliveries SET status='cancelled' WHERE member_id=? AND status='pending'").run(row.member_id);
  return true;
}
export function validUnsubscribeToken(token: string) {
  return /^[\w-]{43}$/.test(token) && !!db().prepare("SELECT member_id FROM notification_preferences WHERE token=?").get(token);
}

// Store events and their current subscribers together. Later subscribers never receive old events.
export function queueNotification(kind: NotificationKind, week: string, body: string, now = new Date(), memberId?: string) {
  const database = db(), key = `${kind}:${week}${memberId ? `:${memberId}` : ""}`;
  database.exec("SAVEPOINT email_event");
  try {
    const inserted = database.prepare("INSERT OR IGNORE INTO email_events VALUES (?,?,?,?,?)").run(key, kind, week, body, now.getTime());
    if (inserted.changes) {
      const recipients = database.prepare("SELECT p.* FROM notification_preferences p JOIN members m ON m.id=p.member_id").all() as unknown as PreferenceRow[];
      for (const row of recipients) {
        const prefs = notificationPreferencesSchema.parse(JSON.parse(row.data));
        if ((!memberId || row.member_id === memberId) && prefs.enabled && prefs.email && prefs.categories[kind]) {
          database.prepare("INSERT INTO email_deliveries(event_id,member_id,token,available_at) VALUES (?,?,?,?)").run(key, row.member_id, row.token, now.getTime() + 120000);
        }
      }
    }
    if (kind === "list_ready" || kind === "menu_ready") {
      const obsolete = kind === "list_ready" ? "attention" : "preparation_failed";
      database.prepare("UPDATE email_deliveries SET status='cancelled' WHERE status='pending' AND event_id IN (SELECT id FROM email_events WHERE kind=? AND week=?)").run(obsolete, week);
    }
    database.exec("RELEASE email_event");
  } catch (error) { database.exec("ROLLBACK TO email_event; RELEASE email_event"); throw error; }
}
// A mail problem must never turn a successfully saved menu or Jumbo write into an apparent failure.
export function notify(kind: NotificationKind, week: string, body: string, now = new Date()) {
  try { queueNotification(kind, week, body, now); }
  catch { console.error("E-mailmelding kon niet in de wachtrij worden gezet:", kind); }
}
export function queueOrderReminders(now = new Date()) {
  const state = readState(), local = localDateTime(now, state.settings.timezone);
  const week = nextDeliveryDate(local.date, state.settings.deliveryDay);
  const rows = db().prepare("SELECT member_id,data FROM notification_preferences").all() as unknown as PreferenceRow[];
  for (const row of rows) {
    const prefs = notificationPreferencesSchema.parse(JSON.parse(row.data));
    if (!prefs.enabled || !prefs.categories.order_reminder) continue;
    const reminderDate = plusDays(week, -prefs.reminderDaysBefore);
    if (local.date < reminderDate || local.date === reminderDate && local.time < prefs.reminderTime) continue;
    queueNotification("order_reminder", week, `Je gewenste bezorgdag is ${week}${state.settings.deliveryWindow ? ` (${state.settings.deliveryWindow})` : ""}. Controleer je boodschappenlijst, kies een beschikbaar bezorgmoment en rond je bestelling zelf af bij Jumbo.\n\nDit is een herinnering op basis van je voorkeur. Weektable kan niet zien of je al hebt besteld en heeft geen bezorgslot gereserveerd. Heb je al besteld? Dan kun je deze mail negeren.`, now, row.member_id);
  }
}
export function composeNotificationMail(rows: Pick<Delivery, "kind" | "week" | "body">[], prefs: NotificationPreferences, token: string): NotificationMail {
  const base = new URL(process.env.APP_URL!).origin;
  const unsubscribeUrl = `${base}/email/unsubscribe?token=${encodeURIComponent(token)}`;
  const subject = rows.length > 1 ? "Je weekmenu en Jumbo-mandje staan klaar" : notificationLabels[rows[0].kind];
  const sections = rows.map(row => {
    const tab = row.kind === "menu_ready" || row.kind === "preparation_failed" ? "week" : "shopping";
    return {
      title: notificationLabels[row.kind], week: row.week, body: row.body,
      url: `${base}/?tab=${tab}&week=${encodeURIComponent(row.week)}`,
      action: tab === "week" ? "Bekijk je weekmenu" : "Bekijk je boodschappen",
    };
  });
  const preferencesUrl = `${base}/?tab=household`;
  const text = sections.map(section => `${section.title}\nBezorgweek vanaf ${section.week}\n\n${section.body}\n\nBekijk in Weektable: ${section.url}`).join("\n\n———\n\n");
  return {
    to: prefs.email, subject: `Weektable · ${subject}`, unsubscribeUrl,
    text: `${text}\n\nJe ontvangt deze mail omdat je persoonlijke Weektable-meldingen aanstaan.\nVoorkeuren wijzigen: ${preferencesUrl}\nAlle e-mailmeldingen afmelden, zonder inloggen: ${unsubscribeUrl}`,
    html: renderNotificationEmail(subject, sections, preferencesUrl, unsubscribeUrl),
  };
}
export async function sendNotificationMail(mail: NotificationMail) {
  const { SESv2Client, SendEmailCommand } = await import("@aws-sdk/client-sesv2");
  const client = new SESv2Client({ region: process.env.AWS_REGION, maxAttempts: 1 });
  try {
    await client.send(new SendEmailCommand({
      FromEmailAddress: process.env.EMAIL_FROM,
      Destination: { ToAddresses: [mail.to] },
      Content: { Simple: { Subject: { Data: mail.subject, Charset: "UTF-8" }, Body: { Text: { Data: mail.text, Charset: "UTF-8" }, Html: { Data: mail.html, Charset: "UTF-8" } },
        Headers: [{ Name: "List-Unsubscribe", Value: `<${mail.unsubscribeUrl}>` }, { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" }] } },
    }), { abortSignal: AbortSignal.timeout(15000) });
  } finally { client.destroy(); }
}
export async function deliverNotifications(now = new Date(), send = sendNotificationMail) {
  if (!emailConfigured()) return;
  const database = db(), at = now.getTime(), started = Date.now();
  database.prepare("UPDATE email_deliveries SET status='expired' WHERE status='pending' AND event_id IN (SELECT id FROM email_events WHERE created_at<?)").run(at - 2 * 86400000);
  database.prepare("UPDATE email_deliveries SET status='failed' WHERE status='pending' AND attempts>=3 AND lease_until<=?").run(at);
  // Claim one recipient group at a time; leases survive restarts and concurrent workers.
  for (let batch = 0; batch < 20; batch++) {
    const at = now.getTime() + Date.now() - started;
    const rows = database.prepare("SELECT d.*,e.kind,e.week,e.body FROM email_deliveries d JOIN email_events e ON e.id=d.event_id WHERE d.status='pending' AND d.attempts<3 AND d.available_at<=? AND d.lease_until<=? ORDER BY d.id LIMIT 100").all(at, at) as unknown as Delivery[];
    if (!rows.length) break;
    const first = rows[0], prefRow = database.prepare("SELECT * FROM notification_preferences WHERE member_id=?").get(first.member_id) as PreferenceRow | undefined;
    const prefs = prefRow ? notificationPreferencesSchema.parse(JSON.parse(prefRow.data)) : null;
    const eligible = (row: Delivery) => prefRow && prefs?.enabled && prefs.email && prefRow.token === row.token && prefs.categories[row.kind];
    if (!eligible(first)) { database.prepare("UPDATE email_deliveries SET status='cancelled' WHERE id=?").run(first.id); continue; }
    const ready = (kind: NotificationKind) => kind === "menu_ready" || kind === "list_ready";
    const candidates = ready(first.kind) ? database.prepare("SELECT d.*,e.kind,e.week,e.body FROM email_deliveries d JOIN email_events e ON e.id=d.event_id WHERE d.member_id=? AND e.week=? AND e.kind IN ('menu_ready','list_ready') AND d.status='pending' AND d.attempts<3 AND d.lease_until<=? AND (d.attempts=0 OR d.available_at<=?) ORDER BY d.id").all(first.member_id, first.week, at, at) as unknown as Delivery[] : [first];
    const group = candidates.filter(eligible);
    const claim = newId(), claimed: Delivery[] = [];
    database.exec("BEGIN IMMEDIATE");
    try {
      for (const row of group) {
        const result = database.prepare("UPDATE email_deliveries SET claim=?,lease_until=?,attempts=attempts+1 WHERE id=? AND status='pending' AND attempts<3 AND lease_until<=?").run(claim, at + 120000, row.id, at);
        if (result.changes) claimed.push(row);
      }
      database.exec("COMMIT");
    } catch (error) { database.exec("ROLLBACK"); throw error; }
    if (!claimed.length) continue;
    try {
      await send(composeNotificationMail(claimed, prefs!, prefRow!.token));
      database.prepare("UPDATE email_deliveries SET status='sent',lease_until=0,last_error=NULL WHERE claim=?").run(claim);
    } catch {
      // Do not store provider responses, recipient addresses or unsubscribe tokens in logs.
      database.prepare("UPDATE email_deliveries SET status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'pending' END,available_at=?,lease_until=0,last_error='Verzending via e-mailprovider mislukt' WHERE claim=?").run(at + 5 * 60000, claim);
    }
  }
}
export function notificationDeliveryStatus(memberId: string) {
  const row = db().prepare("SELECT status,last_error FROM email_deliveries WHERE member_id=? ORDER BY id DESC LIMIT 1").get(memberId) as { status: string; last_error: string | null } | undefined;
  return row ?? null;
}
