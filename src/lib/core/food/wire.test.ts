import { describe, expect, it } from 'vitest';
import { readDrink, readFavorite, readLogged, readPlan, readWeighIn } from './wire.ts';

const AT = Date.UTC(2026, 10, 26, 18);
const message = (read: { ok: boolean; message?: string }) => (read.ok ? null : read.message);

describe('a drink on its way to the server', () => {
	const drink = (over: Record<string, unknown> = {}) => readDrink({ id: 'water-0001', day: '2026-11-26', loggedAtMs: AT, ml: 237, ...over });

	it('is an amount added, or the day\'s whole total', () => {
		expect(drink()).toEqual({ ok: true, value: { id: 'water-0001', day: '2026-11-26', loggedAtMs: AT, ml: 237, total: false } });
		expect(drink({ total: true, ml: 0 })).toMatchObject({ ok: true, value: { ml: 0, total: true } });
	});

	it('cannot add nothing, a fraction, or more than a thousand ounces', () => {
		expect(message(drink({ ml: 0 }))).toBe('Enter an amount.');
		expect(message(drink({ ml: -5 }))).toBe('Enter an amount.');
		expect(message(drink({ ml: 12.5 }))).toBe('Enter an amount.');
		expect(message(drink({ ml: 29_575 }))).toBe('That looks like a lot. Check the amount.');
		expect(drink({ ml: 29_574 }).ok).toBe(true);
		expect(message(drink({ day: 'today' }))).toBe('That drink could not be read.');
		expect(message(drink({ id: 'x' }))).toBe('That drink could not be read.');
	});
});

describe('what is said about a day, on its way to the server', () => {
	it('is whole, part, or taken back', () => {
		expect(readLogged({ day: '2026-11-26', logged: 'whole' })).toEqual({ ok: true, value: { day: '2026-11-26', logged: 'whole' } });
		expect(readLogged({ day: '2026-11-26', logged: 'part' })).toEqual({ ok: true, value: { day: '2026-11-26', logged: 'part' } });
		expect(readLogged({ day: '2026-11-26', logged: null })).toEqual({ ok: true, value: { day: '2026-11-26', logged: null } });
	});

	it('is nothing else: a missing word is not a word taken back', () => {
		const refused = 'A day is marked as whole or as part-logged.';
		expect(message(readLogged({ day: '2026-11-26' }))).toBe(refused);
		expect(message(readLogged({ day: '2026-11-26', logged: 'complete' }))).toBe(refused);
		expect(message(readLogged({ day: '2026-11-26', logged: true }))).toBe(refused);
		expect(message(readLogged({ day: '2026-11-26', logged: '' }))).toBe(refused);
	});

	it('needs a day', () => {
		expect(message(readLogged({ day: 'today', logged: 'whole' }))).toBe('That is not a day.');
		expect(message(readLogged({ logged: 'whole' }))).toBe('That is not a day.');
		expect(message(readLogged(undefined))).toBe('That is not a day.');
		expect(message(readLogged(['2026-11-26']))).toBe('That is not a day.');
	});
});

describe('a weigh-in on its way to the server', () => {
	const weighIn = (weightKg: unknown) => readWeighIn({ day: '2026-11-26', measuredAtMs: AT, weightKg });

	it('must be a weight a person could have', () => {
		expect(weighIn(82.3).ok).toBe(true);
		expect(message(weighIn(0))).toBe('Enter a valid weight.');
		expect(message(weighIn(-70))).toBe('Enter a valid weight.');
		expect(message(weighIn('82'))).toBe('Enter a valid weight.');
		expect(message(weighIn(500))).toBe('That weight looks off. Check the number.');
		expect(weighIn(499.9).ok).toBe(true);
	});
});

describe('a favourite on its way to the server', () => {
	it('needs a name and figures that make sense', () => {
		expect(readFavorite({ id: 'fav-00001', name: ' Greek  Yogurt ', kcal: 150, protein: 17 })).toMatchObject({
			ok: true,
			value: { name: 'Greek Yogurt', kcal: 150, protein: 17, carbs: 0, ingredients: [], imageUrl: null }
		});
		expect(message(readFavorite({ id: 'fav-00001', name: '  ' }))).toBe('A favourite needs a name.');
		expect(message(readFavorite({ id: 'fav-00001', name: 'Oats', kcal: -1 }))).toMatch(/Calories/);
	});
});

describe('a plan on its way to the server', () => {
	const TODAY = '2026-11-26';
	const good = {
		inputs: { dob: '1990-06-15', sex: 'male', activityLevel: 'moderately active', heightCm: 175, weightKg: 82, weightGoalKg: 75, direction: 'lose', changeKgPerWeek: 0.5 },
		targets: { calories: 2100, protein: 160, fat: 60, carbs: 230, waterMl: 2600 },
		suggested: { calories: 2150, protein: 134, fat: 60, carbs: 269 }
	};
	const plan = (over: { inputs?: Record<string, unknown>; targets?: Record<string, unknown>; suggested?: Record<string, unknown> } = {}) =>
		readPlan({ inputs: { ...good.inputs, ...over.inputs }, targets: { ...good.targets, ...over.targets }, suggested: { ...good.suggested, ...over.suggested } }, TODAY);

	it('is accepted as sent', () => {
		expect(plan()).toEqual({ ok: true, value: good });
		expect(plan({ inputs: { dob: '' } })).toMatchObject({ ok: true, value: { inputs: { dob: null } } });
	});

	it('keeps no goal weight or rate when maintaining', () => {
		expect(plan({ inputs: { direction: 'maintain' } })).toMatchObject({ ok: true, value: { inputs: { direction: 'maintain', weightGoalKg: 0, changeKgPerWeek: 0 } } });
	});

	it('is refused for a birthday that is not in the past, or a body that is not a body', () => {
		expect(message(plan({ inputs: { dob: '2026-11-27' } }))).toMatch(/date of birth/);
		expect(message(plan({ inputs: { dob: '1890-01-01' } }))).toMatch(/date of birth/);
		expect(message(plan({ inputs: { dob: '1990-02-31' } }))).toMatch(/date of birth/);
		expect(plan({ inputs: { dob: TODAY } }).ok).toBe(true);
		expect(message(plan({ inputs: { heightCm: 300 } }))).toMatch(/Height/);
		expect(message(plan({ inputs: { weightKg: -1 } }))).toMatch(/Weight/);
		expect(message(plan({ inputs: { changeKgPerWeek: 5 } }))).toMatch(/weekly rate/);
		expect(message(plan({ inputs: { sex: 'robot' } }))).toBe('The plan could not be read.');
		expect(message(plan({ inputs: { activityLevel: 'couch' } }))).toBe('The plan could not be read.');
	});

	it('is refused for a target that is not a whole number in range', () => {
		expect(message(plan({ targets: { calories: 20_001 } }))).toBe('Calories must be a whole number from 0 to 20000.');
		expect(message(plan({ targets: { protein: 1.5 } }))).toBe('Protein must be a whole number from 0 to 2000.');
		expect(message(plan({ targets: { waterMl: -1 } }))).toBe('Water must be a whole number from 0 to 29574.');
		expect(message(plan({ suggested: { carbs: 'many' } }))).toBe('Carbs must be a whole number from 0 to 2000.');
		expect(plan({ targets: { calories: 0, waterMl: 0 } }).ok).toBe(true);
	});
});
