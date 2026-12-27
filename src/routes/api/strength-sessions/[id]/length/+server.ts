import { LIMITS } from '#lib/logger/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import { confirmLiftLength } from '#lib/server/lift-lengths.ts';
import type { RequestHandler } from './$types';

/**
 * The athlete's word on how long a session was. `{ minutes: null }` means
 * "what was logged is right"; a number replaces it. Either way the length is
 * theirs from then on and is never changed by the watch or an estimate.
 */
export const PUT: RequestHandler = async ({ request, params, locals }) => {
	const body = await readJson(request);
	const minutes = typeof body === 'object' && body !== null ? (body as { minutes?: unknown }).minutes : undefined;
	if (
		minutes !== null &&
		!(typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= 1 && minutes <= LIMITS.maxDurationMin)
	) {
		return refuse(422, `Duration must be 1 to ${LIMITS.maxDurationMin} minutes.`);
	}
	return confirmLiftLength(appDb(), locals.userId, params.id, minutes, new Date())
		? ok()
		: refuse(404, 'This session is no longer available.');
};
