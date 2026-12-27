// Ported from the Flutter app's test/core/load/regional_load_test.dart.

import { describe, expect, it } from 'vitest';
import { dayFromYmd, type Day } from '../days.ts';
import { LoadConstants } from './constants.ts';
import {
	REGION_FATIGUES,
	brzycki1rm,
	computeRegionSeries,
	regionDailySeries,
	regionDepositBounds,
	regionFatigue,
	regionHistoryEstablished,
	sessionLoad,
	type DailyLoadPoint,
	type DatedRegionLoad,
	type RegionFatigue
} from './load-math.ts';
import { REGIONS, decompose, type Modality, type RegionLoad } from './modality-regions.ts';

/** Dart's `closeTo(expected, eps)`: a number within `eps` of `expected`. */
function expectCloseTo(actual: number | null | undefined, expected: number, eps: number): void {
	expect(actual).toBeTypeOf('number');
	expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(eps);
}

/** Dart's `.single`: the one element, or a failure. */
function single<T>(list: readonly T[]): T {
	expect(list).toHaveLength(1);
	return list[0];
}

const last = <T>(list: readonly T[]): T => list[list.length - 1];

describe('computeRegionSeries', () => {
	it('uses the region ATL decay: systemic fatigue tracks load faster', () => {
		const daily: DailyLoadPoint[] = Array.from({ length: 60 }, (_, i) => ({
			day: dayFromYmd(2026, 1, 1) + i,
			load: 50
		}));
		const lower = computeRegionSeries(daily, 'quads');
		const systemic = computeRegionSeries(daily, 'systemic');
		// After a short ramp the fast-decaying systemic region sits nearer the
		// steady load than the slow-decaying lower region.
		expect(systemic[10].atl).toBeGreaterThan(lower[10].atl);
		// CTL is identical across regions (same 1/42).
		expectCloseTo(lower[10].ctl, systemic[10].ctl, 1e-9);
	});

	it('every region converges CTL and ATL to a constant load', () => {
		const daily: DailyLoadPoint[] = Array.from({ length: 400 }, (_, i) => ({
			day: dayFromYmd(2026, 1, 1) + i,
			load: 40
		}));
		for (const region of REGIONS) {
			const series = computeRegionSeries(daily, region);
			expectCloseTo(last(series).ctl, 40, 0.5);
			expectCloseTo(last(series).atl, 40, 0.01);
		}
	});

	it('wires each region exact ATL kernel through (single-day spike)', () => {
		// One 70-sRPE day with a 0 seed: day-1 ATL = load * regionAlpha = load/N.
		// Pins the LITERAL windows end-to-end through computeRegionSeries (not
		// just atlAlphaFor), so a mutant that ignored the region arg and fell
		// back to the legacy 1/7 ATL would fail here. Also anchors the systemic
		// region (1/4 -> 17.5) as distinct from legacy whole-athlete ATL (1/7).
		const day: DailyLoadPoint[] = [{ day: dayFromYmd(2026, 1, 1), load: 70 }];
		expectCloseTo(single(computeRegionSeries(day, 'quads')).atl, 70 / 10, 1e-9);
		expectCloseTo(single(computeRegionSeries(day, 'chest')).atl, 70 / 8, 1e-9);
		expectCloseTo(single(computeRegionSeries(day, 'systemic')).atl, 70 / 4, 1e-9);
	});
});

describe('regionDailySeries', () => {
	it('splits deposits into three aligned, zero-filled series', () => {
		const series = regionDailySeries([
			{
				day: dayFromYmd(2026, 6, 1),
				load: { quads: 100, chest: 10, systemic: 50 }
			},
			{
				day: dayFromYmd(2026, 6, 3),
				load: { chest: 200, systemic: 80 }
			}
		]);
		// Jun 1..3 inclusive; all three regions share length and dates.
		for (const region of REGIONS) {
			expect(series[region].length).toBe(3);
			expect(series[region][0].day).toBe(dayFromYmd(2026, 6, 1));
			expect(last(series[region]).day).toBe(dayFromYmd(2026, 6, 3));
		}
		expect(series.quads[0].load).toBe(100);
		expect(series.quads[1].load).toBe(0); // rest day, still aligned
		expect(series.chest[2].load).toBe(200);
		expect(series.systemic[0].load).toBe(50);
	});

	it('respects explicit from/to bounds', () => {
		const series = regionDailySeries(
			[
				{
					day: dayFromYmd(2026, 6, 3),
					load: { quads: 10, chest: 20, systemic: 30 }
				}
			],
			{ from: dayFromYmd(2026, 6, 1), to: dayFromYmd(2026, 6, 5) }
		);
		expect(series.quads.length).toBe(5);
		expect(series.quads[0].day).toBe(dayFromYmd(2026, 6, 1));
		expect(series.chest[2].load).toBe(20); // Jun 3
	});

	it('empty deposits yield empty series', () => {
		const series = regionDailySeries([]);
		for (const region of REGIONS) {
			expect(series[region]).toEqual([]);
		}
	});

	it('empty deposits with only a from bound yield empty series', () => {
		// Cold start: a brand-new athlete asking for "from date X onward" with no
		// logged sessions must return empty, not throw (regression: a one-sided
		// bound used to read days.last off an empty list -> Bad state).
		const series = regionDailySeries([], { from: dayFromYmd(2026, 6, 1) });
		for (const region of REGIONS) {
			expect(series[region]).toEqual([]);
		}
	});
});

