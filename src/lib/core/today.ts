// What the Today screen says, worked out from what the model already derives
// plus the week's sessions and the device's recent readings. Pure: the same
// inputs give the same screen, and the phone can show the last one it was sent
// with no signal.
//
// Nothing here is a new judgement. The bands and sentences are the forecast's,
// the form and ramp bands are `load-math`'s, and the readings are shown as the
// device reported them. Readings are not yet an input to any band.

import { isoOfDay, type Day } from './days.ts';
import { SPORTS, type Sport } from './enums.ts';
import { LoadConstants } from './load/constants.ts';
import {
	startOfWeek,
	type AcwrZone,
	type FormZone,
	type RegionFatigue
} from './load/load-math.ts';
import type { Region } from './load/modality-regions.ts';
import type { Derived } from './pipeline.ts';

export interface TodayRegion {
	region: Region;
	band: RegionFatigue;
	/** The forecast's sentence for this muscle and band. */
	sentence: string;
	/** Whether this athlete could ever load it; an untracked muscle is drawn bare. */
	tracked: boolean;
}

export interface TodayRecovery {
	/** The newest day any of these readings is from, `YYYY-MM-DD`. */
	day: string;
	/** True when nothing here is from today. */
	stale: boolean;
	sleepSeconds: number | null;
	sleepScore: number | null;
	/** Overnight HRV, in milliseconds. */
	hrv: number | null;
	/** The device's own word for it: `balanced`, `unbalanced`, `low`, `poor`. */
	hrvStatus: string | null;
	hrvBalancedLow: number | null;
	hrvBalancedUpper: number | null;
	restingHr: number | null;
	/** The mean of the four weeks before, when there are enough readings to have one. */
	restingHrUsual: number | null;
}

export interface TodayWeek {
	/** The first day of the athlete's current week, `YYYY-MM-DD`. */
	from: string;
	/** Cardio by sport, only the sports with a session this week, in `SPORTS` order. */
	sports: Array<{ sport: Sport; sessions: number; minutes: number; meters: number }>;
	lift: { sessions: number; sets: number; minutes: number };
	minutes: number;
	/** Mean minutes of the four whole weeks before this one, or null with no training in them. */
	usualMinutes: number | null;
}

export interface TodaySummary {
	/** The athlete's calendar day this was worked out for, `YYYY-MM-DD`. */
	day: string;
	/** Whether anything has been logged at all. Gates the map, not the lines. */
	hasTraining: boolean;
	headline: string;
	/** Every body part, in `REGIONS` order; `systemic` is not one. */
	regions: TodayRegion[];
	systemic: { band: RegionFatigue; sentence: string };
	/** Null until there are enough days of history for Form to mean anything. */
	/**
	 * `ordinary`: the week is above the athlete's recent usual, and reads no worse
	 * than neutral only because it is no more than an ordinary active week.
	 */
	load: { form: number; formBand: FormZone; ramp: AcwrZone; ordinary: boolean } | null;
	daysOfData: number;
	recovery: TodayRecovery | null;
	week: TodayWeek;
	/**
	 * Lifting the watch recorded in the last week that nobody has logged sets for
	 * or rated: each counts at the athlete's usual rating until they do either.
	 */
	unloggedLifts: Array<{ id: string; startMs: number; minutes: number; rpe: number }>;
}

export interface TodayReading {
	day: Day;
	restingHr: number | null;
	hrvLastNight: number | null;
	hrvStatus: string | null;
	hrvBalancedLow: number | null;
	hrvBalancedUpper: number | null;
	sleepSeconds: number | null;
	sleepScore: number | null;
}

export interface TodayInputs {
	derived: Derived;
	/** ISO weekday the athlete's week starts on, Monday = 1. */
	weekStartsOn: number;
	/** Live cardio sessions from at least five weeks back. */
	cardio: ReadonlyArray<{ sport: Sport; day: Day; durationMin: number; distanceMeters: number | null }>;
	/** Live lifting sessions from at least five weeks back, with their live set counts. */
	lifts: ReadonlyArray<{ day: Day; durationMin: number; sets: number }>;
	/** Device readings from at least five weeks back. */
	readings: readonly TodayReading[];
	unloggedLifts: TodaySummary['unloggedLifts'];
}

/** A reading older than this many days is not "this morning's" any more. */
export const READING_FRESH_DAYS = 1;
/** Resting-HR readings needed in the four weeks before for there to be a "usual". */
export const USUAL_MIN_READINGS = 7;
const USUAL_DAYS = 28;

