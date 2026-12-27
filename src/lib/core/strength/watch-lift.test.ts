import { describe, expect, it } from 'vitest';
import { LoadConstants } from '../load/constants.ts';
import { typicalLiftMinutes, usualLiftRating, watchLiftVerdict } from './watch-lift.ts';

const MIN = 60;

describe('the usual lifting rating', () => {
	it('is the middle of the athlete\'s own ratings', () => {
		expect(usualLiftRating([7, 8, 8, 8, 8, 8, 9, 9, 7])).toBe(8);
		expect(usualLiftRating([9, 5, 6])).toBe(6);
	});

	it('rounds the middle of an even count half up', () => {
		expect(usualLiftRating([6, 7, 8, 9])).toBe(8);
		expect(usualLiftRating([6, 6, 8, 9])).toBe(7);
	});

	it('is not known from fewer than three', () => {
		expect(usualLiftRating([9, 9])).toBeNull();
		expect(usualLiftRating([])).toBeNull();
	});
});

describe('a usual gym visit', () => {
	it('is the middle of the watch\'s plausible ones, leaving out false starts and watches left running', () => {
		const visits = [2 * MIN, 20 * MIN, 25 * MIN, 40 * MIN, 99 * MIN, 101 * MIN];
		expect(typicalLiftMinutes(visits)).toBe(25);
	});

	it('is thirty minutes until there are three to go on', () => {
		expect(typicalLiftMinutes([20 * MIN, 22 * MIN])).toBe(30);
		expect(typicalLiftMinutes([])).toBe(30);
		expect(typicalLiftMinutes([90 * MIN, 95 * MIN, 99 * MIN])).toBe(30);
	});
});

describe('what a watch-only lifting session counts as', () => {
	const usual = { typicalMinutes: 29, usualRating: 8 };

	it('is the watch\'s length at the athlete\'s usual rating', () => {
		expect(watchLiftVerdict({ timerSec: 24.6 * MIN, ...usual })).toEqual({
			counted: true,
			durationMin: 25,
			watchMin: 25,
			rpe: 8,
			rpeSource: 'usual'
		});
	});

	it('is nothing under five minutes', () => {
		expect(watchLiftVerdict({ timerSec: 4 * MIN + 59, ...usual })).toEqual({ counted: false });
		expect(watchLiftVerdict({ timerSec: 5 * MIN, ...usual })).toMatchObject({ counted: true, durationMin: 5 });
	});

	it('counts an hour or more at a usual visit, and remembers what the watch said', () => {
		expect(watchLiftVerdict({ timerSec: 99 * MIN, ...usual })).toMatchObject({ durationMin: 29, watchMin: 99 });
		expect(watchLiftVerdict({ timerSec: 60 * MIN, ...usual })).toMatchObject({ durationMin: 29, watchMin: 60 });
		expect(watchLiftVerdict({ timerSec: 60 * MIN - 1, ...usual })).toMatchObject({ durationMin: 60, watchMin: 60 });
	});

	it('never counts a long one at more than the watch ran', () => {
		expect(watchLiftVerdict({ timerSec: 61 * MIN, typicalMinutes: 90, usualRating: 8 })).toMatchObject({ durationMin: 61 });
	});

	it('falls back to a flat effort, and says so, for an athlete with no ratings to go on', () => {
		expect(watchLiftVerdict({ timerSec: 30 * MIN, typicalMinutes: 30, usualRating: null })).toMatchObject({
			rpe: LoadConstants.importedDefaultRpe,
			rpeSource: 'assumed'
		});
	});
});
