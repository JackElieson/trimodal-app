// The strength logger's state and every rule that changes it. Pure: no
// browser, no Svelte, no clock (the time is always an argument), so the rules
// can be tested without a screen.
//
// The rules follow the Flutter app's `strength_log_view.dart`. Where this
// differs, it is on purpose and it says so:
//   * The clock stops counting once nothing has been logged for a while (see
//     `clockEnd` in session-volume.ts). The Flutter clock ran until Finish.
//   * A draft is never thrown away for being old. The Flutter app dropped one
//     after 12 hours; with the clock rule above an old draft can still be
//     finished truthfully, and dropping it lost real sets.

import type { SetType, UnitSystem } from '../core/enums.ts';
import {
	exerciseAliases,
	exerciseAssistedFraction,
	exerciseBodyweightFraction
} from '../core/data/exercise-library.ts';
import { LoadConstants } from '../core/load/constants.ts';
import { brzycki1rm, roundHalfAwayFromZero } from '../core/load/load-math.ts';
import { isWorkingSet, type LiftEntry } from '../core/strength/lift-history.ts';
import {
	IMPERIAL_BAR_LB,
	IMPERIAL_PLATES_LB,
	KG_PER_LB,
	METRIC_BAR_KG,
	METRIC_PLATES_KG,
	decodePlates,
	sanitizePlates
} from '../core/strength/plate-math.ts';
import { estimateSessionRpe, type SessionRpeSource } from '../core/strength/session-rpe.ts';
import {
	IDLE_CLOCK_LIMIT_MINUTES,
	clockEnd,
	doubtfulBelowMinutes,
	formatVolume,
	impossibleBelowMinutes,
	suggestedMinutes,
	totalKgMoved,
	type VolumeSetInput
} from '../core/strength/session-volume.ts';
import type { LoggerContext, LoggerExercise } from './context.ts';
import type { StrengthSessionInput } from './wire.ts';

// ---- the draft ----------------------------------------------------------------

/** One set row. `weight` is in the athlete's DISPLAY unit. */
export interface LoggerSet {
	/** Identifies the row on screen; never stored on the server. */
	key: string;
	reps: number;
	/** On a bodyweight lift this is ADDED load; 0 is bodyweight alone. */
	weight: number;
	type: SetType;
	rpe: number | null;
	/** The tick. A progress marker only: every row is saved, ticked or not. */
	done: boolean;
	/** What was done at this position last time, for the PREVIOUS column. */
	last: { reps: number; weight: number } | null;
}

/** One exercise in the session, with its sets in log order. */
export interface LoggerBlock {
	key: string;
	exerciseId: string;
	sets: LoggerSet[];
	/** When the session this block was prefilled from started, or null. */
	prefilledFromMs: number | null;
}

/** A session part-way through being logged. Plain data, so it stores as JSON. */
export interface LoggerDraft {
	v: 1;
	/** Minted when the session starts, so saving it twice saves it once. */
	sessionId: string;
	units: UnitSystem;
	/** The routine's name when started from one. */
	title: string | null;
	startMs: number;
	durationMin: number;
	/** Whether `durationMin` is a number the athlete set, or where the clock had got to. */
	durationIsOwn: boolean;
	rpe: number;
	/** Where `rpe` came from. A number the athlete set is never overwritten by a guess. */
	rpeSource: SessionRpeSource;
	notes: string;
	blocks: LoggerBlock[];
	/** When a set was last added, changed or ticked. */
	lastActivityMs: number;
	/** Time already excluded from the clock: stretches with nothing logged. */
	pausedMs: number;
	savedAtMs: number;
}

export const MIN_DURATION = 1;
export const MAX_DURATION = 600;
export const MAX_REPS = 999;
export const MAX_WEIGHT = 9999;

/**
 * A fresh, empty session starting now, or (`past`) one that already happened:
 * sets being added to a workout the watch recorded. A past session's length is
 * given, not clocked: the time since it started is not time spent lifting.
 */
