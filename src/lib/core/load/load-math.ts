// Training-load math: how raw sessions become Fitness (CTL), Fatigue (ATL),
// Form (TSB) and ACWR, plus the status classifiers built on them.
//
// Ported from the Flutter app's `load_math.dart`, and checked against it by the
// golden tests. Pure and deterministic: nothing here reads a clock or a time
// zone. Days arrive as `Day` numbers (see ../days.ts); the caller decides which
// calendar they are in.
//
// Conventions (frozen — see LoadConstants):
//   * sRPE = durationMin * rpe.
//   * CTL/ATL are EWMAs seeded at 0 using TrainingPeaks-classic 1/N.
//   * TSB ("Form") uses YESTERDAY's CTL/ATL, so today's session does not
//     instantly tank Form.
//   * Rest days are zero-filled, which EWMA and ACWR both require.

import type { Day } from '../days.ts';
import { weekdayOf } from '../days.ts';
import type { IntensityZone, Sport, ZoneModel } from '../enums.ts';
import { LoadConstants } from './constants.ts';
import {
	REGIONS,
	ZERO_REGION_LOAD,
	addRegionLoads,
	atlAlphaFor,
	decompose,
	forSport,
	regionValue,
	regionsReachableBy,
	type Region,
	type RegionLoad
} from './modality-regions.ts';

/** One day's total training load. `load` is 0 on a rest day. */
export interface DailyLoadPoint {
	day: Day;
	load: number;
}

/** A day on the timeline with its derived metrics. */
export interface LoadMetricsPoint {
	day: Day;
	/** Total sRPE on this day. */
	load: number;
	/** Fitness: chronic load (slow EWMA). */
	ctl: number;
	/** Fatigue: acute load (fast EWMA). */
	atl: number;
	/** Form: `CTL_yesterday - ATL_yesterday`. Positive is fresh. */
	tsb: number;
	/** Acute:chronic workload ratio, or null when chronic load is 0. */
	acwr: number | null;
	/** Whether enough history exists for `acwr` to be trusted. */
	acwrReliable: boolean;
}

/** Total load for one calendar week. */
export interface WeeklyLoad {
	weekStart: Day;
	totalLoad: number;
	totalDurationMin: number;
	/** Days in the week carrying any load. Two sessions on one day count once. */
	activeDays: number;
}

/** Form interpretation band. */
export type FormZone = 'highRisk' | 'optimal' | 'grey' | 'fresh' | 'transition';

/** ACWR interpretation band. */
export type AcwrZone = 'unknown' | 'detraining' | 'sweetSpot' | 'caution' | 'highRisk';

/** A named training state, per discipline or whole-athlete. Never a score. */
export type TrainingStatus =
	| 'noData'
	| 'detraining'
	| 'maintaining'
	| 'productive'
	| 'overreaching'
	| 'strained'
	| 'peaked';

/**
 * How much fatigue one region is carrying. One axis, four points, worst last.
 * A muscle is banded on its dose (see muscle-dose.ts); the systemic bar on the
 * ratio of its recent fatigue to its own 42-day average. There is no "unknown"
 * rung: a muscle nothing has loaded is `fresh`.
 */
export const REGION_FATIGUES = ['fresh', 'light', 'medium', 'high'] as const;
export type RegionFatigue = (typeof REGION_FATIGUES)[number];

/**
 * How often a region was trained in the last week. A description of what
 * happened, not a judgement about fatigue.
 */
export type RegionVolume = 'untouched' | 'none' | 'light' | 'moderate' | 'heavy';

/** Rounds half away from zero, as Dart's `num.round()` does. */
export function roundHalfAwayFromZero(x: number): number {
	return x < 0 ? -Math.round(-x) : Math.round(x);
}

function clamp(x: number, lo: number, hi: number): number {
	return x < lo ? lo : x > hi ? hi : x;
}

/** Session RPE load: how hard (1–10) times how long (minutes). */
export function sessionLoad(durationMin: number, rpe: number): number {
	return durationMin * rpe;
}

/**
 * Expands sparse daily loads into a continuous day-by-day series with rest
 * days filled as 0. Spans `from` (default: earliest point) to `to` (default:
 * latest), inclusive. Points on the same day are summed.
 */
