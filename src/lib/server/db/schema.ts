// The system of record. One SQLite file on the server; every derived metric is
// recomputed from these rows and never stored.
//
// The tables follow the Flutter app's Drift schema (version 22) closely enough
// that a phone backup imports row for row. What changed, and why:
//   * `uid` is `user_id`, and there is a `users` table for it to point at.
//   * `sync_state` is gone everywhere: it was legacy from a removed cloud
//     mirror and nothing read it.
//   * The unread legacy profile columns (`primary_sport`, `lifting_depth`) and
//     the never-written `sport_thresholds` table are not carried over.
//   * A wellness entry is keyed by its calendar day as text, not by the
//     instant of local midnight on the phone that wrote it.
//
// Instants are whole seconds since the epoch, as Drift stored them. `deleted_at`
// is a soft delete: every read filters it, and import dedupe relies on the
// tombstone outliving the row.

import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import {
	EXERCISE_CATEGORIES,
	EXPERIENCE_LEVELS,
	INTENSITY_ZONES,
	LOADING_TYPES,
	RPE_SOURCES,
	SESSION_ENVIRONMENTS,
	SESSION_TYPES,
	SET_TYPES,
	SEXES,
	SPORTS,
	STRENGTH_FOCUSES,
	UNIT_SYSTEMS,
	WORKOUT_SOURCES,
	ZONE_MODELS
} from '../../core/enums.ts';
import { FOOD_ORIGINS } from '../../core/food/meal.ts';
import { ACTIVITY_KEYS, PLAN_SEXES, WEIGHT_DIRECTIONS } from '../../core/food/plan.ts';
import { LOGGED_STATES } from '../../core/food/whole-day.ts';
import { MODALITIES, REGIONS } from '../../core/load/modality-regions.ts';
import { DURATION_SOURCES } from '../../core/strength/session-length.ts';

const instant = (name: string) => integer(name, { mode: 'timestamp' });

/** Who the data belongs to. Everything else is keyed by `users.id`. */
export const users = sqliteTable('users', {
	id: text('id').primaryKey(),
	/**
	 * The IANA zone whose calendar this athlete's days are counted in. A session
	 * at 23:45 belongs to the day it was on for them, not the day it was in UTC.
	 */
	timeZone: text('time_zone').notNull(),
	createdAt: instant('created_at').notNull()
});

/** One row per athlete, absent until they set anything up. */
export const profiles = sqliteTable('profiles', {
	userId: text('user_id')
		.primaryKey()
		.references(() => users.id),
	displayName: text('display_name'),
	sex: text('sex', { enum: SEXES }),
	birthYear: integer('birth_year'),
	weightKg: real('weight_kg'),
	units: text('units', { enum: UNIT_SYSTEMS }).notNull().default('metric'),
	/** ISO weekday, Monday = 1. */
	weekStart: integer('week_start').notNull().default(1),
	/** What the athlete typed. Always wins over `measuredRestingHr`. */
	restingHr: integer('resting_hr'),
	maxHr: integer('max_hr'),
	/** Null reads as heart-rate reserve. */
	zoneModel: text('zone_model', { enum: ZONE_MODELS }),
	/** What a device observed; stands in when nothing was typed. */
	measuredRestingHr: integer('measured_resting_hr'),
	/** The max heart rate the watch is using; stands in when none was typed. */
	measuredMaxHr: integer('measured_max_hr'),
	experienceLevel: text('experience_level', { enum: EXPERIENCE_LEVELS }),
	// Starting fitness as described at signup: the three answers, not their
	// product, so they can be shown back and changed.
	baselineSessionsPerWeek: integer('baseline_sessions_per_week'),
	baselineMinutesPerSession: integer('baseline_minutes_per_session'),
	baselineRpe: integer('baseline_rpe'),
	/** "What do you train?" as comma-separated sport names. Null is unanswered. */
	modalities: text('modalities'),
	/** The athlete's bar in kg. Null reads as the standard bar for their units. */
	barWeightKg: real('bar_weight_kg'),
	/** Plate denominations in kg, comma separated. Null reads as the standard set. */
	plateSetKg: text('plate_set_kg'),
	createdAt: instant('created_at').notNull(),
	updatedAt: instant('updated_at').notNull()
});