describe('regionFatigue', () => {
	const at = (
		tsb: number,
		{ wellness, history = true }: { wellness?: number | null; history?: boolean } = {}
	): RegionFatigue =>
		regionFatigue({
			tsb,
			ctl: 100,
			trainedRecently: true,
			historyEstablished: history,
			wellnessScore: wellness
		});

	it('a muscle not trained lately is fresh, whatever the maths says', () => {
		// The short-circuit that replaced the old "no data" rung. A muscle you
		// have not loaded in a week is fresh; one you have NEVER loaded is fresh
		// too. There is nothing unknown about an untouched muscle.
		expect(
			regionFatigue({
				tsb: -80,
				ctl: 100,
				trainedRecently: false,
				historyEstablished: true
			})
		).toBe('fresh');
	});

	it('maps Form bands onto the fatigue ramp, worst last', () => {
		expect(at(-40)).toBe('high'); // fatigue far above baseline
		expect(at(-20)).toBe('medium'); // the productive build band
		expect(at(0)).toBe('light'); // slight
		expect(at(15)).toBe('fresh'); // recovered past baseline
	});

	it('the ramp is monotonic in Form', () => {
		// The whole point of one axis: more negative Form is never less
		// fatigued. An unordered ramp is what made the old palette unreadable.
		const rank = (f: RegionFatigue) => REGION_FATIGUES.indexOf(f);
		let previous = -1;
		for (const tsb of [-60.0, -40.0, -25.0, -15.0, -5.0, 2.0, 10.0, 30.0]) {
			const r = rank(at(tsb));
			expect(r, `tsb ${tsb} went backwards up the ramp`).toBeLessThanOrEqual(
				previous === -1 ? r : previous
			);
			previous = r;
		}
	});

	it('poor wellness moves one rung worse', () => {
		expect(at(15, { wellness: 0.3 })).toBe('light'); // fresh -> light
		// medium -> high exercises both the rung and the ceiling clamp below.
		expect(at(-20, { wellness: 0.3 })).toBe('high');
	});

	it('good wellness keeps the band; high cannot get worse', () => {
		expect(at(15, { wellness: 0.9 })).toBe('fresh');
		expect(at(-50, { wellness: 0.2 })).toBe('high');
	});
});

describe('brzycki1rm', () => {
	it('a single rep is the lifted weight', () => {
		expect(brzycki1rm(100, 1)).toBe(100);
	});

	it('estimates above the lifted weight for multi-rep sets', () => {
		// 100 x 5 -> 1.0278 - 0.0278*5 = 0.8888 -> ~112.5.
		expectCloseTo(brzycki1rm(100, 5), 112.51, 0.1);
	});

	it('rises with reps at the same weight (more reps = stronger)', () => {
		expect(brzycki1rm(100, 8)).toBeGreaterThan(brzycki1rm(100, 3));
	});

	it('falls back to the weight where the formula breaks down (~37+ reps)', () => {
		expect(brzycki1rm(100, 40)).toBe(100);
	});
});

