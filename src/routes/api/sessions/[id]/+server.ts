import { appDb } from '#lib/server/app.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import { deleteCardioSession, setCardioEffort, setSessionLength } from '#lib/server/sessions.ts';
import type { RequestHandler } from './$types';

const gone = () => refuse(404, 'This session is no longer available.');

const MAX_MINUTES = 600;

/**
 * The athlete's own word on a session: `{ rpe }` for how hard it was, or
 * `{ durationMin }` for how long.
 */
export const PUT: RequestHandler = async ({ request, params, locals }) => {
	const body = await readJson(request);
	const given = typeof body === 'object' && body !== null ? (body as { rpe?: unknown; durationMin?: unknown }) : {};
	const whole = (v: unknown, max: number): v is number =>
		typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max;

	if (given.durationMin !== undefined) {
		if (!whole(given.durationMin, MAX_MINUTES)) return refuse(422, `Length must be 1 to ${MAX_MINUTES} minutes.`);
		return setSessionLength(appDb(), locals.userId, params.id, given.durationMin, new Date()) ? ok() : gone();
	}
	if (!whole(given.rpe, 10)) return refuse(422, 'RPE must be 1 to 10.');
	return setCardioEffort(appDb(), locals.userId, params.id, given.rpe, new Date()) ? ok() : gone();
};

export const DELETE: RequestHandler = ({ params, locals }) =>
	deleteCardioSession(appDb(), locals.userId, params.id, new Date()) ? ok() : gone();
