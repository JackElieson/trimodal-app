import { error } from '@sveltejs/kit';
import { appDb } from '#lib/server/app.ts';
import { loadLoggerContext } from '#lib/server/logger-context.ts';
import { getCardioSession } from '#lib/server/sessions.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const db = appDb();
	const session = getCardioSession(db, locals.userId, params.id);
	if (!session) error(404, 'This session is no longer available.');
	return { session, units: loadLoggerContext(db, locals.userId).units };
};
