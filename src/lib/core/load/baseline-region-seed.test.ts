// Where each region's sRPE curves start.
//
// The whole-athlete series is seeded from the athlete's described baseline;
// this seeds the per-region series the same way so the systemic bar on the
// body map starts where Today starts.
//
// Since 2026-09 only the systemic entry reaches a surface: a MUSCLE's colour
// is its absolute dose in hard sets (muscle-dose tests), which no baseline
// seeds — the seed is what let a real nine-set leg day read fresh. These tests
// still pin the seed path and `regionFatigue`, which is now the systemic
// band; the walks-and-runs cases below say what the RATIO model does with a
// seed, not what a muscle shows.
//
// Ported from the Flutter app's test/core/load/baseline_region_seed_test.dart.

import { describe, expect, it } from 'vitest';
import { dayFromYmd } from '../days.ts';
import {
	baselineDailyLoad,
	baselineRegionLoad,
	computeRegionSeries,
	regionDailySeries,
	regionFatigue,
	trainedRecently,
	type DailyLoadPoint,
	type RegionFatigue
} from './load-math.ts';
import { REGIONS, decompose, type Modality, type Region } from './modality-regions.ts';

const baseline = baselineDailyLoad({
	sessionsPerWeek: 4,
	minutesPerSession: 60,
	typicalRpe: 5
});

function daysOf(
	sessions: readonly { day: number; modality: Modality; srpe: number }[],
	{ until }: { until: number }
): Record<Region, DailyLoadPoint[]> {
	return regionDailySeries(
		sessions.map((s) => ({
			day: dayFromYmd(2026, 8, s.day),
			load: decompose(s.modality, s.srpe)
		})),
		{ to: dayFromYmd(2026, 8, until) }
	);
}

function bandFor(
	daily: Record<Region, DailyLoadPoint[]>,
	region: Region,
	{
		seed,
		on,
		historyEstablished = false
	}: { seed: number; on: number; historyEstablished?: boolean }
): RegionFatigue {
	const today = dayFromYmd(2026, 8, on);
	const series = computeRegionSeries(daily[region], region, seed);
	const s = series[series.length - 1];
	return regionFatigue({
		tsb: s.tsb,
		ctl: s.ctl,
		trainedRecently: trainedRecently(daily[region], today),
		historyEstablished
	});
}

describe('baselineRegionLoad', () => {
	it('splits the baseline across the sports the athlete declared', () => {
		const runner = baselineRegionLoad({ dailyBaseline: baseline, sports: new Set(['run'] as const) });

		expect(runner.quads).toBeGreaterThan(0);
		expect(runner.calves).toBeGreaterThan(0);
		expect(runner.systemic).toBeGreaterThan(0);
		// Running does not press or pull anything, so a pure runner starts with
		// no upper-body baseline at all.
		expect(runner.chest ?? 0).toBe(0);
		expect(runner.biceps ?? 0).toBe(0);
	});

	it('a swimmer seeds the upper body a runner does not', () => {
		const swimmer = baselineRegionLoad({
			dailyBaseline: baseline,
			sports: new Set(['swim'] as const)
		});

		expect(swimmer.lats).toBeGreaterThan(0);
		expect(swimmer.shoulders).toBeGreaterThan(0);
		expect(swimmer.calves ?? 0).toBe(0);
	});

	it('no baseline, or no declared sport, seeds nothing', () => {
		expect(baselineRegionLoad({ dailyBaseline: null, sports: new Set(['run'] as const) })).toEqual(
			{}
		);
		expect(baselineRegionLoad({ dailyBaseline: baseline, sports: new Set() })).toEqual({});
		expect(baselineRegionLoad({ dailyBaseline: 0, sports: new Set(['run'] as const) })).toEqual({});
	});
});

