// The fallback that decides how hard a workout was when no heart-rate series
// reached Health — which, for an athlete syncing from Garmin Connect, is every
// workout they own. Without it their whole load model is duration times five.
//
// Ported from the Flutter app's `test/core/load/pace_effort_test.dart`.

import { describe, expect, it } from 'vitest';
import { LoadConstants } from './constants.ts';
import { profileFor, regionEntries, regionTotal, regionValue } from './modality-regions.ts';
import type { Modality } from './modality-regions.ts';
import {
	costModalityForRun,
	estimatedRpeFromPace,
	paceIsMeaningfulFor,
	paceReferenceSpeed,
	speedMps
} from './pace-effort.ts';

/** Dart's `closeTo(expected, eps)`: |actual - expected| <= eps. */
function expectClose(actual: number | null | undefined, expected: number, eps: number): void {
	expect(actual).toBeTypeOf('number');
	expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(eps);
}

describe('speedMps rejects what it cannot believe', () => {
	it('a normal run converts', () => {
		// 10 km in 50 min = 3.33 m/s.
		expectClose(speedMps({ meters: 10000, durationMin: 50 }), 3.33, 0.01);
	});

	it('no distance is no speed, not zero', () => {
		expect(speedMps({ meters: null, durationMin: 40 })).toBeNull();
		expect(speedMps({ meters: 0, durationMin: 40 })).toBeNull();
	});

	it('a zero duration does not divide by zero', () => {
		expect(speedMps({ meters: 5000, durationMin: 0 })).toBeNull();
	});

	it('a stationary drift is dropped', () => {
		// 50 m over an hour: a watch left on a table.
		expect(speedMps({ meters: 50, durationMin: 60 })).toBeNull();
	});

	it('the drive home is dropped', () => {
		// 60 km in 40 min = 25 m/s.
		expect(speedMps({ meters: 60000, durationMin: 40 })).toBeNull();
	});
});

describe('paceReferenceSpeed needs a real distribution', () => {
	it('too few sessions is null, not a guess', () => {
		expect(paceReferenceSpeed([3.0, 3.2, 3.5, 4.0])).toBeNull();
	});

	it('exactly the minimum is enough', () => {
		expect(paceReferenceSpeed([3.0, 3.2, 3.5, 4.0, 4.2])).not.toBeNull();
		expect(LoadConstants.paceReferenceMinSessions).toBe(5);
	});

	it('one outlier does not become the yardstick', () => {
		// A GPS glitch reads 11 m/s. The 90th percentile of ten sessions must
		// not hand every easy run a fraction measured against it.
		const speeds = [3.0, 3.0, 3.1, 3.1, 3.2, 3.2, 3.3, 3.4, 3.6, 11.0];
		const reference = paceReferenceSpeed(speeds)!;

		expect(reference).toBeLessThan(5);
	});

	it('order in does not matter', () => {
		const a = paceReferenceSpeed([3.0, 3.5, 4.0, 4.5, 5.0]);
		const b = paceReferenceSpeed([5.0, 3.5, 4.5, 3.0, 4.0]);

		expect(a).toBe(b);
	});
});

describe('estimatedRpeFromPace', () => {
	it('running at the reference speed is hard, not maximal', () => {
		expect(estimatedRpeFromPace({ speedMps: 4, referenceSpeedMps: 4 })).toBe(8);
	});

	it('70% of reference is an easy run', () => {
		expect(estimatedRpeFromPace({ speedMps: 2.8, referenceSpeedMps: 4 })).toBe(3);
	});

	it('a shuffle floors at 1 rather than going negative', () => {
		expect(estimatedRpeFromPace({ speedMps: 1, referenceSpeedMps: 4 })).toBe(1);
	});

	it('a personal best ceilings at 10', () => {
		expect(estimatedRpeFromPace({ speedMps: 6, referenceSpeedMps: 4 })).toBe(10);
	});

	it('faster is never easier', () => {
		let previous = 0;
		for (let speed = 1.0; speed <= 6.0; speed += 0.25) {
			const rpe = estimatedRpeFromPace({ speedMps: speed, referenceSpeedMps: 4 });
			expect(rpe).toBeGreaterThanOrEqual(previous);
			previous = rpe;
		}
	});

	it('the same run at two fitness levels reads differently', () => {
		// The point of calibrating against the athlete's own history: as their
		// reference speed rises, the same absolute pace becomes an easier day.
		const whenSlower = estimatedRpeFromPace({ speedMps: 3.3, referenceSpeedMps: 3.5 });
		const whenFitter = estimatedRpeFromPace({ speedMps: 3.3, referenceSpeedMps: 4.5 });

		expect(whenFitter).toBeLessThan(whenSlower);
	});
});

