// What was eaten against what the watch counted burned. Every expected number
// is worked by hand in the comment beside it.

import { describe, expect, it } from 'vitest';
import { dayFromIso, isoOfDay } from '../days.ts';
import {
	BALANCE_DAYS,
	BALANCE_WEEK_DAYS,
	DAY_KINDS,
	MIN_BURNED_DAYS,
	MIN_KIND_DAYS,
	SCALE,
	SCALE_REACH_DAYS,
	WEIGHT_FRESH_DAYS,
	balanceDays,
	burnedMean,
	byKind,
	freshWeight,
	isCompared,
	kindOf,
	scaleCheck,
	weekBalance,
	type BalanceDay,
	type BurnedCount,
	type DaySession
} from './balance.ts';
import type { DayTotals } from './meal.ts';
import { noNutrients } from './nutrients.ts';
import { MIN_WEEK_DAYS } from './trends.ts';

const TODAY = '2026-11-26';
const ago = (n: number) => isoOfDay(dayFromIso(TODAY) - n);
const count = (total: number, resting: number | null = null, active: number | null = null): BurnedCount => ({ total, resting, active });
const totals = (kcal: number, protein = 0, meals = 2): DayTotals => ({ ...noNutrients(), kcal, protein, waterMl: 0, meals });
const day = (iso: string, over: Partial<BalanceDay> = {}): BalanceDay => ({
	day: iso,
	logged: null,
	kcal: 0,
	protein: 0,
	proteinMet: false,
	burned: null,
	kind: 'none',
	sessions: [],
	...over
});
/** A whole day the watch has a count for. */
const both = (iso: string, kcal: number, burned: number, over: Partial<BalanceDay> = {}): BalanceDay =>
	day(iso, { logged: 'whole', kcal, burned: count(burned), ...over });
const run: DaySession = { sport: 'run', minutes: 30 };
const lift: DaySession = { sport: 'strength', minutes: 45 };

describe('the stretches', () => {
	it('are a week and four weeks, and the scale reaches back further than either', () => {
		expect(BALANCE_WEEK_DAYS).toBe(7);
		expect(BALANCE_DAYS).toBe(28);
		// A weigh-in up to 14 days old, measured from one up to 56 days before it.
		expect(SCALE_REACH_DAYS).toBe(70);
	});
});

describe('the kind of day', () => {
	it('is a lifting day when anything on it was lifting, whatever else was done', () => {
		expect(kindOf([lift])).toBe('lifting');
		expect(kindOf([run, lift])).toBe('lifting');
		expect(kindOf([lift, { sport: 'swim', minutes: 20 }])).toBe('lifting');
	});

	it('is another training day when there was a session and none was lifting', () => {
		expect(kindOf([run])).toBe('training');
		expect(kindOf([{ sport: 'other', minutes: 90 }, { sport: 'bike', minutes: 50 }])).toBe('training');
	});

	it('is a day with no session otherwise', () => {
		expect(kindOf([])).toBe('none');
	});
});

describe('the days', () => {
	const days = balanceDays({
		end: ago(1),
		count: 4,
		log: new Map([
			[ago(1), totals(2200, 130)],
			[ago(2), totals(600, 125)],
			// Water and no food: not a logged day.
			[ago(3), { ...noNutrients(), waterMl: 500, meals: 0 }],
			// Outside the days asked for.
			[ago(5), totals(1800, 90)],
			[TODAY, totals(900, 40)]
		]),
		part: new Set([ago(2)]),
		burned: new Map([
			[ago(1), count(2600, 2100, 500)],
			[ago(2), count(2900)],
			[TODAY, count(1200)]
		]),
		sessions: new Map([
			[ago(2), [run, lift]],
			[ago(4), [run]]
		]),
		proteinTarget: 120
	});

	it('are the days asked for, oldest first, ending on the last', () => {
		expect(days.map((d) => d.day)).toEqual([ago(4), ago(3), ago(2), ago(1)]);
	});

	it('read a day with food as whole or part-logged, and a day without as neither', () => {
		expect(days.map((d) => d.logged)).toEqual([null, null, 'part', 'whole']);
		expect(days.map((d) => d.kcal)).toEqual([0, 0, 600, 2200]);
		expect(days.map((d) => d.protein)).toEqual([0, 0, 125, 130]);
	});

	it('count a part-logged day at the protein target as having met it', () => {
		expect(days.map((d) => d.proteinMet)).toEqual([false, false, true, true]);
	});

	it('carry the watch\'s count where there is one', () => {
		expect(days.map((d) => d.burned)).toEqual([null, null, count(2900), count(2600, 2100, 500)]);
	});

	it('carry the sessions and the kind of day they make', () => {
		expect(days.map((d) => d.kind)).toEqual(['training', 'none', 'lifting', 'none']);
		expect(days[2].sessions).toEqual([run, lift]);
		expect(days[3].sessions).toEqual([]);
	});

	it('compare a day only when its food is whole and the watch has a count', () => {
		expect(days.map(isCompared)).toEqual([false, false, false, true]);
		expect(isCompared(day(ago(1), { logged: 'whole', kcal: 2000 }))).toBe(false);
		expect(isCompared(day(ago(1), { logged: 'part', kcal: 2000, burned: count(2500) }))).toBe(false);
		expect(isCompared(day(ago(1), { burned: count(2500) }))).toBe(false);
	});
});