export function zeroFillDaily(
	points: Iterable<DailyLoadPoint>,
	range: { from?: Day | null; to?: Day | null } = {}
): DailyLoadPoint[] {
	const byDay = new Map<Day, number>();
	for (const p of points) {
		byDay.set(p.day, (byDay.get(p.day) ?? 0) + p.load);
	}
	const { from, to } = range;
	// With no points, a window exists only when BOTH bounds are given.
	if (byDay.size === 0 && (from == null || to == null)) return [];

	let first = Infinity;
	let last = -Infinity;
	for (const day of byDay.keys()) {
		if (day < first) first = day;
		if (day > last) last = day;
	}
	const start = from ?? first;
	const end = to ?? last;
	if (end < start) return [];

	const out: DailyLoadPoint[] = [];
	for (let day = start; day <= end; day++) {
		out.push({ day, load: byDay.get(day) ?? 0 });
	}
	return out;
}

export interface SeriesOptions {
	ctlAlpha?: number;
	atlAlpha?: number;
	acuteDays?: number;
	chronicDays?: number;
	initialCtl?: number;
	initialAtl?: number;
}

/**
 * CTL/ATL/TSB/ACWR for a zero-filled, chronological `daily` series.
 *
 * EWMA: `value[i] = value[i-1] + (load[i] - value[i-1]) * alpha`. TSB uses the
 * previous day's CTL/ATL. ACWR is mean(acute window) / mean(chronic window),
 * null when chronic is 0.
 */
export function computeSeries(
	daily: readonly DailyLoadPoint[],
	options: SeriesOptions = {}
): LoadMetricsPoint[] {
	const ctlAlpha = options.ctlAlpha ?? LoadConstants.ctlAlpha;
	const atlAlpha = options.atlAlpha ?? LoadConstants.atlAlpha;
	const acuteDays = options.acuteDays ?? LoadConstants.acwrAcuteDays;
	const chronicDays = options.chronicDays ?? LoadConstants.acwrChronicDays;

	const out: LoadMetricsPoint[] = [];
	let ctlPrev = options.initialCtl ?? 0;
	let atlPrev = options.initialAtl ?? 0;

	for (let i = 0; i < daily.length; i++) {
		const load = daily[i].load;
		const ctl = ctlPrev + (load - ctlPrev) * ctlAlpha;
		const atl = atlPrev + (load - atlPrev) * atlAlpha;
		const tsb = ctlPrev - atlPrev;

		const acute = trailingMean(daily, i, acuteDays);
		const chronic = trailingMean(daily, i, chronicDays);

		out.push({
			day: daily[i].day,
			load,
			ctl,
			atl,
			tsb,
			acwr: chronic === 0 ? null : acute / chronic,
			acwrReliable: i + 1 >= chronicDays
		});

		ctlPrev = ctl;
		atlPrev = atl;
	}
	return out;
}

/** Mean of the trailing `window` days ending at index `end`, over what exists. */
function trailingMean(daily: readonly DailyLoadPoint[], end: number, window: number): number {
	const start = clamp(end - window + 1, 0, end);
	let sum = 0;
	for (let i = start; i <= end; i++) sum += daily[i].load;
	return sum / (end - start + 1);
}

/** The first day of the week containing `day`. `firstDayOfWeek` is an ISO weekday. */
export function startOfWeek(
	day: Day,
	firstDayOfWeek: number = LoadConstants.defaultFirstDayOfWeek
): Day {
	const delta = (weekdayOf(day) - firstDayOfWeek + 7) % 7;
	return day - delta;
}

/** Groups daily loads into per-week totals, ordered by week. */
export function weeklyRollup(
	daily: Iterable<DailyLoadPoint>,
	options: { firstDayOfWeek?: number; durationByDay?: ReadonlyMap<Day, number> } = {}
): WeeklyLoad[] {
	const firstDayOfWeek = options.firstDayOfWeek ?? LoadConstants.defaultFirstDayOfWeek;
	const load = new Map<Day, number>();
	const duration = new Map<Day, number>();
	const count = new Map<Day, number>();

	for (const p of daily) {
		const wk = startOfWeek(p.day, firstDayOfWeek);
		load.set(wk, (load.get(wk) ?? 0) + p.load);
		if (p.load > 0) count.set(wk, (count.get(wk) ?? 0) + 1);
		const dur = options.durationByDay?.get(p.day) ?? 0;
		duration.set(wk, (duration.get(wk) ?? 0) + dur);
	}

	return [...load.keys()]
		.sort((a, b) => a - b)
		.map((wk) => ({
			weekStart: wk,
			totalLoad: load.get(wk)!,
			totalDurationMin: duration.get(wk) ?? 0,
			activeDays: count.get(wk) ?? 0
		}));
}

