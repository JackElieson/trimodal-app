// Lifting sessions the watch recorded and nobody logged: each becomes a session
// of its own, counted as `core/strength/watch-lift` says, for as long as no
// logged session claims the activity.
//
// It is a `sessions` row (sport `strength`, modality `quickLog`), which is the
// model's own place for a lifting session with no set detail: whole-body load
// and a thin spread over the muscles. The row is derived from the activity, so
// this pass makes it and takes it away again:
//
//   activity unpaired, no row        -> a row is made
//   activity paired with logged sets -> its row is removed; the sets are the session
//   row deleted by the athlete       -> stays deleted (the tombstone is kept)
//   row rated or re-lengthened       -> left exactly as the athlete set it
//
// Idempotent, and run with `settleLiftLengths`, after it.

import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { STRENGTH_TYPE_KEY } from '../core/garmin/activity-types.ts';
import { sessionLoad } from '../core/load/load-math.ts';
import { typicalLiftMinutes, usualLiftRating, watchLiftVerdict } from '../core/strength/watch-lift.ts';
import type { AppDb } from './db/client.ts';
import { garminActivities, sessions, strengthSessions } from './db/schema.ts';

export interface WatchLiftChanges {
	added: number;
	withdrawn: number;
}

export function settleWatchLifts(db: AppDb, userId: string, now: Date): WatchLiftChanges {
	const activities = db
		.select()
		.from(garminActivities)
		.where(
			and(
				eq(garminActivities.userId, userId),
				eq(garminActivities.typeKey, STRENGTH_TYPE_KEY),
				inArray(garminActivities.disposition, ['paired', 'unpaired'])
			)
		)
		.all();
	const changes: WatchLiftChanges = { added: 0, withdrawn: 0 };
	if (activities.length === 0) return changes;

	const strength = db
		.select()
		.from(sessions)
		.where(and(eq(sessions.userId, userId), eq(sessions.sport, 'strength')))
		.all();
	// Deleted ones too: a session the athlete threw away is not made again.
	const made = new Map(
		strength.flatMap((s) => (s.source === 'garmin' && s.externalId !== null ? [[s.externalId, s] as const] : []))
	);
	// A lifting session typed in some other way already stands for its minutes.
	const loggedElsewhere = strength
		.filter((s) => s.source !== 'garmin' && s.deletedAt === null)
		.map((s) => ({ startMs: s.startTime.getTime(), endMs: s.startTime.getTime() + s.durationMin * 60_000 }));

	// The athlete's own ratings: logged sessions, and watch-only ones they rated.
	const ownRatings = [
		...db
			.select({ rpe: strengthSessions.rpe })
			.from(strengthSessions)
			.where(and(eq(strengthSessions.userId, userId), isNull(strengthSessions.deletedAt)))
			.all()
			.map((s) => s.rpe),
		...strength.filter((s) => s.deletedAt === null && !s.rpeEstimated).map((s) => s.rpe)
	];
	const usualRating = usualLiftRating(ownRatings);
	const typicalMinutes = typicalLiftMinutes(activities.map((a) => a.timerSec));

	db.transaction((tx) => {
		const link = (activityId: string, sessionId: string | null) =>
			tx
				.update(garminActivities)
				.set({ sessionId, updatedAt: now })
				.where(and(eq(garminActivities.userId, userId), eq(garminActivities.activityId, activityId)))
				.run();
		for (const a of activities) {
			const row = made.get(a.activityId);
			if (a.disposition === 'paired') {
				if (row && row.deletedAt === null) {
					tx.delete(sessions).where(eq(sessions.id, row.id)).run();
					changes.withdrawn++;
				}
				if (a.sessionId !== null) link(a.activityId, null);
				continue;
			}
			if (row) {
				const live = row.deletedAt === null ? row.id : null;
				if (a.sessionId !== live) link(a.activityId, live);
				continue;
			}
			const verdict = watchLiftVerdict({ timerSec: a.timerSec, typicalMinutes, usualRating });
			if (!verdict.counted) continue;
			const startMs = a.startTime.getTime();
			const endMs = startMs + a.elapsedSec * 1000;
			if (loggedElsewhere.some((s) => startMs < s.endMs && s.startMs < endMs)) continue;

			const id = randomUUID();
			tx.insert(sessions)
				.values({
					id,
					userId,
					sport: 'strength',
					startTime: a.startTime,
					durationMin: verdict.durationMin,
					rpe: verdict.rpe,
					srpe: sessionLoad(verdict.durationMin, verdict.rpe),
					sessionType: 'strength',
					source: 'garmin',
					externalId: a.activityId,
					avgHeartRate: a.avgHr,
					rpeEstimated: true,
					rpeSource: verdict.rpeSource,
					modality: 'quickLog',
					createdAt: now,
					updatedAt: now
				})
				.run();
			link(a.activityId, id);
			changes.added++;
		}
	});
	return changes;
}
