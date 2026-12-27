import { describe, expect, it } from 'vitest';
import { LB_PER_KG } from './plan.ts';
import { BackupRefused, readInstant, readVittoBackup } from './vitto-backup.ts';

const NY = 'America/New_York';

const backup = (parts: Record<string, unknown>) => JSON.stringify({ format: 'vitto-backup', version: 1, exportedAt: '2026-11-20T08:00:00.000', ...parts });

describe('a time written in a backup', () => {
	it('is read on the athlete\'s own clock when it carries no zone', () => {
		// 12:34 in New York in September is 16:34 UTC.
		expect(readInstant('2026-09-08T12:34:56.789', NY)).toBe(Date.UTC(2026, 8, 8, 16, 34, 56, 789));
		expect(readInstant('2026-09-08 12:34', NY)).toBe(Date.UTC(2026, 8, 8, 16, 34));
		expect(readInstant('2026-09-08', NY)).toBe(Date.UTC(2026, 8, 8, 4));
		// Microseconds, as Dart writes them, keep their milliseconds.
		expect(readInstant('2026-09-08T12:34:56.789123', NY)).toBe(Date.UTC(2026, 8, 8, 16, 34, 56, 789));
	});

	it('is read as written when it says its zone', () => {
		expect(readInstant('2026-09-08T12:34:56.000Z', NY)).toBe(Date.UTC(2026, 8, 8, 12, 34, 56));
		expect(readInstant('2026-09-08T12:34:56+02:00', NY)).toBe(Date.UTC(2026, 8, 8, 10, 34, 56));
		expect(readInstant('2026-09-08T12:34:56-0530', NY)).toBe(Date.UTC(2026, 8, 8, 18, 4, 56));
	});

	it('is milliseconds when it is a number, and nothing when it is unreadable', () => {
		expect(readInstant(1_700_000_000_000, NY)).toBe(1_700_000_000_000);
		expect(readInstant('yesterday', NY)).toBeNull();
		expect(readInstant('2026-02-30T10:00:00', NY)).toBeNull();
		expect(readInstant('2026-02-03T25:00:00', NY)).toBeNull();
		expect(readInstant(null, NY)).toBeNull();
	});
});