export function newDraft(args: {
	sessionId: string;
	units: UnitSystem;
	nowMs: number;
	title?: string | null;
	past?: { startMs: number; durationMin: number } | null;
}): LoggerDraft {
	const past = args.past && args.past.startMs < args.nowMs ? args.past : null;
	return {
		v: 1,
		sessionId: args.sessionId,
		units: args.units,
		title: args.title ?? null,
		startMs: past?.startMs ?? args.nowMs,
		durationMin: past ? clampDuration(past.durationMin) : MIN_DURATION,
		durationIsOwn: past !== null,
		rpe: LoadConstants.defaultSessionRpe,
		rpeSource: 'fallback',
		notes: '',
		blocks: [],
		lastActivityMs: args.nowMs,
		pausedMs: 0,
		savedAtMs: args.nowMs
	};
}

// ---- exercises ------------------------------------------------------------------

/** An exercise with everything the logger and the picker read off it. */
export interface ExerciseOption extends LoggerExercise {
	isBodyweight: boolean;
	isBarbell: boolean;
	/** When the athlete last logged a set of it, or null if never. */
	lastUsedMs: number | null;
	aliases: readonly string[];
	/** Share of bodyweight the movement supports. 1 where the library says nothing. */
	bodyweightFraction: number;
	/** Set where the logged weight is assistance rather than load. */
	assistedFraction: number | null;
}

export function exerciseOption(
	exercise: LoggerExercise,
	last: LiftEntry | undefined
): ExerciseOption {
	return {
		...exercise,
		isBodyweight: exercise.category === 'bodyweight',
		isBarbell: exercise.category === 'barbell',
		lastUsedMs: last?.startMs ?? null,
		aliases: exerciseAliases(exercise.id) ?? [],
		bodyweightFraction: exerciseBodyweightFraction(exercise.id) ?? 1,
		assistedFraction: exerciseAssistedFraction(exercise.id) ?? null
	};
}

/** Every exercise the athlete can pick, keyed by id. */
export function exerciseOptions(context: LoggerContext): Map<string, ExerciseOption> {
	const out = new Map<string, ExerciseOption>();
	for (const e of context.exercises) {
		out.set(e.id, exerciseOption(e, Object.hasOwn(context.last, e.id) ? context.last[e.id] : undefined));
	}
	return out;
}

// ---- units ----------------------------------------------------------------------

export const unitLabel = (units: UnitSystem) => (units === 'metric' ? 'kg' : 'lb');

/**
 * Canonical kg into the display unit, rounded to a tenth. The rounding is the
 * point: a weight typed as 185 lb is stored as 83.9146 kg, and coming back the
 * other way lands on 185.00000000000003.
 */
export function toDisplay(kg: number, units: UnitSystem): number {
	const v = units === 'metric' ? kg : kg / KG_PER_LB;
	return roundHalfAwayFromZero(v * 10) / 10;
}

export function toKg(display: number, units: UnitSystem): number {
	return units === 'metric' ? display : display * KG_PER_LB;
}

/** Drops a trailing .0 (100 not 100.0); keeps a half step (102.5). */
export function fmtWeight(w: number): string {
	return w === Math.round(w) ? w.toFixed(0) : w.toFixed(1);
}

/**
 * What the weight field shows. A bodyweight lift with nothing added shows
 * nothing (the "BW" hint takes over) rather than a zero that would read as
 * "nothing was lifted".
 */
export function weightText(w: number, bodyweight: boolean): string {
	return bodyweight && w <= 0 ? '' : fmtWeight(w);
}

/** What an empty loaded lift opens at: the bar. */
export const defaultWeight = (units: UnitSystem) =>
	units === 'metric' ? METRIC_BAR_KG : IMPERIAL_BAR_LB;

