// Routines: saved starting points for a workout. A routine is not a record;
// nothing already logged from one is touched when it changes or goes.
//
// Follows the Flutter app's `RoutineRepository`.

import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { LoggerRoutine } from '../logger/context.ts';
import type { AppDb } from './db/client.ts';
import { routineItems, routines } from './db/schema.ts';
import { getStrengthSession, WriteRefused } from './strength.ts';

/** One exercise in a routine. `targetWeight` is kg. */
export interface RoutineItemInput {
	exerciseId: string;
	targetSets: number;
	targetReps: number | null;
	targetWeight: number | null;
}

/** The athlete's live routines, alphabetised, each with its items in order. */
export function listRoutines(db: AppDb, userId: string): LoggerRoutine[] {
	const headers = db
		.select({ id: routines.id, name: routines.name })
		.from(routines)
		.where(and(eq(routines.userId, userId), isNull(routines.deletedAt)))
		.orderBy(asc(routines.name))
		.all();
	const items = db
		.select()
		.from(routineItems)
		.where(eq(routineItems.userId, userId))
		.orderBy(asc(routineItems.orderInRoutine))
		.all();
	return headers.map((h) => ({
		id: h.id,
		name: h.name,
		items: items
			.filter((i) => i.routineId === h.id)
			.map((i) => ({
				exerciseId: i.exerciseId,
				targetSets: i.targetSets,
				targetReps: i.targetReps
			}))
	}));
}

/** Creates a routine and returns its id. Header and items go in together. */
export function createRoutine(
	db: AppDb,
	userId: string,
	args: { name: string; items: readonly RoutineItemInput[]; notes?: string | null },
	now: Date
): string {
	const name = args.name.trim();
	if (name === '') throw new WriteRefused(422, 'Give the routine a name.');
	const id = randomUUID();
	db.transaction((tx) => {
		tx.insert(routines)
			.values({ id, userId, name, notes: args.notes ?? null, createdAt: now, updatedAt: now })
			.run();
		if (args.items.length > 0) {
			tx.insert(routineItems)
				.values(
					args.items.map((item, index) => ({
						id: randomUUID(),
						routineId: id,
						userId,
						exerciseId: item.exerciseId,
						orderInRoutine: index,
						targetSets: item.targetSets,
						targetReps: item.targetReps,
						targetWeight: item.targetWeight
					}))
				)
				.run();
		}
	});
	return id;
}

/**
 * The items a logged session turns into: each distinct exercise once, in the
 * order it was first performed, carrying how many sets were done and the reps
 * and weight of its HEAVIEST set. Repeating the session is the intent, so the
 * top set is the target; the logger still prefers last time's numbers.
 */
export function routineItemsFromSets(
	sets: readonly { exerciseId: string; reps: number; weightKg: number }[]
): RoutineItemInput[] {
	const order: string[] = [];
	const counts = new Map<string, number>();
	const best = new Map<string, { reps: number; weightKg: number }>();
	for (const set of sets) {
		if (!counts.has(set.exerciseId)) order.push(set.exerciseId);
		counts.set(set.exerciseId, (counts.get(set.exerciseId) ?? 0) + 1);
		const current = best.get(set.exerciseId);
		if (!current || set.weightKg > current.weightKg) best.set(set.exerciseId, set);
	}
	return order.map((exerciseId) => {
		const top = best.get(exerciseId)!;
		return {
			exerciseId,
			targetSets: counts.get(exerciseId)!,
			targetReps: top.reps,
			// A bodyweight session has no target to carry.
			targetWeight: top.weightKg > 0 ? top.weightKg : null
		};
	});
}

/** Turns a logged session into a routine: the path most routines are made by. */
export function createRoutineFromSession(
	db: AppDb,
	userId: string,
	args: { sessionId: string; name: string },
	now: Date
): string {
	const session = getStrengthSession(db, userId, args.sessionId);
	if (!session) throw new WriteRefused(404, 'That session is no longer available.');
	return createRoutine(
		db,
		userId,
		{ name: args.name, items: routineItemsFromSets(session.sets) },
		now
	);
}

/** Tombstones a routine and drops its items. */
export function deleteRoutine(db: AppDb, userId: string, id: string, now: Date): boolean {
	const existing = db
		.select({ id: routines.id })
		.from(routines)
		.where(and(eq(routines.id, id), eq(routines.userId, userId), isNull(routines.deletedAt)))
		.get();
	if (!existing) return false;
	db.transaction((tx) => {
		tx.update(routines).set({ deletedAt: now, updatedAt: now }).where(eq(routines.id, id)).run();
		tx.delete(routineItems).where(eq(routineItems.routineId, id)).run();
	});
	return true;
}
