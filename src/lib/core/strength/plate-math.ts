// Plate math: given a target weight, a bar and the plates a gym actually has,
// work out what goes on one side of the bar.
//
// Exact, not greedy, because greedy fails on real plate sets. With only 25s and
// 20s, 100 kg on a 20 kg bar needs 20+20 a side; greedy takes the 25 first,
// cannot fit 15, and reports 70 kg. So this runs a small unbounded-knapsack DP
// over the reachable weights and returns the heaviest one that does not exceed
// the target, using the fewest plates. It never over-loads the bar: a stack you
// cannot quite make is reported short, not rounded up.
//
// Unit-agnostic. Everything in one call must share a unit; callers convert
// first.
//
// Ported from the Flutter app's `plate_math.dart`.

import { roundHalfAwayFromZero } from '../load/load-math.ts';

/**
 * Kilograms in one pound. Weight is stored canonically in kg, plate sets and
 * bar weights included, so an imperial gym's 45 lb bar is held as 20.4117 kg.
 */
export const KG_PER_LB = 0.45359237;

/**
 * What goes on the bar.
 *
 * `perSide` is heaviest first and repeats a plate that is used twice, so it
 * renders as one pill per plate. It describes ONE side; the other mirrors it,
 * which is why `achieved` counts it twice.
 */
export interface PlateSolution {
	perSide: number[];
	achieved: number;
	target: number;
	exact: boolean;
}

/** A men's Olympic bar, the default until the athlete says otherwise. */
export const METRIC_BAR_KG = 20;
export const IMPERIAL_BAR_LB = 45;

/** The plate sets a commercial gym stocks: the defaults, edited in Settings. */
export const METRIC_PLATES_KG: readonly number[] = [25, 20, 15, 10, 5, 2.5, 1.25];
export const IMPERIAL_PLATES_LB: readonly number[] = [45, 35, 25, 10, 5, 2.5];

/** The denominations Settings offers to switch on and off. */
export const METRIC_LADDER_KG: readonly number[] = [25, 20, 15, 10, 5, 2.5, 1.25];
export const IMPERIAL_LADDER_LB: readonly number[] = [55, 45, 35, 25, 10, 5, 2.5];

// Weights have been through a kg/lb conversion, so "equal" has to mean "equal
// to within a gram".
const EPS = 0.001;

function gcd(a: number, b: number): number {
	let x = a;
	let y = b;
	while (y !== 0) {
		const t = y;
		y = x % y;
		x = t;
	}
	return Math.max(x, 1);
}

/**
 * The plates for one side of a `bar` loaded toward `target`, or null when the
 * target is below the bar (nothing to solve) or the numbers are not finite.
 *
 * Plates are assumed available in unlimited pairs: the case worth modelling is
 * which DENOMINATIONS a gym has, not how many are left on the rack.
 */
export function solvePlates(args: {
	target: number;
	bar: number;
	plates: readonly number[];
}): PlateSolution | null {
	const { target, bar, plates } = args;
	if (!Number.isFinite(target) || !Number.isFinite(bar) || bar < 0) return null;
	if (target < bar - EPS) return null;

	// Hundredths of a unit: fine enough for a 1.25 kg or 2.5 lb plate, coarse
	// enough that the DP stays small.
	const steps = [
		...new Set(
			plates.filter((p) => Number.isFinite(p) && p > 0).map((p) => roundHalfAwayFromZero(p * 100))
		)
	]
		.filter((s) => s > 0)
		.sort((a, b) => b - a);

	const perSide = roundHalfAwayFromZero(((target - bar) / 2) * 100);
	if (steps.length === 0 || perSide <= 0) {
		return { perSide: [], achieved: bar, target, exact: Math.abs(target - bar) < EPS };
	}

	// Only multiples of the plates' common factor are reachable, so the DP runs
	// over those instead of every hundredth.
	const unit = steps.reduce(gcd);
	const cap = Math.trunc(perSide / unit);
	const sizes = steps.map((s) => Math.trunc(s / unit));

	// best[w] = fewest plates summing to exactly w; -1 = unreachable.
	const best = new Array<number>(cap + 1).fill(-1);
	best[0] = 0;
	// from[w] = the plate that got there, for the walk back.
	const from = new Array<number>(cap + 1).fill(-1);
	for (let w = 1; w <= cap; w++) {
		for (const size of sizes) {
			if (size > w) continue;
			const prev = best[w - size];
			if (prev < 0) continue;
			if (best[w] < 0 || prev + 1 < best[w]) {
				best[w] = prev + 1;
				from[w] = size;
			}
		}
	}

	let w = cap;
	while (w > 0 && best[w] < 0) w--;

	const stack: number[] = [];
	let walk = w;
	while (walk > 0) {
		const size = from[walk];
		stack.push((size * unit) / 100);
		walk -= size;
	}
	stack.sort((a, b) => b - a);

	const achieved = bar + 2 * ((w * unit) / 100);
	return { perSide: stack, achieved, target, exact: Math.abs(achieved - target) < EPS };
}

/**
 * Positive, finite, de-duplicated, heaviest first: the shape `solvePlates` and
 * the settings UI both want.
 */
export function sanitizePlates(plates: readonly number[]): number[] {
	const seen = new Set<number>();
	const out: number[] = [];
	for (const p of plates) {
		if (!Number.isFinite(p) || p <= 0) continue;
		const key = roundHalfAwayFromZero(p * 100);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(p);
	}
	return out.sort((a, b) => b - a);
}

/**
 * The stored form of a plate set: kg values, comma separated, heaviest first.
 * Null round-trips as null ("never set"), which reads as the standard set for
 * the athlete's units.
 */
export function encodePlates(plates: readonly number[] | null): string | null {
	if (plates === null) return null;
	return sanitizePlates(plates).map(String).join(',');
}

// What Dart's `double.tryParse` accepts, which is narrower than `Number()`
// (no hex, no empty string).
const DECIMAL = /^[+-]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|Infinity|NaN)$/;

/**
 * Parses an encoded plate set. Anything unparseable is dropped rather than
 * thrown: a corrupt setting should cost the athlete a plate, not the screen.
 * An encoding with nothing usable in it reads as unset.
 */
export function decodePlates(encoded: string | null): number[] | null {
	if (encoded === null) return null;
	const out: number[] = [];
	for (const part of encoded.split(',')) {
		const text = part.trim();
		if (DECIMAL.test(text)) out.push(Number(text));
	}
	const clean = sanitizePlates(out);
	return clean.length === 0 ? null : clean;
}