/** The athlete's bar and plates in their display unit, for one exercise. */
export function barAndPlates(
	context: Pick<LoggerContext, 'units' | 'barKg' | 'plateSetKg' | 'exerciseBars'>,
	exerciseId: string
): { bar: number; plates: number[] } {
	const metric = context.units === 'metric';
	const show = (kg: number) => toDisplay(kg, context.units);
	const own = Object.hasOwn(context.exerciseBars, exerciseId)
		? context.exerciseBars[exerciseId]
		: undefined;
	const platesKg = decodePlates(context.plateSetKg);
	return {
		bar:
			own !== undefined
				? show(own)
				: context.barKg === null
					? metric
						? METRIC_BAR_KG
						: IMPERIAL_BAR_LB
					: show(context.barKg),
		plates:
			platesKg === null
				? [...(metric ? METRIC_PLATES_KG : IMPERIAL_PLATES_LB)]
				: sanitizePlates(platesKg.map(show))
	};
}

// ---- building blocks --------------------------------------------------------------

/** Mints row keys. The caller supplies it so the model stays deterministic under test. */
export type KeySource = () => string;

/**
 * A new block for `exercise`, prefilled from the last time it was trained.
 *
 * One row per set last time, each with last time's numbers; past the end of
 * history (a routine asking for more sets) the last set is repeated, which is
 * the shape a lifter adding a set expects. A routine's reps are a prescription
 * and win over history; its weight always comes from history.
 */
export function newBlock(args: {
	exercise: ExerciseOption;
	last: LiftEntry | undefined;
	units: UnitSystem;
	key: KeySource;
	targetSets?: number | null;
	targetReps?: number | null;
}): LoggerBlock {
	const { exercise, last, units, key } = args;
	const fallback = exercise.isBodyweight ? 0 : defaultWeight(units);
	const history = last?.sets ?? [];
	const count = args.targetSets ?? (history.length === 0 ? 1 : history.length);

	const sets: LoggerSet[] = [];
	for (let i = 0; i < count; i++) {
		const source =
			history.length === 0 ? null : history[i < history.length ? i : history.length - 1];
		// On a bodyweight lift this is last time's ADDED load.
		const weight = source === null ? fallback : toDisplay(source.weightKg, units);
		sets.push({
			key: key(),
			reps: args.targetReps ?? source?.reps ?? 5,
			weight,
			type: source?.type ?? 'working',
			rpe: null,
			done: false,
			// Only a set that really happened has something to go back to.
			last: source !== null && i < history.length ? { reps: source.reps, weight } : null
		});
	}
	return {
		key: key(),
		exerciseId: exercise.id,
		sets,
		prefilledFromMs: history.length === 0 ? null : last!.startMs
	};
}

/** Adds a row copying the block's last one. Always a working set. */
export function addSet(block: LoggerBlock, exercise: ExerciseOption, units: UnitSystem, key: KeySource): void {
	const last = block.sets.at(-1);
	const fallback = exercise.isBodyweight ? 0 : defaultWeight(units);
	block.sets.push({
		key: key(),
		reps: last?.reps ?? 5,
		weight: last?.weight ?? fallback,
		type: 'working',
		rpe: null,
		done: false,
		last: null
	});
}

/** Removes a set; a block left with none goes with it. */
export function removeSet(draft: LoggerDraft, blockKey: string, setKey: string): void {
	const block = draft.blocks.find((b) => b.key === blockKey);
	if (!block) return;
	block.sets = block.sets.filter((s) => s.key !== setKey);
	if (block.sets.length === 0) draft.blocks = draft.blocks.filter((b) => b.key !== blockKey);
}

/**
 * How hard this lift was, or null when nobody said.
 *
 * Read off the working sets rather than stored beside them: a per-lift RPE is
 * "every working set here felt like this". Null when the sets disagree.
 */
export function blockRpe(block: LoggerBlock): number | null {
	let seen: number | null = null;
	for (const set of block.sets) {
		if (set.type === 'warmup') continue;
		if (set.rpe === null) return null;
		if (seen !== null && set.rpe !== seen) return null;
		seen = set.rpe;
	}
	return seen;
}

export function setBlockRpe(block: LoggerBlock, rpe: number | null): void {
	for (const set of block.sets) {
		if (set.type !== 'warmup') set.rpe = rpe;
	}
}

