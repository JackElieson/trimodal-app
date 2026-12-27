import { readDrink } from '#lib/core/food/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { addWater, setWaterTotal } from '#lib/server/food.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** A drink added to a day, or (`total: true`) the day's water set to an amount. */
export const POST: RequestHandler = async ({ request, locals }) => {
	const read = readDrink(await readJson(request));
	if (!read.ok) return refuse(422, read.message);
	const drink = read.value;
	if (drink.total) setWaterTotal(appDb(), locals.userId, drink, new Date());
	else addWater(appDb(), locals.userId, drink, new Date());
	return ok();
};
