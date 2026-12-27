// Core domain vocabularies. Each is an ordered list plus its union type; the
// order is the declaration order of the Dart enum it was ported from, and a
// few things depend on it (stable encodings, per-sport iteration).
//
// The stored form of every one of these is its name as text, exactly as the
// Flutter app's database wrote it, so a backup imports without translation.

/** The cardio modalities a session can be logged as, plus `strength`. */
export const SPORTS = ['swim', 'bike', 'run', 'strength', 'row', 'ruck', 'other'] as const;
export type Sport = (typeof SPORTS)[number];

/** Where a logged session originated. */
export const WORKOUT_SOURCES = ['manual', 'strava', 'garmin', 'healthkit'] as const;
export type WorkoutSource = (typeof WORKOUT_SOURCES)[number];

/**
 * What a session's RPE rests on. `athlete` is a rating given in this app and
 * `watch` one given on the watch when the activity was saved: both are the
 * athlete's own number. The rest are estimates, and the session says so:
 * `usual` is the athlete's own usual rating for that kind of session, applied
 * to one they did not rate.
 */
export const RPE_SOURCES = ['athlete', 'watch', 'heartRate', 'pace', 'usual', 'assumed'] as const;
export type RpeSource = (typeof RPE_SOURCES)[number];

/** Where a session took place. Context only; never feeds the load math. */
export const SESSION_ENVIRONMENTS = [
	'pool',
	'openWater',
	'indoor',
	'outdoor',
	'road',
	'trail',
	'treadmill',
	'track'
] as const;
export type SessionEnvironment = (typeof SESSION_ENVIRONMENTS)[number];

export const UNIT_SYSTEMS = ['metric', 'imperial'] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

export const SEXES = ['female', 'male', 'other', 'preferNotToSay'] as const;
export type Sex = (typeof SEXES)[number];

export const EXPERIENCE_LEVELS = ['beginner', 'intermediate', 'advanced', 'elite'] as const;
export type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];

/** The shape of a cardio-table row. Never feeds the load math; `sport` does. */
export const SESSION_TYPES = ['strength', 'endurance', 'quick'] as const;
export type SessionType = (typeof SESSION_TYPES)[number];

/** Aerobic-intensity bucket. `severe` covers everything above threshold. */
export const INTENSITY_ZONES = ['z1', 'z2', 'z3', 'threshold', 'severe'] as const;
export type IntensityZone = (typeof INTENSITY_ZONES)[number];

/**
 * What a heart-rate zone boundary is a percentage of. `heartRateReserve` is
 * Karvonen, `(hr - rest) / (max - rest)`; `maxHeartRate` is `hr / max`, which
 * is what Garmin displays.
 */
export const ZONE_MODELS = ['heartRateReserve', 'maxHeartRate'] as const;
export type ZoneModel = (typeof ZONE_MODELS)[number];

export const EXERCISE_CATEGORIES = [
	'barbell',
	'dumbbell',
	'machine',
	'bodyweight',
	'cable',
	'kettlebell',
	'other'
] as const;
export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];

export const LOADING_TYPES = ['compound', 'isolation'] as const;
export type LoadingType = (typeof LOADING_TYPES)[number];

export const SET_TYPES = ['warmup', 'working', 'drop', 'failure', 'amrap'] as const;
export type SetType = (typeof SET_TYPES)[number];

/** Quick-log strength focus, for a session with no set list to read from. */
export const STRENGTH_FOCUSES = ['lower', 'upper', 'full'] as const;
export type StrengthFocus = (typeof STRENGTH_FOCUSES)[number];

/** Narrows stored text to one of a vocabulary's members, or null. */
export function parseEnum<T extends string>(values: readonly T[], raw: unknown): T | null {
	return typeof raw === 'string' && (values as readonly string[]).includes(raw)
		? (raw as T)
		: null;
}