/** Week-over-week change in load as a percentage, null when last week was zero. */
export function rampRatePercent(previousWeekLoad: number, thisWeekLoad: number): number | null {
	if (previousWeekLoad === 0) return null;
	return ((thisWeekLoad - previousWeekLoad) / previousWeekLoad) * 100;
}

/** Foster monotony: `mean(daily) / stdDev(daily)`. Null when the deviation is 0. */
export function monotony(dailyLoads: readonly number[]): number | null {
	if (dailyLoads.length === 0) return null;
	const mean = dailyLoads.reduce((a, b) => a + b) / dailyLoads.length;
	const variance =
		dailyLoads.map((x) => (x - mean) * (x - mean)).reduce((a, b) => a + b) / dailyLoads.length;
	const sd = Math.sqrt(variance);
	if (sd === 0) return null;
	return mean / sd;
}

/** Foster strain: `weeklyLoad * monotony`. Null when monotony is undefined. */
export function strain(dailyLoads: readonly number[]): number | null {
	const m = monotony(dailyLoads);
	if (m == null) return null;
	return dailyLoads.reduce((a, b) => a + b) * m;
}

// ---- Status classification -------------------------------------------------

/**
 * Normalises a daily check-in to a 0–1 score, higher is better. Inputs are
 * 1–5; soreness is reverse-scored.
 */
export function wellnessScore(entry: {
	sleep: number;
	soreness: number;
	mood: number;
	energy: number;
	motivation: number;
}): number {
	const norm = (v: number) => clamp((v - 1) / 4, 0, 1);
	const parts = [
		norm(entry.sleep),
		norm(6 - entry.soreness),
		norm(entry.mood),
		norm(entry.energy),
		norm(entry.motivation)
	];
	return parts.reduce((a, b) => a + b) / parts.length;
}

/**
 * Maps Form onto its band, judged relative to Fitness (TSB / CTL) so the bands
 * hold across very different weekly loads. A cold start reads as neutral.
 */
export function formZone(tsb: number, ctl: number): FormZone {
	const ratio = ctl > 0 ? tsb / ctl : 0;
	if (ratio < LoadConstants.tsbHighRiskRatio) return 'highRisk';
	if (ratio < LoadConstants.tsbOptimalRatio) return 'optimal';
	if (ratio < LoadConstants.tsbGreyRatio) return 'grey';
	if (ratio < LoadConstants.tsbFreshRatio) return 'fresh';
	return 'transition';
}

/**
 * Form's band with the athlete's usual held at no less than `floorDaily` (the
 * daily load of an ordinary active week; see `ordinaryWeekLoad`).
 *
 * Their own band stands whenever it is not a fatigue band, and whenever their
 * Fitness is at or above the floor. Otherwise the same fatigue is judged
 * against the floor instead, which is always the milder reading. It is never
 * taken past neutral: the floor can say "this is not a strain", it cannot say
 * "you are fresh". `floored` is whether the floor changed the band.
 */
export function flooredFormZone(args: { tsb: number; ctl: number; floorDaily: number }): {
	zone: FormZone;
	floored: boolean;
} {
	const own = formZone(args.tsb, args.ctl);
	if (args.ctl >= args.floorDaily || (own !== 'highRisk' && own !== 'optimal')) {
		return { zone: own, floored: false };
	}
	const fatigue = args.ctl - args.tsb;
	const against = formZone(args.floorDaily - fatigue, args.floorDaily);
	const zone: FormZone = against === 'highRisk' || against === 'optimal' ? against : 'grey';
	return { zone, floored: zone !== own };
}

/**
 * The ramp's band with its chronic side held at no less than `floorDaily`.
 * `acuteDaily` is the mean daily load over the acute window. As with Form, the
 * floor only ever calms a ramp, and never further than steady.
 */
