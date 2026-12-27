import { readMeal } from '#lib/core/food/meal.ts';
import { appDb } from '#lib/server/app.ts';
import { createMeal } from '#lib/server/food.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Logs a meal. Its id was minted on the phone, so the same meal arriving twice is stored once. */
export const POST: RequestHandler = async ({ request, locals }) => {
	const read = readMeal(await readJson(request));
	if (!read.ok) return refuse(422, read.message);
	const outcome = createMeal(appDb(), locals.userId, read.value, new Date());
	return ok({ id: read.value.id, outcome }, outcome === 'created' ? 201 : 200);
};
