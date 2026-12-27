// The smaller things the phone sends for the Food section, and the checks both
// ends apply: a drink, a weigh-in, a favourite, the plan. A meal's are in
// `meal.ts`.

import { isIsoDay } from '../days.ts';
import {
	cleanName,
	isInstantMs,
	isRowId,
	readFigures,
	readImageUrl,
	readIngredients,
	type Favorite,
	type Read
} from './meal.ts';
import {
	ACTIVITY_KEYS,
	PLAN_SEXES,
	WEIGHT_DIRECTIONS,
	type ActivityLevel,
	type PlanInputs,
	type PlanSex,
	type Targets,
	type WeightDirection
} from './plan.ts';

import { isLoggedState, type Logged } from './whole-day.ts';

const refuse = (message: string): { ok: false; message: string } => ({ ok: false, message });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 1,000 fl oz: more than that in one go is a slip of the finger. */
export const MAX_WATER_ML = 29574;
export const WATER_TOO_MUCH = 'That looks like a lot. Check the amount.';
export const WEIGHT_OFF = 'That weight looks off. Check the number.';
/** Weights are kept between these, in kilograms, exclusive. */
export const MAX_WEIGHT_KG = 500;

export interface DrinkInput {
	id: string;
	day: string;
	loggedAtMs: number;
	ml: number;
	/** True when `ml` is the day's whole total, not an amount to add. */
	total: boolean;
}

export function readDrink(raw: unknown): Read<DrinkInput> {
	if (!isRecord(raw) || !isRowId(raw.id) || !isIsoDay(raw.day) || !isInstantMs(raw.loggedAtMs)) {
		return refuse('That drink could not be read.');
	}
	const total = raw.total === true;
	const ml = raw.ml;
	if (typeof ml !== 'number' || !Number.isInteger(ml) || ml < 0 || (ml === 0 && !total)) return refuse('Enter an amount.');
	if (ml > MAX_WATER_ML) return refuse(WATER_TOO_MUCH);
	return { ok: true, value: { id: raw.id, day: raw.day, loggedAtMs: raw.loggedAtMs, ml, total } };
}

export function readWeighIn(raw: unknown): Read<{ day: string; weightKg: number; measuredAtMs: number }> {
	if (!isRecord(raw) || !isIsoDay(raw.day) || !isInstantMs(raw.measuredAtMs)) return refuse('That weight could not be read.');
	const kg = raw.weightKg;
	if (typeof kg !== 'number' || !Number.isFinite(kg) || kg <= 0) return refuse('Enter a valid weight.');
	if (kg >= MAX_WEIGHT_KG) return refuse(WEIGHT_OFF);
	return { ok: true, value: { day: raw.day, weightKg: kg, measuredAtMs: raw.measuredAtMs } };
}

/** What the athlete says about a day's log: all of what was eaten, part of it, or (null) nothing either way. */
export function readLogged(raw: unknown): Read<{ day: string; logged: Logged | null }> {
	if (!isRecord(raw) || !isIsoDay(raw.day)) return refuse('That is not a day.');
	if (raw.logged !== null && !isLoggedState(raw.logged)) return refuse('A day is marked as whole or as part-logged.');
	return { ok: true, value: { day: raw.day, logged: raw.logged } };
}

export function readFavorite(raw: unknown): Read<Omit<Favorite, 'createdAtMs'>> {
	if (!isRecord(raw) || !isRowId(raw.id)) return refuse('That favourite could not be read.');
	const name = cleanName(raw.name);
	if (name === null) return refuse('A favourite needs a name.');
	const figures = readFigures(raw);
	if (!figures.ok) return figures;
	const ingredients = readIngredients(raw.ingredients);
	if (!ingredients.ok) return ingredients;
	return {
		ok: true,
		value: { id: raw.id, name, ...figures.value, ingredients: ingredients.value, imageUrl: readImageUrl(raw.imageUrl) }
	};
}

export interface PlanInput {
	inputs: PlanInputs;
	targets: Targets;
	suggested: Omit<Targets, 'waterMl'>;
}

const TARGET_MAX: Record<keyof Targets, number> = { calories: 20000, protein: 2000, fat: 2000, carbs: 2000, waterMl: MAX_WATER_ML };
const TARGET_NAME: Record<keyof Targets, string> = {
	calories: 'Calories',
	protein: 'Protein',
	fat: 'Fat',
	carbs: 'Carbs',
	waterMl: 'Water'
};

function readTargets<K extends keyof Targets>(raw: unknown, keys: readonly K[]): Read<Pick<Targets, K>> {
	if (!isRecord(raw)) return refuse('The targets could not be read.');
	const out = {} as Pick<Targets, K>;
	for (const key of keys) {
		const v = raw[key];
		if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > TARGET_MAX[key]) {
			return refuse(`${TARGET_NAME[key]} must be a whole number from 0 to ${TARGET_MAX[key]}.`);
		}
		out[key] = v;
	}
	return { ok: true, value: out };
}

/** The plan as sent: body facts, the targets, and what was last suggested. `today` bounds the date of birth. */
export function readPlan(raw: unknown, today: string): Read<PlanInput> {
	if (!isRecord(raw) || !isRecord(raw.inputs)) return refuse('The plan could not be read.');
	const given = raw.inputs;
	const dob = given.dob === null || given.dob === undefined || given.dob === '' ? null : given.dob;
	if (dob !== null && (!isIsoDay(dob) || dob < '1900-01-01' || dob > today)) return refuse('That date of birth is not a date in the past.');
	const sex = (PLAN_SEXES as readonly unknown[]).includes(given.sex) ? (given.sex as PlanSex) : null;
	const activityLevel = (ACTIVITY_KEYS as readonly unknown[]).includes(given.activityLevel) ? (given.activityLevel as ActivityLevel) : null;
	const direction = (WEIGHT_DIRECTIONS as readonly unknown[]).includes(given.direction) ? (given.direction as WeightDirection) : null;
	if (sex === null || activityLevel === null || direction === null) return refuse('The plan could not be read.');
	const amount = (key: string, max: number, name: string): Read<number> => {
		const v = given[key];
		if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v >= max) return refuse(`${name} is not a number that makes sense.`);
		return { ok: true, value: v };
	};
	const height = amount('heightCm', 300, 'Height');
	if (!height.ok) return height;
	const weight = amount('weightKg', MAX_WEIGHT_KG, 'Weight');
	if (!weight.ok) return weight;
	const goal = amount('weightGoalKg', MAX_WEIGHT_KG, 'Goal weight');
	if (!goal.ok) return goal;
	const rate = amount('changeKgPerWeek', 5, 'The weekly rate');
	if (!rate.ok) return rate;
	const targets = readTargets(raw.targets, ['calories', 'protein', 'fat', 'carbs', 'waterMl']);
	if (!targets.ok) return targets;
	const suggested = readTargets(raw.suggested, ['calories', 'protein', 'fat', 'carbs']);
	if (!suggested.ok) return suggested;
	const maintaining = direction === 'maintain';
	return {
		ok: true,
		value: {
			inputs: {
				dob,
				sex,
				activityLevel,
				heightCm: height.value,
				weightKg: weight.value,
				// Maintaining has no goal weight and no rate: nothing stale is kept for either.
				weightGoalKg: maintaining ? 0 : goal.value,
				direction,
				changeKgPerWeek: maintaining ? 0 : rate.value
			},
			targets: targets.value,
			suggested: suggested.value
		}
	};
}
