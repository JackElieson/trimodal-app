// Ported from the Flutter app's test/core/load/load_math_test.dart.

import { describe, expect, it } from 'vitest';
import { dayFromYmd, dayOfInstant, weekdayOf, type Day } from '../days.ts';
import { LoadConstants } from './constants.ts';
import {
	acwrZone,
	computeSeries,
	disciplineStatus,
	fitnessTrend,
	formZone,
	monotony,
	rampRatePercent,
	sessionLoad,
	startOfWeek,
	strain,
	systemicReadiness,
	weeklyRollup,
	wellnessScore,
	zeroFillDaily,
	type DailyLoadPoint,
	type LoadMetricsPoint
} from './load-math.ts';

/** Dart's `closeTo(expected, eps)`: a number within `eps` of `expected`. */
function expectCloseTo(actual: number | null | undefined, expected: number, eps: number): void {
	expect(actual).toBeTypeOf('number');
	expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(eps);
}

/** Dart's `.single`: the one element, or a failure. */
function single<T>(list: readonly T[]): T {
	expect(list).toHaveLength(1);
	return list[0];
}

/** Dart's `!`: the value, or a failure when it is null. */
function nonNull<T>(value: T | null | undefined): T {
	expect(value).not.toBeNull();
	expect(value).not.toBeUndefined();
	return value as T;
}

const MONDAY = 1;
const SUNDAY = 7;

describe('sessionLoad (sRPE)', () => {
	it('is duration x rpe', () => {
		expect(sessionLoad(60, 5)).toBe(300);
		expect(sessionLoad(0, 9)).toBe(0);
		expect(sessionLoad(45, 10)).toBe(450);
	});
});

describe('dateOnly', () => {
	// There is no `dateOnly` in the port: a `Day` has no time of day. The
	// closest equivalent is turning an instant into its calendar day.
	it('strips time of day', () => {
		const d = dayOfInstant(Date.UTC(2026, 5, 26, 14, 32, 7), 'UTC');
		expect(d).toBe(dayFromYmd(2026, 6, 26));
	});
});

describe('zeroFillDaily', () => {
	it('fills gaps with 0 and sums same-day loads', () => {
		const filled = zeroFillDaily([
			{ day: dayFromYmd(2026, 6, 1), load: 100 },
			{ day: dayFromYmd(2026, 6, 1), load: 50 }, // same day -> summed (Dart: 18:00)
			{ day: dayFromYmd(2026, 6, 4), load: 200 }
		]);
		expect(filled.length).toBe(4); // Jun 1..4 inclusive
		expect(filled[0].load).toBe(150);
		expect(filled[1].load).toBe(0);
		expect(filled[2].load).toBe(0);
		expect(filled[3].load).toBe(200);
	});

	it('respects explicit from/to bounds', () => {
		const filled = zeroFillDaily([{ day: dayFromYmd(2026, 6, 3), load: 100 }], {
			from: dayFromYmd(2026, 6, 1),
			to: dayFromYmd(2026, 6, 5)
		});
		expect(filled.length).toBe(5);
		expect(filled[0].day).toBe(dayFromYmd(2026, 6, 1));
		expect(filled[filled.length - 1].day).toBe(dayFromYmd(2026, 6, 5));
		expect(filled[2].load).toBe(100);
	});

	it('empty input yields empty series', () => {
		expect(zeroFillDaily([])).toEqual([]);
	});

	it('empty input with a one-sided bound is empty, not a crash', () => {
		// A single bound gives no range to fill, so return empty rather than read
		// days.first/last off an empty list (regression: only-`from` threw).
		expect(zeroFillDaily([], { from: dayFromYmd(2026, 6, 1) })).toEqual([]);
		expect(zeroFillDaily([], { to: dayFromYmd(2026, 6, 1) })).toEqual([]);
	});

	it('empty input with both bounds builds a zeroed window', () => {
		const filled = zeroFillDaily([], {
			from: dayFromYmd(2026, 6, 1),
			to: dayFromYmd(2026, 6, 3)
		});
		expect(filled.length).toBe(3);
		expect(filled.every((p) => p.load === 0)).toBe(true);
	});
});

