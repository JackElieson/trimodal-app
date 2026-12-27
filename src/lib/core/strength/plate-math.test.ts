// What goes on the bar. The cases that matter are the ones a lifter would
// catch instantly: a stack that doesn't add up, a greedy answer that's beatable
// by hand, and a target the gym's plates simply can't make.
//
// Ported from the Flutter app's `test/core/strength/plate_math_test.dart`.

import { describe, expect, it } from 'vitest';
import {
	IMPERIAL_PLATES_LB,
	KG_PER_LB,
	METRIC_PLATES_KG,
	decodePlates,
	encodePlates,
	solvePlates,
	type PlateSolution
} from './plate-math.ts';

/** Dart's `closeTo(expected, eps)`: |actual - expected| <= eps. */
function expectClose(actual: number, expected: number, eps: number, message?: string): void {
	expect(Math.abs(actual - expected), message).toBeLessThanOrEqual(eps);
}

/** Dart's `Iterable.single`: the one element, failing unless there is exactly one. */
function single<T>(items: readonly T[]): T {
	expect(items).toHaveLength(1);
	return items[0];
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

const KG = METRIC_PLATES_KG;
const LB = IMPERIAL_PLATES_LB;

function solve(
	target: number,
	{ bar = 20, plates = KG }: { bar?: number; plates?: readonly number[] } = {}
): PlateSolution {
	const s = solvePlates({ target, bar, plates });
	expect(s, `${target} on a ${bar} bar should be solvable`).not.toBeNull();
	return s!;
}

describe('the stack adds up', () => {
	it('a plain 100 kg', () => {
		const s = solve(100);
		expect(s.perSide).toEqual([25, 15]);
		expect(s.achieved).toBe(100);
		expect(s.exact).toBe(true);
	});

	it('a half-step target uses the small plates', () => {
		const s = solve(102.5);
		expect(s.perSide).toEqual([25, 15, 1.25]);
		expectClose(s.achieved, 102.5, 1e-9);
		expect(s.exact).toBe(true);
	});

	it('every solution sums back to what it claims', () => {
		for (let target = 20.0; target <= 250; target += 2.5) {
			const s = solve(target);
			const side = sum(s.perSide);
			expectClose(20 + 2 * side, s.achieved, 1e-9, `${target}`);
			expect(s.achieved, `${target}`).toBeLessThanOrEqual(target + 1e-9);
		}
	});

	it('plates come back heaviest first', () => {
		const s = solve(177.5);
		const sorted = [...s.perSide].sort((a, b) => b - a);
		expect(s.perSide).toEqual(sorted);
	});
});

describe('it beats greedy', () => {
	it('20 + 20 a side, not a 25 and a shortfall', () => {
		// Greedy takes the 25, cannot fit the remaining 15, and reports 70 kg.
		const s = solve(100, { plates: [25, 20] });
		expect(s.perSide).toEqual([20, 20]);
		expect(s.achieved).toBe(100);
		expect(s.exact).toBe(true);
	});

	it('and still prefers the fewest plates when both work', () => {
		const s = solve(70, { plates: [25, 20, 10, 5] });
		expect(s.perSide).toEqual([25]);
	});
});

describe('what it will not do', () => {
	it('never loads past the target', () => {
		const s = solve(101, { plates: [25, 20, 15, 10, 5, 2.5] });
		expect(s.achieved).toBeLessThan(101);
		expect(s.exact).toBe(false);
	});

	it('a target the gym cannot make comes back short, not wrong', () => {
		// One 25 a side is 70 kg; a second would be 120 and overshoot.
		const s = solve(100, { plates: [25] });
		expect(s.perSide).toEqual([25]);
		expect(s.achieved).toBe(70);
		expect(s.exact).toBe(false);
	});

	it('below the bar there is nothing to solve', () => {
		expect(solvePlates({ target: 15, bar: 20, plates: KG })).toBeNull();
	});

	it('a bare bar is an exact, empty answer', () => {
		const s = solve(20);
		expect(s.perSide).toEqual([]);
		expect(s.achieved).toBe(20);
		expect(s.exact).toBe(true);
	});

	it('a gym with no plates still answers for the bar', () => {
		const s = solve(100, { plates: [] });
		expect(s.perSide).toEqual([]);
		expect(s.achieved).toBe(20);
		expect(s.exact).toBe(false);
	});

	it('junk in does not throw', () => {
		expect(solvePlates({ target: NaN, bar: 20, plates: KG })).toBeNull();
		expect(solvePlates({ target: 100, bar: Infinity, plates: KG })).toBeNull();
		expect(solvePlates({ target: 100, bar: -5, plates: KG })).toBeNull();
		// A nonsense plate is dropped rather than poisoning the whole set.
		const s = solve(100, { plates: [25, 15, 0, -10] });
		expect(s.perSide).toEqual([25, 15]);
	});
});

describe('pounds work the same', () => {
	it('225 on a 45 lb bar is two 45s a side', () => {
		const s = solve(225, { bar: 45, plates: LB });
		expect(s.perSide).toEqual([45, 45]);
		expect(s.achieved).toBe(225);
		expect(s.exact).toBe(true);
	});

	it('135 is one 45 a side', () => {
		const s = solve(135, { bar: 45, plates: LB });
		expect(s.perSide).toEqual([45]);
		expect(s.exact).toBe(true);
	});

	it('185 is a 45 and a 25', () => {
		const s = solve(185, { bar: 45, plates: LB });
		expect(s.perSide).toEqual([45, 25]);
		expect(s.exact).toBe(true);
	});
});

describe('the stored form', () => {
	it('round-trips a plate set', () => {
		const encoded = encodePlates([20, 25, 1.25, 10]);
		expect(encoded).toBe('25,20,10,1.25'); // sorted, heaviest first
		expect(decodePlates(encoded)).toEqual([25, 20, 10, 1.25]);
	});

	it('keeps enough precision for a converted pound plate', () => {
		const lb45 = 45 * KG_PER_LB;
		const back = decodePlates(encodePlates([lb45]))!;
		expectClose(single(back) / KG_PER_LB, 45, 1e-9);
	});

	it('never set stays never set', () => {
		expect(encodePlates(null)).toBeNull();
		expect(decodePlates(null)).toBeNull();
	});

	it('a corrupt setting costs a plate, not the screen', () => {
		expect(decodePlates('25,,banana,10')).toEqual([25, 10]);
		// Nothing usable reads as unset, so the caller falls back to the
		// standard set rather than a gym with no plates at all.
		expect(decodePlates('banana')).toBeNull();
		expect(decodePlates('')).toBeNull();
	});

	it('duplicates collapse', () => {
		expect(decodePlates('20,20,10')).toEqual([20, 10]);
	});
});

it('a heavy target stays fast and finite', () => {
	const s = solve(500);
	expectClose(s.achieved, 500, 1e-9);
	expectClose(sum(s.perSide), 240, 1e-9);
});
