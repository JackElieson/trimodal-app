// Ported from the Flutter app's test/core/load/modality_regions_test.dart.

import { describe, expect, it } from 'vitest';
import { exerciseLibrary, exerciseRegionOverride } from '../data/exercise-library.ts';
import { exerciseLibraryData } from '../data/exercise-library.generated.ts';
import { SET_TYPES, SPORTS } from '../enums.ts';
import type { LoadingType, SetType, Sport } from '../enums.ts';
import { LoadConstants } from './constants.ts';
import {
	MODALITIES,
	REGIONS,
	ZERO_REGION_LOAD,
	addRegionLoads,
	atlAlphaFor,
	breakdownForStrengthSession,
	costTable,
	decompose,
	decomposeStrengthSets,
	effortWeightFor,
	forSport,
	isolationCostByRegion,
	profileFor,
	profileForFocus,
	regionTotal,
	regionValue,
	regionsReachableBy,
	strengthCostByRegion,
	strengthProfileFor
} from './modality-regions.ts';
import type { Region, RegionLoad, RegionProfile, SetLoad } from './modality-regions.ts';

/** Dart's `closeTo(expected, eps)`: `|actual - expected| <= eps`. */
function expectCloseTo(actual: number, expected: number, eps: number, reason?: string): void {
	expect(Math.abs(actual - expected), reason).toBeLessThanOrEqual(eps);
}

const overrides = { profileOverride: (id: string) => exerciseRegionOverride(id) };

describe('RegionProfile', () => {
	it('indexes by region', () => {
		const p: RegionProfile = {
			quads: 1.6,
			chest: 0.3,
			systemic: 0.6
		};
		expect(regionValue(p, 'quads')).toBe(1.6);
		expect(regionValue(p, 'chest')).toBe(0.3);
		expect(regionValue(p, 'systemic')).toBe(0.6);
	});
});

describe('RegionLoad', () => {
	it('zero deposits nothing', () => {
		expect(regionTotal(ZERO_REGION_LOAD)).toBe(0);
		expect(regionValue(ZERO_REGION_LOAD, 'quads')).toBe(0);
	});

	it('indexes and totals across regions', () => {
		const r: RegionLoad = {
			quads: 10,
			chest: 20,
			systemic: 30
		};
		expect(regionValue(r, 'quads')).toBe(10);
		expect(regionValue(r, 'chest')).toBe(20);
		expect(regionValue(r, 'systemic')).toBe(30);
		expect(regionTotal(r)).toBe(60);
	});

	it('adds region-wise', () => {
		const a: RegionLoad = {
			quads: 1,
			chest: 2,
			systemic: 3
		};
		const b: RegionLoad = {
			quads: 10,
			chest: 20,
			systemic: 30
		};
		const sum = addRegionLoads(a, b);
		expect(regionValue(sum, 'quads')).toBe(11);
		expect(regionValue(sum, 'chest')).toBe(22);
		expect(regionValue(sum, 'systemic')).toBe(33);
	});
});

describe('cost table', () => {
	it('covers every modality', () => {
		for (const m of MODALITIES) {
			expect(Object.hasOwn(costTable, m), `missing profile for ${m}`).toBe(true);
		}
	});

	it('every multiplier is non-negative', () => {
		for (const p of Object.values(costTable)) {
			expect(regionValue(p, 'quads')).toBeGreaterThanOrEqual(0);
			expect(regionValue(p, 'chest')).toBeGreaterThanOrEqual(0);
			expect(regionValue(p, 'systemic')).toBeGreaterThanOrEqual(0);
		}
	});

	it('run loads the legs far more than bike (the sellable insight)', () => {
		const run = profileFor('run');
		const bike = profileFor('bike');
		expect(regionValue(run, 'quads')).toBeGreaterThan(regionValue(bike, 'quads'));
	});

	it('strength modalities are dominant in their own region', () => {
		const lower = profileFor('lowerStrength');
		expect(regionValue(lower, 'quads')).toBeGreaterThan(regionValue(lower, 'chest'));
		const upper = profileFor('upperStrength');
		expect(regionValue(upper, 'chest')).toBeGreaterThan(regionValue(upper, 'quads'));
	});
});

