// A food as the lookup server describes it, and what the app makes of one.
//
// The lookup server (vitto-lookup, a self-hosted FatSecret proxy) answers
// with a name, perhaps a brand, and a list of servings: "100 g", "1 cup,
// chopped", "1 bar". Each serving carries its own eight figures, already whole
// numbers. One of them is the one the server suggests first.
//
// Everything here is read defensively: the answer comes from outside the app,
// so a figure is capped before it can reach the log.

import { ingredientOfTotals, totalsOfIngredients, type MealIngredient } from './ingredient.ts';
import { MAX_NAME_LENGTH, readImageUrl, type FoodOrigin } from './meal.ts';
import type { MealDraft } from './meal-edit.ts';
import { NUTRIENT_KEYS, noNutrients, roundWhole, toNumber, toWhole, type NutrientKey, type Nutrients } from './nutrients.ts';

/**
 * The most one serving of a looked-up food may claim. Generous: no real
 * serving reaches these, so they only ever catch an error in the database.
 */
export const SERVING_FIGURE_MAX: Record<NutrientKey, number> = {
	kcal: 5000,
	protein: 500,
	carbs: 500,
	fat: 500,
	saturatedFat: 500,
	sugars: 500,
	fiber: 500,
	sodium: 10000
};
export const MAX_SERVING_GRAMS = 5000;

export interface FoodServing extends Nutrients {
	/** What one of it is: `100 g`, `1 cup, chopped`. Becomes an ingredient's unit. */
	description: string;
	/** Grams in one, or 0 when the database does not say. */
	grams: number;
}

export interface FoodItem {
	/** The food database's id. */
	id: string;
	name: string;
	brand: string | null;
	imageUrl: string | null;
	/** The barcode it was found by, when it was. */
	upc: string | null;
	/** Never empty. */
	servings: FoodServing[];
	/** Which of `servings` the database suggests first. */
	preferred: number;
}

export interface FoodSearchResult {
	foodId: string;
	name: string;
	brand: string | null;
	/** The database's own one-line summary, when it gives one. */
	description: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Trimmed, single-spaced, no longer than a stored name may be. */
function tidy(v: unknown): string {
	if (typeof v !== 'string' && typeof v !== 'number') return '';
	return String(v).trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH).trim();
}

function readServing(raw: Record<string, unknown>, description: unknown, grams: unknown): FoodServing {
	const figures = noNutrients();
	for (const key of NUTRIENT_KEYS) figures[key] = Math.min(SERVING_FIGURE_MAX[key], Math.max(0, toWhole(raw[key])));
	return {
		description: tidy(description) || '1 serving',
		grams: Math.min(MAX_SERVING_GRAMS, Math.max(0, toNumber(grams))),
		...figures
	};
}

/** A food out of the lookup server's answer, or null when it is not one. */
export function readFoodItem(raw: unknown): FoodItem | null {
	if (!isRecord(raw)) return null;
	const id = tidy(raw.id);
	if (id === '' || id.length > 80) return null;
	const listed = Array.isArray(raw.servings)
		? raw.servings.filter(isRecord).map((s) => readServing(s, s.description, s.grams))
		: [];
	// With no list, the food's own figures are its one serving.
	const servings = listed.length > 0 ? listed : [readServing(raw, raw.servingUnit, raw.servingGrams)];
	const suggested = tidy(raw.servingUnit);
	const preferred = Math.max(
		0,
		servings.findIndex((s) => s.description === suggested)
	);
	const upc = tidy(raw.sourceUpc);
	return {
		id,
		name: tidy(raw.name) || 'Unknown food',
		brand: tidy(raw.brand) || null,
		imageUrl: readImageUrl(raw.imageUrl),
		upc: /^\d{8,14}$/.test(upc) ? upc : null,
		servings,
		preferred
	};
}

