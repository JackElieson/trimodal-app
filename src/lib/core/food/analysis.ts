// Reading the model's reply to a photo or a description, and turning it into
// a meal that can be reviewed. Ported from Vitto (`lib/ai/`).
//
// The rule this exists to enforce: a reply with nothing usable in it must
// never become an empty meal that is then logged as a successful 0 kcal scan.
// Every way a reply can be unusable is a kind of failure with its own
// sentence.

import { MAX_SERVING_GRAMS, SERVING_FIGURE_MAX } from './food-item.ts';
import { INGREDIENT_FIELD, totalsOfIngredients, type MealIngredient } from './ingredient.ts';
import { MAX_INGREDIENTS, MAX_NAME_LENGTH } from './meal.ts';
import { NUTRIENT_KEYS, toNumber, toWhole, type NutrientKey, type Nutrients } from './nutrients.ts';

export const ANALYSIS_FAILURES = [
	/** No model has been set up. */
	'notConfigured',
	/** The model said there is nothing to eat or drink there, or returned nothing but zeros. */
	'notFood',
	/** A reply that could not be read. */
	'badResponse',
	/** The model used its whole budget thinking and never wrote an answer. */
	'truncated',
	/** The model thought, then stopped, with room to spare and no answer. */
	'noAnswer',
	/** The request never reached the model, or it did not answer in time. */
	'network',
	/** 401 or 403: a bad, missing or revoked key. */
	'unauthorized',
	/** 429. */
	'rateLimited',
	/** 400, 413 or 422: the request, in practice the image, was refused. */
	'imageRejected',
	/** 5xx. */
	'server'
] as const;
export type AnalysisFailure = (typeof ANALYSIS_FAILURES)[number];

export class AnalysisError extends Error {
	constructor(
		readonly failure: AnalysisFailure,
		/** The model's or the provider's own words, when there are any worth showing. */
		readonly detail: string | null = null,
		readonly status: number | null = null
	) {
		super(detail ?? failure);
		this.name = 'AnalysisError';
	}
}

/** What a provider's HTTP status means. All providers fail through this one mapping. */
export function failureForStatus(status: number): AnalysisFailure {
	if (status === 401 || status === 403) return 'unauthorized';
	if (status === 429) return 'rateLimited';
	if (status === 400 || status === 413 || status === 422) return 'imageRejected';
	if (status >= 500) return 'server';
	// Anything else in the 400s is the request itself being wrong (a model id
	// that does not exist, say): not something a retry fixes, nor the image.
	return 'badResponse';
}

export type AnalysisSource = 'photo' | 'described';

/** The sentence shown for a failed analysis. `detail` is the model's or provider's own words. */
export function analysisMessage(failure: AnalysisFailure, detail: string | null, source: AnalysisSource): string {
	const said = detail?.replace(/\s+/g, ' ').trim().slice(0, 300) ?? '';
	const where = source === 'photo' ? 'that photo' : 'that description';
	const adding = (sentence: string) => (said === '' ? sentence : `${sentence.replace(/\.$/, '')}: ${said}`);
	switch (failure) {
		case 'notConfigured':
			return 'No AI model is set up. One is added under Settings › AI model.';
		case 'notFood':
			return said !== '' ? said : `The model could make out nothing to eat or drink in ${where}.`;
		case 'badResponse':
			return adding("The model's reply could not be read.");
		case 'truncated':
			return 'The model used its whole response budget thinking and never wrote an answer. A smaller model, or one that does not reason before replying, would.';
		case 'noAnswer':
			return `The model reasoned through the meal and stopped before writing an answer. The same ${source === 'photo' ? 'photo' : 'words'} will end the same way; a simpler description may not.`;
		case 'network':
			return 'The AI model could not be reached, or did not answer in time.';
		case 'unauthorized':
			return 'The AI provider refused the API key saved under Settings › AI model.';
		case 'rateLimited':
			return "The AI provider's rate limit has been reached. It lifts after a short wait.";
		case 'imageRejected':
			return adding(source === 'photo' ? 'The AI provider would not accept that image.' : 'The AI provider would not accept that request.');
		case 'server':
			return adding('The AI provider reported a problem of its own.');
	}
}