function recovery(readings: readonly TodayReading[], today: Day): TodayRecovery | null {
	const recent = readings
		.filter((r) => r.day <= today && today - r.day <= READING_FRESH_DAYS)
		.sort((a, b) => b.day - a.day);
	// Each fact from the newest day that has it: last night's sleep is filed
	// under today, while today's resting rate may not exist until tonight.
	const newest = <K extends keyof TodayReading>(field: K): TodayReading | undefined =>
		recent.find((r) => r[field] !== null);
	const sleep = newest('sleepSeconds');
	const hrv = newest('hrvLastNight');
	const resting = newest('restingHr');
	const used = [sleep, hrv, resting].filter((r): r is TodayReading => r !== undefined);
	if (used.length === 0) return null;
	const day = Math.max(...used.map((r) => r.day));

	let restingHrUsual: number | null = null;
	if (resting) {
		const before = readings
			.filter((r) => r.day < resting.day && resting.day - r.day <= USUAL_DAYS && r.restingHr !== null)
			.map((r) => r.restingHr as number);
		if (before.length >= USUAL_MIN_READINGS) {
			restingHrUsual = Math.round(before.reduce((a, b) => a + b, 0) / before.length);
		}
	}
	return {
		day: isoOfDay(day),
		stale: day !== today,
		sleepSeconds: sleep?.sleepSeconds ?? null,
		sleepScore: sleep?.sleepScore ?? null,
		hrv: hrv?.hrvLastNight ?? null,
		hrvStatus: hrv?.hrvStatus ?? null,
		hrvBalancedLow: hrv?.hrvBalancedLow ?? null,
		hrvBalancedUpper: hrv?.hrvBalancedUpper ?? null,
		restingHr: resting?.restingHr ?? null,
		restingHrUsual
	};
}

function week(inputs: TodayInputs, today: Day): TodayWeek {
	const from = startOfWeek(today, inputs.weekStartsOn);
	const inWeek = (day: Day) => day >= from && day <= today;
	const cardio = inputs.cardio.filter((s) => inWeek(s.day));
	const lifts = inputs.lifts.filter((s) => inWeek(s.day));

	const sports = SPORTS.flatMap((sport) => {
		const mine = cardio.filter((s) => s.sport === sport);
		if (mine.length === 0) return [];
		return [
			{
				sport,
				sessions: mine.length,
				minutes: mine.reduce((sum, s) => sum + s.durationMin, 0),
				meters: mine.reduce((sum, s) => sum + (s.distanceMeters ?? 0), 0)
			}
		];
	});
	const lift = {
		sessions: lifts.length,
		sets: lifts.reduce((sum, s) => sum + s.sets, 0),
		minutes: lifts.reduce((sum, s) => sum + s.durationMin, 0)
	};

	const before = [...inputs.cardio, ...inputs.lifts].filter((s) => s.day < from && from - s.day <= USUAL_DAYS);
	const beforeMinutes = before.reduce((sum, s) => sum + s.durationMin, 0);
	return {
		from: isoOfDay(from),
		sports,
		lift,
		minutes: lift.minutes + sports.reduce((sum, s) => sum + s.minutes, 0),
		usualMinutes: beforeMinutes > 0 ? Math.round(beforeMinutes / (USUAL_DAYS / 7)) : null
	};
}

/**
 * What stands in for a band's own sentence when the ordinary-week floor is
 * what set it: both halves are true, and neither alone is.
 */
export const ORDINARY_WEEK_SENTENCE = 'Above your recent usual, but no more than an ordinary active week.';

/** Everything the Today screen shows, as plain data. */
export function buildToday(inputs: TodayInputs): TodaySummary {
	const { derived } = inputs;
	const today = derived.today;
	const forecast = derived.forecast;
	const systemic = forecast.regions.find((r) => r.region === 'systemic')!;
	const latest = derived.loadSeries.at(-1);
	const bands = derived.loadBands;
	const daysOfData = derived.loadSeries.length;

	return {
		day: isoOfDay(today),
		hasTraining: forecast.hasData,
		headline: forecast.headline,
		regions: forecast.regions
			.filter((r) => r.region !== 'systemic')
			.map((r) => ({
				region: r.region,
				band: r.fatigue,
				sentence: r.guidance,
				tracked: forecast.tracked.has(r.region)
			})),
		systemic: {
			band: systemic.fatigue,
			// Held at light by the floor, it is not "about its usual": say what it is.
			sentence:
				derived.systemicFloored && systemic.fatigue === 'light' ? ORDINARY_WEEK_SENTENCE : systemic.guidance
		},
		load:
			latest && bands && daysOfData >= LoadConstants.formReadyDays
				? {
						form: Math.round(latest.tsb),
						formBand: bands.form,
						// A ratio of nothing over something would dress a layoff up as a
						// taper, and too little history is not a band at all.
						ramp: latest.acwr !== 0 ? bands.ramp : 'unknown',
						ordinary:
							(bands.formFloored && bands.form === 'grey') ||
							(bands.rampFloored && bands.ramp === 'sweetSpot')
					}
				: null,
		daysOfData,
		recovery: recovery(inputs.readings, today),
		week: week(inputs, today),
		unloggedLifts: inputs.unloggedLifts
	};
}
