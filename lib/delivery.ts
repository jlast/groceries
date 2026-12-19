import { plusDays } from "./planning";
import type { Settings } from "./schema";

export function localDateTime(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (key: string) => parts.find(value => value.type === key)!.value;
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}
export const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
export function deliveryWeekStart(now: Date, deliveryDay: number, timezone: string) {
  const { date } = localDateTime(now, timezone);
  return plusDays(date, -((weekday(date) - deliveryDay + 7) % 7));
}
export function nextDeliveryDate(date: string, deliveryDay: number) {
  // Preparation on a delivery day targets the following delivery.
  return plusDays(date, (deliveryDay - weekday(date) + 7) % 7 || 7);
}
export function dueDeliveryWeek(now: Date, settings: Settings): { week: string; preparationDate: string } | null {
  const local = localDateTime(now, settings.timezone);
  let preparationDate = plusDays(local.date, -((weekday(local.date) - settings.preparationDay + 7) % 7));
  if (preparationDate === local.date && local.time < settings.preparationTime) preparationDate = plusDays(preparationDate, -7);
  const week = nextDeliveryDate(preparationDate, settings.deliveryDay);
  return week > local.date ? { week, preparationDate } : null;
}
export function menuProfile(settings: Settings) {
  return JSON.stringify([2, settings.preferences, settings.people, settings.deliveryDay, settings.timezone]);
}
