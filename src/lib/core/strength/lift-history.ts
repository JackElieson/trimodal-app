// One exercise's past: what you did last time, what your records are, and the
// rep-max table. Everything here is derived from the strength rows on demand
// and never stored, so it cannot drift away from the sets it describes.
//
// Weights are canonical kg throughout; converting to the athlete's display
// unit is the view's job. Instants are epoch milliseconds.
//
// Ported from the Flutter app's `lift_history.dart`.

import type { SetType } from '../enums.ts';
import { LoadConstants } from '../load/constants.ts';
import { brzycki1rm } from '../load/load-math.ts';

/** A set as this module wants it: the columns that bear on history. */
export interface HistorySet {
	sessionId: string;
	exerciseId: string;
	order: number;
	reps: number;
	weightKg: number;
	rpe: number | null;
	type: SetType;
}

/** One set inside a `LiftEntry`, stripped of the bookkeeping. */
export interface LiftSet {
	reps: number;
	weightKg: number;
	rpe: number | null;
	type: SetType;
}

/** Everything the athlete did of one exercise in one session, in log order. */
export interface LiftEntry {
	sessionId: string;
	startMs: number;
	sets: LiftSet[];
}

/**
 * A record and the session it was first set in. Ties keep the EARLIER date:
 * the day you first hit it is the achievement. `reps` is the set that set it,
 * or null for a whole-session record.
 */
export interface LiftRecord {
	valueKg: number;
	dateMs: number;
	reps: number | null;
}

/**
 * The headline numbers for one exercise. Every record is null until there is a
 * working set to compute it from: a lifter who has only ever warmed up has no
 * records, and showing zeroes would claim otherwise.
 */
export interface LiftRecords {
	heaviest: LiftRecord | null;
	bestE1rm: LiftRecord | null;
	bestSetVolume: LiftRecord | null;
	bestSessionVolume: LiftRecord | null;
	sessions: number;
	workingSets: number;
	totalVolumeKg: number;
}

/** One session's best trusted e1RM: the chart's point type. */
export interface LiftE1rmPoint {
	dateMs: number;
	e1rmKg: number;
}

/**
 * Whether a set is the real training stimulus for RECORDS. `drop` is excluded
 * alongside `warmup`: its weight reflects fatigue from the set before it, so
 * counting it as a record would reward the drop, not the lift.
 */
export function isWorkingSet(type: SetType): boolean {
	return type === 'working' || type === 'amrap' || type === 'failure';
}

const liftSet = (s: HistorySet): LiftSet => ({
	reps: s.reps,
	weightKg: s.weightKg,
	rpe: s.rpe,
	type: s.type
});

const inLogOrder = (rows: HistorySet[]): LiftSet[] =>
	rows.sort((a, b) => a.order - b.order).map(liftSet);

/**
 * Every session that contained `exerciseId`, NEWEST FIRST.
 *
 * Sets whose session is not in `sessionStarts` are dropped rather than dated
 * to now: a wrong date would move a record onto a day the athlete did not
 * train. Warm-ups are kept, because the logger prefills the whole set list.
 */
export function forExercise(args: {
	sets: Iterable<HistorySet>;
	sessionStarts: ReadonlyMap<string, number>;
	exerciseId: string;
}): LiftEntry[] {
	const bySession = new Map<string, HistorySet[]>();
	for (const set of args.sets) {
		if (set.exerciseId !== args.exerciseId) continue;
		if (!args.sessionStarts.has(set.sessionId)) continue;
		const rows = bySession.get(set.sessionId);
		if (rows) rows.push(set);
		else bySession.set(set.sessionId, [set]);
	}

	const entries: LiftEntry[] = [];
	for (const [sessionId, rows] of bySession) {
		entries.push({
			sessionId,
			startMs: args.sessionStarts.get(sessionId)!,
			sets: inLogOrder(rows)
		});
	}
	return entries.sort((a, b) => b.startMs - a.startMs);
}

/** The most recent session with this lift: what the logger prefills from. */
export function lastPerformance(history: readonly LiftEntry[]): LiftEntry | null {
	return history.length === 0 ? null : history[0];
}

/**
 * The last session of EVERY exercise the athlete has logged, in one pass.
 *
 * Two sessions sharing a start instant resolve to whichever is seen first: a
 * tie means the same lift logged twice in the same minute, and either answer
 * is as true as the other.
 */
export function lastPerformedByExercise(args: {
	sets: Iterable<HistorySet>;
	sessionStarts: ReadonlyMap<string, number>;
}): Map<string, LiftEntry> {
	const acc = new Map<string, { sessionId: string; startMs: number; rows: HistorySet[] }>();
	for (const set of args.sets) {
		const startMs = args.sessionStarts.get(set.sessionId);
		if (startMs === undefined) continue; // orphan; see forExercise
		const current = acc.get(set.exerciseId);
		if (!current || startMs > current.startMs) {
			acc.set(set.exerciseId, { sessionId: set.sessionId, startMs, rows: [set] });
		} else if (current.sessionId === set.sessionId) {
			current.rows.push(set);
		}
	}

	const out = new Map<string, LiftEntry>();
	for (const [exerciseId, v] of acc) {
		out.set(exerciseId, { sessionId: v.sessionId, startMs: v.startMs, sets: inLogOrder(v.rows) });
	}
	return out;
}

