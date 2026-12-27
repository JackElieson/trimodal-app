import { describe, expect, it } from 'vitest';
import {
	accountedLength,
	pairLifts,
	PAIR_WITHIN_MINUTES,
	shareWatchMinutes,
	unexplainedAboveMinutes,
	type LoggedLift,
	type WatchLift
} from './session-length.ts';

const MIN = 60_000;
const T = Date.UTC(2026, 8, 15, 23, 0, 0);
const lift = (over: Partial<LoggedLift> = {}): LoggedLift => ({
	id: 's',
	startMs: T,
	loggedMin: 16,
	source: 'clock',
	sets: 6,
	workingSets: 6,
	...over
});
const watch = (over: Partial<WatchLift> = {}): WatchLift => ({
	activityId: 'w',
	startMs: T - 40 * MIN,
	timerSec: 55 * 60,
	elapsedSec: 58 * 60,
	...over
});

describe('how long a clock is believed', () => {
	it('is what the logger could have counted: half an hour around every set', () => {
		expect(unexplainedAboveMinutes(0)).toBe(30);
		expect(unexplainedAboveMinutes(2)).toBe(90);
		expect(unexplainedAboveMinutes(6)).toBe(210);
	});
});

describe('pairing a logged session with the watch', () => {
	it('pairs a session logged during the watch activity', () => {
		expect(pairLifts([lift()], [watch()])).toEqual(new Map([['s', 'w']]));
	});

	it('pairs sets typed in after the watch was stopped, up to the limit', () => {
		const ended = T - 40 * MIN + 58 * MIN;
		const just = lift({ startMs: ended + PAIR_WITHIN_MINUTES * MIN });
		const late = lift({ startMs: ended + (PAIR_WITHIN_MINUTES + 1) * MIN });
		expect(pairLifts([just], [watch()]).get('s')).toBe('w');
		expect(pairLifts([late], [watch()]).size).toBe(0);
	});

	it('takes the nearest activity, and lets pieces of one visit share it', () => {
		const morning = watch({ activityId: 'am', startMs: T - 10 * 60 * MIN });
		const evening = watch({ activityId: 'pm' });
		const pairs = pairLifts(
			[lift({ id: 'a' }), lift({ id: 'b', startMs: T + 20 * MIN }), lift({ id: 'c', startMs: T - 10 * 60 * MIN + 5 * MIN })],
			[morning, evening]
		);
		expect(Object.fromEntries(pairs)).toEqual({ a: 'pm', b: 'pm', c: 'am' });
	});

	it('does not let a clock left running overnight claim the next day\'s activity', () => {
		const forgotten = lift({ loggedMin: 398, sets: 2, workingSets: 2 });
		const nextMorning = watch({ startMs: T + 380 * MIN });
		expect(pairLifts([forgotten], [nextMorning]).size).toBe(0);
	});
});

describe('sharing the watch\'s time', () => {
	it('gives one session the whole visit', () => {
		expect(shareWatchMinutes(55 * 60, [lift()])).toEqual(new Map([['s', 55]]));
	});

	it('splits a visit logged in pieces by their sets', () => {
		const shares = shareWatchMinutes(60 * 60, [
			lift({ id: 'a', sets: 3 }),
			lift({ id: 'b', sets: 3 }),
			lift({ id: 'c', sets: 2, loggedMin: 398 })
		]);
		expect(Object.fromEntries(shares)).toEqual({ a: 23, b: 23, c: 15 });
	});

	it('leaves a typed length out of the split and never hands out less than a minute', () => {
		const shares = shareWatchMinutes(40, [lift({ id: 'typed', source: 'athlete' }), lift({ id: 'a' }), lift({ id: 'b', sets: 0 })]);
		expect(shares.has('typed')).toBe(false);
		expect(shares.get('a')).toBe(1);
		expect(shares.get('b')).toBe(1);
	});
});

describe('what a session is counted as', () => {
	it('never touches a length the athlete typed', () => {
		expect(accountedLength({ session: lift({ source: 'athlete', loggedMin: 398, sets: 2 }), watchMin: 41 })).toEqual({
			durationMin: 398,
			source: 'athlete'
		});
	});

	it('takes the watch over the clock, longer or shorter', () => {
		expect(accountedLength({ session: lift({ loggedMin: 16 }), watchMin: 55 })).toEqual({ durationMin: 55, source: 'watch' });
		expect(accountedLength({ session: lift({ loggedMin: 398, sets: 2 }), watchMin: 41 })).toEqual({
			durationMin: 41,
			source: 'watch'
		});
	});

	it('keeps a clock length the sets can explain', () => {
		expect(accountedLength({ session: lift({ loggedMin: 90, sets: 2, workingSets: 2 }), watchMin: null })).toEqual({
			durationMin: 90,
			source: 'clock'
		});
	});

	it('counts a clock left running at a length the sets can explain, and says it is an estimate', () => {
		expect(accountedLength({ session: lift({ loggedMin: 398, sets: 2, workingSets: 2 }), watchMin: null })).toEqual({
			durationMin: 5,
			source: 'estimate'
		});
		// Warm-ups only: still counted as something.
		expect(accountedLength({ session: lift({ loggedMin: 398, sets: 2, workingSets: 0 }), watchMin: null }).durationMin).toBe(3);
	});
});
