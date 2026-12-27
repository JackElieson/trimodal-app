// Ported from the Flutter app's test/core/load/region_volume_test.dart.
//
// Volume mode answers "what am I skipping?", which readiness cannot: a muscle
// reads fresh whether it recovered or was never trained, and those want
// opposite responses from the athlete.

import { describe, expect, it } from 'vitest';
import { dayFromYmd } from '../days.ts';
import { regionSessionDays, regionVolume, type DailyLoadPoint } from './load-math.ts';

const pt = (day: number, load: number): DailyLoadPoint => ({
	day: dayFromYmd(2026, 8, day),
	load
});

const days = (from: number, to: number, load: (d: number) => number): DailyLoadPoint[] => {
	const out: DailyLoadPoint[] = [];
	for (let d = from; d <= to; d++) out.push(pt(d, load(d)));
	return out;
};

describe('regionVolume bands', () => {
	it('never trained is distinct from trained-but-not-lately', () => {
		expect(regionVolume({ everTouched: false, sessionDaysInWindow: 0 })).toBe('untouched');
		expect(regionVolume({ everTouched: true, sessionDaysInWindow: 0 })).toBe('none');
	});

	it('one, two, and three-or-more days each get their own band', () => {
		expect(regionVolume({ everTouched: true, sessionDaysInWindow: 1 })).toBe('light');
		expect(regionVolume({ everTouched: true, sessionDaysInWindow: 2 })).toBe('moderate');
		expect(regionVolume({ everTouched: true, sessionDaysInWindow: 3 })).toBe('heavy');
		expect(regionVolume({ everTouched: true, sessionDaysInWindow: 9 })).toBe('heavy');
	});

	it('untouched wins even if a count is somehow passed', () => {
		expect(regionVolume({ everTouched: false, sessionDaysInWindow: 3 })).toBe('untouched');
	});
});

describe('regionSessionDays', () => {
	it('counts only the trailing window, not all history', () => {
		// Loaded on days 1-3 (long ago) and day 20 (inside the last 7 of a
		// series ending day 21). Only the recent one counts.
		const daily = days(1, 21, (d) => (d <= 3 || d === 20 ? 100 : 0));
		expect(regionSessionDays(daily)).toBe(1);
	});

	it('counts days, not sessions — two lifts one evening is one day', () => {
		// The series is already daily-summed, so a double day is one point with
		// a bigger load. Guarding the intent: load size never inflates the count.
		const daily = days(1, 7, (d) => (d === 4 ? 9999 : 0));
		expect(regionSessionDays(daily)).toBe(1);
	});

	it('a series shorter than the window is fully counted', () => {
		const daily = days(1, 3, () => 50);
		expect(regionSessionDays(daily)).toBe(3);
	});

	it('an empty series is zero, not a crash', () => {
		expect(regionSessionDays([])).toBe(0);
	});

	it('a fully rested week counts nothing', () => {
		const daily = days(1, 14, (d) => (d <= 5 ? 80 : 0));
		expect(regionSessionDays(daily)).toBe(0);
	});
});
