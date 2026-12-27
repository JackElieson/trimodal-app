// Cardio sessions: the list, the athlete's own rating, and deletion, against a
// real (in-memory) database. The last tests check that what the athlete did to
// an imported session survives the next Garmin sync.

import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import { sessions, users } from '../../src/lib/server/db/schema.ts';
import { seedExerciseLibrary } from '../../src/lib/server/db/seed.ts';
import { GarminClient } from '../../src/lib/server/garmin/client.ts';
import { syncGarmin } from '../../src/lib/server/garmin/sync.ts';
import {
	deleteCardioSession,
	getCardioSession,
	listAllSessions,
	setCardioEffort
} from '../../src/lib/server/sessions.ts';
import { createStrengthSession } from '../../src/lib/server/strength.ts';
import { fakeGarmin, watchActivity } from './fake-garmin.ts';

const ME = 'athlete-1';
const OTHER = 'athlete-2';
const NOW = Date.UTC(2026, 10, 26, 17, 0, 0);
const HOUR = 3_600_000;
const KEY = 'a-personal-api-key-0123456789';

let db: AppDb;
beforeEach(() => {
	db = openDatabase(':memory:');
	seedExerciseLibrary(db);
	db.insert(users)
		.values([
			{ id: ME, timeZone: 'America/Denver', createdAt: new Date(NOW) },
			{ id: OTHER, timeZone: 'America/Denver', createdAt: new Date(NOW) }
		])
		.run();
});
afterEach(() => closeDatabase(db));

const cardio = (id: string, hoursAgo: number, over: Partial<typeof sessions.$inferInsert> = {}) =>
	db
		.insert(sessions)
		.values({
			id,
			userId: ME,
			sport: 'run',
			startTime: new Date(NOW - hoursAgo * HOUR),
			durationMin: 40,
			distanceMeters: 8000,
			rpe: 5,
			srpe: 200,
			rpeEstimated: true,
			rpeSource: 'heartRate',
			source: 'garmin',
			externalId: `g-${id}`,
			avgHeartRate: 150,
			createdAt: new Date(NOW),
			updatedAt: new Date(NOW),
			...over
		})
		.run();
