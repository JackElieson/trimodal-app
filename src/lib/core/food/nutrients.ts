// What a meal is counted in. Eight figures, all whole numbers: energy in
// kilocalories, sodium in milligrams, the rest in grams. They are stored
// rounded because that is what the day's totals add up, and a total that
// disagrees with the rows under it is worse than a gram of rounding.

export const NUTRIENT_KEYS = [
	'kcal',
	'protein',
	'carbs',
	'fat',
	'saturatedFat',
	'sugars',
	'fiber',
	'sodium'
] as const;
export type NutrientKey = (typeof NUTRIENT_KEYS)[number];

export type Nutrients = Record<NutrientKey, number>;

export const noNutrients = (): Nutrients => ({
	kcal: 0,
	protein: 0,
	carbs: 0,
	fat: 0,
	saturatedFat: 0,
	sugars: 0,
	fiber: 0,
	sodium: 0
});

/** Rounds half away from zero, as Dart's `num.round()` does. */
export function roundWhole(x: number): number {
	return x < 0 ? -Math.round(-x) : Math.round(x);
}

/** A number from anything: a number, a numeric string, or the fallback. */
export function toNumber(v: unknown, fallback = 0): number {
	if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
	if (typeof v === 'string' && v.trim() !== '') {
		const n = Number(v);
		return Number.isFinite(n) ? n : fallback;
	}
	return fallback;
}

/** A whole number from anything; fractions round, the unreadable is zero. */
export function toWhole(v: unknown): number {
	return roundWhole(toNumber(v, 0));
}

/** The eight figures read out of any object that carries them, missing ones as zero. */
export function nutrientsOf(source: Partial<Record<NutrientKey, unknown>>): Nutrients {
	const out = noNutrients();
	for (const key of NUTRIENT_KEYS) out[key] = toWhole(source[key]);
	return out;
}
