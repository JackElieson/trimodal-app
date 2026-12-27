// One exercise's past, as the logger's prefill and the exercise detail screen
// read it. The rules that matter here are about *honesty*: a record must be a
// real one, dated to the day it was actually set.
//
// Ported from the Flutter app's `test/core/strength/lift_history_test.dart`.

import { beforeEach, describe, expect, it } from 'vitest';
import type { SetType } from '../enums.ts';
import {
	e1rmSeries,
	forExercise,
	lastPerformance,
	lastPerformedByExercise,
	records,
	repMaxes,
	type HistorySet,
	type LiftEntry
} from './lift-history.ts';

/** Dart's `closeTo(expected, eps)`: |actual - expected| <= eps. */
function expectClose(actual: number | null | undefined, expected: number, eps: number): void {
	expect(actual).toBeTypeOf('number');
	expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(eps);
}

/** Dart's `Iterable.single`: the one element, failing unless there is exactly one. */
function single<T>(items: readonly T[]): T {
	expect(items).toHaveLength(1);
	return items[0];
}

let order = 0;

function set(
	sessionId: string,
	exerciseId: string,
	{
		reps,
		weightKg,
		type = 'working',
		rpe = null
	}: { reps: number; weightKg: number; type?: SetType; rpe?: number | null }
): HistorySet {
	return { sessionId, exerciseId, order: order++, reps, weightKg, rpe, type };
}

// Dart's `DateTime(2026, 7, d, 7, 30)`. JS months are zero-based.
const day = (d: number) => Date.UTC(2026, 6, d, 7, 30);

beforeEach(() => {
	order = 0;
});

describe('forExercise', () => {
	it('keeps one exercise, newest session first', () => {
		const history = forExercise({
			sets: [
				set('s1', 'bench', { reps: 5, weightKg: 80 }),
				set('s1', 'squat', { reps: 5, weightKg: 100 }),
				set('s2', 'bench', { reps: 3, weightKg: 90 })
			],
			sessionStarts: new Map([
				['s1', day(1)],
				['s2', day(8)]
			]),
			exerciseId: 'bench'
		});

		expect(history).toHaveLength(2);
		expect(history[0].sessionId).toBe('s2');
		expect(single(history[0].sets).weightKg).toBe(90);
		expect(history[history.length - 1].sessionId).toBe('s1');
	});

	it('orders the sets within a session the way they were logged', () => {
		// Prefill replays the block, so third-set-first would be wrong.
		const rows = [
			set('s1', 'bench', { reps: 5, weightKg: 60, type: 'warmup' }),
			set('s1', 'bench', { reps: 5, weightKg: 80 }),
			set('s1', 'bench', { reps: 3, weightKg: 90 })
		];
		const history = forExercise({
			sets: [...rows].reverse(), // arrives out of order
			sessionStarts: new Map([['s1', day(1)]]),
			exerciseId: 'bench'
		});

		expect(single(history).sets.map((s) => s.weightKg)).toEqual([60, 80, 90]);
	});

	it('keeps warm-ups — the logger replays the whole block', () => {
		const history = forExercise({
			sets: [
				set('s1', 'bench', { reps: 8, weightKg: 40, type: 'warmup' }),
				set('s1', 'bench', { reps: 5, weightKg: 80 })
			],
			sessionStarts: new Map([['s1', day(1)]]),
			exerciseId: 'bench'
		});

		expect(single(history).sets).toHaveLength(2);
		expect(single(history).sets[0].type).toBe('warmup');
	});

	it('drops a set whose session is missing rather than dating it now', () => {
		// A sync artefact must not invent a training day.
		const history = forExercise({
			sets: [
				set('gone', 'bench', { reps: 5, weightKg: 80 }),
				set('s1', 'bench', { reps: 5, weightKg: 85 })
			],
			sessionStarts: new Map([['s1', day(1)]]),
			exerciseId: 'bench'
		});

		expect(history).toHaveLength(1);
		expect(single(history).sessionId).toBe('s1');
	});

	it('a lift never done reads as no history, not an error', () => {
		expect(
			forExercise({
				sets: [] as HistorySet[],
				sessionStarts: new Map(),
				exerciseId: 'bench'
			})
		).toEqual([]);
		expect(lastPerformance([])).toBeNull();
	});
});

