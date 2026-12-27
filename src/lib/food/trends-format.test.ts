import { describe, expect, it } from 'vitest';
import { isIsoMonth, monthBounds } from '../core/days.ts';
import type { Finding } from '../core/food/trends.ts';
import {
	PART_RULE,
	againstTarget,
	calorieScaleTop,
	changeText,
	chartPointText,
	findingText,
	fullDate,
	goalText,
	markLegend,
	markName,
	monthGrid,
	monthOf,
	monthTitle,
	rangeLabel,
	runLength,
	shiftMonth,
	shortDate,
	stretchText,
	weekdayDate,
	weekNote,
	weekdayHeads,
	weekdayLetter,
	weightNoteLines,
	whole
} from './trends-format.ts';

const say = (finding: Finding, units: 'imperial' | 'metric' = 'imperial') => findingText(finding, units);

describe('dates and numbers', () => {
	it('writes a day short, with its weekday, and in full', () => {
		expect(shortDate('2026-11-04')).toBe('Nov 4');
		expect(weekdayDate('2026-11-24')).toBe('Tue, Nov 24');
		expect(fullDate('2026-11-24')).toBe('Tuesday, November 24');
		expect(weekdayLetter('2026-11-26')).toBe('T');
		expect(weekdayLetter('2026-11-29')).toBe('S');
	});

	it('groups thousands', () => {
		expect(whole(1840)).toBe('1,840');
		expect(whole(2166.5)).toBe('2,167');
		expect(whole(95)).toBe('95');
	});

	it('counts days', () => {
		expect(runLength(1)).toBe('1 day');
		expect(runLength(12)).toBe('12 days');
	});
});

describe('an average against its target', () => {
	it('says how far over or under, or that it is on it', () => {
		expect(againstTarget(1960, 1840)).toBe('120 over target');
		expect(againstTarget(1760, 1840)).toBe('80 under target');
		expect(againstTarget(1840, 1840)).toBe('on target');
		expect(againstTarget(96, 120, ' g')).toBe('24 g under target');
		expect(againstTarget(3200, 2000)).toBe('1,200 over target');
	});

	it('says nothing without a target', () => {
		expect(againstTarget(1960, 0)).toBeNull();
	});
});

describe('a change in weight', () => {
	it('gives the direction, the amount in the athlete\'s units, and the day it is measured from', () => {
		expect(changeText({ kg: -1, since: '2026-11-19' }, 'metric')).toBe('down 1.0 kg since Nov 19');
		// 1 kg is 2.20462 lb.
		expect(changeText({ kg: -1, since: '2026-11-19' }, 'imperial')).toBe('down 2.2 lb since Nov 19');
		expect(changeText({ kg: 0.4, since: '2026-10-27' }, 'metric')).toBe('up 0.4 kg since Oct 27');
	});

	it('calls a change that shows as 0.0 no change', () => {
		expect(changeText({ kg: 0.02, since: '2026-11-19' }, 'imperial')).toBe('the same as on Nov 19');
		expect(changeText({ kg: -0.04, since: '2026-11-19' }, 'metric')).toBe('the same as on Nov 19');
		// 0.03 kg is 0.07 lb, which shows as 0.1.
		expect(changeText({ kg: 0.03, since: '2026-11-19' }, 'imperial')).toBe('up 0.1 lb since Nov 19');
	});
});

