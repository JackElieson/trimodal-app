// Every sentence of the Balance view, with its numbers worked by hand.

import { describe, expect, it } from 'vitest';
import type { BalanceDay, BurnedMean, KindRow, ScaleCheck, WeekBalance } from '../core/food/balance.ts';
import {
	KIND_LABELS,
	balanceScaleTop,
	burnedDetail,
	burnedLines,
	datedShort,
	dayReadout,
	differenceParts,
	kindLines,
	liftingProteinLines,
	rateText,
	scaleLines,
	sessionsText,
	weekNote,
	weekShortfall
} from './balance-format.ts';

const TODAY = '2026-11-26';
const day = (over: Partial<BalanceDay> = {}): BalanceDay => ({
	day: '2026-11-24',
	logged: null,
	kcal: 0,
	protein: 0,
	proteinMet: false,
	burned: null,
	kind: 'none',
	sessions: [],
	...over
});
const week = (over: Partial<WeekBalance> = {}): WeekBalance => ({
	from: '2026-11-19',
	to: '2026-11-25',
	days: Array.from({ length: 7 }, (_, i) => day({ day: `2026-11-${19 + i}` })),
	counted: 7,
	whole: 0,
	part: 0,
	compared: 0,
	eaten: null,
	burned: null,
	difference: null,
	...over
});
const row = (over: Partial<KindRow> = {}): KindRow => ({
	kind: 'lifting',
	days: 8,
	counted: 8,
	burned: 2900,
	whole: 8,
	eaten: 2113,
	protein: 119,
	logged: 8,
	proteinMet: 2,
	...over
});
const LB_A_WEEK = 0.45359237;

describe('a day named', () => {
	it('carries its year only when that is not this year', () => {
		expect(datedShort('2026-03-13', TODAY)).toBe('Mar 13');
		expect(datedShort('2025-12-30', '2026-01-10')).toBe('Dec 30, 2025');
	});
});

describe('the week\'s difference', () => {
	it('is a number and the side of burned it is on', () => {
		expect(differenceParts(-499)).toEqual({ value: '499', side: 'under burned' });
		expect(differenceParts(400)).toEqual({ value: '400', side: 'over burned' });
		expect(differenceParts(-1234)).toEqual({ value: '1,234', side: 'under burned' });
		expect(differenceParts(0)).toEqual({ value: '0', side: 'the same as burned' });
	});
});

describe('a day\'s sessions', () => {
	it('are named in the order done, with their lengths', () => {
		expect(sessionsText([])).toBe('No session');
		expect(sessionsText([{ sport: 'run', minutes: 36 }, { sport: 'strength', minutes: 45 }])).toBe('Run 36 min, Lift 45 min');
		expect(sessionsText([{ sport: 'other', minutes: 152 }])).toBe('Other 2h32');
	});
});

describe('one day in words', () => {
	it('gives eaten, burned and the difference on a compared day, then what the day held', () => {
		const readout = dayReadout(
			day({
				logged: 'whole',
				kcal: 2500,
				burned: { total: 2900, resting: 2100, active: 800 },
				sessions: [{ sport: 'strength', minutes: 45 }, { sport: 'run', minutes: 30 }]
			})
		);
		expect(readout.figures).toBe('eaten 2,500 kcal · burned 2,900 · 400 under');
		expect(readout.detail).toBe('Lift 45 min, Run 30 min · 2,100 resting, 800 active');
	});

	it('says over, and the same', () => {
		const counted = { total: 2600, resting: null, active: null };
		expect(dayReadout(day({ logged: 'whole', kcal: 3000, burned: counted })).figures).toBe('eaten 3,000 kcal · burned 2,600 · 400 over');
		expect(dayReadout(day({ logged: 'whole', kcal: 2600, burned: counted })).figures).toBe('eaten 2,600 kcal · burned 2,600 · the same');
	});

	it('gives no difference for a part-logged day, and says that it is one', () => {
		const readout = dayReadout(day({ logged: 'part', kcal: 600, burned: { total: 2600, resting: null, active: null } }));
		expect(readout.figures).toBe('eaten 600 kcal, part-logged · burned 2,600');
		// A count with no split says nothing about one.
		expect(readout.detail).toBe('No session');
	});

	it('says what is missing', () => {
		expect(dayReadout(day()).figures).toBe('nothing logged · no count from the watch');
		expect(dayReadout(day({ logged: 'whole', kcal: 2000 })).figures).toBe('eaten 2,000 kcal · no count from the watch');
		expect(dayReadout(day({ burned: { total: 2735, resting: 2205, active: 530 }, sessions: [{ sport: 'run', minutes: 54 }] }))).toEqual({
			figures: 'nothing logged · burned 2,735',
			detail: 'Run 54 min · 2,205 resting, 530 active'
		});
	});
});