describe('decompose', () => {
	it('applies the profile faithfully', () => {
		// Asserted against the table rather than against copied numbers, so a
		// tuned coefficient does not read as a broken decomposition.
		const profile = profileFor('run');
		const r = decompose('run', 100);
		for (const region of REGIONS) {
			expectCloseTo(regionValue(r, region), regionValue(profile, region) * 100, 1e-9, region);
		}
		// Running loads legs and the engine, and nothing above the waist.
		expect(regionValue(r, 'quads')).toBeGreaterThan(0);
		expect(regionValue(r, 'calves')).toBeGreaterThan(0);
		expect(regionValue(r, 'systemic')).toBeGreaterThan(0);
		expect(regionValue(r, 'biceps')).toBe(0);
	});

	it('zero sRPE deposits nothing', () => {
		expect(regionTotal(decompose('run', 0))).toBe(0);
	});

	it('is linear: decompose(a + b) == decompose(a) + decompose(b)', () => {
		const whole = decompose('bike', 300);
		const split = addRegionLoads(decompose('bike', 100), decompose('bike', 200));
		expectCloseTo(regionValue(whole, 'quads'), regionValue(split, 'quads'), 1e-9);
		expectCloseTo(regionValue(whole, 'chest'), regionValue(split, 'chest'), 1e-9);
		expectCloseTo(regionValue(whole, 'systemic'), regionValue(split, 'systemic'), 1e-9);
	});

	it('scales: doubling sRPE doubles every region', () => {
		const base = decompose('swim', 150);
		const twice = decompose('swim', 300);
		expectCloseTo(regionValue(twice, 'quads'), regionValue(base, 'quads') * 2, 1e-9);
		expectCloseTo(regionValue(twice, 'chest'), regionValue(base, 'chest') * 2, 1e-9);
		expectCloseTo(regionValue(twice, 'systemic'), regionValue(base, 'systemic') * 2, 1e-9);
	});
});

describe('forSport', () => {
	it('maps cardio sports to their modality', () => {
		expect(forSport('run')).toBe('run');
		expect(forSport('bike')).toBe('bike');
		expect(forSport('swim')).toBe('swim');
		expect(forSport('row')).toBe('rowErg');
		expect(forSport('ruck')).toBe('ruckHike');
	});

	it('other -> quickLog; strength -> fullStrength', () => {
		expect(forSport('other')).toBe('quickLog');
		expect(forSport('strength')).toBe('fullStrength');
	});

	it('every sport maps to a modality with a cost profile', () => {
		// Guards the next hybrid combination added to [Sport]: a value that
		// falls through to quickLog by accident would silently mis-decompose.
		for (const sport of SPORTS) {
			expect(costTable[forSport(sport)] == null, `${sport} has no region-cost profile`).toBe(
				false
			);
		}
	});

	it('a ruck loads the legs far more than a row (why the tag matters)', () => {
		const ruck = decompose(forSport('ruck'), 300);
		const row = decompose(forSport('row'), 300);
		expect(regionValue(ruck, 'quads')).toBeGreaterThan(regionValue(row, 'quads') * 2);
		// Lats, not chest: rowing is a pull, and the body-part model is honest
		// enough to say a row loads no chest at all.
		expect(regionValue(row, 'lats')).toBeGreaterThan(0);
		expect(regionValue(ruck, 'lats')).toBe(0);
	});
});

describe('strengthProfileFor', () => {
	it('an exercise loads its own region hardest', () => {
		for (const region of REGIONS) {
			if (region === 'systemic') continue;
			const p = strengthProfileFor(region);
			for (const other of Object.keys(p) as Region[]) {
				if (other === region) continue;
				expect(
					regionValue(p, region),
					`${region} should outweigh ${other}`
				).toBeGreaterThan(regionValue(p, other));
			}
		}
	});

	it('every set costs something systemically', () => {
		for (const region of REGIONS) {
			expect(regionValue(strengthProfileFor(region), 'systemic'), region).toBeGreaterThan(0);
		}
	});

	it('an unknown tag falls back rather than throwing', () => {
		// A region this build does not recognise is a sync artefact, not a crash.
		expect(regionValue(strengthProfileFor('systemic'), 'systemic')).toBeGreaterThan(0);
	});
});

describe('atlAlphaFor', () => {
	it('lower recovers slowest, systemic fastest', () => {
		const lower = atlAlphaFor('quads');
		const upper = atlAlphaFor('chest');
		const systemic = atlAlphaFor('systemic');
		// Smaller alpha = slower decay = longer fatigue memory.
		expect(lower).toBeLessThan(upper);
		expect(upper).toBeLessThan(systemic);
		// Pin the LITERAL documented windows (INTERFERENCE_MODEL.md §4) — not a
		// re-derivation from the constant under test — so a retroactive edit to a
		// frozen day-window fails loudly here, exactly as "frozen" intends.
		expectCloseTo(lower, 1 / 10, 1e-12);
		expectCloseTo(upper, 1 / 8, 1e-12);
		expectCloseTo(systemic, 1 / 4, 1e-12);
	});
});