const TYPE_GLYPH: Partial<Record<SetType, string>> = {
	warmup: 'W',
	drop: 'D',
	failure: 'F',
	amrap: 'A'
};

/**
 * What each row's set-number cell shows: a letter for a typed set, otherwise
 * its number among the plain ones, so warm-ups and drops do not use one up.
 */
export function setLabels(block: LoggerBlock): string[] {
	let n = 0;
	return block.sets.map((s) => TYPE_GLYPH[s.type] ?? String(++n));
}

/** Parses a typed rep count. Null means "ignore it and keep the old value". */
export function parseReps(text: string): number | null {
	if (!/^\d+$/.test(text.trim())) return null;
	const v = Number(text.trim());
	return v > 0 ? Math.min(v, MAX_REPS) : null;
}

/**
 * Parses a typed weight. An empty field is bodyweight-alone on a bodyweight
 * lift and ignored on a loaded one. Null means "ignore it".
 */
export function parseWeight(text: string, bodyweight: boolean): number | null {
	const clean = text.trim().replace(',', '.');
	if (clean === '') return bodyweight ? 0 : null;
	if (!/^(\d+\.?\d*|\.\d+)$/.test(clean)) return null;
	return Math.min(Math.max(Number(clean), 0), MAX_WEIGHT);
}

// ---- reading the session ------------------------------------------------------------

export const setCount = (draft: LoggerDraft) =>
	draft.blocks.reduce((n, b) => n + b.sets.length, 0);

type Options = ReadonlyMap<string, ExerciseOption>;

function volumeSets(block: LoggerBlock, exercise: ExerciseOption | undefined, units: UnitSystem): VolumeSetInput[] {
	return block.sets.map((s) => ({
		reps: s.reps,
		weightKg: toKg(s.weight, units),
		type: s.type,
		isBodyweight: exercise?.isBodyweight ?? false,
		bodyweightFraction: exercise?.bodyweightFraction ?? 1,
		assistedFraction: exercise?.assistedFraction ?? null
	}));
}

const allVolumeSets = (draft: LoggerDraft, options: Options) =>
	draft.blocks.flatMap((b) => volumeSets(b, options.get(b.exerciseId), draft.units));

/**
 * "Volume 1,680 kg · 14 sets", or null before there is anything to weigh.
 * Warm-ups count toward neither number.
 */
export function volumeLabel(draft: LoggerDraft, options: Options, bodyweightKg: number | null): string | null {
	const sets = allVolumeSets(draft, options);
	const counted = sets.filter((s) => s.type !== 'warmup').length;
	if (counted === 0) return null;
	const kg = totalKgMoved(sets, bodyweightKg);
	if (kg <= 0) return null;
	return `Volume ${formatVolume(kg, { metric: draft.units === 'metric' })} · ${counted} ${counted === 1 ? 'set' : 'sets'}`;
}

export interface BlockStat {
	label: string;
	value: string;
	/** The change against last session, already formatted, or null when there is none worth showing. */
	delta: string | null;
	up: boolean;
}

/** The best estimated 1RM among sets, in whatever unit their weights are in. */
function bestE1rm(sets: readonly { reps: number; weight: number; type: SetType }[]): number | null {
	let best: number | null = null;
	for (const set of sets) {
		if (!isWorkingSet(set.type)) continue;
		if (set.weight <= 0 || set.reps < 1) continue;
		if (set.reps > LoadConstants.e1rmTrustedMaxReps) continue;
		const e = brzycki1rm(set.weight, set.reps);
		if (best === null || e > best) best = e;
	}
	return best;
}

/**
 * A block's footer: volume and estimated 1RM, each against last session. The
 * two are labelled separately because they are different readings, and a delta
 * is shown only when it is bigger than the rounding on the numbers themselves.
 */
