import { describe, expect, it } from 'vitest';
import { decodeIngredients, encodeIngredients, ingredientFromJson, totalsOfIngredients } from './ingredient.ts';
import {
	addIngredient,
	addIngredients,
	canRemoveIngredient,
	draftOf,
	figuresAreHandSet,
	formatAmount,
	parseAmount,
	parseWhole,
	removeIngredient,
	rename,
	setAmount,
	setFigure
} from './meal-edit.ts';
import { cleanName, readMeal } from './meal.ts';

const row = (name: string, over: Record<string, unknown> = {}) =>
	ingredientFromJson({ name, unit: 'serving', serving: 1, kcalPer: 100, proteins: 10, carbs: 5, fat: 4, ...over });

describe('what ingredients add up to', () => {
	it('multiplies each row by its count and rounds once, after summing', () => {
		// Six rows of 0.4 g protein are 2 g, not six zeros.
		const rows = Array.from({ length: 6 }, (_, i) => row(`bit ${i}`, { kcalPer: 0.4, proteins: 0.4, carbs: 0, fat: 0 }));
		expect(totalsOfIngredients(rows)).toMatchObject({ kcal: 2, protein: 2 });
		expect(totalsOfIngredients([row('Ranch', { serving: 4, kcalPer: 30, proteins: 0.1, fat: 3.1, carbs: 0.5, sodium: 61.3 })])).toEqual({
			kcal: 120,
			protein: 0,
			carbs: 2,
			fat: 12,
			saturatedFat: 0,
			sugars: 0,
			fiber: 0,
			sodium: 245
		});
		expect(totalsOfIngredients([])).toMatchObject({ kcal: 0, protein: 0 });
	});

	it('rounds a half away from zero, as the phone app did', () => {
		expect(totalsOfIngredients([row('x', { kcalPer: 2.5, proteins: 0.5 })])).toMatchObject({ kcal: 3, protein: 1 });
	});

});

describe('an ingredient read from storage', () => {
	it('never turns a missing count into zero servings', () => {
		expect(ingredientFromJson({ name: 'Rice', serving: null }).serving).toBe(1);
		expect(ingredientFromJson({ name: 'Rice', serving: '2.5' }).serving).toBe(2.5);
		expect(ingredientFromJson({ name: 'Rice', serving: 0 }).serving).toBe(0);
	});

	it('survives being written and read back, and a damaged column reads as none', () => {
		const rows = [row('Chicken', { id: '1641', unit: '100 g', serving: 1.7, gramsPer: 100 })];
		expect(decodeIngredients(encodeIngredients(rows))).toEqual(rows);
		expect(decodeIngredients('{not json')).toEqual([]);
		expect(decodeIngredients('"a string"')).toEqual([]);
		expect(decodeIngredients(null)).toEqual([]);
	});
});