describe('the map stops calling three easy sessions fatigue', () => {
	// Three walks over three days, which is what a real athlete's first week
	// looked like. Unseeded, every loaded region came back "medium" — the
	// arithmetic maxing out against a Fitness of nearly zero, then capped one
	// rung down because the history was thin.
	const walks = daysOf(
		[
			{ day: 24, modality: 'walk', srpe: 95 },
			{ day: 25, modality: 'walk', srpe: 130 },
			{ day: 26, modality: 'walk', srpe: 27 }
		],
		{ until: 27 }
	);
	const seed = baselineRegionLoad({
		dailyBaseline: baseline,
		sports: new Set(['run', 'swim', 'strength'] as const)
	});

	for (const region of ['quads', 'calves', 'systemic'] as const) {
		it(`${region} reads fresh against a real baseline`, () => {
			expect(
				bandFor(walks, region, { seed: 0, on: 27 }),
				'precondition: unseeded, this is the overstatement'
			).toBe('medium');
			expect(bandFor(walks, region, { seed: seed[region] ?? 0, on: 27 })).toBe('fresh');
		});
	}
});

describe('it does not mute real fatigue', () => {
	it('a genuinely hard block still registers against the same baseline', () => {
		// Five hard running days on the trot, each several times the described
		// daily baseline. A seed that swallowed this would be worse than no
		// seed: it would tell someone their legs were fine while they were not.
		const hard = daysOf(
			[
				{ day: 22, modality: 'run', srpe: 600 },
				{ day: 23, modality: 'run', srpe: 600 },
				{ day: 24, modality: 'run', srpe: 700 },
				{ day: 25, modality: 'run', srpe: 700 },
				{ day: 26, modality: 'run', srpe: 800 }
			],
			{ until: 27 }
		);
		const seed = baselineRegionLoad({
			dailyBaseline: baseline,
			sports: new Set(['run'] as const)
		});

		expect(bandFor(hard, 'quads', { seed: seed.quads ?? 0, on: 27 })).not.toBe('fresh');
	});

	it('a muscle nothing has touched is still fresh, seed or not', () => {
		// The seed is a starting level, not a deposit. It must not make an
		// untrained region look trained.
		const runs = daysOf([{ day: 26, modality: 'run', srpe: 400 }], { until: 27 });
		const seed = baselineRegionLoad({
			dailyBaseline: baseline,
			sports: new Set(['run', 'strength'] as const)
		});

		expect(bandFor(runs, 'chest', { seed: seed.chest ?? 0, on: 27 })).toBe('fresh');
	});
});

it('no baseline leaves every existing install exactly as it was', () => {
	const walks = daysOf([{ day: 26, modality: 'walk', srpe: 130 }], { until: 27 });

	const unseeded = computeRegionSeries(walks.quads, 'quads');
	const zeroSeeded = computeRegionSeries(walks.quads, 'quads', 0);
	expect(unseeded[unseeded.length - 1].ctl).toBe(zeroSeeded[zeroSeeded.length - 1].ctl);
});

describe('every muscle a lifter can load starts somewhere', () => {
	// The bands are a RATIO, so a region seeded at zero while every other one
	// starts somewhere real reads as the most fatigued thing on the body for
	// the smallest amount of work.
	//
	// Found on a real arm session (2026-08-29): the forearms took a seventh of
	// what the triceps did and were the only muscle on the map showing
	// anything, because `fullStrength`'s profile does not name them.
	it('no reachable region is left at zero', () => {
		const seed = baselineRegionLoad({
			dailyBaseline: 171,
			sports: new Set(['run', 'swim', 'strength'] as const)
		});
		for (const region of REGIONS) {
			expect(seed[region] ?? null, region).not.toBeNull();
			expect(seed[region], region).toBeGreaterThan(0);
		}
	});

	it('the grip lands in line with the other small muscles', () => {
		const seed = baselineRegionLoad({
			dailyBaseline: 171,
			sports: new Set(['run', 'swim', 'strength'] as const)
		});
		// Not zero, and not invented large either — the floor is the smallest
		// seed any profile actually named.
		expect(seed.forearms).toBeLessThanOrEqual(seed.biceps!);
		expect(seed.forearms).toBeGreaterThan(0);
	});

	it('a pure runner does not get seeded arms', () => {
		// Reachability, not generosity. Someone who only runs has no way to load
		// a biceps, and seeding one would claim training they never described.
		const seed = baselineRegionLoad({ dailyBaseline: 171, sports: new Set(['run'] as const) });
		expect(seed.biceps ?? 0).toBe(0);
		expect(seed.quads).toBeGreaterThan(0);
	});

	it('nothing described seeds nothing', () => {
		expect(baselineRegionLoad({ dailyBaseline: null, sports: new Set(['run'] as const) })).toEqual(
			{}
		);
	});
});
