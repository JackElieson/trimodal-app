// What the food log and the watch say together: what was eaten against what
// the watch counted burned, by day and by the kind of day it was, and what the
// two come to between two weigh-ins beside what the scale read.
//
// Three things are measured by three instruments here, and none of them is
// trusted over the others: the log (what was eaten), the watch (what was
// burned) and the scale. Each result names the days it stands on, because the
// three rarely cover the same ones.
//
// Only a whole day stands for a day's eating (`whole-day.ts`), and only a
// count read after its day was over stands for a day's burning. A day with
// both is a compared day. Today is never one: the watch is still counting it.
//
// Pure. A day is a `YYYY-MM-DD` string; `today` is always an argument.

import { dayFromIso, isoOfDay } from '../days.ts';
import type { Sport } from '../enums.ts';
import { roundWhole } from './nutrients.ts';
import { MIN_WEEK_DAYS, isLogged, proteinMet, type DayLog, type PartDays, type WeightPoint } from './trends.ts';
import type { Logged } from './whole-day.ts';

const back = (day: string, by: number): string => isoOfDay(dayFromIso(day) - by);
const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

/** The seven days the chart shows, and the longer stretch the kinds of day are drawn from. Both end yesterday. */
export const BALANCE_WEEK_DAYS = 7;
export const BALANCE_DAYS = 28;

/** What the watch counted burned on a day that is over. The two parts are absent when it gave only the total. */
export interface BurnedCount {
	total: number;
	resting: number | null;
	active: number | null;
}

/** One session on a day, as much of it as the page says. A lifting session's sport is `strength`. */
export interface DaySession {
	sport: Sport;
	minutes: number;
}

/**
 * The kind of day it was for training: one with lifting on it (whatever else
 * was done), one with other training and no lifting, or one with no session.
 */
export const DAY_KINDS = ['lifting', 'training', 'none'] as const;
export type DayKind = (typeof DAY_KINDS)[number];

export function kindOf(sessions: readonly DaySession[]): DayKind {
	if (sessions.some((s) => s.sport === 'strength')) return 'lifting';
	return sessions.length > 0 ? 'training' : 'none';
}

export interface BalanceDay {
	day: string;
	/** How the day's food is read; null when none is logged. */
	logged: Logged | null;
	kcal: number;
	protein: number;
	/** At or over the protein target. A part-logged day can be: protein only goes up as more is logged. */
	proteinMet: boolean;
	/** Null when the watch has no count for the day, or only one read while the day was still running. */
	burned: BurnedCount | null;
	kind: DayKind;
	/** In the order they were done. */
	sessions: DaySession[];
}

/** `count` days ending on `end`, oldest first. */
export function balanceDays(args: {
	end: string;
	count: number;
	log: DayLog;
	part: PartDays;
	burned: ReadonlyMap<string, BurnedCount>;
	sessions: ReadonlyMap<string, readonly DaySession[]>;
	proteinTarget: number;
}): BalanceDay[] {
	const out: BalanceDay[] = [];
	for (let i = args.count - 1; i >= 0; i--) {
		const day = back(args.end, i);
		const totals = args.log.get(day);
		const logged = isLogged(totals);
		const sessions = [...(args.sessions.get(day) ?? [])];
		out.push({
			day,
			logged: logged ? (args.part.has(day) ? 'part' : 'whole') : null,
			kcal: logged ? totals.kcal : 0,
			protein: logged ? totals.protein : 0,
			proteinMet: proteinMet(totals, args.proteinTarget),
			burned: args.burned.get(day) ?? null,
			kind: kindOf(sessions),
			sessions
		});
	}
	return out;
}

/** A day whose eating and burning are both known. */
export const isCompared = (day: BalanceDay): day is BalanceDay & { burned: BurnedCount } =>
	day.logged === 'whole' && day.burned !== null;

// ---- Seven days ---------------------------------------------------------------------

