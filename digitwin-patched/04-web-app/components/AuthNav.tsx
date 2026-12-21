"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export default function AuthNav() {
  const router = useRouter();
  const pathname = usePathname();
  const [email, setEmail] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active) setEmail(data?.user?.email ?? null);
      })
      .catch(() => {
        if (active) setEmail(null);
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const res = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      if (!res.ok) return;
      setEmail(null);
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="flex items-center gap-4 text-sm">
      <Link href="/">Home</Link>
      <Link href="/agents">Agents</Link>
      <Link href="/radar">Radar</Link>
      <Link href="/tasks">Tasks</Link>
      {email ? (
        <button
          disabled={signingOut}
          onClick={handleSignOut}
          className="rounded border px-2 py-1 text-xs disabled:opacity-50"
        >
          {signingOut ? "Signing out..." : `Sign out (${email})`}
        </button>
      ) : (
        <Link href="/login" className="rounded bg-slate-900 px-3 py-1 text-xs text-white">
          Sign in
        </Link>
      )}
    </div>
  );
}