/** A logged cardio (or quick-logged) workout. `srpe` is `durationMin * rpe`. */
export const sessions = sqliteTable(
	'sessions',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		sport: text('sport', { enum: SPORTS }).notNull(),
		startTime: instant('start_time').notNull(),
		durationMin: integer('duration_min').notNull(),
		distanceMeters: real('distance_meters'),
		rpe: integer('rpe').notNull(),
		srpe: integer('srpe').notNull(),
		notes: text('notes'),
		environment: text('environment', { enum: SESSION_ENVIRONMENTS }),
		/** The row's shape. Does not feed the load math; `sport` does. */
		sessionType: text('session_type', { enum: SESSION_TYPES }).notNull().default('endurance'),
		intensityZone: text('intensity_zone', { enum: INTENSITY_ZONES }),
		source: text('source', { enum: WORKOUT_SOURCES }).notNull().default('manual'),
		/** The provider's own id; with `source`, the import dedupe key. */
		externalId: text('external_id'),
		/** The evidence behind an estimated RPE. Not a load input on its own. */
		avgHeartRate: integer('avg_heart_rate'),
		// Minutes per zone, written all-or-nothing at import: `minutesZ1` null
		// means the session has no heart-rate series.
		minutesZ1: integer('minutes_z1'),
		minutesZ2: integer('minutes_z2'),
		minutesZ3: integer('minutes_z3'),
		minutesThreshold: integer('minutes_threshold'),
		minutesSevere: integer('minutes_severe'),
		/** Seconds at each bpm as `bpm:seconds` pairs; the zones re-derive from it. */
		hrHistogram: text('hr_histogram'),
		/** Whether `rpe` was estimated for the athlete. Editing the RPE clears it. */
		rpeEstimated: integer('rpe_estimated', { mode: 'boolean' }).notNull().default(false),
		/** The pattern this session decomposes through, when an import knew one. */
		modality: text('modality', { enum: MODALITIES }),
		rpeSource: text('rpe_source', { enum: RPE_SOURCES }).notNull().default('athlete'),
		createdAt: instant('created_at').notNull(),
		updatedAt: instant('updated_at').notNull(),
		deletedAt: instant('deleted_at')
	},
	(t) => [index('sessions_user_start').on(t.userId, t.startTime)]
);