export function blockStats(args: {
	block: LoggerBlock;
	exercise: ExerciseOption;
	last: LiftEntry | undefined;
	units: UnitSystem;
	bodyweightKg: number | null;
}): BlockStat[] {
	const { block, exercise, last, units, bodyweightKg } = args;
	const metric = units === 'metric';
	const out: BlockStat[] = [];

	const volume = totalKgMoved(volumeSets(block, exercise, units), bodyweightKg);
	if (volume > 0) {
		// Last session's, computed by the same call, so the two cannot be measured differently.
		const was = last
			? totalKgMoved(
					last.sets.map((s) => ({
						reps: s.reps,
						weightKg: s.weightKg,
						type: s.type,
						isBodyweight: exercise.isBodyweight,
						bodyweightFraction: exercise.bodyweightFraction,
						assistedFraction: exercise.assistedFraction
					})),
					bodyweightKg
				)
			: null;
		const d = was === null || was <= 0 ? null : volume - was;
		out.push({
			label: 'Volume',
			value: formatVolume(volume, { metric }),
			delta: d === null || Math.abs(d) < 1 ? null : formatVolume(Math.abs(d), { metric }),
			up: (d ?? 0) > 0
		});
	}

	if (!exercise.isBodyweight) {
		const best = bestE1rm(block.sets);
		if (best !== null) {
			const was = last
				? bestE1rm(
						last.sets.map((s) => ({
							reps: s.reps,
							weight: metric ? s.weightKg : s.weightKg / KG_PER_LB,
							type: s.type
						}))
					)
				: null;
			const d = was === null ? null : best - was;
			out.push({
				label: 'Est. 1RM',
				value: `${fmtWeight(best)} ${unitLabel(units)}`,
				delta: d === null || Math.abs(d) < 0.1 ? null : fmtWeight(Math.abs(d)),
				up: (d ?? 0) > 0
			});
		}
	}
	return out;
}

// ---- effort and the clock -------------------------------------------------------------

/**
 * Re-guesses the session RPE from the sets, unless the athlete has set it.
 * Called on every change: the session gets harder as it goes, and a guess made
 * at set one is a guess about a different session.
 */
export function syncRpe(draft: LoggerDraft, bestE1rmKg: Readonly<Record<string, number>>): void {
	if (draft.rpeSource === 'athlete') return;
	const guess = estimateSessionRpe(
		draft.blocks.flatMap((b) =>
			b.sets.map((s) => ({
				exerciseId: b.exerciseId,
				reps: s.reps,
				weightKg: toKg(s.weight, draft.units),
				rpe: s.rpe,
				type: s.type
			}))
		),
		(id) => (Object.hasOwn(bestE1rmKg, id) ? bestE1rmKg[id] : undefined)
	);
	draft.rpe = guess.rpe;
	draft.rpeSource = guess.source;
}

/**
 * Records that the athlete just logged something.
 *
 * If the logger had sat untouched for longer than the idle limit, that stretch
 * is taken off the clock for good: coming back to add a set hours later must
 * not turn the hours into training.
 */
export function touch(draft: LoggerDraft, nowMs: number): void {
	const idleMs = nowMs - draft.lastActivityMs;
	if (idleMs > IDLE_CLOCK_LIMIT_MINUTES * 60_000) draft.pausedMs += idleMs;
	draft.lastActivityMs = nowMs;
}

export interface ClockReading {
	/** Whole minutes of training, 1 to 600. */
	minutes: number;
	/** Seconds of training, for the stopwatch. */
	seconds: number;
	/** Whether the clock has stopped because nothing has been logged for a while. */
	stopped: boolean;
	/** Where the clock is being read: now, or the last thing logged. */
	endMs: number;
}

/** What the session clock reads at `nowMs`. */
export function readClock(
	draft: Pick<LoggerDraft, 'startMs' | 'lastActivityMs' | 'pausedMs'>,
	nowMs: number
): ClockReading {
	const { endMs, idle } = clockEnd({ lastActivityMs: draft.lastActivityMs, nowMs });
	const ms = Math.max(0, endMs - draft.startMs - draft.pausedMs);
	return {
		minutes: Math.min(Math.max(Math.floor(ms / 60_000), MIN_DURATION), MAX_DURATION),
		seconds: Math.floor(ms / 1000),
		stopped: idle,
		endMs
	};
}

