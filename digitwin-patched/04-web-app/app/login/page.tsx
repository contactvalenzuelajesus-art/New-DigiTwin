"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { parseApiErrorMessage } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError("");
    setLoading(true);
    try {
      const endpoint = isRegister ? "/api/auth/register" : "/api/auth/login";
      const cleanedEmail = email.trim();
      const cleanedName = displayName.trim();
      const payload = isRegister
        ? { email: cleanedEmail, password, ...(cleanedName ? { display_name: cleanedName } : {}) }
        : { email: cleanedEmail, password };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new Error(await parseApiErrorMessage(res));
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="mx-auto max-w-md space-y-6 rounded-lg border bg-white p-6 shadow-sm">
      <h1 className="text-2xl font-bold">{isRegister ? "Create Account" : "Sign In"}</h1>
      {error && <p className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <form onSubmit={handleSubmit} className="space-y-4">
        {isRegister && (
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Display name"
            autoComplete="name"
            className="w-full rounded border px-3 py-2 text-sm"
          />
        )}
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="w-full rounded border px-3 py-2 text-sm"
        />
        <input
          type="password"
          required
          minLength={isRegister ? 8 : undefined}
          autoComplete={isRegister ? "new-password" : "current-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={isRegister ? "Password (min 8 chars)" : "Password"}
          className="w-full rounded border px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {loading ? "Please wait..." : isRegister ? "Create Account" : "Sign In"}
        </button>
      </form>
      <button
        type="button"
        onClick={() => { setIsRegister(!isRegister); setError(""); }}
        className="text-sm text-slate-600 underline"
      >
        {isRegister ? "Already have an account? Sign in" : "Need an account? Register"}
      </button>
    </section>
  );
}
