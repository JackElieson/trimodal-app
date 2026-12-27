import { describe, expect, it } from 'vitest';
import {
	cleanBarcode,
	draftOfFood,
	ingredientOfFood,
	isDatabaseId,
	readFoodItem,
	readSearchResults,
	resultSubtitle,
	rowInServing,
	servingIndexOf,
	servingWeight,
	summaryFigures
} from './food-item.ts';
import { totalsOfIngredients } from './ingredient.ts';
import { figuresAreHandSet, setFigure, setRow } from './meal-edit.ts';

// What vitto-lookup answers for a food: the suggested serving's figures on the
// food itself, and every serving in a list.
const CHICKEN = {
	id: '1641',
	name: 'Chicken Breast',
	brand: null,
	imageUrl: null,
	source: 'search',
	kcal: 195,
	protein: 30,
	carbs: 0,
	fat: 8,
	saturatedFat: 2,
	sugars: 0,
	fiber: 0,
	sodium: 393,
	servingUnit: '100 g',
	servingGrams: 100,
	servings: [
		{ description: '1/2 breast, bone and skin removed', grams: 86, kcal: 168, protein: 26, carbs: 0, fat: 7, saturatedFat: 2, sugars: 0, fiber: 0, sodium: 338 },
		{ description: '100 g', grams: 100, kcal: 195, protein: 30, carbs: 0, fat: 8, saturatedFat: 2, sugars: 0, fiber: 0, sodium: 393 },
		{ description: '1 oz boneless, cooked', grams: 28.35, kcal: 55, protein: 8, carbs: 0, fat: 2, saturatedFat: 1, sugars: 0, fiber: 0, sodium: 111 }
	],
	ingredients: null,
	sourceFatsecretFoodId: '1641',
	sourceUpc: null
};

describe('readFoodItem', () => {
	it('reads the servings and starts on the one the database suggests', () => {
		const food = readFoodItem(CHICKEN)!;
		expect(food.name).toBe('Chicken Breast');
		expect(food.brand).toBeNull();
		expect(food.servings.map((s) => s.description)).toEqual(['1/2 breast, bone and skin removed', '100 g', '1 oz boneless, cooked']);
		expect(food.preferred).toBe(1);
		expect(food.servings[2].grams).toBe(28.35);
	});

	it("makes the food's own figures its one serving when it lists none", () => {
		const food = readFoodItem({ ...CHICKEN, servings: [] })!;
		expect(food.servings).toEqual([
			{ description: '100 g', grams: 100, kcal: 195, protein: 30, carbs: 0, fat: 8, saturatedFat: 2, sugars: 0, fiber: 0, sodium: 393 }
		]);
		expect(food.preferred).toBe(0);
		expect(readFoodItem({ id: '7', name: 'Bare' })!.servings[0].description).toBe('1 serving');
	});

	it('starts on the first serving when the suggested one is not in the list', () => {
		expect(readFoodItem({ ...CHICKEN, servingUnit: '1 bucket' })!.preferred).toBe(0);
	});

	it('caps a figure no real serving could reach, and floors a negative one', () => {
		const food = readFoodItem({
			id: '9',
			name: 'Broken row',
			servings: [{ description: '1 bar', grams: 99999, kcal: 50000, protein: -4, carbs: '12.6', fat: 501, sodium: 10001 }]
		})!;
		expect(food.servings[0]).toMatchObject({ grams: 5000, kcal: 5000, protein: 0, carbs: 13, fat: 500, sodium: 10000, fiber: 0 });
	});

	it('keeps a picture only when its address is a web address, and a barcode only when it is digits', () => {
		const off = 'https://images.openfoodfacts.org/images/products/001/front.jpg';
		expect(readFoodItem({ ...CHICKEN, imageUrl: off, sourceUpc: '0012345678905' })).toMatchObject({ imageUrl: off, upc: '0012345678905' });
		expect(readFoodItem({ ...CHICKEN, imageUrl: 'javascript:alert(1)', sourceUpc: 'abc' })).toMatchObject({ imageUrl: null, upc: null });
	});

	it('tidies names and refuses what is not a food', () => {
		expect(readFoodItem({ id: 5, name: '  Greek   Yogurt ', brand: ' Fage ' })).toMatchObject({ id: '5', name: 'Greek Yogurt', brand: 'Fage' });
		expect(readFoodItem({ id: '5', name: '' })!.name).toBe('Unknown food');
		expect(readFoodItem({ id: '5', name: 'x'.repeat(300) })!.name).toHaveLength(120);
		expect(readFoodItem({ name: 'No id' })).toBeNull();
		expect(readFoodItem(null)).toBeNull();
		expect(readFoodItem([CHICKEN])).toBeNull();
	});
});

describe('servingWeight', () => {
	const serving = (description: string, grams: number) => readFoodItem({ id: '1', name: 'x', servings: [{ description, grams }] })!.servings[0];

	it('gives the weight beside a serving named some other way', () => {
		expect(servingWeight(serving('1 oz boneless, cooked', 28.35))).toBe('28 g');
		expect(servingWeight(serving('1 container', 170))).toBe('170 g');
	});

	it('says nothing when the name is the weight, or the database gives none', () => {
		expect(servingWeight(serving('100 g', 100))).toBeNull();
		expect(servingWeight(serving('100g', 100))).toBeNull();
		expect(servingWeight(serving('1 slice', 0))).toBeNull();
		// A name that is a different weight keeps its note.
		expect(servingWeight(serving('100 g', 85))).toBe('85 g');
	});
});

