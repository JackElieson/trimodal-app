// What the athlete says about a day, what the watch counted on it, and how
// the two are read together, against a real (in-memory) database.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noNutrients } from '../../src/lib/core/food/nutrients.ts';
import type { DayTotals } from '../../src/lib/core/food/meal.ts';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import { dailyReadings, foodDays, users } from '../../src/lib/server/db/schema.ts';
import { burnedOf, partDaysOf, readingOfDay, saidOf, sayLogged } from '../../src/lib/server/food-days.ts';

const ME = 'athlete-1';
const OTHER = 'athlete-2';
// Thursday 26 Nov 2026, 10:00 in Denver (UTC-7).
const NOW = new Date(Date.UTC(2026, 10, 26, 17, 0, 0));
const TODAY = '2026-11-26';

let db: AppDb;
beforeEach(() => {
	db = openDatabase(':memory:');
	db.insert(users)
		.values([
			{ id: ME, timeZone: 'America/Denver', createdAt: NOW },
			{ id: OTHER, timeZone: 'America/Denver', createdAt: NOW }
		])
		.run();
});
afterEach(() => closeDatabase(db));

const burn = (day: string, kcalTotal: number | null, readAt = NOW, userId = ME) =>
	db.insert(dailyReadings).values({ userId, day, kcalTotal, restingHr: 50, source: 'garmin', updatedAt: readAt }).run();
const totals = (kcal: number, meals = 2): DayTotals => ({ ...noNutrients(), kcal, waterMl: 0, meals });

describe('what the athlete has said about a day', () => {
	it('is kept per day, replaced by what is said next, and gone when taken back', () => {
		sayLogged(db, ME, '2026-11-20', 'part', NOW);
		sayLogged(db, ME, '2026-11-21', 'whole', NOW);
		expect(saidOf(db, ME, '2026-11-01', TODAY)).toEqual(
			new Map([
				['2026-11-20', 'part'],
				['2026-11-21', 'whole']
			])
		);
		sayLogged(db, ME, '2026-11-20', 'whole', NOW);
		expect(saidOf(db, ME, '2026-11-20', '2026-11-20')).toEqual(new Map([['2026-11-20', 'whole']]));
		sayLogged(db, ME, '2026-11-20', null, NOW);
		expect(saidOf(db, ME, '2026-11-01', TODAY)).toEqual(new Map([['2026-11-21', 'whole']]));
		// Nothing is kept for a day once it is taken back: the row is gone, not blanked.
		expect(db.select().from(foodDays).all()).toHaveLength(1);
	});

	it('can be taken back twice, and before anything was said', () => {
		sayLogged(db, ME, '2026-11-20', null, NOW);
		sayLogged(db, ME, '2026-11-20', null, NOW);
		expect(saidOf(db, ME, '2026-11-01', TODAY).size).toBe(0);
	});

	it('is within the days asked for, and this athlete\'s only', () => {
		sayLogged(db, ME, '2026-10-31', 'part', NOW);
		sayLogged(db, ME, '2026-11-01', 'part', NOW);
		sayLogged(db, ME, '2026-11-30', 'part', NOW);
		sayLogged(db, ME, '2026-12-01', 'part', NOW);
		sayLogged(db, OTHER, '2026-11-15', 'part', NOW);
		expect([...saidOf(db, ME, '2026-11-01', '2026-11-30').keys()].sort()).toEqual(['2026-11-01', '2026-11-30']);
		// Taking back one athlete's word leaves the other's.
		sayLogged(db, ME, '2026-11-15', null, NOW);
		expect(saidOf(db, OTHER, '2026-11-01', '2026-11-30').get('2026-11-15')).toBe('part');
	});
});

