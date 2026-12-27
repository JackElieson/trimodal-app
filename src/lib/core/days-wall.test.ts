import { describe, expect, it } from 'vitest';
import { dayOfInstant, instantOfWallTime, isIsoDay, isoOfDay } from './days.ts';

const NY = 'America/New_York';

describe('the instant a wall clock reads a time', () => {
	it('uses the zone\'s offset on that date, summer and winter', () => {
		// EDT is UTC-4, EST is UTC-5.
		expect(instantOfWallTime({ year: 2026, month: 7, day: 4, hour: 12 }, NY)).toBe(Date.UTC(2026, 6, 4, 16));
		expect(instantOfWallTime({ year: 2026, month: 1, day: 15, hour: 23, minute: 30, second: 5, ms: 250 }, NY)).toBe(
			Date.UTC(2026, 0, 16, 4, 30, 5, 250)
		);
		expect(instantOfWallTime({ year: 2026, month: 3, day: 1 }, 'UTC')).toBe(Date.UTC(2026, 2, 1));
		expect(instantOfWallTime({ year: 2026, month: 6, day: 1, hour: 9 }, 'Asia/Kolkata')).toBe(Date.UTC(2026, 5, 1, 3, 30));
	});

	it('goes back to the same calendar day it came from', () => {
		for (const [month, day, hour] of [
			[3, 8, 0],
			[3, 8, 23],
			[11, 1, 0],
			[11, 1, 23],
			[12, 31, 23]
		]) {
			const at = instantOfWallTime({ year: 2026, month, day, hour, minute: 59 }, NY);
			expect(isoOfDay(dayOfInstant(at, NY))).toBe(`2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
		}
	});

	it('puts a time that never happened an hour later, and takes the first of one that happened twice', () => {
		// 8 March 2026: 02:30 does not exist in New York; clocks went 02:00 -> 03:00.
		expect(instantOfWallTime({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, NY)).toBe(Date.UTC(2026, 2, 8, 7, 30));
		// 1 November 2026: 01:30 happens twice; the first is still on EDT.
		expect(instantOfWallTime({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, NY)).toBe(Date.UTC(2026, 10, 1, 5, 30));
		// East of Greenwich the first reading lands on the later of the two: 25 October 2026 in
		// Berlin, 02:30 is 00:30 UTC on summer time and 01:30 UTC on winter time.
		expect(instantOfWallTime({ year: 2026, month: 10, day: 25, hour: 2, minute: 30 }, 'Europe/Berlin')).toBe(Date.UTC(2026, 9, 25, 0, 30));
		expect(instantOfWallTime({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, 'Europe/Berlin')).toBe(Date.UTC(2026, 2, 29, 1, 30));
	});
});

describe('a real calendar date', () => {
	it('accepts YYYY-MM-DD dates that exist and nothing else', () => {
		expect(isIsoDay('2026-02-28')).toBe(true);
		expect(isIsoDay('2024-02-29')).toBe(true);
		expect(isIsoDay('2026-02-29')).toBe(false);
		expect(isIsoDay('2026-13-01')).toBe(false);
		expect(isIsoDay('2026-2-3')).toBe(false);
		expect(isIsoDay('')).toBe(false);
		expect(isIsoDay(20260228)).toBe(false);
	});
});
