// What the Running and Lifting pages are given, against a real (in-memory)
// database, with the watch's part arriving through a real sync.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import { dailyReadings, exercises, sessions, users } from '../../src/lib/server/db/schema.ts';
import { seedExerciseLibrary } from '../../src/lib/server/db/seed.ts';
import { GarminClient } from '../../src/lib/server/garmin/client.ts';
import { syncGarmin } from '../../src/lib/server/garmin/sync.ts';
import { deleteCardioSession } from '../../src/lib/server/sessions.ts';
import { createStrengthSession } from '../../src/lib/server/strength.ts';
import { loadCardioPage, loadLiftPage, loadLiftingPage } from '../../src/lib/server/trends.ts';
import { fakeGarmin, watchActivity, type FakeGarminData } from './fake-garmin.ts';

const ME = 'athlete-1';
const OTHER = 'athlete-2';
const KEY = 'a-personal-api-key-0123456789';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Thursday 26 Nov 2026, 10:00 in Denver. Weeks start on Monday: this one on the 23rd.
const NOW = Date.UTC(2026, 10, 26, 17, 0, 0);
const daysAgo = (n: number, hourUtc = 18) => Date.UTC(2026, 10, 26 - n, hourUtc, 0, 0);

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

async function sync(data: Partial<FakeGarminData>) {
	const garmin = fakeGarmin({ key: KEY, activities: [], ...data }, () => NOW);
	const client = new GarminClient({ key: () => KEY, fetch: garmin.fetch, baseUrl: 'https://garmin.test', minIntervalMs: 0, now: () => NOW, sleep: async () => {} });
	return syncGarmin(db, ME, client, { nowMs: NOW, backfillFrom: '2026-01-01' });
}

const zones = (z1: number, z2: number, z3: number, z4: number, z5: number) => ({
	hrTimeInZone_1: z1 * 60,
	hrTimeInZone_2: z2 * 60,
	hrTimeInZone_3: z3 * 60,
	hrTimeInZone_4: z4 * 60,
	hrTimeInZone_5: z5 * 60
});
const manual = (id: string, startMs: number, over: Partial<typeof sessions.$inferInsert> = {}) =>
	db
		.insert(sessions)
		.values({ id, userId: ME, sport: 'run', startTime: new Date(startMs), durationMin: 30, distanceMeters: 5000, rpe: 5, srpe: 150, createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over })
		.run();
const lift = (id: string, startMs: number, sets: Array<[string, number, number, ('working' | 'warmup')?]>) =>
	createStrengthSession(
		db,
		ME,
		{
			id,
			startMs,
			durationMin: 40,
			durationSource: 'athlete',
			rpe: 7,
			notes: null,
			sets: sets.map(([exerciseId, reps, weightKg, type = 'working']) => ({ exerciseId, reps, weightKg, rpe: null, type }))
		},
		new Date(NOW)
	);