/** A daily subjective check-in, one per athlete per day. Fields are 1–5. */
export const wellnessEntries = sqliteTable(
	'wellness_entries',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		/** The athlete's calendar day, `YYYY-MM-DD`. */
		day: text('day').notNull(),
		sleep: integer('sleep').notNull(),
		/** Higher is worse. */
		soreness: integer('soreness').notNull(),
		mood: integer('mood').notNull(),
		energy: integer('energy').notNull(),
		motivation: integer('motivation').notNull(),
		restingHr: integer('resting_hr'),
		hrv: integer('hrv'),
		note: text('note'),
		source: text('source', { enum: WORKOUT_SOURCES }).notNull().default('manual'),
		createdAt: instant('created_at').notNull(),
		updatedAt: instant('updated_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.day] })]
);

/**
 * The exercise library: built-in rows seeded from the committed library, plus
 * each athlete's own. A deleted custom exercise stays as a tombstone so the
 * sets that used it keep their name and region.
 */
export const exercises = sqliteTable('exercises', {
	/** A stable slug for a built-in, a uuid for a custom exercise. */
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	primaryMuscle: text('primary_muscle'),
	region: text('region', { enum: REGIONS }).notNull(),
	category: text('category', { enum: EXERCISE_CATEGORIES }).notNull(),
	loadingType: text('loading_type', { enum: LOADING_TYPES }).notNull(),
	isUnilateral: integer('is_unilateral', { mode: 'boolean' }).notNull().default(false),
	/** Null for a built-in; otherwise the athlete who owns this exercise. */
	customByUserId: text('custom_by_user_id').references(() => users.id),
	deletedAt: instant('deleted_at'),
	createdAt: instant('created_at').notNull(),
	updatedAt: instant('updated_at').notNull()
});

/** A strength workout header. Its set-by-set detail is in `sets`. */
export const strengthSessions = sqliteTable(
	'strength_sessions',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		startTime: instant('start_time').notNull(),
		/** The length this session is COUNTED as. `srpe` is this times `rpe`. */
		durationMin: integer('duration_min').notNull(),
		/** Where `durationMin` came from. See `core/strength/session-length.ts`. */
		durationSource: text('duration_source', { enum: DURATION_SOURCES }).notNull().default('clock'),
		/** What the logger saved, kept whenever `durationMin` was taken from elsewhere. */
		loggedDurationMin: integer('logged_duration_min'),
		/** The watch activity this session was paired with, if any. */
		garminActivityId: text('garmin_activity_id'),
		rpe: integer('rpe').notNull(),
		srpe: integer('srpe').notNull(),
		/** Where a quick-logged session with no sets landed. */
		focus: text('focus', { enum: STRENGTH_FOCUSES }),
		notes: text('notes'),
		source: text('source', { enum: WORKOUT_SOURCES }).notNull().default('manual'),
		createdAt: instant('created_at').notNull(),
		updatedAt: instant('updated_at').notNull(),
		deletedAt: instant('deleted_at')
	},
	(t) => [index('strength_sessions_user_start').on(t.userId, t.startTime)]
);

/**
 * One logged set. `userId` is denormalised from the parent so per-athlete
 * reads need no join. There is deliberately no foreign key to the session or
 * the exercise: a backup can hold a set whose session or exercise is gone, and
 * the model already treats both as inert.
 */
export const sets = sqliteTable(
	'sets',
	{
		id: text('id').primaryKey(),
		strengthSessionId: text('strength_session_id').notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		exerciseId: text('exercise_id').notNull(),
		orderInSession: integer('order_in_session').notNull(),
		reps: integer('reps').notNull(),
		/** Kilograms; 0 for bodyweight. On a bodyweight lift this is ADDED load. */
		weight: real('weight').notNull(),
		rpe: integer('rpe'),
		rir: integer('rir'),
		setType: text('set_type', { enum: SET_TYPES }).notNull().default('working'),
		tempo: text('tempo'),
		restSec: integer('rest_sec'),
		notes: text('notes'),
		createdAt: instant('created_at').notNull(),
		updatedAt: instant('updated_at').notNull(),
		deletedAt: instant('deleted_at')
	},
	(t) => [index('sets_user').on(t.userId), index('sets_session').on(t.strengthSessionId)]
);

/** A saved workout template. */
export const routines = sqliteTable('routines', {
	id: text('id').primaryKey(),
	userId: text('user_id')
		.notNull()
		.references(() => users.id),
	name: text('name').notNull(),
	notes: text('notes'),
	createdAt: instant('created_at').notNull(),
	updatedAt: instant('updated_at').notNull(),
	deletedAt: instant('deleted_at')
});

/** One exercise inside a routine. Replaced wholesale with its routine. */
export const routineItems = sqliteTable(
	'routine_items',
	{
		id: text('id').primaryKey(),
		routineId: text('routine_id').notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		exerciseId: text('exercise_id').notNull(),
		orderInRoutine: integer('order_in_routine').notNull(),
		targetSets: integer('target_sets').notNull().default(3),
		targetReps: integer('target_reps'),
		/** Kilograms. */
		targetWeight: real('target_weight')
	},
	(t) => [index('routine_items_routine').on(t.routineId)]
);

