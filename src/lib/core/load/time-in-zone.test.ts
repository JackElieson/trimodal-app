// Ported from the Flutter app's test/core/load/time_in_zone_test.dart.
//
// Turning a heart-rate series into minutes per zone.
//
// The rule that matters most is that the parts add up. Five independently
// rounded numbers that sum to a minute less than the session read as a bug to
// anyone who checks them against the duration, and someone always does.

import { describe, expect, it } from 'vitest';
import { INTENSITY_ZONES, type IntensityZone } from '../enums.ts';
import {
	timeInZone,
	zoneBandBpm,
	zoneForHeartRate,
	zonesFromHistogram,
	type HrSample
} from './load-math.ts';

const FROM = Date.UTC(2026, 7, 26, 18, 0);
const at = (min: number): number => FROM + min * 60_000;

const series = (pairs: readonly [number, number][]): HrSample[] =>
	pairs.map(([m, bpm]) => ({ at: at(m), bpm }));

const zones = (
	s: readonly HrSample[],
	{
		minutes,
		restingHr = 50,
		maxHr = 190
	}: { minutes: number; restingHr?: number | null; maxHr?: number | null }
): Map<IntensityZone, number> =>
	timeInZone(s, {
		from: FROM,
		to: at(minutes),
		restingHr,
		maxHr
	});

const sum = (m: ReadonlyMap<IntensityZone, number>): number =>
	[...m.values()].reduce((a, b) => a + b, 0);

it('one zone per reading, and the minutes sum to the session', () => {
	const out = zones(
		series([
			[0, 100],
			[10, 165],
			[20, 100]
		]),
		{ minutes: 30 }
	);

	expect(sum(out)).toBe(30);
});

it('a steady easy walk is entirely one zone', () => {
	// 27 minutes at a steady 87 bpm.
	const pairs: [number, number][] = [];
	for (let m = 0; m < 27; m += 2) pairs.push([m, 87]);
	const out = zones(series(pairs), { minutes: 27, restingHr: null, maxHr: null });

	expect([...out.keys()]).toEqual(['z1']);
	expect(out.get('z1')).toBe(27);
});

it('intervals land in more than one zone', () => {
	// 4 x (2 min hard, 3 min easy) — the shape a single average destroys.
	const pairs: [number, number][] = [];
	for (let i = 0; i < 4; i++) {
		pairs.push([i * 5, 178], [i * 5 + 2, 110]);
	}
	const out = zones(series(pairs), { minutes: 20 });

	expect(out.size, 'a mean would flatten this').toBeGreaterThan(1);
	expect(sum(out)).toBe(20);
});

it('the first reading owns the run-in and the last owns the run-out', () => {
	// A device that starts reporting a minute late must not lose that minute,
	// or the breakdown stops matching the duration on the same screen.
	const out = zones(
		series([
			[3, 120],
			[10, 120]
		]),
		{ minutes: 15 }
	);

	expect(sum(out)).toBe(15);
});

it('an empty series is no zones, not a session of easy work', () => {
	expect(zones([], { minutes: 30 })).toEqual(new Map());
});

it('a zero-length window is empty rather than a divide by zero', () => {
	expect(zones(series([[0, 150]]), { minutes: 0 })).toEqual(new Map());
});

it('order in does not matter', () => {
	const ordered = zones(
		series([
			[0, 100],
			[10, 170]
		]),
		{ minutes: 20 }
	);
	const jumbled = zones(
		series([
			[10, 170],
			[0, 100]
		]),
		{ minutes: 20 }
	);

	expect(jumbled).toEqual(ordered);
});

