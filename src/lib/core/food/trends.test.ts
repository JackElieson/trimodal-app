import { describe, expect, it } from 'vitest';
import { dayFromIso, isoOfDay } from '../days.ts';
import type { DayTotals } from './meal.ts';
import {
	calorieMark,
	chartPoints,
	compareWithUsual,
	firstToday,
	foodPatterns,
	isLogged,
	loggingRun,
	proteinMet,
	proteinRun,
	weekFindings,
	weekOf,
	weightChange,
	weightInRange,
	weightNote,
	type DayLog,
	type Finding,
	type Goals,
	type WeightPoint
} from './trends.ts';

// A Thursday.
const TODAY = '2026-11-26';
/** The day `n` days before today. */
const ago = (n: number) => isoOfDay(dayFromIso(TODAY) - n);

const totals = (over: Partial<DayTotals> = {}): DayTotals => ({
	kcal: 2000,
	protein: 150,
	carbs: 200,
	fat: 70,
	saturatedFat: 20,
	sugars: 30,
	fiber: 25,
	sodium: 2000,
	waterMl: 0,
	meals: 3,
	...over
});
/** A log from `[days ago, what differs from an ordinary day]` pairs. */
const logOf = (entries: [number, Partial<DayTotals>][]): DayLog => new Map(entries.map(([n, over]) => [ago(n), totals(over)]));
/** The same day repeated over a stretch of days ago, inclusive. */
const stretch = (from: number, to: number, over: Partial<DayTotals> = {}): [number, Partial<DayTotals>][] =>
	Array.from({ length: to - from + 1 }, (_, i) => [from + i, over]);
const WATER_ONLY = { kcal: 0, protein: 0, meals: 0, waterMl: 500 };

const LOSE: Goals = { calories: 2000, protein: 150, direction: 'lose' };
const HOLD: Goals = { ...LOSE, direction: 'maintain' };
const GAIN: Goals = { ...LOSE, direction: 'gain' };

describe('a day against the calorie target', () => {
	it('has no mark when no food was logged, so it never reads as eating nothing', () => {
		expect(calorieMark(undefined, LOSE)).toBeNull();
		expect(calorieMark(totals(WATER_ONLY), LOSE)).toBeNull();
		expect(isLogged(totals(WATER_ONLY))).toBe(false);
	});

	it('is met at or under the target when losing', () => {
		expect(calorieMark(totals({ kcal: 1500 }), LOSE)).toBe('met');
		expect(calorieMark(totals({ kcal: 2000 }), LOSE)).toBe('met');
		expect(calorieMark(totals({ kcal: 2001 }), LOSE)).toBe('missed');
	});

	it('is met at or over the target when holding or gaining', () => {
		for (const goals of [HOLD, GAIN]) {
			expect(calorieMark(totals({ kcal: 1999 }), goals)).toBe('missed');
			expect(calorieMark(totals({ kcal: 2000 }), goals)).toBe('met');
			expect(calorieMark(totals({ kcal: 2600 }), goals)).toBe('met');
		}
	});

	it('is only "logged" when there is no target to judge it by', () => {
		expect(calorieMark(totals({ kcal: 5000 }), { ...LOSE, calories: 0 })).toBe('logged');
	});

	it('does not judge a part-logged day, whatever the target', () => {
		// Under the target is where a day with a meal missing always lands: it is not "met".
		expect(calorieMark(totals({ kcal: 300 }), LOSE, true)).toBe('part');
		expect(calorieMark(totals({ kcal: 300 }), GAIN, true)).toBe('part');
		expect(calorieMark(totals({ kcal: 300 }), { ...LOSE, calories: 0 }, true)).toBe('part');
		// A day with no food is not part-logged: there is nothing of it to be part of.
		expect(calorieMark(totals(WATER_ONLY), LOSE, true)).toBeNull();
		expect(calorieMark(undefined, LOSE, true)).toBeNull();
	});

	it('counts a logged day of no calories as a day, on whichever side that puts it', () => {
		const coffee = totals({ kcal: 0, protein: 0, meals: 1 });
		expect(calorieMark(coffee, LOSE)).toBe('met');
		expect(calorieMark(coffee, HOLD)).toBe('missed');
	});

	it('meets the protein target at or over it, on a day with food, when there is one', () => {
		expect(proteinMet(totals({ protein: 150 }), 150)).toBe(true);
		expect(proteinMet(totals({ protein: 149 }), 150)).toBe(false);
		expect(proteinMet(undefined, 150)).toBe(false);
		expect(proteinMet(totals({ protein: 300 }), 0)).toBe(false);
	});
});

