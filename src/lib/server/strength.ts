// Writing and reading strength sessions. The write path computes the session
// load and stamps ids and times; the header and its sets go in together, so a
// crash cannot leave a session without its sets.
//
// Follows the Flutter app's `StrengthSessionRepository`, with one addition:
// creating a session that already exists is a no-op, because the phone sends a
// finished workout again whenever it is unsure the first attempt arrived.

import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { sessionLoad } from '../core/load/load-math.ts';
import type { LoggerExercise } from '../logger/context.ts';
import type { StrengthSessionInput } from '../logger/wire.ts';
import type { AppDb } from './db/client.ts';
import { exercises, garminActivities, sets, strengthSessions } from './db/schema.ts';
import { settleLiftLengths } from './lift-lengths.ts';

/** A write the server refuses, with the HTTP status that says why. */
export class WriteRefused extends Error {
	constructor(
		readonly status: number,
		message: string
	) {
		super(message);
	}
}

/**
 * The exercise ids in `ids` that this athlete cannot use: neither built in nor
 * their own. A retired exercise of theirs still resolves, so an old session
 * can be edited without losing the lift.
 */
export function unknownExerciseIds(db: AppDb, userId: string, ids: Iterable<string>): string[] {
	const wanted = [...new Set(ids)];
	if (wanted.length === 0) return [];
	const found = new Set(
		db
			.select({ id: exercises.id })
			.from(exercises)
			.where(
				and(
					inArray(exercises.id, wanted),
					or(isNull(exercises.customByUserId), eq(exercises.customByUserId, userId))
				)
			)
			.all()
			.map((r) => r.id)
	);
	return wanted.filter((id) => !found.has(id));
}

function refuseUnknownExercises(db: AppDb, userId: string, input: StrengthSessionInput): void {
	const unknown = unknownExerciseIds(
		db,
		userId,
		input.sets.map((s) => s.exerciseId)
	);
	if (unknown.length > 0) {
		throw new WriteRefused(422, `Unknown exercise: ${unknown.join(', ')}.`);
	}
}

/**
 * Logs a new session. Returns `exists` and changes nothing when a session with
 * that id is already there, deleted or not: a repeat of a save that already
 * landed must not undo an edit or bring back a deletion made since.
 */
export function createStrengthSession(
	db: AppDb,
	userId: string,
	input: StrengthSessionInput,
	now: Date
): 'created' | 'exists' {
	const existing = db
		.select({ userId: strengthSessions.userId })
		.from(strengthSessions)
		.where(eq(strengthSessions.id, input.id))
		.get();
	if (existing) {
		if (existing.userId !== userId) throw new WriteRefused(409, 'That session id is taken.');
		return 'exists';
	}
	refuseUnknownExercises(db, userId, input);

	db.transaction((tx) => {
		tx.insert(strengthSessions)
			.values({
				id: input.id,
				userId,
				startTime: new Date(input.startMs),
				durationMin: input.durationMin,
				durationSource: input.durationSource ?? 'clock',
				rpe: input.rpe,
				srpe: sessionLoad(input.durationMin, input.rpe),
				focus: null,
				notes: input.notes,
				createdAt: now,
				updatedAt: now
			})
			.run();
		tx.insert(sets)
			.values(
				input.sets.map((s, i) => ({
					id: randomUUID(),
					strengthSessionId: input.id,
					userId,
					exerciseId: s.exerciseId,
					orderInSession: i,
					reps: s.reps,
					weight: s.weightKg,
					rpe: s.rpe,
					setType: s.type,
					createdAt: now,
					updatedAt: now
				}))
			)
			.run();
	});
	// The watch may already have the visit this session belongs to.
	settleLiftLengths(db, userId, now);
	return 'created';
}

/**
 * Rewrites a live session: header and full set list.
 *
 * Set ids are reused BY POSITION: row 1 keeps row 1's id, and only the rows
 * that ran off the end are tombstoned. `createdAt` is preserved, on the header
 * and on every row that already existed; an edit does not make a session newer
 * than it is.
 */
