// Guessing how hard a lifting session was.
//
// sRPE is `duration x RPE`, so this number is half the load — and it opened at
// a flat 7 that almost nobody changes. A default nobody corrects is not a
// measurement, it is a constant with a slider next to it.
//
// Ported from the Flutter app's `test/core/strength/session_rpe_test.dart`.

import { describe, expect, it } from 'vitest';
import type { SetType } from '../enums.ts';
import { estimateSessionRpe, type RpeSet } from './session-rpe.ts';

function set({
	id = 'back-squat',
	reps = 5,
	weight = 100,
	rpe = null,
	type = 'working'
}: { id?: string; reps?: number; weight?: number; rpe?: number | null; type?: SetType } = {}): RpeSet {
	return { exerciseId: id, reps, weightKg: weight, rpe, type };
}

/** Dart's `bestE1rmKg: {...}` map, as the lookup the TypeScript API takes. */
function bests(entries: Record<string, number>): (exerciseId: string) => number | undefined {
	const byId = new Map(Object.entries(entries));
	return (exerciseId) => byId.get(exerciseId);
}

describe('what the athlete said', () => {
	it('tagged set RPEs are the strongest signal there is', () => {
		const e = estimateSessionRpe([set({ rpe: 8 }), set({ rpe: 9 }), set({ rpe: 10 })]);
		expect(e.rpe).toBe(9);
		expect(e.source).toBe('taggedSets');
	});

	it('they beat intensity, which is only ever inferred', () => {
		const e = estimateSessionRpe([set({ rpe: 5, weight: 140 })], bests({ 'back-squat': 150 }));
		expect(e.rpe).toBe(5);
		expect(e.source).toBe('taggedSets');
	});

	it('a warm-up RPE does not describe the session', () => {
		const e = estimateSessionRpe([set({ rpe: 2, type: 'warmup' }), set({ rpe: 9 })]);
		expect(e.rpe).toBe(9);
	});
});

describe('how heavy it was for this athlete', () => {
	it('near a best is a hard session', () => {
		// 5 at 140 estimates ~158, against a 160 best: about as hard as it gets.
		const e = estimateSessionRpe([set({ reps: 5, weight: 140 })], bests({ 'back-squat': 160 }));
		expect(e.source).toBe('intensity');
		expect(e.rpe).toBeGreaterThanOrEqual(9);
	});

	it('well under a best is an easy one', () => {
		const e = estimateSessionRpe([set({ reps: 5, weight: 90 })], bests({ 'back-squat': 200 }));
		expect(e.source).toBe('intensity');
		expect(e.rpe).toBeLessThan(7);
	});

	it('the same weight means different things to different people', () => {
		// The whole reason a weight alone cannot be read as effort.
		const heavy = () => set({ reps: 5, weight: 100 });
		const strong = estimateSessionRpe([heavy()], bests({ 'back-squat': 220 }));
		const newer = estimateSessionRpe([heavy()], bests({ 'back-squat': 115 }));
		expect(newer.rpe).toBeGreaterThan(strong.rpe);
	});

	it('a rep count Brzycki cannot carry is left out', () => {
		const e = estimateSessionRpe([set({ reps: 25, weight: 60 })], bests({ 'back-squat': 160 }));
		expect(e.source).toBe('fallback');
	});
});

describe('when there is nothing to go on', () => {
	it('a first-ever session falls back and says so', () => {
		// No tagged RPEs and no history: a weight says nothing about effort.
		const e = estimateSessionRpe([set()]);
		expect(e.source).toBe('fallback');
		expect(e.rpe).toBe(7);
	});

	it('an empty session is the fallback, not a crash', () => {
		const e = estimateSessionRpe([]);
		expect(e.source).toBe('fallback');
	});

	it('a bodyweight session has no intensity to read', () => {
		const e = estimateSessionRpe(
			[set({ id: 'pull-up', weight: 0, reps: 8 })],
			bests({ 'back-squat': 160 })
		);
		expect(e.source).toBe('fallback');
	});
});

it('the guess stays on the scale', () => {
	for (const ratio of [0.1, 0.5, 0.9, 1.0, 1.4]) {
		const e = estimateSessionRpe(
			[set({ reps: 1, weight: 100 * ratio })],
			bests({ 'back-squat': 100 })
		);
		// Dart's `inInclusiveRange(1, 10)`.
		expect(e.rpe, `${ratio}`).toBeGreaterThanOrEqual(1);
		expect(e.rpe, `${ratio}`).toBeLessThanOrEqual(10);
	}
});
