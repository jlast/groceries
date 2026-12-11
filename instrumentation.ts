export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { runScheduledPreparation } = await import("./lib/scheduler");
    const global = globalThis as unknown as { weektableTimer?: ReturnType<typeof setInterval> };
    if (!global.weektableTimer) {
      const run = () => { try { runScheduledPreparation(); } catch (error) { console.error("Scheduled preparation failed:", error instanceof Error ? error.message : error); } };
      run();
      global.weektableTimer = setInterval(run, 60000);
      global.weektableTimer.unref();
    }
  }
}
