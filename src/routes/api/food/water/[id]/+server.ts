import { appDb } from '#lib/server/app.ts';
import { deleteWater } from '#lib/server/food.ts';
import { ok, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = ({ params, locals }) =>
	deleteWater(appDb(), locals.userId, params.id, new Date()) ? ok() : refuse(404, 'That drink is no longer there.');
