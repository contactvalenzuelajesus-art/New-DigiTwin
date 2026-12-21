/**
 * GitHub Actions cron body (Node 20+).
 * 1. Reaps stuck 'processing' tasks via /internal/reap-stuck-tasks.
 * 2. Independently queries /internal/find-due-jobs and triggers /internal/wake.
 */
const { MANUS_WORKER_URL, MANUS_WORKER_TOKEN, ALLOW_INSECURE_HTTP } = process.env;
if (!MANUS_WORKER_URL || !MANUS_WORKER_TOKEN) {
  throw new Error("Missing MANUS_WORKER_URL or MANUS_WORKER_TOKEN");
}

const parsedUrl = new URL(MANUS_WORKER_URL);
if (parsedUrl.protocol !== "https:" && ALLOW_INSECURE_HTTP !== "true") {
  throw new Error("MANUS_WORKER_URL must use https:// (set ALLOW_INSECURE_HTTP=true only for local testing)");
}

const baseUrl = MANUS_WORKER_URL.replace(/\/+$/, "");
const FETCH_TIMEOUT_MS = 30_000;
const WAKE_TIMEOUT_MS = 120_000;

async function main(): Promise<void> {
  const headers = { authorization: `Bearer ${MANUS_WORKER_TOKEN}` };
  const errors: string[] = [];

  // Step 1: Reaper (never blocks due-job execution on transient errors)
  try {
    const reap = await fetch(`${baseUrl}/internal/reap-stuck-tasks`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!reap.ok) {
      errors.push(`reap-stuck-tasks failed: ${reap.status} ${await reap.text()}`);
    } else {
      const reapSummary = (await reap.json()) as { requeued?: number; failed?: number };
      console.log(`Reaper: requeued=${reapSummary.requeued ?? 0}, failed=${reapSummary.failed ?? 0}.`);
    }
  } catch (err) {
    errors.push(`reap-stuck-tasks error: ${(err as Error).message}`);
  }

  // Step 2: Due jobs wakeup
  try {
    const due = await fetch(`${baseUrl}/internal/find-due-jobs`, {
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!due.ok) {
      errors.push(`find-due-jobs failed: ${due.status} ${await due.text()}`);
    } else {
      const data = (await due.json()) as { jobs?: unknown };
      const jobs = Array.isArray(data.jobs) ? data.jobs : [];
      if (jobs.length === 0) {
        console.log("No due jobs.");
      } else {
        const wake = await fetch(`${baseUrl}/internal/wake`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ jobs }),
          signal: AbortSignal.timeout(WAKE_TIMEOUT_MS),
        });
        if (!wake.ok) {
          errors.push(`wake failed: ${wake.status} ${await wake.text()}`);
        } else {
          const summary = (await wake.json()) as {
            accepted?: number;
            rejected?: number;
            failed?: number;
          };
          console.log(
            `Wake result for ${jobs.length} job(s): accepted=${summary.accepted ?? 0}, rejected=${summary.rejected ?? 0}, failed=${summary.failed ?? 0}.`
          );
          if ((summary.failed ?? 0) > 0) {
            errors.push(`wake reported ${summary.failed} failed job(s)`);
          }
        }
      }
    }
  } catch (err) {
    errors.push(`due/wake error: ${(err as Error).message}`);
  }

  if (errors.length > 0) {
    for (const msg of errors) console.error(msg);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("radar cron failed:", err);
  process.exitCode = 1;
});