describe('lastPerformedByExercise', () => {
	it('gives each lift its most recent session', () => {
		const last = lastPerformedByExercise({
			sets: [
				set('s1', 'bench', { reps: 5, weightKg: 80 }),
				set('s1', 'squat', { reps: 5, weightKg: 100 }),
				set('s2', 'bench', { reps: 3, weightKg: 90 })
			],
			sessionStarts: new Map([
				['s1', day(1)],
				['s2', day(8)]
			])
		});

		expect(new Set(last.keys())).toEqual(new Set(['bench', 'squat']));
		expect(single(last.get('bench')!.sets).weightKg).toBe(90); // the newer session
		expect(single(last.get('squat')!.sets).weightKg).toBe(100); // its own last day
	});

	it('collects the whole block even when the rows arrive interleaved', () => {
		// The sets stream is one flat list across sessions — a newer session's
		// rows can straddle an older one's.
		const newest1 = set('s2', 'bench', { reps: 5, weightKg: 90 });
		const older = set('s1', 'bench', { reps: 5, weightKg: 80 });
		const newest2 = set('s2', 'bench', { reps: 3, weightKg: 95 });

		const last = lastPerformedByExercise({
			sets: [newest1, older, newest2],
			sessionStarts: new Map([
				['s1', day(1)],
				['s2', day(8)]
			])
		});

		expect(last.get('bench')!.sets.map((s) => s.weightKg)).toEqual([90, 95]);
	});

	it('agrees with forExercise', () => {
		const sets = [
			set('s1', 'bench', { reps: 5, weightKg: 80 }),
			set('s2', 'bench', { reps: 5, weightKg: 60, type: 'warmup' }),
			set('s2', 'bench', { reps: 3, weightKg: 90 })
		];
		const starts = new Map<string, number>();
		const days = new Map<string, number>([...starts, ['s1', day(1)], ['s2', day(8)]]);

		const bulk = lastPerformedByExercise({ sets, sessionStarts: days });
		const one = lastPerformance(forExercise({ sets, sessionStarts: days, exerciseId: 'bench' }));

		expect(bulk.get('bench')?.sessionId).toBe(one?.sessionId);
		expect(bulk.get('bench')?.sets).toEqual(one?.sets);
	});

	it('a lift never logged is simply absent', () => {
		const last = lastPerformedByExercise({
			sets: [set('s1', 'bench', { reps: 5, weightKg: 80 })],
			sessionStarts: new Map([['s1', day(1)]])
		});

		expect(last.get('deadlift')).toBeUndefined();
	});
});