describe('correcting a meal', () => {
	const bowl = () =>
		draftOf({
			name: 'Chicken bowl',
			kcal: 300,
			protein: 30,
			carbs: 15,
			fat: 12,
			ingredients: [row('Chicken', { serving: 2 }), row('Rice')]
		});

	it('opens on the figures it was given, and says when they are not what the rows add up to', () => {
		const draft = bowl();
		expect(draft.figures).toMatchObject({ kcal: 300, protein: 30, carbs: 15, fat: 12, sodium: 0 });
		expect(figuresAreHandSet(draft)).toBe(false);
		expect(figuresAreHandSet(setFigure(draft, 'protein', 42))).toBe(true);
		// A typed-in meal has no rows: its figures are all there is.
		expect(figuresAreHandSet(draftOf({ name: 'Lasagna', kcal: 600 }))).toBe(false);
	});

	it('keeps a figure typed over until an ingredient changes, then goes back to the rows', () => {
		const corrected = setFigure(bowl(), 'protein', 42);
		expect(corrected.figures.protein).toBe(42);
		expect(setFigure(corrected, 'kcal', 320).figures).toMatchObject({ kcal: 320, protein: 42 });
		const scaled = setAmount(corrected, 0, 3);
		expect(scaled.figures).toMatchObject({ kcal: 400, protein: 40, carbs: 20, fat: 16 });
		expect(scaled.ingredients[0].serving).toBe(3);
	});

	it('counts a row set to nothing as nothing, and ignores a row that is not there', () => {
		expect(setAmount(bowl(), 1, 0).figures.kcal).toBe(200);
		expect(setAmount(bowl(), 1, Number.NaN).ingredients[1].serving).toBe(0);
		expect(setAmount(bowl(), 9, 3)).toEqual(bowl());
	});

	it('removes a row but never the last one', () => {
		const one = removeIngredient(bowl(), 0);
		expect(one.ingredients.map((r) => r.name)).toEqual(['Rice']);
		expect(one.figures.kcal).toBe(100);
		expect(canRemoveIngredient(one)).toBe(false);
		expect(removeIngredient(one, 0)).toEqual(one);
	});

	it('adds a row and recounts', () => {
		const more = addIngredient(bowl(), row('Avocado', { kcalPer: 160, proteins: 2, carbs: 9, fat: 15 }));
		expect(more.ingredients).toHaveLength(3);
		expect(more.figures).toMatchObject({ kcal: 460, protein: 32, carbs: 24, fat: 27 });
	});

	it('keeps a typed-in meal\'s figures as a row of their own when something is added to it', () => {
		const typed = draftOf({ name: 'Lasagna', kcal: 600, protein: 35, carbs: 50, fat: 28, sodium: 900 });
		const more = addIngredient(typed, row('Garlic bread', { kcalPer: 150, proteins: 4, carbs: 20, fat: 6 }));
		expect(more.ingredients.map((r) => [r.name, r.unit, r.serving, r.kcalPer])).toEqual([
			['Lasagna', 'serving', 1, 600],
			['Garlic bread', 'serving', 1, 150]
		]);
		expect(more.figures).toMatchObject({ kcal: 750, protein: 39, carbs: 70, fat: 34, sodium: 900 });
		// A meal with nothing in it yet just takes the new row.
		expect(addIngredient(draftOf({ name: 'Empty' }), row('Egg')).ingredients).toHaveLength(1);
	});

	it('adds several rows in order as one change', () => {
		const read = [row('Avocado', { kcalPer: 160, proteins: 2, carbs: 9, fat: 15 }), row('Fried egg', { serving: 2, kcalPer: 90, proteins: 6, carbs: 0, fat: 7 })];
		const more = addIngredients(bowl(), read);
		expect(more.ingredients.map((r) => r.name).slice(-2)).toEqual(['Avocado', 'Fried egg']);
		expect(more.ingredients).toHaveLength(4);
		// The bowl's 300 kcal and 30 g, the avocado's 160 and 2, two eggs' 180 and 12.
		expect(more.figures).toMatchObject({ kcal: 640, protein: 44 });
		// A typed-in meal keeps what was typed as its first row, once, however many are added.
		const typed = addIngredients(draftOf({ name: 'Lasagna', kcal: 600, protein: 35 }), read);
		expect(typed.ingredients.map((r) => r.name)).toEqual(['Lasagna', 'Avocado', 'Fried egg']);
		expect(typed.figures).toMatchObject({ kcal: 940, protein: 49 });
		// Nothing read is nothing changed.
		expect(addIngredients(bowl(), [])).toEqual(bowl());
	});

	it('renames, ignoring a blank', () => {
		expect(rename(bowl(), '  Burrito bowl ').name).toBe('Burrito bowl');
		expect(rename(bowl(), '   ').name).toBe('Chicken bowl');
	});
});

