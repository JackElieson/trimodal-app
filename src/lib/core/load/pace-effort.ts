// Estimating how hard an imported session was from its pace, when no
// heart-rate series is available. Calibrated against the athlete's own recent
// speeds, not a population formula. A fallback: heart rate wins whenever there
// is any.
//
// Ported from the Flutter app's `pace_effort.dart`.

import type { Sport } from '../enums.ts';
import { LoadConstants } from './constants.ts';
import { roundHalfAwayFromZero } from './load-math.ts';
import type { Modality } from './modality-regions.ts';

/**
 * Whether pace carries enough intensity signal for `sport`. Cycling is
 * deliberately out: bike speed is dominated by gradient, wind and drafting.
 * Rucking is out for the same reason — the terrain is the workout.
 */
export function paceIsMeaningfulFor(sport: Sport): boolean {
	switch (sport) {
		case 'run':
		case 'swim':
		case 'row':
			return true;
		case 'bike':
		case 'ruck':
		case 'strength':
		case 'other':
			return false;
	}
}

/**
 * A speed in m/s, or null when the pair cannot produce a believable one: no
 * distance, zero duration, or a speed outside the artefact band.
 */
export function speedMps(args: { durationMin: number; meters?: number | null }): number | null {
	const { durationMin, meters } = args;
	if (meters == null || meters <= 0 || durationMin <= 0) return null;
	const speed = meters / (durationMin * 60);
	if (speed < LoadConstants.paceMinSpeedMps) return null;
	if (speed > LoadConstants.paceMaxSpeedMps) return null;
	return speed;
}

/**
 * The speed one sport's efforts are judged against: a high percentile of the
 * athlete's own recent speeds for it. Null without enough history to have a
 * distribution at all.
 */
export function paceReferenceSpeed(recentSpeedsMps: readonly number[]): number | null {
	if (recentSpeedsMps.length < LoadConstants.paceReferenceMinSessions) return null;
	const sorted = [...recentSpeedsMps].sort((a, b) => a - b);
	const index = roundHalfAwayFromZero(
		(sorted.length - 1) * LoadConstants.paceReferencePercentile
	);
	const reference = sorted[index];
	return reference > 0 ? reference : null;
}

/**
 * How hard a session at `speedMps` probably was against the reference speed.
 * Always 1..10. Callers must mark the session estimated with source `pace`.
 */
export function estimatedRpeFromPace(args: {
	speedMps: number;
	referenceSpeedMps: number;
}): number {
	if (args.referenceSpeedMps <= 0) return LoadConstants.importedDefaultRpe;
	const fraction = args.speedMps / args.referenceSpeedMps;
	const rpe = roundHalfAwayFromZero(
		fraction * LoadConstants.paceToRpeSlope + LoadConstants.paceToRpeIntercept
	);
	return rpe < 1 ? 1 : rpe > 10 ? 10 : rpe;
}

/**
 * What a session labelled as running was really made of, or null when the
 * label stands. Heart rate decides when there is any; pace is the fallback and
 * only when the distance is believable. Refusing leaves the session on
 * running's profile, which over-charges a walk — the safer of the two errors.
 *
 * Never touches the sport the athlete sees; this governs only which cost
 * profile the session is charged against.
 */
export function costModalityForRun(args: {
	speedMps?: number | null;
	avgHeartRate?: number | null;
	restingHr?: number | null;
	maxHr?: number | null;
}): Modality | null {
	const rest = args.restingHr ?? LoadConstants.assumedRestingHr;
	const max = args.maxHr ?? LoadConstants.assumedMaxHr;
	const { avgHeartRate, speedMps } = args;

	if (avgHeartRate != null && avgHeartRate > 0 && max > rest) {
		const hrr = (avgHeartRate - rest) / (max - rest);
		if (hrr < LoadConstants.runHrrWalkMax) return 'walk';
		if (hrr < LoadConstants.runHrrMixedMax) return 'runWalk';
		return null;
	}

	if (speedMps == null || speedMps < LoadConstants.distanceTrustMinMps) return null;
	if (speedMps >= LoadConstants.runMinSpeedMps) return null;
	return speedMps < LoadConstants.walkMaxSpeedMps ? 'walk' : 'runWalk';
}
