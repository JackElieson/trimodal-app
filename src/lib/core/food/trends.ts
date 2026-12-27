// What the food log says over time: the last seven days against the targets
// and against the athlete's own usual, runs of days, the weight readings, and
// what gets eaten most.
//
// Ported from Vitto's `insights/util/` (weekly_digest, protein_streak,
// weight_trend, calendar_day_status, food_pattern_aggregator), with its
// thresholds kept. What is not kept is its wording: every result here is a
// plain finding (a kind and its numbers), and the sentence for it is written
// in `lib/food/trends-format.ts`, where it states what the log shows and stops.
//
// A day with food is whole or part-logged (`whole-day.ts`). A part-logged day
// is still a day with food: it counts towards days logged in a row and what
// gets eaten. It is left out of everything that would take its total for a
// day's eating: the averages, the counts against a target, the usual.
//
// Pure. A day is a `YYYY-MM-DD` string, as everywhere in Food; `today` is
// always an argument.

import { dayFromIso, isoOfDay, type Day } from '../days.ts';
import type { DayTotals } from './meal.ts';
import { foodNameKey } from './names.ts';
import { roundWhole } from './nutrients.ts';
import type { WeightDirection } from './plan.ts';

/** Totals for every day that has any food or water. A day with nothing is absent. */
export type DayLog = ReadonlyMap<string, DayTotals>;

/** The numbers a day is judged against. */
export interface Goals {
	calories: number;
	protein: number;
	direction: WeightDirection;
}

/** The days read as part-logged. A day with no food is in neither this nor the whole days. */
export type PartDays = ReadonlySet<string>;
const NO_DAYS: PartDays = new Set();

const back = (day: string, by: number): string => isoOfDay(dayFromIso(day) - by);

/** Whether any food was logged on a day. Water alone is not food. */
export const isLogged = (totals: DayTotals | undefined): totals is DayTotals => totals !== undefined && totals.meals > 0;

// ---- A day against the calorie target ---------------------------------------

/**
 * `met` and `missed` are sides of the calorie target; `logged` is a whole day
 * with no target to judge it by; `part` is a part-logged day, which is not
 * judged at all.
 */
export type CalendarMark = 'met' | 'missed' | 'logged' | 'part';

/** Which side of the calorie target counts as meeting it: under when losing, over when holding or gaining. */
export type CalorieSide = 'atOrUnder' | 'atOrOver';
export const calorieSide = (direction: WeightDirection): CalorieSide => (direction === 'lose' ? 'atOrUnder' : 'atOrOver');

/**
 * A day on the calendar. Null when no food was logged, so a day never reads
 * as "ate nothing". A part-logged day is never set against the target: under
 * it is where a day with a meal missing always lands. Exactly on the target
 * meets it either way.
 */
export function calorieMark(totals: DayTotals | undefined, goals: Goals, part = false): CalendarMark | null {
	if (!isLogged(totals)) return null;
	if (part) return 'part';
	if (goals.calories <= 0) return 'logged';
	const met = calorieSide(goals.direction) === 'atOrUnder' ? totals.kcal <= goals.calories : totals.kcal >= goals.calories;
	return met ? 'met' : 'missed';
}

/** Whether a day reached the protein target. A day with no food, or a target of zero, did not. */
export const proteinMet = (totals: DayTotals | undefined, target: number): boolean =>
	target > 0 && isLogged(totals) && totals.protein >= target;

// ---- The last seven days ------------------------------------------------------

export interface WeekDay {
	day: string;
	logged: boolean;
	/** Food is logged and the day is read as part-logged. */
	part: boolean;
	kcal: number;
	protein: number;
	meals: number;
	mark: CalendarMark | null;
	proteinMet: boolean;
}

export interface Week {
	from: string;
	to: string;
	/** Seven, oldest first, ending today. */
	days: WeekDay[];
	/** Days with any food logged, whole or part. */
	loggedDays: number;
	/** The logged days read as whole: the ones the averages and the counts are over. */
	wholeDays: number;
	/**
	 * Over the whole days. Dividing by seven would report a careful four-day
	 * week as starving, and counting a part-logged day would do the same.
	 * Null on fewer than `MIN_WEEK_DAYS` whole days: too few to stand for a week.
	 */
	avgCalories: number | null;
	avgProtein: number | null;
	/** Whole days on the side of the calorie target that meets it. */
	calorieHits: number;
	/** Whole days at or over the protein target. */
	proteinHits: number;
}

/**
 * Whole days needed in the last seven before they are averaged or compared
 * with anything. Four of seven is where MacroFactor stops estimating too.
 */