describe('regionsReachableBy', () => {
	it('a pure runner reaches the legs and nothing above the waist', () => {
		const r = regionsReachableBy(new Set<Sport>(['run']));
		expect(r.has('quads')).toBe(true);
		expect(r.has('calves')).toBe(true);
		expect(r.has('systemic')).toBe(true);
		for (const upper of [
			'chest',
			'shoulders',
			'lats',
			'upperBack',
			'biceps',
			'triceps',
			'forearms',
			'core'
		] as const) {
			expect(r.has(upper), upper).toBe(false);
		}
	});

	it('declaring strength reaches everything, forearms included', () => {
		// Not read off Modality.fullStrength: that row is the whole-session
		// fallback for a quick log and does not name forearms, while four
		// library exercises and the whole pull family train them. A set-by-set
		// session routes through strengthCostByRegion, which has every region.
		expect(Object.keys(profileFor('fullStrength'))).not.toContain('forearms');
		expect(regionsReachableBy(new Set<Sport>(['strength']))).toEqual(new Set(REGIONS));
	});

	it('a swimmer+lifter reaches all of it; a swimmer alone does not', () => {
		expect(regionsReachableBy(new Set<Sport>(['swim', 'strength']))).toEqual(new Set(REGIONS));
		const swimOnly = regionsReachableBy(new Set<Sport>(['swim']));
		expect(swimOnly.has('lats')).toBe(true);
		expect(swimOnly.has('quads')).toBe(false);
	});

	it('modalities union rather than intersect', () => {
		const runner = regionsReachableBy(new Set<Sport>(['run']));
		const both = regionsReachableBy(new Set<Sport>(['run', 'swim']));
		for (const region of runner) {
			expect(both.has(region), region).toBe(true);
		}
		expect(both.has('lats')).toBe(true);
	});

	it('the unanswered default reaches the whole body', () => {
		// TrainedModalities.decodeOrAll hands back every Sport when the athlete
		// has never answered, and that must not hide anything.
		expect(regionsReachableBy(new Set(SPORTS))).toEqual(new Set(REGIONS));
	});
});

