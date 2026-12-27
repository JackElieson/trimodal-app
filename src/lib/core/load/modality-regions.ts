// The interference model's region engine: splits every session's sRPE across
// body-part REGIONS so each can carry its own fatigue series.
//
// Ported from the Flutter app's `modality_regions.dart`. See
// docs/INTERFERENCE_MODEL.md for the cost table and its confidence levels. The
// numbers are frozen and versioned like the rest of the load math: region
// series are derived, never stored, so tuning a multiplier just recomputes.

import type { LoadingType, SetType, Sport, StrengthFocus } from '../enums.ts';
import { LoadConstants } from './constants.ts';

/**
 * The load regions every session decomposes into: twelve body parts plus
 * `systemic`. Order is head-to-toe within a group with `systemic` last, but
 * nothing may depend on that; test for `systemic` by name.
 */
export const REGIONS = [
	// lower body
	'quads',
	'hamstrings',
	'glutes',
	'calves',
	'lowerBack',
	// upper body
	'chest',
	'shoulders',
	'lats',
	'upperBack',
	'biceps',
	'triceps',
	'forearms',
	'core',
	// not a body part: aerobic engine, CNS, metabolic
	'systemic'
] as const;
export type Region = (typeof REGIONS)[number];

/** Plain-language region names. */
export const REGION_LABELS: Readonly<Record<Region, string>> = {
	quads: 'Quads',
	hamstrings: 'Hamstrings',
	glutes: 'Glutes',
	calves: 'Calves',
	lowerBack: 'Lower back',
	chest: 'Chest',
	shoulders: 'Shoulders',
	lats: 'Lats',
	upperBack: 'Upper back',
	biceps: 'Biceps',
	triceps: 'Triceps',
	forearms: 'Forearms',
	core: 'Core',
	systemic: 'Systemic'
};

/**
 * One logged set, reduced to what the region decomposition needs. `rpe` is how
 * close to failure the set was; absent means "no information", never "easy".
 */
export interface SetLoad {
	exerciseId: string;
	region: Region;
	loadingType: LoadingType;
	setType: SetType;
	reps: number;
	weight: number;
	rpe?: number | null;
}

/**
 * A cost profile: how one unit of sRPE deposits into each region. These are
 * multipliers, not weights, and need not sum to 1 — a squat costs more
 * recovery than its sRPE implies. Sparse: an absent region is zero.
 *
 * Key order is meaningful only as the order sums are accumulated in.
 */
export type RegionProfile = Readonly<Partial<Record<Region, number>>>;

/**
 * The sRPE actually deposited into each region by a session, or the running
 * sum across many. Sparse like a profile.
 */
export type RegionLoad = Readonly<Partial<Record<Region, number>>>;

/** The additive identity: a session that deposits nothing. */
export const ZERO_REGION_LOAD: RegionLoad = Object.freeze({});

/** A profile's or load's entries, in insertion order. */
export function regionEntries(p: RegionProfile | RegionLoad): [Region, number][] {
	return Object.entries(p) as [Region, number][];
}

/** The value at `region`, zero when absent. */
export function regionValue(p: RegionProfile | RegionLoad, region: Region): number {
	return p[region] ?? 0;
}

/** Total across all regions. Can exceed the session's sRPE by design. */
export function regionTotal(p: RegionProfile | RegionLoad): number {
	let sum = 0;
	for (const [, v] of regionEntries(p)) sum += v;
	return sum;
}

/** Region-wise sum, for rolling many sessions up into a day. */
export function addRegionLoads(a: RegionLoad, b: RegionLoad): RegionLoad {
	const out: Partial<Record<Region, number>> = { ...a };
	for (const [region, value] of regionEntries(b)) {
		out[region] = (out[region] ?? 0) + value;
	}
	return out;
}

/**
 * The physical-pattern vocabulary the model reasons in. Decoupled from `Sport`
 * on purpose: the model is about modalities, not sports.
 */
export const MODALITIES = [
	'lowerStrength',
	'upperStrength',
	'fullStrength',
	'run',
	'bike',
	'swim',
	'rowErg',
	'ruckHike',
	'runWalk',
	'walk',
	'mixedCardio',
	'upperCardio',
	'quickLog'
] as const;
export type Modality = (typeof MODALITIES)[number];

