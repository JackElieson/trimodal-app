// The Garmin sync end to end, against a stand-in for Garmin and a real
// (in-memory) database.

import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { estimatedRpe } from '../../src/lib/core/load/load-math.ts';
import type { StrengthSessionInput } from '../../src/lib/logger/wire.ts';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import {
	dailyReadings,
	garminActivities,
	garminSync,
	profiles,
	sessions,
	strengthSessions,
	users,
	weightEntries
} from '../../src/lib/server/db/schema.ts';
import { seedExerciseLibrary } from '../../src/lib/server/db/seed.ts';
import { GarminClient, GarminError } from '../../src/lib/server/garmin/client.ts';
import { DETAILS_PER_SYNC, garminCounts, syncGarmin } from '../../src/lib/server/garmin/sync.ts';
import { deleteCardioSession, setCardioEffort, setSessionLength } from '../../src/lib/server/sessions.ts';
import { confirmLiftLength, settleLiftLengths } from '../../src/lib/server/lift-lengths.ts';
import {
	createStrengthSession,
	deleteStrengthSession,
	getStrengthSession,
	updateStrengthSession
} from '../../src/lib/server/strength.ts';
import { fakeGarmin, watchActivity, type FakeGarminData } from './fake-garmin.ts';

const ME = 'athlete-1';
const KEY = 'a-personal-api-key-0123456789';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// Thursday 26 Nov 2026, 10:00 in Denver.
const NOW = Date.UTC(2026, 10, 26, 17, 0, 0);
const at = (daysAgo: number, hourUtc = 14) =>
	Date.UTC(2026, 10, 26 - daysAgo, hourUtc, 0, 0);

let db: AppDb;

beforeEach(() => {
	db = openDatabase(':memory:');
	seedExerciseLibrary(db);
	db.insert(users).values({ id: ME, timeZone: 'America/Denver', createdAt: new Date(NOW) }).run();
	db.insert(profiles)
		.values({ userId: ME, birthYear: 1996, createdAt: new Date(NOW), updatedAt: new Date(NOW) })
		.run();
});
afterEach(() => closeDatabase(db));

function setup(data: Partial<FakeGarminData>) {
	const garmin = fakeGarmin({ key: KEY, activities: [], ...data }, () => NOW);
	const slept: number[] = [];
	const client = new GarminClient({
		key: () => KEY,
		fetch: garmin.fetch,
		baseUrl: 'https://garmin.test',
		minIntervalMs: 0,
		now: () => NOW,
		sleep: async (ms) => void slept.push(ms)
	});
	const sync = (nowMs = NOW, backfillFrom?: string) => syncGarmin(db, ME, client, { nowMs, backfillFrom });
	return { garmin, client, sync, slept };
}

const cardio = () => db.select().from(sessions).where(eq(sessions.userId, ME)).all();
const stored = (activityId: unknown) =>
	db
		.select()
		.from(garminActivities)
		.where(and(eq(garminActivities.userId, ME), eq(garminActivities.activityId, String(activityId))))
		.get()!;