describe('seven days', () => {
	const quiet = [7, 6, 5].map((n) => day(ago(n), { burned: count(2500) }));

	it('gives means over the compared days once there are four', () => {
		expect(MIN_WEEK_DAYS).toBe(4);
		const week = weekBalance([
			...quiet,
			both(ago(4), 2000, 2500),
			both(ago(3), 2100, 2600),
			both(ago(2), 2202, 2700),
			both(ago(1), 1900, 2401)
		]);
		// Eaten: 8,202 / 4 = 2,050.5, which rounds away from zero to 2,051.
		// Burned: 10,201 / 4 = 2,550.25, so 2,550: the three quiet days' counts are not in it.
		expect(week).toMatchObject({ from: ago(7), to: ago(1), counted: 7, whole: 4, part: 0, compared: 4, eaten: 2051, burned: 2550 });
	});

	it('takes the difference from the two means as printed, so the three figures add up', () => {
		const week = weekBalance([
			...quiet,
			both(ago(4), 2000, 2500),
			both(ago(3), 2100, 2600),
			both(ago(2), 2202, 2700),
			both(ago(1), 1900, 2401)
		]);
		// 2,051 - 2,550. The mean of the four differences is -499.75, which would print as 500.
		expect(week.difference).toBe(-499);
	});

	it('says over when more was eaten than burned', () => {
		const week = weekBalance([...quiet, ...[4, 3, 2, 1].map((n) => both(ago(n), 3000, 2600))]);
		expect(week.difference).toBe(400);
	});

	it('gives no means on three compared days', () => {
		const week = weekBalance([...quiet, day(ago(4)), both(ago(3), 2100, 2600), both(ago(2), 2200, 2700), both(ago(1), 1900, 2400)]);
		expect(week).toMatchObject({ compared: 3, eaten: null, burned: null, difference: null });
	});

	it('does not compare a whole day with no count, a part-logged day, or a count with no food', () => {
		const week = weekBalance([
			day(ago(7), { logged: 'whole', kcal: 2000 }),
			day(ago(6), { logged: 'part', kcal: 500, burned: count(2500) }),
			day(ago(5), { burned: count(2500) }),
			day(ago(4)),
			both(ago(3), 2100, 2600),
			both(ago(2), 2200, 2700),
			both(ago(1), 1900, 2400)
		]);
		expect(week).toMatchObject({ counted: 5, whole: 4, part: 1, compared: 3, eaten: null });
	});

	it('keeps the seven days as they were given', () => {
		const days = [7, 6, 5, 4, 3, 2, 1].map((n) => day(ago(n)));
		expect(weekBalance(days).days).toEqual(days);
	});
});

