// Hard sets per muscle per week — the question the fatigue map deliberately
// does not answer. A muscle can be fresh and under-trained at the same time,
// and only this metric can say so.
//
// Ported from the Flutter app's `test/core/strength/weekly_volume_test.dart`.

import { describe, expect, it } from 'vitest';
import { exerciseRegionOverride } from '../data/exercise-library.ts';
import { dayFromYmd, type Day } from '../days.ts';
import { SET_TYPES, type LoadingType, type SetType } from '../enums.ts';
import { REGIONS, regionEntries, strengthProfileFor, type Region } from '../load/modality-regions.ts';
import { countsAsHardSet, creditFor, setsPerRegion, type VolumeSet } from './weekly-volume.ts';

/** Dart's `closeTo(expected, eps)`: |actual - expected| <= eps. */
function expectClose(actual: number | null | undefined, expected: number, eps: number): void {
	expect(actual).toBeTypeOf('number');
	expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(eps);
}

const now: Day = dayFromYmd(2026, 8, 26);

function volumeSet(
	exerciseId: string,
	region: Region,
	args: { daysAgo?: number; type?: SetType; loading?: LoadingType } = {}
): VolumeSet {
	return {
		day: now - (args.daysAgo ?? 0),
		exerciseId,
		region,
		loadingType: args.loading ?? 'compound',
		setType: args.type ?? 'working'
	};
}

function count(sets: VolumeSet[]): Partial<Record<Region, number>> {
	return setsPerRegion(sets, {
		today: now,
		profileOverride: (id) => exerciseRegionOverride(id)
	});
}

describe('creditFor', () => {
	it('the hardest-hit muscle gets a full set, synergists get a share', () => {
		const bench = creditFor(strengthProfileFor('chest'));
		expect(bench.chest).toBe(1);
		// chest 1.4 / shoulders 0.3 -> a bench is about a fifth of a delt set.
		expectClose(bench.shoulders, 0.3 / 1.4, 1e-9);
		expectClose(bench.triceps, 0.3 / 1.4, 1e-9);
	});

	it('systemic is never credited — nobody programs sets for it', () => {
		for (const region of REGIONS) {
			const credit = creditFor(strengthProfileFor(region));
			expect(Object.hasOwn(credit, 'systemic'), region).toBe(false);
		}
		// And it must not have scaled the others down on the way out: a
		// whole-body lift's systemic 0.9 is the largest number in its row.
		const whole = creditFor(strengthProfileFor('systemic'));
		expect(
			regionEntries(whole)
				.map(([, v]) => v)
				.reduce((a, b) => (a > b ? a : b))
		).toBe(1);
	});

	it('an isolation lift credits one muscle and stops', () => {
		const curl = creditFor(strengthProfileFor('triceps', 'isolation'));
		expect(curl.triceps).toBe(1);
		expect(Object.keys(curl)).toEqual(['triceps']);
	});

	it('a pull-up is one lat set and a real fraction of a biceps set', () => {
		// The number a lifter would already have in their head.
		const credit = creditFor(exerciseRegionOverride('pull-up')!);
		expect(credit.lats).toBe(1);
		expectClose(credit.biceps, 0.5 / 1.2, 1e-9);
		expect(credit.forearms).toBeGreaterThan(0.3);
	});
});

describe('setsPerRegion', () => {
	it('counts a straight session the way a lifter would', () => {
		const sets: VolumeSet[] = [];
		for (let i = 0; i < 4; i++) sets.push(volumeSet('bench-press', 'chest'));
		const load = count(sets);
		expectClose(load.chest, 4, 1e-9);
		expectClose(load.triceps, (4 * 0.3) / 1.4, 1e-9);
	});

	it('warm-ups are not hard sets; everything else is', () => {
		expect(countsAsHardSet('warmup')).toBe(false);
		for (const type of SET_TYPES) {
			if (type === 'warmup') continue;
			expect(countsAsHardSet(type), `${type} is stimulus`).toBe(true);
		}
		// Notably a drop set, which LiftHistory.isWorkingSet excludes. That rule
		// protects records — a drop's weight reflects the set before it — and
		// has nothing to say about whether the work happened.
		const load = count([
			volumeSet('bench-press', 'chest', { type: 'warmup' }),
			volumeSet('bench-press', 'chest', { type: 'drop' })
		]);
		expectClose(load.chest, 1, 1e-9);
	});

	it('the window is the trailing seven days, including today', () => {
		const load = count([
			volumeSet('bench-press', 'chest'),
			volumeSet('bench-press', 'chest', { daysAgo: 6 }),
			volumeSet('bench-press', 'chest', { daysAgo: 7 }), // out
			volumeSet('bench-press', 'chest', { daysAgo: 40 }) // out
		]);
		expectClose(load.chest, 2, 1e-9);
	});

	it('a muscle with no work is absent, not zero', () => {
		const load = count([volumeSet('bench-press', 'chest')]);
		expect(Object.hasOwn(load, 'quads')).toBe(false);
		expect(Object.hasOwn(load, 'chest')).toBe(true);
	});

	it('indirect work accumulates across exercises', () => {
		// Nobody logs a "triceps day" and still trains triceps. This is what the
		// fractional credit is for: bench, overhead press and dips each pay in.
		const sets: VolumeSet[] = [];
		for (let i = 0; i < 4; i++) sets.push(volumeSet('bench-press', 'chest'));
		for (let i = 0; i < 3; i++) sets.push(volumeSet('overhead-press', 'shoulders'));
		for (let i = 0; i < 3; i++) sets.push(volumeSet('dip', 'triceps'));
		const load = count(sets);
		expect(load.triceps).toBeGreaterThan(3);
		expect(load.chest).toBeGreaterThan(4);
	});

	it('a named override decides the credit, not the region tag', () => {
		const generic = setsPerRegion([volumeSet('pull-up', 'lats')], { today: now });
		const named = count([volumeSet('pull-up', 'lats')]);
		// The generic lats row gives biceps 0.3/1.4; the pull-up's own profile
		// gives 0.5/1.2, which is nearly half again as much.
		expect(named.biceps).toBeGreaterThan(generic.biceps!);
		expect(named.forearms).toBeGreaterThan(0);
		expect(Object.hasOwn(generic, 'forearms')).toBe(false);
	});

	it('an empty log counts nothing rather than throwing', () => {
		expect(setsPerRegion([], { today: now })).toStrictEqual({});
	});
});
