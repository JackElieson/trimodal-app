// What the Food trends page is given, gathered from a real (in-memory) database.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dayFromIso, isoOfDay } from '../../src/lib/core/days.ts';
import type { Meal } from '../../src/lib/core/food/meal.ts';
import { DEFAULT_PLAN_INPUTS, DEFAULT_TARGETS } from '../../src/lib/core/food/plan.ts';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import { dailyReadings, users, weightEntries } from '../../src/lib/server/db/schema.ts';
import { sayLogged } from '../../src/lib/server/food-days.ts';
import { loadCalendarMonth, loadFoodTrends, weightHistory } from '../../src/lib/server/food-trends.ts';
import { addWater, createMeal, deleteMeal, savePlan, setWeight } from '../../src/lib/server/food.ts';

const ME = 'athlete-1';
const OTHER = 'athlete-2';
// Thursday 26 Nov 2026, 10:00 in Denver (UTC-7).
const NOW = new Date(Date.UTC(2026, 10, 26, 17, 0, 0));
const TODAY = '2026-11-26';
const ago = (n: number) => isoOfDay(dayFromIso(TODAY) - n);
/** Noon in Denver on a day. */
const noon = (day: string) => Date.parse(`${day}T19:00:00Z`);

let db: AppDb;
let serial = 0;
beforeEach(() => {
	db = openDatabase(':memory:');
	serial = 0;
	db.insert(users)
		.values([
			{ id: ME, timeZone: 'America/Denver', createdAt: NOW },
			{ id: OTHER, timeZone: 'America/Denver', createdAt: NOW }
		])
		.run();
});
afterEach(() => closeDatabase(db));

function eat(day: string, over: Partial<Meal> = {}, userId = ME): string {
	const id = `meal-${String(++serial).padStart(6, '0')}`;
	createMeal(
		db,
		userId,
		{
			id,
			loggedAtMs: noon(day) + serial,
			day,
			name: 'Dinner',
			kcal: 1800,
			protein: 120,
			carbs: 0,
			fat: 0,
			saturatedFat: 0,
			sugars: 0,
			fiber: 0,
			sodium: 0,
			ingredients: [],
			imageUrl: null,
			origin: 'typed',
			...over
		},
		NOW
	);
	return id;
}

const plan = (over: { calories?: number; protein?: number; direction?: 'lose' | 'maintain' | 'gain'; weightGoalKg?: number }) =>
	savePlan(
		db,
		ME,
		{
			inputs: { ...DEFAULT_PLAN_INPUTS, direction: over.direction ?? 'lose', weightGoalKg: over.weightGoalKg ?? 0 },
			targets: { ...DEFAULT_TARGETS, calories: over.calories ?? 2000, protein: over.protein ?? 100 },
			suggested: { calories: 0, protein: 0, fat: 0, carbs: 0 }
		},
		NOW
	);

describe('the trends of an empty log', () => {
	it('has nothing in it, and stands on the default targets', () => {
		const trends = loadFoodTrends(db, ME, NOW);
		expect(trends.today).toBe(TODAY);
		expect(trends.earliest).toBeNull();
		expect(trends.goals).toEqual({ calories: DEFAULT_TARGETS.calories, protein: DEFAULT_TARGETS.protein, direction: 'maintain' });
		expect(trends.week).toMatchObject({ loggedDays: 0, wholeDays: 0, avgCalories: null, avgProtein: null });
		expect(trends.findings).toEqual([]);
		expect(trends.weights).toEqual([]);
		expect(trends.weightChange).toEqual({ week: null, month: null });
		expect(trends.patterns.meals).toBe(0);
		expect(trends.month).toEqual({ month: '2026-11', marks: {} });
		expect(trends.weightGoalKg).toBe(0);
	});
});

