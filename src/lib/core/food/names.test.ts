import { describe, expect, it } from 'vitest';
import { foodNameKey, pickRecentDistinct } from './names.ts';

describe('the key two names are compared on', () => {
	it('ignores case, outer space and runs of inner space', () => {
		expect(foodNameKey('  Greek   Yogurt ')).toBe('greek yogurt');
		expect(foodNameKey('greek\tyogurt')).toBe('greek yogurt');
		expect(foodNameKey('   ')).toBe('');
	});
});

describe('recently used foods', () => {
	const log = (name: string, at: number | null) => ({ name, at });
	const pick = (items: { name: string; at: number | null }[], extra: { exclude?: Set<string>; limit?: number } = {}) =>
		pickRecentDistinct({ items, keyOf: (i) => foodNameKey(i.name), timeOf: (i) => i.at, ...extra }).map((i) => `${i.name}@${i.at}`);

	it('are newest first, one of each name, keeping the newest of a name', () => {
		expect(pick([log('Oats', 1), log('Eggs', 3), log('oats', 5), log('Rice', 2)])).toEqual(['oats@5', 'Eggs@3', 'Rice@2']);
	});

	it('skip nameless items and anything already shown as a favourite', () => {
		expect(pick([log('', 9), log('Eggs', 3), log('Oats', 2)], { exclude: new Set(['eggs']) })).toEqual(['Oats@2']);
	});

	it('put an item with no time last, and stop at the limit', () => {
		expect(pick([log('A', null), log('B', 1), log('C', 2)], { limit: 2 })).toEqual(['C@2', 'B@1']);
		expect(pick([log('A', null), log('B', 1)])).toEqual(['B@1', 'A@null']);
		expect(pick([log('A', 1)], { limit: 0 })).toEqual([]);
	});
});