/** Modality to region cost profile. FROZEN and versioned. Sparse on purpose. */
export const costTable: Readonly<Record<Modality, RegionProfile>> = {
	// Strength normally enters through the exercise's own region tag; these
	// rows are the whole-session fallbacks (quick logs, focus tags).
	lowerStrength: {
		quads: 0.7,
		hamstrings: 0.5,
		glutes: 0.5,
		calves: 0.15,
		lowerBack: 0.35,
		core: 0.2,
		systemic: 0.6
	},
	upperStrength: {
		chest: 0.5,
		shoulders: 0.45,
		lats: 0.4,
		upperBack: 0.4,
		biceps: 0.25,
		triceps: 0.25,
		core: 0.1,
		systemic: 0.4
	},
	fullStrength: {
		quads: 0.3,
		hamstrings: 0.25,
		glutes: 0.3,
		calves: 0.1,
		lowerBack: 0.3,
		chest: 0.2,
		shoulders: 0.25,
		lats: 0.2,
		upperBack: 0.25,
		biceps: 0.1,
		triceps: 0.15,
		core: 0.3,
		systemic: 0.9
	},
	// Running: impact and eccentric load, weighted to calves and quads.
	run: {
		quads: 0.5,
		hamstrings: 0.4,
		glutes: 0.35,
		calves: 0.5,
		lowerBack: 0.05,
		systemic: 0.8
	},
	// Cycling: concentric, no impact.
	bike: {
		quads: 0.35,
		hamstrings: 0.1,
		glutes: 0.1,
		calves: 0.05,
		systemic: 0.7
	},
	// Swimming: pulling and pressing, no impact.
	swim: {
		lats: 0.3,
		shoulders: 0.25,
		upperBack: 0.15,
		triceps: 0.1,
		core: 0.15,
		systemic: 0.6
	},
	// Rowing: the one modality that loads nearly everything.
	rowErg: {
		quads: 0.2,
		hamstrings: 0.15,
		glutes: 0.15,
		lowerBack: 0.3,
		lats: 0.3,
		upperBack: 0.3,
		biceps: 0.15,
		forearms: 0.1,
		core: 0.2,
		systemic: 0.8
	},
	// Rucking: running's leg profile under load, without the impact spike.
	ruckHike: {
		quads: 0.5,
		hamstrings: 0.35,
		glutes: 0.4,
		calves: 0.4,
		lowerBack: 0.2,
		upperBack: 0.15,
		core: 0.1,
		systemic: 0.7
	},
	// Run/walk intervals: the midpoint of run and walk, region by region.
	runWalk: {
		quads: 0.33,
		hamstrings: 0.25,
		glutes: 0.25,
		calves: 0.33,
		lowerBack: 0.03,
		systemic: 0.55
	},
	// Walking: deliberately the cheapest row in the table.
	walk: {
		quads: 0.15,
		hamstrings: 0.1,
		glutes: 0.15,
		calves: 0.15,
		systemic: 0.3
	},
	// Legs-dominant mixed cardio: elliptical, stairs, field and court sports.
	mixedCardio: {
		quads: 0.4,
		hamstrings: 0.3,
		glutes: 0.3,
		calves: 0.3,
		lowerBack: 0.1,
		core: 0.15,
		systemic: 0.75
	},
	// Upper-dominant cardio: boxing, climbing, paddling.
	upperCardio: {
		shoulders: 0.35,
		lats: 0.3,
		upperBack: 0.25,
		biceps: 0.2,
		triceps: 0.15,
		forearms: 0.15,
		core: 0.3,
		quads: 0.15,
		calves: 0.1,
		systemic: 0.7
	},
	// An untagged quick log says nothing about where, so it spreads like
	// fullStrength and leans on systemic.
	quickLog: {
		quads: 0.3,
		hamstrings: 0.25,
		glutes: 0.3,
		calves: 0.1,
		lowerBack: 0.3,
		chest: 0.2,
		shoulders: 0.25,
		lats: 0.2,
		upperBack: 0.25,
		biceps: 0.1,
		triceps: 0.15,
		core: 0.3,
		systemic: 0.9
	}
};

/**
 * Per-region ATL smoothing factor. CTL stays 1/42 for every region; fatigue
 * decays by tissue group — lower body slowest, systemic fastest.
 */