describe('under the week\'s chart', () => {
	it('says what the figures are over, and what a grey column is', () => {
		expect(weekNote(week({ eaten: 2200, burned: 2720, difference: -520, compared: 5 }))).toBe(
			'The three figures are means over the 5 whole days the watch has a count for.'
		);
		expect(weekNote(week({ eaten: 2200, burned: 2720, difference: -520, compared: 5, part: 1 }))).toBe(
			'The three figures are means over the 5 whole days the watch has a count for. The grey column is a part-logged day, left out of the figures.'
		);
		expect(weekNote(week({ part: 2 }))).toBe('Grey columns are part-logged days, left out of the figures.');
		expect(weekNote(week())).toBeNull();
	});

	it('says why a week has no figures', () => {
		expect(weekShortfall(week({ eaten: 2200, burned: 2720, difference: -520, compared: 5 }))).toBeNull();
		expect(weekShortfall(week({ counted: 0 }))).toBe('The watch has no count of calories burned for these 7 days.');
		expect(weekShortfall(week())).toBe(
			"None of these 7 days is a whole day the watch has a count for. A week's figures start at 4."
		);
		expect(weekShortfall(week({ compared: 1 }))).toBe(
			"1 of these 7 days is a whole day the watch has a count for. A week's figures start at 4."
		);
		expect(weekShortfall(week({ compared: 3 }))).toBe(
			"3 of these 7 days are whole days the watch has a count for. A week's figures start at 4."
		);
	});

	it('tops the scale at the next 500 over the largest thing drawn, with room above it', () => {
		const burned = (total: number) => day({ burned: { total, resting: null, active: null } });
		// 2,735 x 1.05 = 2,871.75.
		expect(balanceScaleTop([burned(2476), burned(2735)])).toBe(3000);
		// 2,900 x 1.05 = 3,045: a line at 2,900 would sit too near a top of 3,000.
		expect(balanceScaleTop([burned(2900)])).toBe(3500);
		// The largest may be what was eaten: 4,100 x 1.05 = 4,305.
		expect(balanceScaleTop([day({ logged: 'whole', kcal: 4100, burned: { total: 2600, resting: null, active: null } })])).toBe(4500);
		expect(balanceScaleTop([day(), day()])).toBe(500);
	});
});

