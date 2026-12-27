import { isIsoMonth } from '#lib/core/days.ts';
import { appDb } from '#lib/server/app.ts';
import { loadCalendarMonth } from '#lib/server/food-trends.ts';
import { ok, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** One month of the calendar (`?month=YYYY-MM`): a mark for each day with food logged. */
export const GET: RequestHandler = ({ url, locals }) => {
	const month = url.searchParams.get('month');
	if (!isIsoMonth(month)) return refuse(400, 'That is not a month.');
	return ok({ month: loadCalendarMonth(appDb(), locals.userId, month, new Date()) });
};