describe('the trends of a log', () => {
	it('is today in the athlete\'s zone, whatever the server\'s clock says', () => {
		// 03:00 UTC on the 27th is still the evening of the 26th in Denver.
		expect(loadFoodTrends(db, ME, new Date(Date.UTC(2026, 10, 27, 3, 0, 0))).today).toBe(TODAY);
		expect(loadFoodTrends(db, ME, new Date(Date.UTC(2026, 10, 27, 8, 0, 0))).today).toBe('2026-11-27');
	});

	it('counts this athlete\'s live meals and nobody else\'s', () => {
		plan({ calories: 2000, protein: 100, direction: 'lose' });
		eat(ago(0), { kcal: 900, protein: 60 });
		eat(ago(0), { kcal: 700, protein: 50 });
		eat(ago(1), { kcal: 2300, protein: 90 });
		eat(ago(4), { kcal: 2000, protein: 100 });
		eat(ago(5), { kcal: 2100, protein: 100 });
		eat(ago(1), { kcal: 5000, protein: 500 }, OTHER);
		deleteMeal(db, ME, eat(ago(2), { kcal: 4000, protein: 400 }), NOW);
		// Water alone does not make a day logged.
		addWater(db, ME, { id: 'water-000001', day: ago(3), loggedAtMs: noon(ago(3)), ml: 500 }, NOW);

		const trends = loadFoodTrends(db, ME, NOW);
		expect(trends.earliest).toBe(ago(5));
		expect(trends.week).toMatchObject({ loggedDays: 4, wholeDays: 4 });
		// (1600 + 2300 + 2000 + 2100) / 4 and (110 + 90 + 100 + 100) / 4.
		expect(trends.week.avgCalories).toBe(2000);
		expect(trends.week.avgProtein).toBe(100);
		expect(trends.week.days[6]).toMatchObject({ day: TODAY, kcal: 1600, protein: 110, meals: 2, mark: 'met', proteinMet: true });
		expect(trends.week.days[5]).toMatchObject({ kcal: 2300, mark: 'missed', proteinMet: false });
		expect(trends.week.days[4]).toMatchObject({ logged: false, mark: null });
		expect(trends.month.marks).toEqual({ [ago(0)]: 'met', [ago(1)]: 'missed', [ago(4)]: 'met', [ago(5)]: 'missed' });
		expect(trends.protein).toMatchObject({ current: 1, longest: 2 });
		expect(trends.findings.map((f) => f.kind)).toEqual(['onTarget', 'noUsual']);
		// What gets eaten leaves out the deleted meal and the other athlete's too.
		expect(trends.patterns).toMatchObject({ meals: 5, daysLogged: 4 });
	});

	it('judges every day by the targets as they are now', () => {
		eat(ago(0), { kcal: 1800 });
		// No plan saved: the defaults stand in (2000 kcal, maintaining), and 1800 is under.
		expect(loadFoodTrends(db, ME, NOW).month.marks[TODAY]).toBe('missed');
		plan({ calories: 2000, direction: 'lose' });
		expect(loadFoodTrends(db, ME, NOW).month.marks[TODAY]).toBe('met');
		plan({ calories: 0, direction: 'lose' });
		expect(loadFoodTrends(db, ME, NOW).month.marks[TODAY]).toBe('logged');
	});

	it('finds runs and firsts across the whole log, not a window of it', () => {
		plan({ protein: 100 });
		// A run of nine, well over a year back.
		for (let n = 500; n < 509; n++) eat(ago(n), { protein: 100 });
		for (let n = 0; n < 7; n++) eat(ago(n), { protein: 100 });
		const trends = loadFoodTrends(db, ME, NOW);
		expect(trends.earliest).toBe(ago(508));
		expect(trends.protein).toMatchObject({ current: 7, longest: 9 });
		// Seven in a row is not a first: nine was reached before.
		expect(trends.findings.map((f) => f.kind)).not.toContain('proteinRunFirst');
		expect(trends.findings).toContainEqual({ kind: 'loggingRun', days: 7 });
	});

	it('draws what gets eaten from the last thirty days only', () => {
		eat(ago(0), { name: 'Oatmeal' });
		eat(ago(29), { name: 'oatmeal ' });
		eat(ago(29), { name: 'Chicken bowl' });
		eat(ago(30), { name: 'Chicken bowl' });
		eat(ago(3), { name: 'Chicken bowl' }, OTHER);
		const { patterns, patternDays } = loadFoodTrends(db, ME, NOW);
		expect(patternDays).toBe(30);
		expect(patterns).toMatchObject({ meals: 3, daysLogged: 2, mealsPerDay: 1.5 });
		expect(patterns.top).toEqual([
			{ name: 'oatmeal', times: 2, days: 2 },
			{ name: 'Chicken bowl', times: 1, days: 1 }
		]);
	});

	it('carries the weight goal and the changes in weight', () => {
		plan({ direction: 'lose', weightGoalKg: 77 });
		setWeight(db, ME, ago(31), 84, noon(ago(31)), NOW);
		setWeight(db, ME, ago(8), 82, noon(ago(8)), NOW);
		setWeight(db, ME, ago(0), 81, noon(ago(0)), NOW);
		const trends = loadFoodTrends(db, ME, NOW);
		expect(trends.weightGoalKg).toBe(77);
		expect(trends.weights).toEqual([
			{ day: ago(31), kg: 84 },
			{ day: ago(8), kg: 82 },
			{ day: ago(0), kg: 81 }
		]);
		expect(trends.weightChange).toEqual({ week: { kg: -1, since: ago(8) }, month: { kg: -3, since: ago(31) } });
		// 81 this week against a mean of 83 over the month before.
		expect(trends.weightNote).toEqual({ shiftKg: -2, steady: null });
		// With no food at all, the weight is still said.
		expect(trends.findings.map((f) => f.kind)).toEqual(['weight']);
	});
});

