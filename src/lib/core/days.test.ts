import { describe, expect, it } from 'vitest';
import { dayFromIso, dayFromYmd, dayOfInstant, isoOfDay, weekdayOf, ymdOfDay } from './days.ts';

describe('calendar days', () => {
	it('counts whole days from 1970-01-01', () => {
		expect(dayFromYmd(1970, 1, 1)).toBe(0);
		expect(dayFromYmd(1970, 1, 2)).toBe(1);
		expect(dayFromYmd(1969, 12, 31)).toBe(-1);
		expect(dayFromYmd(2026, 11, 26) - dayFromYmd(2026, 11, 19)).toBe(7);
	});

	it('rolls out-of-range parts over, the way a calendar does', () => {
		expect(dayFromYmd(2026, 3, 0)).toBe(dayFromYmd(2026, 2, 28));
		expect(dayFromYmd(2024, 3, 0)).toBe(dayFromYmd(2024, 2, 29));
		expect(dayFromYmd(2026, 13, 1)).toBe(dayFromYmd(2027, 1, 1));
		expect(dayFromYmd(2026, 12, 20 + 15)).toBe(dayFromYmd(2027, 1, 4));
	});

	it('round-trips through year, month and day', () => {
		for (const [y, m, d] of [
			[1970, 1, 1],
			[1969, 12, 31],
			[2024, 2, 29],
			[2026, 11, 26],
			[2099, 12, 31]
		]) {
			expect(ymdOfDay(dayFromYmd(y, m, d))).toEqual({ year: y, month: m, day: d });
		}
	});

	it('round-trips through YYYY-MM-DD', () => {
		expect(isoOfDay(dayFromYmd(2026, 3, 8))).toBe('2026-03-08');
		expect(dayFromIso('2026-03-08')).toBe(dayFromYmd(2026, 3, 8));
		expect(isoOfDay(dayFromIso('1999-12-31') + 1)).toBe('2000-01-01');
	});

	it('refuses anything that is not YYYY-MM-DD', () => {
		for (const bad of ['', '2026-3-8', '26-03-08', '2026-03-08T00:00:00Z', 'yesterday']) {
			expect(() => dayFromIso(bad), bad).toThrow(RangeError);
		}
	});

	it('gives ISO weekdays, Monday 1 to Sunday 7', () => {
		expect(weekdayOf(dayFromYmd(1970, 1, 1))).toBe(4); // Thursday
		expect(weekdayOf(dayFromYmd(1969, 12, 31))).toBe(3); // before the epoch
		expect(weekdayOf(dayFromYmd(2026, 11, 23))).toBe(1);
		expect(weekdayOf(dayFromYmd(2026, 11, 26))).toBe(4);
		expect(weekdayOf(dayFromYmd(2026, 11, 29))).toBe(7);
		expect(weekdayOf(dayFromYmd(2024, 2, 29))).toBe(4);
	});
});

describe('the day an instant falls on', () => {
	const iso = (instant: string, zone: string) => isoOfDay(dayOfInstant(Date.parse(instant), zone));

	it('is the day it was where the athlete lives, not the day in UTC', () => {
		// 23:45 in Denver on the 25th is already the 26th in UTC.
		expect(iso('2026-11-26T06:45:00Z', 'America/Denver')).toBe('2026-11-25');
		expect(iso('2026-11-26T06:45:00Z', 'UTC')).toBe('2026-11-26');
		expect(iso('2026-11-26T07:00:00Z', 'America/Denver')).toBe('2026-11-26');
	});

	it('follows the zone through a daylight-saving change', () => {
		// Clocks go forward on 2026-03-08 in Denver: UTC-7 before, UTC-6 after.
		expect(iso('2026-03-08T06:59:59Z', 'America/Denver')).toBe('2026-03-07');
		expect(iso('2026-03-08T07:00:00Z', 'America/Denver')).toBe('2026-03-08');
		expect(iso('2026-03-09T05:59:59Z', 'America/Denver')).toBe('2026-03-08');
		expect(iso('2026-03-09T06:00:00Z', 'America/Denver')).toBe('2026-03-09');
		// And back on 2026-11-01.
		expect(iso('2026-11-02T06:59:59Z', 'America/Denver')).toBe('2026-11-01');
		expect(iso('2026-11-02T07:00:00Z', 'America/Denver')).toBe('2026-11-02');
	});

	it('handles zones ahead of UTC and offsets that are not whole hours', () => {
		expect(iso('2026-01-01T18:29:59Z', 'Asia/Kolkata')).toBe('2026-01-01');
		expect(iso('2026-01-01T18:30:00Z', 'Asia/Kolkata')).toBe('2026-01-02');
		expect(iso('2026-06-30T10:00:00Z', 'Pacific/Kiritimati')).toBe('2026-07-01');
	});

	it('refuses a zone the runtime does not know', () => {
		expect(() => dayOfInstant(0, 'Mars/Olympus_Mons')).toThrow(RangeError);
	});
});
