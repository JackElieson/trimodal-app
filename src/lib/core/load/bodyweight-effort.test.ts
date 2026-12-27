// Ported from the Flutter app's test/core/load/bodyweight_effort_test.dart.
//
// What a bodyweight set is worth against a loaded one.
//
// The effort proxy scores a bodyweight set at the athlete's own mass, because
// "weight 0" is work whose load the logger cannot see rather than no work. But
// scoring every bodyweight movement at FULL mass is wrong in two directions,
// and a real traced session (2026-08-28) showed how far: one 60-second plank
// scored 2544 kg-reps against 2310 for three working sets of 140 kg back
// squat, taking 19% of the session.

import { describe, expect, it } from 'vitest';
import {
	exerciseAssistedFraction,
	exerciseBodyweightFraction,
	exerciseLibrary,
	exerciseLoadEquivalence,
	exerciseRegionOverride
} from '../data/exercise-library.ts';
import { exerciseLibraryData } from '../data/exercise-library.generated.ts';
import type { LoadingType, SetType } from '../enums.ts';
import { REGIONS, decomposeStrengthSets, regionTotal, regionValue } from './modality-regions.ts';
import type { Region, RegionLoad, SetLoad } from './modality-regions.ts';

/** Dart's `closeTo(expected, eps)`: `|actual - expected| <= eps`. */
function expectCloseTo(actual: number, expected: number, eps: number, reason?: string): void {
	expect(Math.abs(actual - expected), reason).toBeLessThanOrEqual(eps);
}

const bw = 84.8;
const bodyweightIds = new Set(
	exerciseLibrary.filter((e) => e.category === 'bodyweight').map((e) => e.id)
);

function set(
	id: string,
	region: Region,
	opts: {
		reps: number;
		weight?: number;
		loading?: LoadingType;
		type?: SetType;
		rpe?: number | null;
	}
): SetLoad {
	return {
		exerciseId: id,
		region,
		loadingType: opts.loading ?? 'compound',
		setType: opts.type ?? 'working',
		reps: opts.reps,
		weight: opts.weight ?? 0,
		rpe: opts.rpe ?? null
	};
}

function decompose(sets: SetLoad[], { srpe = 600 }: { srpe?: number } = {}): RegionLoad {
	return decomposeStrengthSets(srpe, sets, {
		profileOverride: (id) => exerciseRegionOverride(id),
		bodyweightFractionFor: (id) => exerciseBodyweightFraction(id),
		loadEquivalenceFor: (id) => exerciseLoadEquivalence(id),
		assistedFractionFor: (id) => exerciseAssistedFraction(id),
		isBodyweightFor: (id) => bodyweightIds.has(id),
		bodyweightKg: bw
	});
}

function repeat<T>(n: number, make: () => T): T[] {
	const out: T[] = [];
	for (let i = 0; i < n; i++) out.push(make());
	return out;
}

describe('a plate on the dip belt', () => {
	it('is added to the athlete, not swapped in for them', () => {
		// Same squats, same pull-ups — then 20 kg on the belt. The pull-ups
		// must take MORE of the session, not less: scored as a loaded set they
		// would have counted only the plate and come out lighter than an
		// unweighted pull-up.
		const plain = decompose([
			set('back-squat', 'quads', { reps: 5, weight: 100 }),
			set('pull-up', 'lats', { reps: 8 })
		]);
		const weighted = decompose([
			set('back-squat', 'quads', { reps: 5, weight: 100 }),
			set('pull-up', 'lats', { reps: 8, weight: 20 })
		]);

		expect(regionValue(weighted, 'lats')).toBeGreaterThan(regionValue(plain, 'lats'));
		expect(regionValue(weighted, 'quads')).toBeLessThan(regionValue(plain, 'quads'));
		// The pull-up's effort rose by the plate's share of the athlete; its
		// share of the SESSION rises by less, because the squat is still there.
		expect(regionValue(weighted, 'lats') / regionValue(plain, 'lats')).toBeLessThan(
			(bw + 20) / bw
		);
	});

	it('a machine at zero is still scored as unloaded, not as bodyweight plus nothing', () => {
		// The calf raise is a machine lift the athlete happens to log at zero.
		// Its weight, when typed, IS the load — the added-weight rule is only
		// for lifts that carry the athlete.
		const loaded = decompose([
			set('calf-raise', 'calves', { reps: 10, weight: 40, loading: 'isolation' }),
			set('back-squat', 'quads', { reps: 5, weight: 100 })
		]);
		const unloaded = decompose([
			set('calf-raise', 'calves', { reps: 10, loading: 'isolation' }),
			set('back-squat', 'quads', { reps: 5, weight: 100 })
		]);
		// 40 kg on the machine beats 0.3 of the body: the loaded set takes more.
		expect(regionValue(loaded, 'calves')).toBeGreaterThan(regionValue(unloaded, 'calves'));
	});
});

