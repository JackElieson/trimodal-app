// The picker used to filter by substring and sort alphabetically. With a
// library of several hundred that buries the obvious answer: typing "bench"
// returned Barbell Bench Press, Bench Dip, Close-Grip Bench Press, Decline
// Bench Press and Incline Bench Press in that order.
//
// Ported from the Flutter app's `test/core/strength/exercise_search_test.dart`.

import { describe, expect, it } from 'vitest';
import { rankExercises } from './exercise-search.ts';

/**
 * Dart's `SearchableExercise` record. The TypeScript module takes accessors
 * rather than a fixed shape and exports no such type, so the test owns it.
 */
interface SearchableExercise {
	id: string;
	name: string;
	/** Epoch milliseconds, or null if never used. */
	lastUsed: number | null;
	aliases: string[];
}

const DAY_MS = 86_400_000;
const base = Date.UTC(2026, 7, 28);

function ex(
	name: string,
	{ usedDaysAgo = null, aliases = [] }: { usedDaysAgo?: number | null; aliases?: string[] } = {}
): SearchableExercise {
	return {
		id: name.toLowerCase().replaceAll(' ', '-'),
		name,
		lastUsed: usedDaysAgo === null ? null : base - usedDaysAgo * DAY_MS,
		aliases
	};
}

const names = (l: SearchableExercise[]) => l.map((e) => e.name);

const rank = (l: SearchableExercise[], q: string) =>
	rankExercises(l, q, {
		nameOf: (e) => e.name,
		lastUsedOf: (e) => e.lastUsed,
		aliasesOf: (e) => e.aliases
	});

describe('match quality leads', () => {
	const library = [
		ex('Barbell Bench Press'),
		ex('Bench Dip'),
		ex('Close-Grip Bench Press'),
		ex('Decline Bench Press'),
		ex('Incline Bench Press')
	];

	it('a name that starts with the query wins', () => {
		expect(names(rank(library, 'bench'))[0]).toBe('Bench Dip');
	});

	it('an exact name beats everything', () => {
		const l = [...library, ex('Bench')];
		expect(names(rank(l, 'bench'))[0]).toBe('Bench');
	});

	it('a word start beats a mid-name substring', () => {
		const l = [ex('Close-Grip Bench Press'), ex('Press Machine')];
		expect(names(rank(l, 'press'))[0]).toBe('Press Machine');
	});

	it('no match is excluded, not ranked last', () => {
		expect(names(rank(library, 'squat'))).toEqual([]);
	});
});

describe('gym abbreviations find the lift', () => {
	const library = [
		ex('Romanian Deadlift', { aliases: ['rdl'] }),
		ex('Overhead Press', { aliases: ['ohp', 'military press'] }),
		ex('Rack Pull'),
		ex('Reverse Deadlift Lunge')
	];

	it('rdl finds the Romanian Deadlift, not the lunge', () => {
		// Taking initials literally ranked Reverse Deadlift Lunge first — its
		// initials really are r-d-l. Aliases are curated for exactly this.
		expect(names(rank(library, 'rdl'))[0]).toBe('Romanian Deadlift');
	});

	it('ohp finds the Overhead Press', () => {
		expect(names(rank(library, 'ohp'))[0]).toBe('Overhead Press');
	});

	it('a second name for the same lift works too', () => {
		expect(names(rank(library, 'military'))[0]).toBe('Overhead Press');
	});

	it('an alias never outranks a real name match', () => {
		const l = [ex('Rack Pull'), ex('Romanian Deadlift', { aliases: ['rack-ish nonsense'] })];
		expect(names(rank(l, 'rack'))[0]).toBe('Rack Pull');
	});
});