describe('the running page', () => {
	it('charts twelve weeks ending with this one, with the watch\'s zones as intensity', async () => {
		await sync({
			activities: [
				// This week: 40 min, of which 6 moderate and 4 hard.
				watchActivity({ startMs: daysAgo(1), minutes: 40, distance: 8000, averageHR: 150, ...zones(10, 20, 6, 3, 1) }),
				// Last week: the heart rate never reached zone 1.
				watchActivity({ startMs: daysAgo(8), minutes: 30, distance: 3000, averageHR: 95, ...zones(0, 0, 0, 0, 0) }),
				// Not a run.
				watchActivity({ startMs: daysAgo(2), typeKey: 'cycling', minutes: 60, distance: 20000, averageHR: 120 })
			]
		});
		// Typed in by hand, so no zones: last week too.
		manual('by-hand', daysAgo(9), { durationMin: 25, distanceMeters: 4000 });

		const page = loadCardioPage(db, ME, NOW, 'run')!;
		expect(page.weeks.length).toBe(12);
		expect(page.weeks.at(-1)).toMatchObject({ from: '2026-11-23', sessions: 1, minutes: 40, meters: 8000, easyMin: 30, moderateMin: 6, hardMin: 4, unzonedMin: 0 });
		expect(page.weeks.at(-2)).toMatchObject({ from: '2026-11-16', sessions: 2, minutes: 55, meters: 7000, easyMin: 30, unzonedMin: 25 });
		expect(page.weeks[0]).toMatchObject({ from: '2026-09-07', sessions: 0, minutes: 0 });
		// Usual: the four complete weeks before this one, three of them empty.
		expect(page.usual).toEqual({ minutes: 55 / 4, meters: 7000 / 4 });
		expect(page.recent.map((s) => s.durationMin)).toEqual([40, 30, 25]);

		expect(loadCardioPage(db, ME, NOW, 'bike')!.weeks.at(-1)).toMatchObject({ sessions: 1, minutes: 60 });
	});

	it('leaves out deleted sessions, sessions older than the chart, and other athletes', () => {
		manual('kept', daysAgo(3));
		manual('gone', daysAgo(4));
		deleteCardioSession(db, ME, 'gone', new Date(NOW));
		manual('old', NOW - 100 * DAY);
		manual('theirs', daysAgo(3), { userId: OTHER });

		const page = loadCardioPage(db, ME, NOW, 'run')!;
		expect(page.weeks.reduce((n, w) => n + w.sessions, 0)).toBe(1);
		expect(page.recent.map((s) => s.id)).toEqual(['kept']);
		expect(loadCardioPage(db, 'nobody', NOW, 'run')).toBeNull();
	});

	it('shows no more than the five latest sessions', () => {
		for (let i = 0; i < 8; i++) manual(`run-${i}`, daysAgo(i + 1));
		expect(loadCardioPage(db, ME, NOW, 'run')!.recent.map((s) => s.id)).toEqual(['run-0', 'run-1', 'run-2', 'run-3', 'run-4']);
	});

	it('gives the watch\'s VO2 max for the last year, oldest first, running and cycling apart', () => {
		const reading = (day: string, vo2max: number | null, vo2maxCycling: number | null = null, userId = ME) =>
			db.insert(dailyReadings).values({ userId, day, vo2max, vo2maxCycling, source: 'garmin', updatedAt: new Date(NOW) }).run();
		reading('2026-09-27', 45.2);
		reading('2026-03-02', 47);
		reading('2026-10-01', null, 51);
		reading('2025-01-01', 60);
		reading('2026-11-01', 99, null, OTHER);

		expect(loadCardioPage(db, ME, NOW, 'run')!.vo2).toEqual([
			{ day: '2026-03-02', value: 47 },
			{ day: '2026-09-27', value: 45.2 }
		]);
		expect(loadCardioPage(db, ME, NOW, 'bike')!.vo2).toEqual([{ day: '2026-10-01', value: 51 }]);
		expect(loadCardioPage(db, ME, NOW, 'swim')!.vo2).toEqual([]);
	});
});