describe('an amount as typed', () => {
	it('reads numbers, fractions and mixed numbers', () => {
		expect(parseAmount('2')).toBe(2);
		expect(parseAmount(' 1.5 ')).toBe(1.5);
		expect(parseAmount('.25')).toBe(0.25);
		expect(parseAmount('1/2')).toBe(0.5);
		expect(parseAmount('1 1/2')).toBe(1.5);
		expect(parseAmount('3 / 4')).toBe(0.75);
	});

	it('reads anything else as nothing', () => {
		for (const bad of ['', '  ', 'abc', '-2', '1/0', '1 1/0', '1e3', '2 cups', '1.2.3']) expect(parseAmount(bad)).toBe(0);
	});

	it('is shown whole when whole, else to two decimals with no trailing zeros', () => {
		expect(formatAmount(2)).toBe('2');
		expect(formatAmount(1.5)).toBe('1.5');
		expect(formatAmount(1 / 3)).toBe('0.33');
		expect(formatAmount(2.004)).toBe('2');
		expect(formatAmount(170)).toBe('170');
	});

	it('reads a digits-only field', () => {
		expect(parseWhole('640')).toBe(640);
		expect(parseWhole('')).toBe(0);
		expect(parseWhole('12.5')).toBe(0);
		expect(parseWhole('-4')).toBe(0);
	});
});

describe('a meal on its way to the server', () => {
	const good = {
		id: 'meal-12345678',
		day: '2026-11-26',
		loggedAtMs: Date.UTC(2026, 10, 26, 18),
		name: '  Chicken   bowl ',
		kcal: 640,
		protein: 48,
		carbs: 55,
		fat: 22,
		ingredients: [{ name: ' Chicken ', unit: ' g ', serving: 170, kcalPer: 1.65 }],
		imageUrl: 'https://example.test/a.jpg',
		origin: 'search'
	};

	it('is tidied and accepted', () => {
		const read = readMeal(good);
		expect(read.ok).toBe(true);
		if (!read.ok) return;
		expect(read.value).toMatchObject({ name: 'Chicken bowl', kcal: 640, saturatedFat: 0, origin: 'search', imageUrl: 'https://example.test/a.jpg' });
		expect(read.value.ingredients[0]).toMatchObject({ name: 'Chicken', unit: 'g', serving: 170, id: '' });
	});

	it('is refused, in words, for what would not make sense stored', () => {
		const refusal = (over: Record<string, unknown>) => {
			const read = readMeal({ ...good, ...over });
			return read.ok ? null : read.message;
		};
		expect(refusal({ name: '   ' })).toMatch(/needs a name/);
		expect(refusal({ name: 'x'.repeat(121) })).toMatch(/needs a name/);
		expect(refusal({ day: '2026-02-30' })).toBe('That meal has no day.');
		expect(refusal({ loggedAtMs: 12 })).toBe('That meal has no time.');
		expect(refusal({ id: 'short' })).toBe('That meal could not be read.');
		expect(refusal({ kcal: -1 })).toBe('Calories must be a whole number, zero or more.');
		expect(refusal({ protein: 12.5 })).toBe('Protein must be a whole number, zero or more.');
		expect(refusal({ kcal: 20_001 })).toBe('Calories can be at most 20000.');
		expect(refusal({ sodium: 100_001 })).toBe('Sodium can be at most 100000.');
		expect(refusal({ ingredients: 'rice' })).toBe('Ingredients must be a list.');
		expect(refusal({ ingredients: [{ name: '' }] })).toBe('Every ingredient needs a name.');
		expect(refusal({ ingredients: [{ name: 'Rice', serving: -1 }] })).toBe('Rice has a figure that cannot be stored.');
		expect(refusal({ ingredients: Array.from({ length: 61 }, () => ({ name: 'x' })) })).toMatch(/at most 60/);
		expect(readMeal('nope').ok).toBe(false);
	});

	it('drops a picture address that is not a web address, and an origin it does not know', () => {
		const read = readMeal({ ...good, imageUrl: 'javascript:alert(1)', origin: 'telepathy' });
		expect(read.ok && read.value.imageUrl).toBeNull();
		expect(read.ok && read.value.origin).toBe('typed');
	});

	it('tidies a name', () => {
		expect(cleanName('  Greek   yogurt ')).toBe('Greek yogurt');
		expect(cleanName('')).toBeNull();
		expect(cleanName(42)).toBeNull();
	});
});
