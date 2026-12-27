// A lifting session the watch recorded and nobody logged set by set.
//
// The watch knows how long it ran and what the heart did. It does not know
// what was lifted, and heart rate does not say how hard lifting was: a hard
// session can sit at a heart rate where a run would be easy. So the
// length is the watch's, the effort is the athlete's own usual lifting rating,
// and both are marked as what they are until the athlete says otherwise.
//
// Not in the Flutter app, which skipped these.

import { LoadConstants } from '../load/constants.ts';
import { MINIMUM_IMPORT_MINUTES } from '../load/import-effort.ts';

/** At or beyond this the watch was more likely left running than lifted under. */
export const LONG_WATCH_LIFT_MINUTES = 60;
/** A gym visit's length when the athlete's own are too few to take a middle of. */
export const DEFAULT_LIFT_MINUTES = 30;
/** Rated sessions, or plausible visits, needed before their middle is "usual". */
export const USUAL_MIN_SESSIONS = 3;

/** The middle value, the mean of the middle two rounded half up. Null for none. */
function median(values: readonly number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 === 1 ? sorted[mid] : Math.floor((sorted[mid - 1] + sorted[mid]) / 2 + 0.5);
}

/**
 * The effort this athlete usually gives a lifting session: the middle of the
 * ratings they have given themselves. Null with fewer than three, which is not
 * enough to call usual.
 */
export function usualLiftRating(ownRatings: readonly number[]): number | null {
	return ownRatings.length < USUAL_MIN_SESSIONS ? null : median(ownRatings);
}

/** Whether a watch activity of this length is a plausible gym visit, start to finish. */
export const isPlausibleVisit = (timerSec: number) =>
	timerSec >= MINIMUM_IMPORT_MINUTES * 60 && timerSec < LONG_WATCH_LIFT_MINUTES * 60;

/**
 * How long this athlete's gym visits usually take: the middle of the watch's
 * own plausible ones. A flat default until there are three.
 */
export function typicalLiftMinutes(timerSecs: readonly number[]): number {
	const minutes = timerSecs.filter(isPlausibleVisit).map((s) => Math.round(s / 60));
	return minutes.length < USUAL_MIN_SESSIONS ? DEFAULT_LIFT_MINUTES : median(minutes)!;
}

export type WatchLiftVerdict =
	| { counted: false }
	| {
			counted: true;
			/** What the session is counted at. */
			durationMin: number;
			/** What the watch ran for. */
			watchMin: number;
			rpe: number;
			/** `usual`: the athlete's own usual rating. `assumed`: a flat default. */
			rpeSource: 'usual' | 'assumed';
	  };

/**
 * What a Strength activity with no sets logged counts as.
 *
 * Under five minutes it is a watch started by accident, as for any import. An
 * hour or more is counted at the athlete's usual visit instead: those ran at a
 * resting sort of heart rate in this athlete's history, and a full-length one
 * at a lifting effort would be the biggest session in the log on the weakest
 * evidence. The athlete can say it was real.
 */
export function watchLiftVerdict(args: {
	timerSec: number;
	typicalMinutes: number;
	usualRating: number | null;
}): WatchLiftVerdict {
	if (args.timerSec < MINIMUM_IMPORT_MINUTES * 60) return { counted: false };
	const watchMin = Math.max(1, Math.round(args.timerSec / 60));
	const long = args.timerSec >= LONG_WATCH_LIFT_MINUTES * 60;
	return {
		counted: true,
		durationMin: long ? Math.min(watchMin, args.typicalMinutes) : watchMin,
		watchMin,
		rpe: args.usualRating ?? LoadConstants.importedDefaultRpe,
		rpeSource: args.usualRating === null ? 'assumed' : 'usual'
	};
}