describe('a hold is not a set of repetitions', () => {
	it('a plank no longer outranks three working sets of heavy squats', () => {
		// Measured by how much the plank STEALS. Shares are normalised, so
		// adding a set can only take load off the others — and the size of what
		// it takes is exactly the claim being tested. Comparing raw region
		// totals would not work: the squat feeds core 0.35 of its own share, so
		// most of core's load is the squat's even when the plank is present.
		const squatOnly = decompose(
			repeat(3, () => set('back-squat', 'quads', { reps: 5, weight: 140 }))
		);
		const withPlank = decompose([
			...repeat(3, () => set('back-squat', 'quads', { reps: 5, weight: 140 })),
			set('plank', 'core', { reps: 60, loading: 'isolation' })
		]);

		const stolen = 1 - regionValue(withPlank, 'quads') / regionValue(squatOnly, 'quads');
		expect(stolen, 'a 60-second plank took 52% of this session before the fix').toBeLessThan(
			0.15
		);
		expect(stolen, 'but it is still real work').toBeGreaterThan(0);
	});

	it('the rep cap alone was not enough', () => {
		// The cap bounds a hold at 30 "reps", but 30 x bodyweight is still an
		// enormous number — which is why the fraction exists as well.
		expect(exerciseBodyweightFraction('plank')).toBeLessThan(0.2);
		expect(exerciseBodyweightFraction('side-plank')).toBeLessThan(0.2);
		expect(exerciseBodyweightFraction('dead-hang')).toBeLessThan(0.2);
	});
});

describe('a push-up is not a pull-up', () => {
	it('hanging outscores pressing for the same reps', () => {
		// A pull-up supports all of bodyweight; a standard push-up about two
		// thirds. Scoring both at 1.0 over-credited pressing by half.
		const pull = decompose([set('pull-up', 'lats', { reps: 10 })]);
		const push = decompose([set('push-up', 'chest', { reps: 10 })]);

		// Each is alone in its session, so each takes the whole sRPE — compare
		// the raw fractions instead.
		expect(exerciseBodyweightFraction('pull-up') ?? 0).toBeGreaterThan(
			exerciseBodyweightFraction('push-up') ?? 1
		);
		expect(regionValue(pull, 'lats')).toBeGreaterThan(0);
		expect(regionValue(push, 'chest')).toBeGreaterThan(0);
	});

	it('in one session, equal reps favour the harder movement', () => {
		const load = decompose([
			set('pull-up', 'lats', { reps: 10 }),
			set('push-up', 'chest', { reps: 10 })
		]);

		expect(regionValue(load, 'lats')).toBeGreaterThan(regionValue(load, 'chest'));
	});
});