export interface WeekBalance {
	from: string;
	to: string;
	days: BalanceDay[];
	/** Days the watch has a full count for. */
	counted: number;
	whole: number;
	part: number;
	/** Whole days the watch has a full count for. */
	compared: number;
	/**
	 * Means over the compared days, so that the three figures are about the
	 * same days and the third is the first less the second. Null on fewer than
	 * `MIN_WEEK_DAYS` of them: too few to stand for a week.
	 */
	eaten: number | null;
	burned: number | null;
	/** Eaten less burned. Negative is under. */
	difference: number | null;
}

export function weekBalance(days: readonly BalanceDay[]): WeekBalance {
	const compared = days.filter(isCompared);
	const enough = compared.length >= MIN_WEEK_DAYS;
	const eaten = enough ? roundWhole(mean(compared.map((d) => d.kcal))) : null;
	const burned = enough ? roundWhole(mean(compared.map((d) => d.burned.total))) : null;
	return {
		from: days[0].day,
		to: days[days.length - 1].day,
		days: [...days],
		counted: days.filter((d) => d.burned !== null).length,
		whole: days.filter((d) => d.logged === 'whole').length,
		part: days.filter((d) => d.logged === 'part').length,
		compared: compared.length,
		eaten,
		burned,
		// From the two rounded means, so the page's three figures add up as printed.
		difference: eaten === null || burned === null ? null : eaten - burned
	};
}

// ---- What the watch counted over the longer stretch -------------------------------------------

/** Days with a count before their mean is given: a week's worth. */
export const MIN_BURNED_DAYS = 7;

export interface BurnedMean {
	/** How many days the mean is over. */
	days: number;
	total: number;
	/** The two parts of the total. Null unless every one of those days has both. */
	resting: number | null;
	active: number | null;
}

/** The watch's mean count over the days it has one for; null on fewer than `MIN_BURNED_DAYS`. */
export function burnedMean(days: readonly BalanceDay[]): BurnedMean | null {
	const counts = days.flatMap((d) => (d.burned ? [d.burned] : []));
	if (counts.length < MIN_BURNED_DAYS) return null;
	const split = counts.every((c) => c.resting !== null && c.active !== null);
	return {
		days: counts.length,
		total: roundWhole(mean(counts.map((c) => c.total))),
		resting: split ? roundWhole(mean(counts.map((c) => c.resting ?? 0))) : null,
		active: split ? roundWhole(mean(counts.map((c) => c.active ?? 0))) : null
	};
}

// ---- By kind of day ---------------------------------------------------------------------------------

/** Days of one kind before a mean of them is given. */
export const MIN_KIND_DAYS = 3;

export interface KindRow {
	kind: DayKind;
	/** Days of this kind in the stretch. */
	days: number;
	/** Of those, the days the watch has a full count for, and their mean; null under `MIN_KIND_DAYS`. */
	counted: number;
	burned: number | null;
	/** Of those, the whole days, and what was eaten on them; null under `MIN_KIND_DAYS`. */
	whole: number;
	eaten: number | null;
	protein: number | null;
	/** Days with any food logged, whole or part, and how many of them reached the protein target. */
	logged: number;
	proteinMet: number;
}

/** One row per kind of day, always all three and in the order of `DAY_KINDS`. */
export function byKind(days: readonly BalanceDay[]): KindRow[] {
	return DAY_KINDS.map((kind) => {
		const of = days.filter((d) => d.kind === kind);
		const counts = of.flatMap((d) => (d.burned ? [d.burned.total] : []));
		const whole = of.filter((d) => d.logged === 'whole');
		const eaten = whole.length >= MIN_KIND_DAYS;
		return {
			kind,
			days: of.length,
			counted: counts.length,
			burned: counts.length >= MIN_KIND_DAYS ? roundWhole(mean(counts)) : null,
			whole: whole.length,
			eaten: eaten ? roundWhole(mean(whole.map((d) => d.kcal))) : null,
			protein: eaten ? roundWhole(mean(whole.map((d) => d.protein))) : null,
			logged: of.filter((d) => d.logged !== null).length,
			proteinMet: of.filter((d) => d.proteinMet).length
		};
	});
}

// ---- Against the scale ---------------------------------------------------------------------------------