describe('computeSeries (CTL/ATL/TSB)', () => {
	it('seeds EWMAs at 0 on the first day; TSB is 0', () => {
		const series = computeSeries([{ day: dayFromYmd(2026, 6, 1), load: 100 }]);
		expectCloseTo(single(series).ctl, 100 / 42, 1e-9);
		expectCloseTo(single(series).atl, 100 / 7, 1e-9);
		expect(single(series).tsb).toBe(0); // yesterday's ctl - atl == 0
	});

	it('EWMA recurrence and yesterday-based TSB across two days', () => {
		const series = computeSeries([
			{ day: dayFromYmd(2026, 6, 1), load: 100 },
			{ day: dayFromYmd(2026, 6, 2), load: 0 }
		]);
		// Day 1 decays toward 0.
		expectCloseTo(series[1].ctl, (2.3809523809 * 41) / 42, 1e-6);
		expectCloseTo(series[1].atl, (14.2857142857 * 6) / 7, 1e-6);
		// TSB on day 1 uses day 0's CTL/ATL.
		expectCloseTo(series[1].tsb, 100 / 42 - 100 / 7, 1e-6);
	});

	it('constant load makes CTL and ATL converge toward that load', () => {
		const daily: DailyLoadPoint[] = Array.from({ length: 400 }, (_, i) => ({
			day: dayFromYmd(2026, 1, 1) + i,
			load: 50
		}));
		const series = computeSeries(daily);
		expectCloseTo(series[series.length - 1].ctl, 50, 0.5);
		expectCloseTo(series[series.length - 1].atl, 50, 0.01);
	});
});

describe('ACWR', () => {
	it('is null while chronic load is 0', () => {
		const series = computeSeries([{ day: dayFromYmd(2026, 6, 1), load: 0 }]);
		expect(single(series).acwr).toBeNull();
	});

	it('equals 1.0 for steady load and gates reliability at chronic window', () => {
		const daily: DailyLoadPoint[] = Array.from(
			{ length: LoadConstants.acwrChronicDays },
			(_, i) => ({ day: dayFromYmd(2026, 1, 1) + i, load: 10 })
		);
		const series = computeSeries(daily);
		expectCloseTo(series[0].acwr, 1, 1e-9);
		expectCloseTo(series[series.length - 1].acwr, 1, 1e-9);
		expect(series[0].acwrReliable).toBe(false);
		expect(series[series.length - 1].acwrReliable).toBe(true); // 28th day
	});

	it('rises when a recent spike exceeds the chronic baseline', () => {
		const daily: DailyLoadPoint[] = [];
		for (let i = 0; i < 27; i++) daily.push({ day: dayFromYmd(2026, 1, 1) + i, load: 10 });
		daily.push({ day: dayFromYmd(2026, 1, 28), load: 100 }); // spike on day 28
		const series = computeSeries(daily);
		expect(series[series.length - 1].acwr).toBeGreaterThan(1.3);
	});
});

describe('startOfWeek', () => {
	it('Monday-start returns the Monday on/just before the date', () => {
		// Dart passes 09:00 on the day; a Day has no time of day.
		const wk = startOfWeek(dayFromYmd(2026, 6, 26)); // a Friday
		expect(weekdayOf(wk)).toBe(MONDAY);
		const diff = dayFromYmd(2026, 6, 26) - wk;
		expect(diff).toBeGreaterThanOrEqual(0);
		expect(diff).toBeLessThanOrEqual(6);
	});

	it('respects a configurable first day of week', () => {
		const wk = startOfWeek(dayFromYmd(2026, 6, 26), SUNDAY);
		expect(weekdayOf(wk)).toBe(SUNDAY);
	});
});