export const MIN_WEEK_DAYS = 4;

export function weekOf(today: string, log: DayLog, goals: Goals, part: PartDays = NO_DAYS): Week {
	const days: WeekDay[] = [];
	for (let i = 6; i >= 0; i--) {
		const day = back(today, i);
		const totals = log.get(day);
		const logged = isLogged(totals);
		const isPart = logged && part.has(day);
		days.push({
			day,
			logged,
			part: isPart,
			kcal: logged ? totals.kcal : 0,
			protein: logged ? totals.protein : 0,
			meals: logged ? totals.meals : 0,
			mark: calorieMark(totals, goals, isPart),
			proteinMet: proteinMet(totals, goals.protein)
		});
	}
	const whole = days.filter((d) => d.logged && !d.part);
	const mean = (pick: (d: WeekDay) => number) =>
		whole.length < MIN_WEEK_DAYS ? null : roundWhole(whole.reduce((a, d) => a + pick(d), 0) / whole.length);
	return {
		from: days[0].day,
		to: today,
		days,
		loggedDays: days.filter((d) => d.logged).length,
		wholeDays: whole.length,
		avgCalories: mean((d) => d.kcal),
		avgProtein: mean((d) => d.protein),
		calorieHits: whole.filter((d) => d.mark === 'met').length,
		proteinHits: whole.filter((d) => d.proteinMet).length
	};
}

// ---- This week against the athlete's usual ----------------------------------------

/** How many days the "usual" is drawn from: the thirty before the last seven. */
export const USUAL_WINDOW_DAYS = 30;
/** Days needed in that window before there is a usual worth comparing with. */
export const MIN_USUAL_DAYS = 7;
/** Water is the figure most often skipped, so it needs its own count of days. */
export const MIN_WATER_DAYS = 4;

export interface Comparison {
	/** The mean over the last seven days, counting only days that have the figure. */
	current: number;
	/** The mean over the thirty days before those. */
	usual: number;
	/** Percent above (positive) or below the usual; null when there is no usual. */
	pct: number | null;
	currentDays: number;
	usualDays: number;
}

/**
 * The last seven days against the thirty before them, so a figure is never
 * compared with itself. Null when the last seven days have none of it.
 */
export function compareWithUsual(
	today: string,
	log: DayLog,
	/** The figure a day has, or zero when it has none to count. */
	figure: (totals: DayTotals, day: string) => number
): Comparison | null {
	const mean = (from: number, count: number) => {
		let sum = 0;
		let days = 0;
		for (let i = from; i < from + count; i++) {
			const day = back(today, i);
			const totals = log.get(day);
			const value = totals ? figure(totals, day) : 0;
			if (value > 0) {
				sum += value;
				days++;
			}
		}
		return { mean: days === 0 ? 0 : sum / days, days };
	};
	const current = mean(0, 7);
	if (current.days === 0) return null;
	const usual = mean(7, USUAL_WINDOW_DAYS);
	return {
		current: current.mean,
		usual: usual.mean,
		// Multiplied before dividing, so a whole-number difference gives a whole percentage.
		pct: usual.mean > 0 ? ((current.mean - usual.mean) * 100) / usual.mean : null,
		currentDays: current.days,
		usualDays: usual.days
	};
}

// ---- Runs of days -------------------------------------------------------------------

const daysWhere = (log: DayLog, holds: (totals: DayTotals) => boolean): Set<Day> => {
	const out = new Set<Day>();
	for (const [day, totals] of log) if (holds(totals)) out.add(dayFromIso(day));
	return out;
};

/**
 * The run of days ending today. Today, until it is over, never breaks a run:
 * it is counted once it holds and skipped until then.
 */
function runEnding(today: Day, days: ReadonlySet<Day>): number {
	let at = days.has(today) ? today : today - 1;
	let run = 0;
	while (days.has(at)) {
		run++;
		at--;
	}
	return run;
}

/** The longest run of consecutive calendar days anywhere in the set. A day that is absent ends a run. */
function longestRun(days: ReadonlySet<Day>): number {
	let longest = 0;
	for (const day of days) {
		// Count each run once, from its first day.
		if (days.has(day - 1)) continue;
		let run = 1;
		while (days.has(day + run)) run++;
		if (run > longest) longest = run;
	}
	return longest;
}

export interface ProteinRun {
	/** Days in a row at or over the protein target, ending today or yesterday. */
	current: number;
	/** The longest such run in the whole log, the current one included. */
	longest: number;
	/** The last seven days, oldest first. */
	last7: { day: string; met: boolean }[];
}

