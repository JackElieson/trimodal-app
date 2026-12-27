// What each muscle was actually given, in the unit lifters count in. This is
// what colours a muscle on the body map.
//
//   set dose[r]  = credit[r] × effort(rpe, type) × intensity(weight, reps)
//   cardio       = its sRPE share of the region ÷ srpePerHardSetEquivalent
//   residual     = Σ over the last doseWindowDays of that day's dose × 2^(-d/h)
//   usual        = its mean daily dose over the last six weeks, on that scale
//   colour       = residual ÷ usual, with a floor under `usual`
//
// The systemic bar keeps its own EWMA ratio; it is not a muscle.
//
// Ported from the Flutter app's `muscle_dose.dart`. See
// docs/INTERFERENCE_MODEL.md §5.1 for the numbers and worked examples.

import type { Day } from '../days.ts';
import type { LoadingType, SetType } from '../enums.ts';
import { isWorkingSet } from '../strength/lift-history.ts';
import { countsAsHardSet, creditFor } from '../strength/weekly-volume.ts';
import { LoadConstants } from './constants.ts';
import {
	brzycki1rm,
	worsenFatigue,
	zeroFillDaily,
	type DailyLoadPoint,
	type DatedRegionLoad,
	type RegionFatigue
} from './load-math.ts';
import {
	REGIONS,
	regionEntries,
	strengthProfileFor,
	type Region,
	type RegionLoad,
	type RegionProfile
} from './modality-regions.ts';

/** One logged set, dated, in the shape the dose needs. */
export interface DoseSet {
	day: Day;
	exerciseId: string;
	region: Region;
	loadingType: LoadingType;
	setType: SetType;
	reps: number;
	weight: number;
	/** How close to failure this set was, or null when nobody said. */
	rpe: number | null;
	/**
	 * The athlete's best estimated 1RM for this lift BEFORE this set's day, or
	 * null when there is none. Null means intensity says nothing, never that the
	 * set was light.
	 */
	priorBestE1rm: number | null;
}

/** A muscle: any region but `systemic`. */
export type Muscle = Exclude<Region, 'systemic'>;
export const MUSCLES = REGIONS.filter((r): r is Muscle => r !== 'systemic');

function clamp(x: number, lo: number, hi: number): number {
	return x < lo ? lo : x > hi ? hi : x;
}

/**
 * What a set is worth against an ordinary hard set, from how close to failure
 * it was. A warm-up is worth nothing. An unrated failure or AMRAP set scores
 * as RPE 10; any other unrated set is exactly one hard set.
 */
export function effortFactor(rpe: number | null | undefined, type: SetType): number {
	if (!countsAsHardSet(type)) return 0;
	const rated = rpe ?? (type === 'failure' || type === 'amrap' ? 10 : null);
	if (rated == null) return 1;
	const raw = 1 + (rated - LoadConstants.doseEffortAnchorRpe) * LoadConstants.doseEffortPerRpe;
	return clamp(raw, LoadConstants.doseEffortMin, LoadConstants.doseEffortMax);
}

/**
 * What a set is worth from how heavy it was for this athlete: its e1RM as a
 * fraction of `bestE1rm`, mapped linearly and clamped. Exactly 1 whenever the
 * ratio means nothing — no best, no external load, or too many reps.
 */
export function intensityFactor(args: {
	weight: number;
	reps: number;
	bestE1rm: number | null | undefined;
}): number {
	const { weight, reps, bestE1rm } = args;
	if (bestE1rm == null || bestE1rm <= 0) return 1;
	if (weight <= 0 || reps <= 0) return 1;
	if (reps > LoadConstants.e1rmTrustedMaxReps) return 1;
	const ratio = brzycki1rm(weight, reps) / bestE1rm;
	const t =
		(ratio - LoadConstants.doseIntensityLowRatio) /
		(LoadConstants.doseIntensityHighRatio - LoadConstants.doseIntensityLowRatio);
	const factor =
		LoadConstants.doseIntensityMin +
		(LoadConstants.doseIntensityMax - LoadConstants.doseIntensityMin) * t;
	return clamp(factor, LoadConstants.doseIntensityMin, LoadConstants.doseIntensityMax);
}

type ProfileOverride = (exerciseId: string) => RegionProfile | null | undefined;

