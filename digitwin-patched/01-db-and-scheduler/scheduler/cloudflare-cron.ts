/** Cloudflare Worker cron alternative (reaper + due job wakeup). */
export interface Env {
  MANUS_WORKER_URL: string;
  MANUS_WORKER_TOKEN: string;
  ALLOW_INSECURE_HTTP?: string;
}

interface CfScheduledEvent {
  scheduledTime: number;
  cron: string;
}

const FETCH_TIMEOUT_MS = 20_000;

export default {
  async scheduled(_event: CfScheduledEvent, env: Env): Promise<void> {
    if (!env.MANUS_WORKER_URL || !env.MANUS_WORKER_TOKEN) {
      throw new Error("Missing MANUS_WORKER_URL or MANUS_WORKER_TOKEN");
    }
    const parsedUrl = new URL(env.MANUS_WORKER_URL);
    if (parsedUrl.protocol !== "https:" && env.ALLOW_INSECURE_HTTP !== "true") {
      throw new Error("MANUS_WORKER_URL must use https://");
    }

    const baseUrl = env.MANUS_WORKER_URL.replace(/\/+$/, "");
    const headers = { authorization: `Bearer ${env.MANUS_WORKER_TOKEN}` };
    const errors: string[] = [];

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
        console.log(`Reaper: requeued=${reapSummary.requeued ?? 0}, failed=${reapSummary.failed ?? 0}`);
      }
    } catch (err) {
      errors.push(`reap-stuck-tasks error: ${(err as Error).message}`);
    }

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
        if (jobs.length > 0) {
          const wake = await fetch(`${baseUrl}/internal/wake`, {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({ jobs }),
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });
          if (!wake.ok) {
            errors.push(`wake failed: ${wake.status} ${await wake.text()}`);
          } else {
            const summary = (await wake.json()) as { accepted?: number; rejected?: number; failed?: number };
            console.log(
              `Wake (${jobs.length}): accepted=${summary.accepted ?? 0}, rejected=${summary.rejected ?? 0}, failed=${summary.failed ?? 0}`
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
      throw new Error(errors.join("; "));
    }
  },
};
