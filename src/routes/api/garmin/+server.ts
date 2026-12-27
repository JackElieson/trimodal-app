import { appDb } from '#lib/server/app.ts';
import { garminStatus } from '#lib/server/garmin/status.ts';
import { ok } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Where the Garmin sync stands. Never includes the key. */
export const GET: RequestHandler = ({ locals }) =>
	ok({ garmin: garminStatus(appDb(), locals.userId, Date.now()) });
