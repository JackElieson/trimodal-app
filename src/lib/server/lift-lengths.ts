// Settling how long each lifting session is counted as: pairing sessions with
// the watch's Strength activities and applying `core/strength/session-length`.
//
// One idempotent pass over the athlete's whole lifting history. It is cheap (a
// few hundred rows at most), so it simply runs whenever its inputs may have
// changed: after a Garmin sync, after a session is saved, edited or deleted,
// and when the server starts.

import { and, eq, isNull } from 'drizzle-orm';
import { sessionLoad } from '../core/load/load-math.ts';
import { isWorkingSet } from '../core/strength/lift-history.ts';
import {
	accountedLength,
	pairLifts,
	shareWatchMinutes,
	type LoggedLift,
	type WatchLift
} from '../core/strength/session-length.ts';
import { STRENGTH_TYPE_KEY } from '../core/garmin/activity-types.ts';
import type { AppDb } from './db/client.ts';
import { garminActivities, sets, strengthSessions } from './db/schema.ts';
import { settleWatchLifts } from './watch-lifts.ts';

export { STRENGTH_TYPE_KEY };

/**
 * Applies the length rules, then settles which watch activities stand as
 * sessions of their own (`watch-lifts.ts`), which depends on the pairing done
 * here. Returns how many logged sessions' counted length changed.
 */
export function settleLiftLengths(db: AppDb, userId: string, now: Date): number {
	const changed = pairAndMeasure(db, userId, now);
	settleWatchLifts(db, userId, now);
	return changed;
}

function pairAndMeasure(db: AppDb, userId: string, now: Date): number {
	const rows = db
		.select()
		.from(strengthSessions)
		.where(and(eq(strengthSessions.userId, userId), isNull(strengthSessions.deletedAt)))
		.all();

	const counts = new Map<string, { sets: number; working: number }>();
	for (const s of db
		.select({ sessionId: sets.strengthSessionId, type: sets.setType })
		.from(sets)
		.where(and(eq(sets.userId, userId), isNull(sets.deletedAt)))
		.all()) {
		const c = counts.get(s.sessionId) ?? { sets: 0, working: 0 };
		c.sets++;
		if (isWorkingSet(s.type)) c.working++;
		counts.set(s.sessionId, c);
	}

	const logged: LoggedLift[] = rows.map((r) => {
		const typed = r.durationSource === 'athlete';
		return {
			id: r.id,
			startMs: r.startTime.getTime(),
			loggedMin: typed ? r.durationMin : (r.loggedDurationMin ?? r.durationMin),
			// `watch` and `estimate` are this pass's own earlier verdicts, not evidence.
			source: typed ? 'athlete' : 'clock',
			sets: counts.get(r.id)?.sets ?? 0,
			workingSets: counts.get(r.id)?.working ?? 0
		};
	});

	const activities = db
		.select({
			activityId: garminActivities.activityId,
			startTime: garminActivities.startTime,
			timerSec: garminActivities.timerSec,
			elapsedSec: garminActivities.elapsedSec,
			disposition: garminActivities.disposition
		})
		.from(garminActivities)
		.where(and(eq(garminActivities.userId, userId), eq(garminActivities.typeKey, STRENGTH_TYPE_KEY)))
		.all();
	const watch: WatchLift[] = activities.map((a) => ({
		activityId: a.activityId,
		startMs: a.startTime.getTime(),
		timerSec: a.timerSec,
		elapsedSec: a.elapsedSec
	}));

	const pairs = pairLifts(logged, watch);
	const byActivity = new Map<string, LoggedLift[]>();
	for (const session of logged) {
		const activityId = pairs.get(session.id);
		if (!activityId) continue;
		byActivity.set(activityId, [...(byActivity.get(activityId) ?? []), session]);
	}
	const shares = new Map<string, number>();
	for (const a of watch) {
		const group = byActivity.get(a.activityId);
		if (!group) continue;
		for (const [id, minutes] of shareWatchMinutes(a.timerSec, group)) shares.set(id, minutes);
	}

	let changed = 0;
	db.transaction((tx) => {
		for (const [i, row] of rows.entries()) {
			const session = logged[i];
			const verdict = accountedLength({ session, watchMin: shares.get(session.id) ?? null });
			const activityId = pairs.get(session.id) ?? null;
			const keptLogged =
				verdict.source === 'watch' || verdict.source === 'estimate' ? session.loggedMin : null;
			if (
				verdict.durationMin === row.durationMin &&
				verdict.source === row.durationSource &&
				activityId === row.garminActivityId &&
				keptLogged === row.loggedDurationMin
			) {
				continue;
			}
			if (verdict.durationMin !== row.durationMin) changed++;
			tx.update(strengthSessions)
				.set({
					durationMin: verdict.durationMin,
					durationSource: verdict.source,
					loggedDurationMin: keptLogged,
					garminActivityId: activityId,
					srpe: sessionLoad(verdict.durationMin, row.rpe),
					updatedAt: now
				})
				.where(eq(strengthSessions.id, row.id))
				.run();
		}
		for (const a of activities) {
			const disposition = byActivity.has(a.activityId) ? 'paired' : 'unpaired';
			if (a.disposition === disposition) continue;
			tx.update(garminActivities)
				.set({ disposition, updatedAt: now })
				.where(
					and(eq(garminActivities.userId, userId), eq(garminActivities.activityId, a.activityId))
				)
				.run();
		}
	});
	return changed;
}

/**
 * The athlete's answer to a length the app changed: "it really was that long"
 * (`minutes` omitted: what the logger saved stands) or "it was this long".
 * Either way the length becomes theirs and is never touched again.
 */
export function confirmLiftLength(
	db: AppDb,
	userId: string,
	sessionId: string,
	minutes: number | null,
	now: Date
): boolean {
	const row = db
		.select()
		.from(strengthSessions)
		.where(
			and(
				eq(strengthSessions.id, sessionId),
				eq(strengthSessions.userId, userId),
				isNull(strengthSessions.deletedAt)
			)
		)
		.get();
	if (!row) return false;
	const durationMin = minutes ?? row.loggedDurationMin ?? row.durationMin;
	db.update(strengthSessions)
		.set({
			durationMin,
			durationSource: 'athlete',
			loggedDurationMin: null,
			srpe: sessionLoad(durationMin, row.rpe),
			updatedAt: now
		})
		.where(eq(strengthSessions.id, sessionId))
		.run();
	return true;
}
