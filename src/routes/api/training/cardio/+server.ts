import { SPORTS, type Sport } from '#lib/core/enums.ts';
import { appDb } from '#lib/server/app.ts';
import { ok, refuse } from '#lib/server/http.ts';
import { loadCardioPage } from '#lib/server/trends.ts';
import type { RequestHandler } from './$types';

/** One sport's weeks, VO2 max and latest sessions. `sport` defaults to running. */
export const GET: RequestHandler = ({ url, locals }) => {
	const asked = url.searchParams.get('sport') ?? 'run';
	if (!(SPORTS as readonly string[]).includes(asked) || asked === 'strength') {
		return refuse(400, 'No such sport.');
	}
	const page = loadCardioPage(appDb(), locals.userId, Date.now(), asked as Sport);
	return page ? ok({ page }) : refuse(404, 'No such athlete.');
};