describe('hand-checked hybrid week (the wedge)', () => {
	it('squats + runs cook the legs while the upper body stays fresher', () => {
		// A runner+lifter week: 2 lift days + 3 cardio days.
		const d = (day: number): Day => dayFromYmd(2026, 3, day);
		const dep = (m: Modality, durationMin: number, rpe: number): RegionLoad =>
			decompose(m, sessionLoad(durationMin, rpe));

		const deposits: DatedRegionLoad[] = [
			// Mon: heavy squats.
			{ day: d(2), load: dep('lowerStrength', 60, 8) },
			// Tue: easy run.
			{ day: d(3), load: dep('run', 40, 4) },
			// Wed: bench day.
			{ day: d(4), load: dep('upperStrength', 50, 7) },
			// Thu: bike (low leg interference).
			{ day: d(5), load: dep('bike', 60, 5) },
			// Fri: tempo run.
			{ day: d(6), load: dep('run', 45, 6) }
		];

		const daily = regionDailySeries(deposits);
		const lower = computeRegionSeries(daily.quads, 'quads');
		const upper = computeRegionSeries(daily.chest, 'chest');

		// Cumulative leg load dwarfs upper — squats plus both runs are leg-heavy.
		const lowerTotal = daily.quads.reduce((s, p) => s + p.load, 0);
		const upperTotal = daily.chest.reduce((s, p) => s + p.load, 0);
		expect(lowerTotal).toBeGreaterThan(upperTotal);

		// By Friday the legs carry more fatigue (ATL) than the upper body — the
		// "why is my run trashed after squats" effect, made measurable.
		expect(last(lower).atl).toBeGreaterThan(last(upper).atl);
	});
});

describe('regionHistoryEstablished (the gate that stops the map shouting)', () => {
	const today = dayFromYmd(2026, 8, 25);
	const pt = (daysAgo: number, load: number): DailyLoadPoint => ({
		day: dayFromYmd(2026, 8, 25 - daysAgo),
		load
	});

	it('a region that was never trained has no bounds and no history', () => {
		const daily: DailyLoadPoint[] = [];
		for (let i = 30; i >= 0; i--) daily.push(pt(i, 0));
		const bounds = regionDepositBounds(daily);
		expect(bounds.first).toBeNull();
		expect(bounds.last).toBeNull();
		expect(regionHistoryEstablished({ firstDeposit: bounds.first, today })).toBe(false);
	});

	it('bounds are the first and last NONZERO day, not the series ends', () => {
		// The reason this gate cannot read series length: regionDailySeries
		// zero-fills every region to one shared date range, so an untouched
		// region's series is exactly as long as a trained one's.
		const daily: DailyLoadPoint[] = [];
		for (let i = 30; i >= 0; i--) daily.push(pt(i, i === 20 || i === 5 ? 100 : 0));
		const bounds = regionDepositBounds(daily);
		expect(bounds.first).toBe(dayFromYmd(2026, 8, 5));
		expect(bounds.last).toBe(dayFromYmd(2026, 8, 20));
	});

	it('a region trained for the first time yesterday is still too new', () => {
		expect(
			regionHistoryEstablished({
				firstDeposit: dayFromYmd(2026, 8, 24),
				today
			})
		).toBe(false);
	});

	it('history is counted from the FIRST deposit, at the whole-athlete bar', () => {
		const ago = (days: number): Day => dayFromYmd(2026, 8, 25 - days);
		expect(
			regionHistoryEstablished({
				firstDeposit: ago(LoadConstants.formReadyDays - 1),
				today
			})
		).toBe(false);
		expect(
			regionHistoryEstablished({
				firstDeposit: ago(LoadConstants.formReadyDays),
				today
			})
		).toBe(true);
	});

	it("a novice's first hard session cannot paint the top band", () => {
		// The whole point. Three weeks in, CTL is near zero for every region, so
		// one honest leg day sends atl/ctl past the high-risk threshold. The
		// ratio cannot tell "you overreached" from "you are new", so it is not
		// allowed to say the strongest thing on the ramp.
		const band = ({ history }: { history: boolean }): RegionFatigue =>
			regionFatigue({
				tsb: -60,
				ctl: 100,
				trainedRecently: true,
				historyEstablished: history
			});
		expect(band({ history: true })).toBe('high');
		expect(band({ history: false })).toBe('medium');
	});

	it('the cap only touches the top band, not the whole ramp', () => {
		// A thin denominator makes the band too LOUD, not wrong in every
		// direction. Nothing below high is second-guessed.
		for (const tsb of [-20.0, 0.0, 15.0]) {
			expect(
				regionFatigue({
					tsb,
					ctl: 100,
					trainedRecently: true,
					historyEstablished: false
				}),
				`tsb ${tsb} should be unaffected by the history gate`
			).toBe(
				regionFatigue({
					tsb,
					ctl: 100,
					trainedRecently: true,
					historyEstablished: true
				})
			);
		}
	});

	it('self-reported wellness still reaches the top band', () => {
		// Wellness is evidence, not arithmetic. A beginner who says they slept
		// five hours and are sore is telling us something the ratio could only
		// guess at, so the cap does not overrule them.
		expect(
			regionFatigue({
				tsb: -60,
				ctl: 100,
				trainedRecently: true,
				historyEstablished: false,
				wellnessScore: 0.2 // 0-1 scale; at or below 0.4 is "strained"
			})
		).toBe('high');
	});
});