describe('what the watch counted burned', () => {
	it('is given for a day whose count was read after the day was over', () => {
		burn('2026-11-24', 2650);
		burn('2026-11-25', 2735);
		expect(burnedOf(db, ME, '2026-11-01', TODAY)).toEqual(
			new Map([
				['2026-11-24', 2650],
				['2026-11-25', 2735]
			])
		);
	});

	it('is not given for a count read during its own day, in the athlete\'s zone', () => {
		// 23:30 in Denver on the 24th is 06:30 UTC on the 25th: still the 24th where the athlete is.
		burn('2026-11-24', 2600, new Date('2026-11-25T06:30:00Z'));
		// 00:30 in Denver on the 25th: the 24th is over.
		burn('2026-11-23', 2500, new Date('2026-11-24T07:30:00Z'));
		// Today's count is always the day so far.
		burn(TODAY, 1400);
		expect(burnedOf(db, ME, '2026-11-01', TODAY)).toEqual(new Map([['2026-11-23', 2500]]));
	});

	it('is not given where the watch has no count, or a count of nothing', () => {
		burn('2026-11-22', null);
		burn('2026-11-23', 0);
		expect(burnedOf(db, ME, '2026-11-01', TODAY).size).toBe(0);
	});

	it('is within the days asked for, and this athlete\'s only', () => {
		burn('2026-10-31', 2500);
		burn('2026-11-01', 2501);
		burn('2026-11-10', 2510);
		burn('2026-11-11', 2511);
		burn('2026-11-02', 9999, NOW, OTHER);
		expect(burnedOf(db, ME, '2026-11-01', '2026-11-10')).toEqual(
			new Map([
				['2026-11-01', 2501],
				['2026-11-10', 2510]
			])
		);
	});
});

describe('how a day is read from the two', () => {
	it('gives the reading with its yardstick, for the day\'s own page', () => {
		burn('2026-11-24', 2600);
		expect(readingOfDay(db, ME, { day: '2026-11-24', totals: totals(375), today: TODAY, target: 2380 })).toEqual({
			logged: 'part',
			by: 'rule',
			rule: 'part',
			kcal: 375,
			yardstick: { kcal: 2600, from: 'watch' }
		});
		sayLogged(db, ME, '2026-11-24', 'whole', NOW);
		expect(readingOfDay(db, ME, { day: '2026-11-24', totals: totals(375), today: TODAY, target: 2380 })).toMatchObject({
			logged: 'whole',
			by: 'athlete',
			rule: 'part'
		});
	});

	it('uses the target for a day the watch did not count, and for today', () => {
		expect(readingOfDay(db, ME, { day: '2026-11-24', totals: totals(1300), today: TODAY, target: 2380 })).toMatchObject({
			logged: 'whole',
			yardstick: { kcal: 2380, from: 'target' }
		});
		burn(TODAY, 800);
		expect(readingOfDay(db, ME, { day: TODAY, totals: totals(500), today: TODAY, target: 2380 })).toMatchObject({
			logged: 'part',
			yardstick: { kcal: 2380, from: 'target' }
		});
	});

	it('uses the target for today even if a count for today carries a later date', () => {
		// A clock set wrong somewhere: the count says it was read tomorrow. It is still today's, and still running.
		burn(TODAY, 800, new Date(NOW.getTime() + 86_400_000));
		expect(burnedOf(db, ME, TODAY, TODAY).get(TODAY)).toBe(800);
		expect(readingOfDay(db, ME, { day: TODAY, totals: totals(500), today: TODAY, target: 2380 })).toMatchObject({
			logged: 'part',
			yardstick: { kcal: 2380, from: 'target' }
		});
	});

	it('is nothing for a day with no food, whatever was said of it', () => {
		sayLogged(db, ME, '2026-11-24', 'whole', NOW);
		expect(readingOfDay(db, ME, { day: '2026-11-24', totals: totals(0, 0), today: TODAY, target: 2380 })).toBeNull();
	});

	it('finds the part-logged days of a log in one pass', () => {
		burn('2026-11-20', 2600);
		burn('2026-11-21', 2600);
		sayLogged(db, ME, '2026-11-22', 'part', NOW);
		const log = new Map([
			['2026-11-20', totals(1299)],
			['2026-11-21', totals(1300)],
			['2026-11-22', totals(2500)],
			['2026-11-23', totals(1190)]
		]);
		const part = partDaysOf(db, ME, { log, from: '2026-11-01', to: TODAY, today: TODAY, target: 2380 });
		// The 23rd has no watch count: 1190 is exactly half of the 2380 target, so it is whole.
		expect([...part].sort()).toEqual(['2026-11-20', '2026-11-22']);
	});
});
