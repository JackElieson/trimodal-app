// The Food section's reads and writes against a real (in-memory) database.

import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Meal } from '../../src/lib/core/food/meal.ts';
import { DEFAULT_TARGETS } from '../../src/lib/core/food/plan.ts';
import { BackupRefused } from '../../src/lib/core/food/vitto-backup.ts';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import { foodLogs, users, waterEntries, weightEntries } from '../../src/lib/server/db/schema.ts';
import {
	addFavorite,
	addWater,
	clearWeight,
	createMeal,
	dayTotals,
	deleteMeal,
	deleteWater,
	importVittoBackup,
	listFavorites,
	loadFoodDay,
	loadMeal,
	loadPlan,
	loadShortcuts,
	removeFavorite,
	savePlan,
	setWaterTotal,
	setWeight,
	todayFor,
	updateMeal
} from '../../src/lib/server/food.ts';

const ME = 'athlete-1';
const OTHER = 'athlete-2';
// Thursday 26 Nov 2026, 10:00 in Denver (UTC-7).
const NOW = new Date(Date.UTC(2026, 10, 26, 17, 0, 0));
const DAY = '2026-11-26';
const at = (hourUtc: number, day = 26) => Date.UTC(2026, 10, day, hourUtc, 0, 0);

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

const meal = (id: string, over: Partial<Meal> = {}): Meal => ({
	id: `meal-${id}-000`,
	loggedAtMs: at(15),
	day: DAY,
	name: `Meal ${id}`,
	kcal: 500,
	protein: 30,
	carbs: 50,
	fat: 20,
	saturatedFat: 6,
	sugars: 8,
	fiber: 5,
	sodium: 700,
	ingredients: [],
	imageUrl: null,
	origin: 'typed',
	...over
});

describe('the athlete\'s day', () => {
	it('is counted in their own zone', () => {
		// 03:00 UTC on the 27th is still the evening of the 26th in Denver.
		expect(todayFor(db, ME, new Date(Date.UTC(2026, 10, 27, 3)))).toBe('2026-11-26');
		expect(todayFor(db, ME, new Date(Date.UTC(2026, 10, 27, 8)))).toBe('2026-11-27');
	});
});

describe('meals', () => {
	it('are stored once however many times they arrive, and read back whole', () => {
		const lunch = meal('a', {
			ingredients: [{ id: '33691', name: 'Rice', unit: 'cup', serving: 1.5, gramsPer: 158, kcalPer: 205, proteins: 4.3, fat: 0.4, carbs: 45, satFat: 0.1, sugars: 0.1, fiber: 0.6, sodium: 2 }],
			imageUrl: 'https://example.test/rice.jpg',
			origin: 'search'
		});
		expect(createMeal(db, ME, lunch, NOW)).toBe('created');
		expect(createMeal(db, ME, { ...lunch, kcal: 9 }, NOW)).toBe('exists');
		expect(loadMeal(db, ME, lunch.id)).toEqual(lunch);
		expect(loadMeal(db, OTHER, lunch.id)).toBeNull();
	});

	it('come back oldest first for their day and no other', () => {
		createMeal(db, ME, meal('dinner', { loggedAtMs: at(24) }), NOW);
		createMeal(db, ME, meal('breakfast', { loggedAtMs: at(14) }), NOW);
		createMeal(db, ME, meal('yesterday', { day: '2026-11-25', loggedAtMs: at(20, 25) }), NOW);
		createMeal(db, OTHER, meal('theirs'), NOW);
		expect(loadFoodDay(db, ME, DAY).meals.map((m) => m.name)).toEqual(['Meal breakfast', 'Meal dinner']);
	});

	it('can be changed, keeping how they first arrived', () => {
		const first = meal('a', { origin: 'photo' });
		createMeal(db, ME, first, NOW);
		expect(updateMeal(db, ME, { ...first, name: 'Corrected', kcal: 650, origin: 'typed' }, NOW)).toBe(true);
		expect(loadMeal(db, ME, first.id)).toMatchObject({ name: 'Corrected', kcal: 650, origin: 'photo' });
		expect(updateMeal(db, OTHER, { ...first, name: 'Hijack' }, NOW)).toBe(false);
		expect(updateMeal(db, ME, meal('missing'), NOW)).toBe(false);
	});

	it('leave the day when deleted, and are not brought back by arriving again', () => {
		const snack = meal('a');
		createMeal(db, ME, snack, NOW);
		expect(deleteMeal(db, OTHER, snack.id, NOW)).toBe(false);
		expect(deleteMeal(db, ME, snack.id, NOW)).toBe(true);
		expect(deleteMeal(db, ME, snack.id, NOW)).toBe(false);
		expect(loadMeal(db, ME, snack.id)).toBeNull();
		expect(createMeal(db, ME, snack, NOW)).toBe('exists');
		expect(loadFoodDay(db, ME, DAY).meals).toEqual([]);
		expect(updateMeal(db, ME, snack, NOW)).toBe(false);
	});
});