describe('what the watch counted over four weeks', () => {
	const burned: BurnedMean = { days: 28, total: 2718, resting: 2320, active: 398 };
	const lose = { direction: 'lose' as const, kgPerWeek: LB_A_WEEK, perDay: 500 };
	const none = { direction: 'maintain' as const, kgPerWeek: 0, perDay: null };

	it('names the days it is over and its two parts', () => {
		expect(burnedDetail(burned)).toBe('over 28 days · 2,320 resting, 398 active');
		expect(burnedDetail({ days: 9, total: 2600, resting: null, active: null })).toBe('over 9 days');
		// Half a split is no split.
		expect(burnedDetail({ days: 9, total: 2600, resting: 2100, active: null })).toBe('over 9 days');
		expect(burnedDetail({ days: 9, total: 2600, resting: null, active: 500 })).toBe('over 9 days');
	});

	it('sets the calorie target beside it, and the plan\'s rate as kcal a day', () => {
		expect(burnedLines({ span: 28, counted: 28, burned, target: 2380, plan: lose, units: 'imperial' })).toEqual([
			'The calorie target is 2,380 kcal: 338 under that.',
			'The plan is to lose 1.0 lb a week, which at 3,500 kcal a pound is 500 kcal a day.'
		]);
		expect(burnedLines({ span: 28, counted: 28, burned, target: 3000, plan: none, units: 'imperial' })).toEqual([
			'The calorie target is 3,000 kcal: 282 over that.'
		]);
		expect(burnedLines({ span: 28, counted: 28, burned, target: 2718, plan: none, units: 'metric' })).toEqual([
			'The calorie target is 2,718 kcal: the same.'
		]);
	});

	it('says a gain in the athlete\'s own units, to the quarter', () => {
		expect(
			burnedLines({ span: 28, counted: 28, burned, target: 0, plan: { direction: 'gain', kgPerWeek: 0.25, perDay: 275 }, units: 'metric' })
		).toEqual(['The plan is to gain 0.25 kg a week, which at 7,700 kcal a kilogram is 275 kcal a day.']);
	});

	it('words a rate without inventing a different one', () => {
		expect(rateText(LB_A_WEEK, 'imperial')).toBe('1.0 lb');
		expect(rateText(0.5, 'metric')).toBe('0.5 kg');
		expect(rateText(0.25, 'metric')).toBe('0.25 kg');
		expect(rateText(0.75, 'metric')).toBe('0.75 kg');
		expect(rateText(LB_A_WEEK / 2, 'imperial')).toBe('0.5 lb');
		expect(rateText(LB_A_WEEK * 1.5, 'imperial')).toBe('1.5 lb');
	});

	it('says nothing about a target that is not set or a plan that is to stay level', () => {
		expect(burnedLines({ span: 28, counted: 28, burned, target: 0, plan: none, units: 'imperial' })).toEqual([]);
		// A plan to lose with no rate set has no rate to say.
		expect(
			burnedLines({ span: 28, counted: 28, burned, target: 0, plan: { direction: 'lose', kgPerWeek: 0, perDay: null }, units: 'imperial' })
		).toEqual([]);
	});

	it('says why there is no mean', () => {
		expect(burnedLines({ span: 28, counted: 0, burned: null, target: 2380, plan: lose, units: 'imperial' })).toEqual([
			'The watch has no count of calories burned in these 28 days.'
		]);
		expect(burnedLines({ span: 28, counted: 3, burned: null, target: 2380, plan: lose, units: 'imperial' })).toEqual([
			'The watch has a count for 3 of these 28 days. A mean is given from 7.'
		]);
	});
});

describe('a kind of day', () => {
	it('has a name', () => {
		expect(KIND_LABELS).toEqual({ lifting: 'Lifting days', training: 'Other training days', none: 'Days with no session' });
	});

	it('says what was burned on it and what was eaten', () => {
		expect(kindLines(row())).toEqual(['Burned 2,900 kcal a day.', 'Eaten 2,113 kcal and 119 g of protein a day, over 8 whole days.']);
	});

	it('names the days a mean is over when they are not all of them', () => {
		expect(kindLines(row({ counted: 5 }))[0]).toBe('Burned 2,900 kcal a day, over the 5 the watch has a count for.');
	});

	it('says when there are too few days for a mean', () => {
		expect(kindLines(row({ counted: 0, burned: null }))[0]).toBe('No count from the watch.');
		expect(kindLines(row({ counted: 2, burned: null }))[0]).toBe('The watch has a count for 2; a mean is given from 3.');
		expect(kindLines(row({ whole: 0, eaten: null, protein: null }))[1]).toBe('No whole days of food.');
		expect(kindLines(row({ whole: 1, eaten: null, protein: null }))[1]).toBe('1 whole day of food; a mean is given from 3.');
		expect(kindLines(row({ whole: 2, eaten: null, protein: null }))[1]).toBe('2 whole days of food; a mean is given from 3.');
	});

	it('has no lines when there was no such day', () => {
		expect(kindLines(row({ days: 0, counted: 0, burned: null, whole: 0, eaten: null, protein: null, logged: 0, proteinMet: 0 }))).toEqual([]);
	});
});

