import { readMeal } from '#lib/core/food/meal.ts';
import { aiStatus } from '#lib/server/ai/settings.ts';
import { appDb } from '#lib/server/app.ts';
import { deleteMealAndPhoto, photoOf } from '#lib/server/food-photos.ts';
import { dayTotals, listFavorites, loadMeal, loadPlan, preferencesOf, todayFor, updateMeal } from '#lib/server/food.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import { lookupStatus } from '#lib/server/lookup/settings.ts';
import type { RequestHandler } from './$types';

const gone = () => refuse(404, 'That meal is no longer available.');

/** A meal, with what its page shows beside it: the day's protein, the target it counts towards, and what is starred. */
export const GET: RequestHandler = ({ params, locals }) => {
	const db = appDb();
	const meal = loadMeal(db, locals.userId, params.id);
	if (!meal) return gone();
	return ok({
		meal,
		// The file name of the athlete's photo of it, when one is kept.
		photo: photoOf(db, locals.userId, meal.id),
		units: preferencesOf(db, locals.userId).units,
		dayProtein: dayTotals(db, locals.userId, meal.day, meal.day).get(meal.day)?.protein ?? 0,
		proteinTarget: loadPlan(db, locals.userId).targets.protein,
		today: todayFor(db, locals.userId, new Date()),
		favorites: listFavorites(db, locals.userId).map(({ id, name }) => ({ id, name })),
		lookup: lookupStatus().configured,
		// Whether an ingredient can be read from a photo or a description: a model has been set.
		ai: aiStatus().configured
	});
};

export const PUT: RequestHandler = async ({ request, params, locals }) => {
	const body = await readJson(request);
	const read = readMeal(typeof body === 'object' && body !== null ? { ...body, id: params.id } : body);
	if (!read.ok) return refuse(422, read.message);
	return updateMeal(appDb(), locals.userId, read.value, new Date()) ? ok() : gone();
};

export const DELETE: RequestHandler = ({ params, locals }) =>
	deleteMealAndPhoto(appDb(), locals.userId, params.id, new Date()) ? ok() : gone();