export function updateStrengthSession(
	db: AppDb,
	userId: string,
	input: StrengthSessionInput,
	now: Date
): 'updated' | 'missing' {
	const existing = db
		.select({ id: strengthSessions.id, durationMin: strengthSessions.durationMin })
		.from(strengthSessions)
		.where(
			and(
				eq(strengthSessions.id, input.id),
				eq(strengthSessions.userId, userId),
				isNull(strengthSessions.deletedAt)
			)
		)
		.get();
	if (!existing) return 'missing';
	refuseUnknownExercises(db, userId, input);
	// The edit form always sends a length. Only a length that CHANGED was typed;
	// one left alone keeps whatever evidence it already rested on.
	const retyped = input.durationMin !== existing.durationMin;

	db.transaction((tx) => {
		tx.update(strengthSessions)
			.set({
				startTime: new Date(input.startMs),
				durationMin: input.durationMin,
				...(retyped ? { durationSource: 'athlete' as const, loggedDurationMin: null } : {}),
				rpe: input.rpe,
				srpe: sessionLoad(input.durationMin, input.rpe),
				notes: input.notes,
				updatedAt: now
			})
			.where(eq(strengthSessions.id, input.id))
			.run();

		const current = tx
			.select({ id: sets.id })
			.from(sets)
			.where(and(eq(sets.strengthSessionId, input.id), isNull(sets.deletedAt)))
			.orderBy(asc(sets.orderInSession))
			.all();

		input.sets.forEach((s, i) => {
			const values = {
				exerciseId: s.exerciseId,
				orderInSession: i,
				reps: s.reps,
				weight: s.weightKg,
				rpe: s.rpe,
				setType: s.type,
				updatedAt: now
			};
			if (i < current.length) {
				tx.update(sets).set(values).where(eq(sets.id, current[i].id)).run();
			} else {
				tx.insert(sets)
					.values({
						...values,
						id: randomUUID(),
						strengthSessionId: input.id,
						userId,
						createdAt: now
					})
					.run();
			}
		});

		const removed = current.slice(input.sets.length).map((r) => r.id);
		if (removed.length > 0) {
			tx.update(sets).set({ deletedAt: now, updatedAt: now }).where(inArray(sets.id, removed)).run();
		}
	});
	settleLiftLengths(db, userId, now);
	return 'updated';
}

/** Tombstones a session and its sets. Reads already filter tombstoned rows. */
export function deleteStrengthSession(db: AppDb, userId: string, id: string, now: Date): boolean {
	const existing = db
		.select({ id: strengthSessions.id })
		.from(strengthSessions)
		.where(
			and(
				eq(strengthSessions.id, id),
				eq(strengthSessions.userId, userId),
				isNull(strengthSessions.deletedAt)
			)
		)
		.get();
	if (!existing) return false;
	db.transaction((tx) => {
		tx.update(strengthSessions)
			.set({ deletedAt: now, updatedAt: now })
			.where(eq(strengthSessions.id, id))
			.run();
		tx.update(sets)
			.set({ deletedAt: now, updatedAt: now })
			.where(and(eq(sets.strengthSessionId, id), isNull(sets.deletedAt)))
			.run();
	});
	// The visit's watch time is now shared among whichever sessions remain.
	settleLiftLengths(db, userId, now);
	return true;
}

/** One set of a saved session, with what is needed to show and edit it. */
export interface SavedSet {
	exerciseId: string;
	reps: number;
	weightKg: number;
	rpe: number | null;
	type: (typeof sets.$inferSelect)['setType'];
}

export interface SavedStrengthSession {
	id: string;
	startMs: number;
	/** The length the session is counted as. */
	durationMin: number;
	durationSource: (typeof strengthSessions.$inferSelect)['durationSource'];
	/** What the logger saved, when the counted length was taken from elsewhere. */
	loggedDurationMin: number | null;
	/** The watch's Strength activity for the same gym visit, if one was paired. */
	watch: { timerMin: number; avgHr: number | null; startMs: number } | null;
	rpe: number;
	srpe: number;
	notes: string | null;
	focus: (typeof strengthSessions.$inferSelect)['focus'];
	/** Live sets, in log order. */
	sets: SavedSet[];
}