describe('what the watch recorded becomes', () => {
	it('imports cardio with an effort estimated from heart rate, and marks it estimated', async () => {
		const run = watchActivity({ startMs: at(2), minutes: 42, distance: 8000, averageHR: 150, maxHR: 171 });
		const { sync } = setup({ activities: [run], zones: [{ sport: 'DEFAULT', maxHeartRateUsed: 190, restingHeartRateUsed: 50 }] });
		const outcome = await sync();

		expect(outcome).toMatchObject({ activitiesSeen: 1, imported: 1, linked: 0 });
		const [session] = cardio();
		const rpe = estimatedRpe({ avgHeartRate: 150, restingHr: 50, maxHr: 190 });
		expect(session).toMatchObject({
			sport: 'run',
			durationMin: 42,
			distanceMeters: 8000,
			source: 'garmin',
			externalId: String(run.activityId),
			avgHeartRate: 150,
			rpe,
			srpe: 42 * rpe,
			rpeEstimated: true,
			rpeSource: 'heartRate',
			// Garmin's zones are not Trimodal's: no zone minutes are invented.
			minutesZ1: null,
			hrHistogram: null
		});
		expect(session.startTime.getTime()).toBe(at(2));
		expect(stored(run.activityId)).toMatchObject({ disposition: 'imported', sessionId: session.id });
	});

	it('keeps everything the watch recorded but only counts training', async () => {
		const walk = watchActivity({ startMs: at(5), typeKey: 'walking', minutes: 40, averageHR: 95 });
		const yoga = watchActivity({ startMs: at(4), typeKey: 'yoga', minutes: 30 });
		const blip = watchActivity({ startMs: at(3), minutes: 3 });
		const odd = watchActivity({ startMs: at(2), typeKey: 'wingsuit_flying', minutes: 20 });
		const trail = watchActivity({ startMs: at(1), typeKey: 'trail_running', minutes: 50, averageHR: 155 });
		const lift = watchActivity({ startMs: at(6), typeKey: 'strength_training', minutes: 55 });
		const { sync } = setup({
			activities: [walk, yoga, blip, odd, trail, lift],
			types: [{ key: 'trail_running', parent: 'running' }, { key: 'wingsuit_flying', parent: 'other' }]
		});
		const outcome = await sync();

		expect(outcome).toMatchObject({ activitiesSeen: 6, imported: 2, tooShort: 1, notTraining: 1, unpaired: 1 });
		expect(outcome.unknownTypes).toEqual({ wingsuit_flying: 1 });
		expect(cardio().map((s) => [s.sport, s.modality]).sort()).toEqual([
			['other', 'walk'],
			['run', null],
			// The lifting nobody logged: a session with no sets (see the block on it below).
			['strength', 'quickLog']
		]);
		expect(stored(lift.activityId).disposition).toBe('unpaired');
		expect(stored(odd.activityId).disposition).toBe('unknownType');
		expect(garminCounts(db, ME)).toMatchObject({ activities: 6, unknownTypes: { wingsuit_flying: 1 } });
		// It never becomes a set-by-set session by itself.
		expect(db.select().from(strengthSessions).all()).toEqual([]);
	});

	it('writes nothing new the second time, and leaves a deleted import deleted', async () => {
		const run = watchActivity({ startMs: at(2), averageHR: 150 });
		const { sync } = setup({ activities: [run] });
		await sync();
		db.update(sessions).set({ deletedAt: new Date(NOW) }).run();
		db.update(garminActivities).set({ disposition: 'new', sessionId: null }).run();

		const again = await sync(NOW + HOUR);
		expect(again.imported).toBe(0);
		expect(cardio().length).toBe(1);
	});

	it('does not count a workout twice when Health already brought it in', async () => {
		const start = at(3);
		const insert = (id: string, over: Partial<typeof sessions.$inferInsert>) =>
			db.insert(sessions).values({
				id, userId: ME, sport: 'run', startTime: new Date(start), durationMin: 30, rpe: 5, srpe: 150,
				source: 'healthkit', externalId: `HK-${id}`, rpeEstimated: true, rpeSource: 'assumed',
				createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over
			}).run();
		insert('guessed', {});
		insert('mine', { startTime: new Date(at(2)), rpe: 9, srpe: 270, rpeEstimated: false, rpeSource: 'athlete' });

		const { sync } = setup({
			activities: [
				watchActivity({ startMs: start + 20_000, minutes: 30, averageHR: 160 }),
				watchActivity({ startMs: at(2), minutes: 30, averageHR: 120 })
			],
			zones: [{ sport: 'DEFAULT', maxHeartRateUsed: 190, restingHeartRateUsed: 50 }]
		});
		const outcome = await sync();

		expect(outcome).toMatchObject({ imported: 0, linked: 2, reestimated: 1 });
		expect(cardio().length).toBe(2);
		const guessed = cardio().find((s) => s.id === 'guessed')!;
		const rpe = estimatedRpe({ avgHeartRate: 160, restingHr: 50, maxHr: 190 });
		// The guess is replaced by the watch's evidence; the row stays Health's.
		expect(guessed).toMatchObject({ avgHeartRate: 160, rpe, srpe: 30 * rpe, rpeSource: 'heartRate', source: 'healthkit' });
		// An effort the athlete gave is theirs.
		expect(cardio().find((s) => s.id === 'mine')).toMatchObject({ rpe: 9, srpe: 270, avgHeartRate: null });
	});

	it('reads every page of a long history', async () => {
		const activities = Array.from({ length: 230 }, (_, i) =>
			watchActivity({ startMs: NOW - (i + 1) * 9 * HOUR, minutes: 20, averageHR: 140 })
		);
		const { sync, garmin } = setup({ activities });
		const outcome = await sync(NOW, '2026-08-01');
		expect(outcome.activitiesSeen).toBe(230);
		expect(cardio().length).toBe(230);
		expect(garmin.calls.filter((c) => c.includes('/search/activities')).length).toBe(3);
	});

	it('goes back only as far as asked, then only re-reads the last week', async () => {
		const old = watchActivity({ startMs: at(100), averageHR: 140 });
		const recent = watchActivity({ startMs: at(10), averageHR: 140 });
		const { sync, garmin } = setup({ activities: [old, recent] });

		expect((await sync()).imported).toBe(1); // the default 90 days
		const second = await sync(NOW + DAY);
		expect(second.imported).toBe(0);
		const lastSearch = garmin.calls.filter((c) => c.includes('/search/activities')).at(-1)!;
		expect(lastSearch).toContain('startDate=2026-11-19');

		// Asking for more history later widens the range once.
		expect((await sync(NOW + 2 * DAY, '2026-01-01')).imported).toBe(1);
		expect(db.select().from(garminSync).get()!.backfillFrom).toBe('2026-01-01');
	});
});