export function proteinRun(today: string, log: DayLog, target: number): ProteinRun {
	const met = daysWhere(log, (totals) => proteinMet(totals, target));
	return {
		current: runEnding(dayFromIso(today), met),
		longest: longestRun(met),
		last7: Array.from({ length: 7 }, (_, i) => {
			const day = back(today, 6 - i);
			return { day, met: met.has(dayFromIso(day)) };
		})
	};
}

/** Days in a row with food logged, ending today or yesterday. */
export function loggingRun(today: string, log: DayLog): number {
	return runEnding(dayFromIso(today), daysWhere(log, isLogged));
}

/**
 * Run lengths worth saying once, the first time one is reached. Today adds one
 * day to a run, so it can reach only one of these.
 */
export const RUN_FIRSTS = [30, 14, 7] as const;
/** The count of logged days worth saying once. */
export const DAYS_LOGGED_FIRST = 30;

export type First = { kind: 'proteinRunFirst'; days: number } | { kind: 'daysLoggedFirst'; days: number };

/**
 * What today's food reached for the first time, if anything. Worked out by
 * taking today away and looking again, so nothing is stored and nothing is
 * said twice: tomorrow, the same run is no longer new.
 */
export function firstToday(today: string, log: DayLog, proteinTarget: number): First | null {
	if (!isLogged(log.get(today))) return null;
	const todayN = dayFromIso(today);
	const met = daysWhere(log, (totals) => proteinMet(totals, proteinTarget));
	if (met.has(todayN)) {
		const now = longestRun(met);
		const before = new Set(met);
		before.delete(todayN);
		const was = longestRun(before);
		for (const days of RUN_FIRSTS) if (now >= days && was < days) return { kind: 'proteinRunFirst', days };
	}
	const logged = daysWhere(log, isLogged).size;
	if (logged === DAYS_LOGGED_FIRST) return { kind: 'daysLoggedFirst', days: logged };
	return null;
}

// ---- Weight ------------------------------------------------------------------------------

/** The weight that stands for a day, in kilograms. */
export interface WeightPoint {
	day: string;
	kg: number;
}

export interface WeightChange {
	/** Latest minus the earlier reading. Negative is lighter. */
	kg: number;
	/** The day of the earlier reading it is measured from. */
	since: string;
}

/**
 * The change from about `days` ago to the latest reading: measured from the
 * last reading at or before `days` ago, and no more than twice that far back.
 *
 * Null when the latest reading is itself older than `days` (nothing was
 * weighed in the window, so nothing changed in it that anyone measured), or
 * when there is no reading old enough, or only ones too old to stand for
 * "about `days` ago". `points` is oldest first.
 */
export function weightChange(points: readonly WeightPoint[], today: string, days: number): WeightChange | null {
	const latest = points.at(-1);
	if (!latest) return null;
	const cutoff = back(today, days);
	if (latest.day <= cutoff) return null;
	const oldest = back(today, days * 2);
	let from: WeightPoint | null = null;
	for (const point of points) {
		if (point.day > cutoff) break;
		from = point;
	}
	if (!from || from.day < oldest) return null;
	return { kg: latest.kg - from.kg, since: from.day };
}

/** Readings must span this many days before the last week is compared with the month before it. */
export const MIN_WEIGHT_HISTORY_DAYS = 21;
/** A week's readings closer together than this are within a day's ordinary movement of water. */
export const STEADY_SPREAD_KG = 0.5;
/** A week's mean nearer than this to the month before is not called a difference. */
export const SHIFT_KG = 0.2;

export interface WeightNote {
	/** The last seven days' mean minus the mean of the thirty days before; null when under `SHIFT_KG`. */
	shiftKg: number | null;
	/** Set when the last seven days hold two or more readings within `STEADY_SPREAD_KG` of each other. */
	steady: { spreadKg: number; readings: number } | null;
}

/**
 * What the readings of the last week show beside the month before them. Null
 * when there is too little history, a window with no reading, or nothing to say.
 */
