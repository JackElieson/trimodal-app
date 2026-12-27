import { dayOfInstant, isoOfDay } from '#lib/core/days.ts';
import { appDb } from '#lib/server/app.ts';
import { users } from '#lib/server/db/schema.ts';
import { readGarminKey } from '#lib/server/garmin/key.ts';
import { manualSyncRefusal, startSync } from '#lib/server/garmin/schedule.ts';
import { garminStatus } from '#lib/server/garmin/status.ts';
import { EVERYTHING_FROM, syncState } from '#lib/server/garmin/sync.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import { eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';

/** How far back a sync may be asked to reach, in days; `all` is everything Garmin has. */
const DEPTHS: Record<string, number | null> = { '90': 90, '365': 365, all: null };

/**
 * Starts a sync in the background and answers at once; the page asks
 * `GET /api/garmin` how it went. `depth` is needed the first time, and later
 * only to reach further back.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!readGarminKey()) return refuse(409, 'Save a Garmin key first.');
	const db = appDb();
	const refusal = manualSyncRefusal();
	if (refusal) return refuse(429, refusal);

	const body = await readJson(request);
	const depth = typeof body === 'object' && body !== null ? (body as { depth?: unknown }).depth : undefined;
	let backfillFrom: string | null = null;
	if (depth !== undefined) {
		if (typeof depth !== 'string' || !(depth in DEPTHS)) return refuse(422, 'Unknown history length.');
		const days = DEPTHS[depth];
		const user = db.select().from(users).where(eq(users.id, locals.userId)).get()!;
		backfillFrom =
			days === null ? EVERYTHING_FROM : isoOfDay(dayOfInstant(Date.now(), user.timeZone) - days);
	} else if (syncState(db, locals.userId).backfillFrom === null) {
		return refuse(422, 'Choose how far back to go.');
	}

	void startSync({ backfillFrom });
	return ok({ garmin: garminStatus(db, locals.userId, Date.now()) }, 202);
};