describe('what the watch counted over the longer stretch', () => {
	const counted = (n: number, total: number, resting: number | null = null, active: number | null = null) =>
		day(ago(n), { burned: count(total, resting, active) });

	it('is not given on fewer than a week of counts', () => {
		expect(MIN_BURNED_DAYS).toBe(7);
		expect(burnedMean([1, 2, 3, 4, 5, 6].map((n) => counted(n, 2600)))).toBeNull();
		expect(burnedMean([])).toBeNull();
	});

	it('is the mean over the days that have a count, whatever was eaten on them', () => {
		const days = [
			...[1, 2, 3, 4, 5, 6].map((n) => counted(n, 2600, 2100, 500)),
			counted(7, 2901, 2100, 801),
			day(ago(8)),
			day(ago(9), { logged: 'whole', kcal: 5000 })
		];
		// (6 x 2,600 + 2,901) / 7 = 18,501 / 7 = 2,643; active (6 x 500 + 801) / 7 = 543.
		expect(burnedMean(days)).toEqual({ days: 7, total: 2643, resting: 2100, active: 543 });
	});

	it('gives the two parts only when every counted day has both', () => {
		const days = [...[1, 2, 3, 4, 5, 6].map((n) => counted(n, 2600, 2100, 500)), counted(7, 2600)];
		expect(burnedMean(days)).toEqual({ days: 7, total: 2600, resting: null, active: null });
		const half = [...[1, 2, 3, 4, 5, 6].map((n) => counted(n, 2600, 2100, 500)), counted(7, 2600, 2100, null)];
		expect(burnedMean(half)).toMatchObject({ resting: null, active: null });
	});
});

describe('by kind of day', () => {
	it('is always the three kinds, in order, each with its days', () => {
		const rows = byKind([day(ago(1)), day(ago(2), { kind: 'lifting' })]);
		expect(rows.map((r) => r.kind)).toEqual([...DAY_KINDS]);
		expect(rows.map((r) => r.kind)).toEqual(['lifting', 'training', 'none']);
		expect(rows.map((r) => r.days)).toEqual([1, 0, 1]);
		expect(byKind([]).map((r) => r.days)).toEqual([0, 0, 0]);
	});

	it('gives what was burned once three days of a kind have a count', () => {
		expect(MIN_KIND_DAYS).toBe(3);
		const two = byKind([1, 2].map((n) => day(ago(n), { kind: 'lifting', burned: count(2900) })));
		expect(two[0]).toMatchObject({ days: 2, counted: 2, burned: null });
		const three = byKind([
			day(ago(1), { kind: 'lifting', burned: count(2900) }),
			day(ago(2), { kind: 'lifting', burned: count(3000) }),
			day(ago(3), { kind: 'lifting', burned: count(3101) }),
			// A lifting day the watch has no count for, and a day of another kind.
			day(ago(4), { kind: 'lifting' }),
			day(ago(5), { kind: 'none', burned: count(9000) })
		]);
		// 9,001 / 3 = 3,000.33.
		expect(three[0]).toMatchObject({ days: 4, counted: 3, burned: 3000 });
	});

	it('gives what was eaten over the whole days of a kind once there are three, counts or none', () => {
		const lifting = (n: number, over: Partial<BalanceDay>) => day(ago(n), { kind: 'lifting', ...over });
		const two = byKind([
			lifting(1, { logged: 'whole', kcal: 2500, protein: 150 }),
			lifting(2, { logged: 'whole', kcal: 2400, protein: 140 }),
			lifting(3, { logged: 'part', kcal: 300, protein: 20 })
		]);
		expect(two[0]).toMatchObject({ whole: 2, eaten: null, protein: null, logged: 3 });
		const three = byKind([
			lifting(1, { logged: 'whole', kcal: 2500, protein: 150 }),
			lifting(2, { logged: 'whole', kcal: 2400, protein: 140 }),
			lifting(3, { logged: 'whole', kcal: 2001, protein: 111 }),
			lifting(4, { logged: 'part', kcal: 300, protein: 20 }),
			lifting(5, {})
		]);
		// 6,901 / 3 = 2,300.33; 401 / 3 = 133.67. The part-logged day is in neither.
		expect(three[0]).toMatchObject({ days: 5, counted: 0, burned: null, whole: 3, eaten: 2300, protein: 134 });
	});

	it('counts the days with food and the ones at the protein target, part-logged ones included', () => {
		const rows = byKind([
			day(ago(1), { kind: 'lifting', logged: 'whole', kcal: 2500, protein: 150, proteinMet: true }),
			day(ago(2), { kind: 'lifting', logged: 'part', kcal: 700, protein: 125, proteinMet: true }),
			day(ago(3), { kind: 'lifting', logged: 'whole', kcal: 2000, protein: 90 }),
			day(ago(4), { kind: 'lifting' }),
			day(ago(5), { kind: 'training', logged: 'whole', kcal: 2000, protein: 130, proteinMet: true })
		]);
		expect(rows[0]).toMatchObject({ days: 4, logged: 3, proteinMet: 2 });
		expect(rows[1]).toMatchObject({ days: 1, logged: 1, proteinMet: 1 });
		expect(rows[2]).toMatchObject({ days: 0, logged: 0, proteinMet: 0 });
	});
});

