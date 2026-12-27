// How long a lifting session is COUNTED as, when the logged length is not the
// best evidence there is.
//
// Not in the Flutter app. Two things go wrong with a length read off the
// logger's clock. A workout left open is saved hours long (one such row can
// outweigh weeks of real training). And a workout typed in afterwards is
// saved minutes long, because the clock only ran while the form was open. The
// watch, when it recorded a Strength activity for the same gym visit, knows
// the real answer to both.
//
// The order of evidence:
//   1. A length the athlete typed or confirmed. Never touched.
//   2. The watch's timer for the visit, shared among the sessions logged in it.
//   3. The logged length, unless the sets cannot explain it; then a length the
//      sets can explain, marked as an estimate until the athlete says
//      otherwise.
// What was logged is always kept, so every step can be undone.

import { roundHalfAwayFromZero } from '../load/load-math.ts';
import { IDLE_CLOCK_LIMIT_MINUTES, suggestedMinutes } from './session-volume.ts';

/** Where a lifting session's counted length came from. */
export const DURATION_SOURCES = ['clock', 'athlete', 'watch', 'estimate'] as const;
export type DurationSource = (typeof DURATION_SOURCES)[number];

/** A logged session pairs with a watch activity that ended at most this long before it began (or the reverse). */
export const PAIR_WITHIN_MINUTES = 120;

/**
 * The longest a clock-timed session of `sets` logged sets is believed: the
 * most this app's own logger could have counted for it. Its clock leaves out
 * any stretch longer than `IDLE_CLOCK_LIMIT_MINUTES` with nothing logged, so
 * `sets` sets can span at most that long before the first, between each pair,
 * and after the last. A length above this came from a clock with no such rule
 * (the Flutter logger's) that was left running.
 */
export function unexplainedAboveMinutes(sets: number): number {
	return (Math.max(0, sets) + 1) * IDLE_CLOCK_LIMIT_MINUTES;
}

export interface LoggedLift {
	id: string;
	startMs: number;
	/** What the logger saved, before any accounting. */
	loggedMin: number;
	/** `athlete` when the length was typed or confirmed. */
	source: DurationSource;
	/** Every live set, warm-ups included: what the athlete actually did in the visit. */
	sets: number;
	/** Sets that count as work, for the estimate. */
	workingSets: number;
}

export interface WatchLift {
	activityId: string;
	startMs: number;
	timerSec: number;
	elapsedSec: number;
}

const MINUTE = 60_000;

/** Minutes between two spans; 0 when they overlap. */
function gapMinutes(a: { startMs: number; endMs: number }, b: { startMs: number; endMs: number }): number {
	if (a.startMs < b.endMs && b.startMs < a.endMs) return 0;
	return (a.startMs >= b.endMs ? a.startMs - b.endMs : b.startMs - a.endMs) / MINUTE;
}

/**
 * Which watch activity each logged session belongs to: the nearest one within
 * `PAIR_WITHIN_MINUTES`. Several sessions may share one activity, because a
 * single gym visit is sometimes logged in pieces, and sets are often typed in
 * after the watch was stopped.
 *
 * The logged session's own span is capped before comparing, so a clock left
 * running until the next morning does not reach forward and claim tomorrow's
 * activity.
 */
export function pairLifts(
	logged: readonly LoggedLift[],
	watch: readonly WatchLift[]
): Map<string, string> {
	const out = new Map<string, string>();
	for (const session of logged) {
		const believed = Math.min(session.loggedMin, unexplainedAboveMinutes(session.sets));
		const span = { startMs: session.startMs, endMs: session.startMs + believed * MINUTE };
		let best: { activityId: string; gap: number; startMs: number } | null = null;
		for (const activity of watch) {
			const gap = gapMinutes(span, {
				startMs: activity.startMs,
				endMs: activity.startMs + activity.elapsedSec * 1000
			});
			if (gap > PAIR_WITHIN_MINUTES) continue;
			if (
				best === null ||
				gap < best.gap ||
				(gap === best.gap && activity.startMs < best.startMs)
			) {
				best = { activityId: activity.activityId, gap, startMs: activity.startMs };
			}
		}
		if (best) out.set(session.id, best.activityId);
	}
	return out;
}

/**
 * The watch's timer for one visit, shared among the sessions logged in it in
 * proportion to their sets. A session whose length the athlete typed keeps it
 * and takes no share. Each share is at least a minute.
 */
export function shareWatchMinutes(
	timerSec: number,
	sessions: readonly LoggedLift[]
): Map<string, number> {
	const out = new Map<string, number>();
	const sharing = sessions.filter((s) => s.source !== 'athlete');
	if (sharing.length === 0) return out;
	const total = timerSec / 60;
	const weight = (s: LoggedLift) => Math.max(1, s.sets);
	const weights = sharing.reduce((sum, s) => sum + weight(s), 0);
	for (const s of sharing) {
		out.set(s.id, Math.max(1, roundHalfAwayFromZero((total * weight(s)) / weights)));
	}
	return out;
}

/** What a session is counted as, and on what evidence. */
export function accountedLength(args: {
	session: LoggedLift;
	/** This session's share of a paired watch activity, or null when it has none. */
	watchMin: number | null;
}): { durationMin: number; source: DurationSource } {
	const { session, watchMin } = args;
	if (session.source === 'athlete') return { durationMin: session.loggedMin, source: 'athlete' };
	if (watchMin !== null) return { durationMin: watchMin, source: 'watch' };
	if (session.loggedMin > unexplainedAboveMinutes(session.sets)) {
		return {
			durationMin: Math.min(session.loggedMin, suggestedMinutes(Math.max(1, session.workingSets))),
			source: 'estimate'
		};
	}
	return { durationMin: session.loggedMin, source: 'clock' };
}