describe('decomposeStrengthSets', () => {
	it('a single-region session equals a direct decompose', () => {
		// All-quads sets: the per-set shares sum back to the whole session load,
		// so the result is identical to applying that region's profile once.
		const viaSets = decomposeStrengthSets(200, [
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 5,
				weight: 100.0,
				rpe: null
			},
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 3,
				weight: 100.0,
				rpe: null
			}
		]);
		const profile = strengthProfileFor('quads');
		for (const region of REGIONS) {
			expectCloseTo(regionValue(viaSets, region), regionValue(profile, region) * 200, 1e-9, region);
		}
	});

	it('a leg-heavy mixed session lands mostly in the lower region', () => {
		// 500 vs 100 volume-load: most of the 300 sRPE flows through lower.
		const load = decomposeStrengthSets(300, [
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 5,
				weight: 100.0,
				rpe: null
			},
			{
				exerciseId: '',
				region: 'chest',
				loadingType: 'compound',
				setType: 'working',
				reps: 10,
				weight: 10.0,
				rpe: null
			}
		]);
		expect(regionValue(load, 'quads')).toBeGreaterThan(regionValue(load, 'chest'));
	});

	it('a bodyweight set among weighted sets still credits its region', () => {
		// Heavy squats (loaded) + bodyweight pull-ups (weight 0): the pull-ups
		// are weighted by reps, so the upper region gets real credit beyond the
		// lowerStrength cross-talk floor — the regression this guards against.
		const load = decomposeStrengthSets(300, [
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 5,
				weight: 100.0,
				rpe: null
			},
			{
				exerciseId: '',
				region: 'chest',
				loadingType: 'compound',
				setType: 'working',
				reps: 10,
				weight: 0.0,
				rpe: null
			}
		]);
		const crossTalkOnly = regionValue(decompose('lowerStrength', 300), 'chest');
		expect(regionValue(load, 'chest')).toBeGreaterThan(crossTalkOnly);
	});

	it('all-bodyweight (weight 0) splits by reps, crediting each region', () => {
		const load = decomposeStrengthSets(200, [
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 10,
				weight: 0.0,
				rpe: null
			},
			{
				exerciseId: '',
				region: 'chest',
				loadingType: 'compound',
				setType: 'working',
				reps: 10,
				weight: 0.0,
				rpe: null
			}
		]);
		// Equal reps -> equal shares: half the load through each region's
		// strength modality, so both regions get credited.
		expect(regionValue(load, 'quads')).toBeGreaterThan(0);
		expect(regionValue(load, 'chest')).toBeGreaterThan(0);
		const expected =
			(regionTotal(strengthProfileFor('quads')) + regionTotal(strengthProfileFor('chest'))) * 100;
		expectCloseTo(regionTotal(load), expected, 1e-9);
	});

	it('a bodyweight set is scored at bodyweight, not at its rep count', () => {
		// The regression this exists for: five sets of eight pull-ups next to
		// five sets of five 80 kg rows. Scored by reps the pull-ups were worth
		// 40 against 2000 — 2% of a session they were half of, which left the
		// lats deposit reading as almost pure row.
		const rows: SetLoad[] = [];
		for (let i = 0; i < 5; i++) {
			rows.push({
				exerciseId: 'row',
				region: 'upperBack',
				loadingType: 'compound',
				setType: 'working',
				reps: 5,
				weight: 80.0,
				rpe: null
			});
		}
		const pullUps: SetLoad[] = [];
		for (let i = 0; i < 5; i++) {
			pullUps.push({
				exerciseId: 'pull',
				region: 'lats',
				loadingType: 'compound',
				setType: 'working',
				reps: 8,
				weight: 0.0,
				rpe: null
			});
		}
		const load = decomposeStrengthSets(600, [...rows, ...pullUps], { bodyweightKg: 80 });
		// 40 reps x 80 kg = 3200 against 2000 kg-reps of rowing, so the pull-ups
		// are now the larger half of the session — which is what they were.
		const latsFromPullUps = regionValue(strengthProfileFor('lats'), 'lats');
		expect(
			regionValue(load, 'lats'),
			'pull-ups must carry most of the lats deposit, not 6% of it'
		).toBeGreaterThan(600 * 0.5 * latsFromPullUps);
	});

	it('bodyweight scales with the athlete, not with a constant', () => {
		const sets: SetLoad[] = [
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 10,
				weight: 60.0,
				rpe: null
			},
			{
				exerciseId: '',
				region: 'lats',
				loadingType: 'compound',
				setType: 'working',
				reps: 10,
				weight: 0.0,
				rpe: null
			}
		];
		const light = decomposeStrengthSets(400, sets, { bodyweightKg: 55 });
		const heavy = decomposeStrengthSets(400, sets, { bodyweightKg: 110 });
		// Same pull-ups, same squats, twice the mass being hauled up the bar:
		// the pulling half of the session is worth proportionally more.
		expect(regionValue(heavy, 'lats')).toBeGreaterThan(regionValue(light, 'lats'));
		expect(regionValue(heavy, 'quads')).toBeLessThan(regionValue(light, 'quads'));
	});

	it('a bodyweight set stops climbing past the rep cap', () => {
		// A 60-second plank goes in the reps field, because there is nowhere else
		// for it to go. Uncapped it would claim its whole session.
		const withReps = (reps: number): RegionLoad =>
			decomposeStrengthSets(
				300,
				[
					{
						exerciseId: '',
						region: 'core',
						loadingType: 'compound',
						setType: 'working',
						reps,
						weight: 0.0,
						rpe: null
					},
					{
						exerciseId: '',
						region: 'quads',
						loadingType: 'compound',
						setType: 'working',
						reps: 5,
						weight: 100.0,
						rpe: null
					}
				],
				{ bodyweightKg: 80 }
			);
		const capped = withReps(LoadConstants.bodyweightRepCap);
		const absurd = withReps(240);
		expectCloseTo(regionValue(absurd, 'core'), regionValue(capped, 'core'), 1e-9);
		// And the cap is a bodyweight rule only — loaded sets keep scaling.
		const loaded = decomposeStrengthSets(300, [
			{
				exerciseId: '',
				region: 'core',
				loadingType: 'compound',
				setType: 'working',
				reps: 240,
				weight: 20.0,
				rpe: null
			},
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 5,
				weight: 100.0,
				rpe: null
			}
		]);
		expect(regionValue(loaded, 'core')).toBeGreaterThan(regionValue(capped, 'core'));
	});

	it('a missing or nonsense bodyweight falls back to the default', () => {
		const sets: SetLoad[] = [
			{
				exerciseId: '',
				region: 'lats',
				loadingType: 'compound',
				setType: 'working',
				reps: 8,
				weight: 0.0,
				rpe: null
			},
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 5,
				weight: 100.0,
				rpe: null
			}
		];
		const defaulted = decomposeStrengthSets(300, sets);
		// An athlete row with weightKg still null reaches here as 0, and a
		// weightless bodyweight set is the bug this whole change removes.
		const zeroed = decomposeStrengthSets(300, sets, { bodyweightKg: 0 });
		expectCloseTo(regionValue(zeroed, 'lats'), regionValue(defaulted, 'lats'), 1e-9);
		expect(regionValue(zeroed, 'lats')).toBeGreaterThan(0);
	});

	it('a warm-up is worth less than a working set of the same tonnage', () => {
		const set = (type: SetType): SetLoad => ({
			exerciseId: '',
			region: 'quads',
			loadingType: 'compound',
			setType: type,
			reps: 5,
			weight: 100,
			rpe: null
		});
		// Paired against an identical bench set so there is something for the
		// share to move to — alone, any single set takes the whole session.
		const bench: SetLoad = {
			exerciseId: '',
			region: 'chest',
			loadingType: 'compound',
			setType: 'working',
			reps: 5,
			weight: 100.0,
			rpe: null
		};
		const warm = decomposeStrengthSets(400, [set('warmup'), bench]);
		const work = decomposeStrengthSets(400, [set('working'), bench]);
		expect(regionValue(warm, 'quads')).toBeLessThan(regionValue(work, 'quads'));
		expect(regionValue(warm, 'chest')).toBeGreaterThan(regionValue(work, 'chest'));
	});

	it('warming up for one lift no longer credits it for the session', () => {
		// A squat ramp of 20x5, 60x5, 100x3, 140x2 is 980 kg-reps against 900
		// for the working single at 180. Undiscounted, warming up to squat took
		// more of the session than squatting did.
		const squat = (reps: number, weight: number, type: SetType): SetLoad => ({
			exerciseId: 'back-squat',
			region: 'quads',
			loadingType: 'compound',
			setType: type,
			reps,
			weight,
			rpe: null
		});
		const sets: SetLoad[] = [
			squat(5, 20, 'warmup'),
			squat(5, 60, 'warmup'),
			squat(3, 100, 'warmup'),
			squat(2, 140, 'warmup'),
			squat(1, 180, 'working')
		];
		for (let i = 0; i < 4; i++) {
			sets.push({
				exerciseId: 'bench-press',
				region: 'chest',
				loadingType: 'compound',
				setType: 'working',
				reps: 8,
				weight: 80.0,
				rpe: null
			});
		}
		const load = decomposeStrengthSets(500, sets);
		const asIfAllWorking = decomposeStrengthSets(
			500,
			sets.map((s) => ({
				exerciseId: s.exerciseId,
				region: s.region,
				loadingType: s.loadingType,
				setType: 'working' as const,
				reps: s.reps,
				weight: s.weight,
				rpe: null
			}))
		);
		expect(regionValue(load, 'quads')).toBeLessThan(regionValue(asIfAllWorking, 'quads'));
		expect(regionValue(load, 'chest')).toBeGreaterThan(regionValue(asIfAllWorking, 'chest'));
	});

	it('discounting a warm-up cannot lose the session load', () => {
		// Shares are normalised, so this only ever moves load between regions.
		// A session of nothing but warm-ups still deposits all of its sRPE —
		// the sRPE is the currency, and the sets only decide the proportions.
		const warm: SetLoad = {
			exerciseId: '',
			region: 'quads',
			loadingType: 'compound',
			setType: 'warmup',
			reps: 5,
			weight: 60.0,
			rpe: null
		};
		const all = decomposeStrengthSets(300, [warm]);
		const expected = regionTotal(strengthProfileFor('quads')) * 300;
		expectCloseTo(regionTotal(all), expected, 1e-9);
	});

	it('only the warm-up is discounted', () => {
		expect(effortWeightFor('warmup')).toBeLessThan(1);
		for (const type of SET_TYPES) {
			if (type === 'warmup') continue;
			expect(
				effortWeightFor(type),
				`${type} is at or past failure, not below a working set`
			).toBe(1);
		}
	});

	it('no sets deposits nothing', () => {
		expect(regionTotal(decomposeStrengthSets(300, []))).toBe(0);
	});

	it('scales linearly with session sRPE', () => {
		const sets: SetLoad[] = [
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 8,
				weight: 100.0,
				rpe: null
			},
			{
				exerciseId: '',
				region: 'chest',
				loadingType: 'compound',
				setType: 'working',
				reps: 10,
				weight: 40.0,
				rpe: null
			}
		];
		const base = decomposeStrengthSets(200, sets);
		const twice = decomposeStrengthSets(400, sets);
		expectCloseTo(regionTotal(twice), regionTotal(base) * 2, 1e-9);
		expectCloseTo(regionValue(twice, 'quads'), regionValue(base, 'quads') * 2, 1e-9);
	});
});

