// Tonnage — "what did I move today". The oldest number in lifting and the one
// people ask for first.
//
// It is deliberately NOT the effort proxy the region model splits a session
// by. The two disagree in exactly two places, and both are on purpose; the
// tests below pin the disagreement so it stays a decision rather than a drift.
//
// Ported from the Flutter app's `test/core/strength/session_volume_test.dart`.

import { describe, expect, it } from 'vitest';
import type { SetType } from '../enums.ts';
import { LoadConstants } from '../load/constants.ts';
import {
	doubtfulBelowMinutes,
	formatVolume,
	impossibleBelowMinutes,
	kgMoved,
	suggestedMinutes,
	totalKgMoved,
	type VolumeSetInput
} from './session-volume.ts';

/** Dart's `closeTo(expected, eps)`: |actual - expected| <= eps. */
function expectClose(actual: number, expected: number, eps: number): void {
	expect(Math.abs(actual - expected)).toBeLessThanOrEqual(eps);
}

const bw = 85.0;

function set({
	reps,
	weight = 0,
	type = 'working',
	fraction = 1,
	assisted = null,
	bodyweight = false
}: {
	reps: number;
	weight?: number;
	type?: SetType;
	fraction?: number;
	assisted?: number | null;
	bodyweight?: boolean;
}): VolumeSetInput {
	return {
		reps,
		weightKg: weight,
		type,
		isBodyweight: bodyweight,
		bodyweightFraction: fraction,
		assistedFraction: assisted
	};
}

describe('what counts', () => {
	it('a loaded set is reps times weight, and nothing else', () => {
		expect(kgMoved(set({ reps: 5, weight: 100 }), bw)).toBe(500);
	});

	it('a warm-up is not counted at all', () => {
		// Not discounted — dropped. This follows WeeklyVolume.countsAsHardSet,
		// the rule Trends already counts volume by, so the logger and the charts
		// cannot disagree about what a week held.
		expect(kgMoved(set({ reps: 5, weight: 60, type: 'warmup' }), bw)).toBe(0);
	});

	it('a drop set does count', () => {
		// A drop is excluded from RECORDS, where its weight reflects fatigue
		// from the set before it. It is still stimulus, so it is still tonnage.
		expect(kgMoved(set({ reps: 8, weight: 50, type: 'drop' }), bw)).toBe(400);
	});

	it('a bodyweight set is the share of the athlete it supports', () => {
		// Counting it as zero would report a full calisthenics session as no
		// work at all.
		expect(kgMoved(set({ reps: 8, fraction: 1, bodyweight: true }), bw)).toBe(8 * 85);
		expectClose(
			kgMoved(set({ reps: 8, fraction: 0.65, bodyweight: true }), bw),
			8 * 85 * 0.65,
			0.001
		);
	});

	it('a plate on the dip belt is added to the athlete, not swapped in', () => {
		// The weight field on a bodyweight lift is what was ADDED. Counting the
		// plate alone would make a weighted pull-up lighter than an unweighted
		// one.
		expect(kgMoved(set({ reps: 8, weight: 20, fraction: 1, bodyweight: true }), bw)).toBe(
			8 * (85 + 20)
		);
	});

	it('an athlete who has not given their weight still gets a number', () => {
		expect(kgMoved(set({ reps: 10, bodyweight: true }))).toBe(
			10 * LoadConstants.defaultBodyweightKg
		);
		// Zero is not a bodyweight.
		expect(kgMoved(set({ reps: 10, bodyweight: true }), 0)).toBe(
			10 * LoadConstants.defaultBodyweightKg
		);
	});

	it('an empty set is worth nothing', () => {
		expect(kgMoved(set({ reps: 0, weight: 100 }))).toBe(0);
	});

	it('a loaded lift with nothing typed in it has moved nothing', () => {
		// Not the same question as "weight is zero": a barbell row at zero is a
		// row nobody has filled in. Counted as bodyweight, a three-set squat
		// block showed hundreds of kilograms before a number was typed.
		expect(kgMoved(set({ reps: 5, bodyweight: false }), bw)).toBe(0);
	});
});

describe('where it deliberately differs from the effort proxy', () => {
	it('a machine kilogram is a real kilogram here', () => {
		// The effort proxy scales a leg-press kilo to what it is worth against a
		// squat kilo. Tonnage does not: 200 kg on a sled IS 200 kg moved, and a
		// total that disagrees with arithmetic the athlete can do in their head
		// is a total they stop believing.
		expect(kgMoved(set({ reps: 10, weight: 200 }), bw)).toBe(2000);
	});

	it('a hold is still rep-capped, because the field is seconds', () => {
		// Shared with the effort proxy, and for the same reason: the set schema
		// has no field for a hold, so a 60-second plank arrives as 60 reps.
		const plank = kgMoved(set({ reps: 60, fraction: 0.1, bodyweight: true }), bw);
		expectClose(plank, LoadConstants.bodyweightRepCap * 85 * 0.1, 0.001);
	});

	it('a loaded set is never rep-capped', () => {
		// Nobody logs a 60-rep barbell set by accident.
		expect(kgMoved(set({ reps: 60, weight: 20 }), bw)).toBe(1200);
	});
});