/**
 * The dose one set deposits into each muscle, in hard-set equivalents.
 * `systemic` is never present. A set with no reps did not happen.
 */
export function setDose(
	set: DoseSet,
	profileOverride?: ProfileOverride
): Partial<Record<Region, number>> {
	const out: Partial<Record<Region, number>> = {};
	if (set.reps <= 0) return out;
	const effort = effortFactor(set.rpe, set.setType);
	if (effort <= 0) return out;
	const intensity = intensityFactor({
		weight: set.weight,
		reps: set.reps,
		bestE1rm: set.priorBestE1rm
	});
	const profile =
		profileOverride?.(set.exerciseId) ?? strengthProfileFor(set.region, set.loadingType);
	const scale = effort * intensity;
	for (const [region, credit] of regionEntries(creditFor(profile))) {
		out[region] = credit * scale;
	}
	return out;
}

/**
 * A per-region sRPE deposit — a run, a swim, a quick-logged lift — in hard-set
 * equivalents. Systemic is dropped; it has its own model.
 */
export function loadDose(deposit: RegionLoad): Partial<Record<Region, number>> {
	const out: Partial<Record<Region, number>> = {};
	for (const [region, value] of regionEntries(deposit)) {
		if (region !== 'systemic' && value > 0) {
			out[region] = value / LoadConstants.srpePerHardSetEquivalent;
		}
	}
	return out;
}

/**
 * How long a region's dose takes to halve, in days, by tissue group. Throws
 * for `systemic`: it is not a muscle and has no dose.
 */
export function halfLifeDays(region: Region): number {
	switch (region) {
		case 'quads':
		case 'hamstrings':
		case 'glutes':
		case 'calves':
		case 'lowerBack':
			return LoadConstants.lowerBodyDoseHalfLifeDays;
		case 'chest':
		case 'shoulders':
		case 'lats':
		case 'upperBack':
		case 'core':
			return LoadConstants.upperBodyDoseHalfLifeDays;
		case 'biceps':
		case 'triceps':
		case 'forearms':
			return LoadConstants.smallMuscleDoseHalfLifeDays;
		case 'systemic':
			throw new RangeError('systemic is not a muscle and carries no dose');
	}
}

/** The fraction of a dose given `daysAgo` that is still in `region` today. */
export function decay(region: Region, daysAgo: number): number {
	if (daysAgo <= 0) return 1;
	return Math.pow(2, -daysAgo / halfLifeDays(region));
}

/**
 * One zero-filled daily dose series per muscle over `from`..`to`, in hard-set
 * equivalents. `sets` are strength sessions logged set by set; `deposits` are
 * cardio and strength sessions logged WITHOUT sets. A session must come
 * through one door or the other, never both — the caller owns that.
 */
export function dailyDose(args: {
	sets: Iterable<DoseSet>;
	deposits: Iterable<DatedRegionLoad>;
	from: Day;
	to: Day;
	profileOverride?: ProfileOverride;
}): Record<Muscle, DailyLoadPoint[]> {
	const points = {} as Record<Muscle, DailyLoadPoint[]>;
	for (const muscle of MUSCLES) points[muscle] = [];

	const add = (day: Day, dose: Partial<Record<Region, number>>) => {
		for (const [region, value] of regionEntries(dose)) {
			if (region !== 'systemic') points[region].push({ day, load: value });
		}
	};
	for (const set of args.sets) add(set.day, setDose(set, args.profileOverride));
	for (const d of args.deposits) add(d.day, loadDose(d.load));

	const out = {} as Record<Muscle, DailyLoadPoint[]>;
	for (const muscle of MUSCLES) {
		out[muscle] = zeroFillDaily(points[muscle], { from: args.from, to: args.to });
	}
	return out;
}

/**
 * The dose still in `region` on `today`: every day's dose in the trailing
 * window (today included, at full weight) times its decay.
 */
export function residual(
	daily: readonly DailyLoadPoint[],
	region: Region,
	args: { today: Day; windowDays?: number }
): number {
	const windowDays = args.windowDays ?? LoadConstants.doseWindowDays;
	let sum = 0;
	for (const p of daily) {
		if (p.load <= 0) continue;
		const ago = args.today - p.day;
		if (ago < 0 || ago >= windowDays) continue;
		sum += p.load * decay(region, ago);
	}
	return sum;
}