describe('what the fraction must not do', () => {
	it("it never loses a session's load", () => {
		// Shares are normalised, so discounting one movement moves load to the
		// others rather than deleting it.
		const all = decompose([set('plank', 'core', { reps: 60, loading: 'isolation' })]);

		expect(regionTotal(all)).toBeGreaterThan(0);
	});

	it('an uncharacterised exercise keeps the old behaviour', () => {
		// A custom exercise nobody has measured scores at full bodyweight, which
		// is what every bodyweight movement did before this existed.
		expect(exerciseBodyweightFraction('some-custom-lift')).toBeUndefined();

		const custom = decompose([
			set('some-custom-lift', 'chest', { reps: 10 }),
			set('back-squat', 'quads', { reps: 10, weight: 100 })
		]);

		expect(regionValue(custom, 'chest')).toBeGreaterThan(0);
	});

	it('loaded sets are untouched by it', () => {
		const barbell = decompose([
			set('back-squat', 'quads', { reps: 5, weight: 140 }),
			set('romanian-deadlift', 'hamstrings', { reps: 8, weight: 100 })
		]);
		const noFraction = decomposeStrengthSets(
			600,
			[
				set('back-squat', 'quads', { reps: 5, weight: 140 }),
				set('romanian-deadlift', 'hamstrings', { reps: 8, weight: 100 })
			],
			{
				profileOverride: (id) => exerciseRegionOverride(id),
				bodyweightKg: bw
			}
		);

		expect(regionValue(barbell, 'quads')).toBe(regionValue(noFraction, 'quads'));
		expect(regionValue(barbell, 'hamstrings')).toBe(regionValue(noFraction, 'hamstrings'));
	});
});

describe('a calf raise is a heel lift, not a rep of the whole body', () => {
	// A real leg session (2026-09-02): three sets of unloaded calf raises
	// (40/28/18), two sets of leg press at 57 kg, a pair of squats and a set
	// of rows, 23 minutes at RPE 8. Counted at full bodyweight the calf raises
	// took 87% of it: calves were deposited 193 and the quads 19, from a
	// session whose loaded work was all leg press and squat.
	const legDay = (): SetLoad[] => [
		set('calf-raise', 'calves', { reps: 40, loading: 'isolation', rpe: 8 }),
		set('calf-raise', 'calves', { reps: 28, loading: 'isolation', rpe: 8 }),
		set('calf-raise', 'calves', { reps: 18, loading: 'isolation', rpe: 8 }),
		set('leg-press', 'quads', { reps: 10, weight: 56.7, rpe: 7 }),
		set('leg-press', 'quads', { reps: 8, weight: 56.7, rpe: 7 }),
		set('back-squat', 'quads', { reps: 2, weight: 45.4 }),
		set('barbell-row', 'upperBack', { reps: 10, weight: 45.4 })
	];

	it('the heel lift is credited at a fraction of the body', () => {
		expect(exerciseBodyweightFraction('calf-raise')).toBeLessThan(0.5);
		expect(exerciseBodyweightFraction('calf-raise')).toBeGreaterThan(0);
	});

	it('the leg press is no longer a footnote to the calf raises', () => {
		const load = decompose(legDay(), { srpe: 184 });
		// Was 0.10 before the fix. Still calf-heavy — 86 of the session's 116
		// reps were calf raises — but the quads now read as trained.
		expect(regionValue(load, 'quads') / regionValue(load, 'calves')).toBeGreaterThan(0.25);
		expect(regionValue(load, 'calves')).toBeGreaterThan(regionValue(load, 'quads'));
	});
});

it('every bodyweight exercise in the library is characterised', () => {
	// An uncharacterised one silently scores at full bodyweight, which is the
	// bug this file exists for. Adding a bodyweight movement should mean
	// deciding what fraction it moves.
	const missing = exerciseLibrary
		.filter((e) => e.category === 'bodyweight' && exerciseBodyweightFraction(e.id) === undefined)
		.map((e) => e.id);

	expect(missing).toEqual([]);
});