describe('the effort given on the watch', () => {
	const run = (daysAgo: number, over: Record<string, unknown> = {}) =>
		watchActivity({ startMs: at(daysAgo), minutes: 40, distance: 8000, averageHR: 150, ...over });

	it('replaces the estimate, and the session stops being an estimate', async () => {
		const rated = run(2);
		const unrated = run(1);
		const { sync } = setup({ activities: [rated, unrated], ratings: { [String(rated.activityId)]: { rpe: 70, feel: 75 } } });
		const outcome = await sync();
		expect(outcome.ratedOnWatch).toBe(1);
		expect(outcome.warnings).toEqual([]);

		const session = cardio().find((s) => s.externalId === String(rated.activityId))!;
		expect(session).toMatchObject({ rpe: 7, srpe: 280, rpeEstimated: false, rpeSource: 'watch' });
		expect(stored(rated.activityId)).toMatchObject({ watchRpe: 7, watchFeel: 75 });
		// The other keeps its heart-rate estimate, and is marked as looked at.
		expect(cardio().find((s) => s.externalId === String(unrated.activityId))).toMatchObject({
			rpeEstimated: true,
			rpeSource: 'heartRate'
		});
		expect(stored(unrated.activityId)).toMatchObject({ watchRpe: null });
		expect(stored(unrated.activityId).detailCheckedAt).not.toBeNull();
	});

	it('asks for each activity once, however often the sync runs', async () => {
		const { sync, garmin } = setup({ activities: [run(2), run(1)] });
		await sync();
		const detail = () => garmin.calls.filter((c) => /\/activity-service\/activity\/\d+$/.test(c)).length;
		expect(detail()).toBe(2);
		await sync(NOW + HOUR);
		expect(detail()).toBe(2);
	});

	it('never overrules a rating given in the app', async () => {
		const activity = run(1);
		const data = { activities: [activity], ratings: {} as Record<string, { rpe: number }> };
		const { sync } = setup(data);
		await sync();
		const [session] = cardio();
		setCardioEffort(db, ME, session.id, 9, new Date(NOW));
		// The watch's rating turns up afterwards (the page is read again).
		data.ratings[String(activity.activityId)] = { rpe: 30 };
		db.update(garminActivities).set({ detailCheckedAt: null }).run();
		const outcome = await sync(NOW + HOUR);
		expect(outcome.ratedOnWatch).toBe(0);
		expect(cardio()[0]).toMatchObject({ rpe: 9, rpeSource: 'athlete' });
		expect(stored(activity.activityId).watchRpe).toBe(3);
	});

	it('reaches a session Health had already brought in', async () => {
		const activity = run(1);
		db.insert(sessions)
			.values({
				id: 'from-health',
				userId: ME,
				sport: 'run',
				startTime: new Date(at(1)),
				durationMin: 40,
				rpe: 4,
				srpe: 160,
				rpeEstimated: true,
				rpeSource: 'heartRate',
				source: 'healthkit',
				externalId: 'hk-1',
				avgHeartRate: 150,
				createdAt: new Date(NOW),
				updatedAt: new Date(NOW)
			})
			.run();
		const { sync } = setup({ activities: [activity], ratings: { [String(activity.activityId)]: { rpe: 60 } } });
		const outcome = await sync();
		expect(outcome).toMatchObject({ imported: 0, linked: 1, ratedOnWatch: 1 });
		expect(cardio()).toMatchObject([{ id: 'from-health', rpe: 6, srpe: 240, rpeEstimated: false, rpeSource: 'watch' }]);
	});

	it('works through a long history a hundred at a time, newest first', async () => {
		const many = Array.from({ length: DETAILS_PER_SYNC + 5 }, (_, i) =>
			watchActivity({ startMs: at(1) - i * 3 * HOUR, minutes: 30, averageHR: 140 })
		);
		const { sync } = setup({ activities: many });
		await sync(NOW, '2026-01-01');
		const unread = () => db.select().from(garminActivities).all().filter((a) => a.detailCheckedAt === null);
		expect(unread().length).toBe(5);
		// The five left are the oldest.
		const oldest = [...many].sort((a, b) => String(a.startTimeGMT).localeCompare(String(b.startTimeGMT))).slice(0, 5);
		expect(unread().map((a) => a.activityId).sort()).toEqual(oldest.map((a) => String(a.activityId)).sort());
		await sync(NOW + HOUR);
		expect(unread().length).toBe(0);
	});

	it('is a warning, not a failure, when Garmin refuses the page', async () => {
		const activity = run(1);
		const { sync, garmin } = setup({ activities: [activity] });
		garmin.stumble(`/activity-service/activity/${activity.activityId}`, 404);
		const outcome = await sync();
		expect(outcome.imported).toBe(1);
		expect(outcome.warnings.join(' ')).toContain('Activity ratings');
		expect(stored(activity.activityId).detailCheckedAt).toBeNull();
	});
});

