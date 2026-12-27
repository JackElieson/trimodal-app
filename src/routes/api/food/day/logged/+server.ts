import { readLogged } from '#lib/core/food/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { sayLogged } from '#lib/server/food-days.ts';
import { dayTotals, todayFor } from '#lib/server/food.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * What the athlete says about a day of the log: that it holds everything
 * eaten (`whole`), or only some of it (`part`). Null takes that back, and the
 * day is read by the rule again.
 */
export const PUT: RequestHandler = async ({ request, locals }) => {
	const read = readLogged(await readJson(request));
	if (!read.ok) return refuse(422, read.message);
	const { day, logged } = read.value;
	const db = appDb();
	const now = new Date();
	if (day > todayFor(db, locals.userId, now)) return refuse(422, 'That day has not come yet.');
	// Taking back is always allowed; saying something needs a day with food to say it of.
	if (logged !== null && !((dayTotals(db, locals.userId, day, day).get(day)?.meals ?? 0) > 0)) {
		return refuse(409, 'No food is logged for that day.');
	}
	sayLogged(db, locals.userId, day, logged, now);
	return ok();
};
