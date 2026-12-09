/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Cloudflare Workers Entrypoint (Workers + Static Assets + Scheduled Cron)
 * Routes `/api/*` requests directly to the D1/R2 API handler before static assets,
 * serves `./dist` + SPA fallback via `env.ASSETS`, and runs scheduled daily retention
 * maintenance for `workspace_notifications` and `audit_logs`.
 */

import { onRequest, runRetentionMaintenance, type CloudflareEnv } from './server/cloudflare-api.ts';

interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

interface ScheduledControllerLike {
  scheduledTime: number;
  cron: string;
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

interface WorkerEnv extends CloudflareEnv {
  ASSETS: AssetsFetcher;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return onRequest({ request, env });
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(
    _controller: ScheduledControllerLike,
    env: WorkerEnv,
    ctx: ExecutionContextLike
  ): Promise<void> {
    ctx.waitUntil(runRetentionMaintenance(env));
  },
};