// ---- What the phone asks for ----------------------------------------------------

export const MAX_DESCRIPTION_LENGTH = 1000;
/** Base64 characters: about 6 MB of picture, far more than a photo shrunk for reading comes to. */
export const MAX_IMAGE_BASE64 = 8_000_000;

export type AnalysisRequest = { source: 'photo'; jpegBase64: string } | { source: 'described'; description: string };

/** A request to read a meal, checked: a JPEG as base64, or a description in words. */
export function readAnalysisRequest(raw: unknown): { ok: true; value: AnalysisRequest } | { ok: false; message: string } {
	const given = typeof raw === 'object' && raw !== null ? (raw as { image?: unknown; description?: unknown }) : {};
	if (typeof given.image === 'string') {
		const image = given.image.replace(/^data:image\/jpeg;base64,/, '');
		if (image.length > MAX_IMAGE_BASE64) return { ok: false, message: 'That photo is too large to send to the model.' };
		// A JPEG starts FF D8 FF, which is `/9j/` in base64.
		if (!image.startsWith('/9j/') || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) return { ok: false, message: 'That photo could not be read as a picture.' };
		return { ok: true, value: { source: 'photo', jpegBase64: image } };
	}
	if (typeof given.description === 'string') {
		const description = given.description.trim().replace(/\s+/g, ' ');
		if (description === '') return { ok: false, message: 'Say what was eaten.' };
		if (description.length > MAX_DESCRIPTION_LENGTH) return { ok: false, message: `A description can be at most ${MAX_DESCRIPTION_LENGTH} characters.` };
		return { ok: true, value: { source: 'described', description } };
	}
	return { ok: false, message: 'There is nothing here to read: no photo and no description.' };
}

// ---- The reply as JSON ----------------------------------------------------------

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The text inside a ```json fence the model sometimes adds despite being told not to. */
export function stripJsonFences(text: string | null | undefined): string {
	let t = (text ?? '').trim();
	if (t.startsWith('```')) {
		const lines = t.split('\n');
		if (lines.length > 2) t = lines.slice(1, -1).join('\n');
	}
	return t.trim();
}

const ZERO_NUTRITION =
	'The model found nothing with any calories or nutrients in it. Something that really has none, like water or black coffee, can be typed in instead.';

/** The model's text as the nutrition object, or an `AnalysisError` saying why it is not one. */
export function parseAnalysisText(text: string | null | undefined): Json {
	if (text === null || text === undefined || text.trim() === '') throw new AnalysisError('badResponse');
	let decoded: unknown;
	try {
		decoded = JSON.parse(stripJsonFences(text));
	} catch {
		throw new AnalysisError('badResponse');
	}
	// Several separate items in view can come back as a list of objects despite
	// the prompt asking for one. Folded into one meal rather than failed.
	if (Array.isArray(decoded)) decoded = mergeItemArray(decoded);
	if (!isRecord(decoded)) throw new AnalysisError('badResponse');

	// The model's own "this is not food".
	const error = decoded.error;
	if (error !== null && error !== undefined && String(error).trim() !== '') {
		throw new AnalysisError('notFood', String(error));
	}
	// A well-formed object with every figure at zero would be shown as a
	// successful scan of nothing.
	if (!hasAnyNutrition(decoded)) throw new AnalysisError('notFood', ZERO_NUTRITION);
	return decoded;
}

const RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

/** The least confident of the values given; anything unrecognised is ignored. */
export function weakestConfidence(values: readonly unknown[]): Confidence {
	let worst: Confidence = 'high';
	for (const v of values) {
		const key = String(v ?? '').toLowerCase();
		if (key in RANK && RANK[key] > RANK[worst]) worst = key as Confidence;
	}
	return worst;
}

