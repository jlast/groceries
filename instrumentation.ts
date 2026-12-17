export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { runScheduledPreparation, runScheduledMenu } = await import("./lib/scheduler");
    const { queueOrderReminders, deliverNotifications } = await import("./lib/notifications");
    const global = globalThis as unknown as { weektableTimer?: ReturnType<typeof setInterval>; weektableSchedulerBusy?: boolean };
    if (!global.weektableTimer) {
      const run = async () => {
        if (global.weektableSchedulerBusy) return;
        global.weektableSchedulerBusy = true;
        try { runScheduledPreparation(); await runScheduledMenu(); }
        catch (error) { console.error("Scheduled preparation failed:", error instanceof Error ? error.message : error); }
        finally {
          try { queueOrderReminders(); await deliverNotifications(); }
          catch { console.error("E-mailwachtrij verwerken is niet gelukt."); }
          global.weektableSchedulerBusy = false;
        }
      };
      void run();
      global.weektableTimer = setInterval(run, 60000);
      global.weektableTimer.unref();
    }
  }
}
