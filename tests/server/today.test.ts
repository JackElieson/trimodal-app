// The Today summary, from rows in a real (in-memory) database.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import { dailyReadings, profiles, sessions, users } from '../../src/lib/server/db/schema.ts';
import { seedExerciseLibrary } from '../../src/lib/server/db/seed.ts';
import { loadSnapshot } from '../../src/lib/server/logger-context.ts';
import { createStrengthSession } from '../../src/lib/server/strength.ts';
import { loadToday } from '../../src/lib/server/today.ts';

const ME = 'athlete-1';
// Thursday 26 Nov 2026, 10:00 in Denver. The week began on Monday the 23rd.
const NOW = Date.UTC(2026, 10, 26, 17, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let db: AppDb;
beforeEach(() => {
	db = openDatabase(':memory:');
	seedExerciseLibrary(db);
	db.insert(users).values({ id: ME, timeZone: 'America/Denver', createdAt: new Date(NOW) }).run();
});
afterEach(() => closeDatabase(db));

let n = 0;
const cardio = (daysAgo: number, over: Partial<typeof sessions.$inferInsert> = {}) =>
	db.insert(sessions).values({
		id: `c${n++}`, userId: ME, sport: 'run', startTime: new Date(NOW - daysAgo * DAY), durationMin: 40,
		distanceMeters: 8000, rpe: 5, srpe: 200, createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over
	}).run();
const lift = (daysAgo: number, sets: number, durationMin = 50) =>
	createStrengthSession(db, ME, {
		id: `l${n++}`, startMs: NOW - daysAgo * DAY, durationMin, durationSource: 'athlete', rpe: 7, notes: null,
		sets: Array.from({ length: sets }, () => ({ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' as const }))
	}, new Date(NOW));
const reading = (day: string, over: Partial<typeof dailyReadings.$inferInsert>) =>
	db.insert(dailyReadings).values({ userId: ME, day, updatedAt: new Date(NOW), ...over }).run();

describe('the Today summary', () => {
	it('is null for an athlete who does not exist, and says so plainly for one with nothing logged', () => {
		expect(loadToday(db, 'nobody', NOW)).toBeNull();
		const empty = loadToday(db, ME, NOW)!;
		expect(empty).toMatchObject({ day: '2026-11-26', hasTraining: false, load: null, recovery: null, unloggedLifts: [] });
		expect(empty.week).toMatchObject({ from: '2026-11-23', sports: [], minutes: 0, usualMinutes: null });
		expect(empty.regions.length).toBe(13);
		expect(empty.regions.some((r) => r.region === ('systemic' as never))).toBe(false);
	});

	it('adds up this week by sport, in the athlete\'s own days', () => {
		cardio(1); // Wednesday
		cardio(2, { distanceMeters: null, durationMin: 30 }); // Tuesday, a treadmill with no distance
		cardio(3, { sport: 'bike', durationMin: 65, distanceMeters: 30_000 }); // Monday
		// Sunday 22:30 in Denver is already Monday in UTC. It belongs to last week.
		cardio(0, { startTime: new Date(Date.UTC(2026, 10, 23, 5, 30)), durationMin: 99 });
		cardio(2, { deletedAt: new Date(NOW), durationMin: 500 });
		lift(1, 6);
		lift(2, 4, 45);

		const { week } = loadToday(db, ME, NOW)!;
		expect(week.sports).toEqual([
			{ sport: 'bike', sessions: 1, minutes: 65, meters: 30_000 },
			{ sport: 'run', sessions: 2, minutes: 70, meters: 8000 }
		]);
		expect(week.lift).toEqual({ sessions: 2, sets: 10, minutes: 95 });
		expect(week.minutes).toBe(230);
		// The four weeks before held one 99-minute session.
		expect(week.usualMinutes).toBe(25);
	});

	it('follows the week the athlete chose to start on', () => {
		db.insert(profiles).values({ userId: ME, weekStart: 7, createdAt: new Date(NOW), updatedAt: new Date(NOW) }).run();
		expect(loadToday(db, ME, NOW)!.week.from).toBe('2026-11-22');
	});

	it('shows last night\'s readings, each from the newest day that has it', () => {
		reading('2026-11-26', { sleepSeconds: 25_920, sleepScore: 81, hrvLastNight: 48, hrvStatus: 'balanced', hrvBalancedLow: 41, hrvBalancedUpper: 55 });
		reading('2026-11-25', { restingHr: 51, sleepSeconds: 20_000, hrvLastNight: 40 });
		for (let d = 1; d <= 9; d++) reading(`2026-11-${String(25 - d).padStart(2, '0')}`, { restingHr: 54 });

		expect(loadToday(db, ME, NOW)!.recovery).toEqual({
			day: '2026-11-26', stale: false, sleepSeconds: 25_920, sleepScore: 81, hrv: 48, hrvStatus: 'balanced',
			hrvBalancedLow: 41, hrvBalancedUpper: 55, restingHr: 51, restingHrUsual: 54
		});
	});

	it('says when the readings are yesterday\'s, and shows nothing once they are older', () => {
		reading('2026-11-25', { restingHr: 51 });
		// Three earlier readings are too few to call anything "usual".
		for (const day of ['2026-11-20', '2026-11-21', '2026-11-22']) reading(day, { restingHr: 60 });
		expect(loadToday(db, ME, NOW)!.recovery).toMatchObject({ day: '2026-11-25', stale: true, restingHr: 51, restingHrUsual: null });
		expect(loadToday(db, ME, NOW + 2 * DAY)!.recovery).toBeNull();
	});

	it('names a muscle the athlete has just loaded, and leaves the rest clear', () => {
		for (let d = 30; d >= 2; d -= 2) cardio(d);
		lift(0, 8);
		const today = loadToday(db, ME, NOW)!;
		expect(today.hasTraining).toBe(true);
		const quads = today.regions.find((r) => r.region === 'quads')!;
		expect(quads.tracked).toBe(true);
		expect(quads.band).not.toBe('fresh');
		expect(today.regions.find((r) => r.region === 'biceps')!.band).toBe('fresh');
		expect(today.load).not.toBeNull();
		expect(today.daysOfData).toBeGreaterThanOrEqual(14);
	});

	it('lists lifting the watch recorded in the last week that still rests on an estimate', () => {
		const watchLift = (id: string, daysAgo: number, over: Partial<typeof sessions.$inferInsert> = {}) =>
			cardio(daysAgo, { id, sport: 'strength', modality: 'quickLog', source: 'garmin', externalId: `g-${id}`, durationMin: 52, distanceMeters: null, rpe: 8, srpe: 416, rpeEstimated: true, rpeSource: 'usual', ...over });
		watchLift('recent', 2);
		watchLift('rated', 3, { rpeEstimated: false, rpeSource: 'athlete' });
		watchLift('old', 10);
		watchLift('gone', 1, { deletedAt: new Date(NOW) });

		const today = loadToday(db, ME, NOW)!;
		expect(today.unloggedLifts).toEqual([{ id: 'recent', startMs: NOW - 2 * DAY, minutes: 52, rpe: 8 }]);
		// It is lifting, so it is counted with the week's lifting, not as a sport of its own.
		expect(today.week.sports).toEqual([]);
		expect(today.week.lift).toEqual({ sessions: 2, sets: 0, minutes: 104 });
	});

	it('travels in the snapshot the phone keeps', () => {
		cardio(1);
		expect(loadSnapshot(db, ME, NOW).today).toEqual(loadToday(db, ME, NOW));
	});
});
