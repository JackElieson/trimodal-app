// Reading one athlete's rows out of the database in the shape the pipeline
// wants. This is the only place the "live rows only" rule is applied, so every
// derived number agrees about what counts.

import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { dayFromIso } from '../core/days.ts';
import { derive, type AthleteLog, type Derived } from '../core/pipeline.ts';
import type { AppDb } from './db/client.ts';
import {
	exercises,
	profiles,
	sessions,
	sets,
	strengthSessions,
	users,
	wellnessEntries
} from './db/schema.ts';

/** The athlete's log, or null when there is no such athlete. */
export function loadAthleteLog(db: AppDb, userId: string): AthleteLog | null {
	const user = db.select().from(users).where(eq(users.id, userId)).get();
	if (!user) return null;

	const profile = db.select().from(profiles).where(eq(profiles.userId, userId)).get();

	const cardio = db
		.select({
			sport: sessions.sport,
			startTime: sessions.startTime,
			srpe: sessions.srpe,
			modality: sessions.modality
		})
		.from(sessions)
		.where(and(eq(sessions.userId, userId), isNull(sessions.deletedAt)))
		.orderBy(desc(sessions.startTime))
		.all();

	const strength = db
		.select({
			id: strengthSessions.id,
			startTime: strengthSessions.startTime,
			srpe: strengthSessions.srpe,
			focus: strengthSessions.focus
		})
		.from(strengthSessions)
		.where(and(eq(strengthSessions.userId, userId), isNull(strengthSessions.deletedAt)))
		.orderBy(desc(strengthSessions.startTime))
		.all();

	const liveSets = db
		.select({
			strengthSessionId: sets.strengthSessionId,
			exerciseId: sets.exerciseId,
			reps: sets.reps,
			weight: sets.weight,
			rpe: sets.rpe,
			setType: sets.setType
		})
		.from(sets)
		.where(and(eq(sets.userId, userId), isNull(sets.deletedAt)))
		.orderBy(sets.strengthSessionId, sets.orderInSession)
		.all();

	// Built-ins plus the athlete's own, RETIRED ONES INCLUDED: a deleted custom
	// exercise must not rename a past session or move its load.
	const resolvable = db
		.select({
			id: exercises.id,
			region: exercises.region,
			loadingType: exercises.loadingType,
			category: exercises.category
		})
		.from(exercises)
		.where(or(isNull(exercises.customByUserId), eq(exercises.customByUserId, userId)))
		.all();

	const wellness = db
		.select()
		.from(wellnessEntries)
		.where(eq(wellnessEntries.userId, userId))
		.orderBy(desc(wellnessEntries.day))
		.limit(1)
		.get();

	return {
		timeZone: user.timeZone,
		sessions: cardio.map((s) => ({
			sport: s.sport,
			startMs: s.startTime.getTime(),
			srpe: s.srpe,
			modality: s.modality
		})),
		strengthSessions: strength.map((s) => ({
			id: s.id,
			startMs: s.startTime.getTime(),
			srpe: s.srpe,
			focus: s.focus
		})),
		sets: liveSets,
		exercises: resolvable,
		profile: profile ?? null,
		latestWellness: wellness ? { ...wellness, day: dayFromIso(wellness.day) } : null
	};
}

/** Everything derived for one athlete as of `nowMs`, or null when there is no such athlete. */
export function deriveForAthlete(db: AppDb, userId: string, nowMs: number): Derived | null {
	const log = loadAthleteLog(db, userId);
	return log ? derive(log, nowMs) : null;
}
