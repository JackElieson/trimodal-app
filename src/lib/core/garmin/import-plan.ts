// Deciding which watch activities become sessions.
//
// The Flutter app's `planImport`, with one change: an activity that overlaps a
// session already in the log is not just counted as a clash, it is LINKED to
// that session, so the watch's facts about it are kept without a second row.
// A double-counted session inflates fatigue, and inflated fatigue is the
// fastest way to lose trust in every number downstream.

import type { WorkoutSource } from '../enums.ts';
import { MINIMUM_IMPORT_MINUTES } from '../load/import-effort.ts';

export interface ImportCandidate {
	externalId: string;
	startMs: number;
	/** Start plus wall-clock length: the minutes this activity occupied. */
	endMs: number;
	/** Whole minutes of timer time: what the session would be logged at. */
	durationMin: number;
}

/** A session already in the log, deleted ones excluded. */
export interface ExistingSpan {
	sessionId: string;
	startMs: number;
	endMs: number;
	source: WorkoutSource;
	externalId: string | null;
}

export interface ImportPlan<T extends ImportCandidate> {
	/** To write, oldest first. */
	toImport: T[];
	/** Occupies the same minutes as a session already logged; that session stands. */
	linked: Array<{ candidate: T; sessionId: string }>;
	/** Occupies the same minutes as an earlier activity in this same batch. */
	duplicates: Array<{ candidate: T; ofExternalId: string }>;
	tooShort: T[];
	alreadyImported: number;
}

const overlaps = (a: { startMs: number; endMs: number }, b: { startMs: number; endMs: number }) =>
	a.startMs < b.endMs && b.startMs < a.endMs;

/**
 * Sorts `candidates` into what to write and what to leave, in this order:
 *
 * 1. **Same provider id**: imported on an earlier run. `knownIds` must include
 *    the ids of DELETED imports, or a workout the athlete threw away comes
 *    straight back on the next sync.
 * 2. **Too short**: under `MINIMUM_IMPORT_MINUTES`, a watch started by accident.
 * 3. **Overlaps a logged session**: linked to it, whatever its sport. Two real
 *    sessions rarely share minutes, and mis-skipping one is recoverable where
 *    double-counting is not.
 */
export function planImport<T extends ImportCandidate>(args: {
	candidates: readonly T[];
	existing: readonly ExistingSpan[];
	knownIds: ReadonlySet<string>;
	source: WorkoutSource;
}): ImportPlan<T> {
	const known = new Set(args.knownIds);
	for (const s of args.existing) {
		if (s.source === args.source && s.externalId !== null) known.add(s.externalId);
	}
	const plan: ImportPlan<T> = {
		toImport: [],
		linked: [],
		duplicates: [],
		tooShort: [],
		alreadyImported: 0
	};
	const accepted: T[] = [];

	const ordered = [...args.candidates].sort((a, b) => a.startMs - b.startMs);
	for (const c of ordered) {
		if (known.has(c.externalId)) {
			plan.alreadyImported++;
			continue;
		}
		if (c.durationMin < MINIMUM_IMPORT_MINUTES) {
			plan.tooShort.push(c);
			continue;
		}
		const clash = args.existing.find((s) => overlaps(c, s));
		if (clash) {
			plan.linked.push({ candidate: c, sessionId: clash.sessionId });
			continue;
		}
		// A watch and a bike computer both recording one ride must not both land.
		const twin = accepted.find((a) => overlaps(c, a));
		if (twin) {
			plan.duplicates.push({ candidate: c, ofExternalId: twin.externalId });
			continue;
		}
		plan.toImport.push(c);
		accepted.push(c);
		known.add(c.externalId);
	}
	return plan;
}
