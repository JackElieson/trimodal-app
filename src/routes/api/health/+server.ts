import { ok } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * For the container's health check. Reaching this at all means the server is
 * up and its database opened and named an athlete (the hook answers 500
 * otherwise). It starts nothing: the snapshot route treats a request as the
 * app being opened and looks for new watch activities, which a check running
 * every half minute must never do.
 */
export const GET: RequestHandler = () => ok();
