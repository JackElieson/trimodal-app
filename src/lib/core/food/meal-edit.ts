// A meal while it is being reviewed or corrected, and every rule that changes
// it. Pure: the page holds one of these and replaces it with what these return.
//
// The rules are Vitto's, with two deliberate differences:
//   * A saved meal opens on the figures it was saved with. Vitto re-derived
//     them from the ingredients on open, which silently dropped a figure the
//     athlete had corrected by hand the next time the meal was saved.
//   * Adding an ingredient to a meal that has figures but no rows (one typed in
//     by hand) keeps those figures as a row of their own. Vitto replaced them
//     with the new ingredient alone.

import {
	ingredientOfTotals,
	totalsOfIngredients,
	type MealIngredient
} from './ingredient.ts';
import type { FoodOrigin } from './meal.ts';
import { NUTRIENT_KEYS, nutrientsOf, type NutrientKey, type Nutrients } from './nutrients.ts';

export interface MealDraft {
	name: string;
	/** The meal's own totals: what will be stored and counted. */
	figures: Nutrients;
	ingredients: MealIngredient[];
	imageUrl: string | null;
	origin: FoodOrigin;
}

export const sameFigures = (a: Nutrients, b: Nutrients): boolean => NUTRIENT_KEYS.every((key) => a[key] === b[key]);

/**
 * Whether the totals are something other than what the rows add up to: a
 * figure was typed over. False for a meal with no rows, whose figures are all
 * there is.
 */
export function figuresAreHandSet(draft: MealDraft): boolean {
	return draft.ingredients.length > 0 && !sameFigures(draft.figures, totalsOfIngredients(draft.ingredients));
}

/** A draft from anything that carries a name, the eight figures and perhaps rows. */
export function draftOf(source: {
	name: string;
	ingredients?: readonly MealIngredient[];
	imageUrl?: string | null;
	origin?: FoodOrigin;
} & Partial<Record<NutrientKey, number>>): MealDraft {
	return {
		name: source.name,
		figures: nutrientsOf(source),
		ingredients: [...(source.ingredients ?? [])],
		imageUrl: source.imageUrl ?? null,
		origin: source.origin ?? 'typed'
	};
}

/** The athlete's own number for one figure. It stands until an ingredient changes. */
export function setFigure(draft: MealDraft, key: NutrientKey, value: number): MealDraft {
	return { ...draft, figures: { ...draft.figures, [key]: Math.max(0, Math.trunc(value)) } };
}

/** Any change to the rows makes the totals what the rows add up to. */
function withRows(draft: MealDraft, ingredients: MealIngredient[]): MealDraft {
	return { ...draft, ingredients, figures: totalsOfIngredients(ingredients) };
}

export function setAmount(draft: MealDraft, index: number, serving: number): MealDraft {
	if (!draft.ingredients[index]) return draft;
	const amount = Number.isFinite(serving) && serving > 0 ? serving : 0;
	return withRows(
		draft,
		draft.ingredients.map((row, i) => (i === index ? { ...row, serving: amount } : row))
	);
}

/** One row counted in a different serving of the same food. */
export function setRow(draft: MealDraft, index: number, row: MealIngredient): MealDraft {
	if (!draft.ingredients[index]) return draft;
	return withRows(
		draft,
		draft.ingredients.map((was, i) => (i === index ? row : was))
	);
}

/** The last row cannot be removed: a meal reviewed row by row needs one. */
export const canRemoveIngredient = (draft: MealDraft): boolean => draft.ingredients.length > 1;

export function removeIngredient(draft: MealDraft, index: number): MealDraft {
	if (!canRemoveIngredient(draft) || !draft.ingredients[index]) return draft;
	return withRows(
		draft,
		draft.ingredients.filter((_, i) => i !== index)
	);
}

export function addIngredient(draft: MealDraft, added: MealIngredient): MealDraft {
	const hasFigures = NUTRIENT_KEYS.some((key) => draft.figures[key] > 0);
	// Figures with no rows behind them were typed in: keep them, as a row.
	const kept =
		draft.ingredients.length === 0 && hasFigures
			? [ingredientOfTotals({ name: draft.name.trim() || 'Meal', totals: draft.figures })]
			: draft.ingredients;
	return withRows(draft, [...kept, added]);
}

/** Several rows added in order, as one change: what a model read from a photo or a description. */
export function addIngredients(draft: MealDraft, added: readonly MealIngredient[]): MealDraft {
	return added.reduce(addIngredient, draft);
}

export function rename(draft: MealDraft, name: string): MealDraft {
	const trimmed = name.trim();
	return trimmed === '' ? draft : { ...draft, name: trimmed };
}

// ---- Amounts as typed -------------------------------------------------------

/** "2", "1.5", "0.33": whole when whole, else up to two decimals with no trailing zeros. */
export function formatAmount(value: number): string {
	if (!Number.isFinite(value)) return '0';
	if (value === Math.round(value)) return String(Math.round(value));
	return value
		.toFixed(2)
		.replace(/0+$/, '')
		.replace(/\.$/, '');
}

/**
 * An amount from what was typed: a number, a fraction ("1/2") or a mixed
 * number ("1 1/2"). Anything else, a division by zero or a negative is 0,
 * which makes the row count for nothing rather than for something wrong.
 */
export function parseAmount(raw: string): number {
	const text = raw.trim();
	if (text === '') return 0;
	const mixed = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(text);
	if (mixed) {
		const denominator = Number(mixed[3]);
		return denominator === 0 ? 0 : Number(mixed[1]) + Number(mixed[2]) / denominator;
	}
	const fraction = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
	if (fraction) {
		const denominator = Number(fraction[2]);
		return denominator === 0 ? 0 : Number(fraction[1]) / denominator;
	}
	const n = /^\d*\.?\d+$|^\d+\.$/.test(text) ? Number(text) : Number.NaN;
	return Number.isFinite(n) && n > 0 ? n : 0;
}

/** A whole number from a digits-only field; blank or unreadable is 0. */
export function parseWhole(raw: string): number {
	const text = raw.trim();
	return /^\d+$/.test(text) ? Number(text) : 0;
}