describe('daily readings', () => {
	const data = {
		summaries: [
			{ calendarDate: '2026-11-25', heartRate: { restingValue: 52 }, bodyBattery: { maxValue: 90, minValue: 30 }, calories: { burnedTotal: 2800, burnedActive: 900, burnedResting: 1900 } },
			{ calendarDate: '2026-11-26', heartRate: { restingValue: 51 } }
		],
		hrv: [{ calendarDate: '2026-11-26', lastNightAvg: 48, weeklyAvg: 46, status: 'BALANCED', baseline: { balancedLow: 41, balancedUpper: 55 } }],
		sleep: [{ calendarDate: '2026-11-26', sleepTimeSeconds: 25_920, sleepScores: { overall: { value: 81 } } }],
		vo2: [{ generic: { calendarDate: '2026-11-24', vo2MaxPreciseValue: 52.3 } }],
		weights: [{ calendarDate: '2026-11-25', weight: 81.4, timestampGMT: at(1) }]
	};

	it('are stored a day to a row, from every source at once', async () => {
		const { sync } = setup(data);
		const outcome = await sync();
		expect(outcome).toMatchObject({ daysRead: 3, weighIns: 1, warnings: [] });
		const day = (iso: string) => db.select().from(dailyReadings).where(eq(dailyReadings.day, iso)).get()!;
		expect(day('2026-11-26')).toMatchObject({
			restingHr: 51, hrvLastNight: 48, hrvBalancedLow: 41, hrvBalancedUpper: 55, hrvStatus: 'balanced',
			sleepSeconds: 25_920, sleepScore: 81, bodyBatteryHigh: null
		});
		expect(day('2026-11-25')).toMatchObject({ restingHr: 52, bodyBatteryHigh: 90, kcalTotal: 2800 });
		expect(day('2026-11-24').vo2max).toBe(52.3);
		expect(db.select().from(weightEntries).all()).toMatchObject([{ weightKg: 81.4, day: '2026-11-25', source: 'garmin' }]);
	});

	it('never replace a reading with nothing, and never store a weigh-in twice', async () => {
		const later = structuredClone(data);
		const { sync } = setup(later);
		await sync();
		// Garmin revises recent days; a field it now leaves empty is not a zero.
		later.summaries[1] = { calendarDate: '2026-11-26', heartRate: { restingValue: null as unknown as number } };
		later.hrv.length = 0;
		const again = await sync(NOW + HOUR);
		expect(again.weighIns).toBe(0);
		expect(db.select().from(dailyReadings).where(eq(dailyReadings.day, '2026-11-26')).get()).toMatchObject({
			restingHr: 51,
			hrvLastNight: 48
		});
	});

	it('stay within the ranges Garmin allows over a year of history', async () => {
		const { sync, garmin } = setup(data);
		const outcome = await sync(NOW, '2025-06-01');
		// Nothing was refused: every range asked for was within its cap.
		expect(outcome.warnings).toEqual([]);
		expect(garmin.calls.filter((c) => c.includes('/hrv/daily/')).length).toBe(14);
		expect(garmin.calls.filter((c) => c.includes('dailysummaries')).length).toBe(2);
		// A year at most, however far back the activities go.
		expect(garmin.calls.find((c) => c.includes('dailySleep'))).toContain('startDate=2025-11-26');
	});

	it('take the watch\'s heart-rate anchors without overruling what was typed', async () => {
		db.update(profiles).set({ restingHr: 44 }).run();
		const run = watchActivity({ startMs: at(2), minutes: 30, averageHR: 150 });
		const { sync } = setup({ ...data, activities: [run], zones: [{ sport: 'DEFAULT', maxHeartRateUsed: 188, restingHeartRateUsed: 52 }] });
		await sync();
		expect(db.select().from(profiles).get()).toMatchObject({ restingHr: 44, measuredRestingHr: 52, maxHr: null, measuredMaxHr: 188 });
		expect(cardio()[0].rpe).toBe(estimatedRpe({ avgHeartRate: 150, restingHr: 44, maxHr: 188 }));
	});

	it('fall back to the latest measured resting rate when the watch names none', async () => {
		const { sync } = setup(data);
		await sync();
		expect(db.select().from(profiles).get()!.measuredRestingHr).toBe(51);
	});
});

