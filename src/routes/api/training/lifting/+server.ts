import { appDb } from '#lib/server/app.ts';
import { ok, refuse } from '#lib/server/http.ts';
import { loadLiftingPage } from '#lib/server/trends.ts';
import type { RequestHandler } from './$types';

/** Lifting by week, by muscle and by lift. */
export const GET: RequestHandler = ({ locals }) => {
	const page = loadLiftingPage(appDb(), locals.userId, Date.now());
	return page ? ok({ page }) : refuse(404, 'No such athlete.');
};