/** The bar an exercise is loaded on, when it is not the athlete's default. */
export const exerciseBars = sqliteTable(
	'exercise_bars',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		exerciseId: text('exercise_id').notNull(),
		barKg: real('bar_kg').notNull(),
		updatedAt: instant('updated_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.exerciseId] })]
);

/** What became of a watch activity. Anything but `new` is settled. */
export const GARMIN_DISPOSITIONS = [
	/** Fetched, not yet decided. */
	'new',
	/** Became a cardio session (`sessionId`). */
	'imported',
	/** Shares its minutes with a session already logged (`sessionId`); that session stands. */
	'linked',
	/** A Strength activity paired with one or more logged lifting sessions. */
	'paired',
	/** A Strength activity with no lifting session logged near it. */
	'unpaired',
	'duplicate',
	'tooShort',
	'notTraining',
	'unknownType'
] as const;
export type GarminDisposition = (typeof GARMIN_DISPOSITIONS)[number];

/**
 * Every activity the watch recorded, as Garmin summarised it. Kept whether or
 * not it became a session, so a rule that skipped something can be changed
 * without asking Garmin again, and so what the watch said stays beside what
 * the athlete logged.
 */
export const garminActivities = sqliteTable(
	'garmin_activities',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		/** Garmin's id, as a decimal string. */
		activityId: text('activity_id').notNull(),
		name: text('name'),
		typeKey: text('type_key'),
		parentTypeKey: text('parent_type_key'),
		startTime: instant('start_time').notNull(),
		/** Timer time, pauses left out. */
		timerSec: integer('timer_sec').notNull(),
		/** Wall-clock time, pauses included. */
		elapsedSec: integer('elapsed_sec').notNull(),
		distanceMeters: real('distance_meters'),
		avgHr: integer('avg_hr'),
		maxHr: integer('max_hr'),
		/** Seconds in each of GARMIN's five zones, comma separated. Not Trimodal's zones. */
		zoneSec: text('zone_sec'),
		aerobicEffect: real('aerobic_effect'),
		anaerobicEffect: real('anaerobic_effect'),
		/** Garmin's own load for the activity. Stored for comparison; never a load input. */
		trainingLoad: real('training_load'),
		vo2max: real('vo2max'),
		totalSets: integer('total_sets'),
		activeSets: integer('active_sets'),
		/** The effort the athlete gave on the watch when saving, 1 to 10. */
		watchRpe: integer('watch_rpe'),
		/** How the athlete said they felt, 0 (very weak) to 100 (very strong). */
		watchFeel: integer('watch_feel'),
		/** When the activity's own page was read for those two; null until it has been. */
		detailCheckedAt: instant('detail_checked_at'),
		disposition: text('disposition', { enum: GARMIN_DISPOSITIONS }).notNull().default('new'),
		/** The cardio session this became or was linked to. */
		sessionId: text('session_id'),
		/** The whole summary as received, so a field not read today can be read later. */
		raw: text('raw').notNull(),
		createdAt: instant('created_at').notNull(),
		updatedAt: instant('updated_at').notNull()
	},
	(t) => [
		primaryKey({ columns: [t.userId, t.activityId] }),
		index('garmin_activities_user_start').on(t.userId, t.startTime)
	]
);

/**
 * What a device measured about one calendar day: the night before it, and the
 * day itself. One row per athlete per day; a null is "no reading", never zero.
 * Display and evidence only until the model is deliberately changed to read it.
 */