export function weightNote(points: readonly WeightPoint[], today: string): WeightNote | null {
	const first = points[0];
	const latest = points.at(-1);
	if (!first || !latest || dayFromIso(latest.day) - dayFromIso(first.day) < MIN_WEIGHT_HISTORY_DAYS) return null;
	const weekStart = back(today, 6);
	const monthStart = back(today, 6 + USUAL_WINDOW_DAYS);
	const week = points.filter((p) => p.day >= weekStart && p.day <= today).map((p) => p.kg);
	const month = points.filter((p) => p.day >= monthStart && p.day < weekStart).map((p) => p.kg);
	if (week.length === 0 || month.length === 0) return null;
	const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
	const shift = mean(week) - mean(month);
	const spread = Math.max(...week) - Math.min(...week);
	const note: WeightNote = {
		shiftKg: Math.abs(shift) >= SHIFT_KG ? shift : null,
		steady: week.length >= 2 && spread < STEADY_SPREAD_KG ? { spreadKg: spread, readings: week.length } : null
	};
	return note.shiftKg === null && note.steady === null ? null : note;
}

/** How far back the weight chart can look. Zero is everything on record. */
export const WEIGHT_RANGES = [30, 90, 180, 0] as const;
export type WeightRange = (typeof WEIGHT_RANGES)[number];

/** The readings inside a range ending today. */
export function weightInRange(points: readonly WeightPoint[], today: string, range: WeightRange): WeightPoint[] {
	if (range === 0) return [...points];
	const from = back(today, range - 1);
	return points.filter((p) => p.day >= from && p.day <= today);
}

/** One point of the weight chart: a reading, or the mean of the readings in a stretch of days. */
export interface ChartPoint {
	/** The first and last days with a reading in it; the same day for a single reading. */
	from: string;
	to: string;
	kg: number;
	readings: number;
}

const STRETCHES = [1, 7, 30, 90, 365];

/**
 * The readings as no more than `most` chart points. When there are more
 * readings than that, they are averaged over the shortest stretch (a week, a
 * month, ...) that brings the count down, and `stretchDays` says which so the
 * page can say so.
 */
export function chartPoints(points: readonly WeightPoint[], most = 60): { points: ChartPoint[]; stretchDays: number } {
	const single = (p: WeightPoint): ChartPoint => ({ from: p.day, to: p.day, kg: p.kg, readings: 1 });
	if (points.length <= most) return { points: points.map(single), stretchDays: 1 };
	const start = dayFromIso(points[0].day);
	for (const stretchDays of STRETCHES.slice(1)) {
		const groups = new Map<number, WeightPoint[]>();
		for (const point of points) {
			const index = Math.floor((dayFromIso(point.day) - start) / stretchDays);
			const group = groups.get(index);
			if (group) group.push(point);
			else groups.set(index, [point]);
		}
		if (groups.size <= most || stretchDays === STRETCHES.at(-1)) {
			return {
				stretchDays,
				points: [...groups.values()].map((group) => ({
					from: group[0].day,
					to: group.at(-1)!.day,
					kg: group.reduce((a, p) => a + p.kg, 0) / group.length,
					readings: group.length
				}))
			};
		}
	}
	return { points: points.map(single), stretchDays: 1 };
}

// ---- What the last seven days show ------------------------------------------------------

export type Finding =
	| First
	/** The latest weight against the reading about a week before, and about a month before when there is one. */
	| { kind: 'weight'; week: WeightChange; month: WeightChange | null }
	/** A figure's daily mean this week against the usual, when it differs enough to say. */
	| { kind: 'calories' | 'protein'; pct: number; current: number; usual: number }
	| { kind: 'water'; pct: number }
	/** Whole days on the meeting side of each target, out of `days` whole days. A target that is not set is null. */
	| { kind: 'onTarget'; days: number; calories: { hits: number; side: CalorieSide } | null; protein: { hits: number } | null }
	| { kind: 'loggingRun'; days: number }
	/** Why the week is not averaged or compared: too few whole days in it. `part` is how many more are part-logged. */
	| { kind: 'tooFewDays'; whole: number; part: number; needed: number }
	/** Why the week is not compared with the usual: too few whole days in the thirty before it. */
	| { kind: 'noUsual'; whole: number; needed: number };

/** How far from the usual a week's mean must be before it is said (percent). Vitto's thresholds. */
export const NOTABLE = {
	caloriesBelow: -20,
	caloriesAbove: 15,
	proteinBelow: -15,
	proteinAbove: 10,
	water: 20
} as const;
/** Days logged in a row before the run is said. */
export const LOGGING_RUN_WORTH_SAYING = 7;

/**
 * Everything the last seven days give to say, in the order it is read. A
 * quiet week gives little: nothing is said to fill a line. A week with too
 * few whole days says that, and nothing about calories or protein.
 */
