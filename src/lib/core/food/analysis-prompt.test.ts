import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ANALYZE_FOOD_SYSTEM_PROMPT, ANALYZE_PHOTO_USER_TEXT, describeMealUserText } from './analysis-prompt.ts';

// Vitto's own copy, when its repository sits beside this one.
// Skipped otherwise.
const VITTO = new URL('../../../../../vitto/lib/ai/food_analysis_prompt.dart', import.meta.url);

describe('the analysis prompt', () => {
	it.skipIf(!existsSync(VITTO))("is Vitto's, character for character", () => {
		const dart = readFileSync(VITTO, 'utf8');
		const theirs = /const String analyzeFoodSystemPrompt = '''([\s\S]*?)''';/.exec(dart)?.[1];
		expect(theirs).toBeDefined();
		expect(ANALYZE_FOOD_SYSTEM_PROMPT).toBe(theirs);
		expect(dart).toContain(`'${ANALYZE_PHOTO_USER_TEXT}'`);
	});

	it('keeps the parts the measurements depended on', () => {
		// The refusal is reserved for a photo with nothing edible in it at all.
		expect(ANALYZE_FOOD_SYSTEM_PROMPT).toContain('Return {"error":"No recognizable food detected"} ONLY when');
		// A named item is one ingredient at its published figure.
		expect(ANALYZE_FOOD_SYSTEM_PROMPT).toContain('treat the item as ONE ingredient');
		// The ranch anchor: 4 tablespoons at about 70 each is 280.
		expect(ANALYZE_FOOD_SYSTEM_PROMPT).toContain('"amount" is 4, "unit" is "tbsp", and "kcal" is 280');
		expect(ANALYZE_FOOD_SYSTEM_PROMPT.startsWith('You are a food recognition AI')).toBe(true);
		expect(ANALYZE_FOOD_SYSTEM_PROMPT.endsWith('everything else in kilocalories or grams.')).toBe(true);
	});

	it('wraps a description as Vitto did', () => {
		expect(describeMealUserText('2 eggs and toast')).toBe(
			'Estimate nutrition for this meal description: 2 eggs and toast. Return only the JSON.'
		);
	});
});
