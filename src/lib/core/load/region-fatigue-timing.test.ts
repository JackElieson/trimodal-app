// Ported from the Flutter app's test/core/load/region_fatigue_timing_test.dart.
//
// When a session shows up on the body map.
//
// Reported from the phone (2026-08-29): a real arm session — three sets of
// triceps pushdowns, three of dumbbell curls — showed nothing on the biceps or
// triceps, while the forearms, which took a seventh of the load, showed.
//
// The map read `tsb`, which is `CTL_yesterday - ATL_yesterday` by convention.
// That is right for the Form gauge, which answers "am I ready to train today"
// — a question asked before today's session exists. The map answers "what did
// I just do to myself", and with the lagged value it structurally could not.

import { expect, it } from 'vitest';
import { dayFromYmd } from '../days.ts';
import {
	computeRegionSeries,
	regionFatigue,
	type DailyLoadPoint,
	type LoadMetricsPoint
} from './load-math.ts';
import type { Region } from './modality-regions.ts';

const region: Region = 'biceps';

function seriesEndingWith(todaysLoad: number): LoadMetricsPoint[] {
	const start = dayFromYmd(2026, 8, 1);
	const daily: DailyLoadPoint[] = [];
	for (let i = 0; i < 28; i++) daily.push({ day: start + i, load: 0 });
	daily.push({ day: start + 28, load: todaysLoad });
	return computeRegionSeries(daily, region, 6);
}

const lastOf = <T>(list: readonly T[]): T => list[list.length - 1];

it("today's session is on today's map", () => {
	const last = lastOf(seriesEndingWith(42));

	// Fatigue has already overtaken fitness.
	expect(last.atl).toBeGreaterThan(last.ctl);

	// The stored TSB has not looked yet — that is the convention, not a bug.
	expect(last.tsb).toBeGreaterThan(0);

	// Read as the map reads it, the session is visible.
	const shown = regionFatigue({
		tsb: last.ctl - last.atl,
		ctl: last.ctl,
		trainedRecently: true,
		historyEstablished: false
	});
	const lagged = regionFatigue({
		tsb: last.tsb,
		ctl: last.ctl,
		trainedRecently: true,
		historyEstablished: false
	});
	expect(lagged).toBe('fresh');
	expect(shown).not.toBe('fresh');
});

it('a rest day still reads as rest', () => {
	// The fix must not make every region look worked. Nothing today means
	// nothing today.
	const last = lastOf(seriesEndingWith(0));
	expect(
		regionFatigue({
			tsb: last.ctl - last.atl,
			ctl: last.ctl,
			trainedRecently: false,
			historyEstablished: false
		})
	).toBe('fresh');
});

it('the Form gauge keeps the lagged convention', () => {
	// Nothing stored changes, and the whole-athlete series is untouched: the
	// map reads a different pair off the same series.
	const last = lastOf(seriesEndingWith(42));
	// Dart: isNot(closeTo(ctl - atl, 0.001)), i.e. further apart than 0.001.
	expect(Math.abs(last.tsb - (last.ctl - last.atl))).toBeGreaterThan(0.001);
});