describe('a part-logged day in the trends', () => {
	/** What the watch counted burned on a day, read at `readAt` (by default now, after the day was over). */
	const burn = (day: string, kcal: number, readAt = NOW, userId = ME) =>
		db
			.insert(dailyReadings)
			.values({ userId, day, kcalTotal: kcal, source: 'garmin', updatedAt: readAt })
			.onConflictDoUpdate({ target: [dailyReadings.userId, dailyReadings.day], set: { kcalTotal: kcal, updatedAt: readAt } })
			.run();

	/** Five ordinary days (2000 kcal, 120 g), and a sixth with one snack on it. */
	const snackWeek = () => {
		plan({ calories: 2000, protein: 100, direction: 'lose' });
		for (let n = 1; n <= 5; n++) eat(ago(n), { kcal: 2000 });
		eat(ago(6), { kcal: 300, protein: 5 });
	};

	it('is drawn, and left out of the averages, the counts and the calendar\'s two sides', () => {
		snackWeek();
		burn(ago(6), 2600);
		const trends = loadFoodTrends(db, ME, NOW);
		expect(trends.week).toMatchObject({ loggedDays: 6, wholeDays: 5, avgCalories: 2000, avgProtein: 120, calorieHits: 5, proteinHits: 5 });
		expect(trends.week.days[0]).toMatchObject({ day: ago(6), logged: true, part: true, kcal: 300, meals: 1, mark: 'part' });
		expect(trends.month.marks[ago(6)]).toBe('part');
		expect(trends.findings).toContainEqual({ kind: 'onTarget', days: 5, calories: { hits: 5, side: 'atOrUnder' }, protein: { hits: 5 } });
		// It is still a day with food on it.
		expect(trends.earliest).toBe(ago(6));
		expect(trends.patterns).toMatchObject({ meals: 6, daysLogged: 6 });
	});

	it('is read against the target where the watch has no count', () => {
		snackWeek();
		// 300 is under half of the 2000 target, in the week and on the calendar alike.
		const before = loadFoodTrends(db, ME, NOW);
		expect(before.week).toMatchObject({ wholeDays: 5 });
		expect(before.month.marks[ago(6)]).toBe('part');
		expect(loadCalendarMonth(db, ME, '2026-11', NOW).marks[ago(6)]).toBe('part');
		// With no target either, there is nothing to read it against, and it counts.
		plan({ calories: 0, protein: 100, direction: 'lose' });
		const trends = loadFoodTrends(db, ME, NOW);
		expect(trends.week).toMatchObject({ wholeDays: 6, avgCalories: 1717 });
		expect(trends.month.marks[ago(6)]).toBe('logged');
	});

	it('goes by the watch, not the target, on a day the watch counted', () => {
		plan({ calories: 2000, direction: 'lose' });
		for (let n = 1; n <= 5; n++) eat(ago(n), { kcal: 2000 });
		// 1200 clears half of the 2000 target and is under half of the 2600 burned.
		eat(ago(6), { kcal: 1200 });
		expect(loadFoodTrends(db, ME, NOW).week.wholeDays).toBe(6);
		burn(ago(6), 2600);
		expect(loadFoodTrends(db, ME, NOW).week.wholeDays).toBe(5);
		// Exactly half is a whole day.
		burn(ago(6), 2400);
		expect(loadFoodTrends(db, ME, NOW).week.wholeDays).toBe(6);
	});

	it('does not use a count the watch had only got part of the way through', () => {
		plan({ calories: 2000, direction: 'lose' });
		for (let n = 1; n <= 5; n++) eat(ago(n), { kcal: 2000 });
		eat(ago(6), { kcal: 1200 });
		// Read at 23:30 on its own day in Denver (06:30 UTC the next day): the day so far.
		const day = ago(6);
		burn(day, 2600, new Date(Date.parse(`${ago(5)}T06:30:00Z`)));
		expect(loadFoodTrends(db, ME, NOW).week.wholeDays).toBe(6);
		// Read again half an hour after midnight: the whole day's count.
		burn(day, 2600, new Date(Date.parse(`${ago(5)}T07:30:00Z`)));
		expect(loadFoodTrends(db, ME, NOW).week.wholeDays).toBe(5);
	});

	it('reads today against the target, never the watch\'s count so far', () => {
		plan({ calories: 2000, direction: 'lose' });
		for (let n = 1; n <= 4; n++) eat(ago(n), { kcal: 2000 });
		eat(ago(0), { kcal: 700 });
		burn(ago(0), 900);
		// 700 is over half of the 900 counted so far and under half of the target.
		let trends = loadFoodTrends(db, ME, NOW);
		expect(trends.week).toMatchObject({ loggedDays: 5, wholeDays: 4, avgCalories: 2000 });
		expect(trends.week.days[6]).toMatchObject({ part: true, mark: 'part' });
		eat(ago(0), { kcal: 300 });
		trends = loadFoodTrends(db, ME, NOW);
		expect(trends.week).toMatchObject({ wholeDays: 5, avgCalories: 1800 });
		expect(trends.week.days[6]).toMatchObject({ part: false, mark: 'met' });
	});

	it('compares the whole days with a usual made of whole days', () => {
		plan({ calories: 2000, protein: 100, direction: 'lose' });
		// This week: four days at 1500 and two snacks. Before it: ten days at 2000 and ten snacks.
		for (let n = 1; n <= 4; n++) eat(ago(n), { kcal: 1500 });
		for (let n = 5; n <= 6; n++) eat(ago(n), { kcal: 200, protein: 5 });
		for (let n = 8; n <= 17; n++) eat(ago(n), { kcal: 2000 });
		for (let n = 18; n <= 27; n++) eat(ago(n), { kcal: 200, protein: 5 });
		const { findings } = loadFoodTrends(db, ME, NOW);
		// 1500 against 2000. With the snacks counted it would be 1067 against 1100, and not worth saying.
		expect(findings).toContainEqual({ kind: 'calories', pct: -25, current: 1500, usual: 2000 });
		expect(findings.map((f) => f.kind)).toEqual(['calories', 'onTarget']);
	});

	it('takes the athlete\'s word over the rule, either way, until it is taken back', () => {
		snackWeek();
		burn(ago(6), 2600);
		sayLogged(db, ME, ago(6), 'whole', NOW);
		let trends = loadFoodTrends(db, ME, NOW);
		// (5 x 2000 + 300) / 6 = 1716.67
		expect(trends.week).toMatchObject({ wholeDays: 6, avgCalories: 1717 });
		expect(trends.month.marks[ago(6)]).toBe('met');

		sayLogged(db, ME, ago(1), 'part', NOW);
		trends = loadFoodTrends(db, ME, NOW);
		// (4 x 2000 + 300) / 5
		expect(trends.week).toMatchObject({ wholeDays: 5, avgCalories: 1660 });
		expect(trends.month.marks[ago(1)]).toBe('part');

		sayLogged(db, ME, ago(6), null, NOW);
		sayLogged(db, ME, ago(1), null, NOW);
		expect(loadFoodTrends(db, ME, NOW).week).toMatchObject({ wholeDays: 5, avgCalories: 2000 });
	});

	it('is nobody else\'s to say, and nobody else\'s watch', () => {
		snackWeek();
		burn(ago(6), 200, NOW, OTHER);
		sayLogged(db, OTHER, ago(6), 'whole', NOW);
		sayLogged(db, OTHER, ago(1), 'part', NOW);
		expect(loadFoodTrends(db, ME, NOW).week).toMatchObject({ wholeDays: 5, avgCalories: 2000 });
	});

	it('leaves the week unaveraged when part-logged days leave fewer than four whole', () => {
		plan({ calories: 2000, protein: 100, direction: 'lose' });
		for (let n = 1; n <= 3; n++) eat(ago(n), { kcal: 2000 });
		for (let n = 4; n <= 6; n++) eat(ago(n), { kcal: 300, protein: 5 });
		const trends = loadFoodTrends(db, ME, NOW);
		expect(trends.week).toMatchObject({ loggedDays: 6, wholeDays: 3, avgCalories: null, avgProtein: null });
		expect(trends.findings).toEqual([{ kind: 'tooFewDays', whole: 3, part: 3, needed: 4 }]);
	});

	it('is marked in any month of the calendar', () => {
		plan({ calories: 2000, direction: 'lose' });
		eat('2026-10-10', { kcal: 400 });
		eat('2026-10-11', { kcal: 1900 });
		eat('2026-10-12', { kcal: 1900 });
		burn('2026-10-10', 2700);
		burn('2026-10-11', 2700);
		sayLogged(db, ME, '2026-10-12', 'part', NOW);
		expect(loadCalendarMonth(db, ME, '2026-10', NOW).marks).toEqual({
			'2026-10-10': 'part',
			'2026-10-11': 'met',
			'2026-10-12': 'part'
		});
	});
});

