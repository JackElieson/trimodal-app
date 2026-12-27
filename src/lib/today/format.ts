// The words and figures on the Today screen. Pure, so every line can be tested
// without a browser. Labels name a state; none of them tells the athlete what
// to do.

import type { Sport, UnitSystem } from '../core/enums.ts';
import type { AcwrZone, FormZone, RegionFatigue } from '../core/load/load-math.ts';
import type { TodayRecovery, TodayWeek } from '../core/today.ts';

export const BAND_LABELS: Readonly<Record<RegionFatigue, string>> = {
	fresh: 'Fresh',
	light: 'Light',
	medium: 'Medium',
	high: 'High'
};

export const FORM_LABELS: Readonly<Record<FormZone, string>> = {
	highRisk: 'Deep fatigue',
	optimal: 'Optimal · build',
	grey: 'Neutral',
	fresh: 'Fresh',
	transition: 'Tapered'
};

/** The last 7 days of load against the last 28. `unknown` has no label: there is no band to name. */
export const RAMP_LABELS: Readonly<Record<AcwrZone, string | null>> = {
	unknown: null,
	detraining: 'Easing off',
	sweetSpot: 'Sweet spot',
	caution: 'Ramping fast',
	highRisk: 'Spiking'
};

export const SPORT_LABELS: Readonly<Record<Sport, string>> = {
	swim: 'Swim',
	bike: 'Bike',
	run: 'Run',
	strength: 'Lift',
	row: 'Row',
	ruck: 'Ruck',
	other: 'Other'
};

/** "7h12", "45 min". */
export function durationText(minutes: number): string {
	const m = Math.max(0, Math.round(minutes));
	if (m < 60) return `${m} min`;
	return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
}

const METERS_PER_MILE = 1609.344;
const METERS_PER_YARD = 0.9144;

