// What the logger needs to know before the first set is typed: the exercises,
// what the athlete did last time on each, their own ceilings, their bar and
// plates, and their routines. The server builds it; the phone keeps the last
// copy so the logger opens with no signal.
//
// Pure: no Node, no browser.

import type { TodaySummary } from '../core/today.ts';
import type { ExerciseCategory, LoadingType, UnitSystem } from '../core/enums.ts';
import { LoadConstants } from '../core/load/constants.ts';
import { brzycki1rm } from '../core/load/load-math.ts';
import type { Region } from '../core/load/modality-regions.ts';
import { isWorkingSet, type LiftEntry } from '../core/strength/lift-history.ts';
import type { ExerciseInput, StrengthSessionInput } from './wire.ts';

/** An exercise as the picker and the logger see it. */
export interface LoggerExercise {
	id: string;
	name: string;
	region: Region;
	category: ExerciseCategory;
	loadingType: LoadingType;
	/** Whether the athlete added it themselves. */
	custom: boolean;
}

export interface LoggerRoutine {
	id: string;
	name: string;
	items: { exerciseId: string; targetSets: number; targetReps: number | null }[];
}

export interface LoggerContext {
	units: UnitSystem;
	/** The athlete's own mass, for bodyweight tonnage. Null when they have not said. */
	bodyweightKg: number | null;
	/** Their default bar in kg. Null reads as the standard bar for their units. */
	barKg: number | null;
	/** Their plates in kg, encoded. Null reads as the standard set for their units. */
	plateSetKg: string | null;
	/** Every exercise they can pick: the library plus their own live ones. */
	exercises: LoggerExercise[];
	/** Each lift's most recent session: what a new block is prefilled from. */
	last: Record<string, LiftEntry>;
	/** Each lift's best estimated 1RM in kg: what makes a weight mean something. */
	bestE1rmKg: Record<string, number>;
	/** The bar each exercise is loaded on, in kg, where it is not the default. */
	exerciseBars: Record<string, number>;
	routines: LoggerRoutine[];
}

/** A saved session as the home list shows it. */
export interface RecentSession {
	id: string;
	startMs: number;
	durationMin: number;
	rpe: number;
	srpe: number;
	setCount: number;
	/** Lift names in the order they were first performed. */
	lifts: string[];
}

/** Everything the phone keeps a copy of, so it can open with no signal. */
export interface Snapshot {
	context: LoggerContext;
	/** The athlete's latest lifting sessions, newest first. */
	recent: RecentSession[];
	/** What the Today screen shows, as of when this was sent. */
	today: TodaySummary | null;
}

/** Work finished on the phone that the server has not confirmed yet. */
export interface PendingWork {
	exercises: readonly ExerciseInput[];
	sessions: readonly StrengthSessionInput[];
	bars: readonly { exerciseId: string; barKg: number | null }[];
}

/**
 * The context as it will read once `pending` has reached the server.
 *
 * Without this, a workout finished with no signal would be invisible to the
 * next one: "last time" would show the session before, and a lift added in the
 * gym would vanish from the picker until the phone got home.
 */
export function withPending(context: LoggerContext, pending: PendingWork): LoggerContext {
	if (
		pending.exercises.length === 0 &&
		pending.sessions.length === 0 &&
		pending.bars.length === 0
	) {
		return context;
	}

	const exercises = [...context.exercises];
	const known = new Set(exercises.map((e) => e.id));
	for (const e of pending.exercises) {
		if (known.has(e.id)) continue;
		known.add(e.id);
		exercises.push({ ...e, custom: true });
	}
	const bodyweight = new Set(exercises.filter((e) => e.category === 'bodyweight').map((e) => e.id));

	const last = { ...context.last };
	const bestE1rmKg = { ...context.bestE1rmKg };
	for (const session of pending.sessions) {
		const byExercise = new Map<string, LiftEntry>();
		for (const set of session.sets) {
			let entry = byExercise.get(set.exerciseId);
			if (!entry) {
				entry = { sessionId: session.id, startMs: session.startMs, sets: [] };
				byExercise.set(set.exerciseId, entry);
			}
			entry.sets.push({ reps: set.reps, weightKg: set.weightKg, rpe: set.rpe, type: set.type });

			// The same rule `records` applies to a best e1RM.
			if (
				!bodyweight.has(set.exerciseId) &&
				isWorkingSet(set.type) &&
				set.weightKg > 0 &&
				set.reps <= LoadConstants.e1rmTrustedMaxReps
			) {
				const e1rm = brzycki1rm(set.weightKg, set.reps);
				const best = Object.hasOwn(bestE1rmKg, set.exerciseId) ? bestE1rmKg[set.exerciseId] : 0;
				if (e1rm > best) bestE1rmKg[set.exerciseId] = e1rm;
			}
		}
		for (const [exerciseId, entry] of byExercise) {
			const current = Object.hasOwn(last, exerciseId) ? last[exerciseId] : undefined;
			if (!current || entry.startMs > current.startMs) last[exerciseId] = entry;
		}
	}

	const exerciseBars = { ...context.exerciseBars };
	for (const bar of pending.bars) {
		if (bar.barKg === null) delete exerciseBars[bar.exerciseId];
		else exerciseBars[bar.exerciseId] = bar.barKg;
	}

	return { ...context, exercises, last, bestE1rmKg, exerciseBars };
}
