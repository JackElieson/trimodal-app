// What the Balance view of Food is given, gathered from a real (in-memory)
// database: the food log, the watch's counts, the sessions and the weigh-ins.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dayFromIso, isoOfDay } from '../../src/lib/core/days.ts';
import type { Meal } from '../../src/lib/core/food/meal.ts';
import { DEFAULT_PLAN_INPUTS, DEFAULT_TARGETS, type WeightDirection } from '../../src/lib/core/food/plan.ts';
import type { Sport, UnitSystem } from '../../src/lib/core/enums.ts';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import { dailyReadings, profiles, sessions, strengthSessions, users } from '../../src/lib/server/db/schema.ts';
import { loadFoodBalance, sessionsByDay } from '../../src/lib/server/food-balance.ts';
import { sayLogged } from '../../src/lib/server/food-days.ts';
import { createMeal, savePlan, setWeight } from '../../src/lib/server/food.ts';

const ME = 'athlete-1';
const OTHER = 'athlete-2';
// Thursday 26 Nov 2026, 10:00 in Denver (UTC-7).
const NOW = new Date(Date.UTC(2026, 10, 26, 17, 0, 0));
const TODAY = '2026-11-26';
const ago = (n: number) => isoOfDay(dayFromIso(TODAY) - n);
/** An hour of a day on Denver's clock (UTC-7 in November), as an instant. */
const at = (day: string, hour: number, minute = 0) => new Date(Date.parse(`${day}T00:00:00Z`) + ((hour + 7) * 60 + minute) * 60_000);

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

function eat(day: string, kcal: number, protein = 100, userId = ME): void {
	const id = `meal-${String(++serial).padStart(6, '0')}`;
	const meal: Meal = {
		id,
		loggedAtMs: at(day, 12).getTime() + serial,
		day,
		name: 'Dinner',
		kcal,
		protein,
		carbs: 0,
		fat: 0,
		saturatedFat: 0,
		sugars: 0,
		fiber: 0,
		sodium: 0,
		ingredients: [],
		imageUrl: null,
		origin: 'typed'
	};
	createMeal(db, userId, meal, NOW);
}

/** A count from the watch, read at `readAt` (by default now, which is after any day before today). */
const burn = (day: string, total: number, parts: { resting?: number; active?: number; readAt?: Date; userId?: string } = {}) =>
	db
		.insert(dailyReadings)
		.values({
			userId: parts.userId ?? ME,
			day,
			kcalTotal: total,
			kcalResting: parts.resting ?? null,
			kcalActive: parts.active ?? null,
			source: 'garmin',
			updatedAt: parts.readAt ?? NOW
		})
		.run();

const cardio = (start: Date, minutes: number, over: { sport?: Sport; userId?: string; deleted?: boolean } = {}) =>
	db
		.insert(sessions)
		.values({
			id: `session-${++serial}`,
			userId: over.userId ?? ME,
			sport: over.sport ?? 'run',
			startTime: start,
			durationMin: minutes,
			rpe: 5,
			srpe: minutes * 5,
			createdAt: NOW,
			updatedAt: NOW,
			deletedAt: over.deleted ? NOW : null
		})
		.run();

const lifting = (start: Date, minutes: number, over: { userId?: string; deleted?: boolean } = {}) =>
	db
		.insert(strengthSessions)
		.values({
			id: `lift-${++serial}`,
			userId: over.userId ?? ME,
			startTime: start,
			durationMin: minutes,
			rpe: 7,
			srpe: minutes * 7,
			createdAt: NOW,
			updatedAt: NOW,
			deletedAt: over.deleted ? NOW : null
		})
		.run();

const plan = (over: { calories?: number; protein?: number; direction?: WeightDirection; changeKgPerWeek?: number } = {}) =>
	savePlan(
		db,
		ME,
		{
			inputs: { ...DEFAULT_PLAN_INPUTS, direction: over.direction ?? 'lose', changeKgPerWeek: over.changeKgPerWeek ?? 0 },
			targets: { ...DEFAULT_TARGETS, calories: over.calories ?? 2000, protein: over.protein ?? 120 },
			suggested: { calories: 0, protein: 0, fat: 0, carbs: 0 }
		},
		NOW
	);

