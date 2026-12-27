import { appDb } from '#lib/server/app.ts';
import { loadFoodTrends } from '#lib/server/food-trends.ts';
import { ok } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** The Food trends page: the last seven days, the calendar's current month, weight, runs and what gets eaten. */
export const GET: RequestHandler = ({ locals }) => ok({ trends: loadFoodTrends(appDb(), locals.userId, new Date()) });
