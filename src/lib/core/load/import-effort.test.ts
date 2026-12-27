import { describe, expect, it } from 'vitest';
import { LoadConstants } from './constants.ts';
import { estimateImportedEffort, importedModality, paceReferenceCandidate } from './import-effort.ts';
import { estimatedRpe } from './load-math.ts';

const base = {
	avgHeartRate: null,
	sport: 'run' as const,
	durationMin: 30,
	distanceMeters: 5000,
	referenceSpeedMps: null,
	modality: null,
	restingHr: 50,
	maxHr: 190
};

describe('the effort an imported session is logged at', () => {
	it('goes by heart rate whenever there is one', () => {
		const estimate = estimateImportedEffort({ ...base, avgHeartRate: 150, referenceSpeedMps: 3 });
		expect(estimate).toEqual({ rpe: estimatedRpe({ avgHeartRate: 150, restingHr: 50, maxHr: 190 }), source: 'heartRate' });
	});

	it('falls back to pace against the athlete\'s own speeds, where speed tracks effort', () => {
		expect(estimateImportedEffort({ ...base, referenceSpeedMps: 3 }).source).toBe('pace');
		expect(estimateImportedEffort({ ...base, sport: 'bike', referenceSpeedMps: 8 }).source).toBe('assumed');
		expect(estimateImportedEffort({ ...base, distanceMeters: null, referenceSpeedMps: 3 }).source).toBe('assumed');
	});

	it('does not score a walk against a running pace', () => {
		expect(estimateImportedEffort({ ...base, modality: 'walk', referenceSpeedMps: 3 })).toEqual({
			rpe: LoadConstants.walkAssumedRpe,
			source: 'assumed'
		});
		expect(estimateImportedEffort({ ...base, modality: 'runWalk' }).rpe).toBe(LoadConstants.runWalkAssumedRpe);
		expect(estimateImportedEffort(base)).toEqual({ rpe: LoadConstants.importedDefaultRpe, source: 'assumed' });
	});
});

describe('the cost profile an imported session is charged against', () => {
	const args = { sport: 'run' as const, declared: null, durationMin: 30, distanceMeters: 5000, avgHeartRate: null, restingHr: 50, maxHr: 190 };

	it('keeps what the provider declared', () => {
		expect(importedModality({ ...args, sport: 'other', declared: 'walk' })).toBe('walk');
	});

	it('re-costs a "run" that the heart rate says was walked', () => {
		expect(importedModality({ ...args, avgHeartRate: 85 })).toBe('walk');
		expect(importedModality({ ...args, avgHeartRate: 160 })).toBeNull();
	});

	it('leaves every other sport on its own profile', () => {
		expect(importedModality({ ...args, sport: 'bike', avgHeartRate: 85 })).toBeNull();
	});
});

describe('which speeds may set the pace reference', () => {
	it('keeps a walking-pace run out, and only runs have a floor', () => {
		expect(paceReferenceCandidate('run', 1.2)).toBeNull();
		expect(paceReferenceCandidate('run', 3)).toBe(3);
		expect(paceReferenceCandidate('swim', 1.2)).toBe(1.2);
		expect(paceReferenceCandidate('run', null)).toBeNull();
	});
});