describe('when Garmin does not cooperate', () => {
	it('says the key was refused', async () => {
		const garmin = fakeGarmin({ key: 'the-real-key-0123456789', activities: [] });
		const client = new GarminClient({ key: () => KEY, fetch: garmin.fetch, baseUrl: 'https://garmin.test', minIntervalMs: 0 });
		await expect(syncGarmin(db, ME, client, { nowMs: NOW })).rejects.toMatchObject({ failure: 'keyRefused' });
		await expect(client.verifyKey()).rejects.toBeInstanceOf(GarminError);
	});

	it('says there is no key', async () => {
		const client = new GarminClient({ key: () => null, fetch: fakeGarmin({ key: KEY, activities: [] }).fetch, minIntervalMs: 0 });
		await expect(client.get('/x')).rejects.toMatchObject({ failure: 'noKey' });
	});

	it('exchanges the key once a sync, and again when a token stops working', async () => {
		const { sync, garmin } = setup({ activities: [watchActivity({ startMs: at(1) })] });
		await sync();
		expect(garmin.tokensIssued()).toBe(1);
		garmin.revokeTokens();
		await sync(NOW + HOUR);
		expect(garmin.tokensIssued()).toBe(2);
	});

	it('waits and tries again when told to slow down', async () => {
		const { sync, garmin, slept } = setup({ activities: [watchActivity({ startMs: at(1), averageHR: 140 })] });
		garmin.stumble('/activitylist-service', 429);
		garmin.stumble('/activitylist-service', 503);
		expect((await sync()).imported).toBe(1);
		expect(slept.length).toBe(2);
		expect(slept.every((ms) => ms >= 4000)).toBe(true);
	});

	it('gives up on a Garmin that keeps refusing, without writing a half-finished state', async () => {
		const { sync, garmin } = setup({ activities: [watchActivity({ startMs: at(1) })] });
		for (let i = 0; i < 4; i++) garmin.stumble('/activitylist-service', 429);
		await expect(sync()).rejects.toMatchObject({ failure: 'throttled' });
		expect(db.select().from(garminSync).get()!.lastSuccessAt).toBeNull();
	});

	it('carries on when one kind of reading is refused, and says so', async () => {
		const { sync, garmin } = setup({ summaries: [{ calendarDate: '2026-11-26', heartRate: { restingValue: 51 } }] });
		garmin.stumble('/hrv-service', 400);
		const outcome = await sync();
		expect(outcome.daysRead).toBe(1);
		expect(outcome.warnings.length).toBe(1);
		expect(outcome.warnings[0]).toMatch(/^HRV: /);
	});

	it('paces itself: no two requests start within a second', async () => {
		let clock = NOW;
		const starts: number[] = [];
		const garmin = fakeGarmin({ key: KEY, activities: [] }, () => clock);
		const client = new GarminClient({
			key: () => KEY,
			fetch: (async (...args: Parameters<typeof fetch>) => {
				starts.push(clock);
				clock += 120; // a request takes a moment
				return garmin.fetch(...args);
			}) as typeof fetch,
			baseUrl: 'https://garmin.test',
			now: () => clock,
			sleep: async (ms) => void (clock += ms)
		});
		await syncGarmin(db, ME, client, { nowMs: NOW });
		expect(starts.length).toBeGreaterThan(5);
		for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(1000);
	});
});

