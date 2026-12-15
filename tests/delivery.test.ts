import { test } from "node:test";
import assert from "node:assert/strict";
import { deliveryWeekStart, dueDeliveryWeek, localDateTime, nextDeliveryDate } from "../lib/delivery";
import { plusDays } from "../lib/planning";
import { defaultSettings } from "../lib/seed";

const settings = { ...defaultSettings, deliveryDay: 4, preparationDay: 3, preparationTime: "18:00", timezone: "Europe/Amsterdam" };
test("a Thursday delivery week covers exactly Thursday through Wednesday, including year boundaries", () => {
  const start = deliveryWeekStart(new Date("2027-01-03T12:00Z"), 4, "Europe/Amsterdam");
  assert.equal(start, "2026-12-31"); assert.equal(plusDays(start, 6), "2027-01-06");
  assert.equal(nextDeliveryDate("2026-12-30", 4), "2026-12-31");
  assert.equal(nextDeliveryDate("2026-12-31", 4), "2027-01-07");
});
test("the delivery boundary uses the household timezone, not the server's UTC date", () => {
  const now = new Date("2026-12-09T23:15Z");
  assert.equal(localDateTime(now, "Europe/Amsterdam").date, "2026-12-10");
  assert.equal(deliveryWeekStart(now, 4, "Europe/Amsterdam"), "2026-12-10");
  assert.equal(deliveryWeekStart(now, 4, "America/New_York"), "2026-12-03");
});
test("planning respects local time through daylight-saving changes", () => {
  assert.equal(dueDeliveryWeek(new Date("2026-03-25T16:59Z"), settings), null);
  assert.equal(dueDeliveryWeek(new Date("2026-03-25T17:00Z"), settings)?.week, "2026-03-26");
  assert.equal(dueDeliveryWeek(new Date("2026-04-01T15:59Z"), settings), null);
  assert.equal(dueDeliveryWeek(new Date("2026-04-01T16:00Z"), settings)?.week, "2026-04-02");
});
test("a missed schedule is caught up before delivery, and never after the delivery date", () => {
  const friday = { ...settings, preparationDay: 1 };
  assert.equal(dueDeliveryWeek(new Date("2026-12-08T10:00Z"), friday)?.week, "2026-12-10");
  assert.equal(dueDeliveryWeek(new Date("2026-12-10T10:00Z"), friday), null);
});
