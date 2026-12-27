import { appDb } from '#lib/server/app.ts';
import { ok } from '#lib/server/http.ts';
import { listAllSessions } from '#lib/server/sessions.ts';
import type { RequestHandler } from './$types';

const PAGE = 40;

/** Every session, cardio and lifting, newest first, a page at a time. `before` is a start time in ms. */
export const GET: RequestHandler = ({ url, locals }) => {
	const before = Number(url.searchParams.get('before'));
	return ok({
		...listAllSessions(appDb(), locals.userId, {
			beforeMs: Number.isFinite(before) && before > 0 ? before : null,
			limit: PAGE
		})
	});
};