/**
 * Which two weigh-ins a change is measured between. The later is the latest
 * one, no more than `recentDays` old. The earlier is the one nearest `aimDays`
 * before it, between `minSpanDays` and `maxSpanDays` back: nearer than three
 * weeks and a day's ordinary movement of water is as large as the change;
 * further than eight and the log between them is a different season.
 */
export const SCALE = { recentDays: 14, minSpanDays: 21, aimDays: 28, maxSpanDays: 56 } as const;

/** How many days of balance the scale check can reach back for: what `days` must cover. */
export const SCALE_REACH_DAYS = SCALE.recentDays + SCALE.maxSpanDays;

export type ScaleCheck =
	/** No weigh-in recent enough to end on. `latest` is the latest there is, if any. */
	| { kind: 'noWeighIn'; latest: string | null }
	/** A recent weigh-in, and none three to eight weeks before it. */
	| { kind: 'noEarlier'; to: string }
	/** Two weigh-ins, and too few compared days between them to speak for the stretch. */
	| { kind: 'tooFewDays'; from: string; to: string; days: number; compared: number; needed: number }
	| {
			kind: 'compared';
			from: string;
			to: string;
			/** Days from the earlier weigh-in up to the later one. */
			days: number;
			compared: number;
			/** Eaten less burned, the mean over the compared days. Negative is under. */
			perDay: number;
			/** The later reading less the earlier. Negative is lighter. */
			measuredKg: number;
	  };

/**
 * What eaten less burned came to between two weigh-ins, and what the scale
 * read. A weigh-in is taken as the start of its day (the scale is stepped on
 * in the morning), so the days between are the earlier weigh-in's day up to
 * the day before the later one.
 *
 * The mean over the compared days is taken to stand for every day between,
 * which it can only do when they are most of them: four in every seven
 * (`MIN_WEEK_DAYS`), the same share a week needs.
 *
 * `points` is one reading a day, oldest first. `days` may cover more than the
 * stretch; any day of the stretch missing from it counts as not compared.
 */
export function scaleCheck(args: { today: string; weights: readonly WeightPoint[]; days: readonly BalanceDay[] }): ScaleCheck {
	const weights = args.weights.filter((p) => p.day <= args.today);
	const to = weights.at(-1);
	if (!to || to.day < back(args.today, SCALE.recentDays)) return { kind: 'noWeighIn', latest: to?.day ?? null };

	const end = dayFromIso(to.day);
	let from: WeightPoint | null = null;
	let off = Infinity;
	// Oldest first, and a tie goes to the first found: the longer of two equally near stretches.
	for (const point of weights) {
		const gap = end - dayFromIso(point.day);
		if (gap < SCALE.minSpanDays || gap > SCALE.maxSpanDays) continue;
		if (Math.abs(gap - SCALE.aimDays) < off) {
			from = point;
			off = Math.abs(gap - SCALE.aimDays);
		}
	}
	if (!from) return { kind: 'noEarlier', to: to.day };

	const span = end - dayFromIso(from.day);
	const last = back(to.day, 1);
	const compared = args.days.filter((d) => d.day >= from.day && d.day <= last).filter(isCompared);
	const needed = Math.ceil((span * MIN_WEEK_DAYS) / 7);
	if (compared.length < needed) {
		return { kind: 'tooFewDays', from: from.day, to: to.day, days: span, compared: compared.length, needed };
	}
	return {
		kind: 'compared',
		from: from.day,
		to: to.day,
		days: span,
		compared: compared.length,
		perDay: roundWhole(mean(compared.map((d) => d.kcal - d.burned.total))),
		measuredKg: to.kg - from.kg
	};
}

// ---- The weight protein is set against -------------------------------------------------------------------

/** A weigh-in older than this is not used to say protein per unit of body weight. */
export const WEIGHT_FRESH_DAYS = 90;

/** The latest weigh-in, when it is recent enough to stand for the body the protein was eaten by. */
export function freshWeight(weights: readonly WeightPoint[], today: string): WeightPoint | null {
	const latest = weights.filter((p) => p.day <= today).at(-1);
	return latest && latest.day >= back(today, WEIGHT_FRESH_DAYS) ? latest : null;
}
