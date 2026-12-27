// How many kilograms a session actually moved, and how long it can have taken.
//
// Tonnage is NOT the effort proxy `decomposeStrengthSets` uses to split a
// session across body parts, and the two deliberately disagree in two places:
//
//  * No machine discount. 200 kg on a sled IS 200 kg moved, and a displayed
//    total that disagrees with arithmetic the athlete can do in their head is a
//    total they will stop believing.
//  * No warm-up discount. Tonnage drops warm-ups outright, following
//    `countsAsHardSet`, the rule the rest of the app counts volume by.
//
// What they share is how an unloaded set is scored: at the share of bodyweight
// the movement supports, rep-capped, because the schema cannot tell a
// 60-second plank from 60 repetitions.
//
// Ported from the Flutter app's `session_volume.dart`, except `clockEnd`
// and its limit, which are new here.

import type { SetType } from '../enums.ts';
import { LoadConstants } from '../load/constants.ts';
import { roundHalfAwayFromZero } from '../load/load-math.ts';
import { countsAsHardSet } from './weekly-volume.ts';

/** One set, reduced to what a tonnage count needs. */
export interface VolumeSetInput {
	reps: number;
	weightKg: number;
	type: SetType;
	/**
	 * Whether the movement is a bodyweight one. Not the same question as
	 * `weightKg === 0`: a barbell row sitting at zero is a row the athlete has
	 * not filled in yet, not a row they did at bodyweight.
	 */
	isBodyweight: boolean;
	/** Share of bodyweight this movement supports. 1 where the library says nothing. */
	bodyweightFraction: number;
	/**
	 * Set where the logged weight is ASSISTANCE rather than load (the assist
	 * pull-up or dip machine). Null everywhere else.
	 */
	assistedFraction: number | null;
}

// Bodyweight reps are capped for the same reason the effort proxy caps them:
// the set schema has no field for a hold, so a 60-second plank arrives as 60
// repetitions.
const cappedReps = (reps: number) => Math.min(reps, LoadConstants.bodyweightRepCap);

/**
 * Kilograms moved by one set, or 0 for a set that does not count.
 *
 * `bodyweightKg` is the athlete's own mass; it falls back to
 * `defaultBodyweightKg` when they have not said, as the region model does.
 */
export function kgMoved(set: VolumeSetInput, bodyweightKg: number | null = null): number {
	if (!countsAsHardSet(set.type)) return 0;
	if (set.reps < 1) return 0;

	const bw =
		bodyweightKg !== null && bodyweightKg > 0 ? bodyweightKg : LoadConstants.defaultBodyweightKg;

	// The stack carries the athlete, so what they moved is their own mass LESS
	// the help, floored, because a set on a full stack still moved the arms.
	if (set.assistedFraction !== null) {
		const perRep = Math.max(
			bw * set.assistedFraction - set.weightKg,
			bw * LoadConstants.assistedEffortFloor
		);
		return cappedReps(set.reps) * perRep;
	}

	// A bodyweight movement carries the athlete, and anything in the weight
	// field is ADDED to that. Counting the plate alone would make a weighted
	// pull-up lighter than an unweighted one.
	if (set.isBodyweight) {
		return cappedReps(set.reps) * (bw * set.bodyweightFraction + set.weightKg);
	}

	if (set.weightKg > 0) return set.reps * set.weightKg;

	// A loaded lift with nothing typed in it has moved nothing.
	return 0;
}

/** Kilograms moved across a whole session. */
export function totalKgMoved(
	sets: Iterable<VolumeSetInput>,
	bodyweightKg: number | null = null
): number {
	let sum = 0;
	for (const set of sets) sum += kgMoved(set, bodyweightKg);
	return sum;
}

/**
 * The shortest a session of these sets could physically have taken, in
 * minutes: every rep at its fastest, with no rest between sets at all.
 *
 * A floor, not an estimate. Below it the logged duration cannot be true.
 */
export function impossibleBelowMinutes(sets: Iterable<Pick<VolumeSetInput, 'reps' | 'type'>>): number {
	let reps = 0;
	for (const set of sets) {
		if (!countsAsHardSet(set.type)) continue;
		reps += set.reps;
	}
	if (reps === 0) return 0;
	return Math.ceil((reps * LoadConstants.minSecondsPerRep) / 60);
}

/** A realistic length for a session of `workingSets`, for the athlete to confirm. */
export function suggestedMinutes(workingSets: number): number {
	return Math.max(1, roundHalfAwayFromZero(workingSets * LoadConstants.typicalMinutesPerSet));
}

/**
 * Shorter than this, a duration the CLOCK produced is almost certainly a
 * session logged after it happened: the clock only starts when the form opens,
 * so nine sets typed in two minutes arrive as a two-minute session. Half of
 * `suggestedMinutes`, and zero below three working sets, because one or two
 * sets really can be logged live inside a minute.
 */
export function doubtfulBelowMinutes(workingSets: number): number {
	return workingSets < 3 ? 0 : Math.ceil(suggestedMinutes(workingSets) / 2);
}

/**
 * How long the logger may sit untouched before the clock stops being evidence
 * of training.
 *
 * Not in the Flutter app. Its clock runs from the first set until Finish is
 * pressed, so a workout left open overnight is saved as an all-day session:
 * one such row was 44% of an athlete's whole logged load. Half an hour covers
 * the longest rest anyone takes, a phone call, and a queue for the rack.
 */
export const IDLE_CLOCK_LIMIT_MINUTES = 30;

/**
 * Where the session's clock should be read, given when the athlete last
 * touched a set.
 *
 * While they are still logging, that is now. Once the logger has sat untouched
 * for longer than `IDLE_CLOCK_LIMIT_MINUTES`, the time since is not training,
 * and the session ended at the last thing they logged.
 */
export function clockEnd(args: { lastActivityMs: number; nowMs: number }): {
	endMs: number;
	idle: boolean;
} {
	const idleMs = args.nowMs - args.lastActivityMs;
	if (idleMs > IDLE_CLOCK_LIMIT_MINUTES * 60_000) {
		return { endMs: args.lastActivityMs, idle: true };
	}
	return { endMs: args.nowMs, idle: false };
}

const LB_PER_KG = 2.20462;

function thousands(n: number): string {
	const s = String(Math.abs(n));
	let out = n < 0 ? '-' : '';
	for (let i = 0; i < s.length; i++) {
		if (i > 0 && (s.length - i) % 3 === 0) out += ',';
		out += s[i];
	}
	return out;
}

/**
 * A tonnage figure short enough to sit in a header: `1,680 kg`, `124 t`.
 * Switches to tonnes past five figures.
 */
export function formatVolume(kg: number, { metric }: { metric: boolean }): string {
	const value = metric ? kg : kg * LB_PER_KG;
	const unit = metric ? 'kg' : 'lb';
	if (value >= 100000) {
		const big = value / (metric ? 1000 : 2000);
		return `${thousands(roundHalfAwayFromZero(big))} ${metric ? 't' : 'ton'}`;
	}
	return `${thousands(roundHalfAwayFromZero(value))} ${unit}`;
}