describe('zone boundaries are % heart-rate reserve, not a rounded RPE', () => {
	// rest 50, max 190 -> reserve 140, so the textbook cutoffs land at
	// 60% = 134, 70% = 148, 80% = 162, 90% = 176 bpm.
	const rest = 50;
	const max = 190;

	const zoneAt = (bpm: number): IntensityZone =>
		zoneForHeartRate(bpm, { restingHr: rest, maxHr: max });

	it('each band starts exactly where the Karvonen cutoff says', () => {
		expect(zoneAt(133)).toBe('z1');
		expect(zoneAt(134)).toBe('z2');
		expect(zoneAt(147)).toBe('z2');
		expect(zoneAt(148)).toBe('z3');
		expect(zoneAt(161)).toBe('z3');
		expect(zoneAt(162)).toBe('threshold');
		expect(zoneAt(175)).toBe('threshold');
		expect(zoneAt(176)).toBe('severe');
	});

	it('an easy aerobic run reads as Z2, not Z3', () => {
		// The regression this replaced. 140 bpm here is 64% of reserve —
		// textbook easy-endurance work. Deriving the zone from a rounded RPE
		// put the Z2 band at 46.5-60.5% of reserve and labelled this "Z3 -
		// Tempo", so every easy day in the app read a zone too hard.
		expect(zoneAt(140)).toBe('z2');
	});

	it('resting and below is Z1, never a negative-reserve surprise', () => {
		expect(zoneAt(rest)).toBe('z1');
		expect(zoneAt(40)).toBe('z1');
	});

	it('an inverted anchor pair does not divide by a negative', () => {
		expect(zoneForHeartRate(150, { restingHr: 190, maxHr: 60 })).toBe('z1');
	});

	it('zoneBandBpm is the exact inverse of zoneForHeartRate', () => {
		// The screens render boundaries from zoneBandBpm and the minutes come
		// from zoneForHeartRate. If these two ever drift, a chart labels a bar
		// with a band the bar was not counted into.
		for (const zone of INTENSITY_ZONES) {
			const [lo, hi] = zoneBandBpm(zone, { restingHr: rest, maxHr: max });
			expect(zoneAt(lo), `${zone} low edge ${lo}`).toBe(zone);
			if (hi != null) {
				expect(zoneAt(hi), `${zone} high edge ${hi}`).toBe(zone);
				expect(zoneAt(hi + 1), `${zone} must end at ${hi}`).not.toBe(zone);
			}
		}
	});

	it('the bands tile the whole range with no gap and no overlap', () => {
		const firstHigh = zoneBandBpm('z1', { restingHr: rest, maxHr: max })[1];
		expect(firstHigh).not.toBeNull();
		let expectedNext = firstHigh as number;
		for (const zone of INTENSITY_ZONES.slice(1)) {
			const [lo, hi] = zoneBandBpm(zone, { restingHr: rest, maxHr: max });
			expect(lo, `${zone} starts at ${lo}`).toBe(expectedNext + 1);
			if (hi != null) expectedNext = hi;
		}
	});
});

describe('the two zone conventions', () => {
	// Both are standard and they disagree by several bpm at every boundary.
	// The athlete can see their watch's answer next to ours — Garmin shows
	// %max, Apple's Workout zones use reserve — so which one is in force has
	// to be theirs to choose.
	const rest = 53;
	const max = 196;

	const reserveAt = (bpm: number): IntensityZone =>
		zoneForHeartRate(bpm, { restingHr: rest, maxHr: max });
	const maxAt = (bpm: number): IntensityZone =>
		zoneForHeartRate(bpm, { restingHr: rest, maxHr: max, model: 'maxHeartRate' });

	it('they genuinely differ, or the setting would be theatre', () => {
		// 60% of reserve is 139 bpm; 60% of max is 118. A beat between the two
		// is Z1 under one convention and Z2 under the other.
		expect(reserveAt(130)).toBe('z1');
		expect(maxAt(130)).toBe('z2');
	});

	it('%max ignores resting heart rate entirely', () => {
		expect(zoneForHeartRate(160, { restingHr: 40, maxHr: max, model: 'maxHeartRate' })).toBe(
			zoneForHeartRate(160, { restingHr: 70, maxHr: max, model: 'maxHeartRate' })
		);
	});

	it('%reserve does not', () => {
		expect(zoneForHeartRate(160, { restingHr: 40, maxHr: max })).not.toBe(
			zoneForHeartRate(160, { restingHr: 90, maxHr: max })
		);
	});

	it('reserve bands sit higher than max bands', () => {
		// Reserve counts from resting up, so every boundary lands later.
		for (const zone of INTENSITY_ZONES.slice(0, 4)) {
			const [reserveLo] = zoneBandBpm(zone, { restingHr: rest, maxHr: max });
			const [maxLo] = zoneBandBpm(zone, {
				restingHr: rest,
				maxHr: max,
				model: 'maxHeartRate'
			});
			expect(reserveLo, zone).toBeGreaterThanOrEqual(maxLo);
		}
	});

	it('zoneBandBpm still inverts zoneForHeartRate under %max', () => {
		for (const zone of INTENSITY_ZONES) {
			const [lo, hi] = zoneBandBpm(zone, {
				restingHr: rest,
				maxHr: max,
				model: 'maxHeartRate'
			});
			expect(maxAt(lo), `${zone} low edge ${lo}`).toBe(zone);
			if (hi != null) {
				expect(maxAt(hi), `${zone} high edge ${hi}`).toBe(zone);
			}
		}
	});

	it('a time-in-zone breakdown moves with the convention', () => {
		const histogram = new Map<number, number>([
			[130, 20 * 60],
			[165, 20 * 60]
		]);

		const reserve = zonesFromHistogram(histogram, {
			totalMinutes: 40,
			restingHr: rest,
			maxHr: max
		});
		const byMax = zonesFromHistogram(histogram, {
			totalMinutes: 40,
			restingHr: rest,
			maxHr: max,
			model: 'maxHeartRate'
		});

		expect(reserve).not.toEqual(byMax);
		// Both still account for the whole session.
		for (const m of [reserve, byMax]) {
			expect([...m.values()].reduce((a, b) => a + b)).toBe(40);
		}
	});
});
