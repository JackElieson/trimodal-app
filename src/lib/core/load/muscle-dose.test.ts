// What colours a muscle: the dose it was actually given, in hard sets.
//
// The numbers here are hand-checked against the cost profiles in the exercise
// library and the run row of the cost table; they are the worked examples in
// docs/INTERFERENCE_MODEL.md §5.1. Retuning a constant is allowed to move
// them — that is what the constants are for — but the RELATIONSHIPS (a leg day
// is not green, two leg days are worse than one, a run lands in the same quads
// as a squat) are the model.
//
// Ported from the Flutter app's `test/core/load/muscle_dose_test.dart`.

import { describe, expect, it } from 'vitest';
import { exerciseRegionOverride } from '../data/exercise-library.ts';
import { dayFromYmd, type Day } from '../days.ts';
import type { LoadingType, SetType } from '../enums.ts';
import { LoadConstants } from './constants.ts';
import {
	brzycki1rm,
	zeroFillDaily,
	type DailyLoadPoint,
	type DatedRegionLoad,
	type RegionFatigue
} from './load-math.ts';
import { decompose, type Region, type RegionProfile } from './modality-regions.ts';
import {
	bandFor,
	dailyDose,
	decay,
	effortFactor,
	halfLifeDays,
	intensityFactor,
	loadDose,
	residual,
	setDose,
	steadyStateFactor,
	usualDailyDose,
	usualResidual,
	withPriorBests,
	type DoseSet,
	type Muscle
} from './muscle-dose.ts';

/** Dart's `closeTo(expected, eps)`: |actual - expected| <= eps. */
function expectClose(actual: number | null | undefined, expected: number, eps: number): void {
	expect(actual).toBeTypeOf('number');
	expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(eps);
}

const day0: Day = dayFromYmd(2026, 9, 1);
const day = (n: number): Day => day0 + n;

function set(args: {
	id: string;
	region: Region;
	day?: Day;
	loadingType?: LoadingType;
	type?: SetType;
	reps?: number;
	weight?: number;
	rpe?: number | null;
	best?: number | null;
}): DoseSet {
	return {
		day: args.day ?? day0,
		exerciseId: args.id,
		region: args.region,
		loadingType: args.loadingType ?? 'compound',
		setType: args.type ?? 'working',
		reps: args.reps ?? 5,
		weight: args.weight ?? 45,
		rpe: args.rpe ?? null,
		priorBestE1rm: args.best ?? null
	};
}

const override = (id: string): RegionProfile | undefined => exerciseRegionOverride(id);

/**
 * A light leg day: 3×5 back squat, 3×5 hip abduction, 3×5 leg
 * press, nothing rated, no history to compare against.
 */
function lightLegDay(on: Day): DoseSet[] {
	const out: DoseSet[] = [];
	for (let i = 0; i < 3; i++) out.push(set({ id: 'back-squat', region: 'quads', day: on }));
	for (let i = 0; i < 3; i++) {
		out.push(
			set({
				id: 'hip-abduction',
				region: 'glutes',
				loadingType: 'isolation',
				day: on
			})
		);
	}
	for (let i = 0; i < 3; i++) {
		out.push(set({ id: 'leg-press', region: 'quads', day: on, weight: 39 }));
	}
	return out;
}

function run(on: Day, args: { minutes: number; rpe: number }): DatedRegionLoad {
	return { day: on, load: decompose('run', args.minutes * args.rpe) };
}

/**
 * Residual dose per region at `now`, from sets and deposits over a window
 * that comfortably covers them.
 */
function residualAt(
	now: Day,
	args: { sets?: Iterable<DoseSet>; deposits?: Iterable<DatedRegionLoad> } = {}
): Record<Muscle, number> {
	const daily = dailyDose({
		sets: args.sets ?? [],
		deposits: args.deposits ?? [],
		from: day0 - 3,
		to: now,
		profileOverride: override
	});
	const out = {} as Record<Muscle, number>;
	for (const [region, series] of Object.entries(daily) as [Muscle, DailyLoadPoint[]][]) {
		out[region] = residual(series, region, { today: now });
	}
	return out;
}

function band(hse: number): RegionFatigue {
	return bandFor({ residualHse: hse, trainedRecently: true });
}