export function weekFindings(args: {
	today: string;
	log: DayLog;
	goals: Goals;
	week: Week;
	weights: readonly WeightPoint[];
	part?: PartDays;
}): Finding[] {
	const { today, log, goals, week, weights } = args;
	const part = args.part ?? NO_DAYS;
	const whole = (totals: DayTotals, day: string) => isLogged(totals) && !part.has(day);
	const out: Finding[] = [];

	const first = firstToday(today, log, goals.protein);
	if (first) out.push(first);

	const weekChange = weightChange(weights, today, 7);
	if (weekChange) out.push({ kind: 'weight', week: weekChange, month: weightChange(weights, today, 30) });

	if (week.loggedDays === 0) return out;

	const calories = compareWithUsual(today, log, (t, day) => (whole(t, day) ? t.kcal : 0));
	const protein = compareWithUsual(today, log, (t, day) => (whole(t, day) ? t.protein : 0));
	const water = compareWithUsual(today, log, (t) => t.waterMl);
	const enoughThisWeek = week.wholeDays >= MIN_WEEK_DAYS;
	const hasUsual = (c: Comparison | null): c is Comparison & { pct: number } =>
		c !== null && c.pct !== null && c.usualDays >= MIN_USUAL_DAYS;

	if (enoughThisWeek) {
		if (hasUsual(calories) && (calories.pct <= NOTABLE.caloriesBelow || calories.pct >= NOTABLE.caloriesAbove)) {
			out.push({ kind: 'calories', pct: calories.pct, current: roundWhole(calories.current), usual: roundWhole(calories.usual) });
		}
		if (hasUsual(protein) && (protein.pct <= NOTABLE.proteinBelow || protein.pct >= NOTABLE.proteinAbove)) {
			out.push({ kind: 'protein', pct: protein.pct, current: roundWhole(protein.current), usual: roundWhole(protein.usual) });
		}
	}
	// Water stands on its own count of days: a day's drinks are no less complete for a meal going unlogged.
	if (hasUsual(water) && water.currentDays >= MIN_WATER_DAYS && Math.abs(water.pct) >= NOTABLE.water) {
		out.push({ kind: 'water', pct: water.pct });
	}

	if (enoughThisWeek && (goals.calories > 0 || goals.protein > 0)) {
		out.push({
			kind: 'onTarget',
			days: week.wholeDays,
			calories: goals.calories > 0 ? { hits: week.calorieHits, side: calorieSide(goals.direction) } : null,
			protein: goals.protein > 0 ? { hits: week.proteinHits } : null
		});
	}

	const run = loggingRun(today, log);
	if (run >= LOGGING_RUN_WORTH_SAYING) out.push({ kind: 'loggingRun', days: run });

	if (!enoughThisWeek) {
		out.push({ kind: 'tooFewDays', whole: week.wholeDays, part: week.loggedDays - week.wholeDays, needed: MIN_WEEK_DAYS });
	} else if (!hasUsual(calories)) {
		out.push({ kind: 'noUsual', whole: calories?.usualDays ?? 0, needed: MIN_USUAL_DAYS });
	}

	return out;
}

// ---- What gets eaten ------------------------------------------------------------------------

export interface TopFood {
	/** As first logged, not the key it was grouped on. */
	name: string;
	/** How many times it was logged. */
	times: number;
	/** How many different days it was logged on. */
	days: number;
}

export interface FoodPatterns {
	meals: number;
	daysLogged: number;
	/** Meals per day that has any, not per calendar day: the second is a fact about logging, not eating. */
	mealsPerDay: number;
	top: TopFood[];
}

/**
 * The foods logged most, grouped on the same key the recents and favourites
 * use, so "Greek Yogurt" and "greek  yogurt" are one food. Most logged first,
 * then on most days, then by name so the order never shuffles between loads.
 */
export function foodPatterns(meals: readonly { name: string; day: string }[], top = 5): FoodPatterns {
	const groups = new Map<string, { name: string; times: number; days: Set<string> }>();
	const logged = new Set<string>();
	let counted = 0;
	for (const meal of meals) {
		const key = foodNameKey(meal.name);
		if (key === '') continue;
		let group = groups.get(key);
		if (!group) {
			group = { name: meal.name.trim(), times: 0, days: new Set() };
			groups.set(key, group);
		}
		group.times++;
		group.days.add(meal.day);
		logged.add(meal.day);
		counted++;
	}
	if (counted === 0) return { meals: 0, daysLogged: 0, mealsPerDay: 0, top: [] };
	const ranked = [...groups.values()]
		.map((g) => ({ name: g.name, times: g.times, days: g.days.size }))
		.sort((a, b) => b.times - a.times || b.days - a.days || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
	return { meals: counted, daysLogged: logged.size, mealsPerDay: counted / logged.size, top: ranked.slice(0, top) };
}
