// Hard sets per muscle per week — the currency lifters program in. Load is
// about recovery cost; volume is about accumulated stimulus, and a muscle can
// be fresh and under-trained at the same time. Derived on demand, never stored.
//
// Ported from the Flutter app's `weekly_volume.dart`.

import type { Day } from '../days.ts';
import type { LoadingType, SetType } from '../enums.ts';
import { LoadConstants } from '../load/constants.ts';
import {
	regionEntries,
	strengthProfileFor,
	type Region,
	type RegionProfile
} from '../load/modality-regions.ts';

/** One logged set, reduced to when it happened and what it trained. */
export interface VolumeSet {
	day: Day;
	exerciseId: string;
	region: Region;
	loadingType: LoadingType;
	setType: SetType;
}

/**
 * Whether a set counts as a hard set: everything but a warm-up. Deliberately
 * not `isWorkingSet`, which also drops `drop` sets to protect records; a drop
 * set is still stimulus.
 */
export function countsAsHardSet(type: SetType): boolean {
	return type !== 'warmup';
}

/**
 * How much of a set each muscle is credited with for one cost profile, scaled
 * so the hardest-hit muscle gets a full set. `systemic` is excluded from both
 * the scaling and the result: it is not a muscle.
 */
export function creditFor(profile: RegionProfile): Partial<Record<Region, number>> {
	let peak = 0;
	for (const [region, value] of regionEntries(profile)) {
		if (region === 'systemic') continue;
		if (value > peak) peak = value;
	}
	const out: Partial<Record<Region, number>> = {};
	if (peak <= 0) return out;
	for (const [region, value] of regionEntries(profile)) {
		if (region !== 'systemic' && value > 0) out[region] = value / peak;
	}
	return out;
}

/**
 * Hard sets per muscle over the trailing window ending at `today`, today
 * included. Fractional by design. Regions with no work are absent, not zero.
 */
export function setsPerRegion(
	sets: Iterable<VolumeSet>,
	args: {
		today: Day;
		windowDays?: number;
		profileOverride?: (exerciseId: string) => RegionProfile | null | undefined;
	}
): Partial<Record<Region, number>> {
	const windowDays = args.windowDays ?? LoadConstants.volumeWindowDays;
	const cutoff = args.today - (windowDays - 1);
	const out: Partial<Record<Region, number>> = {};
	for (const set of sets) {
		if (!countsAsHardSet(set.setType)) continue;
		if (set.day < cutoff) continue;
		const profile =
			args.profileOverride?.(set.exerciseId) ?? strengthProfileFor(set.region, set.loadingType);
		const credit = creditFor(profile);
		for (const [region, share] of regionEntries(credit)) {
			out[region] = (out[region] ?? 0) + share;
		}
	}
	return out;
}