describe('protein on lifting days', () => {
	const weight = { day: '2026-11-25', kg: 81.6 };

	it('counts the days the target was met, and sets the mean against body weight', () => {
		// 81.6 kg is 179.9 lb; 119 / 179.897 = 0.66.
		expect(liftingProteinLines(row(), 120, weight, 'imperial')).toEqual([
			'Food is logged on 8 of the 8 lifting days, and the 120 g protein target was met on 2.',
			'119 g a day on lifting days is 0.66 g per pound of body weight, at the 179.9 lb weighed on Nov 25.'
		]);
		// 119 / 81.6 = 1.46.
		expect(liftingProteinLines(row({ logged: 5 }), 120, weight, 'metric')).toEqual([
			'Food is logged on 5 of the 8 lifting days, and the 120 g protein target was met on 2.',
			'119 g a day on lifting days is 1.5 g per kilogram of body weight, at the 81.6 kg weighed on Nov 25.'
		]);
	});

	it('words one lifting day as one', () => {
		const one = { days: 1, logged: 1, protein: null, eaten: null, whole: 1 };
		expect(liftingProteinLines(row({ ...one, proteinMet: 1 }), 120, null, 'metric')).toEqual([
			'Food is logged on the 1 lifting day, and the 120 g protein target was met on it.'
		]);
		expect(liftingProteinLines(row({ ...one, proteinMet: 0 }), 120, null, 'metric')).toEqual([
			'Food is logged on the 1 lifting day, and the 120 g protein target was not met on it.'
		]);
	});

	it('says nothing it has no ground for', () => {
		// No food on any lifting day, no target, no lifting day.
		expect(liftingProteinLines(row({ logged: 0, proteinMet: 0, protein: null }), 120, weight, 'metric')).toEqual([]);
		expect(liftingProteinLines(row({ protein: null }), 0, weight, 'metric')).toEqual([]);
		expect(liftingProteinLines(row({ days: 0, logged: 0, protein: null }), 120, weight, 'metric')).toEqual([]);
		// A mean and no weigh-in recent enough: the count of days only.
		expect(liftingProteinLines(row(), 120, null, 'metric')).toHaveLength(1);
	});
});

describe('against the scale', () => {
	it('says when there is no weigh-in to end on', () => {
		expect(scaleLines({ kind: 'noWeighIn', latest: null }, 'imperial', TODAY)).toEqual(['No weight is logged.']);
		expect(scaleLines({ kind: 'noWeighIn', latest: '2026-03-13' }, 'imperial', TODAY)).toEqual([
			'The latest weigh-in is Mar 13, more than 14 days ago.'
		]);
		expect(scaleLines({ kind: 'noWeighIn', latest: '2025-12-30' }, 'imperial', TODAY)).toEqual([
			'The latest weigh-in is Dec 30, 2025, more than 14 days ago.'
		]);
	});

	it('says when there is none to measure from', () => {
		expect(scaleLines({ kind: 'noEarlier', to: '2026-11-25' }, 'imperial', TODAY)).toEqual([
			'The latest weigh-in is Nov 25. There is none from 3 to 8 weeks before it to measure a change from.'
		]);
	});

	it('says when too few days between them are compared', () => {
		const few = (compared: number): ScaleCheck => ({ kind: 'tooFewDays', from: '2026-10-28', to: '2026-11-25', days: 28, compared, needed: 16 });
		expect(scaleLines(few(3), 'imperial', TODAY)).toEqual([
			'Between the weigh-ins of Oct 28 and Nov 25 there are 3 whole days the watch has a count for, of 28. Setting eaten and burned beside the scale takes 16.'
		]);
		expect(scaleLines(few(1), 'imperial', TODAY)[0]).toContain('there is 1 whole day the watch has a count for, of 28.');
		expect(scaleLines(few(0), 'imperial', TODAY)[0]).toContain('there is no whole day the watch has a count for, of 28.');
	});

	it('sets what eaten less burned comes to beside what the scale read, in pounds', () => {
		const lines = scaleLines(
			{ kind: 'compared', from: '2026-10-28', to: '2026-11-25', days: 28, compared: 26, perDay: -662, measuredKg: -1.4 },
			'imperial',
			TODAY
		);
		// 662 x 28 / 3,500 = 5.30 lb. 1.4 kg is 3.09 lb. They differ by 2.21 lb: x 3,500 / 28 = 276, to the nearest ten.
		expect(lines).toEqual([
			'From Oct 28 to Nov 25, eaten came to 662 kcal a day under burned, over the 26 whole days of those 28 that the watch has a count for.',
			'At 3,500 kcal a pound that is 5.3 lb down over the 28 days. The scale reads 3.1 lb down.',
			'The two differ by 2.2 lb, about 280 kcal a day.'
		]);
	});

	it('says when the two agree, in kilograms', () => {
		// 550 x 28 / 7,700 = 2.0 kg.
		expect(
			scaleLines({ kind: 'compared', from: '2026-10-28', to: '2026-11-25', days: 28, compared: 20, perDay: -550, measuredKg: -2.0 }, 'metric', TODAY)
		).toEqual([
			'From Oct 28 to Nov 25, eaten came to 550 kcal a day under burned, over the 20 whole days of those 28 that the watch has a count for.',
			'At 7,700 kcal a kilogram that is 2.0 kg down over the 28 days. The scale reads 2.0 kg down.',
			'The two agree.'
		]);
	});

	it('says over and up, and a scale that did not move', () => {
		// 300 x 21 / 7,700 = 0.82 kg. The scale moved 0.02: 0.80 apart, x 7,700 / 21 = 293.
		expect(
			scaleLines({ kind: 'compared', from: '2026-11-04', to: '2026-11-25', days: 21, compared: 12, perDay: 300, measuredKg: 0.02 }, 'metric', TODAY)
		).toEqual([
			'From Nov 4 to Nov 25, eaten came to 300 kcal a day over burned, over the 12 whole days of those 21 that the watch has a count for.',
			'At 7,700 kcal a kilogram that is 0.8 kg up over the 21 days. The scale reads no change.',
			'The two differ by 0.8 kg, about 290 kcal a day.'
		]);
	});

	it('says when eaten came to the same as burned', () => {
		const lines = scaleLines(
			{ kind: 'compared', from: '2026-10-28', to: '2026-11-25', days: 28, compared: 20, perDay: 0, measuredKg: 0 },
			'metric',
			TODAY
		);
		expect(lines[0]).toBe('From Oct 28 to Nov 25, eaten came to the same as burned, over the 20 whole days of those 28 that the watch has a count for.');
		expect(lines[1]).toBe('At 7,700 kcal a kilogram that is no change over the 28 days. The scale reads no change.');
		expect(lines[2]).toBe('The two agree.');
	});
});

