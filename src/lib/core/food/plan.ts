// The daily targets, and the calculator that suggests them.
//
// Ported from Vitto (`custom_functions.dart`, `nutrition_plan_screen.dart`).
// A suggestion is only ever a suggestion: the targets the day is drawn against
// are the athlete's own numbers, kept beside what was last suggested.

import { roundWhole } from './nutrients.ts';

export const LB_PER_KG = 2.20462;
export const ML_PER_FL_OZ = 29.5735;
export const CM_PER_INCH = 2.54;

export const PLAN_SEXES = ['male', 'female', 'other'] as const;
export type PlanSex = (typeof PLAN_SEXES)[number];

export const WEIGHT_DIRECTIONS = ['lose', 'maintain', 'gain'] as const;
export type WeightDirection = (typeof WEIGHT_DIRECTIONS)[number];

export const ACTIVITY_LEVELS = [
	{
		key: 'sedentary',
		label: 'Sedentary',
		multiplier: 1.2,
		description: 'Desk job and no real exercise. Errands and housework count as nothing here.'
	},
	{
		key: 'lightly active',
		label: 'Lightly active',
		multiplier: 1.375,
		description: 'Exercise one to three days a week, or a job spent mostly on your feet.'
	},
	{
		key: 'moderately active',
		label: 'Moderately active',
		multiplier: 1.55,
		description:
			'Exercise three to five days a week. The usual pick for someone training regularly around a desk job.'
	},
	{
		key: 'very active',
		label: 'Very active',
		multiplier: 1.725,
		description: 'Hard exercise six or seven days a week, or steady physical work like trades or nursing.'
	},
	{
		key: 'extra active',
		label: 'Extra active',
		multiplier: 1.9,
		description:
			'Training twice a day, or hard labour on top of training. Rare: if unsure, you are the tier below.'
	}
] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number]['key'];
export const ACTIVITY_KEYS = ACTIVITY_LEVELS.map((level) => level.key) as readonly ActivityLevel[];

export function activityLevel(key: string): (typeof ACTIVITY_LEVELS)[number] {
	return ACTIVITY_LEVELS.find((level) => level.key === key) ?? ACTIVITY_LEVELS[0];
}

/** The daily targets a day is drawn against. Water is in millilitres. */
export interface Targets {
	calories: number;
	protein: number;
	fat: number;
	carbs: number;
	waterMl: number;
}

/** What a fresh install starts on: 2000 kcal, 150 g, 65 g, 250 g, 64 fl oz. */
export const DEFAULT_TARGETS: Targets = {
	calories: 2000,
	protein: 150,
	fat: 65,
	carbs: 250,
	waterMl: roundWhole(64 * ML_PER_FL_OZ)
};

/** The body facts and the goal the calculator works from. */
export interface PlanInputs {
	/** `YYYY-MM-DD`, or null when not given. */
	dob: string | null;
	sex: PlanSex;
	activityLevel: ActivityLevel;
	heightCm: number;
	weightKg: number;
	weightGoalKg: number;
	direction: WeightDirection;
	/** The rate of change aimed for, in kilograms a week. Ignored when maintaining. */
	changeKgPerWeek: number;
}

export const DEFAULT_PLAN_INPUTS: PlanInputs = {
	dob: null,
	sex: 'other',
	activityLevel: 'sedentary',
	heightCm: 0,
	weightKg: 0,
	weightGoalKg: 0,
	direction: 'maintain',
	changeKgPerWeek: 0
};

/** Age in whole years on `today` (both `YYYY-MM-DD`). */
export function ageOn(dob: string, today: string): number {
	const [by, bm, bd] = dob.split('-').map(Number);
	const [ty, tm, td] = today.split('-').map(Number);
	let years = ty - by;
	if (tm < bm || (tm === bm && td < bd)) years--;
	return years;
}

const SEX_CONSTANT: Record<PlanSex, number> = { male: 5, female: -161, other: -78 };

