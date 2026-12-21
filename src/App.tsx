/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Download, CheckCircle2, FolderArchive } from 'lucide-react';

const PATCH_GROUPS = [
  {
    title: '02-manus-worker',
    detail: 'auth.py, main.py, egress_proxy.py, security.py, connectors.py, tasks.py, cron_utils.py, config.py, models.py, Dockerfiles & .dockerignore',
  },
  {
    title: '04-web-app',
    detail: 'lib/server-worker.ts, lib/api.ts, all /api/auth/* & /api/worker/* routes, AuthNav, pages, package.json & next.config.js',
  },
  {
    title: '01-db-and-scheduler',
    detail: 'alembic/env.py, 0001_initial_schema.py, 0003_hardening.py, db/schema.sql, radar-cron.ts, cloudflare-cron.ts & GitHub workflow',
  },
  {
    title: '03-android-shell & Compose',
    detail: 'ManusClient.kt, MainActivity.kt, ChatScreen.kt, LoginScreen.kt, manifests, network_security_config.xml, build.gradle.kts & docker-compose.yml',
  },
];

export default function App() {
  return (
    <main className="min-h-screen bg-slate-50 px-6 py-16 text-slate-900">
      <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white">
            <FolderArchive className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold">DigiTwin — Patched Repository Bundle</h1>
            <p className="text-sm text-slate-500">70 files • 75 KB • Python, XML, JSON & TS/TSX syntax checked</p>
          </div>
        </div>

        <a
          href="/digitwin-patched.zip"
          download="digitwin-patched.zip"
          className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-3 text-sm font-medium text-white transition hover:bg-slate-800"
        >
          <Download className="h-4 w-4" />
          Download digitwin-patched.zip
        </a>

        <div className="mt-8 space-y-3">
          <h2 className="text-sm font-medium text-slate-700">Included patched packages</h2>
          {PATCH_GROUPS.map((group) => (
            <div key={group.title} className="flex items-start gap-2.5 rounded-lg border border-slate-100 bg-slate-50 p-3">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <div>
                <div className="text-sm font-medium text-slate-900">{group.title}</div>
                <div className="text-xs text-slate-600">{group.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
