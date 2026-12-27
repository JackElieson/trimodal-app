import { parseStrengthSession } from '#lib/logger/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { answering, ok, readJson, refuse } from '#lib/server/http.ts';
import { deleteStrengthSession, updateStrengthSession } from '#lib/server/strength.ts';
import type { RequestHandler } from './$types';

/** Rewrites a saved session: header and full set list. */
export const PUT: RequestHandler = async ({ request, params, locals }) => {
	const now = new Date();
	const body = await readJson(request);
	const parsed = parseStrengthSession(
		typeof body === 'object' && body !== null ? { ...body, id: params.id } : body,
		now.getTime()
	);
	if (!parsed.ok) return refuse(422, parsed.error);
	return answering(() =>
		updateStrengthSession(appDb(), locals.userId, parsed.value, now) === 'updated'
			? ok()
			: refuse(404, 'This session is no longer available.')
	);
};

export const DELETE: RequestHandler = ({ params, locals }) =>
	deleteStrengthSession(appDb(), locals.userId, params.id, new Date())
		? ok()
		: refuse(404, 'This session is no longer available.');