describe('the last seven days', () => {
	it('is seven days ending today, oldest first', () => {
		const week = weekOf(TODAY, logOf([]), LOSE);
		expect(week.from).toBe('2026-11-20');
		expect(week.to).toBe(TODAY);
		expect(week.days.map((d) => d.day)).toEqual(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26']);
		expect(week).toMatchObject({ loggedDays: 0, wholeDays: 0, avgCalories: null, avgProtein: null, calorieHits: 0, proteinHits: 0 });
	});

	it('averages over the whole days, not over seven', () => {
		const week = weekOf(
			TODAY,
			logOf([
				[0, { kcal: 1800, protein: 140 }],
				[1, WATER_ONLY],
				[2, { kcal: 2200, protein: 160 }],
				[3, { kcal: 2101, protein: 151 }],
				[5, { kcal: 2500, protein: 100 }],
				// The day before the window is not in it.
				[7, { kcal: 9000, protein: 900 }]
			]),
			LOSE
		);
		expect(week.loggedDays).toBe(4);
		expect(week.wholeDays).toBe(4);
		// (1800 + 2200 + 2101 + 2500) / 4 = 2150.25; (140 + 160 + 151 + 100) / 4 = 137.75
		expect(week.avgCalories).toBe(2150);
		expect(week.avgProtein).toBe(138);
		// Losing: only the 1800 day is at or under 2000. The 160 g and 151 g days reached 150.
		expect(week.calorieHits).toBe(1);
		expect(week.proteinHits).toBe(2);
		expect(week.days[5]).toMatchObject({ day: ago(1), logged: false, part: false, kcal: 0, mark: null, proteinMet: false });
		expect(week.days[6]).toMatchObject({ day: TODAY, logged: true, part: false, kcal: 1800, protein: 140, meals: 3, mark: 'met' });
	});

	it('rounds a half away from zero', () => {
		// 4006 / 4 = 1001.5
		const week = weekOf(TODAY, logOf([[0, { kcal: 1001 }], [1, { kcal: 1002 }], [2, { kcal: 1001 }], [3, { kcal: 1002 }]]), LOSE);
		expect(week.avgCalories).toBe(1002);
	});

	it('gives no average on fewer than four whole days: three do not stand for a week', () => {
		const three = weekOf(TODAY, logOf(stretch(0, 2)), LOSE);
		expect(three).toMatchObject({ loggedDays: 3, wholeDays: 3, avgCalories: null, avgProtein: null });
		// The counts are still counts.
		expect(three).toMatchObject({ calorieHits: 3, proteinHits: 3 });
		expect(weekOf(TODAY, logOf(stretch(0, 3)), LOSE)).toMatchObject({ wholeDays: 4, avgCalories: 2000, avgProtein: 150 });
	});

	it('leaves a part-logged day out of the averages and the counts, and still shows it', () => {
		const log = logOf([...stretch(0, 4), [2, { kcal: 300, protein: 200, meals: 1 }]]);
		const week = weekOf(TODAY, log, LOSE, new Set([ago(2)]));
		expect(week).toMatchObject({ loggedDays: 5, wholeDays: 4, avgCalories: 2000, avgProtein: 150 });
		// The part-logged day is under the target and over on protein, and counts as neither.
		expect(week).toMatchObject({ calorieHits: 4, proteinHits: 4 });
		expect(week.days[4]).toMatchObject({ day: ago(2), logged: true, part: true, kcal: 300, protein: 200, meals: 1, mark: 'part' });
		// Counted in, it would have been (4 x 2000 + 300) / 5.
		expect(weekOf(TODAY, log, LOSE).avgCalories).toBe(1660);
	});

	it('drops below four whole days when a part-logged day is what made four', () => {
		const week = weekOf(TODAY, logOf(stretch(0, 3)), LOSE, new Set([ago(0)]));
		expect(week).toMatchObject({ loggedDays: 4, wholeDays: 3, avgCalories: null, avgProtein: null });
	});

	it('does not call a day with no food part-logged', () => {
		const week = weekOf(TODAY, logOf([[1, WATER_ONLY]]), LOSE, new Set([ago(1), ago(2)]));
		expect(week.days[5]).toMatchObject({ logged: false, part: false, mark: null });
		expect(week.days[4]).toMatchObject({ logged: false, part: false, mark: null });
	});

	it('counts hits on the side that suits the plan', () => {
		const log = logOf([[0, { kcal: 1800 }], [1, { kcal: 2400 }]]);
		expect(weekOf(TODAY, log, LOSE).calorieHits).toBe(1);
		expect(weekOf(TODAY, log, GAIN).calorieHits).toBe(1);
		expect(weekOf(TODAY, log, GAIN).days[6].mark).toBe('missed');
	});
});

describe('this week against the usual', () => {
	const kcal = (t: DayTotals) => t.kcal;

	it('compares the last seven days with the thirty before them', () => {
		const got = compareWithUsual(TODAY, logOf([...stretch(0, 4, { kcal: 1500 }), ...stretch(7, 16, { kcal: 2000 })]), kcal);
		expect(got).toEqual({ current: 1500, usual: 2000, pct: -25, currentDays: 5, usualDays: 10 });
	});

	it('draws the usual from days 7 to 36 ago and no further', () => {
		const got = compareWithUsual(
			TODAY,
			logOf([[0, { kcal: 1000 }], [6, { kcal: 3000 }], [7, { kcal: 2000 }], [36, { kcal: 4000 }], [37, { kcal: 99999 }]]),
			kcal
		);
		expect(got).toMatchObject({ current: 2000, usual: 3000, currentDays: 2, usualDays: 2 });
		expect(got?.pct).toBeCloseTo(-33.333, 2);
	});

	it('counts only days that have the figure', () => {
		const water = (t: DayTotals) => t.waterMl;
		const got = compareWithUsual(TODAY, logOf([[0, { waterMl: 1000 }], [1, {}], [8, { waterMl: 2000 }], [9, {}]]), water);
		expect(got).toMatchObject({ current: 1000, usual: 2000, currentDays: 1, usualDays: 1, pct: -50 });
	});

	it('is nothing without this week, and has no percentage without a usual', () => {
		expect(compareWithUsual(TODAY, logOf(stretch(7, 20)), kcal)).toBeNull();
		expect(compareWithUsual(TODAY, logOf(stretch(0, 3)), kcal)).toMatchObject({ pct: null, usual: 0, usualDays: 0 });
	});
});

describe('the run of days at the protein target', () => {
	const hit = { protein: 150 };
	const short = { protein: 60 };

	it('counts back from today while the target was met', () => {
		expect(proteinRun(TODAY, logOf([...stretch(0, 3, hit), [4, short], [5, hit]]), 150).current).toBe(4);
	});

	it('is not broken by today until today is over', () => {
		// Breakfast is logged and the target is not reached yet: yesterday's run still stands.
		expect(proteinRun(TODAY, logOf([[0, short], [1, hit], [2, hit]]), 150).current).toBe(2);
		// Nothing logged today at all.
		expect(proteinRun(TODAY, logOf([[1, hit], [2, hit]]), 150).current).toBe(2);
		// And today adds to it once it is met.
		expect(proteinRun(TODAY, logOf([[0, hit], [1, hit], [2, hit]]), 150).current).toBe(3);
	});

	it('is ended by a day that fell short, and by a day with nothing logged', () => {
		expect(proteinRun(TODAY, logOf([[0, hit], [1, short], [2, hit]]), 150).current).toBe(1);
		expect(proteinRun(TODAY, logOf([[1, short], [2, hit], [3, hit]]), 150).current).toBe(0);
		expect(proteinRun(TODAY, logOf([[1, hit], [2, hit], [4, hit]]), 150).current).toBe(2);
		expect(proteinRun(TODAY, logOf([[1, WATER_ONLY], [2, hit]]), 150).current).toBe(0);
	});

	it('finds the longest run anywhere in the log', () => {
		const log = logOf([...stretch(1, 2, hit), ...stretch(14, 20, hit), [22, hit], [23, hit], [21, short]]);
		expect(proteinRun(TODAY, log, 150)).toMatchObject({ current: 2, longest: 7 });
		// Two met days either side of an unlogged one are two runs of one.
		expect(proteinRun(TODAY, logOf([[3, hit], [5, hit]]), 150).longest).toBe(1);
	});

	it('gives the last seven days, oldest first', () => {
		const run = proteinRun(TODAY, logOf([[0, hit], [2, hit], [6, hit], [7, hit]]), 150);
		expect(run.last7.map((d) => d.day)).toEqual([ago(6), ago(5), ago(4), ago(3), ago(2), ago(1), TODAY]);
		expect(run.last7.map((d) => d.met)).toEqual([true, false, false, false, true, false, true]);
	});

	it('is nothing without a target', () => {
		expect(proteinRun(TODAY, logOf(stretch(0, 9, hit)), 0)).toMatchObject({ current: 0, longest: 0 });
	});

	it('counts days logged in a row the same way', () => {
		expect(loggingRun(TODAY, logOf(stretch(1, 9)))).toBe(9);
		expect(loggingRun(TODAY, logOf(stretch(0, 9)))).toBe(10);
		expect(loggingRun(TODAY, logOf([[0, {}], [1, WATER_ONLY], [2, {}]]))).toBe(1);
		expect(loggingRun(TODAY, logOf([[2, {}]]))).toBe(0);
	});
});

describe('what today reached for the first time', () => {
	const hit = { protein: 150 };

	it('says a run of seven the day it is first reached', () => {
		expect(firstToday(TODAY, logOf(stretch(0, 6, hit)), 150)).toEqual({ kind: 'proteinRunFirst', days: 7 });
	});

	it('says nothing the day after, or when today has not met the target', () => {
		expect(firstToday(TODAY, logOf(stretch(0, 7, hit)), 150)).toBeNull();
		expect(firstToday(TODAY, logOf(stretch(1, 7, hit)), 150)).toBeNull();
		expect(firstToday(TODAY, logOf([[0, { protein: 20 }], ...stretch(1, 7, hit)]), 150)).toBeNull();
	});

	it('says nothing for a run as long as one already on record', () => {
		expect(firstToday(TODAY, logOf([...stretch(0, 6, hit), ...stretch(40, 46, hit)]), 150)).toBeNull();
	});

	it('says fourteen and thirty the same way', () => {
		expect(firstToday(TODAY, logOf(stretch(0, 13, hit)), 150)).toEqual({ kind: 'proteinRunFirst', days: 14 });
		expect(firstToday(TODAY, logOf(stretch(0, 29, hit)), 150)).toEqual({ kind: 'proteinRunFirst', days: 30 });
	});

	it('says the thirtieth day with food logged, once', () => {
		const short = { protein: 10 };
		// Every other day, so no run of days gets in the way.
		const everyOther = (count: number) => logOf(Array.from({ length: count }, (_, i) => [i * 2, short]));
		expect(firstToday(TODAY, everyOther(30), 150)).toEqual({ kind: 'daysLoggedFirst', days: 30 });
		expect(firstToday(TODAY, everyOther(29), 150)).toBeNull();
		expect(firstToday(TODAY, everyOther(31), 150)).toBeNull();
		// Thirty days logged, none of them today: today reached nothing.
		expect(firstToday(TODAY, logOf(Array.from({ length: 30 }, (_, i) => [1 + i * 2, short])), 150)).toBeNull();
	});
});

describe('weight', () => {
	const points = (entries: [number, number][]): WeightPoint[] =>
		entries.map(([n, kg]) => ({ day: ago(n), kg })).sort((a, b) => a.day.localeCompare(b.day));

	it('measures a change from the last reading at or before that many days ago', () => {
		const readings = points([[10, 82], [7, 81], [3, 80.5], [0, 80]]);
		expect(weightChange(readings, TODAY, 7)).toEqual({ kg: -1, since: ago(7) });
		// With none on the day itself, the one before it is the baseline.
		expect(weightChange(points([[10, 82], [3, 80.5], [0, 80]]), TODAY, 7)).toEqual({ kg: -2, since: ago(10) });
	});

	it('has no change when nothing was weighed in the window', () => {
		expect(weightChange(points([[20, 82], [8, 81]]), TODAY, 7)).toBeNull();
		expect(weightChange(points([[20, 82], [7, 81]]), TODAY, 7)).toBeNull();
		// Weighed six days ago and thirteen: the window has a reading, and so does the week before it.
		expect(weightChange(points([[13, 82], [6, 81]]), TODAY, 7)).toEqual({ kg: -1, since: ago(13) });
	});

	it('does not measure from a reading too old to stand for "about that long ago"', () => {
		const readings = points([[40, 85], [0, 80]]);
		// 40 days ago is more than twice 7, and within twice 30.
		expect(weightChange(readings, TODAY, 7)).toBeNull();
		expect(weightChange(readings, TODAY, 30)).toEqual({ kg: -5, since: ago(40) });
		expect(weightChange(points([[14, 81], [0, 80]]), TODAY, 7)).toEqual({ kg: -1, since: ago(14) });
		expect(weightChange(points([[15, 81], [0, 80]]), TODAY, 7)).toBeNull();
	});

	it('has no change with one reading or none', () => {
		expect(weightChange([], TODAY, 7)).toBeNull();
		expect(weightChange(points([[0, 80]]), TODAY, 7)).toBeNull();
	});

	it('says nothing about the week until the readings span three weeks', () => {
		expect(weightNote(points([[20, 82], [0, 80]]), TODAY)).toBeNull();
		expect(weightNote(points([[21, 82], [0, 80]]), TODAY)).toEqual({ shiftKg: -2, steady: null });
	});

	it('sets the last seven days beside the thirty before them', () => {
		// Week: 80 and 81.2, mean 80.6, 1.2 apart. Month: 82 and 82, mean 82.
		const note = weightNote(points([[30, 82], [10, 82], [5, 81.2], [0, 80]]), TODAY);
		expect(note?.steady).toBeNull();
		expect(note?.shiftKg).toBeCloseTo(-1.4, 10);
	});

	it('says the week was steady when two or more readings sit within half a kilogram', () => {
		// Week: 80.0 and 80.3. Month mean 80.1: nearer than 0.2, so no shift.
		expect(weightNote(points([[30, 80.1], [10, 80.1], [4, 80.3], [0, 80]]), TODAY)).toEqual({
			shiftKg: null,
			steady: { spreadKg: expect.closeTo(0.3, 10), readings: 2 }
		});
		// One reading cannot be steady with itself.
		expect(weightNote(points([[30, 80.1], [10, 80.1], [0, 80.05]]), TODAY)).toBeNull();
		// Half a kilogram apart is not within it.
		expect(weightNote(points([[30, 80.25], [10, 80.25], [4, 80.5], [0, 80]]), TODAY)).toBeNull();
	});

	it('says a week heavier than the month before as readily as a lighter one', () => {
		expect(weightNote(points([[30, 80], [10, 80], [0, 81]]), TODAY)).toEqual({ shiftKg: 1, steady: null });
	});

	it('can say both', () => {
		const note = weightNote(points([[30, 82], [10, 82], [4, 80.2], [0, 80]]), TODAY);
		expect(note?.shiftKg).toBeCloseTo(-1.9, 10);
		expect(note?.steady?.readings).toBe(2);
	});

	it('takes the week as days 0 to 6 ago and the month as 7 to 36', () => {
		// 6 days ago is this week; 7 is the month.
		expect(weightNote(points([[36, 82], [6, 80]]), TODAY)).toEqual({ shiftKg: -2, steady: null });
		// With nothing in the week, or nothing in the month, there is nothing to set side by side.
		expect(weightNote(points([[36, 82], [7, 80]]), TODAY)).toBeNull();
		expect(weightNote(points([[37, 82], [0, 80]]), TODAY)).toBeNull();
	});

	it('keeps the readings inside a range ending today', () => {
		const readings = points([[400, 90], [30, 82], [29, 81], [0, 80]]);
		expect(weightInRange(readings, TODAY, 30).map((p) => p.kg)).toEqual([81, 80]);
		expect(weightInRange(readings, TODAY, 90).map((p) => p.kg)).toEqual([82, 81, 80]);
		expect(weightInRange(readings, TODAY, 0)).toHaveLength(4);
	});

	it('draws each reading when there are few enough', () => {
		const chart = chartPoints(points([[3, 81], [0, 80]]));
		expect(chart).toEqual({
			stretchDays: 1,
			points: [
				{ from: ago(3), to: ago(3), kg: 81, readings: 1 },
				{ from: TODAY, to: TODAY, kg: 80, readings: 1 }
			]
		});
		expect(chartPoints([])).toEqual({ stretchDays: 1, points: [] });
	});

	it('draws sixty readings one by one, and sixty-one by the week', () => {
		const daily = (count: number) => points(Array.from({ length: count }, (_, i) => [i, 80]));
		expect(chartPoints(daily(60), 60)).toMatchObject({ stretchDays: 1 });
		expect(chartPoints(daily(60), 60).points).toHaveLength(60);
		expect(chartPoints(daily(61), 60).stretchDays).toBe(7);
	});

	it('averages by the week when there are too many readings to draw', () => {
		// A hundred days, one a day, the oldest weighing 100 and each day one more.
		const daily = points(Array.from({ length: 100 }, (_, i) => [99 - i, 100 + i]));
		const chart = chartPoints(daily, 60);
		expect(chart.stretchDays).toBe(7);
		// 14 whole weeks and two days over.
		expect(chart.points).toHaveLength(15);
		// The first week holds 100..106, mean 103.
		expect(chart.points[0]).toEqual({ from: ago(99), to: ago(93), kg: 103, readings: 7 });
		expect(chart.points[14]).toEqual({ from: ago(1), to: TODAY, kg: 198.5, readings: 2 });
		expect(chart.points.reduce((n, p) => n + p.readings, 0)).toBe(100);
	});

	it('goes to a longer stretch when weeks are still too many', () => {
		const daily = points(Array.from({ length: 500 }, (_, i) => [499 - i, 80]));
		// 72 weeks is over sixty; 17 stretches of thirty days is not.
		const chart = chartPoints(daily, 60);
		expect(chart.stretchDays).toBe(30);
		expect(chart.points).toHaveLength(17);
	});
});

describe('what the last seven days give to say', () => {
	const kinds = (findings: Finding[]) => findings.map((f) => f.kind);
	const find = <K extends Finding['kind']>(findings: Finding[], kind: K) =>
		findings.find((f): f is Extract<Finding, { kind: K }> => f.kind === kind);
	const say = (log: DayLog, goals: Goals = LOSE, weights: WeightPoint[] = [], part: number[] = []) => {
		const days = new Set(part.map(ago));
		return weekFindings({ today: TODAY, log, goals, week: weekOf(TODAY, log, goals, days), weights, part: days });
	};
	/**
	 * Six days this week and twenty before it, all ordinary unless said
	 * otherwise. A day between the two is left unlogged so the days logged in a
	 * row stay under seven.
	 */
	const ordinary = (week: Partial<DayTotals> = {}, usual: Partial<DayTotals> = {}) =>
		logOf([...stretch(1, 6, week), ...stretch(8, 27, usual)]);

	it('says little about an ordinary week', () => {
		const findings = say(ordinary());
		expect(kinds(findings)).toEqual(['onTarget']);
		// Six days at 2000 kcal and 150 g, losing: every one at or under, every one at protein.
		expect(findings[0]).toEqual({ kind: 'onTarget', days: 6, calories: { hits: 6, side: 'atOrUnder' }, protein: { hits: 6 } });
	});

	it('says when calories are well off the usual', () => {
		// 1500 against 2000 is 25% below.
		expect(find(say(ordinary({ kcal: 1500 })), 'calories')).toEqual({ kind: 'calories', pct: -25, current: 1500, usual: 2000 });
		// 2400 against 2000 is 20% above.
		expect(find(say(ordinary({ kcal: 2400 })), 'calories')).toMatchObject({ pct: 20 });
	});

	it('uses Vitto\'s thresholds: 20% below or 15% above for calories, 15% below or 10% above for protein', () => {
		expect(find(say(ordinary({ kcal: 1600 })), 'calories')).toMatchObject({ pct: -20 });
		expect(find(say(ordinary({ kcal: 1620 })), 'calories')).toBeUndefined();
		expect(find(say(ordinary({ kcal: 2300 })), 'calories')).toMatchObject({ pct: 15 });
		expect(find(say(ordinary({ kcal: 2280 })), 'calories')).toBeUndefined();
		// Protein, against a usual of 100 g so the percentages are whole.
		const protein = (grams: number) => find(say(ordinary({ protein: grams }, { protein: 100 })), 'protein');
		expect(protein(85)).toEqual({ kind: 'protein', pct: -15, current: 85, usual: 100 });
		expect(protein(86)).toBeUndefined();
		expect(protein(110)).toMatchObject({ pct: 10 });
		expect(protein(109)).toBeUndefined();
	});

	it('says nothing of calories or protein on fewer than four whole days, and says why', () => {
		const findings = say(logOf([...stretch(1, 3, { kcal: 900 }), ...stretch(7, 26)]));
		expect(kinds(findings)).toEqual(['tooFewDays']);
		expect(findings[0]).toEqual({ kind: 'tooFewDays', whole: 3, part: 0, needed: 4 });
		// Four is enough.
		const four = say(logOf([...stretch(1, 4, { kcal: 900 }), ...stretch(7, 26)]));
		expect(kinds(four)).toEqual(['calories', 'onTarget']);
		expect(find(four, 'onTarget')).toMatchObject({ days: 4 });
	});

	it('does not count a part-logged day towards the four', () => {
		// Six days with food, three of them part-logged: three whole days.
		const findings = say(logOf([...stretch(1, 6, { kcal: 900 }), ...stretch(8, 27)]), LOSE, [], [1, 2, 3]);
		expect(kinds(findings)).toEqual(['tooFewDays']);
		expect(findings[0]).toEqual({ kind: 'tooFewDays', whole: 3, part: 3, needed: 4 });
	});

	it('compares the whole days of the week, and counts the targets over them', () => {
		// Days 1 to 4 at 1500; days 5 and 6 part-logged at 200. Whole: 1500 against 2000, 25% below.
		const log = logOf([...stretch(1, 4, { kcal: 1500 }), ...stretch(5, 6, { kcal: 200, protein: 10 }), ...stretch(8, 27)]);
		const findings = say(log, LOSE, [], [5, 6]);
		expect(find(findings, 'calories')).toEqual({ kind: 'calories', pct: -25, current: 1500, usual: 2000 });
		expect(find(findings, 'protein')).toBeUndefined();
		expect(find(findings, 'onTarget')).toEqual({ kind: 'onTarget', days: 4, calories: { hits: 4, side: 'atOrUnder' }, protein: { hits: 4 } });
		// Counted in, the six days would average 1067 kcal and 103 g, and both would be said.
		expect(kinds(say(log))).toEqual(['calories', 'protein', 'onTarget']);
	});

	it('makes the usual from whole days too', () => {
		// The thirty days before: ten whole at 2000, ten part-logged at 500. The week is at 1500.
		const log = logOf([...stretch(1, 6, { kcal: 1500 }), ...stretch(8, 17), ...stretch(18, 27, { kcal: 500 })]);
		const part = Array.from({ length: 10 }, (_, i) => 18 + i);
		expect(find(say(log, LOSE, [], part), 'calories')).toEqual({ kind: 'calories', pct: -25, current: 1500, usual: 2000 });
		// Counted in, the usual would be 1250 and the same week would read as 20% above it.
		expect(find(say(log), 'calories')).toMatchObject({ pct: 20, usual: 1250 });
	});

	it('compares nothing without seven whole days of usual, and says why', () => {
		// Five days this week and six before it: the six are the ones counted out.
		const findings = say(logOf([...stretch(1, 5, { kcal: 900 }), ...stretch(7, 12)]));
		expect(find(findings, 'calories')).toBeUndefined();
		expect(find(findings, 'noUsual')).toEqual({ kind: 'noUsual', whole: 6, needed: 7 });
		// Seven is enough.
		const seven = logOf([...stretch(1, 5, { kcal: 900 }), ...stretch(7, 13)]);
		expect(kinds(say(seven))).toContain('calories');
		// Unless one of the seven is part-logged.
		expect(find(say(seven, LOSE, [], [13]), 'noUsual')).toEqual({ kind: 'noUsual', whole: 6, needed: 7 });
	});

	it('still counts a part-logged day as a day with food logged', () => {
		// Seven days in a row, every one part-logged: a run of logging, and nothing to average.
		const findings = say(logOf(stretch(0, 6, { kcal: 300, protein: 20 })), LOSE, [], [0, 1, 2, 3, 4, 5, 6]);
		expect(kinds(findings)).toEqual(['loggingRun', 'tooFewDays']);
		expect(find(findings, 'tooFewDays')).toEqual({ kind: 'tooFewDays', whole: 0, part: 7, needed: 4 });
	});

	it('says water is off the usual only on four days of water or more', () => {
		const withWater = (days: number) =>
			logOf([
				...stretch(1, days, { waterMl: 1000 }),
				...stretch(days + 1, 6),
				...stretch(7, 26, { waterMl: 2000 })
			]);
		expect(find(say(withWater(4)), 'water')).toEqual({ kind: 'water', pct: -50 });
		expect(find(say(withWater(3)), 'water')).toBeUndefined();
		// Above the usual is said as readily as below it.
		expect(find(say(ordinary({ waterMl: 3000 }, { waterMl: 2000 })), 'water')).toEqual({ kind: 'water', pct: 50 });
		expect(find(say(ordinary({ waterMl: 2300 }, { waterMl: 2000 })), 'water')).toBeUndefined();
	});

	it('says water on its own days, however much of the food was logged', () => {
		// Every day of the week part-logged for food: the drinks are no less complete for it.
		const findings = say(ordinary({ waterMl: 3000 }, { waterMl: 2000 }), LOSE, [], [1, 2, 3, 4, 5, 6]);
		expect(kinds(findings)).toEqual(['water', 'tooFewDays']);
	});

	it('gives the weight against a week before, and a month before when there is one', () => {
		const weights: WeightPoint[] = [
			{ day: ago(31), kg: 84 },
			{ day: ago(8), kg: 82 },
			{ day: ago(1), kg: 81 }
		];
		expect(find(say(ordinary(), LOSE, weights), 'weight')).toEqual({
			kind: 'weight',
			week: { kg: -1, since: ago(8) },
			month: { kg: -3, since: ago(31) }
		});
		expect(find(say(ordinary(), LOSE, weights.slice(1)), 'weight')).toMatchObject({ month: null });
		expect(find(say(ordinary(), LOSE, []), 'weight')).toBeUndefined();
	});

	it('says only what the weight shows when no food is logged this week', () => {
		const weights: WeightPoint[] = [{ day: ago(8), kg: 82 }, { day: ago(1), kg: 81 }];
		expect(kinds(say(logOf(stretch(7, 26)), LOSE, weights))).toEqual(['weight']);
		expect(say(logOf(stretch(7, 26)))).toEqual([]);
	});

	it('says a run of seven logged days or more', () => {
		expect(find(say(logOf(stretch(0, 6))), 'loggingRun')).toEqual({ kind: 'loggingRun', days: 7 });
		expect(find(say(logOf(stretch(0, 5))), 'loggingRun')).toBeUndefined();
	});

	it('leaves the targets out when none are set', () => {
		expect(kinds(say(ordinary(), { calories: 0, protein: 0, direction: 'maintain' }))).toEqual([]);
		expect(find(say(ordinary(), { ...LOSE, protein: 0 }), 'onTarget')).toMatchObject({ protein: null, calories: { hits: 6 } });
		expect(find(say(ordinary(), { ...GAIN, calories: 0 }), 'onTarget')).toMatchObject({ calories: null, protein: { hits: 6 } });
		expect(find(say(ordinary(), GAIN), 'onTarget')).toMatchObject({ calories: { side: 'atOrOver' } });
	});

	it('reads in a fixed order', () => {
		const log = logOf([...stretch(0, 6, { kcal: 1500, protein: 150, waterMl: 1000 }), ...stretch(7, 26, { protein: 100, waterMl: 2000 })]);
		const weights: WeightPoint[] = [{ day: ago(8), kg: 82 }, { day: ago(0), kg: 81 }];
		// Seven days at protein in a row, for the first time: the usual was 100 g.
		expect(kinds(say(log, LOSE, weights))).toEqual(['proteinRunFirst', 'weight', 'calories', 'protein', 'water', 'onTarget', 'loggingRun']);
	});
});

describe('what gets eaten', () => {
	it('counts a food however it was typed, and keeps the name as first logged', () => {
		const got = foodPatterns([
			{ name: 'Greek Yogurt', day: ago(3) },
			{ name: 'greek  yogurt ', day: ago(3) },
			{ name: 'GREEK YOGURT', day: ago(1) },
			{ name: 'Oatmeal', day: ago(1) }
		]);
		expect(got.top).toEqual([
			{ name: 'Greek Yogurt', times: 3, days: 2 },
			{ name: 'Oatmeal', times: 1, days: 1 }
		]);
		expect(got).toMatchObject({ meals: 4, daysLogged: 2, mealsPerDay: 2 });
	});

	it('orders by times logged, then days, then name', () => {
		const got = foodPatterns([
			{ name: 'Eggs', day: ago(1) },
			{ name: 'Eggs', day: ago(1) },
			{ name: 'Rice', day: ago(1) },
			{ name: 'Rice', day: ago(2) },
			{ name: 'banana', day: ago(1) },
			{ name: 'Apple', day: ago(1) }
		]);
		// Both twice, but rice on two days; then the two logged once, by name whatever their case.
		expect(got.top.map((f) => f.name)).toEqual(['Rice', 'Eggs', 'Apple', 'banana']);
	});

	it('keeps the five most logged, and skips a meal with no name', () => {
		const meals = ['a', 'b', 'c', 'd', 'e', 'f', '  '].map((name) => ({ name, day: ago(0) }));
		const got = foodPatterns(meals);
		expect(got.top.map((f) => f.name)).toEqual(['a', 'b', 'c', 'd', 'e']);
		expect(got.meals).toBe(6);
		expect(foodPatterns([])).toEqual({ meals: 0, daysLogged: 0, mealsPerDay: 0, top: [] });
	});
});
