import { appDb } from '#lib/server/app.ts';
import { syncIfStale } from '#lib/server/garmin/schedule.ts';
import { ok } from '#lib/server/http.ts';
import { loadSnapshot } from '#lib/server/logger-context.ts';
import type { RequestHandler } from './$types';

/**
 * Everything the phone keeps a copy of so it can open with no signal: what the
 * logger needs before the first set, and the latest sessions.
 */
export const GET: RequestHandler = ({ locals }) => {
	// Opening the app is a reason to look for new watch activities, in the
	// background and only when the last look is not recent.
	syncIfStale();
	return ok({ ...loadSnapshot(appDb(), locals.userId, Date.now()) });
};
