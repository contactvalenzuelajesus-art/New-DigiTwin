"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, workerFetch } from "@/lib/api";

interface Watch {
  id: string;
  kind: string;
  target: Record<string, unknown>;
  trigger_rule: Record<string, unknown>;
  cadence_cron?: string;
  active: boolean;
  next_run_at?: string | null;
  last_run_at?: string | null;
  last_result: Record<string, unknown> | null;
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export default function RadarPage() {
  const [watches, setWatches] = useState<Watch[]>([]);
  const [loading, setLoading] = useState(true);
  const [url, setUrl] = useState("");
  const [keyword, setKeyword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [needsAuth, setNeedsAuth] = useState(false);

  async function load() {
    setLoading(true);
    try {
      setError("");
      setNeedsAuth(false);
      const data = await workerFetch<{ watches: Watch[] }>("/radar");
      setWatches(data.watches);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setWatches([]);
        setNeedsAuth(true);
      }
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmedUrl = url.trim();
    const trimmedKeyword = keyword.trim();
    if (!trimmedUrl || submitting) return;
    if (!isValidHttpUrl(trimmedUrl)) {
      setError("Please enter a valid http:// or https:// URL.");
      return;
    }
    if (!trimmedKeyword) {
      setError("Please enter a trigger keyword.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      await workerFetch("/radar", {
        method: "POST",
        body: JSON.stringify({
          kind: "url_keyword_watch",
          target: { url: trimmedUrl },
          trigger_rule: { contains: trimmedKeyword },
        }),
      });
      setUrl("");
      setKeyword("");
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setWatches([]);
        setNeedsAuth(true);
      }
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-bold">Proactive Radar</h1>
      {error && (
        <p className="rounded bg-red-50 p-3 text-sm text-red-700">
          {error} {needsAuth && <Link href="/login" className="font-medium underline">Sign in</Link>}
        </p>
      )}

      <form onSubmit={handleCreate} className="flex flex-col gap-3 rounded-lg border bg-white p-4 sm:flex-row">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/product" className="flex-1 rounded border px-3 py-2 text-sm" />
        <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="Trigger keyword (e.g., In Stock)" className="rounded border px-3 py-2 text-sm" />
        <button type="submit" disabled={submitting} className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {submitting ? "Adding..." : "Add Watch"}
        </button>
      </form>

      <div className="space-y-2">
        {loading && <p className="text-sm text-slate-500">Loading watches...</p>}
        {!loading && !error && watches.length === 0 && <p className="text-sm text-slate-500">No watches configured yet.</p>}
        {watches.map((w) => (
          <div key={w.id} className="rounded-lg border bg-white p-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{w.kind}</span>
              <span className="text-xs text-slate-500">{w.cadence_cron ?? "*/5 * * * *"}</span>
            </div>
            <div className="text-slate-600">
              URL: {String(w.target?.url ?? "—")} • Keyword: {String(w.trigger_rule?.contains ?? "—")}
            </div>
            {w.last_result && (
              <div className="mt-1 text-xs text-slate-500">
                Last check: {w.last_result.error ? String(w.last_result.error) : `HTTP ${String(w.last_result.status_code ?? "?")} • triggered=${String(Boolean(w.last_result.triggered))}`}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
