// Whether a day's log is taken as the whole of what was eaten that day.
//
// A day with one snack logged is not a day on which one snack was eaten. So a
// day with food is read as whole or as part-logged, and only whole days go
// into an average, a count against a target, or a comparison with the usual.
//
// The pattern is MacroFactor's (a day with food counts unless it is far below
// what is normal, and the athlete can say otherwise), with one change: the
// yardstick is not the athlete's own logged norm, which is itself made of
// part-logged days when logging is patchy, but what the watch counted burned
// on that same day.
//
// Pure. A day is a `YYYY-MM-DD` string; `today` is always an argument.

import type { DayTotals } from './meal.ts';

export const LOGGED_STATES = ['whole', 'part'] as const;
/** How much of a day's eating its log holds. */
export type Logged = (typeof LOGGED_STATES)[number];

export const isLoggedState = (v: unknown): v is Logged => (LOGGED_STATES as readonly unknown[]).includes(v);

/**
 * A day whose food comes to under this share of its yardstick is read as
 * part-logged. A half is a judgement, not a measurement: nobody on a plan eats
 * half of what they burn for long, and a day with a meal missing usually
 * lands well under it.
 */
export const PART_SHARE = 0.5;

/** What a day's calories are read against, and where the figure came from. */
export interface Yardstick {
	kcal: number;
	from: 'watch' | 'target';
}

/**
 * The yardstick for a day: what the watch counted burned on it, or the calorie
 * target where the watch has no count. Null when there is neither.
 *
 * Today is always read against the target: the watch's count for today is
 * still running, and food set beside half a day's burning would pass at
 * breakfast. The caller passes `burned` only for a count read after its day
 * was over.
 */
export function yardstickOf(day: string, today: string, burned: number | undefined, target: number): Yardstick | null {
	if (day < today && burned !== undefined && burned > 0) return { kcal: burned, from: 'watch' };
	return target > 0 ? { kcal: target, from: 'target' } : null;
}

/** What the rule alone reads a day with food as. Exactly on the line is whole; with no yardstick, so is everything. */
export const ruleFor = (kcal: number, yardstick: Yardstick | null): Logged =>
	yardstick !== null && kcal < yardstick.kcal * PART_SHARE ? 'part' : 'whole';

/** How a day with food is read, and why. */
export interface DayReading {
	logged: Logged;
	/** Who decided: the rule, or the athlete, whose word stands over it. */
	by: 'rule' | 'athlete';
	/** What the rule alone says, whoever decided. */
	rule: Logged;
	/** The day's calories as the rule saw them. */
	kcal: number;
	yardstick: Yardstick | null;
}

/** Reads one day. Null when no food is logged on it: such a day is neither whole nor part. */
export function readDay(args: {
	day: string;
	today: string;
	totals: DayTotals | undefined;
	said: Logged | undefined;
	burned: number | undefined;
	target: number;
}): DayReading | null {
	const { totals } = args;
	if (totals === undefined || totals.meals <= 0) return null;
	const yardstick = yardstickOf(args.day, args.today, args.burned, args.target);
	const rule = ruleFor(totals.kcal, yardstick);
	return args.said === undefined
		? { logged: rule, by: 'rule', rule, kcal: totals.kcal, yardstick }
		: { logged: args.said, by: 'athlete', rule, kcal: totals.kcal, yardstick };
}

/** The days of a log that are read as part-logged. */
export function partDays(args: {
	log: ReadonlyMap<string, DayTotals>;
	today: string;
	target: number;
	/** What the watch counted burned, by day, for counts read after their day was over. */
	burned: ReadonlyMap<string, number>;
	/** What the athlete has said about a day, by day. */
	said: ReadonlyMap<string, Logged>;
}): Set<string> {
	const out = new Set<string>();
	for (const [day, totals] of args.log) {
		const reading = readDay({
			day,
			today: args.today,
			totals,
			said: args.said.get(day),
			burned: args.burned.get(day),
			target: args.target
		});
		if (reading?.logged === 'part') out.add(day);
	}
	return out;
}
