import { readPlan } from '#lib/core/food/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { lastWeightBy, loadPlan, preferencesOf, savePlan, todayFor } from '#lib/server/food.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** The daily targets and what they were worked out from, with the latest weigh-in to start the form on. */
export const GET: RequestHandler = ({ locals }) => {
	const db = appDb();
	const today = todayFor(db, locals.userId, new Date());
	return ok({
		today,
		units: preferencesOf(db, locals.userId).units,
		plan: loadPlan(db, locals.userId),
		lastWeight: lastWeightBy(db, locals.userId, today)
	});
};

export const PUT: RequestHandler = async ({ request, locals }) => {
	const db = appDb();
	const read = readPlan(await readJson(request), todayFor(db, locals.userId, new Date()));
	if (!read.ok) return refuse(422, read.message);
	savePlan(db, locals.userId, read.value, new Date());
	return ok();
};