describe('every line', () => {
	it('states what is there and never says what to do about it', () => {
		const lines = [
			...scaleLines({ kind: 'noWeighIn', latest: null }, 'imperial', TODAY),
			...scaleLines({ kind: 'noWeighIn', latest: '2026-03-13' }, 'imperial', TODAY),
			...scaleLines({ kind: 'noEarlier', to: '2026-11-25' }, 'imperial', TODAY),
			...scaleLines({ kind: 'tooFewDays', from: '2026-10-28', to: '2026-11-25', days: 28, compared: 3, needed: 16 }, 'imperial', TODAY),
			...scaleLines({ kind: 'compared', from: '2026-10-28', to: '2026-11-25', days: 28, compared: 26, perDay: -662, measuredKg: -1.4 }, 'imperial', TODAY),
			...scaleLines({ kind: 'compared', from: '2026-10-28', to: '2026-11-25', days: 28, compared: 26, perDay: 300, measuredKg: 0.02 }, 'metric', TODAY),
			...burnedLines({ span: 28, counted: 28, burned: { days: 28, total: 2718, resting: 2320, active: 398 }, target: 2380, plan: { direction: 'lose', kgPerWeek: LB_A_WEEK, perDay: 500 }, units: 'imperial' }),
			...burnedLines({ span: 28, counted: 3, burned: null, target: 2380, plan: { direction: 'gain', kgPerWeek: 0.25, perDay: 275 }, units: 'metric' }),
			...burnedLines({ span: 28, counted: 0, burned: null, target: 0, plan: { direction: 'maintain', kgPerWeek: 0, perDay: null }, units: 'metric' }),
			...kindLines(row()),
			...kindLines(row({ counted: 2, burned: null, whole: 1, eaten: null, protein: null })),
			...kindLines(row({ counted: 0, burned: null, whole: 0, eaten: null, protein: null })),
			...liftingProteinLines(row(), 120, { day: '2026-11-25', kg: 81.6 }, 'imperial'),
			...liftingProteinLines(row({ days: 1, logged: 1, proteinMet: 0 }), 120, { day: '2026-11-25', kg: 81.6 }, 'metric'),
			weekNote(week({ eaten: 2200, burned: 2720, difference: -520, compared: 5, part: 2 })) ?? '',
			weekShortfall(week()) ?? '',
			weekShortfall(week({ counted: 0 })) ?? '',
			weekShortfall(week({ compared: 3 })) ?? '',
			differenceParts(-520).side,
			dayReadout(day({ logged: 'whole', kcal: 2500, burned: { total: 2900, resting: 2100, active: 800 } })).figures
		];
		expect(lines.length).toBeGreaterThan(25);
		for (const line of lines) {
			expect(line).not.toMatch(/\b(should|try|keep|make sure|aim|worth|need to|remember|don't|great|well done|nice|too much|too little|deficit|surplus)\b/i);
		}
	});
});
