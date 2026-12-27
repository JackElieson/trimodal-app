// Where the Fitness curve starts.
//
// Fitness is a 42-day average beginning at zero and Fatigue a 7-day one, so
// Fatigue reaches its true value in about three weeks while Fitness takes four
// months. Until they meet, Form is a large negative number that says nothing
// about the athlete: an athlete training identically every week reads "deep
// fatigue" for their first eleven weeks.
//
// Importing a watch's back-history solves this for anyone who has one. A
// provider that only syncs forward from the day it is connected leaves nothing
// to import, and then a described baseline is the only correction available.
//
// Ported from the Flutter app's test/core/load/baseline_seed_test.dart.

import { describe, expect, it } from 'vitest';
import { dayFromYmd } from '../days.ts';
import {
	baselineDailyLoad,
	computeSeries,
	type DailyLoadPoint,
	type LoadMetricsPoint
} from './load-math.ts';

function weeksOfTraining(weeks: number, { perSession = 360 }: { perSession?: number } = {}) {
	const start = dayFromYmd(2026, 1, 1);
	const out: DailyLoadPoint[] = [];
	for (let d = 0; d < weeks * 7; d++) {
		out.push({ day: start + d, load: d % 7 < 5 ? perSession : 0 });
	}
	return out;
}

function formBalance(p: LoadMetricsPoint): number {
	return p.ctl > 0 ? p.tsb / p.ctl : 0;
}

function lastOf<T>(list: readonly T[]): T {
	return list[list.length - 1];
}

describe('baselineDailyLoad', () => {
	it('multiplies the three answers into a daily load', () => {
		// 5 x 60 min x RPE 6 = 1800/week = ~257/day.
		const load = baselineDailyLoad({
			sessionsPerWeek: 5,
			minutesPerSession: 60,
			typicalRpe: 6
		});
		expect(load).not.toBeNull();
		expect(Math.abs(load! - 257.1)).toBeLessThanOrEqual(0.1);
	});

	it('a partial answer is no answer', () => {
		// Two thirds of a multiplication is not two thirds of a load, and
		// guessing the missing third would invent the thing being asked for.
		expect(baselineDailyLoad({ sessionsPerWeek: 5, minutesPerSession: 60 })).toBeNull();
		expect(baselineDailyLoad({ sessionsPerWeek: 5, typicalRpe: 6 })).toBeNull();
		expect(baselineDailyLoad({})).toBeNull();
	});

	it('"not training" is a real answer, and it is zero', () => {
		expect(
			baselineDailyLoad({
				sessionsPerWeek: 0,
				minutesPerSession: 60,
				typicalRpe: 6
			})
		).toBe(0);
	});

	it('nonsense is refused rather than propagated', () => {
		expect(
			baselineDailyLoad({
				sessionsPerWeek: -1,
				minutesPerSession: 60,
				typicalRpe: 6
			})
		).toBeNull();
		expect(
			baselineDailyLoad({
				sessionsPerWeek: 5,
				minutesPerSession: 0,
				typicalRpe: 6
			})
		).toBeNull();
	});
});

describe('seeding the series', () => {
	const seed = baselineDailyLoad({
		sessionsPerWeek: 5,
		minutesPerSession: 60,
		typicalRpe: 6
	})!;

	it('an accurately described athlete opens at neutral, not deep fatigue', () => {
		const week1 = weeksOfTraining(1);

		const cold = lastOf(computeSeries(week1));
		const seeded = lastOf(computeSeries(week1, { initialCtl: seed, initialAtl: seed }));

		expect(formBalance(cold), 'below -300%').toBeLessThan(-3);
		expect(Math.abs(formBalance(seeded))).toBeLessThan(0.1);
	});

	it('it stays right instead of drifting into place over three months', () => {
		for (const weeks of [1, 2, 4, 8, 12]) {
			const p = lastOf(
				computeSeries(weeksOfTraining(weeks), {
					initialCtl: seed,
					initialAtl: seed
				})
			);
			expect(Math.abs(formBalance(p)), `week ${weeks} drifted`).toBeLessThan(0.1);
		}
	});

	it('Fitness starts at the declared level rather than climbing to it', () => {
		const p = computeSeries(weeksOfTraining(1), {
			initialCtl: seed,
			initialAtl: seed
		})[0];

		expect(Math.abs(p.ctl - seed)).toBeLessThanOrEqual(seed * 0.05);
	});

	it('a wrong seed is corrected by real data rather than persisting', () => {
		// Someone who overstates by 4x. The EWMA has to walk it back on its
		// own — nothing else will, and an unrecoverable bad seed would be worse
		// than no seed at all.
		const overstated = seed * 4;
		const p = lastOf(
			computeSeries(weeksOfTraining(16), {
				initialCtl: overstated,
				initialAtl: overstated
			})
		);
		const truth = lastOf(computeSeries(weeksOfTraining(16)));

		expect(Math.abs(p.ctl - truth.ctl) / truth.ctl).toBeLessThan(0.35);
	});

	it('no seed leaves every existing install exactly as it was', () => {
		const plain = lastOf(computeSeries(weeksOfTraining(6)));
		const zeroSeed = lastOf(
			computeSeries(weeksOfTraining(6), {
				initialCtl: 0,
				initialAtl: 0
			})
		);

		expect(zeroSeed.ctl).toBe(plain.ctl);
		expect(zeroSeed.tsb).toBe(plain.tsb);
	});

	it('the seed does not fake load that was never trained', () => {
		// It moves where the curve starts, never the daily load bars — those
		// are sessions the athlete actually logged.
		const p = computeSeries(weeksOfTraining(2), {
			initialCtl: seed,
			initialAtl: seed
		});

		expect(p[0].load).toBe(360);
		expect(p.map((e) => e.load).reduce((a, b) => a + b)).toBe(10 * 360);
	});
});