describe('effortFactor', () => {
	it('proximity to failure, anchored at RPE 8', () => {
		const w: SetType = 'working';
		expectClose(effortFactor(10, w), 1.25, 1e-9);
		expectClose(effortFactor(9, w), 1.125, 1e-9);
		expectClose(effortFactor(8, w), 1, 1e-9);
		expectClose(effortFactor(7, w), 0.875, 1e-9);
		expectClose(effortFactor(5, w), 0.625, 1e-9);
	});

	it('an unrated set is exactly one hard set', () => {
		expect(effortFactor(null, 'working')).toBe(1);
		expect(effortFactor(null, 'drop')).toBe(1);
	});

	it('an unrated set to failure was RPE 10', () => {
		expectClose(effortFactor(null, 'failure'), 1.25, 1e-9);
		expectClose(effortFactor(null, 'amrap'), 1.25, 1e-9);
		// A rated one is what it was rated.
		expectClose(effortFactor(8, 'amrap'), 1, 1e-9);
	});

	it('a warm-up is not a hard set, whatever its RPE', () => {
		expect(effortFactor(null, 'warmup')).toBe(0);
		expect(effortFactor(10, 'warmup')).toBe(0);
	});

	it('bounded', () => {
		expect(effortFactor(1, 'working')).toBe(0.5);
		expect(effortFactor(12, 'working')).toBe(1.25);
	});
});

describe('intensityFactor', () => {
	const at = (ratio: number): number =>
		intensityFactor({ weight: 100 * ratio, reps: 1, bestE1rm: 100 });

	it('linear from 60% → 0.8 to 90% → 1.2, and 75% reads exactly 1', () => {
		expectClose(at(0.9), 1.2, 1e-9);
		expectClose(at(0.75), 1, 1e-9);
		expectClose(at(0.6), 0.8, 1e-9);
	});

	it('clamped both ways', () => {
		expectClose(at(1.1), 1.2, 1e-9); // a PR is still one set
		expectClose(at(0.4), 0.8, 1e-9);
	});

	it('uses the set e1RM, not the bar weight', () => {
		// 90 × 5 estimates well above 90.
		const e1rm = brzycki1rm(90, 5);
		expectClose(intensityFactor({ weight: 90, reps: 5, bestE1rm: e1rm / 0.9 }), 1.2, 1e-9);
	});

	it('says nothing when the ratio means nothing', () => {
		expect(intensityFactor({ weight: 80, reps: 5, bestE1rm: null })).toBe(1);
		expect(intensityFactor({ weight: 0, reps: 10, bestE1rm: 100 })).toBe(1);
		expect(intensityFactor({ weight: 40, reps: 13, bestE1rm: 100 })).toBe(1);
	});
});

describe('setDose', () => {
	it('a back squat set credits its muscles by the library profile', () => {
		const dose = setDose(set({ id: 'back-squat', region: 'quads' }), override);
		expectClose(dose.quads, 1, 1e-9);
		expectClose(dose.glutes, 0.5 / 1.4, 1e-9);
		expectClose(dose.lowerBack, 0.4 / 1.4, 1e-9);
		expectClose(dose.hamstrings, 0.25 / 1.4, 1e-9);
		expectClose(dose.core, 0.35 / 1.4, 1e-9);
		expectClose(dose.calves, 0.1 / 1.4, 1e-9);
		expect(Object.hasOwn(dose, 'systemic')).toBe(false);
	});

	it('an isolation lift credits only its muscle', () => {
		const dose = setDose(
			set({
				id: 'hip-abduction',
				region: 'glutes',
				loadingType: 'isolation'
			}),
			override
		);
		expect(dose).toStrictEqual({ glutes: 1.0 });
	});

	it('effort and intensity scale every muscle together', () => {
		const best = brzycki1rm(90, 5) / 0.9;
		const dose = setDose(
			set({
				id: 'back-squat',
				region: 'quads',
				weight: 90,
				rpe: 9,
				best
			}),
			override
		);
		expectClose(dose.quads, 1.125 * 1.2, 1e-9);
		expectClose(dose.glutes, (1.125 * 1.2 * 0.5) / 1.4, 1e-9);
	});

	it('a named override wins over the region row', () => {
		const generic = setDose(set({ id: 'x', region: 'quads' }));
		const named = setDose(set({ id: 'leg-press', region: 'quads' }), override);
		expectClose(named.hamstrings, 0.15 / 1.5, 1e-9);
		expect(named.hamstrings).not.toBe(generic.hamstrings);
	});

	it('a warm-up or an empty set deposits nothing', () => {
		expect(setDose(set({ id: 'back-squat', region: 'quads', type: 'warmup' }))).toStrictEqual(
			{}
		);
		expect(setDose(set({ id: 'back-squat', region: 'quads', reps: 0 }))).toStrictEqual({});
	});
});

