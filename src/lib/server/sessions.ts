// Cardio sessions: reading them, listing them beside the lifting, and the two
// things an athlete does to one that was imported: say how hard it really
// was, or throw it away.

import { and, desc, eq, inArray, isNull, lt } from 'drizzle-orm';
import type { RpeSource, Sport, WorkoutSource } from '../core/enums.ts';
import { sessionLoad } from '../core/load/load-math.ts';
import type { Modality } from '../core/load/modality-regions.ts';
import type { AppDb } from './db/client.ts';
import { exercises, garminActivities, sessions, sets, strengthSessions } from './db/schema.ts';

/** One row of the all-sessions list, cardio or lifting. */
export interface SessionListItem {
	kind: 'cardio' | 'strength';
	id: string;
	startMs: number;
	durationMin: number;
	rpe: number;
	srpe: number;
	/** The sport, for cardio. */
	sport: Sport | null;
	distanceMeters: number | null;
	/** The lifts, for a lifting session, in the order first performed. */
	lifts: string[];
	/** Whether the effort is the app's estimate rather than the athlete's. */
	estimated: boolean;
	/** A lifting session known only from the watch: a length and an effort, no sets. */
	watchOnly: boolean;
}

/**
 * The athlete's live sessions of both kinds, newest first, older than
 * `beforeMs` when given. Asks for one more than `limit` so the caller can tell
 * whether there are more.
 */
export function listAllSessions(
	db: AppDb,
	userId: string,
	options: { beforeMs?: number | null; limit: number }
): { sessions: SessionListItem[]; more: boolean } {
	const { limit } = options;
	const before = options.beforeMs == null ? null : new Date(options.beforeMs);

	const cardio = db
		.select()
		.from(sessions)
		.where(
			and(
				eq(sessions.userId, userId),
				isNull(sessions.deletedAt),
				before ? lt(sessions.startTime, before) : undefined
			)
		)
		.orderBy(desc(sessions.startTime))
		.limit(limit + 1)
		.all();
	const lifting = db
		.select()
		.from(strengthSessions)
		.where(
			and(
				eq(strengthSessions.userId, userId),
				isNull(strengthSessions.deletedAt),
				before ? lt(strengthSessions.startTime, before) : undefined
			)
		)
		.orderBy(desc(strengthSessions.startTime))
		.limit(limit + 1)
		.all();

	const merged: SessionListItem[] = [
		...cardio.map(
			(s): SessionListItem => ({
				kind: 'cardio',
				id: s.id,
				startMs: s.startTime.getTime(),
				durationMin: s.durationMin,
				rpe: s.rpe,
				srpe: s.srpe,
				sport: s.sport,
				distanceMeters: s.distanceMeters,
				lifts: [],
				estimated: s.rpeEstimated,
				watchOnly: s.sport === 'strength' && s.source === 'garmin'
			})
		),
		...lifting.map(
			(s): SessionListItem => ({
				kind: 'strength',
				id: s.id,
				startMs: s.startTime.getTime(),
				durationMin: s.durationMin,
				rpe: s.rpe,
				srpe: s.srpe,
				sport: null,
				distanceMeters: null,
				lifts: [],
				estimated: false,
				watchOnly: false
			})
		)
	].sort((a, b) => b.startMs - a.startMs);
	const page = merged.slice(0, limit);

	const liftIds = page.filter((s) => s.kind === 'strength').map((s) => s.id);
	if (liftIds.length > 0) {
		const rows = db
			.select({ sessionId: sets.strengthSessionId, name: exercises.name })
			.from(sets)
			.innerJoin(exercises, eq(exercises.id, sets.exerciseId))
			.where(and(inArray(sets.strengthSessionId, liftIds), isNull(sets.deletedAt)))
			.orderBy(sets.strengthSessionId, sets.orderInSession)
			.all();
		const byId = new Map(page.map((s) => [s.id, s]));
		for (const row of rows) {
			const lifts = byId.get(row.sessionId)?.lifts;
			if (lifts && !lifts.includes(row.name)) lifts.push(row.name);
		}
	}
	return { sessions: page, more: merged.length > limit };
}