/**
 * A list of per-item objects as one meal: each item is one ingredient (its own
 * ingredients are taken instead when it has them), the name lists the items,
 * and the confidence is the weakest of them. A lone error object stays an
 * error; an empty list becomes an empty object, which reads as not food.
 */
export function mergeItemArray(items: readonly unknown[]): Json {
	const objects = items.filter(isRecord);
	if (objects.length === 0) return {};
	const errored = objects.filter((o) => o.error !== null && o.error !== undefined);
	if (errored.length > 0 && objects.length === 1) return errored[0];
	const real = objects.filter((o) => o.error === null || o.error === undefined);
	if (real.length === 0) return objects[0];
	if (real.length === 1) return real[0];

	const ingredients: Json[] = [];
	for (const item of real) {
		const own = Array.isArray(item.ingredients) ? item.ingredients.filter(isRecord) : [];
		if (own.length > 0) {
			ingredients.push(...own);
		} else {
			const row: Json = { name: item.name ?? 'Item', servingGrams: toWhole(item.servingGrams) };
			for (const key of NUTRIENT_KEYS) row[key] = toWhole(item[key]);
			ingredients.push(row);
		}
	}
	const joined = (field: string, separator: string, fallback: string) => {
		const parts = real.map((o) => (o[field] === null || o[field] === undefined ? '' : String(o[field]))).filter((part) => part !== '');
		return parts.length === 0 ? fallback : parts.join(separator);
	};
	const merged: Json = {
		id: joined('id', '+', 'meal'),
		name: joined('name', ' + ', 'Meal'),
		servingUnit: 'meal',
		servingGrams: real.reduce((sum, o) => sum + toWhole(o.servingGrams), 0),
		confidence: weakestConfidence(real.map((o) => o.confidence)),
		confidenceReason: real.map((o) => String(o.confidenceReason ?? '')).find((reason) => reason.trim() !== '') ?? '',
		ingredients
	};
	for (const key of NUTRIENT_KEYS) merged[key] = real.reduce((sum, o) => sum + toWhole(o[key]), 0);
	return merged;
}

/** Whether any figure is a positive number, on the object or on any of its ingredients. */
export function hasAnyNutrition(result: unknown): boolean {
	if (!isRecord(result)) return false;
	const positive = (o: Json) => NUTRIENT_KEYS.some((key) => toNumber(o[key]) > 0);
	if (positive(result)) return true;
	return Array.isArray(result.ingredients) && result.ingredients.filter(isRecord).some(positive);
}

// ---- The reply as a meal ----------------------------------------------------------

export type Confidence = 'high' | 'medium' | 'low';

/** What an analysis came to: enough to open on the review page. Never stored as it is. */
export interface AnalyzedMeal {
	name: string;
	/** What the rows add up to. The model's own totals are not trusted over its rows. */
	figures: Nutrients;
	ingredients: MealIngredient[];
	/** How sure the model was of the PORTION, which is where estimates go wrong. */
	confidence: Confidence;
	confidenceReason: string;
}

const tidy = (v: unknown): string =>
	typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH).trim() : '';
const capped = (v: unknown, key: NutrientKey): number => Math.min(SERVING_FIGURE_MAX[key], Math.max(0, toWhole(v)));
const grams = (v: unknown): number => Math.min(MAX_SERVING_GRAMS, Math.max(0, toNumber(v)));

/**
 * How much of an ingredient there is, in a measure worth showing. "1 serving"
 * reads the same for two tablespoons of dressing and half a pizza, so a real
 * measure is taken when the model names one, grams when it does not, and a
 * bare count only when there is neither.
 */
export function ingredientMeasure(rawAmount: unknown, rawUnit: unknown, weight: number): { count: number; unit: string } {
	const unit = tidy(rawUnit);
	const vague = unit === '' || unit.toLowerCase() === 'serving' || unit.toLowerCase() === 'servings';
	const amount = toNumber(rawAmount);
	// A count so large that the totals divided by it are noise is not usable.
	const usable = Number.isFinite(amount) && amount > 0 && amount <= 1000;
	if (!vague && usable) return { count: amount, unit };
	if (!vague) return { count: 1, unit };
	if (weight > 0) return { count: weight, unit: 'g' };
	return { count: 1, unit: '' };
}