/** `history` oldest first, without disturbing the caller's array. */
function oldestFirst(history: readonly LiftEntry[]): LiftEntry[] {
	return [...history].reverse();
}

/**
 * All-time records over the working sets of `history` (newest first, as
 * `forExercise` returns it).
 *
 * `heaviest` and `bestSetVolume` accept any rep count; `bestE1rm` is capped at
 * `e1rmTrustedMaxReps`, because above that Brzycki is measuring endurance.
 *
 * On a bodyweight lift the weight column is what was ADDED, so "heaviest" is
 * the heaviest plate, which is the record people chase. The rest need an
 * external load to mean anything and stay empty.
 */
export function records(
	history: readonly LiftEntry[],
	{ isBodyweight = false }: { isBodyweight?: boolean } = {}
): LiftRecords {
	let heaviest: LiftRecord | null = null;
	let bestE1rm: LiftRecord | null = null;
	let bestSetVolume: LiftRecord | null = null;
	let bestSessionVolume: LiftRecord | null = null;
	let sessions = 0;
	let workingSets = 0;
	let totalVolume = 0;

	// Oldest first, replacing only on a strict improvement, so a record keeps
	// the date it was first set.
	for (const entry of oldestFirst(history)) {
		let sessionVolume = 0;
		let sessionHadWork = false;

		for (const set of entry.sets) {
			if (!isWorkingSet(set.type)) continue;
			sessionHadWork = true;
			workingSets++;

			const volume = set.weightKg * set.reps;
			sessionVolume += volume;
			totalVolume += volume;

			if (set.weightKg <= 0) continue; // bodyweight: no external record

			if (!heaviest || set.weightKg > heaviest.valueKg) {
				heaviest = { valueKg: set.weightKg, dateMs: entry.startMs, reps: set.reps };
			}
			if (isBodyweight) continue;
			if (!bestSetVolume || volume > bestSetVolume.valueKg) {
				bestSetVolume = { valueKg: volume, dateMs: entry.startMs, reps: set.reps };
			}
			if (set.reps <= LoadConstants.e1rmTrustedMaxReps) {
				const e1rm = brzycki1rm(set.weightKg, set.reps);
				if (!bestE1rm || e1rm > bestE1rm.valueKg) {
					bestE1rm = { valueKg: e1rm, dateMs: entry.startMs, reps: set.reps };
				}
			}
		}

		if (!sessionHadWork) continue;
		sessions++;
		if (
			!isBodyweight &&
			sessionVolume > 0 &&
			(!bestSessionVolume || sessionVolume > bestSessionVolume.valueKg)
		) {
			bestSessionVolume = { valueKg: sessionVolume, dateMs: entry.startMs, reps: null };
		}
	}

	return {
		heaviest,
		bestE1rm,
		bestSetVolume,
		bestSessionVolume,
		sessions,
		workingSets,
		totalVolumeKg: isBodyweight ? 0 : totalVolume
	};
}

/**
 * The heaviest working set at each rep count ("what's my best triple?"), keyed
 * by reps, ascending.
 *
 * Empty for a bodyweight lift: its weight column is added load, and a rep-max
 * table of plates is not one.
 */
export function repMaxes(
	history: readonly LiftEntry[],
	{ isBodyweight = false }: { isBodyweight?: boolean } = {}
): Map<number, LiftRecord> {
	if (isBodyweight) return new Map();
	const best = new Map<number, LiftRecord>();
	for (const entry of oldestFirst(history)) {
		for (const set of entry.sets) {
			if (!isWorkingSet(set.type) || set.weightKg <= 0) continue;
			const current = best.get(set.reps);
			if (!current || set.weightKg > current.valueKg) {
				best.set(set.reps, { valueKg: set.weightKg, dateMs: entry.startMs, reps: set.reps });
			}
		}
	}
	return new Map([...best].sort((a, b) => a[0] - b[0]));
}

/**
 * One point per session (that session's best trusted e1RM), OLDEST FIRST,
 * ready to chart. A session with no trusted working set contributes no point
 * rather than a zero, which would draw a cliff that never happened.
 */
export function e1rmSeries(
	history: readonly LiftEntry[],
	{ isBodyweight = false }: { isBodyweight?: boolean } = {}
): LiftE1rmPoint[] {
	// No external load, no 1RM to estimate.
	if (isBodyweight) return [];
	const points: LiftE1rmPoint[] = [];
	for (const entry of oldestFirst(history)) {
		let best = 0;
		for (const set of entry.sets) {
			if (!isWorkingSet(set.type) || set.weightKg <= 0) continue;
			if (set.reps > LoadConstants.e1rmTrustedMaxReps) continue;
			const e1rm = brzycki1rm(set.weightKg, set.reps);
			if (e1rm > best) best = e1rm;
		}
		if (best > 0) points.push({ dateMs: entry.startMs, e1rmKg: best });
	}
	return points;
}
