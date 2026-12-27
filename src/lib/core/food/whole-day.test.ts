import { describe, expect, it } from 'vitest';
import type { DayTotals } from './meal.ts';
import { PART_SHARE, isLoggedState, partDays, readDay, ruleFor, yardstickOf, type Logged } from './whole-day.ts';

const TODAY = '2026-11-26';
const YESTERDAY = '2026-11-25';

const totals = (kcal: number, meals = 2): DayTotals => ({
	kcal,
	protein: 0,
	carbs: 0,
	fat: 0,
	saturatedFat: 0,
	sugars: 0,
	fiber: 0,
	sodium: 0,
	waterMl: 0,
	meals
});

const read = (over: { day?: string; kcal?: number; meals?: number; said?: Logged; burned?: number; target?: number }) =>
	readDay({
		day: over.day ?? YESTERDAY,
		today: TODAY,
		totals: totals(over.kcal ?? 1000, over.meals),
		said: over.said,
		burned: over.burned,
		target: over.target ?? 2000
	});

describe('what a day is read against', () => {
	it('is what the watch counted burned that day, when the day is over and it has a count', () => {
		expect(yardstickOf(YESTERDAY, TODAY, 2600, 2000)).toEqual({ kcal: 2600, from: 'watch' });
	});

	it('is the calorie target where the watch has no count', () => {
		expect(yardstickOf(YESTERDAY, TODAY, undefined, 2000)).toEqual({ kcal: 2000, from: 'target' });
		expect(yardstickOf(YESTERDAY, TODAY, 0, 2000)).toEqual({ kcal: 2000, from: 'target' });
	});

	it('is the target for today, whatever the watch has counted so far', () => {
		// At ten in the morning the watch has counted 900: breakfast alone would pass against half of that.
		expect(yardstickOf(TODAY, TODAY, 900, 2000)).toEqual({ kcal: 2000, from: 'target' });
	});

	it('is nothing when there is neither', () => {
		expect(yardstickOf(YESTERDAY, TODAY, undefined, 0)).toBeNull();
		expect(yardstickOf(TODAY, TODAY, 900, 0)).toBeNull();
	});
});

describe('the rule', () => {
	it('reads a day under half its yardstick as part-logged, and a day at half or over as whole', () => {
		expect(PART_SHARE).toBe(0.5);
		const watch = { kcal: 2600, from: 'watch' } as const;
		expect(ruleFor(1299, watch)).toBe('part');
		expect(ruleFor(1300, watch)).toBe('whole');
		expect(ruleFor(1301, watch)).toBe('whole');
		expect(ruleFor(0, watch)).toBe('part');
	});

	it('halves an odd yardstick exactly, not to a whole number', () => {
		// Half of 2601 is 1300.5.
		expect(ruleFor(1300, { kcal: 2601, from: 'watch' })).toBe('part');
		expect(ruleFor(1301, { kcal: 2601, from: 'watch' })).toBe('whole');
	});

	it('reads every day with food as whole when there is nothing to read it against', () => {
		expect(ruleFor(50, null)).toBe('whole');
	});

	it('has no upper side: a very large day is a whole day', () => {
		expect(ruleFor(9000, { kcal: 2600, from: 'watch' })).toBe('whole');
	});
});

describe('how one day is read', () => {
	it('is not read at all with no food logged on it', () => {
		expect(read({ meals: 0, kcal: 0 })).toBeNull();
		// Whatever was said of it before its food was deleted.
		expect(read({ meals: 0, kcal: 0, said: 'whole' })).toBeNull();
		expect(readDay({ day: YESTERDAY, today: TODAY, totals: undefined, said: undefined, burned: 2600, target: 2000 })).toBeNull();
	});

	it('goes by the watch on a day that is over', () => {
		expect(read({ kcal: 1200, burned: 2600 })).toEqual({
			logged: 'part',
			by: 'rule',
			rule: 'part',
			kcal: 1200,
			yardstick: { kcal: 2600, from: 'watch' }
		});
		// The same food clears half the 2000 target: the watch is what it is read against, not the target.
		expect(read({ kcal: 1200 })).toMatchObject({ logged: 'whole', yardstick: { kcal: 2000, from: 'target' } });
	});

	it('goes by the target today', () => {
		expect(read({ day: TODAY, kcal: 999, burned: 900 })).toMatchObject({ logged: 'part', yardstick: { kcal: 2000, from: 'target' } });
		expect(read({ day: TODAY, kcal: 1000, burned: 900 })).toMatchObject({ logged: 'whole', by: 'rule' });
	});

	it('takes the athlete\'s word over the rule, either way, and still says what the rule read', () => {
		expect(read({ kcal: 300, burned: 2600, said: 'whole' })).toMatchObject({ logged: 'whole', by: 'athlete', rule: 'part' });
		expect(read({ kcal: 2400, burned: 2600, said: 'part' })).toMatchObject({ logged: 'part', by: 'athlete', rule: 'whole' });
		// Saying what the rule already read is still the athlete's word.
		expect(read({ kcal: 2400, burned: 2600, said: 'whole' })).toMatchObject({ logged: 'whole', by: 'athlete', rule: 'whole' });
	});

	it('counts a day of a single zero-calorie item as a day with food', () => {
		expect(read({ kcal: 0, meals: 1, burned: 2600 })).toMatchObject({ logged: 'part', kcal: 0 });
		expect(read({ kcal: 0, meals: 1, target: 0 })).toMatchObject({ logged: 'whole', yardstick: null });
	});
});

describe('the part-logged days of a log', () => {
	it('are the days with food under half their yardstick, and the ones said to be', () => {
		const log = new Map<string, DayTotals>([
			['2026-11-20', totals(2400)], // whole by the watch
			['2026-11-21', totals(1200)], // under half of 2600
			['2026-11-22', totals(1200)], // no watch count: 1200 is over half the 2000 target
			['2026-11-23', totals(300)], // said to be whole
			['2026-11-24', totals(2400)], // said to be part
			['2026-11-25', totals(0, 0)], // water only
			[TODAY, totals(700)] // today, against the target
		]);
		const part = partDays({
			log,
			today: TODAY,
			target: 2000,
			burned: new Map([
				['2026-11-20', 2600],
				['2026-11-21', 2600],
				['2026-11-23', 2600],
				['2026-11-24', 2600],
				['2026-11-25', 2600],
				[TODAY, 600]
			]),
			said: new Map<string, Logged>([
				['2026-11-23', 'whole'],
				['2026-11-24', 'part'],
				// Said of a day that has no food: it is still not a day of the log.
				['2026-11-25', 'part']
			])
		});
		expect([...part].sort()).toEqual(['2026-11-21', '2026-11-24', TODAY]);
	});

	it('are none when nothing is known to read a day against', () => {
		const log = new Map<string, DayTotals>([['2026-11-21', totals(100)]]);
		expect(partDays({ log, today: TODAY, target: 0, burned: new Map(), said: new Map() }).size).toBe(0);
	});
});

describe('what may be said of a day', () => {
	it('is whole or part, and nothing else', () => {
		expect(isLoggedState('whole')).toBe(true);
		expect(isLoggedState('part')).toBe(true);
		for (const other of ['', 'Whole', 'complete', null, undefined, 1, true, {}]) expect(isLoggedState(other)).toBe(false);
	});
});