export function flooredAcwrZone(args: {
	acwr: number | null | undefined;
	acuteDaily: number;
	floorDaily: number;
}): { zone: AcwrZone; floored: boolean } {
	const own = acwrZone(args.acwr);
	if (args.acwr == null || args.floorDaily <= 0 || (own !== 'caution' && own !== 'highRisk')) {
		return { zone: own, floored: false };
	}
	const against = acwrZone(Math.min(args.acwr, args.acuteDaily / args.floorDaily));
	const zone: AcwrZone = against === 'detraining' ? 'sweetSpot' : against;
	return { zone, floored: zone !== own };
}

/**
 * The daily load to start Fitness and Fatigue at, from what the athlete said
 * they had been doing before they started logging. Both series start at this
 * value, so Form opens at exactly zero. Null when unanswered.
 */
export function baselineDailyLoad(answers: {
	sessionsPerWeek?: number | null;
	minutesPerSession?: number | null;
	typicalRpe?: number | null;
}): number | null {
	const { sessionsPerWeek, minutesPerSession, typicalRpe } = answers;
	if (sessionsPerWeek == null || minutesPerSession == null || typicalRpe == null) return null;
	if (sessionsPerWeek < 0 || minutesPerSession <= 0 || typicalRpe <= 0) return null;
	return (sessionsPerWeek * minutesPerSession * typicalRpe) / 7;
}

/**
 * The per-region daily load to start each region's curve at: the described
 * baseline split evenly across the declared sports, each share decomposed
 * through that sport's profile. A reachable region no profile names is floored
 * at the smallest seeded value so it does not start at zero.
 *
 * Only the `systemic` entry reaches a surface since the dose model; the rest
 * is computed because it is cheap and pinned by tests.
 */
export function baselineRegionLoad(args: {
	dailyBaseline: number | null | undefined;
	sports: Iterable<Sport>;
}): RegionLoad {
	const sports = [...args.sports];
	const { dailyBaseline } = args;
	if (dailyBaseline == null || dailyBaseline <= 0 || sports.length === 0) {
		return ZERO_REGION_LOAD;
	}
	const share = dailyBaseline / sports.length;
	let total: RegionLoad = ZERO_REGION_LOAD;
	for (const sport of sports) {
		total = addRegionLoads(total, decompose(forSport(sport), share));
	}

	const reachable = regionsReachableBy(sports);
	const seeded: number[] = [];
	for (const r of reachable) {
		const v = total[r] ?? 0;
		if (v > 0) seeded.push(v);
	}
	if (seeded.length === 0) return total;
	const floor = seeded.reduce((a, b) => (a < b ? a : b));
	const out: Partial<Record<Region, number>> = { ...total };
	for (const r of reachable) {
		if ((out[r] ?? 0) <= 0) out[r] = floor;
	}
	return out;
}

/** Default cardio zone for a session from its RPE, when it carries no series. */
export function defaultZone(rpe: number): IntensityZone {
	if (rpe <= LoadConstants.zoneZ1MaxRpe) return 'z1';
	if (rpe <= LoadConstants.zoneZ2MaxRpe) return 'z2';
	if (rpe <= LoadConstants.zoneZ3MaxRpe) return 'z3';
	if (rpe <= LoadConstants.zoneThresholdMaxRpe) return 'threshold';
	return 'severe';
}

/**
 * Age-predicted max heart rate (Fox: 220 − age), or null without a birth year.
 * `currentYear` is explicit so nothing here reads a clock.
 */
export function maxHrForAge(birthYear: number | null | undefined, currentYear: number): number | null {
	if (birthYear == null) return null;
	const age = currentYear - birthYear;
	if (age <= 0 || age > 120) return null;
	return LoadConstants.maxHrIntercept - LoadConstants.maxHrPerYear * age;
}

/** The max HR to estimate with: the athlete's own, else age-predicted, else null. */
export function effectiveMaxHr(args: {
	storedMaxHr?: number | null;
	birthYear?: number | null;
	currentYear: number;
}): number | null {
	return args.storedMaxHr ?? maxHrForAge(args.birthYear, args.currentYear);
}

/** The resting HR to estimate with: what the athlete typed, else what a device measured. */
export function effectiveRestingHr(args: {
	storedRestingHr?: number | null;
	measuredRestingHr?: number | null;
}): number | null {
	return args.storedRestingHr ?? args.measuredRestingHr ?? null;
}

