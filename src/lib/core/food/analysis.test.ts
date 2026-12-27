import { describe, expect, it } from 'vitest';
import {
	AnalysisError,
	analysisMessage,
	confidenceNote,
	failureForStatus,
	hasAnyNutrition,
	ingredientMeasure,
	isShowable,
	mealFromAnalysis,
	mealFromText,
	mergeItemArray,
	parseAnalysisText,
	partialFood,
	readAnalysisRequest,
	stripJsonFences,
	weakestConfidence
} from './analysis.ts';
import { totalsOfIngredients } from './ingredient.ts';
import { decodePartialJson } from './partial-json.ts';

const item = (name: string, kcal: number, protein: number, extra: Record<string, unknown> = {}) => ({
	id: name.toLowerCase(),
	name,
	kcal,
	protein,
	carbs: 0,
	fat: 0,
	saturatedFat: 0,
	sugars: 0,
	fiber: 0,
	sodium: 0,
	servingGrams: 100,
	confidence: 'high',
	confidenceReason: '',
	ingredients: [],
	...extra
});

/** The kind of failure reading `text` ends in, or null when it reads. */
const failure = (text: string | null) => {
	try {
		parseAnalysisText(text);
		return null;
	} catch (e) {
		if (e instanceof AnalysisError) return e.failure;
		throw e;
	}
};

describe('what the phone asks for', () => {
	const JPEG = '/9j/4AAQSkZJRgABAQ==';

	it('takes a JPEG as base64, with or without the data-URL front', () => {
		expect(readAnalysisRequest({ image: JPEG })).toEqual({ ok: true, value: { source: 'photo', jpegBase64: JPEG } });
		expect(readAnalysisRequest({ image: `data:image/jpeg;base64,${JPEG}` })).toEqual({ ok: true, value: { source: 'photo', jpegBase64: JPEG } });
	});

	it('refuses what is not a JPEG, or is too large to be a shrunk photo', () => {
		// A PNG's first bytes, and text that is not base64 at all.
		expect(readAnalysisRequest({ image: 'iVBORw0KGgoAAAANSUhEUg==' }).ok).toBe(false);
		expect(readAnalysisRequest({ image: '/9j/<script>' }).ok).toBe(false);
		expect(readAnalysisRequest({ image: '' }).ok).toBe(false);
		const huge = readAnalysisRequest({ image: `/9j/${'A'.repeat(8_000_000)}` });
		expect(huge).toEqual({ ok: false, message: 'That photo is too large to send to the model.' });
	});

	it('takes a description, tidied, within its length', () => {
		expect(readAnalysisRequest({ description: '  2 eggs\n and   toast ' })).toEqual({ ok: true, value: { source: 'described', description: '2 eggs and toast' } });
		expect(readAnalysisRequest({ description: '   ' })).toEqual({ ok: false, message: 'Say what was eaten.' });
		expect(readAnalysisRequest({ description: 'x'.repeat(1000) }).ok).toBe(true);
		expect(readAnalysisRequest({ description: 'x'.repeat(1001) }).ok).toBe(false);
	});

	it('refuses a request with neither', () => {
		expect(readAnalysisRequest({}).ok).toBe(false);
		expect(readAnalysisRequest(null).ok).toBe(false);
		expect(readAnalysisRequest({ image: 7, description: ['toast'] }).ok).toBe(false);
	});
});