/**
 * What a steady daily dose accumulates to in `region`: the decay curve summed
 * over the window. A usual day times this is the usual residual.
 */
export function steadyStateFactor(
	region: Region,
	windowDays: number = LoadConstants.doseWindowDays
): number {
	let sum = 0;
	for (let d = 0; d < windowDays; d++) sum += decay(region, d);
	return sum;
}

/**
 * A muscle's usual DAY, in hard-set equivalents: its mean daily dose over the
 * trailing window, rest days included. Divides by the whole window even when
 * the athlete has trained for less than that.
 */
export function usualDailyDose(
	daily: readonly DailyLoadPoint[],
	args: { today: Day; windowDays?: number }
): number {
	const windowDays = args.windowDays ?? LoadConstants.doseHabitualDays;
	if (windowDays <= 0) return 0;
	let sum = 0;
	for (const p of daily) {
		if (p.load <= 0) continue;
		const ago = args.today - p.day;
		if (ago < 0 || ago >= windowDays) continue;
		sum += p.load;
	}
	return sum / windowDays;
}

/** The residual a region sits at when training holds steady at `usualDaily`. */
export function usualResidual(region: Region, usualDaily: number): number {
	return usualDaily * steadyStateFactor(region);
}

/**
 * The band a muscle shows for its residual dose, judged against what it
 * usually carries. `usualHse` is floored, so a muscle with no history bands at
 * two, five and ten sets. Not trained recently is fresh. Poor wellness moves
 * the result one rung worse.
 */
export function bandFor(args: {
	residualHse: number;
	trainedRecently: boolean;
	usualHse?: number;
	wellnessScore?: number | null;
}): RegionFatigue {
	if (!args.trainedRecently) return 'fresh';
	const bar = Math.max(args.usualHse ?? 0, LoadConstants.doseUsualFloorHse);
	const ratio = args.residualHse / bar;
	const base: RegionFatigue =
		ratio >= LoadConstants.doseRatioHighMin
			? 'high'
			: ratio >= LoadConstants.doseRatioMediumMin
				? 'medium'
				: ratio >= LoadConstants.doseRatioLightMin
					? 'light'
					: 'fresh';
	const poorWellness =
		args.wellnessScore != null && args.wellnessScore <= LoadConstants.wellnessStrainedMax;
	return poorWellness ? worsenFatigue(base) : base;
}

/**
 * Stamps every set with the athlete's best e1RM for that lift from BEFORE the
 * set's day: the running best over working sets within the trusted rep range.
 *
 * "Before the day" on purpose — against an all-time best, a first-ever session
 * is its own PR and reads as maximal. Sets on the same day do not see each
 * other. A lift whose weight column is not the load (bodyweight, assisted)
 * goes in `excludeIds` and gets no best, so its intensity reads exactly 1.
 */
export function withPriorBests(
	sets: Iterable<Omit<DoseSet, 'priorBestE1rm'>>,
	excludeIds: ReadonlySet<string> = new Set()
): DoseSet[] {
	const ordered = [...sets].sort((a, b) => a.day - b.day);
	const best = new Map<string, number>();
	const today = new Map<string, number>();
	let day: Day | null = null;
	const out: DoseSet[] = [];
	for (const set of ordered) {
		if (day == null || set.day !== day) {
			for (const [id, e1rm] of today) {
				if (e1rm > (best.get(id) ?? 0)) best.set(id, e1rm);
			}
			today.clear();
			day = set.day;
		}
		const excluded = excludeIds.has(set.exerciseId);
		out.push({
			day: set.day,
			exerciseId: set.exerciseId,
			region: set.region,
			loadingType: set.loadingType,
			setType: set.setType,
			reps: set.reps,
			weight: set.weight,
			rpe: set.rpe,
			priorBestE1rm: excluded ? null : (best.get(set.exerciseId) ?? null)
		});
		if (excluded || !isWorkingSet(set.setType)) continue;
		if (set.weight <= 0 || set.reps <= 0) continue;
		if (set.reps > LoadConstants.e1rmTrustedMaxReps) continue;
		const e1rm = brzycki1rm(set.weight, set.reps);
		if (e1rm > (today.get(set.exerciseId) ?? 0)) today.set(set.exerciseId, e1rm);
	}
	return out;
}
