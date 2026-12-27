import { parseBar } from '#lib/logger/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { setExerciseBar } from '#lib/server/exercises.ts';
import { answering, ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Sets the bar this exercise is loaded on, or clears it with `barKg: null`. */
export const PUT: RequestHandler = async ({ request, params, locals }) => {
	const parsed = parseBar(await readJson(request));
	if (!parsed.ok) return refuse(422, parsed.error);
	return answering(() => {
		setExerciseBar(appDb(), locals.userId, params.id, parsed.value.barKg, new Date());
		return ok();
	});
};