function rowOf(name: string, measure: { count: number; unit: string }, weight: number, source: Json): MealIngredient {
	// The model gives a component's figures as the TOTAL for all of it; a row
	// counts `per unit x how many`, so they are divided by the count. Four
	// tablespoons of ranch at 280 is 4 x 70, and six of them is then 420.
	const row = { id: '', name, unit: measure.unit, serving: measure.count, gramsPer: weight / measure.count } as MealIngredient;
	for (const key of NUTRIENT_KEYS) (row[INGREDIENT_FIELD[key]] as number) = capped(source[key], key) / measure.count;
	return row;
}

/** The parsed reply as a meal: one row per component, or the whole thing as one row when it lists none. */
export function mealFromAnalysis(json: Json): AnalyzedMeal {
	const name = tidy(json.name) || 'Unknown food';
	const rows: MealIngredient[] = [];
	for (const entry of Array.isArray(json.ingredients) ? json.ingredients : []) {
		if (!isRecord(entry) || rows.length >= MAX_INGREDIENTS) continue;
		const rowName = tidy(entry.name);
		if (rowName === '') continue;
		const weight = grams(entry.servingGrams);
		rows.push(rowOf(rowName, ingredientMeasure(entry.amount, entry.unit, weight), weight, entry));
	}
	if (rows.length === 0) {
		rows.push(rowOf(name, { count: 1, unit: tidy(json.servingUnit) || 'serving' }, grams(json.servingGrams), json));
	}
	const said = String(json.confidence ?? '').toLowerCase().trim();
	return {
		name,
		figures: totalsOfIngredients(rows),
		ingredients: rows,
		confidence: said === 'low' || said === 'medium' ? said : 'high',
		confidenceReason: tidy(json.confidenceReason)
	};
}

/** The model's text as a meal, or an `AnalysisError`. */
export const mealFromText = (text: string | null | undefined): AnalyzedMeal => mealFromAnalysis(parseAnalysisText(text));

/** What the review page says above a meal whose portion the model was unsure of; null when it was sure. */
export function confidenceNote(meal: Pick<AnalyzedMeal, 'confidence' | 'confidenceReason'>, source: AnalysisSource): string | null {
	if (meal.confidence === 'high') return null;
	const reason = meal.confidenceReason.replace(/[.\s]+$/, '');
	const from = source === 'photo' ? 'this photo' : 'that description';
	return `The portion was hard to judge from ${from}${reason === '' ? '' : `: ${reason}`}. Every figure here can be changed.`;
}

// ---- A reply still being written ------------------------------------------------------

/** What can be shown of an answer that is not finished. Never logged; every field may still change. */
export interface PartialFood {
	name: string | null;
	kcal: number | null;
	protein: number | null;
	carbs: number | null;
	fat: number | null;
	ingredientNames: string[];
}

const count = (v: unknown): number | null => {
	const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
	return Number.isFinite(n) ? Math.max(0, Math.round(n)) : null;
};

export function partialFood(json: Json): PartialFood {
	return {
		name: tidy(json.name) || null,
		kcal: count(json.kcal),
		protein: count(json.protein),
		carbs: count(json.carbs),
		fat: count(json.fat),
		ingredientNames: (Array.isArray(json.ingredients) ? json.ingredients : [])
			.filter(isRecord)
			.map((entry) => tidy(entry.name))
			.filter((entryName) => entryName !== '')
	};
}

/** Enough to put on screen: a name or a calorie figure. A list of ingredients alone is still a blank card. */
export const isShowable = (food: PartialFood): boolean => food.name !== null || food.kcal !== null;

export const samePartial = (a: PartialFood, b: PartialFood): boolean => JSON.stringify(a) === JSON.stringify(b);
