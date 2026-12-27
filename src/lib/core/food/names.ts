// "Is this the same food?" answered one way everywhere: the recents list and
// the favourite star both compare on this key.

/** Lower case, trimmed, runs of whitespace as one space. Empty means no usable name. */
export function foodNameKey(raw: string): string {
	return raw.toLowerCase().trim().replace(/\s+/g, ' ');
}

/**
 * The most recently used distinct items, newest first, at most `limit`.
 *
 * Sorted by time (a missing time sorts last), then the first of each key is
 * kept. Items with an empty key are skipped, and so are keys in `exclude`,
 * which is how a favourite is kept from showing again under "Recent".
 */
export function pickRecentDistinct<T>(args: {
	items: readonly T[];
	keyOf: (item: T) => string;
	timeOf: (item: T) => number | null;
	exclude?: ReadonlySet<string>;
	limit?: number;
}): T[] {
	const limit = args.limit ?? 10;
	if (limit <= 0) return [];
	const sorted = [...args.items].sort((a, b) => (args.timeOf(b) ?? 0) - (args.timeOf(a) ?? 0));
	const seen = new Set<string>();
	const out: T[] = [];
	for (const item of sorted) {
		const key = args.keyOf(item);
		if (key === '') continue;
		if (args.exclude?.has(key)) continue;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(item);
		if (out.length >= limit) break;
	}
	return out;
}