/** Follows the clock, until the athlete sets a duration of their own. */
export function syncClock(draft: LoggerDraft, nowMs: number): void {
	if (draft.durationIsOwn) return;
	draft.durationMin = readClock(draft, nowMs).minutes;
}

export const clampDuration = (minutes: number) =>
	Math.min(Math.max(Math.round(minutes), MIN_DURATION), MAX_DURATION);

// ---- finishing --------------------------------------------------------------------------

export const isFuture = (draft: LoggerDraft, nowMs: number) => draft.startMs > nowMs;

export const canSave = (draft: LoggerDraft, nowMs: number) =>
	setCount(draft) > 0 && !isFuture(draft, nowMs);

export function saveLabel(draft: LoggerDraft, args: { nowMs: number; editing: boolean }): string {
	const n = setCount(draft);
	if (n === 0) return 'Add a set to save';
	if (isFuture(draft, args.nowMs)) return 'Fix the start time to save';
	if (args.editing) return 'Save changes';
	return `Save · ${n} ${n === 1 ? 'set' : 'sets'}`;
}

/** Why the athlete is being asked to confirm the session's length before it is saved. */
export interface DurationDoubt {
	/**
	 *  - `impossible`: the sets cannot physically fit in the time.
	 *  - `doubtful`: a clock duration so short the session was logged after it happened.
	 *  - `idle`: the clock ran on with nothing being logged, and that time was left out.
	 */
	reason: 'impossible' | 'doubtful' | 'idle';
	sets: number;
	/** The duration being questioned. */
	minutes: number;
	/** What the length field opens at. */
	proposed: number;
	/** For `idle`: how long the clock ran from start to now, in minutes. */
	wallMinutes: number;
}

/**
 * Whether the duration about to be saved needs the athlete's eye. Null means
 * save it.
 *
 * Only what the load is at stake over interrupts: a session that cannot be
 * true, one the clock plainly did not time, and one where the clock ran on
 * after the training stopped.
 */
export function durationDoubt(
	draft: LoggerDraft,
	args: { nowMs: number; editing: boolean }
): DurationDoubt | null {
	const rows = draft.blocks.flatMap((b) => b.sets);
	const working = rows.filter((s) => s.type !== 'warmup').length;
	const sets = rows.length;
	const minutes = draft.durationMin;
	const suggested = suggestedMinutes(working);
	const wallMinutes = Math.max(0, Math.floor((args.nowMs - draft.startMs) / 60_000));
	const base = { sets, minutes, wallMinutes };

	const impossibleBelow = impossibleBelowMinutes(rows);
	if (impossibleBelow > 0 && minutes < impossibleBelow) {
		return { ...base, reason: 'impossible', proposed: suggested };
	}
	if (draft.durationIsOwn || args.editing) return null;
	if (minutes < doubtfulBelowMinutes(working)) {
		return { ...base, reason: 'doubtful', proposed: suggested };
	}
	if (draft.pausedMs > 0 || readClock(draft, args.nowMs).stopped) {
		return { ...base, reason: 'idle', proposed: minutes };
	}
	return null;
}

/** The finished session as the server takes it: sets in block order, weights in kg. */
export function toSessionInput(draft: LoggerDraft): StrengthSessionInput {
	const notes = draft.notes.trim();
	return {
		id: draft.sessionId,
		startMs: draft.startMs,
		durationMin: draft.durationMin,
		durationSource: draft.durationIsOwn ? 'athlete' : 'clock',
		rpe: draft.rpe,
		notes: notes === '' ? null : notes,
		sets: draft.blocks.flatMap((b) =>
			b.sets.map((s) => ({
				exerciseId: b.exerciseId,
				reps: s.reps,
				weightKg: toKg(s.weight, draft.units),
				rpe: s.rpe,
				type: s.type
			}))
		)
	};
}