describe('profileForFocus', () => {
	it('a quick log spreads across the group it named, not one region', () => {
		// "Leg day" does not say which legs, so crediting one region with all of
		// it would invent detail the athlete never gave.
		const lower = profileForFocus('lower');
		expect(regionValue(lower, 'quads')).toBeGreaterThan(0);
		expect(regionValue(lower, 'hamstrings')).toBeGreaterThan(0);
		expect(regionValue(lower, 'glutes')).toBeGreaterThan(0);
		expect(regionValue(lower, 'chest')).toBe(0);

		const upper = profileForFocus('upper');
		expect(regionValue(upper, 'chest')).toBeGreaterThan(0);
		expect(regionValue(upper, 'lats')).toBeGreaterThan(0);
		expect(regionValue(upper, 'quads')).toBe(0);

		expect(regionValue(profileForFocus('full'), 'systemic')).toBeGreaterThan(0);
	});
});

describe('breakdownForStrengthSession', () => {
	it('with sets, mirrors decomposeStrengthSets exactly', () => {
		const sets: SetLoad[] = [
			{
				exerciseId: '',
				region: 'quads',
				loadingType: 'compound',
				setType: 'working',
				reps: 5,
				weight: 100.0,
				rpe: null
			},
			{
				exerciseId: '',
				region: 'chest',
				loadingType: 'compound',
				setType: 'working',
				reps: 10,
				weight: 20.0,
				rpe: null
			}
		];
		const viaHelper = breakdownForStrengthSession({
			srpe: 300,
			focus: 'upper', // ignored when sets are present
			sets
		});
		const direct = decomposeStrengthSets(300, sets);
		expectCloseTo(regionValue(viaHelper, 'quads'), regionValue(direct, 'quads'), 1e-12);
		expectCloseTo(regionValue(viaHelper, 'chest'), regionValue(direct, 'chest'), 1e-12);
		expectCloseTo(regionValue(viaHelper, 'systemic'), regionValue(direct, 'systemic'), 1e-12);
	});

	it('sets take priority over the focus tag', () => {
		// A leg-day set list with an upper focus tag: the sets win, so the load
		// lands lower — the tag must not override logged work.
		const load = breakdownForStrengthSession({
			srpe: 300,
			focus: 'upper',
			sets: [
				{
					exerciseId: '',
					region: 'quads',
					loadingType: 'compound',
					setType: 'working',
					reps: 5,
					weight: 100.0,
					rpe: null
				}
			]
		});
		expect(regionValue(load, 'quads')).toBeGreaterThan(regionValue(load, 'chest'));
	});

	it('no sets + lower focus routes through the lower strength profile', () => {
		const load = breakdownForStrengthSession({
			srpe: 200,
			focus: 'lower',
			sets: []
		});
		const profile = profileForFocus('lower');
		for (const region of REGIONS) {
			expectCloseTo(regionValue(load, region), regionValue(profile, region) * 200, 1e-12, region);
		}
	});

	it('no sets + full focus equals the whole-body profile', () => {
		const load = breakdownForStrengthSession({
			srpe: 200,
			focus: 'full',
			sets: []
		});
		const profile = profileForFocus('full');
		for (const region of REGIONS) {
			expectCloseTo(regionValue(load, region), regionValue(profile, region) * 200, 1e-12, region);
		}
	});

	it('no sets + no focus falls back to whole-body, same as full', () => {
		const noFocus = breakdownForStrengthSession({
			srpe: 200,
			focus: null,
			sets: []
		});
		const full = decompose('fullStrength', 200);
		for (const region of REGIONS) {
			expectCloseTo(regionValue(noFocus, region), regionValue(full, region), 1e-12, region);
		}
	});
});