describe('a weight for each day', () => {
	const scale = (day: string, kg: number, at: number, userId = ME) =>
		db
			.insert(weightEntries)
			.values({ id: `garmin:${userId}:${at}`, userId, measuredAt: new Date(at), day, weightKg: kg, source: 'garmin', createdAt: NOW })
			.run();

	it('takes the last reading of a day, whoever took it', () => {
		setWeight(db, ME, ago(2), 82, noon(ago(2)), NOW);
		// The scale read later that day; a morning reading and a typed one on another.
		scale(ago(2), 81.6, noon(ago(2)) + 3_600_000);
		scale(ago(1), 81.2, noon(ago(1)) - 3_600_000);
		setWeight(db, ME, ago(1), 81.4, noon(ago(1)), NOW);
		scale(ago(1), 99, noon(ago(1)), OTHER);
		expect(weightHistory(db, ME, TODAY)).toEqual([
			{ day: ago(2), kg: 81.6 },
			{ day: ago(1), kg: 81.4 }
		]);
	});

	it('stops at the day asked for', () => {
		setWeight(db, ME, ago(2), 82, noon(ago(2)), NOW);
		setWeight(db, ME, ago(0), 81, noon(ago(0)), NOW);
		expect(weightHistory(db, ME, ago(1))).toEqual([{ day: ago(2), kg: 82 }]);
	});
});

describe('a month of the calendar', () => {
	it('marks the days of that month with food logged, and no others', () => {
		plan({ calories: 2000, direction: 'gain' });
		eat('2026-10-01', { kcal: 2500 });
		eat('2026-10-31', { kcal: 1500 });
		eat('2026-09-30', { kcal: 2500 });
		eat('2026-11-01', { kcal: 2500 });
		eat('2026-10-15', { kcal: 2500 }, OTHER);
		expect(loadCalendarMonth(db, ME, '2026-10', NOW)).toEqual({
			month: '2026-10',
			marks: { '2026-10-01': 'met', '2026-10-31': 'missed' }
		});
		expect(loadCalendarMonth(db, ME, '2025-01', NOW)).toEqual({ month: '2025-01', marks: {} });
	});

	it('shows nothing past today', () => {
		eat(ago(0));
		eat('2026-11-28');
		expect(Object.keys(loadCalendarMonth(db, ME, '2026-11', NOW).marks)).toEqual([TODAY]);
		expect(loadCalendarMonth(db, ME, '2026-12', NOW).marks).toEqual({});
	});
});