/**
 * Whether a resting/max pair can support an estimate at all. Guards a repair
 * pass across a whole history from running on half-typed input.
 */
export function usableHrAnchors(args: { restingHr?: number | null; maxHr?: number | null }): boolean {
	if (args.restingHr == null && args.maxHr == null) return false;
	const rest = args.restingHr ?? LoadConstants.assumedRestingHr;
	const max = args.maxHr ?? LoadConstants.assumedMaxHr;
	return max > rest;
}

/**
 * A first guess at how hard an imported session felt, from % heart-rate
 * reserve. Always 1..10; falls back to the flat default without a usable
 * heart rate. Callers must mark the session as estimated.
 */
export function estimatedRpe(args: {
	avgHeartRate?: number | null;
	restingHr?: number | null;
	maxHr?: number | null;
}): number {
	const { avgHeartRate } = args;
	if (avgHeartRate == null || avgHeartRate <= 0) return LoadConstants.importedDefaultRpe;
	const rest = args.restingHr ?? LoadConstants.assumedRestingHr;
	const max = args.maxHr ?? LoadConstants.assumedMaxHr;
	if (max <= rest) return LoadConstants.importedDefaultRpe;

	const hrr = (avgHeartRate - rest) / (max - rest);
	const rpe = roundHalfAwayFromZero(
		hrr * LoadConstants.hrrToRpeSlope + LoadConstants.hrrToRpeIntercept
	);
	return clamp(rpe, 1, 10);
}

/**
 * The zone a single heart-rate reading falls in: the textbook five-zone ladder
 * at 60/70/80/90% of reserve (or of max). Deliberately not derived from
 * `estimatedRpe` — the two answer different questions.
 */
export function zoneForHeartRate(
	bpm: number,
	anchors: { restingHr?: number | null; maxHr?: number | null; model?: ZoneModel } = {}
): IntensityZone {
	const rest = anchors.restingHr ?? LoadConstants.assumedRestingHr;
	const max = anchors.maxHr ?? LoadConstants.assumedMaxHr;
	if (max <= rest) return 'z1';

	const fraction =
		(anchors.model ?? 'heartRateReserve') === 'heartRateReserve'
			? (bpm - rest) / (max - rest)
			: bpm / max;
	if (fraction < LoadConstants.zoneHrrZ1Max) return 'z1';
	if (fraction < LoadConstants.zoneHrrZ2Max) return 'z2';
	if (fraction < LoadConstants.zoneHrrZ3Max) return 'z3';
	if (fraction < LoadConstants.zoneHrrZ4Max) return 'threshold';
	return 'severe';
}

/**
 * The bpm band `zone` covers, as `[low, high]` with `high` null for the open
 * top zone. The inverse of `zoneForHeartRate`, and the only supported way to
 * render a boundary. Bands start at the first whole beat at or above their
 * threshold (ceil, not round).
 */
export function zoneBandBpm(
	zone: IntensityZone,
	anchors: { restingHr?: number | null; maxHr?: number | null; model?: ZoneModel } = {}
): [number, number | null] {
	const rest = anchors.restingHr ?? LoadConstants.assumedRestingHr;
	const max = anchors.maxHr ?? LoadConstants.assumedMaxHr;
	const model = anchors.model ?? 'heartRateReserve';
	const reserve = max - rest;
	const at = (f: number) =>
		model === 'heartRateReserve' ? Math.ceil(rest + f * reserve) : Math.ceil(f * max);
	const floor = model === 'heartRateReserve' ? rest : 0;

	switch (zone) {
		case 'z1':
			return [floor, at(LoadConstants.zoneHrrZ1Max) - 1];
		case 'z2':
			return [at(LoadConstants.zoneHrrZ1Max), at(LoadConstants.zoneHrrZ2Max) - 1];
		case 'z3':
			return [at(LoadConstants.zoneHrrZ2Max), at(LoadConstants.zoneHrrZ3Max) - 1];
		case 'threshold':
			return [at(LoadConstants.zoneHrrZ3Max), at(LoadConstants.zoneHrrZ4Max) - 1];
		case 'severe':
			return [at(LoadConstants.zoneHrrZ4Max), null];
	}
}

/** A heart-rate reading at an instant (epoch milliseconds). */
export interface HrSample {
	at: number;
	bpm: number;
}