/**
 * A saved session as a draft, for editing. Sets are grouped by exercise in
 * first-appearance order. The duration and RPE are the record's, so both are
 * marked as the athlete's own and neither the clock nor the estimator moves
 * them.
 */
export function draftFromSession(args: {
	/** A saved session. Where its length came from is the server's to keep, so it is not read here. */
	session: Omit<StrengthSessionInput, 'durationSource'>;
	units: UnitSystem;
	nowMs: number;
	key: KeySource;
}): LoggerDraft {
	const { session, units, key } = args;
	const blocks: LoggerBlock[] = [];
	const byExercise = new Map<string, LoggerBlock>();
	for (const set of session.sets) {
		let block = byExercise.get(set.exerciseId);
		if (!block) {
			block = { key: key(), exerciseId: set.exerciseId, sets: [], prefilledFromMs: null };
			byExercise.set(set.exerciseId, block);
			blocks.push(block);
		}
		block.sets.push({
			key: key(),
			reps: set.reps,
			weight: toDisplay(set.weightKg, units),
			type: set.type,
			rpe: set.rpe,
			done: false,
			last: null
		});
	}
	return {
		v: 1,
		sessionId: session.id,
		units,
		title: null,
		startMs: session.startMs,
		durationMin: session.durationMin,
		durationIsOwn: true,
		rpe: session.rpe,
		rpeSource: 'athlete',
		notes: session.notes ?? '',
		blocks,
		lastActivityMs: args.nowMs,
		pausedMs: 0,
		savedAtMs: args.nowMs
	};
}

/**
 * A stored draft brought up to date with what the athlete can now pick and the
 * units they now use. Blocks whose exercise is gone are dropped; null when
 * nothing is left or the stored thing is not a draft.
 */
export function reviveDraft(raw: unknown, options: Options, units: UnitSystem): LoggerDraft | null {
	if (typeof raw !== 'object' || raw === null) return null;
	const d = raw as Partial<LoggerDraft>;
	if (d.v !== 1 || typeof d.sessionId !== 'string' || !Array.isArray(d.blocks)) return null;
	if (typeof d.startMs !== 'number' || !Number.isFinite(d.startMs)) return null;

	const convert = (w: number) =>
		d.units === units ? w : toDisplay(toKg(w, d.units === 'imperial' ? 'imperial' : 'metric'), units);
	const blocks: LoggerBlock[] = [];
	for (const b of d.blocks) {
		if (!b || typeof b.exerciseId !== 'string' || !Array.isArray(b.sets)) continue;
		if (!options.has(b.exerciseId)) continue;
		const sets = b.sets
			.filter((s) => s && typeof s.reps === 'number' && typeof s.weight === 'number')
			.map((s) => ({
				...s,
				weight: convert(s.weight),
				last: s.last ? { reps: s.last.reps, weight: convert(s.last.weight) } : null
			}));
		if (sets.length > 0) blocks.push({ ...b, sets });
	}
	if (blocks.length === 0) return null;

	return {
		v: 1,
		sessionId: d.sessionId,
		units,
		title: typeof d.title === 'string' ? d.title : null,
		startMs: d.startMs,
		durationMin: typeof d.durationMin === 'number' ? clampDuration(d.durationMin) : MIN_DURATION,
		durationIsOwn: d.durationIsOwn === true,
		rpe: typeof d.rpe === 'number' ? d.rpe : LoadConstants.defaultSessionRpe,
		// A draft with no source is treated as a guess: the estimator may move
		// a guess, and never touches a number it believes the athlete set.
		rpeSource: d.rpeSource ?? 'fallback',
		notes: typeof d.notes === 'string' ? d.notes : '',
		blocks,
		lastActivityMs: typeof d.lastActivityMs === 'number' ? d.lastActivityMs : d.startMs,
		pausedMs: typeof d.pausedMs === 'number' ? d.pausedMs : 0,
		savedAtMs: typeof d.savedAtMs === 'number' ? d.savedAtMs : d.startMs
	};
}

