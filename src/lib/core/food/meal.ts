// A logged meal, and the checks both ends apply to one before it is stored.
//
// A meal's eight figures are its own: usually what its ingredients add up to,
// but a figure the athlete corrected by hand stays as typed. So nothing here
// requires the totals to equal the sum of the rows.

import { isIsoDay } from '../days.ts';
import { ingredientFromJson, type MealIngredient } from './ingredient.ts';
import { NUTRIENT_KEYS, type NutrientKey, type Nutrients } from './nutrients.ts';

/** How a meal got into the log. Evidence only; nothing is computed from it. */
export const FOOD_ORIGINS = ['typed', 'search', 'barcode', 'photo', 'described', 'relog', 'vitto'] as const;
export type FoodOrigin = (typeof FOOD_ORIGINS)[number];

export interface Meal extends Nutrients {
	/** Minted where the meal is made, so sending it twice stores it once. */
	id: string;
	loggedAtMs: number;
	/** The calendar day it counts towards, `YYYY-MM-DD`. */
	day: string;
	name: string;
	ingredients: MealIngredient[];
	imageUrl: string | null;
	origin: FoodOrigin;
}

export interface Favorite extends Nutrients {
	id: string;
	name: string;
	ingredients: MealIngredient[];
	imageUrl: string | null;
	createdAtMs: number;
}

/** One day's totals: the eight figures, the water, and how many meals. */
export interface DayTotals extends Nutrients {
	waterMl: number;
	meals: number;
}

export const MAX_NAME_LENGTH = 120;
export const MAX_INGREDIENTS = 60;

/**
 * The most a single stored figure may be. Far above any real meal: these stop
 * a slipped decimal point or a damaged request, not a large dinner.
 */
export const MEAL_FIGURE_MAX: Record<NutrientKey, number> = {
	kcal: 20000,
	protein: 2000,
	carbs: 2000,
	fat: 2000,
	saturatedFat: 2000,
	sugars: 2000,
	fiber: 2000,
	sodium: 100000
};

const FIGURE_NAME: Record<NutrientKey, string> = {
	kcal: 'Calories',
	protein: 'Protein',
	carbs: 'Carbs',
	fat: 'Fat',
	saturatedFat: 'Saturated fat',
	sugars: 'Sugars',
	fiber: 'Fiber',
	sodium: 'Sodium'
};

export type Read<T> = { ok: true; value: T } | { ok: false; message: string };
const refuse = (message: string): { ok: false; message: string } => ({ ok: false, message });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const ID = /^[A-Za-z0-9:_-]{8,80}$/;
export const isRowId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

// 2000-01-01 to 2100-01-01: a time outside it is a broken clock or a broken request.
const EARLIEST_MS = 946_684_800_000;
const LATEST_MS = 4_102_444_800_000;
export const isInstantMs = (v: unknown): v is number =>
	typeof v === 'number' && Number.isInteger(v) && v >= EARLIEST_MS && v <= LATEST_MS;

/** A name as it will be stored: trimmed, or null when nothing usable is left. */
export function cleanName(v: unknown): string | null {
	if (typeof v !== 'string') return null;
	const name = v.trim().replace(/\s+/g, ' ');
	return name === '' || name.length > MAX_NAME_LENGTH ? null : name;
}

/** The eight figures out of a request: whole, not negative, under the ceiling. */
export function readFigures(raw: Record<string, unknown>): Read<Nutrients> {
	const out = {} as Nutrients;
	for (const key of NUTRIENT_KEYS) {
		const v = raw[key] ?? 0;
		if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
			return refuse(`${FIGURE_NAME[key]} must be a whole number, zero or more.`);
		}
		if (v > MEAL_FIGURE_MAX[key]) return refuse(`${FIGURE_NAME[key]} can be at most ${MEAL_FIGURE_MAX[key]}.`);
		out[key] = v;
	}
	return { ok: true, value: out };
}

const INGREDIENT_NUMBERS = ['serving', 'gramsPer', 'kcalPer', 'proteins', 'fat', 'carbs', 'satFat', 'sugars', 'fiber', 'sodium'] as const;

/** The ingredient rows out of a request, every number finite and not negative. */
export function readIngredients(raw: unknown): Read<MealIngredient[]> {
	if (raw === undefined || raw === null) return { ok: true, value: [] };
	if (!Array.isArray(raw)) return refuse('Ingredients must be a list.');
	if (raw.length > MAX_INGREDIENTS) return refuse(`A meal can hold at most ${MAX_INGREDIENTS} ingredients.`);
	const rows: MealIngredient[] = [];
	for (const entry of raw) {
		if (!isRecord(entry)) return refuse('An ingredient could not be read.');
		const row = ingredientFromJson(entry);
		const name = cleanName(row.name);
		if (name === null) return refuse('Every ingredient needs a name.');
		if (row.id.length > 80 || row.unit.length > MAX_NAME_LENGTH) return refuse('An ingredient could not be read.');
		for (const field of INGREDIENT_NUMBERS) {
			const n = row[field];
			if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return refuse(`${name} has a figure that cannot be stored.`);
		}
		rows.push({ ...row, name, unit: row.unit.trim() });
	}
	return { ok: true, value: rows };
}

/** A picture's address, or null. Only http(s): it goes into an `img`. */
export function readImageUrl(raw: unknown): string | null {
	if (typeof raw !== 'string' || raw.length > 2000) return null;
	return /^https?:\/\//i.test(raw) ? raw : null;
}

/** A whole meal out of a request, or the sentence that says what is wrong with it. */
export function readMeal(raw: unknown): Read<Meal> {
	if (!isRecord(raw)) return refuse('That meal could not be read.');
	if (!isRowId(raw.id)) return refuse('That meal could not be read.');
	if (!isIsoDay(raw.day)) return refuse('That meal has no day.');
	if (!isInstantMs(raw.loggedAtMs)) return refuse('That meal has no time.');
	const name = cleanName(raw.name);
	if (name === null) return refuse(`A meal needs a name of at most ${MAX_NAME_LENGTH} characters.`);
	const figures = readFigures(raw);
	if (!figures.ok) return figures;
	const ingredients = readIngredients(raw.ingredients);
	if (!ingredients.ok) return ingredients;
	const origin = (FOOD_ORIGINS as readonly unknown[]).includes(raw.origin) ? (raw.origin as FoodOrigin) : 'typed';
	return {
		ok: true,
		value: {
			id: raw.id,
			loggedAtMs: raw.loggedAtMs,
			day: raw.day,
			name,
			...figures.value,
			ingredients: ingredients.value,
			imageUrl: readImageUrl(raw.imageUrl),
			origin
		}
	};
}