const reads = (units: UnitSystem) =>
	db.insert(profiles).values({ userId: ME, units, weekStart: 7, createdAt: NOW, updatedAt: NOW }).run();

describe('the balance of an empty log', () => {
	it('has two stretches ending yesterday, and nothing in them', () => {
		const balance = loadFoodBalance(db, ME, NOW);
		expect(balance.today).toBe(TODAY);
		expect(balance.units).toBe('metric');
		expect(balance.goals).toEqual({ calories: DEFAULT_TARGETS.calories, protein: DEFAULT_TARGETS.protein });
		expect(balance.plan).toEqual({ direction: 'maintain', kgPerWeek: 0, perDay: null });
		expect(balance.week).toMatchObject({ from: ago(7), to: ago(1), counted: 0, whole: 0, part: 0, compared: 0, eaten: null, burned: null, difference: null });
		expect(balance.week.days.map((d) => d.day)).toEqual([ago(7), ago(6), ago(5), ago(4), ago(3), ago(2), ago(1)]);
		expect(balance.month).toMatchObject({ from: ago(28), to: ago(1), counted: 0, burned: null });
		expect(balance.month.kinds.map((r) => [r.kind, r.days])).toEqual([
			['lifting', 0],
			['training', 0],
			['none', 28]
		]);
		expect(balance.scale).toEqual({ kind: 'noWeighIn', latest: null });
		expect(balance.weight).toBeNull();
	});
});

describe('the stretches', () => {
	it('end the day before today in the athlete\'s zone, whatever the server\'s clock says', () => {
		// 03:00 UTC on the 27th is still the evening of the 26th in Denver.
		const balance = loadFoodBalance(db, ME, new Date(Date.UTC(2026, 10, 27, 3, 0, 0)));
		expect(balance.today).toBe(TODAY);
		expect(balance.week.to).toBe(ago(1));
		// And 08:00 UTC on the 27th is the 27th there.
		expect(loadFoodBalance(db, ME, new Date(Date.UTC(2026, 10, 27, 8, 0, 0))).week.to).toBe(TODAY);
	});

	it('leave today out: its food, its count and its sessions', () => {
		plan();
		eat(TODAY, 5000);
		burn(TODAY, 1200, { readAt: new Date(NOW.getTime() + 2 * 86_400_000) });
		cardio(at(TODAY, 8), 30);
		const balance = loadFoodBalance(db, ME, NOW);
		expect(balance.week).toMatchObject({ whole: 0, counted: 0 });
		expect(balance.month.kinds.map((r) => r.days)).toEqual([0, 0, 28]);
		expect(balance.month.counted).toBe(0);
	});
});

describe('the sessions of a day', () => {
	it('are on the day they started for the athlete, in the order they were done', () => {
		// 23:30 on the 24th in Denver is 06:30 UTC on the 25th.
		cardio(at(ago(2), 23, 30), 30);
		lifting(at(ago(2), 11), 45);
		// Midnight exactly starts the day.
		cardio(at(ago(3), 0), 20, { sport: 'swim' });
		expect(sessionsByDay(db, ME, ago(7), ago(1))).toEqual(
			new Map([
				[ago(3), [{ sport: 'swim', minutes: 20 }]],
				[
					ago(2),
					[
						{ sport: 'strength', minutes: 45 },
						{ sport: 'run', minutes: 30 }
					]
				]
			])
		);
	});

	it('take lifting known only from the watch as lifting', () => {
		cardio(at(ago(4), 17), 29, { sport: 'strength' });
		expect(sessionsByDay(db, ME, ago(7), ago(1)).get(ago(4))).toEqual([{ sport: 'strength', minutes: 29 }]);
		expect(loadFoodBalance(db, ME, NOW).week.days.find((d) => d.day === ago(4))?.kind).toBe('lifting');
	});

	it('leave out a deleted session, another athlete\'s, and one outside the days asked for', () => {
		cardio(at(ago(3), 9), 30, { deleted: true });
		lifting(at(ago(3), 10), 45, { deleted: true });
		cardio(at(ago(3), 11), 30, { userId: OTHER });
		lifting(at(ago(3), 12), 45, { userId: OTHER });
		// The last minute before the first day, and the first after the last.
		cardio(at(ago(8), 23, 59), 30);
		cardio(at(TODAY, 0), 30);
		expect(sessionsByDay(db, ME, ago(7), ago(1)).size).toBe(0);
		// The first and last minutes inside are in.
		cardio(at(ago(7), 0), 31);
		cardio(at(ago(1), 23, 59), 32);
		expect([...sessionsByDay(db, ME, ago(7), ago(1)).keys()]).toEqual([ago(7), ago(1)]);
	});
});