describe('against the scale', () => {
	/** A whole day with a count on every day from `from` days ago to `to` days ago. */
	const stretch = (from: number, to: number, kcal = 2000, burned = 2600) => {
		const out: BalanceDay[] = [];
		for (let n = from; n >= to; n--) out.push(both(ago(n), kcal, burned));
		return out;
	};

	it('has nothing to end on with no weigh-in, or none in the last fourteen days', () => {
		expect(SCALE.recentDays).toBe(14);
		expect(scaleCheck({ today: TODAY, weights: [], days: [] })).toEqual({ kind: 'noWeighIn', latest: null });
		expect(scaleCheck({ today: TODAY, weights: [{ day: ago(60), kg: 84 }, { day: ago(15), kg: 82 }], days: [] })).toEqual({
			kind: 'noWeighIn',
			latest: ago(15)
		});
		// Fourteen days ago is recent enough.
		expect(scaleCheck({ today: TODAY, weights: [{ day: ago(14), kg: 82 }], days: [] }).kind).toBe('noEarlier');
	});

	it('takes no notice of a weigh-in dated after today', () => {
		const check = scaleCheck({ today: TODAY, weights: [{ day: ago(20), kg: 84 }, { day: ago(-2), kg: 82 }], days: [] });
		expect(check).toEqual({ kind: 'noWeighIn', latest: ago(20) });
	});

	it('needs an earlier weigh-in three to eight weeks before the latest', () => {
		const latest = { day: ago(1), kg: 82 };
		// 20 days before it is too near; 57 is too far.
		expect(scaleCheck({ today: TODAY, weights: [{ day: ago(58), kg: 84 }, { day: ago(21), kg: 83 }, latest], days: [] })).toEqual({
			kind: 'noEarlier',
			to: ago(1)
		});
		// 21 and 56 days before it are both in reach.
		expect(scaleCheck({ today: TODAY, weights: [{ day: ago(22), kg: 83 }, latest], days: [] })).toMatchObject({ from: ago(22), days: 21 });
		expect(scaleCheck({ today: TODAY, weights: [{ day: ago(57), kg: 84 }, latest], days: [] })).toMatchObject({ from: ago(57), days: 56 });
	});

	it('measures from the weigh-in nearest four weeks before, and from the longer of two equally near', () => {
		const latest = { day: ago(1), kg: 82 };
		// 24 days before is 4 off; 35 is 7 off.
		expect(
			scaleCheck({ today: TODAY, weights: [{ day: ago(36), kg: 84 }, { day: ago(25), kg: 83 }, latest], days: [] })
		).toMatchObject({ from: ago(25), days: 24 });
		// 21 and 35 days before are both 7 off.
		expect(
			scaleCheck({ today: TODAY, weights: [{ day: ago(36), kg: 84 }, { day: ago(22), kg: 83 }, latest], days: [] })
		).toMatchObject({ from: ago(36), days: 35 });
	});

	it('needs four in every seven of the days between to be compared days', () => {
		const weights = [{ day: ago(29), kg: 83 }, { day: ago(1), kg: 81.6 }];
		// 28 days between, so 16. Fifteen compared days: ago(29) to ago(15).
		expect(scaleCheck({ today: TODAY, weights, days: stretch(29, 15) })).toEqual({
			kind: 'tooFewDays',
			from: ago(29),
			to: ago(1),
			days: 28,
			compared: 15,
			needed: 16
		});
		expect(scaleCheck({ today: TODAY, weights, days: stretch(29, 14) })).toMatchObject({ kind: 'compared', compared: 16 });
		// 30 days between: 120 / 7 = 17.1, so 18.
		const longer = [{ day: ago(31), kg: 83 }, { day: ago(1), kg: 81.6 }];
		expect(scaleCheck({ today: TODAY, weights: longer, days: stretch(31, 15) })).toMatchObject({ kind: 'tooFewDays', compared: 17, needed: 18 });
		expect(scaleCheck({ today: TODAY, weights: longer, days: stretch(31, 14) })).toMatchObject({ kind: 'compared', compared: 18 });
	});

	it('counts the earlier weigh-in\'s day and stops the day before the later one', () => {
		const weights = [{ day: ago(29), kg: 83 }, { day: ago(1), kg: 81.6 }];
		// Days on every day from 40 days ago to yesterday: only ago(29) to ago(2) are between.
		const check = scaleCheck({ today: TODAY, weights, days: stretch(40, 1) });
		expect(check).toMatchObject({ kind: 'compared', days: 28, compared: 28 });
	});

	it('leaves out days that are not compared, and days missing altogether', () => {
		const weights = [{ day: ago(29), kg: 83 }, { day: ago(1), kg: 81.6 }];
		const days = [
			...stretch(29, 12),
			day(ago(11), { logged: 'part', kcal: 300, burned: count(2600) }),
			day(ago(10), { logged: 'whole', kcal: 2000 }),
			day(ago(9), { burned: count(2600) })
		];
		expect(scaleCheck({ today: TODAY, weights, days })).toMatchObject({ kind: 'compared', compared: 18 });
	});

	it('gives the mean of eaten less burned over the compared days, and what the scale read', () => {
		const weights = [{ day: ago(29), kg: 83 }, { day: ago(1), kg: 81.6 }];
		// Sixteen days at 600 under and one at 601 under: -10,201 / 17 = -600.06.
		const check = scaleCheck({ today: TODAY, weights, days: [...stretch(29, 14), both(ago(13), 2000, 2601)] });
		expect(check).toMatchObject({ kind: 'compared', from: ago(29), to: ago(1), days: 28, compared: 17, perDay: -600 });
		expect(check.kind === 'compared' && check.measuredKg).toBeCloseTo(-1.4, 10);
	});

	it('rounds a mean on the half away from zero, under or over', () => {
		const weights = [{ day: ago(29), kg: 83 }, { day: ago(1), kg: 84 }];
		// Fifteen days at 600 under and one at 608 under: -9,608 / 16 = -600.5.
		expect(scaleCheck({ today: TODAY, weights, days: [...stretch(29, 15), both(ago(14), 2000, 2608)] })).toMatchObject({ perDay: -601 });
		// And over: 9,608 / 16 = 600.5.
		expect(
			scaleCheck({ today: TODAY, weights, days: [...stretch(29, 15, 2600, 2000), both(ago(14), 2608, 2000)] })
		).toMatchObject({ perDay: 601, measuredKg: 1 });
	});

	it('can end on a weigh-in taken today, with today not among the days', () => {
		const weights = [{ day: ago(28), kg: 83 }, { day: TODAY, kg: 82 }];
		const check = scaleCheck({ today: TODAY, weights, days: stretch(28, 1) });
		expect(check).toMatchObject({ kind: 'compared', from: ago(28), to: TODAY, days: 28, compared: 28 });
	});
});

describe('the weight protein is set against', () => {
	it('is the latest weigh-in when it is no more than ninety days old', () => {
		expect(WEIGHT_FRESH_DAYS).toBe(90);
		const weights = [{ day: ago(200), kg: 90 }, { day: ago(90), kg: 84 }];
		expect(freshWeight(weights, TODAY)).toEqual({ day: ago(90), kg: 84 });
		expect(freshWeight([{ day: ago(91), kg: 84 }], TODAY)).toBeNull();
		expect(freshWeight([], TODAY)).toBeNull();
	});

	it('is never one dated after today', () => {
		expect(freshWeight([{ day: ago(3), kg: 84 }, { day: ago(-1), kg: 80 }], TODAY)).toEqual({ day: ago(3), kg: 84 });
	});
});
