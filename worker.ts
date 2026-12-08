/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Cloudflare Workers Entrypoint (Workers + Static Assets)
 * Routes `/api/*` requests directly to the D1 API handler before static assets,
 * and serves `./dist` + SPA fallback via `env.ASSETS` for all other routes.
 */

import { onRequest, type CloudflareEnv } from './server/cloudflare-api.ts';

interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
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
};
