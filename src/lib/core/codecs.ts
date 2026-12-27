// Text encodings the Flutter app wrote into single columns. Kept identical so
// a backup imports without rewriting a row.

import { SPORTS, type Sport } from './enums.ts';

// ---- Heart-rate histogram: `bpm:seconds` pairs, comma separated, ascending --
// e.g. "132:180,133:240,134:95". The histogram is stored rather than the zone
// breakdown because it does not depend on the athlete's resting/max heart
// rate, and those change.

/** Encodes a histogram (bpm to seconds) for storage, or null when empty. */
export function encodeHrHistogram(histogram: ReadonlyMap<number, number>): string | null {
	if (histogram.size === 0) return null;
	return [...histogram.keys()]
		.sort((a, b) => a - b)
		.filter((bpm) => (histogram.get(bpm) ?? 0) > 0)
		.map((bpm) => `${bpm}:${histogram.get(bpm)}`)
		.join(',');
}

/**
 * Reads back a stored histogram. Forgiving by design: null, blank or malformed
 * input gives an empty map, so a bad value loses a zone card, not a screen.
 */
export function decodeHrHistogram(encoded: string | null | undefined): Map<number, number> {
	const out = new Map<number, number>();
	if (!encoded) return out;
	for (const pair of encoded.split(',')) {
		const colon = pair.indexOf(':');
		if (colon <= 0) continue;
		const bpm = parseStrictInt(pair.slice(0, colon));
		const seconds = parseStrictInt(pair.slice(colon + 1));
		if (bpm == null || seconds == null || bpm <= 0 || seconds <= 0) continue;
		out.set(bpm, (out.get(bpm) ?? 0) + seconds);
	}
	return out;
}

/** An integer written as plain digits with an optional sign, or null. */
function parseStrictInt(text: string): number | null {
	return /^[+-]?\d+$/.test(text) ? Number(text) : null;
}

// ---- Trained modalities: comma-separated Sport names ------------------------

/**
 * The sports the app currently offers. A deliberate, temporary narrowing: the
 * other sports still exist and sessions logged under them still decode.
 */
export const OFFERED_SPORTS: ReadonlySet<Sport> = new Set<Sport>(['strength', 'run', 'swim']);

/** Serialises a set of sports, in `SPORTS` order so it encodes stably. */
export function encodeTrainedSports(sports: ReadonlySet<Sport>): string {
	return SPORTS.filter((s) => sports.has(s)).join(',');
}

/**
 * Parses a stored value. Null when the athlete has never answered. Unknown
 * names are skipped, and the result is NOT filtered by what is offered: what
 * someone already said is not rewritten behind them.
 */
export function decodeTrainedSports(raw: string | null | undefined): Set<Sport> | null {
	if (raw == null || raw.trim() === '') return null;
	const out = new Set<Sport>();
	for (const part of raw.split(',')) {
		const name = part.trim();
		if ((SPORTS as readonly string[]).includes(name)) out.add(name as Sport);
	}
	return out.size === 0 ? null : out;
}

/** The stored set, or everything on offer when unanswered. */
export function decodeTrainedSportsOrAll(raw: string | null | undefined): Set<Sport> {
	return decodeTrainedSports(raw) ?? new Set(OFFERED_SPORTS);
}