describe('reading a Vitto backup', () => {
	it('refuses what is not one, in words', () => {
		expect(() => readVittoBackup('not json', NY)).toThrow(BackupRefused);
		expect(() => readVittoBackup('not json', NY)).toThrow("That file isn't valid JSON.");
		expect(() => readVittoBackup('[1,2]', NY)).toThrow("That file isn't a Vitto backup.");
		expect(() => readVittoBackup('{"format":"something-else"}', NY)).toThrow("That file isn't a Vitto backup.");
		expect(() => readVittoBackup('{"format":"vitto-backup","version":2}', NY)).toThrow(/newer format \(2\)/);
	});

	it('reads an empty backup as nothing, with no plan', () => {
		expect(readVittoBackup(backup({}), NY)).toEqual({ meals: [], favorites: [], weights: [], water: [], plan: null, unreadable: 0 });
	});

	it('reads a meal with its day, its instant, its figures and its ingredients', () => {
		const read = readVittoBackup(
			backup({
				foodLogs: [
					{
						loggedAt: '2026-09-08T23:40:00.000',
						dateKey: '2026-09-08',
						name: ' Chicken Bowl ',
						kcal: 640,
						protein: 48.6,
						carbs: '55',
						fat: 22,
						saturatedFat: 5,
						sugars: 6,
						fiber: 9,
						sodium: 980,
						ingredients: [{ name: 'Chicken', unit: 'g', serving: 170, gramsPer: 1, kcalPer: 1.65, proteins: 0.31 }, 'junk'],
						imagePath: 'meal_photos/abc.jpg',
						imageUrl: 'https://example.test/bowl.jpg'
					}
				]
			}),
			NY
		);
		expect(read.unreadable).toBe(0);
		expect(read.meals).toHaveLength(1);
		const meal = read.meals[0];
		expect(meal).toMatchObject({
			day: '2026-09-08',
			loggedAtMs: Date.UTC(2026, 8, 9, 3, 40),
			name: ' Chicken Bowl ',
			kcal: 640,
			protein: 49,
			carbs: 55,
			fat: 22,
			saturatedFat: 5,
			sugars: 6,
			fiber: 9,
			sodium: 980,
			imageUrl: 'https://example.test/bowl.jpg'
		});
		expect(meal.identity).toBe('2026-09-08|chicken bowl|2026-09-09T03:40:00.000Z');
		expect(meal).not.toHaveProperty('imagePath');
		expect(meal.ingredients).toHaveLength(1);
		expect(meal.ingredients[0]).toMatchObject({ id: '', name: 'Chicken', unit: 'g', serving: 170, kcalPer: 1.65, fat: 0 });
	});

	it('keeps a meal on the day it was filed under, and places one that lacks a day or a time', () => {
		const read = readVittoBackup(
			backup({
				foodLogs: [
					// Filed under the 7th though logged after midnight.
					{ loggedAt: '2026-09-08T00:30:00.000', dateKey: '2026-09-07', name: 'Late snack', kcal: 200 },
					// No day: it is the day its instant falls on for the athlete.
					{ loggedAt: '2026-09-09T02:00:00.000Z', name: 'No day', kcal: 100 },
					// No readable time: midday on its day.
					{ loggedAt: 'garbage', dateKey: '2026-09-10', name: 'No time', kcal: 100 },
					// Neither: cannot be placed.
					{ loggedAt: 'garbage', dateKey: 'nope', name: 'Lost', kcal: 100 },
					'not a row'
				]
			}),
			NY
		);
		expect(read.meals.map((m) => [m.name, m.day, new Date(m.loggedAtMs).toISOString()])).toEqual([
			['Late snack', '2026-09-07', '2026-09-08T04:30:00.000Z'],
			['No day', '2026-09-08', '2026-09-09T02:00:00.000Z'],
			['No time', '2026-09-10', '2026-09-10T16:00:00.000Z']
		]);
		expect(read.unreadable).toBe(2);
	});

	it('reads favourites by name, weights in kilograms and water in millilitres', () => {
		const read = readVittoBackup(
			backup({
				favorites: [
					{ createdAt: '2026-08-01T09:00:00.000', name: 'Greek  Yogurt', kcal: 150, protein: 17 },
					{ createdAt: '2026-08-01T09:00:00.000', name: '   ', kcal: 1 }
				],
				weights: [
					{ dateKey: '2026-09-01', loggedAt: '2026-09-01T07:00:00.000', weightKg: 82.4, source: 'manual' },
					{ dateKey: '2026-09-02', loggedAt: '2026-09-02T07:00:00.000', weightKg: 0 }
				],
				water: [
					{ dateKey: '2026-09-01', loggedAt: '2026-09-01T08:00:00.000', oz: 8 },
					{ dateKey: '2026-09-01', loggedAt: '2026-09-01T08:00:00.000', oz: 8 },
					{ dateKey: '2026-09-01', loggedAt: '2026-09-01T12:00:00.000', oz: 16 },
					{ dateKey: '2026-09-01', loggedAt: '2026-09-01T13:00:00.000', oz: 0 }
				]
			}),
			NY
		);
		expect(read.favorites).toHaveLength(1);
		expect(read.favorites[0]).toMatchObject({ nameKey: 'greek yogurt', name: 'Greek  Yogurt', kcal: 150, protein: 17, carbs: 0 });
		expect(read.favorites[0].createdAtMs).toBe(Date.UTC(2026, 7, 1, 13));
		expect(read.weights).toEqual([{ day: '2026-09-01', measuredAtMs: Date.UTC(2026, 8, 1, 11), weightKg: 82.4 }]);
		expect(read.water.map((w) => w.ml)).toEqual([237, 237, 473]);
		// Two identical glasses are two glasses, and each keeps its own identity.
		expect(new Set(read.water.map((w) => w.identity)).size).toBe(3);
		expect(read.unreadable).toBe(3);
	});

	it('gives the same identities for the same file read twice', () => {
		const file = backup({
			foodLogs: [{ loggedAt: '2026-09-08T12:00:00.000', dateKey: '2026-09-08', name: 'Oats', kcal: 300 }],
			water: [
				{ dateKey: '2026-09-01', loggedAt: '2026-09-01T08:00:00.000', oz: 8 },
				{ dateKey: '2026-09-01', loggedAt: '2026-09-01T08:00:00.000', oz: 8 }
			]
		});
		const a = readVittoBackup(file, NY);
		const b = readVittoBackup(file, NY);
		expect(a.meals.map((m) => m.identity)).toEqual(b.meals.map((m) => m.identity));
		expect(a.water.map((w) => w.identity)).toEqual(b.water.map((w) => w.identity));
	});

	it('reads the profile as a plan: targets, body facts, and a rate turned into kilograms', () => {
		const { plan } = readVittoBackup(
			backup({
				profile: {
					dob: '1990-06-15T00:00:00.000',
					sex: 'male',
					activityLevel: 'moderately active',
					activityMultiplier: 1.55,
					heightCm: 175,
					weightKg: 82,
					weightGoalKg: 75,
					weightChangePerWeek: 1,
					weightDirection: 'lose',
					heightUnit: 'ft',
					weightUnit: 'lb',
					calories: 1840,
					protein: 115,
					fats: 51,
					carbs: 230,
					waterOz: 88,
					suggestedCalories: 1900,
					suggestedProtein: 119,
					suggestedFats: 53,
					suggestedCarbs: 238
				}
			}),
			NY
		);
		expect(plan).not.toBeNull();
		expect(plan!.inputs).toEqual({
			dob: '1990-06-15',
			sex: 'male',
			activityLevel: 'moderately active',
			heightCm: 175,
			weightKg: 82,
			weightGoalKg: 75,
			direction: 'lose',
			changeKgPerWeek: 1 / LB_PER_KG
		});
		expect(plan!.targets).toEqual({ calories: 1840, protein: 115, fat: 51, carbs: 230, waterMl: 2602 });
		expect(plan!.suggested).toEqual({ calories: 1900, protein: 119, fat: 53, carbs: 238 });
	});

	it('falls back to the defaults for whatever a profile leaves out or garbles', () => {
		const { plan } = readVittoBackup(
			backup({ profile: { sex: 'Nonbinary', activityLevel: 'Couch', weightDirection: 'Lose Weight', weightUnit: 'kg', weightChangePerWeek: 0.5 } }),
			NY
		);
		expect(plan!.inputs).toMatchObject({ dob: null, sex: 'other', activityLevel: 'sedentary', direction: 'lose', changeKgPerWeek: 0.5, heightCm: 0 });
		expect(plan!.targets).toEqual({ calories: 2000, protein: 150, fat: 65, carbs: 250, waterMl: 1893 });
		expect(plan!.suggested).toEqual({ calories: 0, protein: 0, fat: 0, carbs: 0 });
	});
});