/** The energy a kilogram, or a pound, of body weight is counted as. Vitto's two figures. */
export const KCAL_PER_KG = 7700;
export const KCAL_PER_LB = 3500;

/**
 * What a weekly rate of change (kilograms a week) comes to in kcal a day,
 * unsigned. The two constants do not quite agree (3,500 a pound is 7,716 a
 * kilogram), so each athlete is counted in the units they read.
 */
export const rateEnergyPerDay = (kgPerWeek: number, imperial: boolean): number =>
	imperial ? (kgPerWeek * LB_PER_KG * KCAL_PER_LB) / 7 : (kgPerWeek * KCAL_PER_KG) / 7;

/**
 * Suggested daily energy: Mifflin-St Jeor resting energy, times the activity
 * multiplier, moved by the weekly rate of change, held to 1200..6000 and
 * rounded to the nearest 10.
 *
 * The rate is converted at 3,500 kcal a pound for an athlete on imperial units
 * and 7,700 a kilogram on metric, exactly as Vitto does, so the same typed
 * rate suggests the same number here as it did there. With no date of birth
 * the age is taken as 0, which is also what Vitto does.
 */
export function suggestedCalories(inputs: PlanInputs, today: string, imperial: boolean): number {
	const age = inputs.dob ? ageOn(inputs.dob, today) : 0;
	const resting = 10 * inputs.weightKg + 6.25 * inputs.heightCm - 5 * age + SEX_CONSTANT[inputs.sex];
	let energy = resting * activityLevel(inputs.activityLevel).multiplier;

	const perDay = rateEnergyPerDay(inputs.changeKgPerWeek, imperial);
	// Maintaining moves nothing, whatever rate is left over from an earlier goal.
	if (inputs.direction === 'lose') energy -= perDay;
	else if (inputs.direction === 'gain') energy += perDay;

	energy = Math.min(6000, Math.max(1200, energy));
	return roundWhole(energy / 10) * 10;
}

/** A quarter of the energy from protein, a quarter from fat, half from carbohydrate. */
export function suggestedMacros(calories: number): { protein: number; fat: number; carbs: number } {
	return {
		protein: roundWhole((calories * 0.25) / 4),
		fat: roundWhole((calories * 0.25) / 9),
		carbs: roundWhole((calories * 0.5) / 4)
	};
}

/**
 * Half a fluid ounce per pound of body weight, to the nearest 8 oz glass and
 * never less than one, in fluid ounces. Zero when the weight is unknown.
 */
export function suggestedWaterOz(weightKg: number): number {
	if (weightKg <= 0) return 0;
	const rounded = roundWhole((weightKg * LB_PER_KG * 0.5) / 8) * 8;
	return rounded < 8 ? 8 : rounded;
}

/** Everything "Recalculate" fills in. */
export function suggestedTargets(inputs: PlanInputs, today: string, imperial: boolean): Targets {
	const calories = suggestedCalories(inputs, today, imperial);
	return {
		calories,
		...suggestedMacros(calories),
		waterMl: roundWhole(suggestedWaterOz(inputs.weightKg) * ML_PER_FL_OZ)
	};
}

// ---- Units ---------------------------------------------------------------

export const ozToMl = (oz: number) => oz * ML_PER_FL_OZ;

/** Whole feet and whole inches for a height; 71.9 inches is 6 ft 0 in, not 5 ft 12 in. */
export function feetAndInches(heightCm: number): { feet: number; inches: number } {
	const total = roundWhole(heightCm / CM_PER_INCH);
	return { feet: Math.floor(total / 12), inches: total % 12 };
}

export const cmOfFeetAndInches = (feet: number, inches: number) => feet * 30.48 + inches * CM_PER_INCH;

/** How full a ring or bar is, 0 to 1. A target of zero is an empty one. */
export function shareOfTarget(consumed: number, target: number): number {
	if (target <= 0) return 0;
	return Math.min(1, Math.max(0, consumed / target));
}
