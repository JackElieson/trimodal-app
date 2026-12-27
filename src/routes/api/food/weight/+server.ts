import { isIsoDay } from '#lib/core/days.ts';
import { readWeighIn } from '#lib/core/food/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { clearWeight, setWeight } from '#lib/server/food.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** The weight typed for a day. Typing again for the same day replaces it. */
export const PUT: RequestHandler = async ({ request, locals }) => {
	const read = readWeighIn(await readJson(request));
	if (!read.ok) return refuse(422, read.message);
	setWeight(appDb(), locals.userId, read.value.day, read.value.weightKg, read.value.measuredAtMs, new Date());
	return ok();
};

/** Removes the weight typed for `?day=`. A reading from a device is not removed here. */
export const DELETE: RequestHandler = ({ url, locals }) => {
	const day = url.searchParams.get('day');
	if (!isIsoDay(day)) return refuse(400, 'That is not a day.');
	return clearWeight(appDb(), locals.userId, day) ? ok() : refuse(404, 'There is no typed weight for that day.');
};