describe('a machine kilogram is not a barbell kilogram', () => {
	// Volume-load treats every kilogram as equal. A mechanically-advantaged
	// machine lets an athlete move far more weight for the same effort, so on
	// a real traced leg day the leg press took 36% of the session — the
	// largest single share — purely for being the bigger number.

	it('200 kg of leg press is worth less than 140 kg of squat', () => {
		const load = decompose([
			...repeat(3, () => set('back-squat', 'quads', { reps: 5, weight: 140 })),
			...repeat(2, () => set('leg-press', 'quads', { reps: 10, weight: 200 }))
		]);
		// Both feed quads, so compare through a region only the squat reaches.
		// The squat profile carries lower back; the leg press does not.
		expect(regionValue(load, 'lowerBack')).toBeGreaterThan(0);

		const squatShare = decomposeStrengthSets(
			600,
			[
				...repeat(3, () => set('back-squat', 'quads', { reps: 5, weight: 140 })),
				...repeat(2, () => set('leg-press', 'quads', { reps: 10, weight: 200 }))
			],
			{
				profileOverride: (id) => exerciseRegionOverride(id),
				bodyweightKg: bw
			}
		);
		// Without the factor the leg press stole share from the squat, and the
		// lower back — which only the squat feeds — went short.
		expect(regionValue(load, 'lowerBack')).toBeGreaterThan(regionValue(squatShare, 'lowerBack'));
	});

	it('free weights are untouched', () => {
		expect(exerciseLoadEquivalence('back-squat')).toBeUndefined();
		expect(exerciseLoadEquivalence('romanian-deadlift')).toBeUndefined();
		expect(exerciseLoadEquivalence('bench-press')).toBeUndefined();
	});

	it('isolation machines are left alone, not discounted twice', () => {
		// They have no free-weight analogue to calibrate against, and they are
		// already leaner at the profile level through isolationCostByRegion.
		for (const id of [
			'leg-extension',
			'lying-leg-curl',
			'pec-deck',
			'triceps-pushdown',
			'cable-curl'
		]) {
			expect(exerciseLoadEquivalence(id), id).toBeUndefined();
		}
	});

	it('every factor discounts, none inflates', () => {
		// The claim is that these movements let you move MORE weight for the
		// same effort. A factor above 1 would be asserting the reverse.
		for (const [key, value] of Object.entries(exerciseLibraryData.loadEquivalence)) {
			expect(value, key).toBeGreaterThan(0);
			expect(value, key).toBeLessThan(1);
		}
	});
});

describe('on an assist machine the weight field means the opposite', () => {
	it('assistance subtracts, so more help is less work', () => {
		const light = decompose([set('assisted-pull-up', 'lats', { reps: 8, weight: 20 })]);
		const heavy = decompose([set('assisted-pull-up', 'lats', { reps: 8, weight: 50 })]);
		// Shares are normalised, so a lone set always takes the whole session.
		// The comparison has to be made against a fixed companion set.
		const withRow = (assist: number): RegionLoad =>
			decompose([
				set('assisted-pull-up', 'lats', { reps: 8, weight: assist }),
				...repeat(3, () => set('barbell-row', 'upperBack', { reps: 8, weight: 60 }))
			]);
		expect(
			regionValue(withRow(50), 'lats'),
			'a heavier stack is more assistance, not more load'
		).toBeLessThan(regionValue(withRow(20), 'lats'));
		// Sanity: the lone-set forms really are identical, which is why the
		// companion set is needed at all.
		expectCloseTo(regionValue(light, 'lats'), regionValue(heavy, 'lats'), 0.001);
	});

	it('progressing off the machine reads as progress, not detraining', () => {
		// The failure this prevents: an athlete going 50 kg -> 20 kg of
		// assistance over a block would have shown their lats getting LESS work
		// every week while actually getting stronger.
		const block = (assist: number): RegionLoad =>
			decompose([
				set('assisted-pull-up', 'lats', { reps: 8, weight: assist }),
				set('bench-press', 'chest', { reps: 5, weight: 80 })
			]);
		const week1 = regionValue(block(50), 'lats');
		const week6 = regionValue(block(20), 'lats');
		expect(week6).toBeGreaterThan(week1);
	});

	it('an unassisted rep beats any assisted one', () => {
		const against = (id: string, weight: number): RegionLoad =>
			decompose([
				set(id, 'lats', { reps: 8, weight }),
				set('bench-press', 'chest', { reps: 5, weight: 80 })
			]);
		expect(regionValue(against('assisted-pull-up', 20), 'lats')).toBeLessThan(
			regionValue(against('pull-up', 0), 'lats')
		);
	});

	it('a stack heavier than the athlete still scores something', () => {
		// Nothing stops selecting 120 kg of assistance. Scored literally that is
		// negative effort, which would drop the set out of the split entirely.
		const load = decompose([
			set('assisted-pull-up', 'lats', { reps: 8, weight: 200 }),
			set('bench-press', 'chest', { reps: 5, weight: 80 })
		]);
		expect(regionValue(load, 'lats')).toBeGreaterThan(0);
	});

	it('without the map, assistance would inflate the set', () => {
		// What the old behaviour was: the weight field taken at face value, so
		// the athlete needing the most help posted the biggest set of the day.
		const naive = (assist: number): RegionLoad =>
			decomposeStrengthSets(
				600,
				[
					set('assisted-pull-up', 'lats', { reps: 8, weight: assist }),
					set('bench-press', 'chest', { reps: 5, weight: 80 })
				],
				{
					profileOverride: (id) => exerciseRegionOverride(id),
					bodyweightKg: bw
				}
			);
		expect(regionValue(naive(50), 'lats')).toBeGreaterThan(regionValue(naive(20), 'lats'));
	});
});

