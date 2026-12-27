import { appDb } from '#lib/server/app.ts';
import { GarminClient, GarminError } from '#lib/server/garmin/client.ts';
import { deleteGarminKey, looksLikeKey, readGarminKey, writeGarminKey } from '#lib/server/garmin/key.ts';
import { garminStatus } from '#lib/server/garmin/status.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

const fromEnvironment = 'The key is set in the server\'s environment and cannot be changed here.';

/**
 * Saves the athlete's Personal API key, after asking Garmin whether it works.
 * A key Garmin refuses is not kept. A key that could not be checked (Garmin
 * unreachable) IS kept, because Garmin shows a key only once.
 */
export const PUT: RequestHandler = async ({ request, locals }) => {
	if (readGarminKey()?.from === 'env') return refuse(409, fromEnvironment);
	const body = await readJson(request);
	const raw = typeof body === 'object' && body !== null ? (body as { key?: unknown }).key : undefined;
	const key = typeof raw === 'string' ? raw.trim() : '';
	if (!looksLikeKey(key)) {
		return refuse(422, 'That does not look like a key. Paste it exactly as Garmin showed it.');
	}

	let checked = true;
	try {
		await new GarminClient({ key: () => key, minIntervalMs: 0 }).verifyKey();
	} catch (e) {
		if (e instanceof GarminError && e.failure === 'keyRefused') return refuse(422, e.message);
		checked = false;
	}
	writeGarminKey(key);
	return ok({
		checked,
		garmin: garminStatus(appDb(), locals.userId, Date.now())
	});
};

/** Forgets the key. What has already been synced stays. */
export const DELETE: RequestHandler = ({ locals }) => {
	if (readGarminKey()?.from === 'env') return refuse(409, fromEnvironment);
	deleteGarminKey();
	return ok({ garmin: garminStatus(appDb(), locals.userId, Date.now()) });
};