describe('reading the reply', () => {
	it('strips a code fence, and leaves bare JSON alone', () => {
		expect(stripJsonFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
		expect(stripJsonFences('```\n{"a":1}\n```')).toBe('{"a":1}');
		expect(stripJsonFences('  {"a":1}  ')).toBe('{"a":1}');
		expect(stripJsonFences(null)).toBe('');
	});

	it('parses a food object, fenced or not', () => {
		expect(parseAnalysisText(JSON.stringify(item('Apple', 95, 0))).name).toBe('Apple');
		expect(parseAnalysisText('```json\n' + JSON.stringify(item('Apple', 95, 0)) + '\n```').kcal).toBe(95);
	});

	it('never turns an empty reply into an empty meal', () => {
		expect(failure(null)).toBe('badResponse');
		expect(failure('')).toBe('badResponse');
		expect(failure('   \n ')).toBe('badResponse');
	});

	it('calls unreadable, cut-off and non-object replies bad, not half-read', () => {
		expect(failure('I think this is a sandwich.')).toBe('badResponse');
		expect(failure('{"name":"Apple","kcal":9')).toBe('badResponse');
		expect(failure('42')).toBe('badResponse');
		expect(failure('"apple"')).toBe('badResponse');
		expect(failure('null')).toBe('badResponse');
	});

	it("takes the model's own word that there is no food", () => {
		try {
			parseAnalysisText('{"error":"No recognizable food detected"}');
			throw new Error('read as food');
		} catch (e) {
			expect(e).toBeInstanceOf(AnalysisError);
			expect((e as AnalysisError).failure).toBe('notFood');
			expect((e as AnalysisError).detail).toBe('No recognizable food detected');
		}
		// A blank error field is not that signal.
		expect(failure(JSON.stringify(item('Apple', 95, 0, { error: ' ' })))).toBeNull();
	});

	it('refuses a well-formed reply with nothing but zeros in it', () => {
		expect(failure(JSON.stringify(item('Water', 0, 0)))).toBe('notFood');
		// Zero at the top is fine when a component has something.
		expect(failure(JSON.stringify(item('Plate', 0, 0, { ingredients: [{ name: 'Rice', kcal: 200 }] })))).toBeNull();
		// One figure is enough, sodium alone included.
		expect(failure(JSON.stringify(item('Broth', 0, 0, { sodium: 400 })))).toBeNull();
	});

	it('knows nutrition from junk', () => {
		expect(hasAnyNutrition(null)).toBe(false);
		expect(hasAnyNutrition('x')).toBe(false);
		expect(hasAnyNutrition({ kcal: 'lots' })).toBe(false);
		expect(hasAnyNutrition({ kcal: '120' })).toBe(true);
		expect(hasAnyNutrition({ ingredients: 'none' })).toBe(false);
		expect(hasAnyNutrition({ ingredients: [null, { fat: 3 }] })).toBe(true);
	});

	it('takes the weakest confidence and ignores what is not one', () => {
		expect(weakestConfidence(['high', 'low', 'medium'])).toBe('low');
		expect(weakestConfidence(['high', 'MEDIUM'])).toBe('medium');
		expect(weakestConfidence(['certain', null, 7])).toBe('high');
		expect(weakestConfidence([])).toBe('high');
	});
});

describe('several items sent as a list', () => {
	it('are folded into one meal with a row each', () => {
		const text = JSON.stringify([item('Cola', 140, 0), item('Sandwich', 420, 22, { confidence: 'medium', confidenceReason: 'partly hidden' })]);
		const merged = parseAnalysisText(text);
		expect(merged.name).toBe('Cola + Sandwich');
		expect(merged.kcal).toBe(560);
		expect(merged.protein).toBe(22);
		expect(merged.confidence).toBe('medium');
		expect(merged.confidenceReason).toBe('partly hidden');
		expect((merged.ingredients as unknown[]).length).toBe(2);
		const meal = mealFromText(text);
		expect(meal.ingredients.map((row) => row.name)).toEqual(['Cola', 'Sandwich']);
		expect(meal.figures.kcal).toBe(560);
	});

	it("uses an item's own components when it lists them", () => {
		const merged = mergeItemArray([
			item('Bowl', 500, 30, { ingredients: [{ name: 'Rice', kcal: 200 }, { name: 'Chicken', kcal: 300 }] }),
			item('Juice', 110, 1)
		]);
		expect((merged.ingredients as Array<{ name: string }>).map((row) => row.name)).toEqual(['Rice', 'Chicken', 'Juice']);
	});

	it('keeps a lone error an error, a lone item itself, and nothing as nothing', () => {
		expect(mergeItemArray([{ error: 'No recognizable food detected' }])).toEqual({ error: 'No recognizable food detected' });
		expect(failure('[{"error":"No recognizable food detected"}]')).toBe('notFood');
		expect(mergeItemArray([item('Apple', 95, 0)]).name).toBe('Apple');
		expect(mergeItemArray([{ error: 'x' }, item('Apple', 95, 0)]).name).toBe('Apple');
		expect(mergeItemArray([])).toEqual({});
		expect(failure('[]')).toBe('notFood');
		expect(failure('[1, "two"]')).toBe('notFood');
	});
});

describe('the reply as a meal', () => {
	const PLATE = {
		name: 'Chicken salad with ranch',
		kcal: 9999,
		protein: 1,
		servingUnit: 'plate',
		servingGrams: 420,
		confidence: 'medium',
		confidenceReason: 'no size reference visible.',
		ingredients: [
			{ name: 'grilled chicken breast', amount: 6, unit: 'oz', servingGrams: 170, kcal: 280, protein: 52, carbs: 0, fat: 6, saturatedFat: 2, sugars: 0, fiber: 0, sodium: 120 },
			{ name: 'ranch dressing', amount: 4, unit: 'tbsp', servingGrams: 60, kcal: 280, protein: 1, carbs: 3, fat: 29, saturatedFat: 5, sugars: 2, fiber: 0, sodium: 520 },
			{ name: 'romaine', amount: 2, unit: 'cup', servingGrams: 94, kcal: 16, protein: 1, carbs: 3, fat: 0, saturatedFat: 0, sugars: 1, fiber: 2, sodium: 8 }
		]
	};

	it('has a row per component, counted in the measure the model named', () => {
		const meal = mealFromAnalysis(PLATE);
		expect(meal.name).toBe('Chicken salad with ranch');
		expect(meal.ingredients.map((row) => [row.name, row.serving, row.unit])).toEqual([
			['grilled chicken breast', 6, 'oz'],
			['ranch dressing', 4, 'tbsp'],
			['romaine', 2, 'cup']
		]);
		// The model's figures are the total for the component, so each row holds one unit's worth.
		const ranch = meal.ingredients[1];
		expect(ranch.kcalPer).toBe(70);
		expect(ranch.gramsPer).toBe(15);
		expect(ranch.id).toBe('');
		// Six tablespoons instead of four is then 420, not nonsense.
		expect(totalsOfIngredients([{ ...ranch, serving: 6 }]).kcal).toBe(420);
	});

	it("counts the meal as what its rows add up to, not the model's own total", () => {
		const meal = mealFromAnalysis(PLATE);
		expect(meal.figures).toEqual({ kcal: 576, protein: 54, carbs: 6, fat: 35, saturatedFat: 7, sugars: 3, fiber: 2, sodium: 648 });
	});

	it('is one row of the whole thing when the model lists no components', () => {
		const meal = mealFromAnalysis({ name: 'Protein shake', kcal: 220, protein: 30, carbs: 12, fat: 5, servingUnit: 'bottle', servingGrams: 400 });
		expect(meal.ingredients).toHaveLength(1);
		expect(meal.ingredients[0]).toMatchObject({ id: '', name: 'Protein shake', unit: 'bottle', serving: 1, gramsPer: 400, kcalPer: 220, proteins: 30 });
		expect(meal.figures).toMatchObject({ kcal: 220, protein: 30, carbs: 12, fat: 5 });
		expect(mealFromAnalysis({ kcal: 100 }).ingredients[0]).toMatchObject({ name: 'Unknown food', unit: 'serving' });
	});

	it('caps what no real component could hold, and floors a negative', () => {
		const meal = mealFromAnalysis({
			name: 'Broken',
			ingredients: [{ name: 'Everything', amount: 1, unit: 'piece', servingGrams: 90000, kcal: 50000, protein: -20, fat: 900, sodium: 99999 }]
		});
		expect(meal.figures).toMatchObject({ kcal: 5000, protein: 0, fat: 500, sodium: 10000 });
		expect(meal.ingredients[0].gramsPer).toBe(5000);
	});

	it('drops rows with no name, and falls back to the whole when none are left', () => {
		const meal = mealFromAnalysis({ name: 'Toast', kcal: 150, ingredients: [{ name: ' ', kcal: 80 }, 'nonsense', { kcal: 70 }] });
		expect(meal.ingredients.map((row) => row.name)).toEqual(['Toast']);
		expect(meal.figures.kcal).toBe(150);
	});

	it('holds no more rows than a meal may store', () => {
		const many = Array.from({ length: 80 }, (_, i) => ({ name: `Part ${i}`, kcal: 10 }));
		expect(mealFromAnalysis({ name: 'Buffet', ingredients: many }).ingredients).toHaveLength(60);
	});

	it('reads confidence, and treats anything else as sure', () => {
		expect(mealFromAnalysis({ ...PLATE, confidence: 'LOW' }).confidence).toBe('low');
		expect(mealFromAnalysis(PLATE).confidence).toBe('medium');
		expect(mealFromAnalysis({ ...PLATE, confidence: 'fairly' }).confidence).toBe('high');
		expect(mealFromAnalysis({ name: 'x', kcal: 1 }).confidence).toBe('high');
	});
});

describe('how much of an ingredient', () => {
	it('keeps a named measure and its count', () => {
		expect(ingredientMeasure(4, 'tbsp', 60)).toEqual({ count: 4, unit: 'tbsp' });
		expect(ingredientMeasure('2', 'slice', 0)).toEqual({ count: 2, unit: 'slice' });
	});

	it('is one of a named measure when the count is missing or absurd', () => {
		expect(ingredientMeasure(null, 'slice', 120)).toEqual({ count: 1, unit: 'slice' });
		expect(ingredientMeasure(0, 'slice', 120)).toEqual({ count: 1, unit: 'slice' });
		expect(ingredientMeasure(-3, 'slice', 120)).toEqual({ count: 1, unit: 'slice' });
		expect(ingredientMeasure(100000, 'grain', 5)).toEqual({ count: 1, unit: 'grain' });
	});

	it('falls back to grams when the model says "serving" or nothing, and to a bare one when there is no weight', () => {
		expect(ingredientMeasure(1, 'serving', 170)).toEqual({ count: 170, unit: 'g' });
		expect(ingredientMeasure(2, 'Servings', 170)).toEqual({ count: 170, unit: 'g' });
		expect(ingredientMeasure(3, '', 85)).toEqual({ count: 85, unit: 'g' });
		expect(ingredientMeasure(null, null, 0)).toEqual({ count: 1, unit: '' });
	});

	it('makes rows that say what was weighed', () => {
		const meal = mealFromAnalysis({ name: 'Rice', ingredients: [{ name: 'white rice', unit: 'serving', servingGrams: 200, kcal: 260 }] });
		expect(meal.ingredients[0]).toMatchObject({ serving: 200, unit: 'g', gramsPer: 1, kcalPer: 1.3 });
		expect(meal.figures.kcal).toBe(260);
	});
});

describe('what is said', () => {
	it('notes an unsure portion, with the reason when there is one', () => {
		expect(confidenceNote({ confidence: 'low', confidenceReason: 'no size reference visible.' }, 'photo')).toBe(
			'The portion was hard to judge from this photo: no size reference visible. Every figure here can be changed.'
		);
		expect(confidenceNote({ confidence: 'medium', confidenceReason: '' }, 'described')).toBe(
			'The portion was hard to judge from that description. Every figure here can be changed.'
		);
		expect(confidenceNote({ confidence: 'high', confidenceReason: 'ignored' }, 'photo')).toBeNull();
	});

	it('maps a provider status to one kind of failure', () => {
		expect(failureForStatus(401)).toBe('unauthorized');
		expect(failureForStatus(403)).toBe('unauthorized');
		expect(failureForStatus(429)).toBe('rateLimited');
		expect(failureForStatus(400)).toBe('imageRejected');
		expect(failureForStatus(413)).toBe('imageRejected');
		expect(failureForStatus(422)).toBe('imageRejected');
		expect(failureForStatus(500)).toBe('server');
		expect(failureForStatus(503)).toBe('server');
		expect(failureForStatus(404)).toBe('badResponse');
	});

	it('has a sentence for every failure, with the provider\'s words where they help', () => {
		expect(analysisMessage('notConfigured', null, 'photo')).toContain('Settings › AI model');
		expect(analysisMessage('notFood', 'No recognizable food detected', 'photo')).toBe('No recognizable food detected');
		expect(analysisMessage('notFood', null, 'photo')).toBe('The model could make out nothing to eat or drink in that photo.');
		expect(analysisMessage('notFood', ' ', 'described')).toBe('The model could make out nothing to eat or drink in that description.');
		expect(analysisMessage('badResponse', null, 'photo')).toBe("The model's reply could not be read.");
		expect(analysisMessage('badResponse', 'model "llava" not found', 'photo')).toBe('The model\'s reply could not be read: model "llava" not found');
		expect(analysisMessage('truncated', null, 'photo')).toContain('whole response budget thinking');
		expect(analysisMessage('noAnswer', null, 'photo')).toContain('The same photo will end the same way');
		expect(analysisMessage('noAnswer', null, 'described')).toContain('The same words will end the same way');
		expect(analysisMessage('network', 'ECONNREFUSED 10.0.0.5', 'photo')).toBe('The AI model could not be reached, or did not answer in time.');
		expect(analysisMessage('unauthorized', 'bad key sk-123', 'photo')).not.toContain('sk-123');
		expect(analysisMessage('rateLimited', null, 'photo')).toContain('rate limit');
		expect(analysisMessage('imageRejected', null, 'photo')).toBe('The AI provider would not accept that image.');
		expect(analysisMessage('imageRejected', null, 'described')).toBe('The AI provider would not accept that request.');
		expect(analysisMessage('server', 'out of memory', 'photo')).toBe('The AI provider reported a problem of its own: out of memory');
		expect(analysisMessage('server', 'x'.repeat(900), 'photo').length).toBeLessThan(400);
	});
});

describe('an answer still being written', () => {
	it('is read as far as it is known to be whole', () => {
		expect(decodePartialJson('{"id":"bowl","name":"Chicken bo')).toEqual({ id: 'bowl', name: 'Chicken bo' });
		expect(decodePartialJson('{"name":"Chicken bowl","kcal":62')).toEqual({ name: 'Chicken bowl' });
		// A delimiter after the digits is what proves the number is finished.
		expect(decodePartialJson('{"name":"Chicken bowl","kcal":620,')).toEqual({ name: 'Chicken bowl', kcal: 620 });
		expect(decodePartialJson('{"name":"Chicken bowl","kcal":620 ')).toEqual({ name: 'Chicken bowl', kcal: 620 });
	});

	it('closes what is open, lists included', () => {
		expect(decodePartialJson('{"name":"Bowl","ingredients":[{"name":"rice","kcal":200},{"name":"chick')).toEqual({
			name: 'Bowl',
			ingredients: [{ name: 'rice', kcal: 200 }, { name: 'chick' }]
		});
		expect(decodePartialJson('{"name":"Bowl","ingredients":[')).toEqual({ name: 'Bowl', ingredients: [] });
	});

	it('reads through a code fence and an escaped quote', () => {
		expect(decodePartialJson('```json\n{"name":"Bowl","kc')).toEqual({ name: 'Bowl' });
		expect(decodePartialJson('{"name":"6\\" sub","kcal":480}\n```')).toEqual({ name: '6" sub', kcal: 480 });
		expect(decodePartialJson('{"name":"half \\')).toEqual({});
	});

	it('gives nothing rather than a guess when nothing is readable', () => {
		expect(decodePartialJson('')).toBeNull();
		expect(decodePartialJson('Let me think')).toBeNull();
		expect(decodePartialJson('{')).toEqual({});
		expect(decodePartialJson('[{"name":"a"}')).toBeNull();
	});

	it('shows a name or a calorie figure, and nothing before either', () => {
		const early = partialFood({ id: 'bowl' });
		expect(isShowable(early)).toBe(false);
		expect(isShowable(partialFood({ ingredients: [{ name: 'rice' }] }))).toBe(false);
		const later = partialFood({ name: ' Chicken bowl ', kcal: '620', protein: -4, carbs: 'many', ingredients: [{ name: 'rice' }, { kcal: 3 }, 'x'] });
		expect(later).toEqual({ name: 'Chicken bowl', kcal: 620, protein: 0, carbs: null, fat: null, ingredientNames: ['rice'] });
		expect(isShowable(later)).toBe(true);
	});
});
