// The server's strength write path, against a real (in-memory) database.

import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StrengthSessionInput } from '../../src/lib/logger/wire.ts';
import { resolveUserId, SetupError } from '../../src/lib/server/app.ts';
import { deriveForAthlete } from '../../src/lib/server/athlete-log.ts';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import {
	exerciseBars,
	exercises,
	routineItems,
	routines,
	sets,
	strengthSessions,
	users
} from '../../src/lib/server/db/schema.ts';
import { seedExerciseLibrary } from '../../src/lib/server/db/seed.ts';
import { createExercise, setExerciseBar } from '../../src/lib/server/exercises.ts';
import { loadLoggerContext, loadSnapshot } from '../../src/lib/server/logger-context.ts';
import {
	createRoutine,
	createRoutineFromSession,
	deleteRoutine,
	listRoutines,
	routineItemsFromSets
} from '../../src/lib/server/routines.ts';
import {
	createStrengthSession,
	deleteStrengthSession,
	getStrengthSession,
	listStrengthSessions,
	updateStrengthSession,
	WriteRefused
} from '../../src/lib/server/strength.ts';

const ME = 'athlete-1';
const OTHER = 'athlete-2';
const T0 = new Date(Date.UTC(2026, 10, 20, 18, 0, 0));
const T1 = new Date(Date.UTC(2026, 10, 21, 9, 0, 0));

let db: AppDb;

beforeEach(() => {
	db = openDatabase(':memory:');
	seedExerciseLibrary(db);
	db.insert(users)
		.values([
			{ id: ME, timeZone: 'America/Denver', createdAt: T0 },
			{ id: OTHER, timeZone: 'Europe/London', createdAt: T0 }
		])
		.run();
});

afterEach(() => closeDatabase(db));

const session = (over: Partial<StrengthSessionInput> = {}): StrengthSessionInput => ({
	id: 'session-a',
	startMs: Date.UTC(2026, 10, 20, 17, 0, 0),
	durationMin: 40,
	rpe: 8,
	notes: null,
	sets: [
		{ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'warmup' },
		{ exerciseId: 'back-squat', reps: 5, weightKg: 140, rpe: 8, type: 'working' },
		{ exerciseId: 'bench-press', reps: 8, weightKg: 80, rpe: null, type: 'working' }
	],
	...over
});

const setRows = (sessionId: string) =>
	db
		.select()
		.from(sets)
		.where(eq(sets.strengthSessionId, sessionId))
		.orderBy(asc(sets.orderInSession), asc(sets.createdAt))
		.all();

describe('creating a session', () => {
	it('writes the header with its load, and the sets in log order', () => {
		expect(createStrengthSession(db, ME, session(), T0)).toBe('created');

		const header = db.select().from(strengthSessions).get()!;
		expect(header.userId).toBe(ME);
		expect(header.srpe).toBe(40 * 8);
		expect(header.startTime.getTime()).toBe(Date.UTC(2026, 10, 20, 17, 0, 0));
		expect(header.focus).toBeNull();
		expect(header.createdAt).toEqual(T0);

		const rows = setRows('session-a');
		expect(rows.map((r) => [r.orderInSession, r.exerciseId, r.reps, r.weight, r.rpe, r.setType])).toEqual([
			[0, 'back-squat', 5, 100, null, 'warmup'],
			[1, 'back-squat', 5, 140, 8, 'working'],
			[2, 'bench-press', 8, 80, null, 'working']
		]);
		expect(new Set(rows.map((r) => r.id)).size).toBe(3);
		expect(rows.every((r) => r.userId === ME)).toBe(true);
	});

	it('is a no-op the second time: a repeated save must not undo an edit', () => {
		createStrengthSession(db, ME, session(), T0);
		updateStrengthSession(db, ME, session({ durationMin: 55 }), T1);

		expect(createStrengthSession(db, ME, session(), T1)).toBe('exists');
		expect(getStrengthSession(db, ME, 'session-a')!.durationMin).toBe(55);
		expect(setRows('session-a')).toHaveLength(3);
	});

	it('does not bring back a session deleted since', () => {
		createStrengthSession(db, ME, session(), T0);
		deleteStrengthSession(db, ME, 'session-a', T1);

		expect(createStrengthSession(db, ME, session(), T1)).toBe('exists');
		expect(getStrengthSession(db, ME, 'session-a')).toBeNull();
	});

	it("refuses an id that belongs to someone else's session", () => {
		createStrengthSession(db, OTHER, session(), T0);
		expect(() => createStrengthSession(db, ME, session(), T0)).toThrow(WriteRefused);
	});

	it('refuses an exercise the athlete cannot use, and writes nothing', () => {
		createExercise(
			db,
			OTHER,
			{ id: 'theirs', name: 'Their Lift', region: 'quads', category: 'machine', loadingType: 'compound' },
			T0
		);
		for (const exerciseId of ['no-such-lift', 'theirs']) {
			const bad = session({
				sets: [{ exerciseId, reps: 5, weightKg: 50, rpe: null, type: 'working' }]
			});
			expect(() => createStrengthSession(db, ME, bad, T0)).toThrow(/Unknown exercise/);
		}
		expect(db.select().from(strengthSessions).all()).toHaveLength(0);
		expect(db.select().from(sets).all()).toHaveLength(0);
	});

	it('feeds the load model like any other session', () => {
		createStrengthSession(db, ME, session(), T0);
		const derived = deriveForAthlete(db, ME, T1.getTime())!;
		const total = derived.loadSeries.reduce((sum, p) => sum + p.load, 0);
		expect(total).toBe(320);
		expect(derived.regionDeposits.length).toBeGreaterThan(0);
	});
});

