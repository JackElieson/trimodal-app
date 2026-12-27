import { appDb } from '#lib/server/app.ts';
import { ok, refuse } from '#lib/server/http.ts';
import { loadLiftPage } from '#lib/server/trends.ts';
import type { RequestHandler } from './$types';

/** One lift's records and history. */
export const GET: RequestHandler = ({ params, locals }) => {
	const lift = loadLiftPage(appDb(), locals.userId, params.id);
	return lift ? ok({ lift }) : refuse(404, 'You have not logged that lift.');
};