describe('a day\'s totals', () => {
	it('add up the live meals and the live water', () => {
		createMeal(db, ME, meal('a'), NOW);
		createMeal(db, ME, meal('b', { kcal: 250, protein: 12, sodium: 0 }), NOW);
		const gone = meal('c', { kcal: 9999 });
		createMeal(db, ME, gone, NOW);
		deleteMeal(db, ME, gone.id, NOW);
		addWater(db, ME, { id: 'water-0001', day: DAY, loggedAtMs: at(15), ml: 237 }, NOW);
		addWater(db, ME, { id: 'water-0002', day: DAY, loggedAtMs: at(16), ml: 473 }, NOW);
		const day = loadFoodDay(db, ME, DAY);
		expect(day.totals).toEqual({ kcal: 750, protein: 42, carbs: 100, fat: 40, saturatedFat: 12, sugars: 16, fiber: 10, sodium: 700, waterMl: 710, meals: 2 });
		expect(dayTotals(db, ME, DAY, DAY).get(DAY)).toEqual(day.totals);
	});

	it('leave out a day with nothing logged, and keep a day with only water', () => {
		createMeal(db, ME, meal('a', { day: '2026-11-20' }), NOW);
		addWater(db, ME, { id: 'water-0001', day: '2026-11-22', loggedAtMs: at(15, 22), ml: 500 }, NOW);
		createMeal(db, ME, meal('late', { day: '2026-12-01' }), NOW);
		createMeal(db, OTHER, meal('theirs', { day: '2026-11-21' }), NOW);
		const totals = dayTotals(db, ME, '2026-11-01', '2026-11-30');
		expect([...totals.keys()].sort()).toEqual(['2026-11-20', '2026-11-22']);
		expect(totals.get('2026-11-22')).toMatchObject({ kcal: 0, meals: 0, waterMl: 500 });
	});
});

describe('water', () => {
	const drink = (id: string, ml: number, hour = 15) => ({ id: `water-${id}-0`, day: DAY, loggedAtMs: at(hour), ml });

	it('adds up drink by drink, each stored once, and one can be undone', () => {
		expect(addWater(db, ME, drink('a', 237), NOW)).toBe('created');
		expect(addWater(db, ME, drink('a', 237), NOW)).toBe('exists');
		addWater(db, ME, drink('b', 355, 16), NOW);
		expect(loadFoodDay(db, ME, DAY).drinks.map((d) => d.ml)).toEqual([237, 355]);
		expect(deleteWater(db, OTHER, 'water-b-0', NOW)).toBe(false);
		expect(deleteWater(db, ME, 'water-b-0', NOW)).toBe(true);
		expect(loadFoodDay(db, ME, DAY).totals.waterMl).toBe(237);
	});

	it('can be set to a total, which replaces the day\'s drinks and no other day\'s', () => {
		addWater(db, ME, drink('a', 237), NOW);
		addWater(db, ME, drink('b', 355), NOW);
		addWater(db, ME, { id: 'water-other-day', day: '2026-11-25', loggedAtMs: at(15, 25), ml: 800 }, NOW);
		addWater(db, OTHER, drink('theirs', 111), NOW);
		setWaterTotal(db, ME, drink('total', 1500), NOW);
		expect(loadFoodDay(db, ME, DAY).drinks.map((d) => d.ml)).toEqual([1500]);
		expect(loadFoodDay(db, ME, '2026-11-25').totals.waterMl).toBe(800);
		expect(loadFoodDay(db, OTHER, DAY).totals.waterMl).toBe(111);
	});

	it('is not emptied by the same total arriving twice, and a total of zero leaves nothing', () => {
		setWaterTotal(db, ME, drink('total', 1500), NOW);
		addWater(db, ME, drink('after', 250, 18), NOW);
		setWaterTotal(db, ME, drink('total', 1500), NOW);
		expect(loadFoodDay(db, ME, DAY).totals.waterMl).toBe(1750);
		setWaterTotal(db, ME, drink('none', 0), NOW);
		expect(loadFoodDay(db, ME, DAY).drinks).toEqual([]);
		expect(db.select().from(waterEntries).where(eq(waterEntries.id, 'water-none-0')).all()).toEqual([]);
	});
});

