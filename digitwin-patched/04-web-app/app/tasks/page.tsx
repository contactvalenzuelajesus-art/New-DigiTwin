"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, workerFetch } from "@/lib/api";

interface TaskStep {
  step_index: number;
  action: string;
  status: string;
  output: Record<string, unknown>;
}

interface Task {
  id: string;
  title: string;
  status: string;
  requires_approval: boolean;
  attempt_count?: number;
  max_attempts?: number;
  error: string | null;
  steps?: TaskStep[];
}

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [needsAuth, setNeedsAuth] = useState(false);

  async function load() {
    setLoading(true);
    try {
      setError("");
      setNeedsAuth(false);
      const data = await workerFetch<{ tasks: Task[] }>("/tasks");
      setTasks(data.tasks);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setTasks([]);
        setNeedsAuth(true);
      }
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function act(id: string, action: "approve" | "cancel") {
    setBusyId(id);
    setError("");
    try {
      await workerFetch(`/tasks/${id}/${action}`, { method: "POST" });
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setTasks([]);
        setNeedsAuth(true);
      }
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Tasks & Approvals</h1>
        <button onClick={load} className="rounded border bg-white px-3 py-1.5 text-sm">Refresh</button>
      </div>
      {error && (
        <p className="rounded bg-red-50 p-3 text-sm text-red-700">
          {error} {needsAuth && <Link href="/login" className="font-medium underline">Sign in</Link>}
        </p>
      )}

      <div className="space-y-3">
        {loading && <p className="text-sm text-slate-500">Loading tasks...</p>}
        {!loading && !error && tasks.length === 0 && <p className="text-sm text-slate-500">No tasks found.</p>}
        {tasks.map((t) => (
          <div key={t.id} className="rounded-lg border bg-white p-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-semibold">{t.title}</div>
                <div className="text-xs text-slate-500">
                  Status: {t.status}
                  {typeof t.attempt_count === "number" && ` • Attempts: ${t.attempt_count}/${t.max_attempts ?? 3}`}
                </div>
                {t.error && <div className="mt-1 text-xs text-red-600">{t.error}</div>}
              </div>
              <div className="flex gap-2">
                {t.status === "waiting_for_approval" && (
                  <button
                    disabled={busyId === t.id}
                    onClick={() => act(t.id, "approve")}
                    className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                  >
                    Approve
                  </button>
                )}
                {(t.status === "pending" || t.status === "waiting_for_approval") && (
                  <button
                    disabled={busyId === t.id}
                    onClick={() => act(t.id, "cancel")}
                    className="rounded border px-3 py-1.5 text-xs disabled:opacity-50"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
            {t.steps && t.steps.length > 0 && (
              <div className="mt-3 space-y-1 border-t pt-2 text-xs text-slate-600">
                {t.steps.map((s) => (
                  <div key={s.step_index}>
                    Step {s.step_index + 1} ({s.action}): {s.status}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