describe('loadDose', () => {
	it('an hour at RPE 6 running lands in the legs in hard sets', () => {
		const dose = loadDose(decompose('run', 360));
		expectClose(dose.quads, 4.5, 1e-9);
		expectClose(dose.calves, 4.5, 1e-9);
		expectClose(dose.hamstrings, 3.6, 1e-9);
		expectClose(dose.glutes, 3.15, 1e-9);
		expectClose(dose.lowerBack, 0.45, 1e-9);
		expect(Object.hasOwn(dose, 'systemic')).toBe(false);
	});

	it('linear in sRPE', () => {
		const one = loadDose(decompose('run', 100));
		const two = loadDose(decompose('run', 200));
		expectClose(two.quads, one.quads! * 2, 1e-9);
	});
});

describe('decay', () => {
	it('lower body clears slowest, small muscles fastest', () => {
		expect(halfLifeDays('quads')).toBeGreaterThan(halfLifeDays('chest'));
		expect(halfLifeDays('chest')).toBeGreaterThan(halfLifeDays('biceps'));
	});

	it('today is whole; one half-life is half', () => {
		expect(decay('quads', 0)).toBe(1);
		expectClose(decay('quads', 2), 0.5, 1e-9);
		expectClose(decay('quads', 1), 0.7071, 1e-3);
	});

	it('systemic is not a muscle', () => {
		// Dart throws ArgumentError; the port throws RangeError.
		expect(() => halfLifeDays('systemic')).toThrow(RangeError);
	});
});

describe('residual', () => {
	const only = (daysAgo: number, hse: number, now: Day): DailyLoadPoint[] =>
		zeroFillDaily([{ day: now - daysAgo, load: hse }], { from: now - 20, to: now });

	it("today's session counts in full — it is on today's map", () => {
		expectClose(residual(only(0, 6, day(10)), 'quads', { today: day(10) }), 6, 1e-9);
	});

	it('the window is exactly doseWindowDays', () => {
		const edge = LoadConstants.doseWindowDays - 1;
		expect(residual(only(edge, 6, day(20)), 'quads', { today: day(20) })).toBeGreaterThan(0);
		expect(residual(only(edge + 1, 6, day(20)), 'quads', { today: day(20) })).toBe(0);
	});
});

describe('bandFor', () => {
	it('thresholds', () => {
		expect(band(1.99)).toBe('fresh');
		expect(band(2)).toBe('light');
		expect(band(4.99)).toBe('light');
		expect(band(5)).toBe('medium');
		expect(band(9.99)).toBe('medium');
		expect(band(10)).toBe('high');
	});

	it('untouched for a week is fresh whatever the number says', () => {
		expect(bandFor({ residualHse: 50, trainedRecently: false })).toBe('fresh');
	});

	it('poor wellness is one rung worse, high stays high', () => {
		const tired = (hse: number): RegionFatigue =>
			bandFor({ residualHse: hse, trainedRecently: true, wellnessScore: 0.3 });
		expect(tired(1)).toBe('light');
		expect(tired(3)).toBe('medium');
		expect(tired(7)).toBe('high');
		expect(tired(12)).toBe('high');
		// Ordinary wellness changes nothing.
		expect(bandFor({ residualHse: 3, trainedRecently: true, wellnessScore: 0.8 })).toBe('light');
	});

	it('no novice cap: a big first session is allowed to read high', () => {
		expect(band(10)).toBe('high');
	});
});