export const dailyReadings = sqliteTable(
	'daily_readings',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		/** The athlete's calendar day, `YYYY-MM-DD`, as the device counted it. */
		day: text('day').notNull(),
		restingHr: integer('resting_hr'),
		/** Overnight HRV average, in milliseconds. */
		hrvLastNight: integer('hrv_last_night'),
		hrvWeeklyAvg: integer('hrv_weekly_avg'),
		hrvBalancedLow: integer('hrv_balanced_low'),
		hrvBalancedUpper: integer('hrv_balanced_upper'),
		hrvStatus: text('hrv_status'),
		sleepSeconds: integer('sleep_seconds'),
		sleepScore: integer('sleep_score'),
		deepSleepSeconds: integer('deep_sleep_seconds'),
		remSleepSeconds: integer('rem_sleep_seconds'),
		awakeSeconds: integer('awake_seconds'),
		bodyBatteryHigh: integer('body_battery_high'),
		bodyBatteryLow: integer('body_battery_low'),
		stressAvg: integer('stress_avg'),
		kcalResting: integer('kcal_resting'),
		kcalActive: integer('kcal_active'),
		kcalTotal: integer('kcal_total'),
		vo2max: real('vo2max'),
		vo2maxCycling: real('vo2max_cycling'),
		source: text('source', { enum: WORKOUT_SOURCES }).notNull().default('garmin'),
		updatedAt: instant('updated_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.day] })]
);

/** One weigh-in. */
export const weightEntries = sqliteTable(
	'weight_entries',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		measuredAt: instant('measured_at').notNull(),
		day: text('day').notNull(),
		weightKg: real('weight_kg').notNull(),
		bodyFatPercent: real('body_fat_percent'),
		source: text('source', { enum: WORKOUT_SOURCES }).notNull().default('manual'),
		createdAt: instant('created_at').notNull()
	},
	(t) => [index('weight_entries_user_day').on(t.userId, t.day)]
);

/**
 * Where the Garmin sync has got to, per athlete. The key itself is NOT here:
 * it is a credential and lives in its own file beside the database, so the
 * database can be copied or handed over without it.
 */
export const garminSync = sqliteTable('garmin_sync', {
	userId: text('user_id')
		.primaryKey()
		.references(() => users.id),
	/** The earliest day the athlete asked for, `YYYY-MM-DD`. Null until the first sync is set up. */
	backfillFrom: text('backfill_from'),
	/** The latest day activities have been read through. */
	activitiesThrough: text('activities_through'),
	/** The latest day daily readings have been read through. */
	readingsThrough: text('readings_through'),
	lastAttemptAt: instant('last_attempt_at'),
	lastSuccessAt: instant('last_success_at'),
	/** The sentence to show when the last attempt failed; null when it did not. */
	lastError: text('last_error'),
	/** What the last successful sync did, as JSON. */
	lastOutcome: text('last_outcome')
});

// ---- Food -------------------------------------------------------------------
//
// The Food section is the Vitto app brought in beside the training log.
// Its tables follow Vitto's closely enough that a Vitto backup imports row for
// row; what changed is that ids are text minted where the row is made (so a
// write can be sent twice safely), every row belongs to a user, water is in
// millilitres, and weigh-ins share `weight_entries` with the watch's.

const nutrientColumns = {
	kcal: integer('kcal').notNull().default(0),
	protein: integer('protein').notNull().default(0),
	carbs: integer('carbs').notNull().default(0),
	fat: integer('fat').notNull().default(0),
	saturatedFat: integer('saturated_fat').notNull().default(0),
	sugars: integer('sugars').notNull().default(0),
	fiber: integer('fiber').notNull().default(0),
	sodium: integer('sodium').notNull().default(0)
};

/**
 * A logged meal. `day` is the calendar day it counts towards, stored rather
 * than derived so a meal stays on the day it was filed under. The eight
 * figures are the meal's totals; `ingredients` is a JSON list of what they
 * were built from (read and written as a whole meal, never queried across).
 */
