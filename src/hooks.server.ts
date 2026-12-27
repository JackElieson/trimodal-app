import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { appDb, resolveUserId, SetupError } from '#lib/server/app.ts';
import { startGarminSchedule } from '#lib/server/garmin/schedule.ts';
import { settleLiftLengths } from '#lib/server/lift-lengths.ts';

// Open the database when the server starts, not on the first request, so a
// bad path or a failed migration stops the container instead of the first
// workout.
export const init: ServerInit = () => {
	if (building) return;
	const db = appDb();
	try {
		// Sessions imported before the length rules existed are settled once here;
		// after that this finds nothing to change.
		settleLiftLengths(db, resolveUserId(db), new Date());
	} catch (e) {
		// Which athlete this server is for is reported per request, not here.
		if (!(e instanceof SetupError)) throw e;
	}
	startGarminSchedule();
};

export const handle: Handle = async ({ event, resolve }) => {
	if (building) {
		event.locals.userId = '';
		return resolve(event);
	}
	try {
		event.locals.userId = resolveUserId(appDb());
	} catch (e) {
		if (e instanceof SetupError) return new Response(e.message, { status: 500 });
		throw e;
	}
	return resolve(event);
};