/**
 * Seconds spent at each distinct heart rate across `[from, to)`, as a map from
 * bpm to seconds. Sample-and-hold: each reading owns the time until the next;
 * the first is extended back to `from` and the last forward to `to`, so the
 * seconds sum to the session's own duration.
 *
 * This, not the zone breakdown, is what a session stores: the histogram is a
 * fact about the workout, while zones are that fact read through anchors that
 * change. Empty for an empty series.
 */
export function hrHistogram(
	samples: readonly HrSample[],
	window: { from: number; to: number }
): Map<number, number> {
	const { from, to } = window;
	const seconds = new Map<number, number>();
	if (samples.length === 0 || !(to > from)) return seconds;

	const sorted = [...samples].sort((a, b) => a.at - b.at);
	for (let i = 0; i < sorted.length; i++) {
		const startsAt = i === 0 ? from : sorted[i].at;
		const endsAt = i === sorted.length - 1 ? to : sorted[i + 1].at;
		const span = Math.trunc((endsAt - startsAt) / 1000);
		if (span <= 0) continue;
		seconds.set(sorted[i].bpm, (seconds.get(sorted[i].bpm) ?? 0) + span);
	}
	return seconds;
}

/** Mean heart rate implied by a histogram, weighted by time, not sample count. */
export function averageFromHistogram(histogram: ReadonlyMap<number, number>): number | null {
	if (histogram.size === 0) return null;
	let beats = 0;
	let seconds = 0;
	for (const [bpm, secs] of histogram) {
		beats += bpm * secs;
		seconds += secs;
	}
	if (seconds <= 0) return null;
	return roundHalfAwayFromZero(beats / seconds);
}

/**
 * Minutes spent in each zone, from a histogram and the athlete's anchors. The
 * rounding remainder against `totalMinutes` goes to the largest zone, so the
 * parts add up to the session.
 */
export function zonesFromHistogram(
	histogram: ReadonlyMap<number, number>,
	args: {
		totalMinutes: number;
		restingHr?: number | null;
		maxHr?: number | null;
		model?: ZoneModel;
	}
): Map<IntensityZone, number> {
	const out = new Map<IntensityZone, number>();
	if (histogram.size === 0) return out;

	const seconds = new Map<IntensityZone, number>();
	for (const [bpm, secs] of histogram) {
		const zone = zoneForHeartRate(bpm, args);
		seconds.set(zone, (seconds.get(zone) ?? 0) + secs);
	}

	let sum = 0;
	for (const [zone, secs] of seconds) {
		const minutes = Math.trunc(secs / 60);
		out.set(zone, minutes);
		sum += minutes;
	}
	const short = args.totalMinutes - sum;
	if (short > 0 && out.size > 0) {
		// First of the largest, in the order zones were first seen.
		let biggest: IntensityZone | null = null;
		let biggestSecs = -Infinity;
		for (const [zone, secs] of seconds) {
			if (secs > biggestSecs) {
				biggest = zone;
				biggestSecs = secs;
			}
		}
		out.set(biggest!, (out.get(biggest!) ?? 0) + short);
	}
	return out;
}

/** Minutes in each zone across `[from, to)`, straight from a heart-rate series. */
export function timeInZone(
	samples: readonly HrSample[],
	args: {
		from: number;
		to: number;
		restingHr?: number | null;
		maxHr?: number | null;
		model?: ZoneModel;
	}
): Map<IntensityZone, number> {
	return zonesFromHistogram(hrHistogram(samples, args), {
		totalMinutes: Math.trunc(Math.trunc((args.to - args.from) / 1000) / 60),
		restingHr: args.restingHr,
		maxHr: args.maxHr,
		model: args.model
	});
}

/** Maps an ACWR value onto its band. Null is `unknown`. */
export function acwrZone(acwr: number | null | undefined): AcwrZone {
	if (acwr == null) return 'unknown';
	if (acwr < LoadConstants.acwrSweetSpotLow) return 'detraining';
	if (acwr <= LoadConstants.acwrSweetSpotHigh) return 'sweetSpot';
	if (acwr <= LoadConstants.acwrHighRisk) return 'caution';
	return 'highRisk';
}

/**
 * Fractional change in fitness over the trailing `days`, or null without
 * enough history or with a zero baseline. 0.05 is +5%.
 */
