import { describe, expect, it } from 'vitest';
import {
	calorieStatus,
	dayCell,
	dayHeading,
	dayPhrase,
	fieldNumber,
	loggedLine,
	plural,
	proteinStatus,
	referenceText,
	shiftIsoDay,
	waterFromUnits,
	waterInUnits,
	waterText,
	weekHolding,
	weightFromUnits,
	weightText
} from './format.ts';

// Thursday.
const TODAY = '2026-11-26';

describe('a day in words', () => {
	it('names today and yesterday, and gives any other day its weekday', () => {
		expect(dayHeading('2026-11-26', TODAY)).toBe('Today, November 26');
		expect(dayHeading('2026-11-25', TODAY)).toBe('Yesterday, November 25');
		expect(dayHeading('2026-11-24', TODAY)).toBe('Tuesday, November 24');
		expect(dayHeading('2026-03-01', TODAY)).toBe('Sunday, March 1');
		expect(dayPhrase('2026-11-26', TODAY)).toBe('today');
		expect(dayPhrase('2026-11-25', TODAY)).toBe('yesterday');
		expect(dayPhrase('2026-11-24', TODAY)).toBe('Tuesday, November 24');
	});

	it('steps across months and years', () => {
		expect(shiftIsoDay('2026-12-31', 1)).toBe('2027-01-01');
		expect(shiftIsoDay('2026-03-01', -1)).toBe('2026-02-28');
	});

	it('lays a week out from the athlete\'s first day', () => {
		expect(weekHolding(TODAY, 1)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
		expect(weekHolding(TODAY, 7)[0]).toBe('2026-11-22');
		// A Sunday is the last day of a Monday week and the first of a Sunday one.
		expect(weekHolding('2026-11-22', 1)[6]).toBe('2026-11-22');
		expect(weekHolding('2026-11-22', 7)[0]).toBe('2026-11-22');
		expect(dayCell('2026-11-26')).toEqual({ letter: 'T', date: 26, name: 'Thursday, November 26' });
	});
});

describe('water', () => {
	it('is stored in millilitres and read in whole ounces on imperial units', () => {
		expect(waterFromUnits(8, 'imperial')).toBe(237);
		expect(waterInUnits(237, 'imperial')).toBe(8);
		// Eight glasses of 237 ml still read as 64 oz.
		expect(waterInUnits(8 * 237, 'imperial')).toBe(64);
		expect(waterFromUnits(250, 'metric')).toBe(250);
		expect(waterInUnits(1893, 'metric')).toBe(1893);
	});

	it('reads against its target, or alone without one', () => {
		expect(waterText(711, 2602, 'imperial')).toBe('24 of 88 oz');
		expect(waterText(750, 2500, 'metric')).toBe('750 of 2500 ml');
		expect(waterText(711, 0, 'imperial')).toBe('24 oz');
	});
});

describe('weight', () => {
	it('reads to one decimal in the athlete\'s units, and a typed pound value comes back the same', () => {
		expect(weightText(82.5, 'imperial')).toBe('181.9 lb');
		expect(weightText(82.5, 'metric')).toBe('82.5 kg');
		expect(weightText(weightFromUnits(181.4, 'imperial'), 'imperial')).toBe('181.4 lb');
	});

	it('fills a field with no trailing zero, and nothing for nothing', () => {
		expect(fieldNumber(180)).toBe('180');
		expect(fieldNumber(181.44)).toBe('181.4');
		expect(fieldNumber(0)).toBe('');
		expect(fieldNumber(-3)).toBe('');
	});
});

describe('a day against its targets', () => {
	it('says what is left of the calories, or how far over', () => {
		expect(calorieStatus(0, 0)).toBe('No calorie target set');
		expect(calorieStatus(0, 2000)).toBe('Nothing logged yet');
		expect(calorieStatus(1680, 2000)).toBe('320 kcal left');
		expect(calorieStatus(2000, 2000)).toBe('Right on target');
		expect(calorieStatus(2045, 2000)).toBe('45 kcal over');
	});

	it('says how much protein is still to go', () => {
		expect(proteinStatus(40, 0)).toBe('No protein target set');
		expect(proteinStatus(41, 115)).toBe('74 g to go');
		expect(proteinStatus(115, 115)).toBe('Target met');
		expect(proteinStatus(140, 115)).toBe('Target met');
	});

	it('says how a day is read, why, and the one thing that can be said back', () => {
		const watch = { kcal: 2614, from: 'watch' } as const;
		const target = { kcal: 2380, from: 'target' } as const;
		expect(loggedLine({ logged: 'part', by: 'rule', rule: 'part', kcal: 375, yardstick: watch })).toEqual({
			text: 'Looks part-logged: 375 kcal is under half of the 2,614 kcal the watch counted burned. Left out of the averages.',
			action: 'Count as a whole day',
			says: 'whole'
		});
		expect(loggedLine({ logged: 'part', by: 'rule', rule: 'part', kcal: 1100, yardstick: target })).toEqual({
			text: 'Looks part-logged: 1,100 kcal is under half of the 2,380 kcal target. Left out of the averages.',
			action: 'Count as a whole day',
			says: 'whole'
		});
		expect(loggedLine({ logged: 'whole', by: 'rule', rule: 'whole', kcal: 2250, yardstick: watch })).toEqual({
			text: 'Counted as a whole day.',
			action: 'Mark as part-logged',
			says: 'part'
		});
		// With nothing to read it against, the day counts, and can still be marked.
		expect(loggedLine({ logged: 'whole', by: 'rule', rule: 'whole', kcal: 90, yardstick: null })).toMatchObject({ says: 'part' });
	});

	it('says when the day is as the athlete marked it, and offers only to take that back', () => {
		const watch = { kcal: 2614, from: 'watch' } as const;
		expect(loggedLine({ logged: 'whole', by: 'athlete', rule: 'part', kcal: 375, yardstick: watch })).toEqual({
			text: 'Marked as a whole day, so it is in the averages.',
			action: 'Undo',
			says: null
		});
		expect(loggedLine({ logged: 'part', by: 'athlete', rule: 'whole', kcal: 2250, yardstick: watch })).toEqual({
			text: 'Marked as part-logged, so it is left out of the averages.',
			action: 'Undo',
			says: null
		});
	});

	it('reads an amount to reach differently from an amount to stay under', () => {
		expect(referenceText(14, 28, 'reach')).toBe('50%');
		expect(referenceText(28, 28, 'reach')).toBe('reached');
		expect(referenceText(40, 28, 'reach')).toBe('reached');
		expect(referenceText(900, 2300, 'limit')).toBe('39%');
		expect(referenceText(2300, 2300, 'limit')).toBe('100%');
		expect(referenceText(2301, 2300, 'limit')).toBe('over');
	});

	it('counts in the singular and the plural', () => {
		expect(plural(1, 'meal', 'meals')).toBe('1 meal');
		expect(plural(0, 'meal', 'meals')).toBe('0 meals');
	});
});