export function atlAlphaFor(region: Region): number {
	switch (region) {
		case 'quads':
		case 'hamstrings':
		case 'glutes':
		case 'calves':
		case 'lowerBack':
			return 1 / LoadConstants.lowerBodyAtlDays;
		case 'chest':
		case 'shoulders':
		case 'lats':
		case 'upperBack':
		case 'core':
			return 1 / LoadConstants.upperBodyAtlDays;
		case 'biceps':
		case 'triceps':
		case 'forearms':
			return 1 / LoadConstants.smallMuscleAtlDays;
		case 'systemic':
			return 1 / LoadConstants.systemicAtlDays;
	}
}

/** What a set's own RPE does to its share of the session. Unrated is exactly 1. */
function rpeWeight(rpe: number | null | undefined): number {
	return rpe == null
		? 1
		: 1 + (rpe - LoadConstants.defaultSessionRpe) * LoadConstants.rpeEffortWeight;
}

/**
 * What one set of a given type is worth in the effort proxy, against a working
 * set of identical tonnage. Only warm-ups are discounted.
 */
export function effortWeightFor(type: SetType): number {
	switch (type) {
		case 'warmup':
			return LoadConstants.warmupEffortWeight;
		case 'working':
		case 'drop':
		case 'failure':
		case 'amrap':
			return 1;
	}
}

/** The frozen cost profile for `modality`. */
export function profileFor(modality: Modality): RegionProfile {
	return costTable[modality];
}

function apply(profile: RegionProfile, srpe: number): RegionLoad {
	const out: Partial<Record<Region, number>> = {};
	for (const [region, multiplier] of regionEntries(profile)) {
		out[region] = multiplier * srpe;
	}
	return out;
}

/** Splits `srpe` across the regions `modality` loads. Linear in `srpe`. */
export function decompose(modality: Modality, srpe: number): RegionLoad {
	return apply(profileFor(modality), srpe);
}

/**
 * What one unit of sRPE on a compound exercise tagged with a region costs,
 * across every region it recruits. Low confidence, first-pass.
 */
export const strengthCostByRegion: Readonly<Record<Region, RegionProfile>> = {
	quads: { quads: 1.5, glutes: 0.4, core: 0.2, systemic: 0.5 },
	hamstrings: { hamstrings: 1.5, glutes: 0.4, lowerBack: 0.4, systemic: 0.5 },
	glutes: { glutes: 1.4, hamstrings: 0.3, quads: 0.2, systemic: 0.5 },
	calves: { calves: 1.3, systemic: 0.3 },
	lowerBack: { lowerBack: 1.4, hamstrings: 0.4, glutes: 0.3, systemic: 0.5 },
	chest: { chest: 1.4, shoulders: 0.3, triceps: 0.3, systemic: 0.4 },
	shoulders: { shoulders: 1.4, triceps: 0.25, upperBack: 0.2, systemic: 0.4 },
	lats: { lats: 1.4, upperBack: 0.3, biceps: 0.3, systemic: 0.4 },
	upperBack: { upperBack: 1.4, lats: 0.3, biceps: 0.25, shoulders: 0.2, systemic: 0.4 },
	biceps: { biceps: 1.2, lats: 0.2, forearms: 0.3, systemic: 0.3 },
	// Direct grip work is small and local.
	forearms: { forearms: 1.2, biceps: 0.2, systemic: 0.15 },
	triceps: { triceps: 1.2, chest: 0.2, systemic: 0.3 },
	core: { core: 1.3, systemic: 0.3 },
	// Olympic lifts, carries and conditioning: genuinely whole-body.
	systemic: {
		quads: 0.4,
		hamstrings: 0.3,
		glutes: 0.3,
		lowerBack: 0.3,
		upperBack: 0.4,
		lats: 0.3,
		shoulders: 0.3,
		core: 0.4,
		systemic: 0.9
	}
};

/**
 * What one unit of sRPE on a SINGLE-JOINT exercise costs: the mover, the few
 * synergists that are real at one joint, and a much smaller systemic cost.
 * There is no `systemic` row on purpose; that lookup falls back to the
 * compound table.
 */
