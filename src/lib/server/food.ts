// The Food section's reads and writes: meals, water, weigh-ins, favourites,
// the daily targets, and bringing a Vitto backup in.
//
// Nothing derived is stored. A day's totals are summed from its live rows each
// time they are asked for; a deleted row keeps its tombstone so that an import
// run again cannot bring it back.

import { and, asc, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { dayOfInstant, isoOfDay } from '../core/days.ts';
import { decodeIngredients, encodeIngredients } from '../core/food/ingredient.ts';
import type { DayTotals, Favorite, FoodOrigin, Meal } from '../core/food/meal.ts';
import { foodNameKey, pickRecentDistinct } from '../core/food/names.ts';
import { NUTRIENT_KEYS, noNutrients, type Nutrients } from '../core/food/nutrients.ts';
import {
	DEFAULT_PLAN_INPUTS,
	DEFAULT_TARGETS,
	type ActivityLevel,
	type PlanInputs,
	type Targets
} from '../core/food/plan.ts';
import { readVittoBackup } from '../core/food/vitto-backup.ts';
import type { AppDb } from './db/client.ts';
import type { UnitSystem } from '../core/enums.ts';
import { favoriteFoods, foodLogs, nutritionPlans, profiles, users, waterEntries, weightEntries } from './db/schema.ts';

/** How many of the latest meals the "recent" list is drawn from, and how many it shows. */
export const RECENT_POOL = 200;
export const RECENT_LIMIT = 10;

export interface WaterDrink {
	id: string;
	loggedAtMs: number;
	ml: number;
}

export interface WeighIn {
	day: string;
	weightKg: number;
	/** Whether it was typed here, as opposed to arriving from a device. */
	typed: boolean;
}

export interface Plan {
	/** False until the athlete has saved anything: the defaults are standing in. */
	set: boolean;
	inputs: PlanInputs;
	targets: Targets;
	suggested: Omit<Targets, 'waterMl'>;
}

export interface FoodDay {
	day: string;
	meals: Meal[];
	totals: DayTotals;
	drinks: WaterDrink[];
	/** The weigh-in on this day, if there was one. */
	weight: WeighIn | null;
	/** The most recent weigh-in on or before this day. */
	lastWeight: WeighIn | null;
	plan: Plan;
}

type MealRow = typeof foodLogs.$inferSelect;
type FavoriteRow = typeof favoriteFoods.$inferSelect;

const figuresOf = (row: Nutrients): Nutrients => {
	const out = noNutrients();
	for (const key of NUTRIENT_KEYS) out[key] = row[key];
	return out;
};

const mealOf = (row: MealRow): Meal => ({
	id: row.id,
	loggedAtMs: row.loggedAt.getTime(),
	day: row.day,
	name: row.name,
	...figuresOf(row),
	ingredients: decodeIngredients(row.ingredients),
	imageUrl: row.imageUrl,
	origin: row.origin
});

const favoriteOf = (row: FavoriteRow): Favorite => ({
	id: row.id,
	name: row.name,
	...figuresOf(row),
	ingredients: decodeIngredients(row.ingredients),
	imageUrl: row.imageUrl,
	createdAtMs: row.createdAt.getTime()
});

const liveMeal = (userId: string) => and(eq(foodLogs.userId, userId), isNull(foodLogs.deletedAt));

export function timeZoneOf(db: AppDb, userId: string): string {
	return db.select({ timeZone: users.timeZone }).from(users).where(eq(users.id, userId)).get()?.timeZone ?? 'UTC';
}

/** The athlete's calendar day at `now`. */
export function todayFor(db: AppDb, userId: string, now: Date): string {
	return isoOfDay(dayOfInstant(now.getTime(), timeZoneOf(db, userId)));
}

/** The units the athlete reads in, and the weekday their weeks start on (ISO, Monday = 1). */
export function preferencesOf(db: AppDb, userId: string): { units: UnitSystem; weekStart: number } {
	const row = db
		.select({ units: profiles.units, weekStart: profiles.weekStart })
		.from(profiles)
		.where(eq(profiles.userId, userId))
		.get();
	return { units: row?.units ?? 'metric', weekStart: row?.weekStart ?? 1 };
}

// ---- Meals -----------------------------------------------------------------

/** A day's meals, oldest first: the order a day reads top to bottom. */
export function mealsOfDay(db: AppDb, userId: string, day: string): Meal[] {
	return db
		.select()
		.from(foodLogs)
		.where(and(liveMeal(userId), eq(foodLogs.day, day)))
		.orderBy(asc(foodLogs.loggedAt), asc(foodLogs.createdAt))
		.all()
		.map(mealOf);
}

export function loadMeal(db: AppDb, userId: string, id: string): Meal | null {
	const row = db
		.select()
		.from(foodLogs)
		.where(and(liveMeal(userId), eq(foodLogs.id, id)))
		.get();
	return row ? mealOf(row) : null;
}

const mealColumns = (meal: Meal) => ({
	loggedAt: new Date(meal.loggedAtMs),
	day: meal.day,
	name: meal.name,
	...figuresOf(meal),
	ingredients: encodeIngredients(meal.ingredients),
	imageUrl: meal.imageUrl
});

/**
 * Stores a new meal. A second arrival of the same id is the first arriving
 * again and changes nothing, even when the first has since been deleted.
 */
export function createMeal(db: AppDb, userId: string, meal: Meal, now: Date): 'created' | 'exists' {
	const done = db
		.insert(foodLogs)
		.values({ id: meal.id, userId, ...mealColumns(meal), origin: meal.origin, createdAt: now, updatedAt: now })
		.onConflictDoNothing()
		.run();
	return done.changes > 0 ? 'created' : 'exists';
}

/** Replaces a live meal's contents. How it first got here is not rewritten. */
export function updateMeal(db: AppDb, userId: string, meal: Meal, now: Date): boolean {
	const done = db
		.update(foodLogs)
		.set({ ...mealColumns(meal), updatedAt: now })
		.where(and(liveMeal(userId), eq(foodLogs.id, meal.id)))
		.run();
	return done.changes > 0;
}

export function deleteMeal(db: AppDb, userId: string, id: string, now: Date): boolean {
	const done = db
		.update(foodLogs)
		.set({ deletedAt: now, updatedAt: now })
		.where(and(liveMeal(userId), eq(foodLogs.id, id)))
		.run();
	return done.changes > 0;
}

// ---- Day totals --------------------------------------------------------------

/**
 * Totals for every day from `from` to `to` that has any food or water. A day
 * with nothing logged is absent, so "no data" can be told from "zero".
 */
export function dayTotals(db: AppDb, userId: string, from: string, to: string): Map<string, DayTotals> {
	const out = new Map<string, DayTotals>();
	const blank = (): DayTotals => ({ ...noNutrients(), waterMl: 0, meals: 0 });
	const meals = db
		.select({
			day: foodLogs.day,
			kcal: sql<number>`sum(${foodLogs.kcal})`,
			protein: sql<number>`sum(${foodLogs.protein})`,
			carbs: sql<number>`sum(${foodLogs.carbs})`,
			fat: sql<number>`sum(${foodLogs.fat})`,
			saturatedFat: sql<number>`sum(${foodLogs.saturatedFat})`,
			sugars: sql<number>`sum(${foodLogs.sugars})`,
			fiber: sql<number>`sum(${foodLogs.fiber})`,
			sodium: sql<number>`sum(${foodLogs.sodium})`,
			meals: sql<number>`count(*)`
		})
		.from(foodLogs)
		.where(and(liveMeal(userId), gte(foodLogs.day, from), lte(foodLogs.day, to)))
		.groupBy(foodLogs.day)
		.all();
	for (const row of meals) out.set(row.day, { ...figuresOf(row), waterMl: 0, meals: row.meals });
	const water = db
		.select({ day: waterEntries.day, ml: sql<number>`sum(${waterEntries.ml})` })
		.from(waterEntries)
		.where(
			and(
				eq(waterEntries.userId, userId),
				isNull(waterEntries.deletedAt),
				gte(waterEntries.day, from),
				lte(waterEntries.day, to)
			)
		)
		.groupBy(waterEntries.day)
		.all();
	for (const row of water) {
		const day = out.get(row.day) ?? blank();
		day.waterMl = row.ml;
		out.set(row.day, day);
	}
	return out;
}

// ---- Water -------------------------------------------------------------------

const liveWater = (userId: string) => and(eq(waterEntries.userId, userId), isNull(waterEntries.deletedAt));

export function drinksOfDay(db: AppDb, userId: string, day: string): WaterDrink[] {
	return db
		.select({ id: waterEntries.id, loggedAt: waterEntries.loggedAt, ml: waterEntries.ml })
		.from(waterEntries)
		.where(and(liveWater(userId), eq(waterEntries.day, day)))
		.orderBy(asc(waterEntries.loggedAt), asc(waterEntries.createdAt))
		.all()
		.map((r) => ({ id: r.id, loggedAtMs: r.loggedAt.getTime(), ml: r.ml }));
}

export function addWater(
	db: AppDb,
	userId: string,
	drink: { id: string; day: string; loggedAtMs: number; ml: number },
	now: Date
): 'created' | 'exists' {
	const done = db
		.insert(waterEntries)
		.values({ id: drink.id, userId, day: drink.day, loggedAt: new Date(drink.loggedAtMs), ml: drink.ml, createdAt: now })
		.onConflictDoNothing()
		.run();
	return done.changes > 0 ? 'created' : 'exists';
}

/**
 * Makes the day's water exactly `ml`: its drinks are removed and, unless the
 * total is zero, one stands in for them. Used where a total is typed, not an
 * amount added.
 */
export function setWaterTotal(
	db: AppDb,
	userId: string,
	drink: { id: string; day: string; loggedAtMs: number; ml: number },
	now: Date
): void {
	db.transaction((tx) => {
		// The same request arriving twice must not empty the day it just filled.
		const already = tx.select({ id: waterEntries.id }).from(waterEntries).where(eq(waterEntries.id, drink.id)).get();
		if (already) return;
		tx.update(waterEntries)
			.set({ deletedAt: now })
			.where(and(liveWater(userId), eq(waterEntries.day, drink.day)))
			.run();
		if (drink.ml > 0) {
			tx.insert(waterEntries)
				.values({ id: drink.id, userId, day: drink.day, loggedAt: new Date(drink.loggedAtMs), ml: drink.ml, createdAt: now })
				.run();
		}
	});
}

export function deleteWater(db: AppDb, userId: string, id: string, now: Date): boolean {
	const done = db
		.update(waterEntries)
		.set({ deletedAt: now })
		.where(and(liveWater(userId), eq(waterEntries.id, id)))
		.run();
	return done.changes > 0;
}

// ---- Weight ------------------------------------------------------------------

const typedWeightId = (userId: string, day: string) => `manual:${userId}:${day}`;

const weighInOf = (row: { day: string; weightKg: number; source: string }): WeighIn => ({
	day: row.day,
	weightKg: row.weightKg,
	typed: row.source === 'manual'
});

/** The weigh-in that stands for `day`: the last one measured on it, whoever measured it. */
export function weightOfDay(db: AppDb, userId: string, day: string): WeighIn | null {
	const row = db
		.select({ day: weightEntries.day, weightKg: weightEntries.weightKg, source: weightEntries.source })
		.from(weightEntries)
		.where(and(eq(weightEntries.userId, userId), eq(weightEntries.day, day)))
		.orderBy(desc(weightEntries.measuredAt))
		.limit(1)
		.get();
	return row ? weighInOf(row) : null;
}

/** The most recent weigh-in on or before `day`. */
export function lastWeightBy(db: AppDb, userId: string, day: string): WeighIn | null {
	const row = db
		.select({ day: weightEntries.day, weightKg: weightEntries.weightKg, source: weightEntries.source })
		.from(weightEntries)
		.where(and(eq(weightEntries.userId, userId), lte(weightEntries.day, day)))
		.orderBy(desc(weightEntries.day), desc(weightEntries.measuredAt))
		.limit(1)
		.get();
	return row ? weighInOf(row) : null;
}

/**
 * Records a typed weight for a day, replacing one typed earlier for that day.
 * A device's reading for the same day is left alone; the later of the two
 * stands for the day.
 */
export function setWeight(db: AppDb, userId: string, day: string, weightKg: number, measuredAtMs: number, now: Date): void {
	const measuredAt = new Date(measuredAtMs);
	db.insert(weightEntries)
		.values({ id: typedWeightId(userId, day), userId, measuredAt, day, weightKg, source: 'manual', createdAt: now })
		.onConflictDoUpdate({ target: weightEntries.id, set: { weightKg, measuredAt } })
		.run();
}

/** Removes the weight typed for a day. A device's reading is not ours to remove. */
export function clearWeight(db: AppDb, userId: string, day: string): boolean {
	const done = db
		.delete(weightEntries)
		.where(and(eq(weightEntries.userId, userId), eq(weightEntries.id, typedWeightId(userId, day))))
		.run();
	return done.changes > 0;
}

// ---- Favourites and recents ---------------------------------------------------

const liveFavorite = (userId: string) => and(eq(favoriteFoods.userId, userId), isNull(favoriteFoods.deletedAt));

/** Starred foods, newest star first. */
export function listFavorites(db: AppDb, userId: string): Favorite[] {
	return db.select().from(favoriteFoods).where(liveFavorite(userId)).orderBy(desc(favoriteFoods.createdAt)).all().map(favoriteOf);
}

/** Stars a food. One live favourite per name: starring the same food again returns the one there is. */
export function addFavorite(
	db: AppDb,
	userId: string,
	food: Omit<Favorite, 'createdAtMs'>,
	now: Date
): Favorite {
	const nameKey = foodNameKey(food.name);
	const existing = db
		.select()
		.from(favoriteFoods)
		.where(and(liveFavorite(userId), eq(favoriteFoods.nameKey, nameKey)))
		.get();
	if (existing) return favoriteOf(existing);
	db.insert(favoriteFoods)
		.values({
			id: food.id,
			userId,
			name: food.name,
			nameKey,
			...figuresOf(food),
			ingredients: encodeIngredients(food.ingredients),
			imageUrl: food.imageUrl,
			createdAt: now
		})
		.onConflictDoNothing()
		.run();
	return { ...food, createdAtMs: now.getTime() };
}

export function removeFavorite(db: AppDb, userId: string, id: string, now: Date): boolean {
	const done = db
		.update(favoriteFoods)
		.set({ deletedAt: now })
		.where(and(liveFavorite(userId), eq(favoriteFoods.id, id)))
		.run();
	return done.changes > 0;
}

/**
 * What can be logged again in one tap: the favourites, and the latest distinct
 * meals that are not already among them.
 */
export function loadShortcuts(db: AppDb, userId: string): { favorites: Favorite[]; recents: Meal[] } {
	const favorites = listFavorites(db, userId);
	const latest = db
		.select()
		.from(foodLogs)
		.where(liveMeal(userId))
		.orderBy(desc(foodLogs.loggedAt))
		.limit(RECENT_POOL)
		.all()
		.map(mealOf);
	const recents = pickRecentDistinct({
		items: latest,
		keyOf: (meal) => foodNameKey(meal.name),
		timeOf: (meal) => meal.loggedAtMs,
		exclude: new Set(favorites.map((f) => foodNameKey(f.name))),
		limit: RECENT_LIMIT
	});
	return { favorites, recents };
}

// ---- The plan ------------------------------------------------------------------

export function loadPlan(db: AppDb, userId: string): Plan {
	const row = db.select().from(nutritionPlans).where(eq(nutritionPlans.userId, userId)).get();
	if (!row) {
		return {
			set: false,
			inputs: { ...DEFAULT_PLAN_INPUTS },
			targets: { ...DEFAULT_TARGETS },
			suggested: { calories: 0, protein: 0, fat: 0, carbs: 0 }
		};
	}
	return {
		set: true,
		inputs: {
			dob: row.dob,
			sex: row.sex,
			activityLevel: row.activityLevel as ActivityLevel,
			heightCm: row.heightCm,
			weightKg: row.weightKg,
			weightGoalKg: row.weightGoalKg,
			direction: row.direction,
			changeKgPerWeek: row.changeKgPerWeek
		},
		targets: { calories: row.calories, protein: row.protein, fat: row.fat, carbs: row.carbs, waterMl: row.waterMl },
		suggested: {
			calories: row.suggestedCalories,
			protein: row.suggestedProtein,
			fat: row.suggestedFat,
			carbs: row.suggestedCarbs
		}
	};
}

export function savePlan(db: AppDb, userId: string, plan: Omit<Plan, 'set'>, now: Date): void {
	const columns = {
		...plan.inputs,
		...plan.targets,
		suggestedCalories: plan.suggested.calories,
		suggestedProtein: plan.suggested.protein,
		suggestedFat: plan.suggested.fat,
		suggestedCarbs: plan.suggested.carbs,
		updatedAt: now
	};
	db.insert(nutritionPlans)
		.values({ userId, ...columns })
		.onConflictDoUpdate({ target: nutritionPlans.userId, set: columns })
		.run();
}

// ---- A whole day -----------------------------------------------------------------

export function loadFoodDay(db: AppDb, userId: string, day: string): FoodDay {
	const meals = mealsOfDay(db, userId, day);
	const drinks = drinksOfDay(db, userId, day);
	const totals: DayTotals = { ...noNutrients(), waterMl: 0, meals: meals.length };
	for (const meal of meals) for (const key of NUTRIENT_KEYS) totals[key] += meal[key];
	for (const drink of drinks) totals.waterMl += drink.ml;
	return {
		day,
		meals,
		totals,
		drinks,
		weight: weightOfDay(db, userId, day),
		lastWeight: lastWeightBy(db, userId, day),
		plan: loadPlan(db, userId)
	};
}

// ---- Importing a Vitto backup ------------------------------------------------------

export interface ImportReport {
	mealsAdded: number;
	mealsAlreadyHere: number;
	favoritesAdded: number;
	favoritesAlreadyHere: number;
	weightsAdded: number;
	weightsAlreadyHere: number;
	drinksAdded: number;
	drinksAlreadyHere: number;
	/** Whether the backup's targets became this server's (only when none were set here). */
	planRestored: boolean;
	unreadable: number;
}

const importId = (userId: string, kind: string, identity: string) =>
	`vitto:${createHash('sha256').update(`${userId}|${kind}|${identity}`).digest('hex').slice(0, 40)}`;

/**
 * Brings a Vitto backup into this athlete's log, all or nothing.
 *
 * Importing adds what is missing and never changes or removes what is here, so
 * the same file can be imported twice, and a newer export on top of an older
 * one adds only the difference. A meal or drink deleted here stays deleted. A
 * day that already has a typed weight keeps it. The backup's targets are taken
 * only when none have been set here. Throws `BackupRefused` for a file that is
 * not a backup, before anything is stored.
 */
export function importVittoBackup(db: AppDb, userId: string, fileText: string, now: Date): ImportReport {
	const backup = readVittoBackup(fileText, timeZoneOf(db, userId));
	const report: ImportReport = {
		mealsAdded: 0,
		mealsAlreadyHere: 0,
		favoritesAdded: 0,
		favoritesAlreadyHere: 0,
		weightsAdded: 0,
		weightsAlreadyHere: 0,
		drinksAdded: 0,
		drinksAlreadyHere: 0,
		planRestored: false,
		unreadable: backup.unreadable
	};

	db.transaction((tx) => {
		for (const meal of backup.meals) {
			const done = tx
				.insert(foodLogs)
				.values({
					id: importId(userId, 'meal', meal.identity),
					userId,
					loggedAt: new Date(meal.loggedAtMs),
					day: meal.day,
					name: meal.name.trim() || 'Meal',
					...figuresOf(meal),
					ingredients: encodeIngredients(meal.ingredients),
					imageUrl: meal.imageUrl,
					origin: 'vitto' satisfies FoodOrigin,
					createdAt: now,
					updatedAt: now
				})
				.onConflictDoNothing()
				.run();
			if (done.changes > 0) report.mealsAdded++;
			else report.mealsAlreadyHere++;
		}

		// A favourite is one per name, and one removed here is not put back.
		const knownNames = new Set(
			tx.select({ nameKey: favoriteFoods.nameKey }).from(favoriteFoods).where(eq(favoriteFoods.userId, userId)).all().map((r) => r.nameKey)
		);
		for (const favorite of backup.favorites) {
			if (knownNames.has(favorite.nameKey)) {
				report.favoritesAlreadyHere++;
				continue;
			}
			knownNames.add(favorite.nameKey);
			tx.insert(favoriteFoods)
				.values({
					id: importId(userId, 'favorite', favorite.nameKey),
					userId,
					name: favorite.name.trim(),
					nameKey: favorite.nameKey,
					...figuresOf(favorite),
					ingredients: encodeIngredients(favorite.ingredients),
					imageUrl: favorite.imageUrl,
					createdAt: new Date(favorite.createdAtMs || now.getTime())
				})
				.onConflictDoNothing()
				.run();
			report.favoritesAdded++;
		}

		for (const weight of backup.weights) {
			const done = tx
				.insert(weightEntries)
				.values({
					id: typedWeightId(userId, weight.day),
					userId,
					measuredAt: new Date(weight.measuredAtMs),
					day: weight.day,
					weightKg: weight.weightKg,
					source: 'manual',
					createdAt: now
				})
				.onConflictDoNothing()
				.run();
			if (done.changes > 0) report.weightsAdded++;
			else report.weightsAlreadyHere++;
		}

		for (const drink of backup.water) {
			const done = tx
				.insert(waterEntries)
				.values({
					id: importId(userId, 'water', drink.identity),
					userId,
					day: drink.day,
					loggedAt: new Date(drink.loggedAtMs),
					ml: drink.ml,
					createdAt: now
				})
				.onConflictDoNothing()
				.run();
			if (done.changes > 0) report.drinksAdded++;
			else report.drinksAlreadyHere++;
		}

		if (backup.plan) {
			const has = tx.select({ userId: nutritionPlans.userId }).from(nutritionPlans).where(eq(nutritionPlans.userId, userId)).get();
			if (!has) {
				tx.insert(nutritionPlans)
					.values({
						userId,
						...backup.plan.inputs,
						...backup.plan.targets,
						suggestedCalories: backup.plan.suggested.calories,
						suggestedProtein: backup.plan.suggested.protein,
						suggestedFat: backup.plan.suggested.fat,
						suggestedCarbs: backup.plan.suggested.carbs,
						updatedAt: now
					})
					.run();
				report.planRestored = true;
			}
		}
	});

	return report;
}
