// Ranking the exercise picker.
//
// Substring filtering sorted by alphabet is fine for a hundred exercises and
// useless for several hundred: typing "bench" put the lift most people mean
// fourth. So matches are banded by how well they match, and what the athlete
// actually trains breaks ties.
//
// Ported from the Flutter app's `exercise_search.dart`.

import { REGION_LABELS, type Region } from '../load/modality-regions.ts';

/**
 * The region wording used wherever an exercise is LISTED. Body-part names
 * describe the movement well enough; only `systemic` needs rewording, because
 * "Systemic" reads as a fatigue bucket rather than what the lift is.
 */
export function exerciseRegionLabel(region: Region): string {
	return region === 'systemic' ? 'Full body' : REGION_LABELS[region];
}

/**
 * Lowercases, drops apostrophes, and flattens every other separator to a
 * single space.
 *
 * Nobody types the punctuation: "Sit-Up" is entered as "sit up", "Farmer's
 * Carry" as "farmers carry". Apostrophes are deleted rather than spaced so
 * "captains chair" still reaches Captain's Chair.
 */
export function normaliseForSearch(s: string): string {
	return s
		.toLowerCase()
		.replace(/['\u2018\u2019]/g, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();
}

/**
 * How well a name matches a query. Lower is better; null means no match.
 *
 * The bands exist because substring matching alone cannot tell "this is the
 * thing you typed" from "this merely contains those letters".
 *
 * `group` is the body part the exercise is filed under, matched last and
 * loosest: "bicep" is not the name of any lift, but it is a request for the
 * curls. It sits below every name and alias band, so it broadens a search
 * rather than reordering one that was already working.
 */
export function matchScore(
	name: string,
	query: string,
	{ aliases = [], group = null }: { aliases?: readonly string[]; group?: string | null } = {}
): number | null {
	const n = normaliseForSearch(name);
	const q = normaliseForSearch(query);
	if (q === '') return 0;

	if (n === q) return 0;
	if (n.startsWith(q)) return 1;

	// An alias typed exactly is as good as the name itself.
	if (aliases.some((a) => normaliseForSearch(a) === q)) return 1;

	const words = n.split(' ').filter((w) => w !== '');
	if (words.some((w) => w.startsWith(q))) return 2;

	if (aliases.some((a) => normaliseForSearch(a).startsWith(q))) return 3;

	if (n.includes(q)) return 4;

	if (group !== null) {
		// Prefix only. A contains-match would hand "back" to every leg exercise
		// through "Lower Back", and "arm" to the forearms.
		if (
			normaliseForSearch(group)
				.split(' ')
				.some((w) => w.startsWith(q))
		) {
			return 5;
		}
	}
	return null;
}

// Dart's `String.compareTo`: by UTF-16 code unit, not by locale.
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The picker's list, filtered and ordered.
 *
 * With no query this is RECENCY FIRST (what someone trains is a far better
 * guess at what they are about to log than the alphabet is), then everything
 * else by name. With a query, match quality leads and recency breaks ties
 * inside each band.
 *
 * `lastUsedOf` returns an instant in epoch milliseconds, or null for never.
 */
export function rankExercises<T>(
	exercises: readonly T[],
	query: string,
	accessors: {
		nameOf: (e: T) => string;
		lastUsedOf?: (e: T) => number | null;
		aliasesOf?: (e: T) => readonly string[];
		groupOf?: (e: T) => string | null;
	}
): T[] {
	const { nameOf, lastUsedOf, aliasesOf, groupOf } = accessors;
	const scored: { item: T; score: number }[] = [];
	for (const e of exercises) {
		const score = matchScore(nameOf(e), query, {
			aliases: aliasesOf?.(e) ?? [],
			group: groupOf?.(e) ?? null
		});
		if (score !== null) scored.push({ item: e, score });
	}

	scored.sort((a, b) => {
		if (a.score !== b.score) return a.score - b.score;
		const aUsed = lastUsedOf?.(a.item) ?? null;
		const bUsed = lastUsedOf?.(b.item) ?? null;
		if (aUsed !== null && bUsed !== null && aUsed !== bUsed) {
			return bUsed - aUsed; // most recent first
		}
		if (aUsed !== null && bUsed === null) return -1;
		if (aUsed === null && bUsed !== null) return 1;
		return compareText(nameOf(a.item).toLowerCase(), nameOf(b.item).toLowerCase());
	});

	return scored.map((s) => s.item);
}