describe('weeklyRollup', () => {
	it('totals load, duration and session count per week', () => {
		const daily: DailyLoadPoint[] = [
			{ day: dayFromYmd(2026, 6, 1), load: 100 }, // Mon, week A
			{ day: dayFromYmd(2026, 6, 3), load: 200 }, // Wed, week A
			{ day: dayFromYmd(2026, 6, 8), load: 50 } // Mon, week B
		];
		const weeks = weeklyRollup(daily, {
			durationByDay: new Map<Day, number>([
				[dayFromYmd(2026, 6, 1), 60],
				[dayFromYmd(2026, 6, 3), 90],
				[dayFromYmd(2026, 6, 8), 30]
			])
		});
		expect(weeks.length).toBe(2);
		expect(weeks[0].totalLoad).toBe(300);
		expect(weeks[0].activeDays).toBe(2); // Mon + Wed, not "two sessions"
		expect(weeks[0].totalDurationMin).toBe(150);
		expect(weeks[1].totalLoad).toBe(50);
		expect(weeks[1].activeDays).toBe(1);
	});
});

describe('rampRatePercent', () => {
	it('computes percentage change', () => {
		expectCloseTo(rampRatePercent(100, 120), 20, 1e-9);
		expectCloseTo(rampRatePercent(200, 150), -25, 1e-9);
	});

	it('is null when the previous week had no load', () => {
		expect(rampRatePercent(0, 120)).toBeNull();
	});
});

describe('monotony & strain', () => {
	it('are null when every day is identical (SD = 0)', () => {
		expect(monotony([10, 10, 10, 10, 10, 10, 10])).toBeNull();
		expect(strain([10, 10, 10, 10, 10, 10, 10])).toBeNull();
	});

	it('strain equals weekly load times monotony', () => {
		const loads = [10, 20, 30, 0, 0, 0, 0];
		const m = nonNull(monotony(loads));
		expect(m).toBeGreaterThan(0);
		expectCloseTo(strain(loads), 60 * m, 1e-9);
	});
});

describe('formZone', () => {
	it('maps Form/CTL ratio onto the right band', () => {
		// At CTL 100 the ratio equals tsb%, so these mirror the old cutoffs.
		expect(formZone(-40, 100)).toBe('highRisk');
		expect(formZone(-20, 100)).toBe('optimal');
		expect(formZone(0, 100)).toBe('grey');
		expect(formZone(15, 100)).toBe('fresh');
		expect(formZone(30, 100)).toBe('transition');
	});

	it('is scale-invariant: a big-sRPE athlete is not pinned in high risk', () => {
		// TSB -100 looks alarming in raw points but is only -20% of a CTL of
		// 500 — a normal build, not high risk.
		expect(formZone(-100, 500)).toBe('optimal');
		expect(formZone(-20, 100)).toBe('optimal'); // same ratio
		// High risk is a deep deficit relative to fitness, at any scale.
		expect(formZone(-200, 500)).toBe('highRisk');
	});

	it('treats a cold start (ctl <= 0) as neutral', () => {
		expect(formZone(-50, 0)).toBe('grey');
	});
});

describe('acwrZone', () => {
	it('maps ACWR onto the right band; null is unknown', () => {
		expect(acwrZone(null)).toBe('unknown');
		expect(acwrZone(0.7)).toBe('detraining');
		expect(acwrZone(1)).toBe('sweetSpot');
		expect(acwrZone(1.4)).toBe('caution');
		expect(acwrZone(1.8)).toBe('highRisk');
	});
});