export const foodLogs = sqliteTable(
	'food_logs',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		loggedAt: instant('logged_at').notNull(),
		day: text('day').notNull(),
		name: text('name').notNull(),
		...nutrientColumns,
		ingredients: text('ingredients').notNull().default('[]'),
		/** A picture of the food from a food database. */
		imageUrl: text('image_url'),
		/**
		 * The file name of the athlete's own photo of the meal, in the photos
		 * folder beside the database. Null when there is none. The picture itself
		 * is not in the database, so the database stays small enough to copy.
		 */
		photo: text('photo'),
		/** How the meal got here. Evidence only: nothing is computed from it. */
		origin: text('origin', { enum: FOOD_ORIGINS }).notNull().default('typed'),
		createdAt: instant('created_at').notNull(),
		updatedAt: instant('updated_at').notNull(),
		deletedAt: instant('deleted_at')
	},
	(t) => [index('food_logs_user_day').on(t.userId, t.day)]
);

/** A starred food, one tap from the log. One live row per name key. */
export const favoriteFoods = sqliteTable(
	'favorite_foods',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		name: text('name').notNull(),
		/** `foodNameKey(name)`: what "the same food" is compared on. */
		nameKey: text('name_key').notNull(),
		...nutrientColumns,
		ingredients: text('ingredients').notNull().default('[]'),
		imageUrl: text('image_url'),
		createdAt: instant('created_at').notNull(),
		deletedAt: instant('deleted_at')
	},
	(t) => [index('favorite_foods_user').on(t.userId)]
);

/** One drink. A day's water is the sum of its live rows, so undoing one is a delete. */
export const waterEntries = sqliteTable(
	'water_entries',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		day: text('day').notNull(),
		loggedAt: instant('logged_at').notNull(),
		ml: integer('ml').notNull(),
		createdAt: instant('created_at').notNull(),
		deletedAt: instant('deleted_at')
	},
	(t) => [index('water_entries_user_day').on(t.userId, t.day)]
);

/**
 * What the athlete has said about a day of the food log: that it holds all
 * that was eaten, or only part. A row exists only where they have said so; a
 * day without one is read by the rule (`core/food/whole-day.ts`). Clearing
 * what was said deletes the row.
 */
export const foodDays = sqliteTable(
	'food_days',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id),
		/** `YYYY-MM-DD`. */
		day: text('day').notNull(),
		logged: text('logged', { enum: LOGGED_STATES }).notNull(),
		updatedAt: instant('updated_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.day] })]
);

/**
 * The daily targets a day is drawn against, the body facts they were last
 * calculated from, and what the calculator suggested, kept beside the
 * athlete's own numbers so a hand-set target is never overwritten. Absent
 * until anything is set; the defaults stand in until then.
 */
export const nutritionPlans = sqliteTable('nutrition_plans', {
	userId: text('user_id')
		.primaryKey()
		.references(() => users.id),
	/** `YYYY-MM-DD`. */
	dob: text('dob'),
	sex: text('sex', { enum: PLAN_SEXES }).notNull().default('other'),
	activityLevel: text('activity_level', { enum: ACTIVITY_KEYS as [string, ...string[]] })
		.notNull()
		.default('sedentary'),
	heightCm: real('height_cm').notNull().default(0),
	weightKg: real('weight_kg').notNull().default(0),
	weightGoalKg: real('weight_goal_kg').notNull().default(0),
	direction: text('direction', { enum: WEIGHT_DIRECTIONS }).notNull().default('maintain'),
	changeKgPerWeek: real('change_kg_per_week').notNull().default(0),
	calories: integer('calories').notNull(),
	protein: integer('protein').notNull(),
	fat: integer('fat').notNull(),
	carbs: integer('carbs').notNull(),
	waterMl: integer('water_ml').notNull(),
	suggestedCalories: integer('suggested_calories').notNull().default(0),
	suggestedProtein: integer('suggested_protein').notNull().default(0),
	suggestedFat: integer('suggested_fat').notNull().default(0),
	suggestedCarbs: integer('suggested_carbs').notNull().default(0),
	updatedAt: instant('updated_at').notNull()
});
