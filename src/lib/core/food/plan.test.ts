import { describe, expect, it } from 'vitest';
import {
	ACTIVITY_LEVELS,
	DEFAULT_PLAN_INPUTS,
	DEFAULT_TARGETS,
	LB_PER_KG,
	ageOn,
	cmOfFeetAndInches,
	feetAndInches,
	rateEnergyPerDay,
	shareOfTarget,
	suggestedCalories,
	suggestedMacros,
	suggestedTargets,
	suggestedWaterOz,
	type PlanInputs
} from './plan.ts';

const TODAY = '2026-11-26';
// Vitto's own test profile: 36 on this day.
const man: PlanInputs = {
	dob: '1990-06-15',
	sex: 'male',
	activityLevel: 'moderately active',
	heightCm: 175,
	weightKg: 82,
	weightGoalKg: 75,
	direction: 'lose',
	changeKgPerWeek: 0.5
};

describe('age', () => {
	it('counts whole years, turning over on the birthday', () => {
		expect(ageOn('1990-06-15', '2026-06-14')).toBe(35);
		expect(ageOn('1990-06-15', '2026-06-15')).toBe(36);
		expect(ageOn('1990-06-15', '2026-05-31')).toBe(35);
		expect(ageOn('1990-06-15', TODAY)).toBe(36);
	});
});

describe('suggested calories', () => {
	it('is resting energy times activity, less the weekly rate, to the nearest 10', () => {
		// 10*82 + 6.25*175 - 5*36 + 5 = 1738.75; * 1.55 = 2695.06; - 0.5*7700/7 = 2145.06.
		expect(suggestedCalories(man, TODAY, false)).toBe(2150);
	});

	it('converts the rate at 3,500 a pound for an athlete on imperial units', () => {
		// Half a pound a week is 250 a day: 2695.06 - 250 = 2445.06.
		const halfPound = { ...man, changeKgPerWeek: 0.5 / LB_PER_KG };
		expect(suggestedCalories(halfPound, TODAY, true)).toBe(2450);
		// A pound a week is exactly 500 a day, not the 498.95 the metric constant would give:
		// 12 * 80.175 + 1102.5 = 2064.6; - 500 = 1564.6, which rounds down where 1565.65 would round up.
		const onTheEdge = { ...man, weightKg: 80.175, activityLevel: 'sedentary' as const, changeKgPerWeek: 1 / LB_PER_KG };
		expect(suggestedCalories(onTheEdge, TODAY, true)).toBe(1560);
		expect(suggestedCalories(onTheEdge, TODAY, false)).toBe(1570);
	});

	it('adds the rate when gaining and ignores it when maintaining', () => {
		expect(suggestedCalories({ ...man, direction: 'gain' }, TODAY, false)).toBe(3250);
		expect(suggestedCalories({ ...man, direction: 'maintain', changeKgPerWeek: 2 }, TODAY, false)).toBe(2700);
	});

	it('uses each sex\'s constant, and "other" sits between the two', () => {
		const still = { ...man, direction: 'maintain' as const, activityLevel: 'sedentary' as const };
		// 1733.75 + 5, - 161, - 78, each * 1.2.
		expect(suggestedCalories(still, TODAY, false)).toBe(2090);
		expect(suggestedCalories({ ...still, sex: 'female' }, TODAY, false)).toBe(1890);
		expect(suggestedCalories({ ...still, sex: 'other' }, TODAY, false)).toBe(1990);
	});

	it('uses the multiplier of every activity level', () => {
		for (const level of ACTIVITY_LEVELS) {
			const got = suggestedCalories({ ...man, direction: 'maintain', activityLevel: level.key }, TODAY, false);
			expect(got).toBe(Math.round((1738.75 * level.multiplier) / 10) * 10);
		}
	});

	it('takes the age as 0 when no date of birth was given', () => {
		// 820 + 1093.75 + 5 = 1918.75; * 1.2 = 2302.5.
		expect(suggestedCalories({ ...man, dob: null, direction: 'maintain', activityLevel: 'sedentary' }, TODAY, false)).toBe(2300);
	});

	it('never suggests under 1200 or over 6000', () => {
		const small: PlanInputs = { ...DEFAULT_PLAN_INPUTS, dob: '1946-01-01', sex: 'female', heightCm: 100, weightKg: 30 };
		expect(suggestedCalories(small, TODAY, false)).toBe(1200);
		const huge: PlanInputs = {
			dob: '2006-01-01',
			sex: 'male',
			activityLevel: 'extra active',
			heightCm: 220,
			weightKg: 300,
			weightGoalKg: 320,
			direction: 'gain',
			changeKgPerWeek: 2
		};
		expect(suggestedCalories(huge, TODAY, false)).toBe(6000);
	});
});

describe('a weekly rate as energy a day', () => {
	it('is counted at 7,700 kcal a kilogram on metric and 3,500 a pound on imperial', () => {
		// 0.5 x 7,700 / 7.
		expect(rateEnergyPerDay(0.5, false)).toBeCloseTo(550, 10);
		// A pound a week: 3,500 / 7.
		expect(rateEnergyPerDay(1 / LB_PER_KG, true)).toBeCloseTo(500, 10);
		// The same half kilogram is 1.10231 lb: x 3,500 / 7 = 551.2, not 550.
		expect(rateEnergyPerDay(0.5, true)).toBeCloseTo(551.155, 3);
		expect(rateEnergyPerDay(0, true)).toBe(0);
	});
});

describe('suggested macros and water', () => {
	it('splits energy a quarter protein, a quarter fat, half carbohydrate', () => {
		// 2150: 537.5/4 = 134.4, 537.5/9 = 59.7, 1075/4 = 268.75.
		expect(suggestedMacros(2150)).toEqual({ protein: 134, fat: 60, carbs: 269 });
		expect(suggestedMacros(1840)).toEqual({ protein: 115, fat: 51, carbs: 230 });
	});

	it('suggests half an ounce of water a pound, to the nearest glass', () => {
		expect(suggestedWaterOz(100)).toBe(112);
		expect(suggestedWaterOz(82)).toBe(88);
		expect(suggestedWaterOz(5)).toBe(8);
		expect(suggestedWaterOz(0)).toBe(0);
	});

	it('fills in every target at once, water in millilitres', () => {
		expect(suggestedTargets(man, TODAY, false)).toEqual({ calories: 2150, protein: 134, fat: 60, carbs: 269, waterMl: 2602 });
	});

	it('starts a fresh install on 2000 kcal, 150 g, 65 g, 250 g and 64 fl oz', () => {
		expect(DEFAULT_TARGETS).toEqual({ calories: 2000, protein: 150, fat: 65, carbs: 250, waterMl: 1893 });
	});
});

describe('height in feet and inches', () => {
	it('never reads as 12 inches', () => {
		expect(feetAndInches(175)).toEqual({ feet: 5, inches: 9 });
		// 182.6 cm is 71.9 inches: 6 ft 0 in.
		expect(feetAndInches(182.6)).toEqual({ feet: 6, inches: 0 });
		expect(cmOfFeetAndInches(5, 9)).toBeCloseTo(175.26);
	});
});

describe('how full a target is', () => {
	it('fills a bar from 0 to 1 and no further', () => {
		expect(shareOfTarget(500, 2000)).toBe(0.25);
		expect(shareOfTarget(2500, 2000)).toBe(1);
		expect(shareOfTarget(500, 0)).toBe(0);
		expect(shareOfTarget(-5, 100)).toBe(0);
	});
});