export function fitnessTrend(
	series: readonly LoadMetricsPoint[],
	days: number = LoadConstants.fitnessTrendDays
): number | null {
	if (series.length < 2) return null;
	const last = series[series.length - 1].ctl;
	const idx = series.length - 1 - days;
	const prev = idx >= 0 ? series[idx].ctl : series[0].ctl;
	if (prev === 0) return null;
	return (last - prev) / prev;
}

/** Classifies a single discipline's state from its metric series. */
export function disciplineStatus(
	series: readonly LoadMetricsPoint[],
	minDays: number = LoadConstants.formReadyDays
): TrainingStatus {
	if (series.length < minDays) return 'noData';
	const trend = fitnessTrend(series);
	if (trend == null) return 'noData';
	// ACWR steers the status only once it is reliable.
	const last = series[series.length - 1];
	const zone = acwrZone(last.acwrReliable ? last.acwr : null);
	const rising = trend > LoadConstants.fitnessTrendThreshold;
	const falling = trend < -LoadConstants.fitnessTrendThreshold;

	if (rising && zone === 'highRisk') return 'overreaching';
	if (rising) return 'productive';
	if (falling || zone === 'detraining') return 'detraining';
	return 'maintaining';
}

/** Classifies whole-athlete readiness from Form, ACWR, wellness and monotony. */
export function systemicReadiness(args: {
	tsb: number;
	ctl: number;
	hasEnoughData: boolean;
	acwr?: number | null;
	wellnessScore?: number | null;
	monotony?: number | null;
	/** Bands already settled (after the ordinary-week floor), used in place of the raw ones. */
	zones?: { form: FormZone; ramp: AcwrZone };
}): TrainingStatus {
	if (!args.hasEnoughData) return 'noData';
	const fz = args.zones?.form ?? formZone(args.tsb, args.ctl);
	const isStrained =
		fz === 'highRisk' ||
		(args.zones?.ramp ?? acwrZone(args.acwr)) === 'highRisk' ||
		(args.wellnessScore != null && args.wellnessScore <= LoadConstants.wellnessStrainedMax) ||
		(args.monotony != null && args.monotony >= LoadConstants.monotonyHigh);
	if (isStrained) return 'strained';
	if (fz === 'fresh' || fz === 'transition') return 'peaked';
	if (fz === 'optimal') return 'productive';
	return 'maintaining';
}

// ---- Interference model: per-region series ---------------------------------

/** A dated per-region sRPE deposit: one session's decomposition. */
export interface DatedRegionLoad {
	day: Day;
	load: RegionLoad;
}

/**
 * CTL/ATL/TSB/ACWR for one region's zero-filled daily load, using that
 * region's ATL decay. CTL stays 1/42.
 */
export function computeRegionSeries(
	daily: readonly DailyLoadPoint[],
	region: Region,
	initialLoad = 0
): LoadMetricsPoint[] {
	return computeSeries(daily, {
		atlAlpha: atlAlphaFor(region),
		initialCtl: initialLoad,
		initialAtl: initialLoad
	});
}

/**
 * One aligned, zero-filled daily load series per region from dated deposits.
 * Every region shares one date range, so indices line up day for day.
 *
 * Because the range is shared, a series' LENGTH says nothing about whether
 * that region was ever trained. Use `regionDepositBounds` for that.
 */
export function regionDailySeries(
	deposits: Iterable<DatedRegionLoad>,
	range: { from?: Day | null; to?: Day | null } = {}
): Record<Region, DailyLoadPoint[]> {
	const list = [...deposits];
	let lo: Day | null = range.from ?? null;
	let hi: Day | null = range.to ?? null;
	for (const d of list) {
		if (range.from == null && (lo == null || d.day < lo)) lo = d.day;
		if (range.to == null && (hi == null || d.day > hi)) hi = d.day;
	}
	const out = {} as Record<Region, DailyLoadPoint[]>;
	for (const region of REGIONS) {
		out[region] = zeroFillDaily(
			list.map((d) => ({ day: d.day, load: regionValue(d.load, region) })),
			{ from: lo, to: hi }
		);
	}
	return out;
}

/** The first and last day a region had a nonzero deposit, or nulls if never. */
export function regionDepositBounds(daily: readonly DailyLoadPoint[]): {
	first: Day | null;
	last: Day | null;
} {
	let first: Day | null = null;
	let last: Day | null = null;
	for (const p of daily) {
		if (p.load <= 0) continue;
		first ??= p.day;
		last = p.day;
	}
	return { first, last };
}

