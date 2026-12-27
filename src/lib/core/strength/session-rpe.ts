// Guessing how hard a lifting session was.
//
// sRPE is `duration x RPE`, so this number is half the load, and a default
// nobody corrects is not a measurement. Two honest signals, in order, and a
// default when there is neither:
//
//  * The set RPEs the athlete tagged, averaged over working sets.
//  * How heavy the work was for THIS athlete: a set's estimated 1RM against
//    their best for that lift. Needs history; without a best to compare
//    against, a weight says nothing about effort.
//
// It never overrides a number the athlete set. Theirs is a report; this is a
// guess.
//
// Ported from the Flutter app's `session_rpe.dart`.

import type { SetType } from '../enums.ts';
import { LoadConstants } from '../load/constants.ts';
import { brzycki1rm, roundHalfAwayFromZero } from '../load/load-math.ts';
import { isWorkingSet } from './lift-history.ts';

/**
 * Where a session's RPE came from, so the screen can say.
 *  - `athlete`: they set it. Nothing may move it.
 *  - `taggedSets`: averaged from the per-set RPEs they tagged.
 *  - `intensity`: inferred from how heavy the sets were against their bests.
 *  - `fallback`: neither signal was available.
 */
export const SESSION_RPE_SOURCES = ['athlete', 'taggedSets', 'intensity', 'fallback'] as const;
export type SessionRpeSource = (typeof SESSION_RPE_SOURCES)[number];

/** One set, as the estimate needs it. */
export interface RpeSet {
	exerciseId: string;
	reps: number;
	weightKg: number;
	rpe: number | null;
	type: SetType;
}

export interface SessionRpeEstimate {
	rpe: number;
	source: SessionRpeSource;
}

const clampRpe = (rpe: number) => Math.min(10, Math.max(1, rpe));

/**
 * Estimated-1RM-of-the-set / best-ever, as an RPE. A set whose own e1RM equals
 * the athlete's best WAS a maximal effort, so it anchors at 10; working sets
 * sit around 85-95% of best and feel like 7-9. Linear between, because a 1-10
 * scale does not justify a curve.
 */
const rpeForIntensity = (ratio: number) => roundHalfAwayFromZero(10 - (1 - ratio) * 40);

/**
 * The best guess available for these sets.
 *
 * `bestE1rmKg` is the athlete's best estimated 1RM per exercise: their own
 * history, not a table. Absent for a lift they have never worked, which is
 * exactly when intensity says nothing.
 */
export function estimateSessionRpe(
	sets: Iterable<RpeSet>,
	bestE1rmKg: (exerciseId: string) => number | undefined = () => undefined
): SessionRpeEstimate {
	const working: RpeSet[] = [];
	for (const s of sets) {
		if (isWorkingSet(s.type) && s.reps > 0) working.push(s);
	}
	if (working.length === 0) {
		return { rpe: LoadConstants.defaultSessionRpe, source: 'fallback' };
	}

	const tagged: number[] = [];
	for (const s of working) {
		if (s.rpe !== null) tagged.push(s.rpe);
	}
	if (tagged.length > 0) {
		const mean = tagged.reduce((a, b) => a + b) / tagged.length;
		return { rpe: clampRpe(roundHalfAwayFromZero(mean)), source: 'taggedSets' };
	}

	// Intensity: how close each set got to what this athlete can do.
	const ratios: number[] = [];
	for (const s of working) {
		const best = bestE1rmKg(s.exerciseId);
		if (best === undefined || best <= 0 || s.weightKg <= 0) continue;
		if (s.reps > LoadConstants.e1rmTrustedMaxReps) continue;
		ratios.push(brzycki1rm(s.weightKg, s.reps) / best);
	}
	if (ratios.length === 0) {
		return { rpe: LoadConstants.defaultSessionRpe, source: 'fallback' };
	}
	const mean = ratios.reduce((a, b) => a + b) / ratios.length;
	return { rpe: clampRpe(rpeForIntensity(mean)), source: 'intensity' };
}