/** The rows of a search answer. A row with no id or no name is dropped. */
export function readSearchResults(raw: unknown): FoodSearchResult[] {
	if (!isRecord(raw) || !Array.isArray(raw.results)) return [];
	const out: FoodSearchResult[] = [];
	for (const row of raw.results) {
		if (!isRecord(row)) continue;
		const foodId = tidy(row.foodId ?? row.id);
		const name = tidy(row.name);
		if (foodId === '' || foodId.length > 80 || name === '') continue;
		out.push({ foodId, name, brand: tidy(row.brand) || null, description: tidy(row.description) || null });
	}
	return out;
}

/**
 * The figures in the database's one-line summary of a search result, which
 * reads `Per 100g - Calories: 165kcal | Fat: 3.57g | Carbs: 0.00g | Protein:
 * 31.02g`. Null when the line is not in that form.
 */
export function summaryFigures(description: string | null): { per: string; kcal: number; protein: number } | null {
	if (!description) return null;
	const per = /^Per\s+(.+?)\s+-\s+/i.exec(description);
	const kcal = /Calories:\s*([\d.]+)\s*kcal/i.exec(description);
	const protein = /Protein:\s*([\d.]+)\s*g/i.exec(description);
	if (!per || !kcal || !protein) return null;
	return { per: per[1], kcal: toWhole(kcal[1]), protein: toWhole(protein[1]) };
}

/** The line under a search result's name: its brand, and what a serving holds. */
export function resultSubtitle(result: FoodSearchResult): string {
	const figures = summaryFigures(result.description);
	const summary = figures
		? `${figures.kcal} kcal · ${figures.protein} g protein per ${figures.per}`
		: (result.description ?? '');
	return [result.brand, summary].filter((part) => part).join(' · ');
}

/**
 * A serving's weight as a note beside its name, or null when there is none to
 * give: the database does not say, or the name is the weight already ("100 g").
 */
export function servingWeight(serving: FoodServing): string | null {
	if (serving.grams <= 0) return null;
	const note = `${roundWhole(serving.grams)} g`;
	return serving.description.replace(/\s+/g, '').toLowerCase() === note.replace(' ', '') ? null : note;
}

/** The serving at `index`, or the suggested one when there is none there. */
export const servingAt = (food: FoodItem, index: number): FoodServing => food.servings[index] ?? food.servings[food.preferred];

/** A food as one row of a meal: `amount` of the serving at `index`. */
export function ingredientOfFood(food: FoodItem, index: number = food.preferred, amount = 1): MealIngredient {
	const serving = servingAt(food, index);
	return ingredientOfTotals({
		id: food.id,
		name: food.name,
		unit: serving.description,
		gramsPer: serving.grams,
		totals: serving,
		serving: Number.isFinite(amount) && amount > 0 ? amount : 0
	});
}

/** The row counted in a different serving. The count is kept: 2 cups becomes 2 of the new serving. */
export function rowInServing(row: MealIngredient, serving: FoodServing): MealIngredient {
	return {
		...ingredientOfTotals({ id: row.id, name: row.name, unit: serving.description, gramsPer: serving.grams, totals: serving }),
		serving: row.serving
	};
}

/** Which of a food's servings a row is counted in, or -1 when it is none of them. */
export function servingIndexOf(food: FoodItem, row: MealIngredient): number {
	return food.servings.findIndex((s) => s.description === row.unit);
}

/** A meal about to be logged that is one of a looked-up food, in its suggested serving. */
export function draftOfFood(food: FoodItem, origin: FoodOrigin): MealDraft {
	const ingredients = [ingredientOfFood(food)];
	return { name: food.name, figures: totalsOfIngredients(ingredients), ingredients, imageUrl: food.imageUrl, origin };
}

/**
 * Whether a row's id is one the food database could know. Its ids are short
 * runs of digits; a row typed in or read from a photo has none, and a row an
 * older app took from a barcode alone carries the 12 or 13 digit barcode.
 */
export const isDatabaseId = (id: string): boolean => /^\d{1,10}$/.test(id);

/** The digits of a barcode as typed or scanned, or null when they are not one. */
export function cleanBarcode(raw: string): string | null {
	const digits = raw.replace(/[\s-]/g, '');
	return /^\d{8,14}$/.test(digits) ? digits : null;
}
