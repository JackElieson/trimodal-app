// Ported from the Flutter app's test/core/load/intensity_zone_test.dart.

import { describe, expect, it } from 'vitest';
import { defaultZone } from './load-math.ts';

describe('LoadMath.defaultZone (RPE → intensity zone)', () => {
	it('maps every whole RPE 1–10 to its zone', () => {
		expect(defaultZone(1)).toBe('z1');
		expect(defaultZone(2)).toBe('z1');
		expect(defaultZone(3)).toBe('z2');
		expect(defaultZone(4)).toBe('z2');
		expect(defaultZone(5)).toBe('z3');
		expect(defaultZone(6)).toBe('z3');
		expect(defaultZone(7)).toBe('threshold');
		expect(defaultZone(8)).toBe('threshold');
		expect(defaultZone(9)).toBe('severe');
		expect(defaultZone(10)).toBe('severe');
	});

	it('out-of-scale values clamp to the nearest zone', () => {
		expect(defaultZone(0)).toBe('z1');
		expect(defaultZone(11)).toBe('severe');
	});

	it('fractional RPE falls into the next zone above its boundary', () => {
		// Boundaries are inclusive upper bounds, so 4.5 is past Z2.
		expect(defaultZone(4.5)).toBe('z3');
		expect(defaultZone(8.5)).toBe('severe');
	});
});