describe('the sessions of a day, east of Greenwich', () => {
	it('are on the athlete\'s own days there too', () => {
		// Tokyo is nine hours ahead: the first half hour of a day there is the afternoon before in UTC.
		const EAST = 'athlete-east';
		db.insert(users).values({ id: EAST, timeZone: 'Asia/Tokyo', createdAt: NOW }).run();
		const tokyo = (day: string, clock: string) => new Date(Date.parse(`${day}T${clock}:00+09:00`));
		cardio(tokyo(ago(8), '23:59'), 10, { userId: EAST });
		cardio(tokyo(ago(7), '00:30'), 31, { userId: EAST });
		cardio(tokyo(ago(1), '23:30'), 32, { userId: EAST });
		cardio(tokyo(TODAY, '00:00'), 10, { userId: EAST });
		expect(sessionsByDay(db, EAST, ago(7), ago(1))).toEqual(
			new Map([
				[ago(7), [{ sport: 'run', minutes: 31 }]],
				[ago(1), [{ sport: 'run', minutes: 32 }]]
			])
		);
	});
});

describe('the watch\'s count on a day', () => {
	it('is given with its two parts when it was read after the day was over', () => {
		burn(ago(1), 2600, { resting: 2100, active: 500 });
		burn(ago(2), 2900);
		const days = loadFoodBalance(db, ME, NOW).week.days;
		expect(days.at(-1)?.burned).toEqual({ total: 2600, resting: 2100, active: 500 });
		expect(days.at(-2)?.burned).toEqual({ total: 2900, resting: null, active: null });
	});

	it('is not given when it was read while the day was still running, or belongs to someone else', () => {
		burn(ago(1), 1400, { readAt: at(ago(1), 23, 30) });
		burn(ago(2), 2600, { userId: OTHER });
		const balance = loadFoodBalance(db, ME, NOW);
		expect(balance.week.counted).toBe(0);
		expect(balance.week.days.every((d) => d.burned === null)).toBe(true);
	});
});

describe('seven days of food and counts', () => {
	beforeEach(() => {
		plan({ calories: 2000, protein: 120 });
		for (let n = 1; n <= 7; n++) burn(ago(n), 2600);
		eat(ago(1), 2200, 130);
		eat(ago(2), 2500, 150);
		eat(ago(3), 2100, 100);
		// Under half of the 2,600 the watch counted: part-logged.
		eat(ago(4), 600, 125);
		eat(ago(5), 2400, 140);
	});

	it('are compared where the food is whole and the watch has a count', () => {
		const week = loadFoodBalance(db, ME, NOW).week;
		expect(week.days.map((d) => d.logged)).toEqual([null, null, 'whole', 'part', 'whole', 'whole', 'whole']);
		// (2,200 + 2,500 + 2,100 + 2,400) / 4 = 2,300 against 2,600.
		expect(week).toMatchObject({ counted: 7, whole: 4, part: 1, compared: 4, eaten: 2300, burned: 2600, difference: -300 });
	});

	it('mark a part-logged day at the protein target as having met it', () => {
		const days = loadFoodBalance(db, ME, NOW).week.days;
		expect(days.map((d) => d.proteinMet)).toEqual([false, false, true, true, false, true, true]);
	});

	it('follow what the athlete says about a day', () => {
		sayLogged(db, ME, ago(4), 'whole', NOW);
		// (9,200 + 600) / 5 = 1,960.
		expect(loadFoodBalance(db, ME, NOW).week).toMatchObject({ compared: 5, eaten: 1960, burned: 2600, difference: -640 });
		sayLogged(db, ME, ago(1), 'part', NOW);
		// (2,500 + 2,100 + 600 + 2,400) / 4 = 1,900.
		expect(loadFoodBalance(db, ME, NOW).week).toMatchObject({ compared: 4, part: 1, eaten: 1900 });
		sayLogged(db, ME, ago(2), 'part', NOW);
		expect(loadFoodBalance(db, ME, NOW).week).toMatchObject({ compared: 3, part: 2, eaten: null, burned: null, difference: null });
	});

	it('read a day that is over against what the watch counted on it, not the target', () => {
		// 1,100 is over half of the 2,000 target and under half of the 2,600 the watch counted.
		eat(ago(6), 1100);
		expect(loadFoodBalance(db, ME, NOW).week.days[1]).toMatchObject({ day: ago(6), logged: 'part' });
		// With no count for that day, the target is all there is to read it against.
		db.delete(dailyReadings).run();
		expect(loadFoodBalance(db, ME, NOW).week.days[1]).toMatchObject({ day: ago(6), logged: 'whole', burned: null });
	});

	it('do not compare a whole day the watch has no count for', () => {
		// Six days ago has no count read after it: its food is read against the target, and it is whole.
		db.delete(dailyReadings).run();
		for (let n = 1; n <= 5; n++) burn(ago(n), 2600);
		eat(ago(6), 1500, 80);
		const week = loadFoodBalance(db, ME, NOW).week;
		expect(week.days[1]).toMatchObject({ day: ago(6), logged: 'whole', burned: null });
		expect(week).toMatchObject({ counted: 5, whole: 5, compared: 4, eaten: 2300 });
	});

	it('are this athlete\'s food only', () => {
		eat(ago(6), 2000, 100, OTHER);
		eat(ago(7), 2000, 100, OTHER);
		expect(loadFoodBalance(db, ME, NOW).week).toMatchObject({ whole: 4, compared: 4 });
	});
});