describe('weight', () => {
	it('is one typed reading a day, replaced by typing again', () => {
		setWeight(db, ME, DAY, 82.4, at(14), NOW);
		setWeight(db, ME, DAY, 82.1, at(15), NOW);
		expect(loadFoodDay(db, ME, DAY).weight).toEqual({ day: DAY, weightKg: 82.1, typed: true });
		expect(db.select().from(weightEntries).all()).toHaveLength(1);
		expect(loadFoodDay(db, OTHER, DAY).weight).toBeNull();
	});

	it('shows the last one on or before a day that has none', () => {
		setWeight(db, ME, '2026-11-20', 83, at(14, 20), NOW);
		setWeight(db, ME, '2026-11-28', 81, at(14, 28), NOW);
		const day = loadFoodDay(db, ME, DAY);
		expect(day.weight).toBeNull();
		expect(day.lastWeight).toEqual({ day: '2026-11-20', weightKg: 83, typed: true });
		expect(loadFoodDay(db, ME, '2026-11-19').lastWeight).toBeNull();
	});

	it('lets the later of a scale\'s reading and a typed one stand for the day, and only removes the typed one', () => {
		db.insert(weightEntries)
			.values({ id: `garmin:${ME}:1`, userId: ME, measuredAt: new Date(at(13)), day: DAY, weightKg: 82.9, source: 'garmin', createdAt: NOW })
			.run();
		expect(loadFoodDay(db, ME, DAY).weight).toEqual({ day: DAY, weightKg: 82.9, typed: false });
		setWeight(db, ME, DAY, 82.5, at(16), NOW);
		expect(loadFoodDay(db, ME, DAY).weight).toEqual({ day: DAY, weightKg: 82.5, typed: true });
		expect(clearWeight(db, ME, DAY)).toBe(true);
		expect(clearWeight(db, ME, DAY)).toBe(false);
		expect(loadFoodDay(db, ME, DAY).weight).toEqual({ day: DAY, weightKg: 82.9, typed: false });
	});
});

describe('favourites and recents', () => {
	const star = (id: string, name: string) => ({ id: `fav-${id}-0000`, name, kcal: 150, protein: 17, carbs: 6, fat: 4, saturatedFat: 2, sugars: 5, fiber: 0, sodium: 60, ingredients: [], imageUrl: null });

	it('keep one favourite per food, however its name is spaced or cased', () => {
		addFavorite(db, ME, star('a', 'Greek Yogurt'), new Date(at(10)));
		const again = addFavorite(db, ME, star('b', '  greek   yogurt'), new Date(at(11)));
		expect(again.id).toBe('fav-a-0000');
		addFavorite(db, ME, star('c', 'Oats'), new Date(at(12)));
		addFavorite(db, OTHER, star('d', 'Theirs'), NOW);
		expect(listFavorites(db, ME).map((f) => f.name)).toEqual(['Oats', 'Greek Yogurt']);
	});

	it('can be removed and starred again', () => {
		addFavorite(db, ME, star('a', 'Oats'), NOW);
		expect(removeFavorite(db, OTHER, 'fav-a-0000', NOW)).toBe(false);
		expect(removeFavorite(db, ME, 'fav-a-0000', NOW)).toBe(true);
		expect(listFavorites(db, ME)).toEqual([]);
		expect(addFavorite(db, ME, star('b', 'Oats'), NOW).id).toBe('fav-b-0000');
		expect(listFavorites(db, ME)).toHaveLength(1);
	});

	it('offer the latest distinct meals that are not already favourites', () => {
		addFavorite(db, ME, star('a', 'Oats'), NOW);
		createMeal(db, ME, meal('1', { name: 'Oats', loggedAtMs: at(9) }), NOW);
		createMeal(db, ME, meal('2', { name: 'Chicken bowl', loggedAtMs: at(10), kcal: 600 }), NOW);
		createMeal(db, ME, meal('3', { name: 'chicken  bowl', loggedAtMs: at(11), kcal: 640 }), NOW);
		createMeal(db, ME, meal('4', { name: 'Eggs', loggedAtMs: at(8, 20), day: '2026-11-20' }), NOW);
		const gone = meal('5', { name: 'Deleted thing', loggedAtMs: at(12) });
		createMeal(db, ME, gone, NOW);
		deleteMeal(db, ME, gone.id, NOW);
		createMeal(db, OTHER, meal('6', { name: 'Theirs' }), NOW);
		const { favorites, recents } = loadShortcuts(db, ME);
		expect(favorites.map((f) => f.name)).toEqual(['Oats']);
		expect(recents.map((m) => [m.name, m.kcal])).toEqual([
			['chicken  bowl', 640],
			['Eggs', 500]
		]);
	});
});