describe('how hard a set was moves its share', () => {
	// The split weights each set by volume-load, which counts the work done and
	// says nothing about how close to failure it was. Squats at RPE 9 and curls
	// at RPE 5 of equal kilogram-reps took equal shares of the session's cost.
	const rated = (id: string, region: Region, { rpe }: { rpe?: number | null } = {}): SetLoad => ({
		exerciseId: id,
		region,
		loadingType: 'compound',
		setType: 'working',
		reps: 8,
		weight: 60,
		rpe: rpe ?? null
	});

	it('the harder lift takes more of the session', () => {
		const load = decompose([
			rated('bench-press', 'chest', { rpe: 9 }),
			rated('barbell-row', 'upperBack', { rpe: 5 })
		]);
		const even = decompose([rated('bench-press', 'chest'), rated('barbell-row', 'upperBack')]);
		expect(regionValue(load, 'chest')).toBeGreaterThan(regionValue(even, 'chest'));
		expect(regionValue(load, 'upperBack')).toBeLessThan(regionValue(even, 'upperBack'));
	});

	it('an unrated session splits exactly as it always did', () => {
		// Absent means "no information", never "easy". Anyone who does not use
		// the control must see no change at all — which is the same thing as
		// saying the neutral rating is a no-op.
		const unrated = decompose([rated('bench-press', 'chest'), rated('barbell-row', 'upperBack')]);
		const neutral = decompose([
			rated('bench-press', 'chest', { rpe: 7 }),
			rated('barbell-row', 'upperBack', { rpe: 7 })
		]);
		for (const region of REGIONS) {
			expectCloseTo(regionValue(unrated, region), regionValue(neutral, region), 0.001, region);
		}
	});

	it('one rated lift does not re-weight the unrated ones', () => {
		// A half-tagged session is the common case, and the untagged lifts must
		// not be treated as easy for having said nothing.
		const load = decompose([
			rated('bench-press', 'chest', { rpe: 10 }),
			rated('barbell-row', 'upperBack')
		]);
		const flat = decompose([rated('bench-press', 'chest'), rated('barbell-row', 'upperBack')]);
		expect(regionValue(load, 'upperBack')).toBeLessThan(regionValue(flat, 'upperBack'));
		expect(regionValue(load, 'chest')).toBeGreaterThan(regionValue(flat, 'chest'));
	});

	it('a subjective number cannot outvote the measured one', () => {
		// Volume-load is what was actually moved; RPE only nudges. A maximal
		// single must not outweigh five hard sets of the same lift.
		const load = decompose([
			{
				exerciseId: 'bench-press',
				region: 'chest',
				loadingType: 'compound',
				setType: 'working',
				reps: 1,
				weight: 100,
				rpe: 10
			},
			...repeat(
				5,
				(): SetLoad => ({
					exerciseId: 'barbell-row',
					region: 'upperBack',
					loadingType: 'compound',
					setType: 'working',
					reps: 10,
					weight: 60,
					rpe: 8
				})
			)
		]);
		expect(regionValue(load, 'upperBack')).toBeGreaterThan(regionValue(load, 'chest'));
	});
});