describe('what you actually train ranks higher', () => {
	it('with no query, recent lifts come first', () => {
		const library = [
			ex('Zercher Squat'),
			ex('Back Squat', { usedDaysAgo: 2 }),
			ex('Ab Wheel Rollout'),
			ex('Bench Press', { usedDaysAgo: 9 })
		];

		expect(names(rank(library, ''))).toEqual([
			'Back Squat',
			'Bench Press',
			'Ab Wheel Rollout',
			'Zercher Squat'
		]);
	});

	it('never-used lifts stay alphabetical behind the used ones', () => {
		const library = [
			ex('Zercher Squat'),
			ex('Ab Wheel Rollout'),
			ex('Hack Squat', { usedDaysAgo: 30 })
		];

		expect(names(rank(library, ''))).toEqual(['Hack Squat', 'Ab Wheel Rollout', 'Zercher Squat']);
	});

	it('recency breaks ties inside a match band, never across', () => {
		// Bench Dip starts with the query; Barbell Bench Press does not. No
		// amount of recency may promote the weaker match.
		const library = [ex('Bench Dip'), ex('Barbell Bench Press', { usedDaysAgo: 1 })];

		expect(names(rank(library, 'bench'))[0]).toBe('Bench Dip');
	});

	it('within one band, the more recent wins', () => {
		const library = [ex('Bench Press', { usedDaysAgo: 20 }), ex('Bench Dip', { usedDaysAgo: 1 })];

		expect(names(rank(library, 'bench'))[0]).toBe('Bench Dip');
	});
});

describe('robustness', () => {
	it('case and surrounding space do not matter', () => {
		const library = [ex('Back Squat')];
		for (const q of ['back', 'BACK', '  Back  ', 'bAcK']) {
			expect(names(rank(library, q)), q).toEqual(['Back Squat']);
		}
	});

	it('punctuation in a name does not hide its words', () => {
		// "grip" is a word of "Close-Grip Bench Press" despite the hyphen.
		expect(names(rank([ex('Close-Grip Bench Press')], 'grip'))).toEqual(['Close-Grip Bench Press']);
	});

	it('an empty library is empty, not an error', () => {
		expect(rank([], 'anything')).toEqual([]);
	});
});

describe('nobody types the punctuation', () => {
	it('a hyphenated name is found by the spaced query', () => {
		// The failure: "Sit-Up" compared literally against "sit up" matched
		// nothing at all, and the same held for every hyphenated lift in the
		// library — push-up, pull-up, chin-up, step-up, T-bar row, V-up.
		const pairs: [string, string][] = [
			['Sit-Up', 'sit up'],
			['Push-Up', 'push up'],
			['T-Bar Row', 't bar row'],
			['Close-Grip Bench Press', 'close grip'],
			['Neutral-Grip Pull-Up', 'neutral grip pull up']
		];
		for (const [name, query] of pairs) {
			expect(names(rank([ex(name)], query)), query).toEqual([name]);
		}
	});

	it('an apostrophe is dropped, not turned into a gap', () => {
		// Spacing it would make "farmers carry" three tokens against two.
		expect(names(rank([ex("Farmer's Carry")], 'farmers carry'))).toEqual(["Farmer's Carry"]);
		expect(names(rank([ex("Captain's Chair Knee Raise")], 'captains chair'))).toEqual([
			"Captain's Chair Knee Raise"
		]);
	});

	it('the hyphenated name still wins over a mere container', () => {
		const library = [ex('Diamond Push-Up'), ex('Push-Up')];
		expect(names(rank(library, 'push up'))[0]).toBe('Push-Up');
	});
});

describe('a body part is a search, not just a filter', () => {
	const rankIn = (library: [string, string][], q: string) =>
		rankExercises(
			library.map(([name]) => ex(name)),
			q,
			{
				nameOf: (e) => e.name,
				lastUsedOf: (e) => e.lastUsed,
				aliasesOf: (e) => e.aliases,
				groupOf: (e) => library.find(([name]) => name === e.name)![1]
			}
		);

	it('"bicep" reaches the curls, which are not named that', () => {
		const found = rankIn(
			[
				['Barbell Curl', 'Biceps'],
				['Preacher Curl', 'Biceps'],
				['Back Squat', 'Quads']
			],
			'bicep'
		);
		expect(names(found)).toEqual(['Barbell Curl', 'Preacher Curl']);
	});

	it('the group never outranks a name or an alias', () => {
		// Broadens a search; must not reorder one that already worked.
		const found = rankIn(
			[
				['Leg Extension', 'Quads'],
				['Back Squat', 'Quads']
			],
			'leg'
		);
		expect(names(found)[0]).toBe('Leg Extension');
	});

	it('a group word only matches from its start', () => {
		// "back" against Lower Back would otherwise hand every deadlift to a
		// search for back work, and "arm" would collect the forearms.
		const found = rankIn(
			[
				['Deadlift', 'Lower Back'],
				['Wrist Curl', 'Forearms']
			],
			'arm'
		);
		expect(found).toEqual([]);
	});
});