/** A live session with its live sets in log order, or null. */
export function getStrengthSession(
	db: AppDb,
	userId: string,
	id: string
): SavedStrengthSession | null {
	const header = db
		.select()
		.from(strengthSessions)
		.where(
			and(
				eq(strengthSessions.id, id),
				eq(strengthSessions.userId, userId),
				isNull(strengthSessions.deletedAt)
			)
		)
		.get();
	if (!header) return null;
	const rows = db
		.select()
		.from(sets)
		.where(and(eq(sets.strengthSessionId, id), isNull(sets.deletedAt)))
		.orderBy(asc(sets.orderInSession))
		.all();
	const activity =
		header.garminActivityId === null
			? undefined
			: db
					.select({
						timerSec: garminActivities.timerSec,
						avgHr: garminActivities.avgHr,
						startTime: garminActivities.startTime
					})
					.from(garminActivities)
					.where(
						and(
							eq(garminActivities.userId, userId),
							eq(garminActivities.activityId, header.garminActivityId)
						)
					)
					.get();
	return {
		id: header.id,
		startMs: header.startTime.getTime(),
		durationMin: header.durationMin,
		durationSource: header.durationSource,
		loggedDurationMin: header.loggedDurationMin,
		watch: activity
			? {
					timerMin: Math.max(1, Math.round(activity.timerSec / 60)),
					avgHr: activity.avgHr,
					startMs: activity.startTime.getTime()
				}
			: null,
		rpe: header.rpe,
		srpe: header.srpe,
		notes: header.notes,
		focus: header.focus,
		sets: rows.map((r) => ({
			exerciseId: r.exerciseId,
			reps: r.reps,
			weightKg: r.weight,
			rpe: r.rpe,
			type: r.setType
		}))
	};
}

export interface StrengthSessionSummary {
	id: string;
	startMs: number;
	durationMin: number;
	rpe: number;
	srpe: number;
	setCount: number;
	/** Exercise ids in the order they were first performed. */
	exerciseIds: string[];
}

/** The athlete's most recent live sessions, newest first. */
export function listStrengthSessions(
	db: AppDb,
	userId: string,
	limit: number
): StrengthSessionSummary[] {
	const headers = db
		.select({
			id: strengthSessions.id,
			startTime: strengthSessions.startTime,
			durationMin: strengthSessions.durationMin,
			rpe: strengthSessions.rpe,
			srpe: strengthSessions.srpe
		})
		.from(strengthSessions)
		.where(and(eq(strengthSessions.userId, userId), isNull(strengthSessions.deletedAt)))
		.orderBy(desc(strengthSessions.startTime))
		.limit(limit)
		.all();
	if (headers.length === 0) return [];

	const rows = db
		.select({ sessionId: sets.strengthSessionId, exerciseId: sets.exerciseId })
		.from(sets)
		.where(
			and(
				inArray(
					sets.strengthSessionId,
					headers.map((h) => h.id)
				),
				isNull(sets.deletedAt)
			)
		)
		.orderBy(asc(sets.strengthSessionId), asc(sets.orderInSession))
		.all();
	const bySession = new Map<string, { setCount: number; exerciseIds: string[] }>();
	for (const row of rows) {
		let entry = bySession.get(row.sessionId);
		if (!entry) {
			entry = { setCount: 0, exerciseIds: [] };
			bySession.set(row.sessionId, entry);
		}
		entry.setCount++;
		if (!entry.exerciseIds.includes(row.exerciseId)) entry.exerciseIds.push(row.exerciseId);
	}

	return headers.map((h) => ({
		id: h.id,
		startMs: h.startTime.getTime(),
		durationMin: h.durationMin,
		rpe: h.rpe,
		srpe: h.srpe,
		setCount: bySession.get(h.id)?.setCount ?? 0,
		exerciseIds: bySession.get(h.id)?.exerciseIds ?? []
	}));
}

/**
 * The exercises behind `ids` as the athlete can resolve them: built in or their
 * own, RETIRED ONES INCLUDED, so a past session keeps its lifts' names.
 */
export function resolveExercises(db: AppDb, userId: string, ids: Iterable<string>): LoggerExercise[] {
	const wanted = [...new Set(ids)];
	if (wanted.length === 0) return [];
	return db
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
				inArray(exercises.id, wanted),
				or(isNull(exercises.customByUserId), eq(exercises.customByUserId, userId))
			)
		)
		.all()
		.map(({ customByUserId, ...e }) => ({ ...e, custom: customByUserId !== null }));
}

/** How many live strength sessions the athlete has. */
export function countStrengthSessions(db: AppDb, userId: string): number {
	return db
		.select({ n: count() })
		.from(strengthSessions)
		.where(and(eq(strengthSessions.userId, userId), isNull(strengthSessions.deletedAt)))
		.get()!.n;
}