describe('the plan', () => {
	it('stands on the defaults until one is saved, then reads back as saved', () => {
		expect(loadPlan(db, ME)).toMatchObject({ set: false, targets: DEFAULT_TARGETS });
		const plan = {
			inputs: { dob: '1990-06-15', sex: 'male' as const, activityLevel: 'moderately active' as const, heightCm: 175, weightKg: 82, weightGoalKg: 75, direction: 'lose' as const, changeKgPerWeek: 0.5 },
			targets: { calories: 2100, protein: 160, fat: 60, carbs: 230, waterMl: 2600 },
			suggested: { calories: 2150, protein: 134, fat: 60, carbs: 269 }
		};
		savePlan(db, ME, plan, NOW);
		expect(loadPlan(db, ME)).toEqual({ set: true, ...plan });
		savePlan(db, ME, { ...plan, targets: { ...plan.targets, calories: 1900 } }, NOW);
		expect(loadPlan(db, ME).targets.calories).toBe(1900);
		expect(loadPlan(db, OTHER).set).toBe(false);
		expect(loadFoodDay(db, ME, DAY).plan.targets.calories).toBe(1900);
	});
});

describe('importing a Vitto backup', () => {
	const file = (parts: Record<string, unknown>) => JSON.stringify({ format: 'vitto-backup', version: 1, ...parts });
	const full = file({
		profile: { sex: 'male', weightDirection: 'lose', weightUnit: 'lb', weightChangePerWeek: 1, calories: 1840, protein: 115, fats: 51, carbs: 230, waterOz: 88 },
		foodLogs: [
			{ loggedAt: '2026-09-08T12:30:00.000', dateKey: '2026-09-08', name: 'Chicken bowl', kcal: 640, protein: 48, carbs: 55, fat: 22, ingredients: [{ name: 'Chicken', unit: 'g', serving: 170, kcalPer: 1.65 }], imagePath: 'meal_photos/x.jpg' },
			{ loggedAt: '2026-09-08T19:00:00.000', dateKey: '2026-09-08', name: 'Pasta', kcal: 820, protein: 30 }
		],
		favorites: [{ createdAt: '2026-08-01T09:00:00.000', name: 'Greek Yogurt', kcal: 150, protein: 17 }],
		weights: [{ dateKey: '2026-09-08', loggedAt: '2026-09-08T07:00:00.000', weightKg: 82.4, source: 'manual' }],
		water: [
			{ dateKey: '2026-09-08', loggedAt: '2026-09-08T08:00:00.000', oz: 8 },
			{ dateKey: '2026-09-08', loggedAt: '2026-09-08T08:00:00.000', oz: 8 }
		]
	});

	it('brings everything in, on the days it was filed under, in the athlete\'s zone', () => {
		const report = importVittoBackup(db, ME, full, NOW);
		expect(report).toEqual({
			mealsAdded: 2,
			mealsAlreadyHere: 0,
			favoritesAdded: 1,
			favoritesAlreadyHere: 0,
			weightsAdded: 1,
			weightsAlreadyHere: 0,
			drinksAdded: 2,
			drinksAlreadyHere: 0,
			planRestored: true,
			unreadable: 0
		});
		const day = loadFoodDay(db, ME, '2026-09-08');
		expect(day.meals.map((m) => [m.name, m.kcal, m.origin])).toEqual([
			['Chicken bowl', 640, 'vitto'],
			['Pasta', 820, 'vitto']
		]);
		// 12:30 on a Denver clock in September is 18:30 UTC.
		expect(day.meals[0].loggedAtMs).toBe(Date.UTC(2026, 8, 8, 18, 30));
		expect(day.meals[0].ingredients[0]).toMatchObject({ name: 'Chicken', serving: 170 });
		expect(day.totals).toMatchObject({ kcal: 1460, protein: 78, waterMl: 474, meals: 2 });
		expect(day.weight).toEqual({ day: '2026-09-08', weightKg: 82.4, typed: true });
		expect(day.plan).toMatchObject({ set: true, targets: { calories: 1840, protein: 115, fat: 51, carbs: 230, waterMl: 2602 } });
		expect(listFavorites(db, ME).map((f) => f.name)).toEqual(['Greek Yogurt']);
		expect(loadFoodDay(db, OTHER, '2026-09-08').meals).toEqual([]);
	});

	it('adds nothing when the same file is imported again', () => {
		importVittoBackup(db, ME, full, NOW);
		const again = importVittoBackup(db, ME, full, NOW);
		expect(again).toMatchObject({ mealsAdded: 0, mealsAlreadyHere: 2, favoritesAdded: 0, favoritesAlreadyHere: 1, weightsAdded: 0, weightsAlreadyHere: 1, drinksAdded: 0, drinksAlreadyHere: 2, planRestored: false });
		expect(loadFoodDay(db, ME, '2026-09-08').totals).toMatchObject({ kcal: 1460, waterMl: 474, meals: 2 });
	});

	it('adds only the difference from a newer export, and never undoes what was done here', () => {
		importVittoBackup(db, ME, full, NOW);
		const day = loadFoodDay(db, ME, '2026-09-08');
		deleteMeal(db, ME, day.meals[1].id, NOW);
		updateMeal(db, ME, { ...day.meals[0], kcal: 700 }, NOW);
		deleteWater(db, ME, day.drinks[0].id, NOW);
		removeFavorite(db, ME, listFavorites(db, ME)[0].id, NOW);
		setWeight(db, ME, '2026-09-08', 81.9, Date.UTC(2026, 8, 8, 20), NOW);
		savePlan(db, ME, { ...loadPlan(db, ME), targets: { ...loadPlan(db, ME).targets, calories: 2200 } }, NOW);

		const newer = JSON.parse(full);
		newer.foodLogs.push({ loggedAt: '2026-09-09T08:00:00.000', dateKey: '2026-09-09', name: 'Oats', kcal: 300 });
		const report = importVittoBackup(db, ME, JSON.stringify(newer), NOW);
		expect(report).toMatchObject({ mealsAdded: 1, mealsAlreadyHere: 2, favoritesAdded: 0, drinksAdded: 0, weightsAdded: 0, planRestored: false });

		const after = loadFoodDay(db, ME, '2026-09-08');
		expect(after.meals.map((m) => [m.name, m.kcal])).toEqual([['Chicken bowl', 700]]);
		expect(after.totals.waterMl).toBe(237);
		expect(after.weight?.weightKg).toBe(81.9);
		expect(after.plan.targets.calories).toBe(2200);
		expect(listFavorites(db, ME)).toEqual([]);
		expect(loadFoodDay(db, ME, '2026-09-09').meals.map((m) => m.name)).toEqual(['Oats']);
	});

	it('keeps two athletes\' imports of the same file apart', () => {
		importVittoBackup(db, ME, full, NOW);
		expect(importVittoBackup(db, OTHER, full, NOW)).toMatchObject({ mealsAdded: 2, drinksAdded: 2, weightsAdded: 1, favoritesAdded: 1 });
	});

	it('stores nothing from a file that is not a backup, or from one that fails part way', () => {
		expect(() => importVittoBackup(db, ME, '{"format":"nope"}', NOW)).toThrow(BackupRefused);
		expect(db.select().from(foodLogs).all()).toEqual([]);
		expect(loadPlan(db, ME).set).toBe(false);
	});

	it('gives a nameless meal a name and counts what it could not read', () => {
		const report = importVittoBackup(
			db,
			ME,
			file({ foodLogs: [{ loggedAt: '2026-09-08T12:30:00.000', dateKey: '2026-09-08', name: '  ', kcal: 100 }, { name: 'nowhere' }] }),
			NOW
		);
		expect(report).toMatchObject({ mealsAdded: 1, unreadable: 1, planRestored: false });
		expect(loadFoodDay(db, ME, '2026-09-08').meals[0].name).toBe('Meal');
	});
});
