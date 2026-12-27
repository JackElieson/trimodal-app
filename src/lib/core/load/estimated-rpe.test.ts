// Ported from the Flutter app's test/core/load/estimated_rpe_test.dart.
//
// Imported sessions carry no RPE, and sRPE is the load currency — so this
// estimate decides what an auto-imported workout does to Fitness, Fatigue and
// every readiness call downstream. It has to be defensible at the anchors and
// unshakeable on bad input.

import { describe, expect, it } from 'vitest';
import { LoadConstants } from './constants.ts';
import { effectiveRestingHr, estimatedRpe, maxHrForAge } from './load-math.ts';

describe('estimatedRpe from heart rate', () => {
	// Rest 50, max 190 -> a 140 bpm reserve. Round numbers make the anchors
	// checkable by hand: 50% HRR = 120 bpm, 70% = 148, 85% = 169.
	const rpeAt = (hr: number): number => estimatedRpe({ avgHeartRate: hr, restingHr: 50, maxHr: 190 });

	it('hits the documented anchors', () => {
		expect(rpeAt(120)).toBe(3); // 50% HRR — easy
		expect(rpeAt(148)).toBe(6); // 70% — moderate
		expect(rpeAt(169)).toBe(8); // 85% — hard
		expect(rpeAt(190)).toBe(10); // 100% — maximal
	});

	it('rises monotonically with heart rate', () => {
		let previous = 0;
		for (let hr = 50; hr <= 190; hr += 5) {
			const rpe = rpeAt(hr);
			expect(rpe, `${hr} bpm`).toBeGreaterThanOrEqual(previous);
			previous = rpe;
		}
	});

	it('a recovery-grade effort floors at 1, never 0 or negative', () => {
		expect(rpeAt(60)).toBe(1); // barely above rest
		expect(rpeAt(50)).toBe(1); // at rest
		expect(rpeAt(30)).toBe(1); // below rest — bad data, not a negative RPE
	});

	it('never exceeds 10, even above the recorded max', () => {
		expect(rpeAt(210)).toBe(10);
	});
});

describe('estimatedRpe fallbacks', () => {
	it('no heart rate falls back to the moderate default', () => {
		// An iPhone-only run, or a workout typed straight into Health.
		expect(estimatedRpe({ restingHr: 50, maxHr: 190 })).toBe(LoadConstants.importedDefaultRpe);
		expect(estimatedRpe({ avgHeartRate: 0, restingHr: 50, maxHr: 190 })).toBe(
			LoadConstants.importedDefaultRpe
		);
	});

	it('a missing profile still estimates, using assumed rest and max', () => {
		// Refusing to estimate would mean refusing to import — the whole point
		// is that the athlete does nothing.
		const rpe = estimatedRpe({ avgHeartRate: 150 });
		expect(rpe).toBeGreaterThanOrEqual(1);
		expect(rpe).toBeLessThanOrEqual(10);
		// 150 bpm against the assumed 60/185 reserve is solidly moderate-hard.
		expect(rpe).toBeGreaterThanOrEqual(5);
	});

	it('a nonsensical profile falls back rather than dividing by zero', () => {
		// Max at or below rest: bad data must not produce a wild load.
		expect(estimatedRpe({ avgHeartRate: 150, restingHr: 190, maxHr: 190 })).toBe(
			LoadConstants.importedDefaultRpe
		);
		expect(estimatedRpe({ avgHeartRate: 150, restingHr: 200, maxHr: 190 })).toBe(
			LoadConstants.importedDefaultRpe
		);
	});

	it('the default is moderate, not hard', () => {
		// A wrong-but-high guess inflates fatigue and tells people to rest when
		// they shouldn't — the failure mode that loses trust fastest.
		expect(LoadConstants.importedDefaultRpe).toBeLessThanOrEqual(5);
	});
});

describe('maxHrForAge', () => {
	// Dart passes `now: DateTime(2026, 7, 27)`; the port takes the year.
	it('is the Fox formula', () => {
		const currentYear = 2026;
		expect(maxHrForAge(1996, currentYear)).toBe(190); // age 30
		expect(maxHrForAge(1976, currentYear)).toBe(170); // age 50
	});

	it('declines to guess without, or from nonsense, input', () => {
		const currentYear = 2026;
		expect(maxHrForAge(null, currentYear)).toBeNull();
		expect(maxHrForAge(2027, currentYear)).toBeNull(); // unborn
		expect(maxHrForAge(1800, currentYear)).toBeNull(); // age 226
	});
});

describe('effectiveRestingHr — whose number wins', () => {
	it("the athlete's own answer outranks the watch", () => {
		// Someone who deliberately typed a value has said something. Silently
		// overruling it with a measurement is how a setting stops meaning
		// anything.
		expect(effectiveRestingHr({ storedRestingHr: 48, measuredRestingHr: 55 })).toBe(48);
	});

	it('the watch fills in when they have typed nothing', () => {
		// The common case: few people know their resting rate, every watch
		// measures it nightly.
		expect(effectiveRestingHr({ measuredRestingHr: 55 })).toBe(55);
	});

	it('neither is null, so callers apply their own fallback', () => {
		expect(effectiveRestingHr({})).toBeNull();
	});

	it('a measured rate really does move the estimate', () => {
		// 150 bpm against max 196. The assumed 60 and a measured 45 are a
		// whole RPE point apart, which is the reason to bother reading it.
		expect(estimatedRpe({ avgHeartRate: 150, restingHr: 60, maxHr: 196 })).toBe(5);
		expect(estimatedRpe({ avgHeartRate: 150, restingHr: 45, maxHr: 196 })).toBe(6);
	});
});