describe('editing a session', () => {
	beforeEach(() => {
		createStrengthSession(db, ME, session(), T0);
	});

	it('reuses set ids by position and tombstones the rows that ran off the end', () => {
		const before = setRows('session-a');
		const edited = session({
			durationMin: 30,
			rpe: 6,
			notes: 'cut short',
			sets: [
				{ exerciseId: 'back-squat', reps: 3, weightKg: 150, rpe: 9, type: 'working' },
				{ exerciseId: 'deadlift', reps: 5, weightKg: 160, rpe: null, type: 'working' }
			]
		});
		expect(updateStrengthSession(db, ME, edited, T1)).toBe('updated');

		const after = setRows('session-a');
		expect(after).toHaveLength(3);
		const live = after.filter((r) => r.deletedAt === null);
		expect(live.map((r) => r.id)).toEqual([before[0].id, before[1].id]);
		expect(live.map((r) => [r.exerciseId, r.reps, r.weight, r.rpe, r.setType])).toEqual([
			['back-squat', 3, 150, 9, 'working'],
			['deadlift', 5, 160, null, 'working']
		]);
		// A row that already existed keeps the day it was logged.
		expect(live.every((r) => r.createdAt.getTime() === T0.getTime())).toBe(true);
		expect(live.every((r) => r.updatedAt.getTime() === T1.getTime())).toBe(true);

		const gone = after.find((r) => r.id === before[2].id)!;
		expect(gone.deletedAt).toEqual(T1);

		const header = db.select().from(strengthSessions).get()!;
		expect(header.srpe).toBe(180);
		expect(header.notes).toBe('cut short');
		expect(header.createdAt).toEqual(T0);
		expect(header.updatedAt).toEqual(T1);
	});

	it('gives rows added past the end fresh ids', () => {
		const before = setRows('session-a');
		const longer = session({
			sets: [
				...session().sets,
				{ exerciseId: 'pull-up', reps: 10, weightKg: 0, rpe: null, type: 'working' }
			]
		});
		updateStrengthSession(db, ME, longer, T1);

		const live = setRows('session-a').filter((r) => r.deletedAt === null);
		expect(live).toHaveLength(4);
		expect(live.slice(0, 3).map((r) => r.id)).toEqual(before.map((r) => r.id));
		expect(before.map((r) => r.id)).not.toContain(live[3].id);
		expect(live[3].createdAt).toEqual(T1);
	});

	it('clears the notes when they are edited away', () => {
		updateStrengthSession(db, ME, session({ notes: 'something' }), T1);
		updateStrengthSession(db, ME, session({ notes: null }), T1);
		expect(getStrengthSession(db, ME, 'session-a')!.notes).toBeNull();
	});

	it('reports a missing, deleted or foreign session and changes nothing', () => {
		expect(updateStrengthSession(db, ME, session({ id: 'nope' }), T1)).toBe('missing');
		expect(updateStrengthSession(db, OTHER, session({ durationMin: 1 }), T1)).toBe('missing');
		expect(getStrengthSession(db, ME, 'session-a')!.durationMin).toBe(40);

		deleteStrengthSession(db, ME, 'session-a', T1);
		expect(updateStrengthSession(db, ME, session(), T1)).toBe('missing');
	});

	it('still accepts a lift the athlete has since retired', () => {
		createExercise(
			db,
			ME,
			{ id: 'mine', name: 'Cellar Press', region: 'quads', category: 'barbell', loadingType: 'compound' },
			T0
		);
		db.update(exercises).set({ deletedAt: T1 }).where(eq(exercises.id, 'mine')).run();
		const withRetired = session({
			sets: [{ exerciseId: 'mine', reps: 5, weightKg: 90, rpe: null, type: 'working' }]
		});
		expect(updateStrengthSession(db, ME, withRetired, T1)).toBe('updated');
	});
});