describe('records', () => {
	function history(sets: HistorySet[], days: Map<string, number>): LiftEntry[] {
		return forExercise({ sets, sessionStarts: days, exerciseId: 'bench' });
	}

	it('reads the heaviest, best e1RM, best set and best session', () => {
		const r = records(
			history(
				[
					set('s1', 'bench', { reps: 10, weightKg: 70 }),
					set('s1', 'bench', { reps: 10, weightKg: 70 }),
					set('s2', 'bench', { reps: 2, weightKg: 100 })
				],
				new Map([
					['s1', day(1)],
					['s2', day(8)]
				])
			)
		);

		expect(r.heaviest?.valueKg).toBe(100);
		expect(r.heaviest?.reps).toBe(2);
		expect(r.bestSetVolume?.valueKg).toBe(700); // 70 × 10
		expect(r.bestSessionVolume?.valueKg).toBe(1400); // two sets of 700
		expectClose(r.bestE1rm?.valueKg, 102.9, 0.1); // 100 for a double
		expect(r.sessions).toBe(2);
		expect(r.workingSets).toBe(3);
		expect(r.totalVolumeKg).toBe(1600);
	});

	it('a bodyweight lift keeps the heaviest plate and nothing that needs an external load', () => {
		// The weight column on a pull-up is what was ADDED. Brzycki on a 20 kg
		// plate would call the 1RM 25 kg, and plate x reps is a volume nobody
		// recognises — so only the heaviest plate is a record.
		const entries = forExercise({
			sets: [
				set('s1', 'pull-up', { reps: 8, weightKg: 0 }),
				set('s2', 'pull-up', { reps: 6, weightKg: 20 }),
				set('s2', 'pull-up', { reps: 5, weightKg: 20 })
			],
			sessionStarts: new Map([
				['s1', day(1)],
				['s2', day(8)]
			]),
			exerciseId: 'pull-up'
		});
		const r = records(entries, { isBodyweight: true });

		expect(r.heaviest?.valueKg).toBe(20);
		expect(r.heaviest?.reps).toBe(6);
		expect(r.bestE1rm).toBeNull();
		expect(r.bestSetVolume).toBeNull();
		expect(r.bestSessionVolume).toBeNull();
		expect(r.totalVolumeKg).toBe(0);
		expect(r.sessions).toBe(2);
		expect(r.workingSets).toBe(3);
		expect(repMaxes(entries, { isBodyweight: true }).size).toBe(0);
		expect(e1rmSeries(entries, { isBodyweight: true })).toEqual([]);
	});

	it('ignores warm-ups and drop sets', () => {
		// A drop set's weight describes the fatigue before it, not the lift.
		const r = records(
			history(
				[
					set('s1', 'bench', { reps: 1, weightKg: 200, type: 'warmup' }),
					set('s1', 'bench', { reps: 12, weightKg: 150, type: 'drop' }),
					set('s1', 'bench', { reps: 5, weightKg: 80 })
				],
				new Map([['s1', day(1)]])
			)
		);

		expect(r.heaviest?.valueKg).toBe(80);
		expect(r.workingSets).toBe(1);
		expect(r.totalVolumeKg).toBe(400);
	});

	it('counts an AMRAP and a set taken to failure as work', () => {
		const r = records(
			history(
				[
					set('s1', 'bench', { reps: 8, weightKg: 80, type: 'amrap' }),
					set('s1', 'bench', { reps: 3, weightKg: 90, type: 'failure' })
				],
				new Map([['s1', day(1)]])
			)
		);

		expect(r.workingSets).toBe(2);
		expect(r.heaviest?.valueKg).toBe(90);
	});

	it('will not post an e1RM PR off a high-rep back-off set', () => {
		// 13 reps is past the trusted cap: Brzycki is measuring endurance there,
		// and this set would otherwise out-rank the heavy triple.
		const r = records(
			history(
				[
					set('s1', 'bench', { reps: 3, weightKg: 90 }),
					set('s2', 'bench', { reps: 13, weightKg: 80 })
				],
				new Map([
					['s1', day(1)],
					['s2', day(8)]
				])
			)
		);

		expect(r.bestE1rm?.reps).toBe(3);
		expect(r.bestE1rm?.dateMs).toBe(day(1));
		expect(r.heaviest?.valueKg).toBe(90); // but it still counts as weight moved
		expect(r.workingSets).toBe(2);
	});

	it('a repeated record keeps the day it was first set', () => {
		const r = records(
			history(
				[
					set('s1', 'bench', { reps: 5, weightKg: 100 }),
					set('s2', 'bench', { reps: 5, weightKg: 100 })
				],
				new Map([
					['s1', day(1)],
					['s2', day(15)]
				])
			)
		);

		expect(r.heaviest?.dateMs).toBe(day(1));
	});

	it('bodyweight work counts as training but sets no weight record', () => {
		const r = records(
			forExercise({
				sets: [set('s1', 'pullup', { reps: 10, weightKg: 0 })],
				sessionStarts: new Map([['s1', day(1)]]),
				exerciseId: 'pullup'
			})
		);

		expect(r.sessions).toBe(1);
		expect(r.workingSets).toBe(1);
		expect(r.heaviest).toBeNull(); // zeroes would claim a record that isn't one
		expect(r.bestE1rm).toBeNull();
		expect(r.bestSessionVolume).toBeNull();
	});

	it('a lifter who has only warmed up has no records', () => {
		const r = records(
			history(
				[set('s1', 'bench', { reps: 5, weightKg: 60, type: 'warmup' })],
				new Map([['s1', day(1)]])
			)
		);

		expect(r.heaviest).toBeNull();
		expect(r.sessions).toBe(0);
		expect(r.workingSets).toBe(0);
	});
});