describe('the plan beside it', () => {
	it('gives a rate as kcal a day, counted in the units the athlete reads', () => {
		reads('imperial');
		// A pound a week at 3,500 kcal a pound.
		plan({ direction: 'lose', changeKgPerWeek: 0.45359237 });
		expect(loadFoodBalance(db, ME, NOW).plan).toEqual({ direction: 'lose', kgPerWeek: 0.45359237, perDay: 500 });
	});

	it('counts a kilogram at 7,700 for an athlete on metric', () => {
		plan({ direction: 'gain', changeKgPerWeek: 0.5 });
		expect(loadFoodBalance(db, ME, NOW)).toMatchObject({ units: 'metric', plan: { direction: 'gain', perDay: 550 } });
	});

	it('gives no rate when the plan is to stay level, or sets none', () => {
		plan({ direction: 'maintain', changeKgPerWeek: 0.5 });
		expect(loadFoodBalance(db, ME, NOW).plan.perDay).toBeNull();
		plan({ direction: 'lose', changeKgPerWeek: 0 });
		expect(loadFoodBalance(db, ME, NOW).plan.perDay).toBeNull();
	});

	it('gives the targets as they are now', () => {
		plan({ calories: 2380, protein: 149 });
		expect(loadFoodBalance(db, ME, NOW).goals).toEqual({ calories: 2380, protein: 149 });
	});
});