export const isolationCostByRegion: Readonly<Partial<Record<Region, RegionProfile>>> = {
	quads: { quads: 1.2, systemic: 0.15 },
	// The gastrocnemius crosses the knee, so a leg curl really does reach it.
	hamstrings: { hamstrings: 1.2, calves: 0.15, systemic: 0.15 },
	glutes: { glutes: 1.2, systemic: 0.15 },
	calves: { calves: 1.2, systemic: 0.15 },
	lowerBack: { lowerBack: 1.2, glutes: 0.2, systemic: 0.2 },
	chest: { chest: 1.3, shoulders: 0.2, systemic: 0.2 },
	shoulders: { shoulders: 1.3, upperBack: 0.15, systemic: 0.2 },
	lats: { lats: 1.3, upperBack: 0.2, systemic: 0.2 },
	upperBack: { upperBack: 1.3, forearms: 0.3, systemic: 0.2 },
	biceps: { biceps: 1.2, forearms: 0.3, systemic: 0.15 },
	triceps: { triceps: 1.2, systemic: 0.15 },
	forearms: { forearms: 1.2, systemic: 0.1 },
	core: { core: 1.2, systemic: 0.2 }
};

/**
 * The strength cost profile for an exercise tagged `region`. An isolation lift
 * takes the leaner isolation row; an unrecognised tag falls back to the
 * whole-body row instead of throwing.
 */
export function strengthProfileFor(
	region: Region,
	loadingType: LoadingType = 'compound'
): RegionProfile {
	if (loadingType === 'isolation') {
		const lean = isolationCostByRegion[region];
		if (lean) return lean;
	}
	return strengthCostByRegion[region] ?? strengthCostByRegion.systemic;
}

/** Maps a sport to the modality it implies when nothing finer was recorded. */
export function forSport(sport: Sport): Modality {
	switch (sport) {
		case 'run':
			return 'run';
		case 'bike':
			return 'bike';
		case 'swim':
			return 'swim';
		case 'row':
			return 'rowErg';
		case 'ruck':
			return 'ruckHike';
		case 'strength':
			return 'fullStrength';
		case 'other':
			return 'quickLog';
	}
}

/**
 * The modality a session decomposes through: the one recorded on it at import,
 * else the fallback its sport implies.
 */
export function forSession(sport: Sport, recorded: Modality | null | undefined): Modality {
	return recorded ?? forSport(sport);
}

/**
 * Every region the declared sports are capable of loading. `strength`
 * short-circuits to everything: set-by-set lifting reaches every region,
 * including ones the whole-session fallback row does not name.
 */
export function regionsReachableBy(sports: Iterable<Sport>): Set<Region> {
	const list = [...sports];
	if (list.includes('strength')) return new Set(REGIONS);
	const out = new Set<Region>();
	for (const sport of list) {
		for (const [region] of regionEntries(profileFor(forSport(sport)))) out.add(region);
	}
	return out;
}

/** The regions a quick-logged strength focus spreads across. */
export function profileForFocus(focus: StrengthFocus): RegionProfile {
	switch (focus) {
		case 'lower':
			return FOCUS_LOWER;
		case 'upper':
			return FOCUS_UPPER;
		case 'full':
			return FOCUS_FULL;
	}
}

const FOCUS_LOWER: RegionProfile = {
	quads: 0.5,
	hamstrings: 0.5,
	glutes: 0.4,
	calves: 0.2,
	lowerBack: 0.25,
	systemic: 0.5
};
const FOCUS_UPPER: RegionProfile = {
	chest: 0.4,
	shoulders: 0.35,
	lats: 0.4,
	upperBack: 0.35,
	biceps: 0.2,
	triceps: 0.25,
	systemic: 0.4
};
const FOCUS_FULL: RegionProfile = {
	quads: 0.3,
	hamstrings: 0.25,
	glutes: 0.3,
	lowerBack: 0.25,
	chest: 0.25,
	shoulders: 0.25,
	lats: 0.25,
	upperBack: 0.25,
	core: 0.3,
	systemic: 0.9
};

