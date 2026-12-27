// Builds what the logger needs before the first set: see `logger/context.ts`.
// Everything here is derived from the log on demand and never stored.

import { loadToday } from './today.ts';
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import {
	forExercise,
	lastPerformedByExercise,
	records,
	type HistorySet
} from '../core/strength/lift-history.ts';
import type { LoggerContext, Snapshot } from '../logger/context.ts';
import type { AppDb } from './db/client.ts';
import { exerciseBars, exercises, profiles, sets, strengthSessions } from './db/schema.ts';
import { listRoutines } from './routines.ts';
import { listStrengthSessions, resolveExercises } from './strength.ts';

/** One athlete's live sets as history rows, with each live session's start. */
export function loadLiftHistory(
	db: AppDb,
	userId: string
): { sets: HistorySet[]; sessionStarts: Map<string, number> } {
	const sessionStarts = new Map(
		db
			.select({ id: strengthSessions.id, startTime: strengthSessions.startTime })
			.from(strengthSessions)
			.where(and(eq(strengthSessions.userId, userId), isNull(strengthSessions.deletedAt)))
			.all()
			.map((s) => [s.id, s.startTime.getTime()] as const)
	);
	const rows = db
		.select({
			sessionId: sets.strengthSessionId,
			exerciseId: sets.exerciseId,
			order: sets.orderInSession,
			reps: sets.reps,
			weightKg: sets.weight,
			rpe: sets.rpe,
			type: sets.setType
		})
		.from(sets)
		.where(and(eq(sets.userId, userId), isNull(sets.deletedAt)))
		.all();
	return { sets: rows, sessionStarts };
}

export function loadLoggerContext(db: AppDb, userId: string): LoggerContext {
	const profile = db.select().from(profiles).where(eq(profiles.userId, userId)).get();

	// Live exercises only: a retired lift leaves the picker.
	const visible = db
		.select({
			id: exercises.id,
			name: exercises.name,
			region: exercises.region,
			category: exercises.category,
			loadingType: exercises.loadingType,
			customByUserId: exercises.customByUserId
		})
		.from(exercises)
		.where(
			and(
				or(isNull(exercises.customByUserId), eq(exercises.customByUserId, userId)),
				isNull(exercises.deletedAt)
			)
		)
		.orderBy(asc(exercises.name))
		.all();

	// Bodyweight is judged over every exercise that resolves, retired included,
	// so a retired bodyweight lift cannot post a plate-only e1RM.
	const bodyweight = new Set(
		db
			.select({ id: exercises.id })
			.from(exercises)
			.where(
				and(
					eq(exercises.category, 'bodyweight'),
					or(isNull(exercises.customByUserId), eq(exercises.customByUserId, userId))
				)
			)
			.all()
			.map((e) => e.id)
	);

	const history = loadLiftHistory(db, userId);
	const last = Object.fromEntries(lastPerformedByExercise(history));

	const byExercise = new Map<string, HistorySet[]>();
	for (const set of history.sets) {
		const rows = byExercise.get(set.exerciseId);
		if (rows) rows.push(set);
		else byExercise.set(set.exerciseId, [set]);
	}
	const bestE1rmKg: Record<string, number> = {};
	for (const [exerciseId, rows] of byExercise) {
		const best = records(
			forExercise({ sets: rows, sessionStarts: history.sessionStarts, exerciseId }),
			{ isBodyweight: bodyweight.has(exerciseId) }
		).bestE1rm;
		if (best) bestE1rmKg[exerciseId] = best.valueKg;
	}

	const bars = db
		.select({ exerciseId: exerciseBars.exerciseId, barKg: exerciseBars.barKg })
		.from(exerciseBars)
		.where(eq(exerciseBars.userId, userId))
		.all();

	return {
		units: profile?.units ?? 'metric',
		bodyweightKg: profile?.weightKg ?? null,
		barKg: profile?.barWeightKg ?? null,
		plateSetKg: profile?.plateSetKg ?? null,
		exercises: visible.map(({ customByUserId, ...e }) => ({ ...e, custom: customByUserId !== null })),
		last,
		bestE1rmKg,
		exerciseBars: Object.fromEntries(bars.map((b) => [b.exerciseId, b.barKg])),
		routines: listRoutines(db, userId)
	};
}

/** How many sessions the home list holds. */
const RECENT_SESSIONS = 30;

/** Everything the phone keeps a copy of: the logger context and the latest sessions. */
export function loadSnapshot(db: AppDb, userId: string, nowMs: number): Snapshot {
	const sessions = listStrengthSessions(db, userId, RECENT_SESSIONS);
	const names = new Map(
		resolveExercises(
			db,
			userId,
			sessions.flatMap((s) => s.exerciseIds)
		).map((e) => [e.id, e.name])
	);
	return {
		context: loadLoggerContext(db, userId),
		today: loadToday(db, userId, nowMs),
		recent: sessions.map(({ exerciseIds, ...s }) => ({
			...s,
			// A set whose exercise is gone altogether still counts as a lift.
			lifts: exerciseIds.map((id) => names.get(id) ?? 'Exercise')
		}))
	};
}