describe('the personal bar', () => {
	/**
	 * Everything a muscle's colour is read off, for a history ending at `now`:
	 * what is in it, what it usually carries, and the band that comes out of
	 * the two.
	 */
	function reading(
		region: Muscle,
		args: {
			now: Day;
			from: Day;
			sets?: Iterable<DoseSet>;
			deposits?: Iterable<DatedRegionLoad>;
		}
	): { dose: number; usual: number; band: RegionFatigue } {
		const series = dailyDose({
			sets: args.sets ?? [],
			deposits: args.deposits ?? [],
			from: args.from,
			to: args.now,
			profileOverride: override
		})[region];
		const dose = residual(series, region, { today: args.now });
		const usual = usualDailyDose(series, { today: args.now });
		return {
			dose,
			usual,
			band: bandFor({
				residualHse: dose,
				trainedRecently: true,
				usualHse: usualResidual(region, usual)
			})
		};
	}

	it('steady training accumulates to the steady-state factor', () => {
		// A day's dose repeated forever settles at this multiple of itself, so
		// it is what turns a usual DAY into the usual RESIDUAL to judge against.
		expect(steadyStateFactor('quads')).toBeGreaterThan(steadyStateFactor('chest'));
		expect(steadyStateFactor('chest')).toBeGreaterThan(steadyStateFactor('biceps'));
		const from = day(-60);
		const now = day(0);
		const deposits: DatedRegionLoad[] = [];
		for (let i = -60; i <= 0; i++) deposits.push({ day: day(i), load: { quads: 40 } });
		const daily = dailyDose({ sets: [], deposits, from, to: now }).quads;
		expectClose(residual(daily, 'quads', { today: now }), steadyStateFactor('quads'), 1e-9);
	});

	it('a usual day counts rest days, because they are part of normal', () => {
		const now = day(0);
		const deposits: DatedRegionLoad[] = [];
		for (let i = -41; i <= 0; i += 7) deposits.push({ day: day(i), load: { quads: 40 } });
		const series = dailyDose({ sets: [], deposits, from: day(-41), to: now }).quads;
		// Six sessions of one hard set each, spread over six weeks.
		expectClose(
			usualDailyDose(series, { today: now }),
			6 / LoadConstants.doseHabitualDays,
			1e-9
		);
	});

	it('with no history the floor gives the plain absolute reading', () => {
		// The floor is what an untrained muscle is assumed to tolerate, and it
		// is set so that a muscle with no history bands exactly where the
		// absolute model this replaced drew its lines.
		expect(band(1.99)).toBe('fresh');
		expect(band(2)).toBe('light');
		expect(band(5)).toBe('medium');
		expect(band(10)).toBe('high');
		// A usual smaller than the floor cannot drag the bar below it.
		expect(bandFor({ residualHse: 6, trainedRecently: true, usualHse: 0.5 })).toBe('medium');
	});

	it('the same dose reads differently for a trained muscle', () => {
		// Six sets' worth is a real session for someone who does not train this
		// muscle much, and an ordinary Tuesday for someone who does. The number
		// is identical; only the person differs.
		expect(bandFor({ residualHse: 6, trainedRecently: true })).toBe('medium');
		expect(bandFor({ residualHse: 6, trainedRecently: true, usualHse: 6 })).toBe('light');
	});

	it('an hour of running every day does not read as fatigue forever', () => {
		// The failure the personal bar exists to fix. Against a fixed threshold
		// this settles near fifteen sets' worth in the quads and never moves,
		// so the colour says the same thing every morning and answers nothing.
		const now = day(0);
		const daily: DatedRegionLoad[] = [];
		for (let i = -59; i <= 0; i++) daily.push(run(day(i), { minutes: 60, rpe: 6 }));
		const r = reading('quads', { now, from: day(-59), deposits: daily });
		expect(r.dose).toBeGreaterThan(LoadConstants.doseUsualFloorHse * 2.5);
		expect(
			bandFor({ residualHse: r.dose, trainedRecently: true }),
			'against a fixed bar this runner is permanently red'
		).toBe('high');
		expect(r.band).toBe('light');
	});

	it('and a genuinely long run still stands out for that runner', () => {
		const now = day(0);
		const base: DatedRegionLoad[] = [];
		for (let i = -59; i < 0; i++) base.push(run(day(i), { minutes: 60, rpe: 6 }));
		const long = reading('quads', {
			now,
			from: day(-59),
			deposits: [...base, run(now, { minutes: 150, rpe: 7 })]
		});
		expect(long.band).toBe('medium');
	});

	it('someone who trains every few weeks still gets a real reading', () => {
		// The other end, and why the bar has a floor: this athlete's usual is
		// near zero, so a pure ratio would call every session they ever do the
		// top band, forever.
		const now = day(0);
		const sessions: DoseSet[] = [];
		for (let i = -42; i <= 0; i += 21) sessions.push(...lightLegDay(day(i)));
		const onTheDay = reading('quads', { now, from: day(-59), sets: sessions });
		expect(onTheDay.band).toBe('medium');

		const later = reading('quads', { now: day(4), from: day(-59), sets: sessions });
		expect(later.band).toBe('fresh');
	});

	it('a twice-weekly lifter swings between bands, week in week out', () => {
		// The case the model is best at, and the one that has to keep working:
		// a leg day stands above this athlete's own normal, and two days later
		// it does not.
		const squats = (on: Day): DoseSet[] => {
			const out: DoseSet[] = [];
			for (let i = 0; i < 6; i++) {
				out.push(set({ id: 'back-squat', region: 'quads', day: on, rpe: 8 }));
			}
			return out;
		};
		const history: DoseSet[] = [];
		for (let week = 8; week >= 0; week--) {
			history.push(...squats(day(-week * 7)), ...squats(day(-week * 7 + 3)));
		}
		expect(reading('quads', { now: day(0), from: day(-60), sets: history }).band).toBe('medium');
		expect(reading('quads', { now: day(2), from: day(-60), sets: history }).band).toBe('light');
	});
});

