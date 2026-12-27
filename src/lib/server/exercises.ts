// The athlete's own exercises, and the bar each lift is loaded on.
//
// A custom exercise is an ordinary `exercises` row with `customByUserId` set,
// so every read surface picks it up with no special case. Its `region` is the
// load-bearing field: it routes each set's load to a body part.
//
// Follows the Flutter app's `ExerciseRepository`.

import { and, eq, isNull, or } from 'drizzle-orm';
import { foldExerciseName, type ExerciseInput } from '../logger/wire.ts';
import type { AppDb } from './db/client.ts';
import { exerciseBars, exercises } from './db/schema.ts';
import { unknownExerciseIds, WriteRefused } from './strength.ts';

export type CreateExerciseResult =
	| { status: 'created' }
	/** The same id is already there for this athlete: a repeat of a save that landed. */
	| { status: 'exists' }
	/**
	 * Another exercise they can see already has this name. Two lifts called
	 * "Row" would be indistinguishable in the picker and would split their own
	 * history, so the caller is told which one to use instead.
	 */
	| { status: 'duplicate'; existingId: string; existingName: string };

/** Adds a custom exercise for this athlete. */
export function createExercise(
	db: AppDb,
	userId: string,
	input: ExerciseInput,
	now: Date
): CreateExerciseResult {
	const sameId = db
		.select({ customByUserId: exercises.customByUserId })
		.from(exercises)
		.where(eq(exercises.id, input.id))
		.get();
	if (sameId) {
		if (sameId.customByUserId !== userId) throw new WriteRefused(409, 'That exercise id is taken.');
		return { status: 'exists' };
	}

	const key = foldExerciseName(input.name);
	const visible = db
		.select({ id: exercises.id, name: exercises.name })
		.from(exercises)
		.where(
			and(
				or(isNull(exercises.customByUserId), eq(exercises.customByUserId, userId)),
				isNull(exercises.deletedAt)
			)
		)
		.all();
	const clash = visible.find((e) => foldExerciseName(e.name) === key);
	if (clash) return { status: 'duplicate', existingId: clash.id, existingName: clash.name };

	db.insert(exercises)
		.values({
			id: input.id,
			name: input.name,
			primaryMuscle: null,
			region: input.region,
			category: input.category,
			loadingType: input.loadingType,
			isUnilateral: false,
			customByUserId: userId,
			createdAt: now,
			updatedAt: now
		})
		.run();
	return { status: 'created' };
}

/**
 * Records the bar an exercise is loaded on, or clears it back to the athlete's
 * default when `barKg` is null.
 */
export function setExerciseBar(
	db: AppDb,
	userId: string,
	exerciseId: string,
	barKg: number | null,
	now: Date
): void {
	if (unknownExerciseIds(db, userId, [exerciseId]).length > 0) {
		throw new WriteRefused(422, `Unknown exercise: ${exerciseId}.`);
	}
	if (barKg === null) {
		db.delete(exerciseBars)
			.where(and(eq(exerciseBars.userId, userId), eq(exerciseBars.exerciseId, exerciseId)))
			.run();
		return;
	}
	db.insert(exerciseBars)
		.values({ userId, exerciseId, barKg, updatedAt: now })
		.onConflictDoUpdate({
			target: [exerciseBars.userId, exerciseBars.exerciseId],
			set: { barKg, updatedAt: now }
		})
		.run();
}
