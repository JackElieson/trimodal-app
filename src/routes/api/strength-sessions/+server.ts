import { parseStrengthSession } from '#lib/logger/wire.ts';
import { appDb } from '#lib/server/app.ts';
import { answering, ok, readJson, refuse } from '#lib/server/http.ts';
import { createStrengthSession } from '#lib/server/strength.ts';
import type { RequestHandler } from './$types';

/**
 * Logs a finished session. Safe to send twice: the second arrival of the same
 * id answers as the first did and changes nothing.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const now = new Date();
	const parsed = parseStrengthSession(await readJson(request), now.getTime());
	if (!parsed.ok) return refuse(422, parsed.error);
	return answering(() => {
		const status = createStrengthSession(appDb(), locals.userId, parsed.value, now);
		return ok({ status }, status === 'created' ? 201 : 200);
	});
};
