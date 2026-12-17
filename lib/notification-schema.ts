import { z } from "zod";

export const notificationKinds = ["menu_ready", "list_ready", "attention", "order_reminder", "preparation_failed"] as const;
export type NotificationKind = typeof notificationKinds[number];
export const notificationLabels: Record<NotificationKind, string> = {
  menu_ready: "Je weekmenu staat klaar",
  list_ready: "Je boodschappenlijst staat klaar bij Jumbo",
  attention: "Je boodschappen hebben aandacht nodig",
  order_reminder: "Herinnering om je bestelling af te ronden",
  preparation_failed: "De automatische voorbereiding is niet gelukt",
};
export const notificationPreferencesSchema = z.object({
  email: z.union([z.literal(""), z.email().max(254)]).transform(value => value.toLowerCase()),
  enabled: z.boolean(),
  categories: z.object({ menu_ready: z.boolean(), list_ready: z.boolean(), attention: z.boolean(), order_reminder: z.boolean(), preparation_failed: z.boolean() }),
  reminderDaysBefore: z.number().int().min(1).max(6),
  reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
}).refine(value => !value.enabled || !!value.email, { path: ["email"], message: "Vul een e-mailadres in om meldingen te ontvangen." });
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export const defaultNotificationPreferences: NotificationPreferences = {
  email: "", enabled: false,
  categories: { menu_ready: true, list_ready: true, attention: true, order_reminder: true, preparation_failed: true },
  reminderDaysBefore: 1, reminderTime: "18:00",
};