describe('twenty-eight days', () => {
	it('give the watch\'s mean over the days it has a count for', () => {
		for (let n = 1; n <= 28; n++) burn(ago(n), n <= 8 ? 2900 : 2600, { resting: 2100, active: n <= 8 ? 800 : 500 });
		// A count 29 days ago is outside the stretch.
		burn(ago(29), 9000, { resting: 9000, active: 0 });
		// (8 x 2,900 + 20 x 2,600) / 28 = 2,685.7; active (8 x 800 + 20 x 500) / 28 = 585.7.
		expect(loadFoodBalance(db, ME, NOW).month).toMatchObject({
			from: ago(28),
			to: ago(1),
			counted: 28,
			burned: { days: 28, total: 2686, resting: 2100, active: 586 }
		});
	});

	it('give no mean on six days of counts, and one on seven', () => {
		for (let n = 1; n <= 6; n++) burn(ago(n), 2600);
		expect(loadFoodBalance(db, ME, NOW).month).toMatchObject({ counted: 6, burned: null });
		burn(ago(20), 2600);
		expect(loadFoodBalance(db, ME, NOW).month).toMatchObject({ counted: 7, burned: { days: 7, total: 2600 } });
	});

	it('are split by the kind of day each was', () => {
		plan({ calories: 2000, protein: 120 });
		// The watch counted 2,900 on lifting days, 2,700 on the other training days and 2,600 on the rest.
		for (let n = 1; n <= 28; n++) burn(ago(n), [2, 5, 9].includes(n) ? 2900 : [3, 10, 17, 24].includes(n) ? 2700 : 2600);
		for (const n of [2, 5, 9]) lifting(at(ago(n), 11), 45);
		// A run on a lifting day does not make it another kind of day.
		cardio(at(ago(2), 18), 30);
		for (const n of [3, 10, 17, 24]) cardio(at(ago(n), 7), 30);
		// A lifting day outside the stretch.
		lifting(at(ago(29), 11), 45);
		eat(ago(2), 2500, 150);
		eat(ago(5), 2400, 140);
		eat(ago(9), 2000, 110);
		eat(ago(3), 2100, 100);
		const kinds = loadFoodBalance(db, ME, NOW).month.kinds;
		// Lifting: (2,500 + 2,400 + 2,000) / 3 = 2,300; protein 400 / 3 = 133.3.
		expect(kinds[0]).toEqual({ kind: 'lifting', days: 3, counted: 3, burned: 2900, whole: 3, eaten: 2300, protein: 133, logged: 3, proteinMet: 2 });
		// Other training: four days, one of them with food.
		expect(kinds[1]).toEqual({ kind: 'training', days: 4, counted: 4, burned: 2700, whole: 1, eaten: null, protein: null, logged: 1, proteinMet: 0 });
		expect(kinds[2]).toMatchObject({ kind: 'none', days: 21, counted: 21, burned: 2600, whole: 0, logged: 0 });
	});
});

describe('against the scale', () => {
	it('reaches back past the twenty-eight days for the days between two weigh-ins', () => {
		plan({ calories: 2000, protein: 120 });
		setWeight(db, ME, ago(31), 83, at(ago(31), 7).getTime(), NOW);
		setWeight(db, ME, ago(1), 81.6, at(ago(1), 7).getTime(), NOW);
		for (let n = 1; n <= 40; n++) {
			burn(ago(n), 2600);
			eat(ago(n), 2000);
		}
		const balance = loadFoodBalance(db, ME, NOW);
		// Thirty days between: 31 days ago up to 2 days ago, every one compared.
		expect(balance.scale).toMatchObject({ kind: 'compared', from: ago(31), to: ago(1), days: 30, compared: 30, perDay: -600 });
		expect(balance.scale.kind === 'compared' && balance.scale.measuredKg).toBeCloseTo(-1.4, 10);
		expect(balance.weight).toEqual({ day: ago(1), kg: 81.6 });
	});

	it('says when too few of the days between are compared', () => {
		setWeight(db, ME, ago(29), 83, at(ago(29), 7).getTime(), NOW);
		setWeight(db, ME, ago(1), 81.6, at(ago(1), 7).getTime(), NOW);
		for (let n = 2; n <= 16; n++) {
			burn(ago(n), 2600);
			eat(ago(n), 2000);
		}
		expect(loadFoodBalance(db, ME, NOW).scale).toEqual({ kind: 'tooFewDays', from: ago(29), to: ago(1), days: 28, compared: 15, needed: 16 });
	});

	it('uses this athlete\'s weigh-ins only, and the last reading of a day', () => {
		setWeight(db, OTHER, ago(29), 70, at(ago(29), 7).getTime(), NOW);
		setWeight(db, OTHER, ago(1), 60, at(ago(1), 7).getTime(), NOW);
		expect(loadFoodBalance(db, ME, NOW).scale).toEqual({ kind: 'noWeighIn', latest: null });
		setWeight(db, ME, ago(1), 81.6, at(ago(1), 7).getTime(), NOW);
		expect(loadFoodBalance(db, ME, NOW)).toMatchObject({ scale: { kind: 'noEarlier', to: ago(1) }, weight: { day: ago(1), kg: 81.6 } });
	});

	it('does not set protein against a weigh-in more than ninety days old', () => {
		setWeight(db, ME, ago(91), 84, at(ago(91), 7).getTime(), NOW);
		const balance = loadFoodBalance(db, ME, NOW);
		expect(balance.weight).toBeNull();
		expect(balance.scale).toEqual({ kind: 'noWeighIn', latest: ago(91) });
	});
});
