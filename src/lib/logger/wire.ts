// What the phone sends the server when it writes strength data, and the checks
// both ends apply to it. Pure: no Node, no browser.
//
// Ids are minted on the phone. That is what lets a finished workout be saved
// with no signal and sent later, more than once if need be: the server treats a
// second arrival of the same id as the first one arriving again.

import {
	EXERCISE_CATEGORIES,
	LOADING_TYPES,
	SET_TYPES,
	type ExerciseCategory,
	type LoadingType,
	type SetType
} from '../core/enums.ts';
import { REGIONS, type Region } from '../core/load/modality-regions.ts';

/** One set as logged. `weightKg` is 0 for bodyweight, and ADDED load on a bodyweight lift. */
export interface SetInput {
	exerciseId: string;
	reps: number;
	weightKg: number;
	rpe: number | null;
	type: SetType;
}

/** A whole strength session: the header and every set, in log order. */
export interface StrengthSessionInput {
	id: string;
	startMs: number;
	durationMin: number;
	/**
	 * `athlete` when the length was typed or confirmed, `clock` when it was read
	 * off the logger's clock. Absent reads as `clock`. A typed length is never
	 * replaced by the watch's or by an estimate.
	 */
	durationSource?: 'clock' | 'athlete';
	rpe: number;
	notes: string | null;
	sets: SetInput[];
}

/** An exercise the athlete added themselves. */
export interface ExerciseInput {
	id: string;
	name: string;
	region: Region;
	category: ExerciseCategory;
	loadingType: LoadingType;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

// The limits the logger's own fields enforce, so nothing it can produce is
// refused. Duration is wider than the logger's 600 so an imported session can
// still be edited.
export const LIMITS = {
	maxReps: 999,
	maxWeightKg: 9999,
	maxDurationMin: 1440,
	maxSets: 500,
	maxNotes: 5000,
	maxName: 120,
	/** How far ahead of the server's clock a start time may be: clock skew, not a plan. */
	futureSlackMs: 10 * 60_000
} as const;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

const isInt = (v: unknown, lo: number, hi: number): v is number =>
	typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** The name as it is compared for uniqueness: "Zercher squat" and "zercher  Squat" are one lift. */
export function foldExerciseName(name: string): string {
	return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function parseSet(raw: unknown, index: number): Parsed<SetInput> {
	const at = `Set ${index + 1}`;
	if (!isObject(raw)) return fail(`${at} is not an object.`);
	if (!isId(raw.exerciseId)) return fail(`${at} has no exercise.`);
	if (!isInt(raw.reps, 0, LIMITS.maxReps)) return fail(`${at}: reps must be 0 to ${LIMITS.maxReps}.`);
	const weight = raw.weightKg;
	if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0 || weight > LIMITS.maxWeightKg) {
		return fail(`${at}: weight must be 0 to ${LIMITS.maxWeightKg} kg.`);
	}
	const rpe = raw.rpe ?? null;
	if (rpe !== null && !isInt(rpe, 1, 10)) return fail(`${at}: RPE must be 1 to 10.`);
	if (typeof raw.type !== 'string' || !(SET_TYPES as readonly string[]).includes(raw.type)) {
		return fail(`${at}: unknown set type.`);
	}
	return {
		ok: true,
		value: {
			exerciseId: raw.exerciseId,
			reps: raw.reps,
			weightKg: weight,
			rpe,
			type: raw.type as SetType
		}
	};
}

/**
 * Checks a session as received. `nowMs` is the receiver's clock; a start time
 * later than that (beyond clock skew) is refused, because a session that has
 * not happened yet would put load on a day that has not either.
 */
export function parseStrengthSession(raw: unknown, nowMs: number): Parsed<StrengthSessionInput> {
	if (!isObject(raw)) return fail('The session is not an object.');
	if (!isId(raw.id)) return fail('The session has no usable id.');
	if (typeof raw.startMs !== 'number' || !Number.isFinite(raw.startMs) || raw.startMs <= 0) {
		return fail('The session has no start time.');
	}
	if (raw.startMs > nowMs + LIMITS.futureSlackMs) return fail('The start time is in the future.');
	if (!isInt(raw.durationMin, 1, LIMITS.maxDurationMin)) {
		return fail(`Duration must be 1 to ${LIMITS.maxDurationMin} minutes.`);
	}
	const durationSource = raw.durationSource ?? 'clock';
	if (durationSource !== 'clock' && durationSource !== 'athlete') {
		return fail('Unknown duration source.');
	}
	if (!isInt(raw.rpe, 1, 10)) return fail('Session RPE must be 1 to 10.');
	const notes = raw.notes ?? null;
	if (notes !== null && (typeof notes !== 'string' || notes.length > LIMITS.maxNotes)) {
		return fail(`Notes must be text of at most ${LIMITS.maxNotes} characters.`);
	}
	if (!Array.isArray(raw.sets) || raw.sets.length === 0) return fail('A session needs at least one set.');
	if (raw.sets.length > LIMITS.maxSets) return fail(`A session holds at most ${LIMITS.maxSets} sets.`);

	const sets: SetInput[] = [];
	for (let i = 0; i < raw.sets.length; i++) {
		const set = parseSet(raw.sets[i], i);
		if (!set.ok) return set;
		sets.push(set.value);
	}
	const trimmed = notes === null ? null : notes.trim();
	return {
		ok: true,
		value: {
			id: raw.id,
			// Stored in whole seconds, as the rest of the log is.
			startMs: Math.floor(raw.startMs / 1000) * 1000,
			durationMin: raw.durationMin,
			durationSource,
			rpe: raw.rpe,
			notes: trimmed === null || trimmed === '' ? null : trimmed,
			sets
		}
	};
}

/** Checks a custom exercise as received. */
export function parseExercise(raw: unknown): Parsed<ExerciseInput> {
	if (!isObject(raw)) return fail('The exercise is not an object.');
	if (!isId(raw.id)) return fail('The exercise has no usable id.');
	if (typeof raw.name !== 'string') return fail('Give the exercise a name.');
	const name = raw.name.trim().replace(/\s+/g, ' ');
	if (name === '') return fail('Give the exercise a name.');
	if (name.length > LIMITS.maxName) return fail(`A name is at most ${LIMITS.maxName} characters.`);
	if (typeof raw.region !== 'string' || !(REGIONS as readonly string[]).includes(raw.region)) {
		return fail('Say where the fatigue lands.');
	}
	if (
		typeof raw.category !== 'string' ||
		!(EXERCISE_CATEGORIES as readonly string[]).includes(raw.category)
	) {
		return fail('Unknown equipment.');
	}
	if (
		typeof raw.loadingType !== 'string' ||
		!(LOADING_TYPES as readonly string[]).includes(raw.loadingType)
	) {
		return fail('Unknown movement type.');
	}
	return {
		ok: true,
		value: {
			id: raw.id,
			name,
			region: raw.region as Region,
			category: raw.category as ExerciseCategory,
			loadingType: raw.loadingType as LoadingType
		}
	};
}

/** A per-exercise bar in kg, or null to go back to the athlete's default. */
export function parseBar(raw: unknown): Parsed<{ barKg: number | null }> {
	if (!isObject(raw)) return fail('The bar is not an object.');
	const barKg = raw.barKg ?? null;
	if (barKg === null) return { ok: true, value: { barKg: null } };
	if (typeof barKg !== 'number' || !Number.isFinite(barKg) || barKg <= 0 || barKg > 100) {
		return fail('A bar weighs more than 0 and at most 100 kg.');
	}
	return { ok: true, value: { barKg } };
}