const lift = (id: string, hoursAgo: number) =>
	createStrengthSession(
		db,
		ME,
		{
			id,
			startMs: NOW - hoursAgo * HOUR,
			durationMin: 45,
			durationSource: 'athlete',
			rpe: 7,
			notes: null,
			sets: [
				{ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' },
				{ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' },
				{ exerciseId: 'bench-press', reps: 5, weightKg: 80, rpe: null, type: 'working' }
			]
		},
		new Date(NOW)
	);

describe('the list of all sessions', () => {
	it('puts cardio and lifting in one list, newest first, with what each needs to be recognised', () => {
		cardio('run-1', 30);
		lift('lift-1', 20);
		cardio('ride-1', 10, { sport: 'bike', distanceMeters: 30_000, rpeEstimated: false, rpeSource: 'athlete' });

		const { sessions: list, more } = listAllSessions(db, ME, { limit: 10 });
		expect(more).toBe(false);
		expect(list.map((s) => [s.kind, s.id])).toEqual([
			['cardio', 'ride-1'],
			['strength', 'lift-1'],
			['cardio', 'run-1']
		]);
		expect(list[0]).toMatchObject({ sport: 'bike', distanceMeters: 30_000, estimated: false });
		expect(list[1]).toMatchObject({ sport: null, lifts: ['Back Squat', 'Barbell Bench Press'], srpe: 315 });
		expect(list[2]).toMatchObject({ sport: 'run', estimated: true, rpe: 5, srpe: 200 });
	});

	it('leaves out deleted sessions and other athletes', () => {
		cardio('mine', 5);
		cardio('gone', 6, { deletedAt: new Date(NOW) });
		cardio('theirs', 7, { userId: OTHER });
		expect(listAllSessions(db, ME, { limit: 10 }).sessions.map((s) => s.id)).toEqual(['mine']);
	});

	it('pages through both kinds without losing or repeating a session', () => {
		for (let i = 0; i < 7; i++) cardio(`run-${i}`, 10 + i * 4);
		for (let i = 0; i < 6; i++) lift(`lift-${i}`, 12 + i * 4);

		const seen: string[] = [];
		let before: number | null = null;
		for (let guard = 0; guard < 10; guard++) {
			const page = listAllSessions(db, ME, { limit: 4, beforeMs: before });
			seen.push(...page.sessions.map((s) => s.id));
			if (!page.more) break;
			expect(page.sessions.length).toBe(4);
			before = page.sessions.at(-1)!.startMs;
		}
		expect(seen.length).toBe(13);
		expect(new Set(seen).size).toBe(13);
		const starts = seen.map((id) => listAllSessions(db, ME, { limit: 50 }).sessions.find((s) => s.id === id)!.startMs);
		expect(starts).toEqual([...starts].sort((a, b) => b - a));
	});
});

describe('one cardio session', () => {
	it('is read with its source and the evidence its effort rests on', () => {
		cardio('run-1', 5);
		expect(getCardioSession(db, ME, 'run-1')).toMatchObject({
			sport: 'run',
			durationMin: 40,
			distanceMeters: 8000,
			rpe: 5,
			srpe: 200,
			rpeEstimated: true,
			rpeSource: 'heartRate',
			source: 'garmin',
			avgHeartRate: 150,
			watch: null
		});
		expect(getCardioSession(db, OTHER, 'run-1')).toBeNull();
		expect(getCardioSession(db, ME, 'no-such')).toBeNull();
	});

	it('takes the athlete\'s rating and makes the number theirs', () => {
		cardio('run-1', 5);
		expect(setCardioEffort(db, ME, 'run-1', 8, new Date(NOW))).toBe(true);
		expect(getCardioSession(db, ME, 'run-1')).toMatchObject({ rpe: 8, srpe: 320, rpeEstimated: false, rpeSource: 'athlete' });
		expect(setCardioEffort(db, OTHER, 'run-1', 2, new Date(NOW))).toBe(false);
		expect(getCardioSession(db, ME, 'run-1')!.rpe).toBe(8);
	});

	it('is deleted for its owner only, and only once', () => {
		cardio('run-1', 5);
		expect(deleteCardioSession(db, OTHER, 'run-1', new Date(NOW))).toBe(false);
		expect(deleteCardioSession(db, ME, 'run-1', new Date(NOW))).toBe(true);
		expect(deleteCardioSession(db, ME, 'run-1', new Date(NOW))).toBe(false);
		expect(getCardioSession(db, ME, 'run-1')).toBeNull();
		// The row is kept as a tombstone: that is what stops an import bringing it back.
		expect(db.select().from(sessions).where(eq(sessions.id, 'run-1')).get()!.deletedAt).not.toBeNull();
	});
});

describe('what the athlete did to an imported session survives the next sync', () => {
	const setup = () => {
		const run = watchActivity({ startMs: NOW - 30 * HOUR, minutes: 42, distance: 8000, averageHR: 150, aerobicTrainingEffect: 3.1, activityTrainingLoad: 88.4, vO2MaxValue: 52 });
		const garmin = fakeGarmin({ key: KEY, activities: [run] }, () => NOW);
		const client = new GarminClient({ key: () => KEY, fetch: garmin.fetch, baseUrl: 'https://garmin.test', minIntervalMs: 0, now: () => NOW, sleep: async () => {} });
		return { sync: (nowMs: number) => syncGarmin(db, ME, client, { nowMs }) };
	};
	const imported = () => listAllSessions(db, ME, { limit: 10 }).sessions;

	it('shows the watch\'s own figures beside an imported session', async () => {
		await setup().sync(NOW);
		const [session] = imported();
		expect(getCardioSession(db, ME, session.id)).toMatchObject({
			source: 'garmin',
			rpeEstimated: true,
			watch: { aerobicEffect: 3.1, trainingLoad: 88.4, vo2max: 52 }
		});
	});

	it('keeps a rating through later syncs', async () => {
		const { sync } = setup();
		await sync(NOW);
		const [session] = imported();
		setCardioEffort(db, ME, session.id, 9, new Date(NOW));
		await sync(NOW + HOUR);
		expect(imported()).toMatchObject([{ id: session.id, rpe: 9, srpe: 42 * 9, estimated: false }]);
	});

	it('keeps a deletion through later syncs', async () => {
		const { sync } = setup();
		await sync(NOW);
		deleteCardioSession(db, ME, imported()[0].id, new Date(NOW));
		const again = await sync(NOW + HOUR);
		expect(again.imported).toBe(0);
		expect(imported()).toEqual([]);
	});
});