describe('assist machines', () => {
	it('assistance is subtracted, not added', () => {
		const light = kgMoved(set({ reps: 8, weight: 20, assisted: 1 }), bw);
		const heavy = kgMoved(set({ reps: 8, weight: 50, assisted: 1 }), bw);
		expect(light).toBe(8 * (85 - 20));
		expect(heavy).toBeLessThan(light);
	});

	it('a stack heavier than the athlete still moved something', () => {
		const load = kgMoved(set({ reps: 8, weight: 200, assisted: 1 }), bw);
		expect(load).toBeGreaterThan(0);
		expectClose(load, 8 * 85 * LoadConstants.assistedEffortFloor, 0.001);
	});
});

describe('the session total', () => {
	it('adds up the sets that count', () => {
		const total = totalKgMoved(
			[
				set({ reps: 5, weight: 60, type: 'warmup' }),
				set({ reps: 5, weight: 100 }),
				set({ reps: 5, weight: 100 }),
				set({ reps: 8, fraction: 1, bodyweight: true })
			],
			bw
		);
		expect(total).toBe(500 + 500 + 8 * 85);
	});

	it('an empty session is zero, not an error', () => {
		expect(totalKgMoved([])).toBe(0);
	});
});

describe('formatting', () => {
	it('groups thousands', () => {
		expect(formatVolume(1680, { metric: true })).toBe('1,680 kg');
		expect(formatVolume(940, { metric: true })).toBe('940 kg');
	});

	it('switches to tonnes before the row runs out of width', () => {
		// "124,500 kg" is wider than the header has and reads as a phone number.
		expect(formatVolume(124500, { metric: true })).toBe('125 t');
	});

	it('converts for an imperial athlete', () => {
		const lb = formatVolume(1000, { metric: false });
		expect(lb).toBe('2,205 lb');
	});
});

describe('a duration that cannot be true', () => {
	// sRPE is duration x RPE, so the duration is the one fragile input in a
	// currency that is otherwise measured. A real arm session came off a phone
	// as 1 minute and a load of 6.
	//
	// The floor has to catch that WITHOUT firing on someone who genuinely
	// trains fast — supersets everything, no rest, done in twenty minutes.
	// So it is every rep at its quickest with no rest at all: below it the
	// arithmetic does not work, above it the session is merely quick.
	it('the arm session that prompted this is caught', () => {
		// 8+12+12 pushdowns, 16+8+8 curls = 64 reps.
		const sets = [8, 12, 12, 16, 8, 8].map((r) => set({ reps: r, weight: 15, bodyweight: false }));
		expect(impossibleBelowMinutes(sets)).toBe(2);
		// Logged as 1 minute. 64 reps cannot happen in 60 seconds.
		expect(1).toBeLessThan(impossibleBelowMinutes(sets));
	});

	it('a genuinely fast session is never questioned', () => {
		// 20 sets of 10, superset throughout, done in 20 minutes. Real training,
		// and nothing about it should be interrupted.
		const sets: VolumeSetInput[] = [];
		for (let i = 0; i < 20; i++) sets.push(set({ reps: 10, weight: 40, bodyweight: false }));
		expect(impossibleBelowMinutes(sets)).toBeLessThanOrEqual(20);
	});

	it('warm-ups do not raise the floor', () => {
		// They are not counted anywhere else either.
		const working = [set({ reps: 10, weight: 100, bodyweight: false })];
		const withWarmups = [...working];
		for (let i = 0; i < 5; i++) {
			withWarmups.push(set({ reps: 10, weight: 40, type: 'warmup', bodyweight: false }));
		}
		expect(impossibleBelowMinutes(withWarmups)).toBe(impossibleBelowMinutes(working));
	});

	it('an empty session has no floor to fail', () => {
		expect(impossibleBelowMinutes([])).toBe(0);
	});

	it('a clock reading far below a plausible session is doubtful', () => {
		// A leg day logged afterwards: nine sets typed in two minutes, saved as
		// a load of 14. Fine by the rep arithmetic, absurd as a session.
		expect(doubtfulBelowMinutes(9)).toBe(12);
		expect(2).toBeLessThan(doubtfulBelowMinutes(9));
		// Live logging clears it with room to spare: nine sets take 20+ minutes.
		expect(doubtfulBelowMinutes(9)).toBeLessThan(20);
	});

	it('one or two sets can be logged live inside a minute', () => {
		expect(doubtfulBelowMinutes(1)).toBe(0);
		expect(doubtfulBelowMinutes(2)).toBe(0);
		expect(doubtfulBelowMinutes(3)).toBe(4);
	});

	it('the suggestion is a plausible session, not the floor', () => {
		// The floor is what is possible; the offer should be what is likely.
		expect(suggestedMinutes(6)).toBe(15);
		expect(suggestedMinutes(20)).toBe(50);
		expect(suggestedMinutes(0)).toBe(1);
	});
});