/** A distance in the athlete's units: "24.1 km", "15.0 mi"; a swim in metres or yards. */
export function distanceText(meters: number, units: UnitSystem, sport: Sport): string {
	if (sport === 'swim') {
		const value = units === 'metric' ? meters : meters / METERS_PER_YARD;
		return `${Math.round(value).toLocaleString('en-US')} ${units === 'metric' ? 'm' : 'yd'}`;
	}
	const value = units === 'metric' ? meters / 1000 : meters / METERS_PER_MILE;
	return `${value.toFixed(1)} ${units === 'metric' ? 'km' : 'mi'}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Run 24.1 km", "Lift 3 sessions", ... and the week's total time last. Empty when nothing was done. */
export function weekParts(week: TodayWeek, units: UnitSystem): string[] {
	const parts = week.sports.map((s) =>
		s.meters > 0
			? `${SPORT_LABELS[s.sport]} ${distanceText(s.meters, units, s.sport)}`
			: `${SPORT_LABELS[s.sport]} ${plural(s.sessions, 'session', 'sessions')}`
	);
	if (week.lift.sessions > 0) parts.push(`Lift ${plural(week.lift.sessions, 'session', 'sessions')}`);
	if (parts.length > 0) parts.push(durationText(week.minutes));
	return parts;
}

/** "Sleep 7h12", "HRV 48 ms, balanced", "Resting HR 51 (usual 53)": only what was measured. */
export function recoveryParts(recovery: TodayRecovery): string[] {
	const parts: string[] = [];
	if (recovery.sleepSeconds !== null) {
		const score = recovery.sleepScore !== null ? `, score ${recovery.sleepScore}` : '';
		parts.push(`Sleep ${durationText(recovery.sleepSeconds / 60)}${score}`);
	}
	if (recovery.hrv !== null) {
		parts.push(`HRV ${recovery.hrv} ms${recovery.hrvStatus ? `, ${recovery.hrvStatus}` : ''}`);
	}
	if (recovery.restingHr !== null) {
		const usual = recovery.restingHrUsual !== null ? ` (usual ${recovery.restingHrUsual})` : '';
		parts.push(`Resting HR ${recovery.restingHr}${usual}`);
	}
	return parts;
}

/**
 * "Form -20, deep fatigue · Last 7 days: spiking". The ramp is left out when
 * there is no band to name. A week held at neutral by the ordinary-week floor
 * says so instead of naming bands that would hide why.
 */
export function loadText(load: { form: number; formBand: FormZone; ramp: AcwrZone; ordinary?: boolean }): string {
	const number = `Form ${load.form > 0 ? '+' : ''}${load.form}`;
	// Short, because the aerobic line above it says the same thing in full.
	if (load.ordinary) return `${number}, above your usual but within an ordinary week`;
	const form = `${number}, ${FORM_LABELS[load.formBand].toLowerCase()}`;
	const ramp = RAMP_LABELS[load.ramp];
	return ramp ? `${form} · Last 7 days: ${ramp.toLowerCase()}` : form;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Thu 26 Nov" for a `YYYY-MM-DD` day. */
export function dayText(iso: string): string {
	const [y, m, d] = iso.split('-').map(Number);
	const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	return `${WEEKDAYS[weekday]} ${d} ${MONTHS[m - 1]}`;
}

/** Slower than this on foot (about 55 minutes a kilometre), a distance says nothing about speed. */
const NOT_A_PACE_MPS = 0.3;

/**
 * How fast a session went, in the form that sport is talked about: a pace per
 * kilometre or mile on foot, per 100 in the water, a speed on the bike. Null
 * without a distance.
 */
export function paceText(meters: number | null, minutes: number, units: UnitSystem, sport: Sport): string | null {
	if (meters === null || meters <= 0 || minutes <= 0) return null;
	// On foot, under about a kilometre an hour is not a pace: it is a watch that
	// counted a few steps while the athlete did something else.
	if (sport !== 'bike' && sport !== 'swim' && meters / (minutes * 60) < NOT_A_PACE_MPS) return null;
	const metric = units === 'metric';
	if (sport === 'bike') {
		const perHour = (metric ? meters / 1000 : meters / METERS_PER_MILE) / (minutes / 60);
		return `${perHour.toFixed(1)} ${metric ? 'km/h' : 'mph'}`;
	}
	const span = sport === 'swim' ? (metric ? 100 : 100 * METERS_PER_YARD) : metric ? 1000 : METERS_PER_MILE;
	const seconds = Math.round((minutes * 60) / (meters / span));
	const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	return `${clock} /${sport === 'swim' ? (metric ? '100 m' : '100 yd') : metric ? 'km' : 'mi'}`;
}

/** Where a session came from, in words. */
export const SOURCE_LABELS = {
	manual: 'Logged by hand',
	garmin: 'From Garmin',
	healthkit: 'From Apple Health',
	strava: 'From Strava'
} as const;

/** What a session's effort rests on, in words. */
export const EFFORT_SOURCE_LABELS = {
	athlete: 'Your own rating',
	watch: 'Your own rating, given on the watch',
	heartRate: 'Estimated from heart rate',
	pace: 'Estimated from pace',
	usual: 'Estimated: your usual rating for a lifting session',
	assumed: 'Assumed: there was no heart rate or pace to estimate from'
} as const;

/**
 * What a session's effort rests on, in words. Lifting has its own sentence for
 * an assumed effort: its heart rate was there, and says nothing about how hard
 * it was.
 */
export function effortSourceText(source: keyof typeof EFFORT_SOURCE_LABELS, sport: Sport): string {
	return source === 'assumed' && sport === 'strength'
		? 'Assumed: too few of your lifting sessions are rated to know your usual'
		: EFFORT_SOURCE_LABELS[source];
}

// ---- Charts -----------------------------------------------------------------

/** "23 Nov" for a `YYYY-MM-DD` day. */
export function shortDayText(iso: string): string {
	const [, m, d] = iso.split('-').map(Number);
	return `${d} ${MONTHS[m - 1]}`;
}

/**
 * What goes under each week of a chart: the month's name under the first week
 * that starts in it, nothing under the rest. Twelve dates do not fit across a
 * phone, and a chart's selected week is printed in full beside it anyway.
 */
export function monthAxis(weekStarts: readonly string[]): string[] {
	let shown = '';
	return weekStarts.map((iso, i) => {
		const month = iso.slice(0, 7);
		if (month === shown) return '';
		shown = month;
		// The first column only names its month when the month starts there.
		if (i === 0 && Number(iso.slice(8, 10)) > 7) return '';
		return MONTHS[Number(iso.slice(5, 7)) - 1];
	});
}

const TIME_STEPS = [10, 15, 30, 60, 120, 180, 240, 300, 360, 480, 600, 900, 1200];
const COUNT_STEPS = [1, 2, 5, 10, 20, 50, 100];

/** Zero, a midpoint and a top at round values, the top at or above `max`. */
function ticksFor(max: number, steps: readonly number[], label: (v: number) => string) {
	const step = steps.find((s) => s * 2 >= max) ?? Math.ceil(max / 2);
	return [0, step, step * 2].map((value) => ({ value, label: label(value) }));
}

/** Axis ticks for a chart of minutes: "30 min", "1 h", "2 h". */
export function minuteTicks(maxMinutes: number) {
	return ticksFor(Math.max(1, maxMinutes), TIME_STEPS, (v) =>
		v < 60 ? `${v} min` : v % 60 === 0 ? `${v / 60} h` : `${(v / 60).toFixed(1)} h`
	);
}

/** Axis ticks for a chart of counts. */
export function countTicks(max: number) {
	return ticksFor(Math.max(1, max), COUNT_STEPS, (v) => String(v));
}

/**
 * Two rules for a line chart that hug the readings: whole numbers at or beyond
 * the lowest and highest, a unit apart at least. A VO2 max chart that started
 * at zero would show a flat line whatever happened.
 */
export function rangeTicks(values: readonly number[]) {
	const lo = Math.floor(Math.min(...values));
	const hi = Math.max(lo + 1, Math.ceil(Math.max(...values)));
	return [lo, hi].map((value) => ({ value, label: String(value) }));
}

/** "55%": a share of a whole, or null when the whole is nothing. */
export function shareText(part: number, whole: number): string | null {
	return whole > 0 ? `${Math.round((part / whole) * 100)}%` : null;
}
