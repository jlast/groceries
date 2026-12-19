import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { defaultNotificationPreferences } from "../lib/notification-schema";

process.env.DATABASE_PATH = `./data/test-notifications-${randomUUID()}.sqlite`;
process.env.APP_URL = "https://weektable.example";
process.env.EMAIL_FROM = "weektable@example.com";
process.env.AWS_REGION = "eu-west-1";
const { db, readState, updateState } = await import("../lib/db");
const { notificationPreferences, saveNotificationPreferences, queueNotification, deliverNotifications, queueOrderReminders, unsubscribeNotifications, emailConfigured } = await import("../lib/notifications");
const { GET, POST } = await import("../app/email/unsubscribe/route");
type Mail = import("../lib/notifications").NotificationMail;
const now = new Date("2027-01-06T16:00:00Z"), week = "2027-01-07";
const later = (minutes: number) => new Date(now.getTime() + minutes * 60000);
const token = (member = "one") => (db().prepare("SELECT token FROM notification_preferences WHERE member_id=?").get(member) as { token: string }).token;
function subscribe(member = "one", overrides = {}) {
  return saveNotificationPreferences(member, { ...structuredClone(defaultNotificationPreferences), email: `${member}@example.com`, enabled: true, ...overrides });
}
beforeEach(() => {
  db().exec("DELETE FROM email_deliveries; DELETE FROM email_events; DELETE FROM notification_preferences; DELETE FROM members;");
  for (const id of ["one", "two"]) db().prepare("INSERT INTO members VALUES (?,?,?)").run(id, id, "unused");
  process.env.APP_URL = "https://weektable.example"; process.env.EMAIL_FROM = "weektable@example.com";
  updateState(readState().revision, state => { state.settings.deliveryDay = 4; state.settings.timezone = "Europe/Amsterdam"; });
});
after(() => { db().close(); for (const suffix of ["", "-wal", "-shm"]) rmSync(process.env.DATABASE_PATH! + suffix, { force: true }); });