describe('worked examples', () => {
	it("(a) a light leg day is orange today, yellow for two days, then green", () => {
		const today = residualAt(day0, { sets: lightLegDay(day0) });
		expectClose(today.quads, 6, 1e-9);
		expectClose(today.glutes, 4.7714, 1e-3);
		expect(band(today.quads)).toBe('medium');
		expect(band(today.glutes)).toBe('light');

		const d1 = residualAt(day(1), { sets: lightLegDay(day0) });
		expectClose(d1.quads, 4.243, 1e-3);
		expect(band(d1.quads)).toBe('light');

		const d2 = residualAt(day(2), { sets: lightLegDay(day0) });
		expectClose(d2.quads, 3, 1e-9);
		expect(band(d2.quads)).toBe('light');

		const d4 = residualAt(day(4), { sets: lightLegDay(day0) });
		expectClose(d4.quads, 1.5, 1e-9);
		expect(band(d4.quads)).toBe('fresh');
		expect(band(d4.glutes)).toBe('fresh');
	});

	it('(b) heavy 5×5 squats at 90% and RPE 9 are not green for three days', () => {
		const best = brzycki1rm(90, 5) / 0.9;
		const heavy = (on: Day): DoseSet[] => {
			const out: DoseSet[] = [];
			for (let i = 0; i < 5; i++) {
				out.push(
					set({
						id: 'back-squat',
						region: 'quads',
						day: on,
						weight: 90,
						rpe: 9,
						best
					})
				);
			}
			return out;
		};
		const today = residualAt(day0, { sets: heavy(day0) });
		expectClose(today.quads, 6.75, 1e-9);
		expect(band(today.quads)).toBe('medium');
		expect(band(today.glutes)).toBe('light');
		expect(band(residualAt(day(1), { sets: heavy(day0) }).quads)).toBe('light');
		expect(band(residualAt(day(2), { sets: heavy(day0) }).quads)).toBe('light');
		expect(band(residualAt(day(4), { sets: heavy(day0) }).quads)).toBe('fresh');
	});

	it('(c) two leg days back to back accumulate to high', () => {
		const sets = [...lightLegDay(day0), ...lightLegDay(day(1))];
		const second = residualAt(day(1), { sets });
		expectClose(second.quads, 10.243, 1e-3);
		expect(band(second.quads)).toBe('high');
		expect(band(second.glutes)).toBe('medium');
		expect(band(residualAt(day(2), { sets }).quads)).toBe('medium');
		expect(band(residualAt(day(3), { sets }).quads)).toBe('medium');
		expect(band(residualAt(day(4), { sets }).quads)).toBe('light');
	});

	it('(d) three easy runs in a row are light at most, never fatigue', () => {
		const runs: DatedRegionLoad[] = [];
		for (let i = 0; i < 3; i++) runs.push(run(day(i), { minutes: 30, rpe: 3 }));
		const third = residualAt(day(2), { deposits: runs });
		expectClose(third.quads, 2.483, 1e-3);
		expect(band(third.quads)).toBe('light');
		expect(band(third.calves)).toBe('light');
		expect(band(third.hamstrings)).toBe('fresh');
		expect(band(third.glutes)).toBe('fresh');
		const next = residualAt(day(3), { deposits: runs });
		for (const r of ['quads', 'calves', 'hamstrings'] as const) {
			expect(band(next[r]), r).toBe('fresh');
		}
	});

	it('(e) one hour at RPE 6 is a light leg day, never orange on its own', () => {
		const hour = [run(day0, { minutes: 60, rpe: 6 })];
		const today = residualAt(day0, { deposits: hour });
		expectClose(today.quads, 4.5, 1e-9);
		expect(band(today.quads)).toBe('light');
		expect(band(today.hamstrings)).toBe('light');
		expect(band(today.glutes)).toBe('light');
		expect(band(residualAt(day(2), { deposits: hour }).quads)).toBe('light');
		expect(band(residualAt(day(3), { deposits: hour }).quads)).toBe('fresh');
	});

	it('a run and a squat land in the same quads', () => {
		const best = brzycki1rm(90, 5) / 0.9;
		const squats: DoseSet[] = [];
		for (let i = 0; i < 5; i++) {
			squats.push(
				set({
					id: 'back-squat',
					region: 'quads',
					weight: 90,
					rpe: 9,
					best
				})
			);
		}
		// Squats today, an hour's run tomorrow: nearly high.
		const stacked = residualAt(day(1), {
			sets: squats,
			deposits: [run(day(1), { minutes: 60, rpe: 6 })]
		});
		expectClose(stacked.quads, 4.773 + 4.5, 1e-3);
		expect(band(stacked.quads)).toBe('medium');
		// Both on the same day: high.
		const sameDay = residualAt(day0, {
			sets: squats,
			deposits: [run(day0, { minutes: 60, rpe: 6 })]
		});
		expectClose(sameDay.quads, 11.25, 1e-9);
		expect(band(sameDay.quads)).toBe('high');
	});

	it('three walks read fresh with no baseline to hide behind', () => {
		const walks: DatedRegionLoad[] = [95, 130, 27].map((srpe, i) => ({
			day: day(i),
			load: decompose('walk', srpe)
		}));
		const after = residualAt(day(2), { deposits: walks });
		for (const r of ['quads', 'calves', 'glutes'] as const) {
			expect(band(after[r]), r).toBe('fresh');
		}
	});
});