describe('named-exercise profile overrides', () => {
	// These were written in cf9d283 and never wired up: the table existed, the
	// doc comment described it, and nothing read it. Lower back and grip were
	// getting only what their region's generic profile happened to give them.
	it('a named lift overrides its region profile', () => {
		const sets: SetLoad[] = [
			{
				exerciseId: 'deadlift',
				region: 'hamstrings',
				loadingType: 'compound',
				setType: 'working',
				reps: 5,
				weight: 140.0,
				rpe: null
			}
		];
		const generic = decomposeStrengthSets(400, sets);
		const overridden = decomposeStrengthSets(400, sets, overrides);
		expect(
			regionValue(overridden, 'lowerBack'),
			'a deadlift loads the erectors more than a generic hamstring ' +
				'lift does — that is the whole reason the table exists'
		).toBeGreaterThan(regionValue(generic, 'lowerBack'));
		expect(regionValue(overridden, 'forearms')).toBeGreaterThan(0);
	});

	it('every override names regions that exist and carries real load', () => {
		for (const [key, value] of Object.entries(exerciseLibraryData.regionOverrides)) {
			const profile: RegionProfile = value;
			expect(regionTotal(profile), `${key} deposits nothing`).toBeGreaterThan(0);
			// Dart's `touched` cannot contain null by type; here a key that is
			// not a real region is the equivalent defect.
			for (const region of Object.keys(profile)) {
				expect(REGIONS as readonly string[], key).toContain(region);
			}
		}
	});

	it('an unnamed or custom exercise still falls back cleanly', () => {
		const sets: SetLoad[] = [
			{
				exerciseId: 'my-custom-lift',
				region: 'chest',
				loadingType: 'compound',
				setType: 'working',
				reps: 8,
				weight: 40.0,
				rpe: null
			}
		];
		const load = decomposeStrengthSets(300, sets, overrides);
		expect(regionValue(load, 'chest')).toBeGreaterThan(0);
		expect(regionTotal(load)).toBeGreaterThan(0);
	});

	it('an isolation lift collects no synergists it cannot reach', () => {
		// The library has recorded compound-versus-isolation since it was
		// written and the cost model never read it, so every single-joint lift
		// was billed as if it were a compound one. A cable fly exists precisely
		// to take the triceps out of a press.
		const of = (region: Region, type: LoadingType): RegionLoad =>
			decomposeStrengthSets(300, [
				{
					exerciseId: 'unnamed',
					region,
					loadingType: type,
					setType: 'working',
					reps: 10,
					weight: 20,
					rpe: null
				}
			]);
		const fly = of('chest', 'isolation');
		const press = of('chest', 'compound');
		expect(regionValue(press, 'triceps')).toBeGreaterThan(0);
		expect(regionValue(fly, 'triceps'), 'that is what a fly is for').toBe(0);
		expect(regionValue(fly, 'chest')).toBeGreaterThan(0);

		// A lying leg curl does not touch the erectors.
		expect(regionValue(of('hamstrings', 'isolation'), 'lowerBack')).toBe(0);
		expect(regionValue(of('hamstrings', 'compound'), 'lowerBack')).toBeGreaterThan(0);

		// But the real single-joint synergists survive: the grip that holds a
		// curl, and the gastrocnemius that crosses the knee on a leg curl.
		expect(regionValue(of('biceps', 'isolation'), 'forearms')).toBeGreaterThan(0);
		expect(regionValue(of('hamstrings', 'isolation'), 'calves')).toBeGreaterThan(0);
	});

	it('one small muscle to failure is not a central event', () => {
		// Systemic cost separates the two tables as much as the synergists do.
		for (const region of ['chest', 'biceps', 'quads'] as const) {
			expect(
				regionValue(strengthProfileFor(region, 'isolation'), 'systemic'),
				region
			).toBeLessThan(regionValue(strengthProfileFor(region), 'systemic'));
		}
	});

	it('a named override still wins over the isolation table', () => {
		// Precedence has to stay: the slug-keyed profile is the most specific
		// thing we know, whatever the loading type says.
		const load = decomposeStrengthSets(
			300,
			[
				{
					exerciseId: 'barbell-shrug',
					region: 'upperBack',
					loadingType: 'isolation',
					setType: 'working',
					reps: 10,
					weight: 80,
					rpe: null
				}
			],
			overrides
		);
		expect(regionValue(load, 'forearms')).toBeGreaterThan(0);
		expectCloseTo(
			regionValue(load, 'upperBack') / regionValue(load, 'forearms'),
			1.3 / 0.6,
			1e-9,
			"the shrug's own profile, not the generic isolation row"
		);
	});

	it('every isolation row is leaner than the compound row it trims', () => {
		for (const [region, lean] of Object.entries(isolationCostByRegion) as [
			Region,
			RegionProfile
		][]) {
			const full = strengthCostByRegion[region];
			expect(
				Object.keys(lean).length,
				`${region} isolation names more regions than compound`
			).toBeLessThanOrEqual(Object.keys(full).length);
			expect(regionTotal(lean), `${region} isolation costs more than compound`).toBeLessThan(
				regionTotal(full)
			);
			expect(regionValue(lean, region), `${region} mover`).toBeGreaterThan(0);
		}
	});

	it('every override names a lift the library actually has', () => {
		// A slug typo is silent: the lookup misses, the generic region profile
		// answers, and the lift quietly keeps the behaviour the override was
		// written to replace. That is how exerciseRegionOverrides sat dead for
		// weeks — wired to nothing and indistinguishable from working.
		const known = new Set(exerciseLibrary.map((e) => e.id));
		for (const slug of Object.keys(exerciseLibraryData.regionOverrides)) {
			expect(known.has(slug), `${slug} is not in the library`).toBe(true);
		}
	});

	it('the whole-body lifts are no longer one lift wearing 17 names', () => {
		const of = (id: string): RegionLoad =>
			decomposeStrengthSets(
				600,
				[
					{
						exerciseId: id,
						region: 'systemic',
						loadingType: 'compound',
						setType: 'working',
						reps: 3,
						weight: 40.0,
						rpe: null
					}
				],
				overrides
			);
		const jump = of('box-jump');
		const snatch = of('snatch');
		const getUp = of('turkish-get-up');

		// These three were byte-identical, which meant the model believed a box
		// jump loads the lats and a get-up is a hinge.
		expect(regionValue(jump, 'lats'), 'jumping is not a pull').toBe(0);
		expect(regionValue(jump, 'calves'), 'jumping is calves').toBeGreaterThan(0);
		expect(regionValue(snatch, 'forearms'), 'a snatch ends when the grip does').toBeGreaterThan(
			0
		);
		expect(
			regionValue(getUp, 'shoulders'),
			'a get-up is an overhead exercise, not a leg one'
		).toBeGreaterThan(regionValue(getUp, 'quads'));
		expect(
			regionValue(getUp, 'systemic'),
			'a slow get-up is not the metcon a snatch is'
		).toBeLessThan(regionValue(snatch, 'systemic'));
	});

	it('a squat loads the spine and a machine squat does not', () => {
		const of = (id: string): RegionLoad =>
			decomposeStrengthSets(
				600,
				[
					{
						exerciseId: id,
						region: 'quads',
						loadingType: 'compound',
						setType: 'working',
						reps: 5,
						weight: 120.0,
						rpe: null
					}
				],
				overrides
			);
		// Fourteen quad lifts shared one profile with no lowerBack in it, so an
		// athlete who only squatted had erectors that were never worked.
		expect(regionValue(of('back-squat'), 'lowerBack')).toBeGreaterThan(0);
		expect(regionValue(of('front-squat'), 'upperBack')).toBeGreaterThan(0);
		expect(regionValue(of('leg-press'), 'lowerBack'), 'the back is on a pad').toBe(0);
		// A single joint moving a single muscle collects no synergists at all.
		const ext = of('leg-extension');
		expect(regionValue(ext, 'quads')).toBeGreaterThan(0);
		expect(regionValue(ext, 'glutes')).toBe(0);
		expect(regionValue(ext, 'core')).toBe(0);
	});

	it('a unilateral squat is more glute than a bilateral one', () => {
		const glutePer = (id: string): number => {
			const l = decomposeStrengthSets(
				600,
				[
					{
						exerciseId: id,
						region: 'quads',
						loadingType: 'compound',
						setType: 'working',
						reps: 8,
						weight: 40.0,
						rpe: null
					}
				],
				overrides
			);
			return regionValue(l, 'glutes') / regionValue(l, 'quads');
		};
		expect(glutePer('walking-lunge')).toBeGreaterThan(glutePer('back-squat'));
	});

	it('the grip is fed by the pull family, not just by grip work', () => {
		// Nobody logs wrist curls. If forearms only lit up from its own four
		// exercises it would sit empty for every real athlete.
		const fromRow = decomposeStrengthSets(
			400,
			[
				{
					exerciseId: 'barbell-row',
					region: 'upperBack',
					loadingType: 'compound',
					setType: 'working',
					reps: 8,
					weight: 70.0,
					rpe: null
				}
			],
			overrides
		);
		expect(regionValue(fromRow, 'forearms')).toBeGreaterThan(0);
	});
});