// ---- words --------------------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Calendar days from `b` to `a` on the device's own calendar. */
function calendarDaysBetween(a: Date, b: Date): number {
	const utc = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
	return Math.round((utc(a) - utc(b)) / 86_400_000);
}

export function clockTime(t: Date): string {
	const hour12 = t.getHours() % 12 === 0 ? 12 : t.getHours() % 12;
	return `${hour12}:${String(t.getMinutes()).padStart(2, '0')} ${t.getHours() < 12 ? 'AM' : 'PM'}`;
}

/** "Today 1:07 PM", "Yesterday 6:40 PM", "Aug 27, 6:40 PM", "Aug 27 2025, 6:40 PM". */
export function formatWhen(ms: number, nowMs: number): string {
	const t = new Date(ms);
	const now = new Date(nowMs);
	const diff = calendarDaysBetween(now, t);
	if (diff === 0) return `Today ${clockTime(t)}`;
	if (diff === 1) return `Yesterday ${clockTime(t)}`;
	const date = `${MONTHS[t.getMonth()]} ${t.getDate()}`;
	return t.getFullYear() === now.getFullYear()
		? `${date}, ${clockTime(t)}`
		: `${date} ${t.getFullYear()}, ${clockTime(t)}`;
}

/** "today" / "yesterday" / "4 days ago" / "Jun 12". */
export function agoLabel(ms: number, nowMs: number): string {
	const day = new Date(ms);
	const days = calendarDaysBetween(new Date(nowMs), day);
	if (days <= 0) return 'today';
	if (days === 1) return 'yesterday';
	if (days < 7) return `${days} days ago`;
	return `${MONTHS[day.getMonth()]} ${day.getDate()}`;
}

/** The running clock: `12:34` or `1:12:34`. */
export function stopwatch(totalSeconds: number): string {
	const secs = Math.max(0, Math.floor(totalSeconds));
	const h = Math.floor(secs / 3600);
	const m = Math.floor((secs % 3600) / 60);
	const s = String(secs % 60).padStart(2, '0');
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** A length of time short enough for a caption: "14 min", "2h", "2h 5m". */
export function shortDuration(minutes: number): string {
	if (minutes < 60) return `${Math.max(1, minutes)} min`;
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** Borg's words for a session RPE, 1 to 10. */
export const RPE_WORDS = [
	'',
	'Very easy',
	'Easy',
	'Moderate',
	'Somewhat hard',
	'Hard',
	'Harder',
	'Very hard',
	'Very hard+',
	'Extremely hard',
	'Maximal'
] as const;

/** How the header credits a session RPE the athlete did not set. Null means "show Borg's word". */
export function rpeSourceLabel(source: SessionRpeSource): string | null {
	switch (source) {
		case 'taggedSets':
			return 'from your lifts';
		case 'intensity':
			return 'estimated';
		case 'fallback':
			return 'assumed';
		case 'athlete':
			return null;
	}
}

/** The per-lift effort choices, hardest first. Null is "don't record it". */
export const LIFT_EFFORT_CHOICES: readonly { rpe: number | null; meaning: string }[] = [
	{ rpe: 10, meaning: 'Nothing left' },
	{ rpe: 9, meaning: '1 more rep' },
	{ rpe: 8, meaning: '2 more reps' },
	{ rpe: 7, meaning: '3 more reps' },
	{ rpe: 6, meaning: '4+ more reps' },
	{ rpe: 5, meaning: 'Lighter than that' },
	{ rpe: null, meaning: "Don't record it" }
];

/** What the minimised-session bar is titled: "Back Squat +2". */
export function draftTitle(draft: LoggerDraft, options: Options): string {
	const first = draft.blocks[0];
	const name = first ? options.get(first.exerciseId)?.name : undefined;
	if (!name) return 'Strength session';
	return draft.blocks.length > 1 ? `${name} +${draft.blocks.length - 1}` : name;
}
