// Turning a Garmin activity type into what Trimodal logs it as.
//
// The rules are the Flutter app's (`imported_workout.dart`), restated for
// Garmin's own vocabulary: map what is named, skip what is not. An unknown key
// is skipped rather than guessed, because a missing session is recoverable and
// a wrong one silently corrupts the load series. Every skip is recorded with
// its reason so it can be shown.
//
// Garmin's types form a tree (`trail_running` has parent `running`), so a key
// this file has never heard of still lands correctly when its parent is one of
// the four families whose children all share a pattern.

import type { Sport } from '../enums.ts';
import type { Modality } from '../load/modality-regions.ts';

export type GarminActivityKind =
	/** Becomes a cardio session. */
	| { kind: 'cardio'; sport: Sport; modality: Modality | null }
	/** Lifting: never imported as a session, only paired with one logged set by set. */
	| { kind: 'strength' }
	| { kind: 'skip'; reason: 'notTraining' | 'unknownType' };

/** Families whose every child is the same sport. */
const FAMILY: Readonly<Record<string, { sport: Sport; modality: Modality | null }>> = {
	running: { sport: 'run', modality: null },
	cycling: { sport: 'bike', modality: null },
	swimming: { sport: 'swim', modality: null },
	walking: { sport: 'other', modality: 'walk' }
};

const other = (modality: Modality) => ({ sport: 'other' as Sport, modality });

const BY_KEY: Readonly<Record<string, { sport: Sport; modality: Modality | null }>> = {
	lap_swimming: { sport: 'swim', modality: null },
	open_water_swimming: { sport: 'swim', modality: null },

	rowing: { sport: 'row', modality: null },
	rowing_v2: { sport: 'row', modality: null },
	indoor_rowing: { sport: 'row', modality: null },

	// Unlike Health's "hiking", Garmin's ruck profile is the athlete saying
	// they carried a pack, so it is taken at its word.
	rucking: { sport: 'ruck', modality: null },

	// A hike at a walking pace costs what a walk costs.
	hiking: other('walk'),
	casual_walking: other('walk'),
	speed_walking: other('walk'),
	treadmill_walking: other('walk'),
	indoor_walking: other('walk'),

	// Legs-dominant mixed cardio: the machines, the courts and the fields.
	elliptical: other('mixedCardio'),
	stair_climbing: other('mixedCardio'),
	floor_climbing: other('mixedCardio'),
	jump_rope: other('mixedCardio'),
	cross_country_skiing_ws: other('mixedCardio'),
	skate_skiing_ws: other('mixedCardio'),
	backcountry_skiing: other('mixedCardio'),
	backcountry_skiing_snowboarding_ws: other('mixedCardio'),
	resort_skiing: other('mixedCardio'),
	resort_skiing_snowboarding_ws: other('mixedCardio'),
	snow_shoe_ws: other('mixedCardio'),
	skating_ws: other('mixedCardio'),
	inline_skating: other('mixedCardio'),
	dance: other('mixedCardio'),
	soccer: other('mixedCardio'),
	basketball: other('mixedCardio'),
	tennis: other('mixedCardio'),
	tennis_v2: other('mixedCardio'),
	squash: other('mixedCardio'),
	racquetball: other('mixedCardio'),
	badminton: other('mixedCardio'),
	pickleball: other('mixedCardio'),
	padel: other('mixedCardio'),
	table_tennis: other('mixedCardio'),
	platform_tennis: other('mixedCardio'),
	field_hockey: other('mixedCardio'),
	ice_hockey: other('mixedCardio'),
	rugby: other('mixedCardio'),
	american_football: other('mixedCardio'),
	volleyball: other('mixedCardio'),
	lacrosse: other('mixedCardio'),
	softball: other('mixedCardio'),
	baseball: other('mixedCardio'),
	cricket: other('mixedCardio'),
	ultimate_disc: other('mixedCardio'),

	// Upper-dominant: the pulling and pressing sports.
	boxing: other('upperCardio'),
	mixed_martial_arts: other('upperCardio'),
	rock_climbing: other('upperCardio'),
	bouldering: other('upperCardio'),
	indoor_climbing: other('upperCardio'),
	paddling: other('upperCardio'),
	kayaking_v2: other('upperCardio'),
	stand_up_paddleboarding: other('upperCardio'),
	stand_up_paddleboarding_v2: other('upperCardio'),
	surfing: other('upperCardio'),
	surfing_v2: other('upperCardio'),

	// Whole-body circuit work: the one group the generic spread is right for.
	hiit: other('quickLog'),
	indoor_cardio: other('quickLog'),
	cardio: other('quickLog')
};

/** Garmin's key for the watch's Strength activity. */
export const STRENGTH_TYPE_KEY = 'strength_training';

/**
 * Recorded on the watch, but not training load: charging fatigue for these
 * would be charging it for sitting still. `other` and `multi_sport` are here
 * too: the name says only that something was recorded. (A multisport's legs
 * arrive as their own activities when asked for.)
 */
const NOT_TRAINING: ReadonlySet<string> = new Set([
	'yoga',
	'pilates',
	'meditation',
	'breathwork',
	'mobility',
	'stretching',
	'golf',
	'disc_golf',
	'snorkeling',
	'fishing',
	'hunting',
	'driving_general',
	'motorcycling',
	'flying',
	'sailing',
	'boating',
	'e_sport',
	'transition',
	'other',
	'multi_sport'
]);

/** What a Garmin activity of type `key` (whose parent type is `parent`) is to Trimodal. */
export function classifyGarminActivity(
	key: string | null | undefined,
	parent: string | null | undefined
): GarminActivityKind {
	const k = (key ?? '').toLowerCase();
	if (k === '') return { kind: 'skip', reason: 'unknownType' };
	if (k === STRENGTH_TYPE_KEY) return { kind: 'strength' };

	const named = BY_KEY[k] ?? FAMILY[k];
	if (named) return { kind: 'cardio', ...named };
	if (NOT_TRAINING.has(k)) return { kind: 'skip', reason: 'notTraining' };

	const family = FAMILY[(parent ?? '').toLowerCase()];
	if (family) return { kind: 'cardio', ...family };
	return { kind: 'skip', reason: 'unknownType' };
}