describe('the lifting page', () => {
	it('counts logged sessions and watch-only activities by week, apart', async () => {
		lift('logged-this-week', daysAgo(2), [['back-squat', 5, 100], ['back-squat', 5, 100], ['bench-press', 5, 80]]);
		await sync({
			activities: [
				// Days from any logged session: watch only.
				watchActivity({ startMs: daysAgo(9), typeKey: 'strength_training', minutes: 25 }),
				watchActivity({ startMs: daysAgo(200), typeKey: 'strength_training', minutes: 30 }),
				// The same gym visit as the logged session: paired, so not counted again.
				watchActivity({ startMs: daysAgo(2) - 5 * 60_000, typeKey: 'strength_training', minutes: 50 })
			]
		});

		const page = loadLiftingPage(db, ME, NOW)!;
		expect(page.weeks.length).toBe(12);
		expect(page.weeks.at(-1)).toMatchObject({ from: '2026-11-23', logged: 1, watchOnly: 0, sets: 3 });
		expect(page.weeks.at(-2)).toMatchObject({ from: '2026-11-16', logged: 0, watchOnly: 1, sets: 0, minutes: 25 });
		expect(page.usual).toEqual({ sessions: 0.25, sets: 0 });
		// Over all time, not only the weeks charted.
		expect(page.watchOnly).toEqual({ count: 2, estimated: 2, firstMs: daysAgo(200), lastMs: daysAgo(9) });
	});

	it('lists the last week\'s hard sets by muscle, most first', () => {
		lift('legs', daysAgo(1), [['back-squat', 5, 100], ['back-squat', 5, 100], ['back-squat', 5, 100], ['bench-press', 5, 80]]);
		const { muscles } = loadLiftingPage(db, ME, NOW)!;
		expect(muscles.length).toBeGreaterThan(1);
		expect(muscles[0].sets).toBeGreaterThanOrEqual(muscles[1].sets);
		expect(muscles.map((m) => m.region)).toContain('quads');
		expect(muscles.map((m) => m.region)).not.toContain('systemic');
		expect(muscles.find((m) => m.region === 'quads')!.label).toBe('Quads');
		expect(muscles.every((m) => m.sets > 0)).toBe(true);
	});

	it('lists muscles only: whole-body work has no muscle to be listed under', () => {
		const wholeBody = db.select().from(exercises).all().find((e) => e.region === 'systemic' && e.customByUserId === null)!;
		lift('conditioning', daysAgo(1), [[wholeBody.id, 10, 0], [wholeBody.id, 10, 0], ['back-squat', 5, 100]]);
		const regions = loadLiftingPage(db, ME, NOW)!.muscles.map((m) => m.region);
		expect(regions).toContain('quads');
		expect(regions).not.toContain('systemic');
	});

	it('says nothing about muscles after a week without lifting', () => {
		lift('old', daysAgo(20), [['back-squat', 5, 100]]);
		expect(loadLiftingPage(db, ME, NOW)!.muscles).toEqual([]);
	});

	it('lists every lift logged, the latest first, with its last top set and best estimate', () => {
		lift('first', daysAgo(10), [['back-squat', 5, 60, 'warmup'], ['back-squat', 5, 100], ['back-squat', 3, 110]]);
		lift('second', daysAgo(3), [['back-squat', 5, 105], ['back-squat', 5, 102.5], ['bench-press', 8, 70]]);
		lift('third', daysAgo(1), [['bench-press', 5, 80]]);

		const { lifts } = loadLiftingPage(db, ME, NOW)!;
		expect(lifts.map((l) => l.exerciseId)).toEqual(['bench-press', 'back-squat']);
		expect(lifts[0]).toMatchObject({ name: 'Barbell Bench Press', sessions: 2, lastMs: daysAgo(1), lastTop: { reps: 5, weightKg: 80 } });
		expect(lifts[1]).toMatchObject({ name: 'Back Squat', sessions: 2, lastMs: daysAgo(3), lastTop: { reps: 5, weightKg: 105 } });
		// Brzycki: 105 x 5 is 118.1; 110 x 3 is 116.5.
		expect(lifts[1].bestE1rmKg).toBeCloseTo(118.1, 1);
	});

	it('names no top set for a lift that was only warmed up, however heavy the warm-up', () => {
		lift('warm', daysAgo(1), [['back-squat', 5, 140, 'warmup'], ['bench-press', 5, 60, 'warmup'], ['bench-press', 5, 50]]);
		const { lifts } = loadLiftingPage(db, ME, NOW)!;
		expect(lifts.find((l) => l.exerciseId === 'back-squat')).toMatchObject({ lastTop: null, bestE1rmKg: null });
		// The working set is the top set, not the heavier warm-up before it.
		expect(lifts.find((l) => l.exerciseId === 'bench-press')!.lastTop).toEqual({ reps: 5, weightKg: 50 });
	});

	it('is empty, not broken, for an athlete who has logged nothing', () => {
		expect(loadLiftingPage(db, ME, NOW)).toMatchObject({ muscles: [], lifts: [], watchOnly: null });
		expect(loadLiftingPage(db, 'nobody', NOW)).toBeNull();
	});
});

describe('one lift', () => {
	it('has its records, its estimate by session, its rep maxes and its history', () => {
		lift('first', daysAgo(10), [['back-squat', 5, 60, 'warmup'], ['back-squat', 5, 100], ['back-squat', 3, 110]]);
		lift('second', daysAgo(3), [['back-squat', 5, 105]]);
		lift('other', daysAgo(2), [['bench-press', 5, 80]]);

		const page = loadLiftPage(db, ME, 'back-squat')!;
		expect(page).toMatchObject({ name: 'Back Squat', bodyweight: false });
		expect(page.records).toMatchObject({ sessions: 2, workingSets: 3, heaviest: { valueKg: 110, reps: 3, dateMs: daysAgo(10) } });
		expect(page.e1rm.map((p) => p.dateMs)).toEqual([daysAgo(10), daysAgo(3)]);
		expect(page.repMaxes).toEqual([
			{ reps: 3, weightKg: 110, dateMs: daysAgo(10) },
			{ reps: 5, weightKg: 105, dateMs: daysAgo(3) }
		]);
		expect(page.history.map((e) => e.sessionId)).toEqual(['second', 'first']);
		expect(page.history[1].sets.map((s) => [s.type, s.reps, s.weightKg])).toEqual([
			['warmup', 5, 60],
			['working', 5, 100],
			['working', 3, 110]
		]);
	});

	it('is not there for a lift never logged, or for another athlete\'s log or exercise', () => {
		lift('mine', daysAgo(1), [['back-squat', 5, 100]]);
		expect(loadLiftPage(db, ME, 'bench-press')).toBeNull();
		expect(loadLiftPage(db, ME, 'no-such-lift')).toBeNull();
		expect(loadLiftPage(db, OTHER, 'back-squat')).toBeNull();
	});
});