describe('deleting a session', () => {
	it('tombstones the header and its sets, and reads stop seeing them', () => {
		createStrengthSession(db, ME, session(), T0);
		expect(deleteStrengthSession(db, ME, 'session-a', T1)).toBe(true);

		expect(db.select().from(strengthSessions).get()!.deletedAt).toEqual(T1);
		expect(setRows('session-a').every((r) => r.deletedAt !== null)).toBe(true);
		expect(listStrengthSessions(db, ME, 10)).toEqual([]);
		expect(deriveForAthlete(db, ME, T1.getTime())!.loadSeries.every((p) => p.load === 0)).toBe(true);

		// Twice is not an error, and it is not anyone else's to delete.
		expect(deleteStrengthSession(db, ME, 'session-a', T1)).toBe(false);
	});

	it("leaves another athlete's session alone", () => {
		createStrengthSession(db, OTHER, session(), T0);
		expect(deleteStrengthSession(db, ME, 'session-a', T1)).toBe(false);
		expect(getStrengthSession(db, OTHER, 'session-a')).not.toBeNull();
	});
});

describe('listing sessions', () => {
	it('is newest first, with set counts and lifts in first-performed order', () => {
		createStrengthSession(db, ME, session(), T0);
		createStrengthSession(
			db,
			ME,
			session({ id: 'session-b', startMs: Date.UTC(2026, 10, 21, 7, 0, 0) }),
			T1
		);
		createStrengthSession(db, OTHER, session({ id: 'session-c' }), T0);

		const list = listStrengthSessions(db, ME, 10);
		expect(list.map((s) => s.id)).toEqual(['session-b', 'session-a']);
		expect(list[0].setCount).toBe(3);
		expect(list[0].exerciseIds).toEqual(['back-squat', 'bench-press']);
		expect(listStrengthSessions(db, ME, 1)).toHaveLength(1);
	});
});

describe('custom exercises', () => {
	const zercher = {
		id: 'ex-1',
		name: 'Cellar Press',
		region: 'quads',
		category: 'barbell',
		loadingType: 'compound'
	} as const;

	it('creates one the athlete owns', () => {
		expect(createExercise(db, ME, zercher, T0)).toEqual({ status: 'created' });
		const row = db.select().from(exercises).where(eq(exercises.id, 'ex-1')).get()!;
		expect(row.customByUserId).toBe(ME);
		expect(row.region).toBe('quads');
	});

	it('treats the same id arriving again as already done', () => {
		createExercise(db, ME, zercher, T0);
		expect(createExercise(db, ME, { ...zercher, name: 'Renamed' }, T1)).toEqual({ status: 'exists' });
		expect(db.select().from(exercises).where(eq(exercises.id, 'ex-1')).get()!.name).toBe('Cellar Press');
	});

	it('points at the lift that already has the name, built in or their own', () => {
		expect(createExercise(db, ME, { ...zercher, id: 'ex-2', name: '  back   SQUAT ' }, T0)).toEqual({
			status: 'duplicate',
			existingId: 'back-squat',
			existingName: 'Back Squat'
		});
		createExercise(db, ME, zercher, T0);
		expect(createExercise(db, ME, { ...zercher, id: 'ex-3', name: 'cellar  PRESS' }, T0)).toMatchObject({
			status: 'duplicate',
			existingId: 'ex-1'
		});
	});

	it("does not count another athlete's lift, or a retired one, as taking the name", () => {
		createExercise(db, OTHER, zercher, T0);
		expect(createExercise(db, ME, { ...zercher, id: 'ex-mine' }, T0)).toEqual({ status: 'created' });

		db.update(exercises).set({ deletedAt: T1 }).where(eq(exercises.id, 'ex-mine')).run();
		expect(createExercise(db, ME, { ...zercher, id: 'ex-again' }, T1)).toEqual({ status: 'created' });
	});

	it('refuses an id that is already a built-in or someone else’s', () => {
		expect(() => createExercise(db, ME, { ...zercher, id: 'back-squat' }, T0)).toThrow(WriteRefused);
		createExercise(db, OTHER, zercher, T0);
		expect(() => createExercise(db, ME, { ...zercher, name: 'Other name' }, T0)).toThrow(WriteRefused);
	});
});