/** A cardio session with what the watch said about it, when it came from one. */
export interface CardioSessionDetail {
	id: string;
	sport: Sport;
	startMs: number;
	durationMin: number;
	distanceMeters: number | null;
	rpe: number;
	srpe: number;
	rpeEstimated: boolean;
	rpeSource: RpeSource;
	source: WorkoutSource;
	avgHeartRate: number | null;
	modality: Modality | null;
	notes: string | null;
	watch: {
		name: string | null;
		typeKey: string | null;
		/** What the watch's timer ran for, which is not always what the session counts as. */
		timerMin: number;
		maxHr: number | null;
		aerobicEffect: number | null;
		anaerobicEffect: number | null;
		trainingLoad: number | null;
		vo2max: number | null;
	} | null;
}

export function getCardioSession(db: AppDb, userId: string, id: string): CardioSessionDetail | null {
	const s = db
		.select()
		.from(sessions)
		.where(and(eq(sessions.id, id), eq(sessions.userId, userId), isNull(sessions.deletedAt)))
		.get();
	if (!s) return null;
	const activity = db
		.select()
		.from(garminActivities)
		.where(and(eq(garminActivities.userId, userId), eq(garminActivities.sessionId, id)))
		.get();
	return {
		id: s.id,
		sport: s.sport,
		startMs: s.startTime.getTime(),
		durationMin: s.durationMin,
		distanceMeters: s.distanceMeters,
		rpe: s.rpe,
		srpe: s.srpe,
		rpeEstimated: s.rpeEstimated,
		rpeSource: s.rpeSource,
		source: s.source,
		avgHeartRate: s.avgHeartRate ?? activity?.avgHr ?? null,
		modality: s.modality,
		notes: s.notes,
		watch: activity
			? {
					name: activity.name,
					typeKey: activity.typeKey,
					timerMin: Math.max(1, Math.round(activity.timerSec / 60)),
					maxHr: activity.maxHr,
					aerobicEffect: activity.aerobicEffect,
					anaerobicEffect: activity.anaerobicEffect,
					trainingLoad: activity.trainingLoad,
					vo2max: activity.vo2max
				}
			: null
	};
}

/**
 * The athlete's word on how hard a session was. From here on the number is
 * theirs: it is no longer marked estimated, and no later sync re-estimates it.
 */
export function setCardioEffort(db: AppDb, userId: string, id: string, rpe: number, now: Date): boolean {
	const s = db
		.select({ durationMin: sessions.durationMin })
		.from(sessions)
		.where(and(eq(sessions.id, id), eq(sessions.userId, userId), isNull(sessions.deletedAt)))
		.get();
	if (!s) return false;
	db.update(sessions)
		.set({
			rpe,
			srpe: sessionLoad(s.durationMin, rpe),
			rpeEstimated: false,
			rpeSource: 'athlete',
			updatedAt: now
		})
		.where(eq(sessions.id, id))
		.run();
	return true;
}

/**
 * The athlete's word on how long a session was, for one the app counted at
 * something other than what the watch ran for. The effort is left as it is.
 */
export function setSessionLength(db: AppDb, userId: string, id: string, minutes: number, now: Date): boolean {
	const s = db
		.select({ rpe: sessions.rpe })
		.from(sessions)
		.where(and(eq(sessions.id, id), eq(sessions.userId, userId), isNull(sessions.deletedAt)))
		.get();
	if (!s) return false;
	db.update(sessions)
		.set({ durationMin: minutes, srpe: sessionLoad(minutes, s.rpe), updatedAt: now })
		.where(eq(sessions.id, id))
		.run();
	return true;
}

/**
 * Tombstones a cardio session. The row stays, so an import that brought it in
 * does not bring it back.
 */
export function deleteCardioSession(db: AppDb, userId: string, id: string, now: Date): boolean {
	const result = db
		.update(sessions)
		.set({ deletedAt: now, updatedAt: now })
		.where(and(eq(sessions.id, id), eq(sessions.userId, userId), isNull(sessions.deletedAt)))
		.run();
	return result.changes > 0;
}
