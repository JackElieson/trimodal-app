import { parseExercise } from '#lib/logger/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { createExercise } from '#lib/server/exercises.ts';
import { answering, ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * Adds one of the athlete's own exercises. A name that is already taken is
 * answered with 409 and the id of the lift that has it, so the caller can use
 * that one instead.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const parsed = parseExercise(await readJson(request));
	if (!parsed.ok) return refuse(422, parsed.error);
	return answering(() => {
		const result = createExercise(appDb(), locals.userId, parsed.value, new Date());
		if (result.status === 'duplicate') {
			return refuse(409, `You already have a lift called “${result.existingName}”.`, {
				existingId: result.existingId
			});
		}
		return ok({ status: result.status }, result.status === 'created' ? 201 : 200);
	});
};
