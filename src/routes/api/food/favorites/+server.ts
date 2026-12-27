import { readFavorite } from '#lib/core/food/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { addFavorite } from '#lib/server/food.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Stars a food. A food already starred under the same name is answered with the star it has. */
export const POST: RequestHandler = async ({ request, locals }) => {
	const read = readFavorite(await readJson(request));
	if (!read.ok) return refuse(422, read.message);
	return ok({ favorite: addFavorite(appDb(), locals.userId, read.value, new Date()) });
};