describe('repMaxes', () => {
	it('gives the heaviest set at each rep count, ascending', () => {
		const history = forExercise({
			sets: [
				set('s1', 'bench', { reps: 5, weightKg: 80 }),
				set('s1', 'bench', { reps: 5, weightKg: 85 }),
				set('s1', 'bench', { reps: 1, weightKg: 105 }),
				set('s1', 'bench', { reps: 3, weightKg: 95 })
			],
			sessionStarts: new Map([['s1', day(1)]]),
			exerciseId: 'bench'
		});

		const maxes = repMaxes(history);
		expect([...maxes.keys()]).toEqual([1, 3, 5]);
		expect(maxes.get(1)?.valueKg).toBe(105);
		expect(maxes.get(3)?.valueKg).toBe(95);
		expect(maxes.get(5)?.valueKg).toBe(85);
	});

	it('excludes warm-ups and bodyweight sets', () => {
		const history = forExercise({
			sets: [
				set('s1', 'bench', { reps: 5, weightKg: 120, type: 'warmup' }),
				set('s1', 'bench', { reps: 5, weightKg: 0 }),
				set('s1', 'bench', { reps: 5, weightKg: 80 })
			],
			sessionStarts: new Map([['s1', day(1)]]),
			exerciseId: 'bench'
		});

		expect(repMaxes(history).get(5)?.valueKg).toBe(80);
	});
});

describe('e1rmSeries', () => {
	it('is one point per session, oldest first', () => {
		const history = forExercise({
			sets: [
				set('s1', 'bench', { reps: 5, weightKg: 80 }),
				set('s1', 'bench', { reps: 3, weightKg: 90 }), // the session's best
				set('s2', 'bench', { reps: 5, weightKg: 85 })
			],
			sessionStarts: new Map([
				['s1', day(1)],
				['s2', day(8)]
			]),
			exerciseId: 'bench'
		});

		const points = e1rmSeries(history);
		expect(points).toHaveLength(2);
		expect(points[0].dateMs).toBe(day(1));
		expectClose(points[0].e1rmKg, 95.3, 0.1); // 90 × 3
		expectClose(points[points.length - 1].e1rmKg, 95.6, 0.1); // 85 × 5
	});

	it('a session with nothing trusted contributes no point', () => {
		// A zero would draw a cliff the athlete never lifted.
		const history = forExercise({
			sets: [
				set('s1', 'bench', { reps: 5, weightKg: 80 }),
				set('s2', 'bench', { reps: 5, weightKg: 60, type: 'warmup' }),
				set('s3', 'bench', { reps: 20, weightKg: 40 })
			],
			sessionStarts: new Map([
				['s1', day(1)],
				['s2', day(8)],
				['s3', day(15)]
			]),
			exerciseId: 'bench'
		});

		const points = e1rmSeries(history);
		expect(points).toHaveLength(1);
		expect(single(points).dateMs).toBe(day(1));
	});
});