describe('the bar an exercise is loaded on', () => {
	it('is set, replaced and cleared per exercise', () => {
		setExerciseBar(db, ME, 'back-squat', 15, T0);
		setExerciseBar(db, ME, 'back-squat', 25, T1);
		setExerciseBar(db, ME, 'bench-press', 20, T1);
		expect(loadLoggerContext(db, ME).exerciseBars).toEqual({ 'back-squat': 25, 'bench-press': 20 });
		expect(db.select().from(exerciseBars).all()).toHaveLength(2);

		setExerciseBar(db, ME, 'back-squat', null, T1);
		expect(loadLoggerContext(db, ME).exerciseBars).toEqual({ 'bench-press': 20 });
		expect(loadLoggerContext(db, OTHER).exerciseBars).toEqual({});
	});

	it('refuses an exercise that does not exist', () => {
		expect(() => setExerciseBar(db, ME, 'no-such-lift', 20, T0)).toThrow(/Unknown exercise/);
	});
});

describe('routines', () => {
	it('turns a session into items: first-performed order, set counts, the heaviest set', () => {
		expect(
			routineItemsFromSets([
				{ exerciseId: 'back-squat', reps: 8, weightKg: 100 },
				{ exerciseId: 'pull-up', reps: 12, weightKg: 0 },
				{ exerciseId: 'back-squat', reps: 3, weightKg: 140 },
				{ exerciseId: 'back-squat', reps: 5, weightKg: 140 },
				{ exerciseId: 'pull-up', reps: 9, weightKg: 0 }
			])
		).toEqual([
			// The first of two equally heavy sets is the one kept.
			{ exerciseId: 'back-squat', targetSets: 3, targetReps: 3, targetWeight: 140 },
			// A bodyweight lift has no target weight to carry.
			{ exerciseId: 'pull-up', targetSets: 2, targetReps: 12, targetWeight: null }
		]);
	});

	it('saves a logged session as a routine, lists it, and deletes it', () => {
		createStrengthSession(db, ME, session(), T0);
		const id = createRoutineFromSession(db, ME, { sessionId: 'session-a', name: '  Monday  ' }, T1);

		expect(listRoutines(db, ME)).toEqual([
			{
				id,
				name: 'Monday',
				items: [
					{ exerciseId: 'back-squat', targetSets: 2, targetReps: 5 },
					{ exerciseId: 'bench-press', targetSets: 1, targetReps: 8 }
				]
			}
		]);
		expect(listRoutines(db, OTHER)).toEqual([]);
		expect(db.select().from(routineItems).all().map((i) => i.targetWeight)).toEqual([140, 80]);

		expect(deleteRoutine(db, OTHER, id, T1)).toBe(false);
		expect(deleteRoutine(db, ME, id, T1)).toBe(true);
		expect(listRoutines(db, ME)).toEqual([]);
		expect(db.select().from(routineItems).all()).toEqual([]);
		// The header stays as a tombstone; the session it came from is untouched.
		expect(db.select().from(routines).get()!.deletedAt).toEqual(T1);
		expect(getStrengthSession(db, ME, 'session-a')).not.toBeNull();
	});

	it('lists routines alphabetically and refuses a blank name or a missing session', () => {
		createRoutine(db, ME, { name: 'Pull', items: [] }, T0);
		createRoutine(db, ME, { name: 'Legs', items: [] }, T0);
		expect(listRoutines(db, ME).map((r) => r.name)).toEqual(['Legs', 'Pull']);
		expect(() => createRoutine(db, ME, { name: '   ', items: [] }, T0)).toThrow(/name/);
		expect(() => createRoutineFromSession(db, ME, { sessionId: 'nope', name: 'X' }, T0)).toThrow(
			WriteRefused
		);
	});
});

