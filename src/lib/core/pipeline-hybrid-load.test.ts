// Review fix (slice 4): the whole-athlete load series must include
// full-fidelity strength sessions — a lifter who never logs cardio still
// builds Fitness/Form, and Home/Trends never show them a false empty state.
//
// Ported from the Flutter app's test/core/hybrid_load_series_test.dart, which
// read the Riverpod providers over an in-memory database. Here the same rows go
// straight into `derive`. The Dart tests waited for each stream to emit before
// reading; there is no loading state here, so only the final state is checked.
// The Dart tests ran up to `DateTime.now()`; a fixed instant asserts the same
// thing deterministically.

import { expect, it } from 'vitest';
import { derive, type AthleteLog } from './pipeline.ts';

const nowMs = Date.UTC(2026, 8, 15, 12);

function emptyLog(): AthleteLog {
	return {
		timeZone: 'UTC',
		sessions: [],
		strengthSessions: [],
		sets: [],
		exercises: [],
		profile: null,
		latestWellness: null
	};
}

it('a strength-only athlete still builds the whole-athlete load series', () => {
	const derived = derive(
		{
			...emptyLog(),
			strengthSessions: [
				{
					id: 'strength-1',
					startMs: Date.UTC(2026, 5, 30, 18),
					srpe: 60 * 8,
					focus: 'lower'
				}
			]
		},
		nowMs
	);

	const series = derived.loadSeries;
	expect(series.length).toBeGreaterThan(0);
	expect(series[0].load).toBe(480); // 60 min × RPE 8 on the session day

	// The strength discipline appears in the per-sport series and the weekly
	// rollup — Home's "This week" and Trends' By-sport tab both see it.
	expect(derived.perSportSeries.strength?.length ?? 0).toBeGreaterThan(0);
	expect(derived.weeklyLoads.length).toBeGreaterThan(0);
});

it('cardio and strength load land in ONE series, summed per day', () => {
	const day = Date.UTC(2026, 5, 30);
	const hour = 3_600_000;
	const derived = derive(
		{
			...emptyLog(),
			sessions: [
				{
					sport: 'run',
					startMs: day + 7 * hour,
					srpe: 40 * 5, // 200 sRPE
					modality: null
				}
			],
			strengthSessions: [
				{
					id: 'strength-1',
					startMs: day + 18 * hour,
					srpe: 60 * 8, // 480 sRPE
					focus: 'lower'
				}
			]
		},
		nowMs
	);

	expect(derived.loadSeries[0].load).toBe(680); // 200 + 480 on the same day
});
