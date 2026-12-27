// Importing a backup exported by the Flutter app ("Export backup" in its
// settings writes the phone's SQLite file).
//
// The backup is opened read-only and never changed. Rows are upserted by id in
// one transaction, so an import either lands whole or not at all, and running
// it again with a newer backup of the same phone updates in place: edits
// overwrite, and a workout deleted on the phone arrives as its tombstone.
// Rows created here, which have different ids, are left alone.
//
// Only the current Drift schema is accepted. An older file is migrated by the
// app itself the moment it is opened there, so the fix for an old backup is to
// open the app once and export again, not to re-implement 22 migrations here.

import Database from 'better-sqlite3';
import { getTableColumns, sql, type Table } from 'drizzle-orm';
import { exerciseLibrary, libraryExercise } from '../../core/data/exercise-library.ts';
import { dayOfInstant, isoOfDay } from '../../core/days.ts';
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
	ZONE_MODELS,
	parseEnum
} from '../../core/enums.ts';
import { MODALITIES, REGIONS } from '../../core/load/modality-regions.ts';
import type { AppDb } from '../db/client.ts';
import {
	exerciseBars,
	exercises,
	profiles,
	routineItems,
	routines,
	sessions,
	sets,
	strengthSessions,
	users,
	wellnessEntries
} from '../db/schema.ts';
import { seedExerciseLibrary } from '../db/seed.ts';

/** The Drift schema version this importer reads. */
export const SUPPORTED_BACKUP_VERSION = 22;

export class BackupImportError extends Error {
	override name = 'BackupImportError';
}

export interface ImportOptions {
	/**
	 * The IANA zone the phone was in. It becomes each new athlete's zone, and it
	 * decides which calendar day a wellness check-in belongs to.
	 */
	timeZone: string;
	/** The import time, for rows that need a stamp. Defaults to now. */
	now?: Date;
}

export interface ImportReport {
	schemaVersion: number;
	/** The athletes found in the backup. */
	users: string[];
	/** Per table: rows in the backup, and rows written here. */
	rows: Record<string, { inBackup: number; imported: number; note?: string }>;
	warnings: string[];
}

type Raw = Record<string, unknown>;

/** Imports the backup at `backupPath` into `db`. Throws without writing on a bad file. */
export function importDriftBackup(db: AppDb, backupPath: string, options: ImportOptions): ImportReport {
	// Fails early on a zone name the runtime does not know.
	dayOfInstant(0, options.timeZone);
	const now = options.now ?? new Date();

	let backup: Database.Database;
	try {
		backup = new Database(backupPath, { readonly: true, fileMustExist: true });
	} catch (cause) {
		throw new BackupImportError(`Cannot open ${backupPath} as a SQLite database.`, { cause });
	}
	try {
		return run(db, backup, options.timeZone, now);
	} finally {
		backup.close();
	}
}

