import { describe, expect, it } from 'vitest';
import { dayFromIso } from './days.ts';
import { cardioWeeks, intensitySplit, liftWeeks, usualWeek, weekStarts } from './trends.ts';

const MONDAY = 1;
const SUNDAY = 7;
// Thursday 26 Nov 2026.
const today = dayFromIso('2026-11-26');
const day = dayFromIso;

describe('the weeks a page charts', () => {
	it('end with the week that holds today and run back in whole weeks', () => {
		expect(weekStarts(today, MONDAY, 3)).toEqual([day('2026-11-09'), day('2026-11-16'), day('2026-11-23')]);
		expect(weekStarts(today, SUNDAY, 2)).toEqual([day('2026-11-15'), day('2026-11-22')]);
	});
});

describe('a session by intensity', () => {
	it('takes moderate and hard from the watch and counts the rest as easy', () => {
		// 40 min: 5 under zone 1, 10 in z1, 15 in z2, 6 in z3, 3 in z4, 1 in z5.
		const split = intensitySplit({ durationMin: 40, zoneSec: [600, 900, 360, 180, 60] });
		expect(split).toEqual({ easy: 30, moderate: 6, hard: 4, unzoned: 0 });
	});

	it('counts a heart rate that never reached zone 1 as easy, not as unknown', () => {
		expect(intensitySplit({ durationMin: 30, zoneSec: [0, 0, 0, 0, 0] })).toEqual({ easy: 30, moderate: 0, hard: 0, unzoned: 0 });
	});

	it('guesses nothing when the watch recorded no zones', () => {
		expect(intensitySplit({ durationMin: 30, zoneSec: null })).toEqual({ easy: 0, moderate: 0, hard: 0, unzoned: 30 });
	});

	it('never counts more minutes than the session is counted at', () => {
		// The watch ran 60 hard minutes; the session counts as 30.
		const split = intensitySplit({ durationMin: 30, zoneSec: [0, 0, 1200, 2400, 0] });
		expect(split.easy).toBe(0);
		expect(split.moderate).toBeCloseTo(10);
		expect(split.hard).toBeCloseTo(20);
		expect(split.moderate + split.hard + split.easy).toBeCloseTo(30);
	});
});

describe('cardio by week', () => {
	const run = (iso: string, durationMin: number, meters: number | null, zoneSec: number[] | null = [0, 0, 0, 0, 0]) => ({
		day: day(iso),
		durationMin,
		distanceMeters: meters,
		zoneSec
	});

	it('zero-fills, puts each session in its own week, and sums time, distance and intensity', () => {
		const weeks = cardioWeeks({
			sessions: [
				run('2026-11-23', 30, 5000, [0, 600, 600, 300, 0]),
				run('2026-11-26', 40, 8000),
				run('2026-11-15', 20, null, null),
				run('2026-10-01', 99, 9999)
			],
			today,
			weekStartsOn: MONDAY,
			weeks: 3
		});
		expect(weeks.map((w) => w.from)).toEqual([day('2026-11-09'), day('2026-11-16'), day('2026-11-23')]);
		expect(weeks[0]).toMatchObject({ sessions: 1, minutes: 20, meters: 0, unzonedMin: 20, easyMin: 0 });
		expect(weeks[1]).toMatchObject({ sessions: 0, minutes: 0, meters: 0 });
		expect(weeks[2]).toMatchObject({ sessions: 2, minutes: 70, meters: 13000, moderateMin: 10, hardMin: 5, easyMin: 55 });
	});

	it('follows the athlete\'s first day of the week', () => {
		// Sunday 22 Nov belongs to this week when weeks start on Sunday.
		const sessions = [run('2026-11-22', 30, 1000)];
		expect(cardioWeeks({ sessions, today, weekStartsOn: SUNDAY, weeks: 2 })[1].sessions).toBe(1);
		expect(cardioWeeks({ sessions, today, weekStartsOn: MONDAY, weeks: 2 })[1].sessions).toBe(0);
	});

	it('leaves out a session dated after today', () => {
		const weeks = cardioWeeks({ sessions: [run('2026-11-28', 30, 1000)], today, weekStartsOn: MONDAY, weeks: 1 });
		expect(weeks[0].sessions).toBe(0);
	});
});

describe('lifting by week', () => {
	it('keeps logged sessions and watch-only activities apart, and adds their time', () => {
		const weeks = liftWeeks({
			logged: [
				{ day: day('2026-11-24'), durationMin: 45, sets: 12 },
				{ day: day('2026-11-25'), durationMin: 30, sets: 9 }
			],
			watchOnly: [
				{ day: day('2026-11-23'), minutes: 20 },
				{ day: day('2026-11-17'), minutes: 25 }
			],
			today,
			weekStartsOn: MONDAY,
			weeks: 2
		});
		expect(weeks).toEqual([
			{ from: day('2026-11-16'), logged: 0, watchOnly: 1, sets: 0, minutes: 25 },
			{ from: day('2026-11-23'), logged: 2, watchOnly: 1, sets: 21, minutes: 95 }
		]);
	});
});

describe('a usual week', () => {
	const weeks = [10, 20, 30, 40, 50, 999].map((minutes) => ({ minutes }));

	it('is the mean of the four complete weeks before this one', () => {
		expect(usualWeek(weeks, (w) => w.minutes)).toBe(35);
		expect(usualWeek(weeks, (w) => w.minutes, 2)).toBe(45);
	});

	it('uses what there is when there are fewer, and is unknown with none', () => {
		expect(usualWeek(weeks.slice(-2), (w) => w.minutes)).toBe(50);
		expect(usualWeek(weeks.slice(-1), (w) => w.minutes)).toBeNull();
		expect(usualWeek([], (w: { minutes: number }) => w.minutes)).toBeNull();
	});
});