describe('withPriorBests', () => {
	const squat = (on: Day, weight: number, type: SetType = 'working'): DoseSet =>
		set({ id: 'back-squat', region: 'quads', day: on, weight, type });

	it('the first session of a lift has nothing to compare against', () => {
		const out = withPriorBests([squat(day0, 100)]);
		expect(out).toHaveLength(1);
		expect(out[0].priorBestE1rm).toBeNull();
	});

	it('the next day sees the best from before it', () => {
		const out = withPriorBests([squat(day0, 100), squat(day(1), 80)]);
		const later = out.find((s) => s.day === day(1))!;
		expectClose(later.priorBestE1rm, brzycki1rm(100, 5), 1e-9);
	});

	it('sets on the same day do not see each other', () => {
		// Dart puts the second set an hour later on the same date.
		const out = withPriorBests([squat(day0, 100), squat(day0, 80)]);
		for (const best of out.map((s) => s.priorBestE1rm)) expect(best).toBeNull();
	});

	it('the running best keeps the best, not the latest', () => {
		const out = withPriorBests([squat(day0, 100), squat(day(1), 80), squat(day(2), 60)]);
		const last = out.find((s) => s.day === day(2))!;
		expectClose(last.priorBestE1rm, brzycki1rm(100, 5), 1e-9);
	});

	it('warm-ups and over-the-cap sets set no record', () => {
		const out = withPriorBests([
			squat(day0, 100, 'warmup'),
			set({
				id: 'back-squat',
				region: 'quads',
				day: day0,
				weight: 60,
				reps: 20
			}),
			squat(day(1), 80)
		]);
		expect(out.find((s) => s.day === day(1))!.priorBestE1rm).toBeNull();
	});

	it('an excluded lift never gets a best', () => {
		const out = withPriorBests([squat(day0, 100), squat(day(1), 80)], new Set(['back-squat']));
		for (const best of out.map((s) => s.priorBestE1rm)) expect(best).toBeNull();
	});
});
