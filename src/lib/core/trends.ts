// Week-by-week pictures of training, for the Running and Lifting pages.
//
// Pure: days in, weeks out. Every list is oldest first, zero-filled, and ends
// with the week that holds today, so a chart can draw it as it comes.

import type { Day } from './days.ts';
import { startOfWeek } from './load/load-math.ts';

/** How many weeks the pages chart. */
export const TREND_WEEKS = 12;
/** The complete weeks a "usual" week is the mean of. */
export const USUAL_WEEKS = 4;

export interface CardioTrendSession {
	day: Day;
	/** The length the session is counted at. */
	durationMin: number;
	distanceMeters: number | null;
	/** Seconds in the watch's heart-rate zones 1 to 5, or null when it recorded none. */
	zoneSec: readonly number[] | null;
}

export interface CardioWeek {
	from: Day;
	sessions: number;
	minutes: number;
	meters: number;
	/** Zones 1 and 2, and time under zone 1. */
	easyMin: number;
	/** Zone 3. */
	moderateMin: number;
	/** Zones 4 and 5. */
	hardMin: number;
	/** Time in sessions the watch recorded no zones for. Never guessed into a group. */
	unzonedMin: number;
}

/**
 * One session's minutes by intensity. The watch's zones say how much was
 * moderate and hard; the rest of the counted time was easy. When the watch's
 * harder minutes exceed the counted length (the session was logged shorter
 * than the watch ran), they are scaled to fit rather than counted twice.
 */
export function intensitySplit(session: Pick<CardioTrendSession, 'durationMin' | 'zoneSec'>): {
	easy: number;
	moderate: number;
	hard: number;
	unzoned: number;
} {
	const total = Math.max(0, session.durationMin);
	const zones = session.zoneSec;
	if (!zones || zones.length < 5) return { easy: 0, moderate: 0, hard: 0, unzoned: total };
	let moderate = Math.max(0, zones[2]) / 60;
	let hard = (Math.max(0, zones[3]) + Math.max(0, zones[4])) / 60;
	const harder = moderate + hard;
	if (harder > total && harder > 0) {
		moderate *= total / harder;
		hard *= total / harder;
	}
	return { easy: Math.max(0, total - moderate - hard), moderate, hard, unzoned: 0 };
}

/** The first days of the last `weeks` weeks, oldest first, ending with today's. */
export function weekStarts(today: Day, weekStartsOn: number, weeks: number): Day[] {
	const last = startOfWeek(today, weekStartsOn);
	return Array.from({ length: weeks }, (_, i) => last - 7 * (weeks - 1 - i));
}

export function cardioWeeks(args: {
	sessions: Iterable<CardioTrendSession>;
	today: Day;
	weekStartsOn: number;
	weeks?: number;
}): CardioWeek[] {
	const starts = weekStarts(args.today, args.weekStartsOn, args.weeks ?? TREND_WEEKS);
	const byStart = new Map<Day, CardioWeek>(
		starts.map((from) => [
			from,
			{ from, sessions: 0, minutes: 0, meters: 0, easyMin: 0, moderateMin: 0, hardMin: 0, unzonedMin: 0 }
		])
	);
	for (const s of args.sessions) {
		// A session dated after today (a clock set wrong) belongs to no week shown.
		if (s.day > args.today) continue;
		const week = byStart.get(startOfWeek(s.day, args.weekStartsOn));
		if (!week) continue;
		const split = intensitySplit(s);
		week.sessions++;
		week.minutes += Math.max(0, s.durationMin);
		week.meters += Math.max(0, s.distanceMeters ?? 0);
		week.easyMin += split.easy;
		week.moderateMin += split.moderate;
		week.hardMin += split.hard;
		week.unzonedMin += split.unzoned;
	}
	return starts.map((from) => byStart.get(from)!);
}

export interface LiftWeek {
	from: Day;
	/** Sessions logged set by set. */
	logged: number;
	/** Strength activities on the watch with no sets logged. */
	watchOnly: number;
	/** Hard sets and warm-ups alike: every set logged that week. */
	sets: number;
	minutes: number;
}

export function liftWeeks(args: {
	logged: Iterable<{ day: Day; durationMin: number; sets: number }>;
	watchOnly: Iterable<{ day: Day; minutes: number }>;
	today: Day;
	weekStartsOn: number;
	weeks?: number;
}): LiftWeek[] {
	const starts = weekStarts(args.today, args.weekStartsOn, args.weeks ?? TREND_WEEKS);
	const byStart = new Map<Day, LiftWeek>(
		starts.map((from) => [from, { from, logged: 0, watchOnly: 0, sets: 0, minutes: 0 }])
	);
	const weekOf = (day: Day) =>
		day > args.today ? undefined : byStart.get(startOfWeek(day, args.weekStartsOn));
	for (const s of args.logged) {
		const week = weekOf(s.day);
		if (!week) continue;
		week.logged++;
		week.sets += s.sets;
		week.minutes += Math.max(0, s.durationMin);
	}
	for (const a of args.watchOnly) {
		const week = weekOf(a.day);
		if (!week) continue;
		week.watchOnly++;
		week.minutes += Math.max(0, a.minutes);
	}
	return starts.map((from) => byStart.get(from)!);
}

/**
 * The mean of `pick` over the complete weeks before the current one, or null
 * when there are none to average. The week in progress is never part of its
 * own usual: on a Monday it would drag every average toward zero.
 */
export function usualWeek<W>(
	weeks: readonly W[],
	pick: (week: W) => number,
	count: number = USUAL_WEEKS
): number | null {
	const complete = weeks.slice(0, -1).slice(-count);
	if (complete.length === 0) return null;
	return complete.reduce((sum, week) => sum + pick(week), 0) / complete.length;
}
