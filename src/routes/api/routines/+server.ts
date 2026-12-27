import { isId } from '#lib/logger/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { answering, ok, readJson, refuse } from '#lib/server/http.ts';
import { createRoutineFromSession } from '#lib/server/routines.ts';
import type { RequestHandler } from './$types';

/** Saves a logged session as a routine. */
export const POST: RequestHandler = async ({ request, locals }) => {
	const body = await readJson(request);
	if (typeof body !== 'object' || body === null) return refuse(422, 'Give the routine a name.');
	const { sessionId, name } = body as Record<string, unknown>;
	if (!isId(sessionId)) return refuse(422, 'That session is no longer available.');
	if (typeof name !== 'string' || name.trim() === '' || name.length > 120) {
		return refuse(422, 'Give the routine a name.');
	}
	return answering(() =>
		ok({ id: createRoutineFromSession(appDb(), locals.userId, { sessionId, name }, new Date()) }, 201)
	);
};