describe('the sentence for a finding', () => {
	it('states a weight change, with the month when there is one', () => {
		const week = { kg: -0.5, since: '2026-11-18' };
		expect(say({ kind: 'weight', week, month: null })).toBe('Weight is down 1.1 lb since Nov 18.');
		expect(say({ kind: 'weight', week, month: { kg: -2, since: '2026-10-26' } })).toBe(
			'Weight is down 1.1 lb since Nov 18, and down 4.4 lb since Oct 26.'
		);
		expect(say({ kind: 'weight', week: { kg: 0, since: '2026-11-18' }, month: null }, 'metric')).toBe(
			'Weight is the same as on Nov 18.'
		);
	});

	it('states a figure against the usual with both numbers', () => {
		expect(say({ kind: 'calories', pct: -25, current: 1500, usual: 2000 })).toBe(
			'Calories are 25% below your usual: 1,500 a day, against 2,000 over the 30 days before.'
		);
		expect(say({ kind: 'calories', pct: 15.4, current: 2308, usual: 2000 })).toBe(
			'Calories are 15% above your usual: 2,308 a day, against 2,000 over the 30 days before.'
		);
		expect(say({ kind: 'protein', pct: 18.2, current: 130, usual: 110 })).toBe(
			'Protein is 18% above your usual: 130 g a day, against 110 g over the 30 days before.'
		);
		expect(say({ kind: 'water', pct: -50 })).toBe('Water is 50% below your usual.');
		expect(say({ kind: 'water', pct: 21 })).toBe('Water is 21% above your usual.');
	});

	it('counts the days on target, on the side that suits the plan', () => {
		expect(say({ kind: 'onTarget', days: 6, calories: { hits: 4, side: 'atOrUnder' }, protein: { hits: 5 } })).toBe(
			'Calories were at or under target on 4 of 6 whole days, and the protein target was met on 5.'
		);
		expect(say({ kind: 'onTarget', days: 6, calories: { hits: 4, side: 'atOrOver' }, protein: null })).toBe(
			'Calories were at or over target on 4 of 6 whole days.'
		);
		expect(say({ kind: 'onTarget', days: 1, calories: null, protein: { hits: 0 } })).toBe(
			'The protein target was met on 0 of 1 whole day.'
		);
	});

	it('states runs and firsts', () => {
		expect(say({ kind: 'loggingRun', days: 12 })).toBe('Food has been logged 12 days in a row.');
		expect(say({ kind: 'proteinRunFirst', days: 7 })).toBe('The protein target has been met 7 days in a row, for the first time.');
		expect(say({ kind: 'daysLoggedFirst', days: 30 })).toBe('Food has now been logged on 30 days.');
	});

	it('says why a week is not averaged, and counts its days out', () => {
		expect(say({ kind: 'tooFewDays', whole: 2, part: 3, needed: 4 })).toBe(
			'2 of the last 7 days are whole days, and 3 are part-logged. The averages and the comparison with your usual start at 4 whole days.'
		);
		expect(say({ kind: 'tooFewDays', whole: 1, part: 1, needed: 4 })).toBe(
			'1 of the last 7 days is a whole day, and 1 is part-logged. The averages and the comparison with your usual start at 4 whole days.'
		);
		expect(say({ kind: 'tooFewDays', whole: 3, part: 0, needed: 4 })).toBe(
			'3 of the last 7 days are whole days. The averages and the comparison with your usual start at 4 whole days.'
		);
		expect(say({ kind: 'tooFewDays', whole: 0, part: 2, needed: 4 })).toBe(
			'None of the last 7 days is a whole day, and 2 are part-logged. The averages and the comparison with your usual start at 4 whole days.'
		);
	});

	it('says why nothing is compared with the usual', () => {
		expect(say({ kind: 'noUsual', whole: 3, needed: 7 })).toBe(
			'There is no usual to compare with yet: that takes 7 whole days in the 30 before this week, and there are 3.'
		);
		expect(say({ kind: 'noUsual', whole: 1, needed: 7 })).toContain('there is 1.');
	});

	it('never tells the athlete what to do', () => {
		const findings: Finding[] = [
			{ kind: 'weight', week: { kg: -2, since: '2026-11-18' }, month: null },
			{ kind: 'calories', pct: -40, current: 1200, usual: 2000 },
			{ kind: 'protein', pct: -30, current: 70, usual: 100 },
			{ kind: 'water', pct: -60 },
			{ kind: 'onTarget', days: 7, calories: { hits: 0, side: 'atOrUnder' }, protein: { hits: 0 } },
			{ kind: 'loggingRun', days: 40 },
			{ kind: 'tooFewDays', whole: 1, part: 4, needed: 4 },
			{ kind: 'tooFewDays', whole: 0, part: 0, needed: 4 },
			{ kind: 'noUsual', whole: 0, needed: 7 },
			{ kind: 'proteinRunFirst', days: 30 },
			{ kind: 'daysLoggedFirst', days: 30 }
		];
		for (const finding of findings) {
			expect(say(finding)).not.toMatch(/\b(should|try|keep|make sure|aim|worth|need to|remember|don't|great|well done|nice)\b/i);
		}
	});
});

describe('the calorie chart', () => {
	it('tops out at the next 500 over the largest day', () => {
		expect(calorieScaleTop(2740, 0)).toBe(3000);
		expect(calorieScaleTop(3000, 0)).toBe(3000);
		expect(calorieScaleTop(0, 0)).toBe(500);
	});

	it('keeps the target a fifth below the top at least', () => {
		// 1840 x 1.25 = 2300, so 2500.
		expect(calorieScaleTop(1500, 1840)).toBe(2500);
		expect(calorieScaleTop(1500, 2000)).toBe(2500);
		expect(calorieScaleTop(4100, 2000)).toBe(4500);
	});
});

describe('the calendar', () => {
	it('names what a mark stands for, by the side that suits the plan', () => {
		expect(markName('met', 'atOrUnder')).toBe('at or under the calorie target');
		expect(markName('missed', 'atOrUnder')).toBe('over the calorie target');
		expect(markName('met', 'atOrOver')).toBe('at or over the calorie target');
		expect(markName('missed', 'atOrOver')).toBe('under the calorie target');
		expect(markName('logged', 'atOrOver')).toBe('food logged');
		// A part-logged day is on neither side, whatever the plan.
		expect(markName('part', 'atOrUnder')).toBe('part-logged');
		expect(markName('part', 'atOrOver')).toBe('part-logged');
		expect(markName(null, 'atOrUnder')).toBe('nothing logged');
	});

	it('gives the key for the marks that can appear', () => {
		const part = { mark: 'part', label: 'Part-logged' };
		expect(markLegend('atOrUnder', true)).toEqual([
			{ mark: 'met', label: 'At or under target' },
			{ mark: 'missed', label: 'Over target' },
			part
		]);
		expect(markLegend('atOrOver', true)).toEqual([
			{ mark: 'met', label: 'At or over target' },
			{ mark: 'missed', label: 'Under target' },
			part
		]);
		// With no target a day can still be part-logged: the watch's count is the yardstick.
		expect(markLegend('atOrOver', false)).toEqual([{ mark: 'logged', label: 'Food logged' }, part]);
	});

	it('says what the week\'s averages are over, and what its grey columns are', () => {
		expect(weekNote({ wholeDays: 5, loggedDays: 5, avgCalories: 2000 })).toBe('The two averages are over the 5 whole days.');
		expect(weekNote({ wholeDays: 5, loggedDays: 7, avgCalories: 2000 })).toBe(
			'The two averages are over the 5 whole days. Grey columns are part-logged days, left out of the averages and the counts.'
		);
		expect(weekNote({ wholeDays: 4, loggedDays: 5, avgCalories: 2000 })).toBe(
			'The two averages are over the 4 whole days. The grey column is a part-logged day, left out of the averages and the counts.'
		);
		// No averages to speak of, and nothing grey: nothing to say.
		expect(weekNote({ wholeDays: 2, loggedDays: 2, avgCalories: null })).toBeNull();
		expect(weekNote({ wholeDays: 2, loggedDays: 4, avgCalories: null })).toBe(
			'Grey columns are part-logged days, left out of the averages and the counts.'
		);
	});

	it('states the rule a day is read by without telling anyone what to eat or log', () => {
		expect(PART_RULE).toContain('under half of what the watch counted burned that day');
		expect(PART_RULE).not.toMatch(/\b(should|try|keep|make sure|aim|worth|need to|remember|don't)\b/i);
	});

	it('names and steps months', () => {
		expect(monthOf('2026-11-26')).toBe('2026-11');
		expect(monthTitle('2026-11')).toBe('November 2026');
		expect(shiftMonth('2026-11', 1)).toBe('2026-12');
		expect(shiftMonth('2026-12', 1)).toBe('2027-01');
		expect(shiftMonth('2026-01', -1)).toBe('2025-12');
	});

	it('knows a month from something else, and where it starts and ends', () => {
		expect(isIsoMonth('2026-11')).toBe(true);
		expect(isIsoMonth('2026-13')).toBe(false);
		expect(isIsoMonth('2026-1')).toBe(false);
		expect(isIsoMonth('2026-11-26')).toBe(false);
		expect(isIsoMonth(null)).toBe(false);
		expect(monthBounds('2026-11')).toEqual({ first: '2026-11-01', last: '2026-11-30' });
		expect(monthBounds('2026-02')).toEqual({ first: '2026-02-01', last: '2026-02-28' });
		expect(monthBounds('2028-02')).toEqual({ first: '2028-02-01', last: '2028-02-29' });
		expect(monthBounds('2026-12')).toEqual({ first: '2026-12-01', last: '2026-12-31' });
	});

	it('lays a month out in whole weeks from the athlete\'s first day', () => {
		// November 2026 starts on a Sunday and has 30 days.
		const sundayFirst = monthGrid('2026-11', 7);
		expect(sundayFirst).toHaveLength(35);
		expect(sundayFirst[0]).toBe('2026-11-01');
		expect(sundayFirst[29]).toBe('2026-11-30');
		expect(sundayFirst.slice(30)).toEqual([null, null, null, null, null]);

		const mondayFirst = monthGrid('2026-11', 1);
		expect(mondayFirst).toHaveLength(42);
		expect(mondayFirst.slice(0, 7)).toEqual([null, null, null, null, null, null, '2026-11-01']);
		expect(mondayFirst[35]).toBe('2026-11-30');

		// February 2027 starts on a Monday and is exactly four weeks.
		expect(monthGrid('2027-02', 1)).toHaveLength(28);
		expect(monthGrid('2027-02', 1)[0]).toBe('2027-02-01');
	});

	it('heads the columns from the same day', () => {
		expect(weekdayHeads(7).map((h) => h.letter).join('')).toBe('SMTWTFS');
		expect(weekdayHeads(1).map((h) => h.name)[0]).toBe('Monday');
		expect(weekdayHeads(1).map((h) => h.letter).join('')).toBe('MTWTFSS');
	});
});

describe('the weight chart', () => {
	it('labels its ranges', () => {
		expect(rangeLabel(30)).toBe('30 days');
		expect(rangeLabel(0)).toBe('All');
	});

	it('says what a point is: a reading, or the mean of several', () => {
		expect(chartPointText({ from: '2026-11-24', to: '2026-11-24', kg: 82.5, readings: 1 }, 'imperial')).toBe('Nov 24: 181.9 lb');
		expect(chartPointText({ from: '2026-11-18', to: '2026-11-24', kg: 82.5, readings: 5 }, 'metric')).toBe(
			'Nov 18 to Nov 24: 82.5 kg, the mean of 5 readings'
		);
	});

	it('says so when its points are means', () => {
		expect(stretchText(1)).toBeNull();
		expect(stretchText(7)).toBe('There are too many readings to draw one by one, so each point is the mean of a week of them.');
		expect(stretchText(30)).toContain('the mean of 30 days of them');
	});

	it('states what the last week shows beside the month before', () => {
		expect(weightNoteLines(null, 'metric')).toEqual([]);
		expect(weightNoteLines({ shiftKg: -1.4, steady: null }, 'metric')).toEqual(['The last 7 days average 1.4 kg below the 30 days before.']);
		expect(weightNoteLines({ shiftKg: 0.5, steady: { spreadKg: 0.3, readings: 4 } }, 'imperial')).toEqual([
			'The last 7 days average 1.1 lb above the 30 days before.',
			'The 4 readings of the last 7 days are within 0.7 lb of each other.'
		]);
		expect(weightNoteLines({ shiftKg: null, steady: { spreadKg: 0, readings: 2 } }, 'metric')).toEqual([
			'The 2 readings of the last 7 days are within 0.0 kg of each other.'
		]);
	});

	it('sets the latest reading against the goal', () => {
		expect(goalText(82.5, 77, 'metric')).toBe('5.5 kg above the goal of 77.0 kg');
		expect(goalText(75, 77, 'metric')).toBe('2.0 kg below the goal of 77.0 kg');
		expect(goalText(77.02, 77, 'metric')).toBe('At the goal of 77.0 kg');
		expect(goalText(82.5, 0, 'metric')).toBeNull();
		// 82.5 kg is 181.9 lb; 77.11 kg is 170.0 lb.
		expect(goalText(82.5, 77.11, 'imperial')).toBe('11.9 lb above the goal of 170.0 lb');
	});
});