/** Per-exercise lookups that refine how a set is scored. All optional. */
export interface StrengthLookups {
	/** A named lift's own profile, replacing its region's generic one. */
	profileOverride?: (exerciseId: string) => RegionProfile | null | undefined;
	/** The share of bodyweight a bodyweight movement actually supports. */
	bodyweightFractionFor?: (exerciseId: string) => number | null | undefined;
	/** What a machine's kilograms are worth against the free-weight movement. */
	loadEquivalenceFor?: (exerciseId: string) => number | null | undefined;
	/** Present for an assist machine, where the weight field is help, not load. */
	assistedFractionFor?: (exerciseId: string) => number | null | undefined;
	/** Whether the exercise carries the athlete, so its weight field is ADDED load. */
	isBodyweightFor?: (exerciseId: string) => boolean;
	bodyweightKg?: number;
}

/**
 * The per-region load one strength session deposits. Three fidelities, in
 * priority order: sets present (decompose per set), a focus tag (decompose the
 * whole session through it), or neither (treat as whole-body).
 */
export function breakdownForStrengthSession(
	args: { srpe: number; focus: StrengthFocus | null | undefined; sets: Iterable<SetLoad> },
	lookups: StrengthLookups = {}
): RegionLoad {
	const list = [...args.sets];
	if (list.length > 0) return decomposeStrengthSets(args.srpe, list, lookups);
	if (args.focus != null) return apply(profileForFocus(args.focus), args.srpe);
	return decompose('fullStrength', args.srpe);
}

/**
 * Distributes a set-by-set strength session's `srpe` across regions by where
 * the work landed. Each set takes a share proportional to its effort —
 * volume-load, with bodyweight work scored against the athlete's mass — and
 * each share is decomposed through that set's own cost profile. sRPE stays the
 * currency; the sets only decide the proportions.
 *
 * Shares are normalised, so a session of nothing but warm-ups still deposits
 * all of its sRPE. With no sets this returns zero; a session where every set
 * is empty splits evenly.
 */
export function decomposeStrengthSets(
	srpe: number,
	sets: Iterable<SetLoad>,
	lookups: StrengthLookups = {}
): RegionLoad {
	const list = [...sets];
	if (list.length === 0) return ZERO_REGION_LOAD;

	const {
		profileOverride,
		bodyweightFractionFor,
		loadEquivalenceFor,
		assistedFractionFor,
		isBodyweightFor
	} = lookups;
	const given = lookups.bodyweightKg ?? LoadConstants.defaultBodyweightKg;
	const bw = given > 0 ? given : LoadConstants.defaultBodyweightKg;

	const effortOf = (s: SetLoad): number => {
		// On an assist machine the stack carries the athlete, so more weight is
		// less work. Note this branch takes no RPE weight, as in the original.
		const assisted = assistedFractionFor?.(s.exerciseId);
		if (assisted != null) {
			const perRep = Math.max(bw * assisted - s.weight, bw * LoadConstants.assistedEffortFloor);
			const volume = Math.min(s.reps, LoadConstants.bodyweightRepCap) * perRep;
			return volume * effortWeightFor(s.setType);
		}
		// A bodyweight movement carries the athlete; the weight field is added.
		if (isBodyweightFor?.(s.exerciseId) ?? false) {
			const perRep = bw * (bodyweightFractionFor?.(s.exerciseId) ?? 1) + s.weight;
			const volume = Math.min(s.reps, LoadConstants.bodyweightRepCap) * perRep;
			return volume * effortWeightFor(s.setType) * rpeWeight(s.rpe);
		}
		const volume =
			s.weight > 0
				? s.reps * s.weight * (loadEquivalenceFor?.(s.exerciseId) ?? 1)
				: Math.min(s.reps, LoadConstants.bodyweightRepCap) *
					bw *
					(bodyweightFractionFor?.(s.exerciseId) ?? 1);
		return volume * effortWeightFor(s.setType) * rpeWeight(s.rpe);
	};

	let total = 0;
	for (const set of list) {
		const effort = effortOf(set);
		if (effort > 0) total += effort;
	}
	// Every set is empty: nothing to weight by, so split evenly.
	const even = total <= 0;
	if (even) total = list.length;

	let out: RegionLoad = ZERO_REGION_LOAD;
	for (const set of list) {
		const weight = even ? 1 : effortOf(set);
		if (weight <= 0) continue;
		const share = (srpe * weight) / total;
		const profile =
			profileOverride?.(set.exerciseId) ?? strengthProfileFor(set.region, set.loadingType);
		out = addRegionLoads(out, apply(profile, share));
	}
	return out;
}