describe('the logger context', () => {
	it('offers the library plus the athlete’s live lifts, and nothing of anyone else’s', () => {
		const builtIns = loadLoggerContext(db, ME).exercises.length;
		createExercise(
			db,
			ME,
			{ id: 'mine', name: 'Aardvark Press', region: 'chest', category: 'machine', loadingType: 'compound' },
			T0
		);
		createExercise(
			db,
			OTHER,
			{ id: 'theirs', name: 'Their Lift', region: 'quads', category: 'machine', loadingType: 'compound' },
			T0
		);

		const context = loadLoggerContext(db, ME);
		expect(context.exercises).toHaveLength(builtIns + 1);
		expect(context.exercises[0]).toEqual({
			id: 'mine',
			name: 'Aardvark Press',
			region: 'chest',
			category: 'machine',
			loadingType: 'compound',
			custom: true
		});
		expect(context.exercises.some((e) => e.id === 'theirs')).toBe(false);

		db.update(exercises).set({ deletedAt: T1 }).where(eq(exercises.id, 'mine')).run();
		expect(loadLoggerContext(db, ME).exercises).toHaveLength(builtIns);
	});

	it('carries last time and the best e1RM per lift from live sessions only', () => {
		createStrengthSession(db, ME, session(), T0);
		createStrengthSession(
			db,
			ME,
			session({
				id: 'session-b',
				startMs: Date.UTC(2026, 10, 21, 7, 0, 0),
				sets: [
					{ exerciseId: 'back-squat', reps: 1, weightKg: 150, rpe: null, type: 'working' },
					{ exerciseId: 'pull-up', reps: 8, weightKg: 10, rpe: null, type: 'working' }
				]
			}),
			T1
		);

		let context = loadLoggerContext(db, ME);
		expect(context.last['back-squat']).toEqual({
			sessionId: 'session-b',
			startMs: Date.UTC(2026, 10, 21, 7, 0, 0),
			sets: [{ reps: 1, weightKg: 150, rpe: null, type: 'working' }]
		});
		expect(context.last['bench-press'].sessionId).toBe('session-a');
		// 140 x 5 by Brzycki is 157.5, which beats the 150 single.
		expect(context.bestE1rmKg['back-squat']).toBeCloseTo(157.52, 1);
		// A bodyweight lift has no e1RM: its weight column is added load.
		expect(context.bestE1rmKg['pull-up']).toBeUndefined();
		// Warm-ups come back with last time; the logger prefills the whole list.
		expect(loadLoggerContext(db, ME).last['bench-press'].sets).toHaveLength(1);

		deleteStrengthSession(db, ME, 'session-b', T1);
		context = loadLoggerContext(db, ME);
		expect(context.last['back-squat'].sessionId).toBe('session-a');
		expect(context.last['back-squat'].sets.map((s) => s.type)).toEqual(['warmup', 'working']);
		expect(context.last['pull-up']).toBeUndefined();
	});

	it('reads units and kit from the profile, and defaults without one', () => {
		expect(loadLoggerContext(db, ME)).toMatchObject({
			units: 'metric',
			bodyweightKg: null,
			barKg: null,
			plateSetKg: null,
			routines: []
		});
	});
});

describe('the snapshot the phone keeps', () => {
	it('lists the latest sessions with their lifts by name, retired lifts included', () => {
		createExercise(
			db,
			ME,
			{ id: 'mine', name: 'Cellar Press', region: 'chest', category: 'machine', loadingType: 'compound' },
			T0
		);
		createStrengthSession(
			db,
			ME,
			session({
				sets: [
					{ exerciseId: 'mine', reps: 5, weightKg: 50, rpe: null, type: 'working' },
					{ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' },
					{ exerciseId: 'mine', reps: 5, weightKg: 50, rpe: null, type: 'working' }
				]
			}),
			T0
		);
		db.update(exercises).set({ deletedAt: T1 }).where(eq(exercises.id, 'mine')).run();

		const snapshot = loadSnapshot(db, ME, T1.getTime());
		expect(snapshot.recent).toEqual([
			{
				id: 'session-a',
				startMs: Date.UTC(2026, 10, 20, 17, 0, 0),
				durationMin: 40,
				rpe: 8,
				srpe: 320,
				setCount: 3,
				lifts: ['Cellar Press', 'Back Squat']
			}
		]);
		// The retired lift is named in history but no longer offered.
		expect(snapshot.context.exercises.some((e) => e.id === 'mine')).toBe(false);
		expect(loadSnapshot(db, OTHER, T1.getTime()).recent).toEqual([]);
	});
});

describe('which athlete the server is for', () => {
	it('is the only one, or the one named, and says so when it cannot tell', () => {
		expect(() => resolveUserId(db, {})).toThrow(SetupError);
		expect(resolveUserId(db, { TRIMODAL_USER_ID: OTHER })).toBe(OTHER);
		expect(() => resolveUserId(db, { TRIMODAL_USER_ID: 'nobody' })).toThrow(SetupError);

		db.delete(users).where(eq(users.id, OTHER)).run();
		expect(resolveUserId(db, {})).toBe(ME);
	});

	it('creates the first athlete on a fresh install, in the configured zone', () => {
		db.delete(users).run();
		const id = resolveUserId(db, { TRIMODAL_TZ: 'Europe/Paris' }, T0);
		expect(db.select().from(users).all()).toEqual([{ id, timeZone: 'Europe/Paris', createdAt: T0 }]);
		expect(resolveUserId(db, {})).toBe(id);
	});
});
