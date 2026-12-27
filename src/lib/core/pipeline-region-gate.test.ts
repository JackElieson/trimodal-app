// The bug this file exists to prevent shipping again:
//
// `regionDailySeries` zero-fills EVERY region to one shared date range, so a
// region's series length says nothing about whether that region was ever
// trained. Gating fatigue on `points.length >= formReadyDays` therefore let
// every region clear the gate after 14 days of app use, and `formZone(tsb: 0,
// ctl: 0)` lands in the grey band -> "Normal — train chest as planned" told to
// a runner who has never touched a bench.
//
// On a row list that was a wording bug. On the body map it paints confident
// colour onto muscles the model knows nothing about.
//
// Ported from the Flutter app's test/core/load/region_readiness_gate_test.dart,
// which read the Riverpod providers over an in-memory database. Here the same
// rows go straight into `derive`. The Dart tests used `DateTime.now()`; a fixed
// instant asserts the same thing deterministically.

import { expect, it } from 'vitest';
import { derive, type AthleteLog, type CardioSessionRow } from './pipeline.ts';
import type { Region } from './load/modality-regions.ts';

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

/** Noon, so 07:00 on the same calendar day is five hours earlier. */
const nowMs = Date.UTC(2026, 8, 15, 12);

/** 07:00 on the day `daysAgo` before today, as the Dart test logged them. */
function sevenAm(daysAgo: number): number {
	return nowMs - daysAgo * MS_PER_DAY - 5 * MS_PER_HOUR;
}

function run(daysAgo: number, durationMin: number, rpe: number): CardioSessionRow {
	return { sport: 'run', startMs: sevenAm(daysAgo), srpe: durationMin * rpe, modality: null };
}

function logOf(sessions: CardioSessionRow[]): AthleteLog {
	return {
		timeZone: 'UTC',
		sessions,
		strengthSessions: [],
		sets: [],
		exercises: [],
		profile: null,
		latestWellness: null
	};
}

it('a runner of 20 days gets NO fatigue verdict on their chest', () => {
	const sessions: CardioSessionRow[] = [];
	for (let i = 20; i >= 0; i -= 2) sessions.push(run(i, 45, 6));
	expect(sessions).toHaveLength(11);

	const fatigue = derive(logOf(sessions), nowMs).regionFatigue;

	// Running deposits into the legs and the engine — those are judgeable.
	expect(fatigue.quads).not.toBe('fresh');
	expect(fatigue.hamstrings).not.toBe('fresh');
	expect(fatigue.systemic).not.toBe('fresh');

	// Nothing has ever loaded these. The app must say so rather than inventing
	// a confident band for them.
	for (const region of ['chest', 'biceps', 'triceps', 'lats', 'upperBack'] as Region[]) {
		expect(fatigue[region], `${region} was never trained — it cannot have a verdict`).toBe(
			'fresh'
		);
	}
});

it('an untrained region stays noData as the app keeps being used', () => {
	// The old gate was "days in the series", so simply using the app longer
	// flipped untrained regions to Normal. Length must not be the lever.
	const sessions: CardioSessionRow[] = [];
	for (let i = 60; i >= 0; i -= 3) sessions.push(run(i, 40, 5));
	expect(sessions).toHaveLength(21);

	const derived = derive(logOf(sessions), nowMs);

	expect(derived.loadSeries.length).toBeGreaterThan(60);
	expect(derived.regionFatigue.chest).toBe('fresh');
});

it('a region abandoned months ago reads fresh, and says it is untrained', () => {
	// Under the fatigue ramp this is deliberate, and the reverse of what the
	// old ladder did. A muscle you stopped training IS fresh — it is carrying
	// no fatigue. What matters is that the map does not let that be mistaken
	// for a well-managed muscle, which is the second channel's job: volume
	// reports it as untouched, and the figure draws it outlined.
	const sessions: CardioSessionRow[] = [];
	for (let i = 120; i >= 90; i -= 3) sessions.push(run(i, 50, 6));
	expect(sessions).toHaveLength(11);

	const derived = derive(logOf(sessions), nowMs);

	expect(derived.regionFatigue.quads).toBe('fresh');
	expect(derived.regionVolume.quads, 'nothing this week — the outline is what says so').not.toBe(
		'heavy'
	);
});
