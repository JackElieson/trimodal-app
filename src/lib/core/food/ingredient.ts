// One component of a meal.
//
// `serving` is how many `unit`s the meal holds, and every other figure is PER
// UNIT, so a row's share of the meal is `kcalPer * serving` (and likewise for
// the rest). A row read from a photo carries its measured count and per-unit
// figures too, so changing "4 tbsp" to "6 tbsp" scales it sensibly.
//
// The field names are Vitto's, unchanged, because this object is what a Vitto
// backup holds and what the `ingredients` column stores.

import { NUTRIENT_KEYS, noNutrients, roundWhole, toNumber, type NutrientKey, type Nutrients } from './nutrients.ts';

export interface MealIngredient {
	/** The food database's id for it, or '' when it has none (a photo, a typed entry). */
	id: string;
	name: string;
	/** What `serving` counts: `g`, `1 cup, chopped`, `slice`. */
	unit: string;
	serving: number;
	/** Grams in one unit. */
	gramsPer: number;
	kcalPer: number;
	proteins: number;
	fat: number;
	carbs: number;
	satFat: number;
	sugars: number;
	fiber: number;
	sodium: number;
}

/** Which ingredient field holds each nutrient, per unit. */
export const INGREDIENT_FIELD: Record<NutrientKey, keyof MealIngredient> = {
	kcal: 'kcalPer',
	protein: 'proteins',
	carbs: 'carbs',
	fat: 'fat',
	saturatedFat: 'satFat',
	sugars: 'sugars',
	fiber: 'fiber',
	sodium: 'sodium'
};

export function ingredientFromJson(raw: unknown): MealIngredient {
	const json = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
	const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));
	return {
		id: text(json.id),
		name: text(json.name),
		unit: text(json.unit),
		// A stored null must not become 0 servings: that would silently zero the row.
		serving: toNumber(json.serving, 1),
		gramsPer: toNumber(json.gramsPer),
		kcalPer: toNumber(json.kcalPer),
		proteins: toNumber(json.proteins),
		fat: toNumber(json.fat),
		carbs: toNumber(json.carbs),
		satFat: toNumber(json.satFat),
		sugars: toNumber(json.sugars),
		fiber: toNumber(json.fiber),
		sodium: toNumber(json.sodium)
	};
}

/** A list of ingredients from stored JSON; anything that is not a list of objects is none. */
export function ingredientsFromJson(raw: unknown): MealIngredient[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter((e) => typeof e === 'object' && e !== null && !Array.isArray(e)).map(ingredientFromJson);
}

/** The `ingredients` column's text, read back. A damaged value reads as no ingredients. */
export function decodeIngredients(text: string | null | undefined): MealIngredient[] {
	if (!text) return [];
	try {
		return ingredientsFromJson(JSON.parse(text));
	} catch {
		return [];
	}
}

export const encodeIngredients = (rows: readonly MealIngredient[]): string => JSON.stringify(rows);

/** One row's share of the meal, unrounded. */
export function ingredientShare(row: MealIngredient): Nutrients {
	const out = noNutrients();
	for (const key of NUTRIENT_KEYS) out[key] = (row[INGREDIENT_FIELD[key]] as number) * row.serving;
	return out;
}

/**
 * What a meal's ingredients add up to: each nutrient is summed across the rows
 * unrounded and rounded once, so six rows of 0.4 g read as 2 g and not 0.
 */
export function totalsOfIngredients(rows: readonly MealIngredient[]): Nutrients {
	const sum = noNutrients();
	for (const row of rows) {
		const share = ingredientShare(row);
		for (const key of NUTRIENT_KEYS) sum[key] += share[key];
	}
	for (const key of NUTRIENT_KEYS) sum[key] = roundWhole(sum[key]);
	return sum;
}

/** A single row that stands for a whole food with the given totals. */
export function ingredientOfTotals(args: {
	id?: string;
	name: string;
	unit?: string;
	gramsPer?: number;
	totals: Nutrients;
	serving?: number;
}): MealIngredient {
	return {
		id: args.id ?? '',
		name: args.name,
		unit: args.unit ?? 'serving',
		serving: args.serving ?? 1,
		gramsPer: args.gramsPer ?? 0,
		kcalPer: args.totals.kcal,
		proteins: args.totals.protein,
		fat: args.totals.fat,
		carbs: args.totals.carbs,
		satFat: args.totals.saturatedFat,
		sugars: args.totals.sugars,
		fiber: args.totals.fiber,
		sodium: args.totals.sodium
	};
}