function run(db: AppDb, backup: Database.Database, timeZone: string, now: Date): ImportReport {
	let version: number;
	try {
		version = backup.pragma('user_version', { simple: true }) as number;
	} catch (cause) {
		throw new BackupImportError('The file is not a readable SQLite database.', { cause });
	}
	if (version !== SUPPORTED_BACKUP_VERSION) {
		throw new BackupImportError(
			`This backup is at schema version ${version}; this importer reads version ` +
				`${SUPPORTED_BACKUP_VERSION}. ` +
				(version < SUPPORTED_BACKUP_VERSION
					? 'Open the Trimodal app once so it upgrades its database, then export again.'
					: 'It was written by a newer app than this importer knows.')
		);
	}

	const all = (table: string): Raw[] => backup.prepare(`SELECT * FROM "${table}"`).all() as Raw[];
	const warnings: string[] = [];
	const rows: ImportReport['rows'] = {};

	// ---- read and convert everything before writing anything -----------------
	const rawSessions = all('sessions');
	const rawProfiles = all('athlete_profiles');
	const rawWellness = all('wellness_entries');
	const rawExercises = all('exercises');
	const rawStrength = all('strength_sessions');
	const rawSets = all('sets');
	const rawRoutines = all('routines');
	const rawRoutineItems = all('routine_items');
	const rawBars = all('exercise_bars');
	const thresholdCount = (
		backup.prepare('SELECT COUNT(*) AS n FROM sport_thresholds').get() as { n: number }
	).n;
	if (thresholdCount > 0) {
		warnings.push(
			`${thresholdCount} sport_thresholds row(s) were not imported: the app never used that table.`
		);
	}

	const sessionRows = rawSessions.map((r) => {
		const at = `sessions ${str(r.id)}`;
		return {
			id: str(r.id),
			userId: str(r.uid),
			sport: required(SPORTS, r.sport, `${at}: sport`),
			startTime: instant(r.start_time, `${at}: start_time`),
			durationMin: int(r.duration_min, `${at}: duration_min`),
			distanceMeters: nullableNumber(r.distance_meters),
			rpe: int(r.rpe, `${at}: rpe`),
			srpe: int(r.srpe, `${at}: srpe`),
			notes: nullableText(r.notes),
			environment: optional(SESSION_ENVIRONMENTS, r.environment, `${at}: environment`),
			sessionType: required(SESSION_TYPES, r.session_type, `${at}: session_type`),
			intensityZone: optional(INTENSITY_ZONES, r.intensity_zone, `${at}: intensity_zone`),
			source: required(WORKOUT_SOURCES, r.source, `${at}: source`),
			externalId: nullableText(r.external_id),
			avgHeartRate: nullableNumber(r.avg_heart_rate),
			minutesZ1: nullableNumber(r.minutes_z1),
			minutesZ2: nullableNumber(r.minutes_z2),
			minutesZ3: nullableNumber(r.minutes_z3),
			minutesThreshold: nullableNumber(r.minutes_threshold),
			minutesSevere: nullableNumber(r.minutes_severe),
			hrHistogram: nullableText(r.hr_histogram),
			rpeEstimated: r.rpe_estimated === 1,
			modality: optional(MODALITIES, r.modality, `${at}: modality`),
			rpeSource: required(RPE_SOURCES, r.rpe_source, `${at}: rpe_source`),
			createdAt: instant(r.created_at, `${at}: created_at`),
			updatedAt: instant(r.updated_at, `${at}: updated_at`),
			deletedAt: nullableInstant(r.deleted_at)
		};
	});

	const profileRows = rawProfiles.map((r) => {
		const at = `athlete_profiles ${str(r.uid)}`;
		return {
			userId: str(r.uid),
			displayName: nullableText(r.display_name),
			sex: optional(SEXES, r.sex, `${at}: sex`),
			birthYear: nullableNumber(r.birth_year),
			weightKg: nullableNumber(r.weight_kg),
			units: required(UNIT_SYSTEMS, r.units, `${at}: units`),
			weekStart: int(r.week_start, `${at}: week_start`),
			restingHr: nullableNumber(r.resting_hr),
			maxHr: nullableNumber(r.max_hr),
			zoneModel: optional(ZONE_MODELS, r.zone_model, `${at}: zone_model`),
			measuredRestingHr: nullableNumber(r.measured_resting_hr),
			experienceLevel: optional(EXPERIENCE_LEVELS, r.experience_level, `${at}: experience_level`),
			baselineSessionsPerWeek: nullableNumber(r.baseline_sessions_per_week),
			baselineMinutesPerSession: nullableNumber(r.baseline_minutes_per_session),
			baselineRpe: nullableNumber(r.baseline_rpe),
			modalities: nullableText(r.modalities),
			barWeightKg: nullableNumber(r.bar_weight_kg),
			plateSetKg: nullableText(r.plate_set_kg),
			createdAt: instant(r.created_at, `${at}: created_at`),
			updatedAt: instant(r.updated_at, `${at}: updated_at`)
		};
	});

	// A check-in was stored as the instant of local midnight on the phone; here
	// it is the calendar day that instant fell on.
	const wellnessRow = (r: Raw) => {
		const at = `wellness_entries ${str(r.uid)}`;
		const when = instant(r.date, `${at}: date`);
		return {
			userId: str(r.uid),
			day: isoOfDay(dayOfInstant(when.getTime(), timeZone)),
			sleep: int(r.sleep, `${at}: sleep`),
			soreness: int(r.soreness, `${at}: soreness`),
			mood: int(r.mood, `${at}: mood`),
			energy: int(r.energy, `${at}: energy`),
			motivation: int(r.motivation, `${at}: motivation`),
			restingHr: nullableNumber(r.resting_hr),
			hrv: nullableNumber(r.hrv),
			note: nullableText(r.note),
			source: required(WORKOUT_SOURCES, r.source, `${at}: source`),
			createdAt: instant(r.created_at, `${at}: created_at`),
			updatedAt: instant(r.updated_at, `${at}: updated_at`)
		};
	};
	const wellnessByKey = new Map<string, ReturnType<typeof wellnessRow>>();
	for (const r of rawWellness) {
		const row = wellnessRow(r);
		const key = `${row.userId}|${row.day}`;
		const existing = wellnessByKey.get(key);
		if (existing) {
			warnings.push(
				`Two check-ins for ${row.userId} fall on ${row.day} in ${timeZone}; kept the newer. ` +
					'If that zone is not the one the phone was in, re-import with the right one.'
			);
			if (existing.updatedAt >= row.updatedAt) continue;
		}
		wellnessByKey.set(key, row);
	}
	const wellnessRows = [...wellnessByKey.values()];

	// Built-in exercises come from this app's own library, exactly as the
	// Flutter app re-seeded them on every launch. Only the athlete's own rows,
	// and any built-in the library no longer has, are taken from the backup.
	const exerciseRows: (typeof exercises.$inferInsert)[] = [];
	let builtInsDiffering = 0;
	for (const r of rawExercises) {
		const at = `exercises ${str(r.id)}`;
		const row = {
			id: str(r.id),
			name: str(r.name),
			primaryMuscle: nullableText(r.primary_muscle),
			region: required(REGIONS, r.region, `${at}: region`),
			category: required(EXERCISE_CATEGORIES, r.category, `${at}: category`),
			loadingType: required(LOADING_TYPES, r.loading_type, `${at}: loading_type`),
			isUnilateral: r.is_unilateral === 1,
			customByUserId: nullableText(r.custom_by_uid),
			deletedAt: nullableInstant(r.deleted_at),
			createdAt: instant(r.created_at, `${at}: created_at`),
			updatedAt: instant(r.updated_at, `${at}: updated_at`)
		};
		if (row.customByUserId != null) {
			exerciseRows.push(row);
			continue;
		}
		const known = libraryExercise(row.id);
		if (!known) {
			warnings.push(
				`Built-in exercise "${row.id}" is in the backup but not in this app's library; ` +
					'imported as it was so its sets keep their region.'
			);
			exerciseRows.push(row);
		} else if (known.region !== row.region || known.loadingType !== row.loadingType) {
			builtInsDiffering++;
		}
	}
	if (builtInsDiffering > 0) {
		warnings.push(
			`${builtInsDiffering} built-in exercise(s) are tagged differently in the backup than in ` +
				"this app's library; the library's tags were used."
		);
	}

	const strengthRows = rawStrength.map((r) => {
		const at = `strength_sessions ${str(r.id)}`;
		return {
			id: str(r.id),
			userId: str(r.uid),
			startTime: instant(r.start_time, `${at}: start_time`),
			durationMin: int(r.duration_min, `${at}: duration_min`),
			rpe: int(r.rpe, `${at}: rpe`),
			srpe: int(r.srpe, `${at}: srpe`),
			focus: optional(STRENGTH_FOCUSES, r.focus, `${at}: focus`),
			notes: nullableText(r.notes),
			source: required(WORKOUT_SOURCES, r.source, `${at}: source`),
			createdAt: instant(r.created_at, `${at}: created_at`),
			updatedAt: instant(r.updated_at, `${at}: updated_at`),
			deletedAt: nullableInstant(r.deleted_at)
		};
	});

	const setRows = rawSets.map((r) => {
		const at = `sets ${str(r.id)}`;
		return {
			id: str(r.id),
			strengthSessionId: str(r.strength_session_id),
			userId: str(r.uid),
			exerciseId: str(r.exercise_id),
			orderInSession: int(r.order_in_session, `${at}: order_in_session`),
			reps: int(r.reps, `${at}: reps`),
			weight: number(r.weight, `${at}: weight`),
			rpe: nullableNumber(r.rpe),
			rir: nullableNumber(r.rir),
			setType: required(SET_TYPES, r.set_type, `${at}: set_type`),
			tempo: nullableText(r.tempo),
			restSec: nullableNumber(r.rest_sec),
			notes: nullableText(r.notes),
			createdAt: instant(r.created_at, `${at}: created_at`),
			updatedAt: instant(r.updated_at, `${at}: updated_at`),
			deletedAt: nullableInstant(r.deleted_at)
		};
	});

	const routineRows = rawRoutines.map((r) => {
		const at = `routines ${str(r.id)}`;
		return {
			id: str(r.id),
			userId: str(r.uid),
			name: str(r.name),
			notes: nullableText(r.notes),
			createdAt: instant(r.created_at, `${at}: created_at`),
			updatedAt: instant(r.updated_at, `${at}: updated_at`),
			deletedAt: nullableInstant(r.deleted_at)
		};
	});

	const routineItemRows = rawRoutineItems.map((r) => {
		const at = `routine_items ${str(r.id)}`;
		return {
			id: str(r.id),
			routineId: str(r.routine_id),
			userId: str(r.uid),
			exerciseId: str(r.exercise_id),
			orderInRoutine: int(r.order_in_routine, `${at}: order_in_routine`),
			targetSets: int(r.target_sets, `${at}: target_sets`),
			targetReps: nullableNumber(r.target_reps),
			targetWeight: nullableNumber(r.target_weight)
		};
	});

	const barRows = rawBars.map((r) => {
		const at = `exercise_bars ${str(r.uid)}/${str(r.exercise_id)}`;
		return {
			userId: str(r.uid),
			exerciseId: str(r.exercise_id),
			barKg: number(r.bar_kg, `${at}: bar_kg`),
			updatedAt: instant(r.updated_at, `${at}: updated_at`)
		};
	});

	// ---- who is in this backup ------------------------------------------------
	const firstSeen = new Map<string, Date>();
	const seen = (uid: string, at: Date | null) => {
		const current = firstSeen.get(uid);
		if (current === undefined || (at && at < current)) firstSeen.set(uid, at ?? current ?? now);
	};
	for (const r of profileRows) seen(r.userId, r.createdAt);
	for (const r of sessionRows) seen(r.userId, r.createdAt);
	for (const r of strengthRows) seen(r.userId, r.createdAt);
	for (const r of setRows) seen(r.userId, r.createdAt);
	for (const r of wellnessRows) seen(r.userId, r.createdAt);
	for (const r of routineRows) seen(r.userId, r.createdAt);
	for (const r of routineItemRows) seen(r.userId, null);
	for (const r of barRows) seen(r.userId, r.updatedAt);
	for (const r of exerciseRows) if (r.customByUserId) seen(r.customByUserId, r.createdAt);
	const userRows = [...firstSeen].map(([id, createdAt]) => ({ id, timeZone, createdAt }));

	// ---- write, all or nothing ---------------------------------------------------
	db.transaction((tx) => {
		seedExerciseLibrary(tx);
		// An athlete who already exists keeps the zone they have.
		for (const chunk of chunks(userRows)) {
			tx.insert(users).values(chunk).onConflictDoNothing().run();
		}
		upsert(tx, profiles, profileRows, [profiles.userId]);
		upsert(tx, sessions, sessionRows, [sessions.id]);
		upsert(tx, wellnessEntries, wellnessRows, [wellnessEntries.userId, wellnessEntries.day]);
		upsert(tx, exercises, exerciseRows, [exercises.id]);
		upsert(tx, strengthSessions, strengthRows, [strengthSessions.id]);
		upsert(tx, sets, setRows, [sets.id]);
		upsert(tx, routines, routineRows, [routines.id]);
		upsert(tx, routineItems, routineItemRows, [routineItems.id]);
		upsert(tx, exerciseBars, barRows, [exerciseBars.userId, exerciseBars.exerciseId]);
	});

	rows.sessions = { inBackup: rawSessions.length, imported: sessionRows.length };
	rows.athlete_profiles = { inBackup: rawProfiles.length, imported: profileRows.length };
	rows.wellness_entries = { inBackup: rawWellness.length, imported: wellnessRows.length };
	rows.exercises = {
		inBackup: rawExercises.length,
		imported: exerciseRows.length,
		note: `built-ins are seeded from this app's library of ${exerciseLibrary.length}, not copied`
	};
	rows.strength_sessions = { inBackup: rawStrength.length, imported: strengthRows.length };
	rows.sets = { inBackup: rawSets.length, imported: setRows.length };
	rows.routines = { inBackup: rawRoutines.length, imported: routineRows.length };
	rows.routine_items = { inBackup: rawRoutineItems.length, imported: routineItemRows.length };
	rows.exercise_bars = { inBackup: rawBars.length, imported: barRows.length };
	rows.sport_thresholds = {
		inBackup: thresholdCount,
		imported: 0,
		note: 'never used by the app; not carried over'
	};

	return {
		schemaVersion: version,
		users: userRows.map((u) => u.id).sort(),
		rows,
		warnings
	};
}