/**
 * Whether a region has enough history of its OWN for the fatigue ratio to mean
 * anything: touched at all, and at least `formReadyDays` since its first
 * deposit. Deliberately does not look at series length.
 */
export function regionHistoryEstablished(args: { firstDeposit: Day | null; today: Day }): boolean {
	if (args.firstDeposit == null) return false;
	return args.today - args.firstDeposit >= LoadConstants.formReadyDays;
}

/** Buckets a region's active days in the window into a volume band. */
export function regionVolume(args: {
	everTouched: boolean;
	sessionDaysInWindow: number;
}): RegionVolume {
	if (!args.everTouched) return 'untouched';
	if (args.sessionDaysInWindow <= 0) return 'none';
	if (args.sessionDaysInWindow === 1) return 'light';
	if (args.sessionDaysInWindow === 2) return 'moderate';
	return 'heavy';
}

/**
 * Days in the trailing `window` (ending at the series end) on which this
 * region received any load. Counts days, not sessions.
 */
export function regionSessionDays(
	daily: readonly DailyLoadPoint[],
	window: number = LoadConstants.volumeWindowDays
): number {
	if (daily.length === 0) return 0;
	const start = daily.length <= window ? 0 : daily.length - window;
	let count = 0;
	for (let i = start; i < daily.length; i++) {
		if (daily[i].load > 0) count++;
	}
	return count;
}

/**
 * Classifies the SYSTEMIC region's fatigue from its Form. Muscles are banded
 * on dose instead (muscle-dose.ts).
 *
 * Not trained recently short-circuits to fresh. A region without established
 * history is capped below `high`, because the ratio is loudest where its
 * denominator is thinnest. Poor wellness then moves the result one rung worse,
 * after the cap: the athlete told us, we did not infer it.
 */
export function regionFatigue(args: {
	tsb: number;
	ctl: number;
	trainedRecently: boolean;
	historyEstablished: boolean;
	wellnessScore?: number | null;
	/** This region's share of an ordinary active week's daily load; omitted, no floor applies. */
	floorDaily?: number;
}): RegionFatigue {
	if (!args.trainedRecently) return 'fresh';
	const zone = args.floorDaily
		? flooredFormZone({ tsb: args.tsb, ctl: args.ctl, floorDaily: args.floorDaily }).zone
		: formZone(args.tsb, args.ctl);
	let base: RegionFatigue;
	switch (zone) {
		case 'highRisk':
			base = 'high';
			break;
		case 'optimal':
			base = 'medium';
			break;
		case 'grey':
			base = 'light';
			break;
		case 'fresh':
		case 'transition':
			base = 'fresh';
			break;
	}
	if (!args.historyEstablished && base === 'high') base = 'medium';
	const poorWellness =
		args.wellnessScore != null && args.wellnessScore <= LoadConstants.wellnessStrainedMax;
	return poorWellness ? worsenFatigue(base) : base;
}

/** One rung more fatigued, clamped at `high`. */
export function worsenFatigue(f: RegionFatigue): RegionFatigue {
	switch (f) {
		case 'fresh':
			return 'light';
		case 'light':
			return 'medium';
		case 'medium':
		case 'high':
			return 'high';
	}
}

/** Days since this region last took any load, or null if it never has. */
export function daysSinceTrained(daily: readonly DailyLoadPoint[], today: Day): number | null {
	const last = regionDepositBounds(daily).last;
	return last == null ? null : today - last;
}

/** Whether a region was loaded within the last `regionFreshAfterDays` days. */
export function trainedRecently(daily: readonly DailyLoadPoint[], today: Day): boolean {
	const days = daysSinceTrained(daily, today);
	return days != null && days < LoadConstants.regionFreshAfterDays;
}

/**
 * Estimated one-rep max from a single set (Brzycki). A single rep returns the
 * weight; so does a rep count high enough to break the formula (~37+).
 */
export function brzycki1rm(weight: number, reps: number): number {
	if (reps <= 1) return weight;
	const denom = LoadConstants.brzyckiIntercept - LoadConstants.brzyckiSlope * reps;
	if (denom <= 0) return weight;
	return weight / denom;
}