describe('search results', () => {
	it('reads rows, by either name the server gives the id, and drops the unusable', () => {
		const rows = readSearchResults({
			results: [
				{ foodId: '1641', id: '1641', name: 'Chicken Breast', brand: null, description: 'Per 100g - Calories: 195kcal | Fat: 7.72g | Carbs: 0.00g | Protein: 29.55g' },
				{ id: '88', name: 'Protein Bar', brand: 'Quest' },
				{ foodId: '', name: 'No id' },
				{ foodId: '3', name: '  ' },
				'nonsense'
			]
		});
		expect(rows.map((r) => r.foodId)).toEqual(['1641', '88']);
		expect(rows[1]).toEqual({ foodId: '88', name: 'Protein Bar', brand: 'Quest', description: null });
		expect(readSearchResults({ error: 'no' })).toEqual([]);
		expect(readSearchResults(null)).toEqual([]);
	});

	it("reads the figures out of the database's summary line", () => {
		expect(summaryFigures('Per 100g - Calories: 195kcal | Fat: 7.72g | Carbs: 0.00g | Protein: 29.55g')).toEqual({ per: '100g', kcal: 195, protein: 30 });
		expect(summaryFigures('Per 1 bar - Calories: 190kcal | Fat: 8.00g | Carbs: 21.00g | Protein: 20.50g')).toEqual({ per: '1 bar', kcal: 190, protein: 21 });
		expect(summaryFigures('A tasty bar')).toBeNull();
		expect(summaryFigures(null)).toBeNull();
	});

	it('writes the line under a result from its brand and its summary', () => {
		const summary = 'Per 1 bar - Calories: 190kcal | Fat: 8.00g | Carbs: 21.00g | Protein: 20.00g';
		expect(resultSubtitle({ foodId: '1', name: 'Bar', brand: 'Quest', description: summary })).toBe('Quest · 190 kcal · 20 g protein per 1 bar');
		expect(resultSubtitle({ foodId: '1', name: 'Bar', brand: null, description: summary })).toBe('190 kcal · 20 g protein per 1 bar');
		expect(resultSubtitle({ foodId: '1', name: 'Bar', brand: 'Quest', description: 'Something else' })).toBe('Quest · Something else');
		expect(resultSubtitle({ foodId: '1', name: 'Bar', brand: null, description: null })).toBe('');
	});
});

describe('a food as a row of a meal', () => {
	const food = readFoodItem(CHICKEN)!;

	it('is one of the suggested serving unless told otherwise', () => {
		expect(ingredientOfFood(food)).toEqual({
			id: '1641',
			name: 'Chicken Breast',
			unit: '100 g',
			serving: 1,
			gramsPer: 100,
			kcalPer: 195,
			proteins: 30,
			fat: 8,
			carbs: 0,
			satFat: 2,
			sugars: 0,
			fiber: 0,
			sodium: 393
		});
		const ounces = ingredientOfFood(food, 2, 6);
		expect(ounces).toMatchObject({ unit: '1 oz boneless, cooked', serving: 6, kcalPer: 55 });
		expect(totalsOfIngredients([ounces])).toMatchObject({ kcal: 330, protein: 48 });
	});

	it('counts for nothing when the amount is not a positive number', () => {
		expect(ingredientOfFood(food, 0, -2).serving).toBe(0);
		expect(ingredientOfFood(food, 0, Number.NaN).serving).toBe(0);
		expect(ingredientOfFood(food, 99).unit).toBe('100 g');
	});

	it('keeps the count when the serving is switched', () => {
		const two = ingredientOfFood(food, 1, 2);
		const switched = rowInServing(two, food.servings[2]);
		expect(switched).toMatchObject({ id: '1641', name: 'Chicken Breast', unit: '1 oz boneless, cooked', serving: 2, gramsPer: 28.35, kcalPer: 55, proteins: 8 });
		expect(servingIndexOf(food, two)).toBe(1);
		expect(servingIndexOf(food, switched)).toBe(2);
		expect(servingIndexOf(food, { ...two, unit: 'handful' })).toBe(-1);
	});

	it('starts a meal as one of the food, and recounts it when its serving changes', () => {
		const draft = draftOfFood(food, 'search');
		expect(draft).toMatchObject({ name: 'Chicken Breast', origin: 'search', imageUrl: null });
		expect(draft.figures).toMatchObject({ kcal: 195, protein: 30, sodium: 393 });
		expect(draft.ingredients).toHaveLength(1);

		// A figure typed over stands until a row changes; switching the serving is such a change.
		const corrected = setFigure(draft, 'kcal', 250);
		expect(figuresAreHandSet(corrected)).toBe(true);
		const switched = setRow(corrected, 0, rowInServing(corrected.ingredients[0], food.servings[0]));
		expect(switched.figures).toMatchObject({ kcal: 168, protein: 26 });
		expect(figuresAreHandSet(switched)).toBe(false);
		expect(setRow(draft, 5, draft.ingredients[0])).toBe(draft);
	});
});

describe('ids and barcodes', () => {
	it("knows the food database's ids from a barcode or nothing", () => {
		expect(isDatabaseId('1641')).toBe(true);
		expect(isDatabaseId('4881229')).toBe(true);
		expect(isDatabaseId('')).toBe(false);
		expect(isDatabaseId('0012345678905')).toBe(false);
		expect(isDatabaseId('off:123')).toBe(false);
	});

	it('takes a barcode as typed, with or without gaps', () => {
		expect(cleanBarcode('0 12345 67890 5')).toBe('012345678905');
		expect(cleanBarcode('4006381333931')).toBe('4006381333931');
		expect(cleanBarcode('5-901234-123457')).toBe('5901234123457');
		expect(cleanBarcode('1234567')).toBeNull();
		expect(cleanBarcode('123456789012345')).toBeNull();
		expect(cleanBarcode('12345678a')).toBeNull();
		expect(cleanBarcode('')).toBeNull();
	});
});
