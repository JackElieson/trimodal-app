import { appDb } from '#lib/server/app.ts';
import { ok, refuse } from '#lib/server/http.ts';
import { deleteRoutine } from '#lib/server/routines.ts';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = ({ params, locals }) =>
	deleteRoutine(appDb(), locals.userId, params.id, new Date())
		? ok()
		: refuse(404, 'This routine is no longer available.');