describe('fitnessTrend', () => {
	const pt = (ctl: number): LoadMetricsPoint => ({
		day: dayFromYmd(2026, 1, 1),
		load: 0,
		ctl,
		atl: 0,
		tsb: 0,
		acwr: null,
		acwrReliable: false
	});

	it('is the fractional CTL change over the window', () => {
		expectCloseTo(fitnessTrend([pt(10), pt(11), pt(12)], 2), 0.2, 1e-9);
	});

	it('is null without enough history or with a zero baseline', () => {
		expect(fitnessTrend([pt(10)], 2)).toBeNull();
		expect(fitnessTrend([pt(0), pt(5)], 5)).toBeNull();
	});
});

describe('disciplineStatus', () => {
	const daily = (loads: readonly number[]): DailyLoadPoint[] =>
		loads.map((load, i) => ({ day: dayFromYmd(2026, 1, 1) + i, load }));

	it('returns noData below the minimum history', () => {
		const series = computeSeries(daily([10, 10, 10, 10, 10]));
		expect(disciplineStatus(series)).toBe('noData');
	});

	it('rising fitness with a safe ramp is productive', () => {
		const loads = Array.from({ length: 60 }, (_, i) => 30 + i);
		const series = computeSeries(daily(loads));
		expect(disciplineStatus(series)).toBe('productive');
	});

	it('falling fitness is detraining', () => {
		const loads = [...Array<number>(40).fill(100), ...Array<number>(40).fill(0)];
		const series = computeSeries(daily(loads));
		expect(disciplineStatus(series)).toBe('detraining');
	});

	it('rising fitness with an ACWR spike is overreaching', () => {
		const loads = [...Array<number>(40).fill(30), ...Array<number>(7).fill(200)];
		const series = computeSeries(daily(loads));
		expect(disciplineStatus(series)).toBe('overreaching');
	});
});

describe('systemicReadiness', () => {
	it('requires enough data', () => {
		expect(systemicReadiness({ tsb: -15, ctl: 100, hasEnoughData: false })).toBe('noData');
	});

	it('is strained on high-risk Form, poor wellness, or high monotony', () => {
		expect(systemicReadiness({ tsb: -40, ctl: 100, hasEnoughData: true })).toBe('strained');
		expect(
			systemicReadiness({
				tsb: 0,
				ctl: 100,
				hasEnoughData: true,
				wellnessScore: 0.3
			})
		).toBe('strained');
		expect(
			systemicReadiness({
				tsb: 0,
				ctl: 100,
				hasEnoughData: true,
				monotony: 2.5
			})
		).toBe('strained');
		expect(
			systemicReadiness({
				tsb: 0,
				ctl: 100,
				hasEnoughData: true,
				acwr: 1.8
			})
		).toBe('strained');
	});

	it('reflects the Form band when not strained', () => {
		expect(
			systemicReadiness({
				tsb: -20,
				ctl: 100,
				hasEnoughData: true,
				wellnessScore: 0.8
			})
		).toBe('productive');
		expect(systemicReadiness({ tsb: 0, ctl: 100, hasEnoughData: true })).toBe('maintaining');
		expect(systemicReadiness({ tsb: 15, ctl: 100, hasEnoughData: true })).toBe('peaked');
	});
});

describe('wellnessScore', () => {
	it('normalises 1-5 inputs to 0-1, soreness reverse-scored', () => {
		// Neutral day: every scale at 3 -> 0.5.
		expectCloseTo(
			wellnessScore({
				sleep: 3,
				soreness: 3,
				mood: 3,
				energy: 3,
				motivation: 3
			}),
			0.5,
			1e-9
		);
		// Best day: good things maxed, soreness minimal -> 1.0.
		expectCloseTo(
			wellnessScore({
				sleep: 5,
				soreness: 1,
				mood: 5,
				energy: 5,
				motivation: 5
			}),
			1,
			1e-9
		);
		// Worst day: good things minimal, soreness maxed -> 0.0.
		expectCloseTo(
			wellnessScore({
				sleep: 1,
				soreness: 5,
				mood: 1,
				energy: 1,
				motivation: 1
			}),
			0,
			1e-9
		);
	});
});