describe('which sports pace may speak for', () => {
	it('running, swimming and rowing are in', () => {
		expect(paceIsMeaningfulFor('run')).toBe(true);
		expect(paceIsMeaningfulFor('swim')).toBe(true);
		expect(paceIsMeaningfulFor('row')).toBe(true);
	});

	it('cycling is out despite having the best distance data', () => {
		// Gradient, wind and drafting swamp effort: an easy descent outruns a
		// maximal climb threefold, so a pace-based effort for a ride would be
		// confidently wrong rather than roughly right.
		expect(paceIsMeaningfulFor('bike')).toBe(false);
	});

	it('rucking is out — the terrain is the workout', () => {
		expect(paceIsMeaningfulFor('ruck')).toBe(false);
	});

	it('strength and the catch-all are out', () => {
		expect(paceIsMeaningfulFor('strength')).toBe(false);
		expect(paceIsMeaningfulFor('other')).toBe(false);
	});
});

describe('a treadmill session is not always a run', () => {
	// The activity label is the athlete's watch selection, not an
	// observation. Someone who starts a treadmill "Run" and then switches
	// between running and walking gets a session that is genuinely both.

	describe('heart rate decides when there is any', () => {
		// rest 60 / max 196 -> reserve 136, the anchors a 24-year-old who has
		// entered nothing gets.
		const byHr = (bpm: number): Modality | null =>
			costModalityForRun({ avgHeartRate: bpm, restingHr: 60, maxHr: 196 });

		it('a whole session at 20% of reserve was walked', () => {
			// The real one: 87 bpm across 27 minutes on a treadmill.
			expect(byHr(87)).toBe('walk');
		});

		it('a middling average was part running, part walking', () => {
			expect(byHr(110)).toBe('runWalk');
		});

		it('a real running effort keeps its label', () => {
			expect(byHr(155)).toBeNull();
		});

		it('heart rate beats a slow pace, not the other way round', () => {
			// Deep sand, a steep climb, a treadmill whose GPS recorded nothing.
			// The pace says walk; the heart rate says otherwise and wins.
			expect(
				costModalityForRun({
					speedMps: 0.9,
					avgHeartRate: 165,
					restingHr: 60,
					maxHr: 196
				})
			).toBeNull();
		});
	});

	describe('pace is the fallback, and only when believable', () => {
		it('a broken treadmill distance is refused, not believed', () => {
			// 183 m in 27 minutes -> 0.11 m/s. Garmin derives treadmill distance
			// from GPS, so an indoor session comes back at a fraction of what was
			// covered. Downgrading on this would under-charge leg load.
			expect(costModalityForRun({ speedMps: 0.11 })).toBeNull();
		});

		it('genuinely slow walking is believed, not discarded', () => {
			// A real athlete's treadmill at its 1-2 setting: 0.45-0.89 m/s, well
			// under the textbook "ordinary walking pace" of 1.2. A floor drawn
			// there would throw away their real sessions as broken data.
			expect(costModalityForRun({ speedMps: 0.85 })).toBe('walk');
			expect(costModalityForRun({ speedMps: 1.06 })).toBe('walk');
		});

		it('a believable walking pace is a walk', () => {
			expect(costModalityForRun({ speedMps: 1.5 })).toBe('walk');
		});

		it('between walking and running is run/walk', () => {
			expect(costModalityForRun({ speedMps: 2.3 })).toBe('runWalk');
		});

		it('a genuine running pace keeps its label', () => {
			expect(costModalityForRun({ speedMps: 3.3 })).toBeNull();
		});

		it('nothing at all says nothing', () => {
			expect(costModalityForRun({})).toBeNull();
		});
	});

	it('the run/walk profile really does sit between walk and run', () => {
		const walk = profileFor('walk');
		const mixed = profileFor('runWalk');
		const run = profileFor('run');

		for (const [region] of regionEntries(run)) {
			const reason = `${region} must lie between a walk and a run`;
			expect(regionValue(mixed, region), reason).toBeGreaterThanOrEqual(
				regionValue(walk, region)
			);
			expect(regionValue(mixed, region), reason).toBeLessThanOrEqual(regionValue(run, region));
		}
		expect(regionTotal(mixed)).toBeGreaterThan(regionTotal(walk));
		expect(regionTotal(mixed)).toBeLessThan(regionTotal(run));
	});

	it('when uncertain it over-charges rather than under-charges', () => {
		// The asymmetry is deliberate. Leaving a walk on running's profile
		// costs an unnecessary rest day; marking a run as a walk tells an
		// athlete their legs are fresh when they are not.
		expect(
			costModalityForRun({ speedMps: 0.2 }),
			'unbelievable distance must not downgrade the cost'
		).toBeNull();
	});
});
