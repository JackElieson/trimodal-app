import { isIsoDay } from '#lib/core/days.ts';
import { aiStatus } from '#lib/server/ai/settings.ts';
import { appDb } from '#lib/server/app.ts';
import { readingOfDay } from '#lib/server/food-days.ts';
import { photosOfDay } from '#lib/server/food-photos.ts';
import { loadFoodDay, loadShortcuts, preferencesOf, todayFor } from '#lib/server/food.ts';
import { ok, refuse } from '#lib/server/http.ts';
import { lookupStatus } from '#lib/server/lookup/settings.ts';
import type { RequestHandler } from './$types';

/** One day of the Food section: what was eaten and drunk, against the targets, and what can be logged again. */
export const GET: RequestHandler = ({ url, locals }) => {
	const db = appDb();
	const today = todayFor(db, locals.userId, new Date());
	const asked = url.searchParams.get('day');
	if (asked !== null && !isIsoDay(asked)) return refuse(400, 'That is not a day.');
	const day = loadFoodDay(db, locals.userId, asked ?? today);
	return ok({
		today,
		...preferencesOf(db, locals.userId),
		day,
		// Whether the day is read as holding all that was eaten, and why. Null when it has no food.
		logged: readingOfDay(db, locals.userId, { day: day.day, totals: day.totals, today, target: day.plan.targets.calories }),
		// The file names of the photos kept with this day's meals, by meal id.
		photos: photosOfDay(db, locals.userId, asked ?? today),
		...loadShortcuts(db, locals.userId),
		// Whether foods can be searched for and scanned: a lookup server has been set.
		lookup: lookupStatus().configured,
		// Whether a meal can be read from a photo or a description: a model has been set.
		ai: aiStatus().configured
	});
};