test("members opt in individually and each event is sent once to current subscribers", async () => {
  assert.equal(notificationPreferences("one").enabled, false);
  subscribe();
  queueNotification("menu_ready", week, "Linzen op donderdag", now);
  queueNotification("menu_ready", week, "duplicate", now);
  subscribe("two"); // New subscribers do not receive old events.
  const sent: Mail[] = [];
  await deliverNotifications(later(3), async mail => { sent.push(mail); });
  await deliverNotifications(later(4), async mail => { sent.push(mail); });
  assert.equal(sent.length, 1); assert.equal(sent[0].to, "one@example.com");
  assert.match(sent[0].text, /Linzen op donderdag/);
  assert.match(sent[0].text, /tab=week&week=2027-01-07/);
  assert.match(sent[0].text, /Voorkeuren wijzigen/);
});
test("nearby menu and list events are combined, respecting each member's categories", async () => {
  subscribe();
  subscribe("two", { categories: { ...defaultNotificationPreferences.categories, list_ready: false } });
  queueNotification("menu_ready", week, "Menu klaar", now);
  queueNotification("list_ready", week, "Melk gecontroleerd", later(1));
  const sent: Mail[] = [];
  await deliverNotifications(later(2), async mail => { sent.push(mail); });
  assert.equal(sent.length, 2);
  const first = sent.find(mail => mail.to === "one@example.com")!;
  assert.match(first.subject, /weekmenu en Jumbo/); assert.match(first.text, /Menu klaar/); assert.match(first.text, /Melk gecontroleerd/);
  assert.match(first.html, /Bekijk je weekmenu/);
  assert.match(first.html, /Bekijk je boodschappen/);
  assert.match(first.html, /tab=week&amp;week=2027-01-07/);
  assert.ok(first.html.includes(first.unsubscribeUrl));
  assert.doesNotMatch(sent.find(mail => mail.to === "two@example.com")!.text, /Melk gecontroleerd/);
});
test("HTML mail groups menu days and escapes household and model text", async () => {
  subscribe();
  queueNotification("menu_ready", week, "2027-01-07: <img src=x onerror=alert(1)> & tomaat", now);
  const sent: Mail[] = [];
  await deliverNotifications(later(3), async mail => { sent.push(mail); });
  assert.equal(sent.length, 1);
  assert.match(sent[0].html, /<strong>donderdag 7 januari<\/strong>/);
  assert.match(sent[0].html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; tomaat/);
  assert.doesNotMatch(sent[0].html, /<img/);
  assert.match(sent[0].text, /<img src=x/);
});
test("all five event kinds respect category opt-outs and successful list sync cancels pending attention", async () => {
  subscribe();
  queueNotification("attention", week, "Choose milk", now);
  queueNotification("preparation_failed", week, "Failed", now);
  queueNotification("menu_ready", week, "Ready", now);
  queueNotification("list_ready", week, "Confirmed", now);
  queueNotification("order_reminder", week, "Finish at Jumbo", now);
  const sent: Mail[] = [];
  await deliverNotifications(later(3), async mail => { sent.push(mail); });
  assert.equal(sent.length, 2);
  assert.ok(sent.some(mail => mail.text.includes("Finish at Jumbo")));
  assert.ok(sent.every(mail => !mail.text.includes("Choose milk") && !mail.text.includes("Failed")));
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_deliveries WHERE status='cancelled'").get()?.n, 2);
});
test("settings disable queued categories and address changes invalidate old queued mail and links", async () => {
  const prefs = subscribe(); const oldToken = token();
  queueNotification("menu_ready", week, "Old", now);
  saveNotificationPreferences("one", { ...prefs, categories: { ...prefs.categories, menu_ready: false } });
  saveNotificationPreferences("one", prefs); // Re-enabling a category must not resurrect old mail.
  queueNotification("attention", week, "Old address", now);
  saveNotificationPreferences("one", { ...prefs, email: "new@example.com" });
  assert.equal(unsubscribeNotifications(oldToken), false);
  const sent: Mail[] = [];
  await deliverNotifications(later(3), async mail => { sent.push(mail); });
  assert.equal(sent.length, 0);
  queueNotification("list_ready", week, "New address", later(4));
  await deliverNotifications(later(7), async mail => { sent.push(mail); });
  assert.equal(sent[0].to, "new@example.com");
});
test("another successful send cancels new pending attention even when readiness was already mailed", async () => {
  subscribe(); queueNotification("list_ready", week, "Confirmed", now);
  const sent: Mail[] = [];
  await deliverNotifications(later(3), async mail => { sent.push(mail); });
  queueNotification("attention", week, "Later issue", later(4));
  queueNotification("list_ready", week, "Confirmed again", later(5));
  await deliverNotifications(later(8), async mail => { sent.push(mail); });
  assert.equal(sent.length, 1);
  assert.equal(db().prepare("SELECT status FROM email_deliveries WHERE event_id LIKE 'attention:%'").get()?.status, "cancelled");
});
test("unsubscribe needs no login, GET is safe for scanners and POST is idempotent and personal", async () => {
  subscribe(); subscribe("two");
  queueNotification("menu_ready", week, "Menu", now);
  const url = `https://weektable.example/email/unsubscribe?token=${token()}`;
  assert.equal((await GET(new Request(url))).status, 200);
  assert.equal(notificationPreferences("one").enabled, true);
  assert.equal((await POST(new Request(url, { method: "POST", body: "List-Unsubscribe=One-Click" }))).status, 200);
  assert.equal((await POST(new Request(url, { method: "POST" }))).status, 200);
  assert.equal(notificationPreferences("one").enabled, false); assert.equal(notificationPreferences("two").enabled, true);
  const sent: Mail[] = [];
  await deliverNotifications(later(3), async mail => { sent.push(mail); });
  assert.deepEqual(sent.map(mail => mail.to), ["two@example.com"]);
  assert.equal((await GET(new Request("https://weektable.example/email/unsubscribe?token=%3Cscript%3E"))).status, 400);
  const oldToken = token(); subscribe(); assert.notEqual(token(), oldToken); assert.equal(unsubscribeNotifications(oldToken), false);
});
test("reminders use personal lead time and household timezone, once per delivery week", async () => {
  subscribe("one", { reminderTime: "17:30" });
  subscribe("two", { reminderDaysBefore: 2, reminderTime: "17:30" });
  queueOrderReminders(new Date("2027-01-05T16:29:00Z"));
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_events").get()?.n, 0);
  queueOrderReminders(new Date("2027-01-05T16:30:00Z"));
  queueOrderReminders(new Date("2027-01-05T17:00:00Z"));
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_events").get()?.n, 1);
  queueOrderReminders(new Date("2027-01-06T16:30:00Z"));
  const recipients = db().prepare("SELECT member_id FROM email_deliveries ORDER BY id").all().map(row => row.member_id);
  assert.deepEqual(recipients, ["two", "one"]);
  const body = db().prepare("SELECT body FROM email_events LIMIT 1").get()?.body as string;
  assert.match(body, /kan niet zien of je al hebt besteld/);
});
test("delivery failures are retried at most three times without replaying application actions", async () => {
  subscribe(); queueNotification("attention", week, "Check list", now);
  let attempts = 0;
  const fail = async () => { attempts++; throw new Error("secret provider response"); };
  for (const minutes of [3, 4, 8, 13, 30]) await deliverNotifications(later(minutes), fail);
  assert.equal(attempts, 3);
  const row = db().prepare("SELECT status,last_error FROM email_deliveries").get();
  assert.equal(row?.status, "failed"); assert.doesNotMatch(String(row?.last_error), /secret/);
});
test("an expired worker lease recovers after a restart but never exceeds the attempt limit", async () => {
  subscribe(); queueNotification("menu_ready", week, "Ready", now);
  db().prepare("UPDATE email_deliveries SET lease_until=?,attempts=1,claim='stopped-worker'").run(later(3).getTime());
  let sends = 0;
  await deliverNotifications(later(2), async () => { sends++; }); assert.equal(sends, 0);
  await deliverNotifications(later(4), async () => { sends++; }); assert.equal(sends, 1);
  queueNotification("attention", week, "Check", later(5));
  db().prepare("UPDATE email_deliveries SET lease_until=?,attempts=3 WHERE status='pending'").run(later(6).getTime());
  await deliverNotifications(later(8), async () => { sends++; });
  assert.equal(sends, 1);
  assert.equal(db().prepare("SELECT status FROM email_deliveries WHERE event_id LIKE 'attention:%'").get()?.status, "failed");
});
test("a missed personal reminder is caught up before delivery and never sent on delivery day", () => {
  subscribe("one", { reminderDaysBefore: 2, reminderTime: "17:30" });
  queueOrderReminders(new Date("2027-01-06T09:00:00Z"));
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_events").get()?.n, 1);
  db().exec("DELETE FROM email_deliveries; DELETE FROM email_events;");
  queueOrderReminders(new Date("2027-01-07T09:00:00Z"));
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_events").get()?.n, 0);
});
test("concurrent workers do not claim the same recipient group", async () => {
  subscribe(); queueNotification("menu_ready", week, "Ready", now);
  let sent = 0, release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const first = deliverNotifications(later(3), async () => { sent++; await wait; });
  await deliverNotifications(later(3), async () => { sent++; });
  release(); await first;
  assert.equal(sent, 1);
});
test("expired mail and missing server configuration never cause provider calls", async () => {
  subscribe(); queueNotification("menu_ready", week, "Ready", now);
  let calls = 0;
  process.env.EMAIL_FROM = ""; assert.equal(emailConfigured(), false);
  await deliverNotifications(later(3), async () => { calls++; });
  assert.equal(db().prepare("SELECT attempts FROM email_deliveries").get()?.attempts, 0);
  process.env.EMAIL_FROM = "weektable@example.com";
  await deliverNotifications(later(3 * 24 * 60), async () => { calls++; });
  assert.equal(calls, 0); assert.equal(db().prepare("SELECT status FROM email_deliveries").get()?.status, "expired");
  assert.throws(() => saveNotificationPreferences("one", { ...defaultNotificationPreferences, enabled: true }), /e-mailadres/);
});
