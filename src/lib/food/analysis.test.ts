import { describe, expect, it } from 'vitest';
import { readingStatus } from './analysis.ts';

describe('what a reading says it is doing', () => {
	it('says what was sent, then that it is waiting on a model that may be loading', () => {
		expect(readingStatus('sending', 0, true, 0)).toBe('Sending the photo to the model.');
		expect(readingStatus('sending', 3, false, 0)).toBe('Sending the description to the model.');
		expect(readingStatus('sending', 4, true, 0)).toBe('Waiting for the model. One that was not loaded takes a while to start.');
	});

	it('says how much the model has reasoned, then that it is writing', () => {
		expect(readingStatus('thinking', 30, true, 12480)).toBe('The model is thinking: 12,480 characters of reasoning so far.');
		expect(readingStatus('writing', 30, false, 12480)).toBe('The model is writing its answer.');
	});
});