describe('lifting the watch recorded and nobody logged', () => {
	const strength = (daysAgo: number, minutes: number, over: Record<string, unknown> = {}) =>
		watchActivity({ startMs: at(daysAgo, 23), typeKey: 'strength_training', minutes, averageHR: 110, ...over });
	const logged = (id: string, startMs: number, rpe: number): StrengthSessionInput => ({
		id,
		startMs,
		durationMin: 20,
		rpe,
		notes: null,
		sets: [{ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' }]
	});
	const watchLifts = () => cardio().filter((s) => s.sport === 'strength' && s.deletedAt === null);
	const rateThree = () => {
		// Three rated sessions, weeks from any watch activity: the athlete's usual is 8.
		for (const [i, rpe] of [7, 8, 9].entries()) {
			createStrengthSession(db, ME, logged(`rated-${i}`, at(40 + i), rpe), new Date(NOW));
		}
	};

	it('becomes a session with no sets, at the watch\'s length and the athlete\'s usual rating', async () => {
		rateThree();
		const activity = strength(2, 24);
		const outcome = await setup({ activities: [activity] }).sync();
		expect(outcome).toMatchObject({ unpaired: 1, watchOnlyLifts: 1 });
		expect(watchLifts()).toMatchObject([
			{
				sport: 'strength',
				modality: 'quickLog',
				source: 'garmin',
				externalId: String(activity.activityId),
				durationMin: 24,
				rpe: 8,
				srpe: 192,
				rpeEstimated: true,
				rpeSource: 'usual',
				avgHeartRate: 110
			}
		]);
		expect(stored(activity.activityId)).toMatchObject({ disposition: 'unpaired', sessionId: watchLifts()[0].id });
	});

	it('uses a flat effort, and says so, until the athlete has rated three sessions', async () => {
		await setup({ activities: [strength(2, 24)] }).sync();
		expect(watchLifts()).toMatchObject([{ rpe: 5, srpe: 120, rpeSource: 'assumed', rpeEstimated: true }]);
	});

	it('is not made from a false start, and an hour or more counts as a usual visit', async () => {
		const blip = strength(5, 3);
		const long = strength(4, 99);
		const usual = [strength(8, 20), strength(7, 26), strength(6, 40)];
		await setup({ activities: [blip, long, ...usual] }).sync();
		expect(watchLifts().length).toBe(4);
		expect(watchLifts().find((s) => s.externalId === String(blip.activityId))).toBeUndefined();
		// The middle of 20, 26 and 40.
		expect(watchLifts().find((s) => s.externalId === String(long.activityId))).toMatchObject({ durationMin: 26 });
		// What the watch said is kept beside it.
		expect(stored(long.activityId).timerSec).toBe(99 * 60);
	});

	it('gives way to the sets when they are logged, and comes back if they are deleted', async () => {
		const activity = strength(2, 30);
		const { sync } = setup({ activities: [activity] });
		await sync();
		expect(watchLifts().length).toBe(1);

		// The athlete logs the sets afterwards, starting where the watch did.
		createStrengthSession(db, ME, logged('late', at(2, 23), 8), new Date(NOW));
		expect(watchLifts()).toEqual([]);
		expect(stored(activity.activityId)).toMatchObject({ disposition: 'paired', sessionId: null });
		expect(db.select().from(strengthSessions).all()).toMatchObject([{ id: 'late', durationMin: 30 }]);

		deleteStrengthSession(db, ME, 'late', new Date(NOW));
		expect(watchLifts().length).toBe(1);
		expect(stored(activity.activityId).disposition).toBe('unpaired');
	});

	it('keeps what the athlete did to it: a rating, a length, a deletion', async () => {
		const [a, b, c] = [strength(4, 30), strength(3, 30), strength(2, 99)];
		const { sync } = setup({ activities: [a, b, c] });
		await sync();
		const of = (activity: Record<string, unknown>) => cardio().find((s) => s.externalId === String(activity.activityId))!;

		setCardioEffort(db, ME, of(a).id, 9, new Date(NOW));
		deleteCardioSession(db, ME, of(b).id, new Date(NOW));
		setSessionLength(db, ME, of(c).id, 99, new Date(NOW));
		await sync(NOW + HOUR);
		settleLiftLengths(db, ME, new Date(NOW + HOUR));

		expect(of(a)).toMatchObject({ rpe: 9, rpeEstimated: false, rpeSource: 'athlete' });
		expect(of(b).deletedAt).not.toBeNull();
		expect(of(c)).toMatchObject({ durationMin: 99, srpe: 99 * 5 });
		expect(cardio().filter((s) => s.sport === 'strength').length).toBe(3);
	});

	it('counts a rating given to one toward the usual rating of the next', async () => {
		const first = [strength(9, 30), strength(8, 30), strength(7, 30)];
		const data = { activities: [...first] };
		const { sync } = setup(data);
		await sync();
		for (const s of watchLifts()) setCardioEffort(db, ME, s.id, 7, new Date(NOW));
		const next = strength(1, 30);
		data.activities.push(next);
		await sync(NOW + HOUR);
		expect(cardio().find((s) => s.externalId === String(next.activityId))).toMatchObject({ rpe: 7, rpeSource: 'usual' });
	});

	it('takes a rating given on the watch over the usual one', async () => {
		rateThree();
		const activity = strength(2, 30);
		await setup({ activities: [activity], ratings: { [String(activity.activityId)]: { rpe: 60 } } }).sync();
		expect(watchLifts()).toMatchObject([{ rpe: 6, srpe: 180, rpeEstimated: false, rpeSource: 'watch' }]);
	});

	it('does not swallow a run that arrives later and shares its minutes', async () => {
		// The Strength activity reaches Garmin first and becomes a session.
		const lifting = strength(2, 50);
		const data = { activities: [lifting] };
		const { sync } = setup(data);
		await sync();
		expect(watchLifts().length).toBe(1);

		// A run started twenty minutes into it turns up on the next sync. Two
		// activities are two workouts: it is added, not matched to the lifting.
		const run = watchActivity({ startMs: at(2, 23) + 20 * MIN, minutes: 30, distance: 5000, averageHR: 150 });
		data.activities.push(run);
		const outcome = await sync(NOW + HOUR);
		expect(outcome).toMatchObject({ imported: 1, linked: 0 });
		expect(cardio().map((s) => s.sport).sort()).toEqual(['run', 'strength']);
	});

	it('does not take its own estimates for the athlete\'s ratings', async () => {
		// Three watch-only sessions at the flat default are not three ratings of 5.
		const data = { activities: [strength(9, 30), strength(8, 30), strength(7, 30)] };
		const { sync } = setup(data);
		await sync();
		const next = strength(1, 30);
		data.activities.push(next);
		await sync(NOW + HOUR);
		expect(cardio().find((s) => s.externalId === String(next.activityId))).toMatchObject({ rpe: 5, rpeSource: 'assumed' });
	});

	it('is made once, however often the pass runs', async () => {
		const { sync } = setup({ activities: [strength(2, 30)] });
		await sync();
		await sync(NOW + HOUR);
		settleLiftLengths(db, ME, new Date(NOW));
		expect(cardio().filter((s) => s.sport === 'strength').length).toBe(1);
	});
});

describe('how long a lifting session is counted as', () => {
	const lift = (over: Partial<StrengthSessionInput> = {}): StrengthSessionInput => ({
		id: 'lift-a',
		startMs: at(3, 23),
		durationMin: 16,
		rpe: 8,
		notes: null,
		sets: Array.from({ length: 6 }, () => ({ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' as const })),
		...over
	});
	const header = (id: string) => db.select().from(strengthSessions).where(eq(strengthSessions.id, id)).get()!;

	it('takes the watch\'s time for the visit and keeps what was logged', async () => {
		createStrengthSession(db, ME, lift(), new Date(NOW));
		const visit = watchActivity({ startMs: at(3, 23) - 40 * MIN, typeKey: 'strength_training', minutes: 55, averageHR: 112 });
		const { sync } = setup({ activities: [visit] });
		const outcome = await sync();

		expect(outcome).toMatchObject({ paired: 1, unpaired: 0, lengthsChanged: 1, imported: 0 });
		expect(header('lift-a')).toMatchObject({
			durationMin: 55, durationSource: 'watch', loggedDurationMin: 16, srpe: 55 * 8,
			garminActivityId: String(visit.activityId)
		});
		expect(getStrengthSession(db, ME, 'lift-a')).toMatchObject({
			durationMin: 55, durationSource: 'watch', loggedDurationMin: 16, watch: { timerMin: 55, avgHr: 112 }
		});
		expect(stored(visit.activityId).disposition).toBe('paired');
		// Settling again changes nothing.
		expect(settleLiftLengths(db, ME, new Date(NOW))).toBe(0);
	});

	it('pairs a session saved after the watch has already synced', async () => {
		const { sync } = setup({ activities: [watchActivity({ startMs: at(3, 23) - 40 * MIN, typeKey: 'strength_training', minutes: 55 })] });
		await sync();
		createStrengthSession(db, ME, lift(), new Date(NOW));
		expect(header('lift-a')).toMatchObject({ durationMin: 55, durationSource: 'watch', loggedDurationMin: 16 });
	});

	it('never replaces a length the athlete typed', async () => {
		createStrengthSession(db, ME, lift({ durationMin: 70, durationSource: 'athlete' }), new Date(NOW));
		const { sync } = setup({ activities: [watchActivity({ startMs: at(3, 23) - 40 * MIN, typeKey: 'strength_training', minutes: 55 })] });
		await sync();
		expect(header('lift-a')).toMatchObject({ durationMin: 70, durationSource: 'athlete', loggedDurationMin: null, srpe: 560 });
		// Still linked to the visit, for its heart rate.
		expect(header('lift-a').garminActivityId).not.toBeNull();
	});

	it('counts a clock that was left running at what the sets explain, until told it was real', () => {
		const forgotten = lift({ id: 'forgot', durationMin: 398, rpe: 7, sets: lift().sets.slice(0, 2) });
		createStrengthSession(db, ME, forgotten, new Date(NOW));
		expect(header('forgot')).toMatchObject({ durationMin: 5, durationSource: 'estimate', loggedDurationMin: 398, srpe: 35 });

		expect(confirmLiftLength(db, ME, 'forgot', null, new Date(NOW))).toBe(true);
		expect(header('forgot')).toMatchObject({ durationMin: 398, durationSource: 'athlete', loggedDurationMin: null, srpe: 2786 });
		// And it stays that way.
		settleLiftLengths(db, ME, new Date(NOW));
		expect(header('forgot').durationMin).toBe(398);
	});

	it('lets the athlete say how long it really was', () => {
		createStrengthSession(db, ME, lift({ id: 'forgot', durationMin: 398, sets: lift().sets.slice(0, 2) }), new Date(NOW));
		confirmLiftLength(db, ME, 'forgot', 45, new Date(NOW));
		expect(header('forgot')).toMatchObject({ durationMin: 45, durationSource: 'athlete', srpe: 360 });
		expect(confirmLiftLength(db, ME, 'no-such', 45, new Date(NOW))).toBe(false);
	});

	it('shares one visit among the sessions logged in it, and re-shares when one is deleted', async () => {
		const t = at(3, 23);
		createStrengthSession(db, ME, lift({ id: 'a', startMs: t, durationMin: 6, sets: lift().sets.slice(0, 3) }), new Date(NOW));
		createStrengthSession(db, ME, lift({ id: 'b', startMs: t + 10 * MIN, durationMin: 10, sets: lift().sets.slice(0, 3) }), new Date(NOW));
		createStrengthSession(db, ME, lift({ id: 'c', startMs: t + 25 * MIN, durationMin: 398, sets: lift().sets.slice(0, 2) }), new Date(NOW));
		const { sync } = setup({ activities: [watchActivity({ startMs: t - 20 * MIN, typeKey: 'strength_training', minutes: 60 })] });
		await sync();
		expect(['a', 'b', 'c'].map((id) => header(id).durationMin)).toEqual([23, 23, 15]);

		deleteStrengthSession(db, ME, 'c', new Date(NOW));
		expect(['a', 'b'].map((id) => header(id).durationMin)).toEqual([30, 30]);
	});

	it('keeps the evidence a length rests on through an edit that does not change it', async () => {
		createStrengthSession(db, ME, lift(), new Date(NOW));
		const { sync } = setup({ activities: [watchActivity({ startMs: at(3, 23) - 40 * MIN, typeKey: 'strength_training', minutes: 55 })] });
		await sync();
		// The edit form sends the counted length back, marked as typed.
		updateStrengthSession(db, ME, lift({ durationMin: 55, durationSource: 'athlete', rpe: 9 }), new Date(NOW));
		expect(header('lift-a')).toMatchObject({ durationMin: 55, durationSource: 'watch', loggedDurationMin: 16, srpe: 495 });
		// Typing a different length makes it the athlete's.
		updateStrengthSession(db, ME, lift({ durationMin: 62, durationSource: 'athlete', rpe: 9 }), new Date(NOW));
		expect(header('lift-a')).toMatchObject({ durationMin: 62, durationSource: 'athlete', loggedDurationMin: null, srpe: 558 });
	});
});