// ---- helpers -------------------------------------------------------------------

/** Rows per statement. SQLite caps bound variables; 200 rows of 27 columns is well inside. */
const CHUNK = 200;

function* chunks<T>(list: readonly T[]): Generator<T[]> {
	for (let i = 0; i < list.length; i += CHUNK) yield list.slice(i, i + CHUNK);
}

/**
 * Inserts `rows`, overwriting every column of a row whose key already exists.
 * The casts are confined here: the rows are built against each table's own
 * column names above, and a wrong name fails the golden import test.
 */
function upsert(
	tx: Pick<AppDb, 'insert'>,
	table: Table,
	rows: readonly Record<string, unknown>[],
	target: unknown[]
): void {
	if (rows.length === 0) return;
	const set: Record<string, unknown> = {};
	for (const [key, column] of Object.entries(getTableColumns(table))) {
		set[key] = sql.raw(`excluded."${column.name}"`);
	}
	for (const chunk of chunks(rows)) {
		(tx.insert(table as any).values(chunk as any) as any)
			.onConflictDoUpdate({ target, set })
			.run();
	}
}

function str(value: unknown): string {
	if (typeof value !== 'string') throw new BackupImportError(`Expected text, found ${typeof value}.`);
	return value;
}

function nullableText(value: unknown): string | null {
	return value == null ? null : String(value);
}

function number(value: unknown, at: string): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		throw new BackupImportError(`${at} is not a number (${String(value)}).`);
	}
	return value;
}

function int(value: unknown, at: string): number {
	const n = number(value, at);
	if (!Number.isInteger(n)) throw new BackupImportError(`${at} is not a whole number (${n}).`);
	return n;
}

function nullableNumber(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Drift stored instants as whole seconds since the epoch. */
function instant(value: unknown, at: string): Date {
	return new Date(int(value, at) * 1000);
}

function nullableInstant(value: unknown): Date | null {
	return typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1000) : null;
}

function required<T extends string>(values: readonly T[], raw: unknown, at: string): T {
	const parsed = parseEnum(values, raw);
	if (parsed == null) {
		throw new BackupImportError(`${at} has a value this app does not know: ${JSON.stringify(raw)}.`);
	}
	return parsed;
}

function optional<T extends string>(values: readonly T[], raw: unknown, at: string): T | null {
	return raw == null ? null : required(values, raw, at);
}
