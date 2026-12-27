// The effort an imported session is logged at when nobody recorded one, and
// the cost profile it is charged against.
//
// Ported from the Flutter app's `HealthImportService` (`_estimate`,
// `_modalityFor`, `_referenceSpeed`). This is the only place an import invents
// anything, so every row it produces is marked estimated, and one edit hands
// the number back to the athlete for good.

import type { RpeSource, Sport } from '../enums.ts';
import { LoadConstants } from './constants.ts';
import { estimatedRpe } from './load-math.ts';
import type { Modality } from './modality-regions.ts';
import {
	costModalityForRun,
	estimatedRpeFromPace,
	paceIsMeaningfulFor,
	speedMps
} from './pace-effort.ts';

/** Shortest imported workout that becomes a session: below it, a watch started by accident. */
export const MINIMUM_IMPORT_MINUTES = 5;

/**
 * The region-cost profile a session should be charged against: what the
 * provider said, unless the numbers contradict it. A "run" at a walk's heart
 * rate or pace is costed as a walk. The sport the athlete sees is untouched.
 */
export function importedModality(args: {
	sport: Sport;
	declared: Modality | null;
	durationMin: number;
	distanceMeters: number | null;
	avgHeartRate: number | null;
	restingHr: number | null;
	maxHr: number | null;
}): Modality | null {
	if (args.declared !== null) return args.declared;
	if (args.sport !== 'run') return null;
	return costModalityForRun({
		speedMps: speedMps({ meters: args.distanceMeters, durationMin: args.durationMin }),
		avgHeartRate: args.avgHeartRate,
		restingHr: args.restingHr,
		maxHr: args.maxHr
	});
}

/**
 * The best effort estimate available for one session, and what it rests on.
 * Strictly ordered, best evidence first: heart rate, then pace against the
 * athlete's own recent speeds (only where speed tracks effort, and never for a
 * session the numbers say was walked), then a flat default that says so.
 */
export function estimateImportedEffort(args: {
	avgHeartRate: number | null;
	sport: Sport;
	durationMin: number;
	distanceMeters: number | null;
	referenceSpeedMps: number | null;
	modality: Modality | null;
	restingHr: number | null;
	maxHr: number | null;
}): { rpe: number; source: RpeSource } {
	if (args.avgHeartRate !== null && args.avgHeartRate > 0) {
		return {
			rpe: estimatedRpe({
				avgHeartRate: args.avgHeartRate,
				restingHr: args.restingHr,
				maxHr: args.maxHr
			}),
			source: 'heartRate'
		};
	}

	const walked = args.modality === 'walk';
	if (!walked && paceIsMeaningfulFor(args.sport) && args.referenceSpeedMps !== null) {
		const speed = speedMps({ meters: args.distanceMeters, durationMin: args.durationMin });
		if (speed !== null) {
			return {
				rpe: estimatedRpeFromPace({ speedMps: speed, referenceSpeedMps: args.referenceSpeedMps }),
				source: 'pace'
			};
		}
	}

	return {
		rpe:
			args.modality === 'walk'
				? LoadConstants.walkAssumedRpe
				: args.modality === 'runWalk'
					? LoadConstants.runWalkAssumedRpe
					: LoadConstants.importedDefaultRpe,
		source: 'assumed'
	};
}

/**
 * `speed`, if it could set the pace a `sport` session is judged against; null
 * if it was a walk. A walking-pace "run" must not become the reference, or the
 * first real run scores RPE 10 for a jog. Only running has a floor.
 */
export function paceReferenceCandidate(sport: Sport, speed: number | null): number | null {
	if (speed === null) return null;
	if (sport === 'run' && speed < LoadConstants.walkMaxSpeedMps) return null;
	return speed;
}
