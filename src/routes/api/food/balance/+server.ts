import { appDb } from '#lib/server/app.ts';
import { loadFoodBalance } from '#lib/server/food-balance.ts';
import { ok } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** The Balance view of Food: eaten against what the watch counted burned, by kind of day, and against the scale. */
export const GET: RequestHandler = ({ locals }) => ok({ balance: loadFoodBalance(appDb(), locals.userId, new Date()) });
