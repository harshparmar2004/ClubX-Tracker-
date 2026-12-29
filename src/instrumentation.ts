export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureDeadlineSchedulerStarted } = await import(
      "@/lib/jobs/deadline-scheduler"
    );
    ensureDeadlineSchedulerStarted();
  }
}
