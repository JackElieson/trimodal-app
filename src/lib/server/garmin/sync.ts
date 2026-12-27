// One Garmin sync: read what the watch recorded, keep all of it, and turn the
// part that is training into sessions without ever counting a workout twice.
//
// Safe to run as often as wanted. Activities are keyed by Garmin's id, a
// re-read overlaps the last one by a week (activities reach Garmin late: a
// watch that has not been near the phone), and daily readings are re-read for
// a few days because Garmin revises them.
//
// Sessions it writes follow the Flutter importer: the effort is estimated,
// marked as estimated, and belongs to the athlete from the first edit.

import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import { dayFromIso, dayOfInstant, isoOfDay } from '../../core/days.ts';
import type { Sport } from '../../core/enums.ts';
import { classifyGarminActivity } from '../../core/garmin/activity-types.ts';
import { planImport, type ExistingSpan, type ImportCandidate } from '../../core/garmin/import-plan.ts';
import {
	chunkDays,
	parseActivity,
	parseActivityRating,
	parseActivityTypes,
	parseDailySummaries,
	parseHrZones,
	parseHrvSummaries,
	parseSleepSummaries,
	parseVo2Max,
	parseWeights,
	type DailyPatch,
	type GarminActivity
} from '../../core/garmin/parse.ts';
import { LoadConstants } from '../../core/load/constants.ts';
import {
	estimateImportedEffort,
	importedModality,
	paceReferenceCandidate
} from '../../core/load/import-effort.ts';
import { effectiveMaxHr, effectiveRestingHr, sessionLoad } from '../../core/load/load-math.ts';
import type { Modality } from '../../core/load/modality-regions.ts';
import { paceIsMeaningfulFor, paceReferenceSpeed, speedMps } from '../../core/load/pace-effort.ts';
import type { AppDb } from '../db/client.ts';
import {
	dailyReadings,
	garminActivities,
	garminSync,
	profiles,
	sessions,
	users,
	weightEntries
} from '../db/schema.ts';
import { settleLiftLengths } from '../lift-lengths.ts';
import { GarminError, type GarminClient } from './client.ts';

/** Days re-read before the last sync's end, for activities that arrived late. */
export const ACTIVITY_OVERLAP_DAYS = 7;
/** Days of readings re-read each sync, because Garmin revises recent days. */
export const READINGS_OVERLAP_DAYS = 3;
/** Daily readings are never fetched further back than this, whatever the activity range. */
export const READINGS_MAX_BACKFILL_DAYS = 365;
/** How far back a first sync reaches when nothing else was asked for. */
export const DEFAULT_BACKFILL_DAYS = 90;
/** The first day an "everything" sync asks for. */
export const EVERYTHING_FROM = '2005-01-01';

/**
 * Activities whose own page is read in one sync, newest first. The page costs a
 * request each, so a long history is worked through over several syncs.
 */
export const DETAILS_PER_SYNC = 100;

const ACTIVITY_PAGE = 100;
/** A stop for the paging loop that no real account reaches. */
const MAX_ACTIVITY_PAGES = 200;
// Per-call range caps, from Garmin's document. Where it names none, the
// smallest of the others is used rather than finding the limit by being refused.
const RANGE_DAYS = { summaries: 364, hrv: 28, sleep: 28, vo2: 28, weight: 364 } as const;
const DAY_MS = 86_400_000;

export interface SyncOutcome {
	/** Activities Garmin returned for the range asked. */
	activitiesSeen: number;
	imported: number;
	/** Already in the log under another source; the logged session stands. */
	linked: number;
	paired: number;
	/** Strength activities with no lifting session logged near them. */
	unpaired: number;
	tooShort: number;
	notTraining: number;
	duplicate: number;
	/** Activity types this app does not know, with how many of each were left out. */
	unknownTypes: Record<string, number>;
	/** Logged sessions whose estimated effort was redone with the watch's heart rate. */
	reestimated: number;
	/** Sessions whose estimate gave way to the rating the athlete gave on the watch. */
	ratedOnWatch: number;
	/** Lifting sessions whose counted length changed. */
	lengthsChanged: number;
	/** Lifting sessions standing on the watch's record alone, after this sync. */
	watchOnlyLifts: number;
	daysRead: number;
	weighIns: number;
	/** Parts of the sync Garmin refused, in words. The rest still ran. */
	warnings: string[];
	requests: number;
	fromDay: string;
	throughDay: string;
}

interface Anchors {
	restingHr: number | null;
	maxHr: number | null;
}

const zoneText = (a: GarminActivity) => (a.zoneSec ? a.zoneSec.join(',') : null);

/** Runs `step`; a request Garmin refuses becomes a warning, anything worse still throws. */
async function tolerating<T>(warnings: string[], what: string, step: () => Promise<T>): Promise<T | null> {
	try {
		return await step();
	} catch (e) {
		if (e instanceof GarminError && e.failure === 'refused') {
			warnings.push(`${what}: ${e.message}`);
			return null;
		}
		throw e;
	}
}

/** The sync row, created on first use. */
export function syncState(db: AppDb, userId: string) {
	const row = db.select().from(garminSync).where(eq(garminSync.userId, userId)).get();
	if (row) return row;
	db.insert(garminSync).values({ userId }).run();
	return db.select().from(garminSync).where(eq(garminSync.userId, userId)).get()!;
}

/**
 * Syncs one athlete. `backfillFrom` (an ISO day) is taken only when the
 * athlete has not chosen a starting day before, or asks for an earlier one.
 */
export async function syncGarmin(
	db: AppDb,
	userId: string,
	client: GarminClient,
	options: { nowMs: number; backfillFrom?: string | null }
): Promise<SyncOutcome> {
	const user = db.select().from(users).where(eq(users.id, userId)).get();
	if (!user) throw new Error('No such athlete.');
	const now = new Date(options.nowMs);
	const today = dayOfInstant(options.nowMs, user.timeZone);
	const requestsBefore = client.requests;

	const state = syncState(db, userId);
	let backfillFrom = state.backfillFrom;
	const asked = options.backfillFrom ?? null;
	const widened = asked !== null && (backfillFrom === null || asked < backfillFrom);
	if (widened) backfillFrom = asked;
	if (backfillFrom === null) backfillFrom = isoOfDay(today - DEFAULT_BACKFILL_DAYS);
	const backfillDay = dayFromIso(backfillFrom);

	const activitiesFrom =
		widened || state.activitiesThrough === null
			? backfillDay
			: Math.max(backfillDay, dayFromIso(state.activitiesThrough) - ACTIVITY_OVERLAP_DAYS);
	const readingsFloor = Math.max(backfillDay, today - READINGS_MAX_BACKFILL_DAYS);
	const readingsFrom =
		widened || state.readingsThrough === null
			? readingsFloor
			: Math.max(readingsFloor, dayFromIso(state.readingsThrough) - READINGS_OVERLAP_DAYS);

	const outcome: SyncOutcome = {
		activitiesSeen: 0,
		imported: 0,
		linked: 0,
		paired: 0,
		unpaired: 0,
		tooShort: 0,
		notTraining: 0,
		duplicate: 0,
		unknownTypes: {},
		reestimated: 0,
		ratedOnWatch: 0,
		lengthsChanged: 0,
		watchOnlyLifts: 0,
		daysRead: 0,
		weighIns: 0,
		warnings: [],
		requests: 0,
		fromDay: isoOfDay(Math.min(activitiesFrom, readingsFrom)),
		throughDay: isoOfDay(today)
	};

	// The watch's own anchors first: every estimate below is drawn from them.
	const zones = await tolerating(outcome.warnings, 'Heart-rate zones', () =>
		client.get('/biometric-service/heartRateZones/v2')
	);
	const watchAnchors = parseHrZones(zones);

	const typeParents = parseActivityTypes(
		await tolerating(outcome.warnings, 'Activity types', () =>
			client.get('/activity-service/activity/activityTypes/simple')
		)
	);

	// ---- Activities ---------------------------------------------------------
	for (let page = 0; page < MAX_ACTIVITY_PAGES; page++) {
		const raw = await client.get('/activitylist-service/activities/search/activities', {
			start: page * ACTIVITY_PAGE,
			limit: ACTIVITY_PAGE,
			startDate: isoOfDay(activitiesFrom),
			// Garmin filters on the activity's own local date, which can be a day
			// ahead of the athlete's.
			endDate: isoOfDay(today + 1),
			sortBy: 'startLocal',
			// Oldest first, so an activity arriving mid-read lands on the last page
			// instead of shifting every page after it.
			sortOrder: 'asc',
			// The legs of a multisport are the sessions; its wrapper is skipped by type.
			excludeChildren: false
		});
		const entries = Array.isArray(raw) ? raw : [];
		for (const entry of entries) {
			const activity = parseActivity(entry);
			if (!activity) continue;
			outcome.activitiesSeen++;
			storeActivity(db, userId, activity, typeParents, entry, now);
		}
		if (entries.length < ACTIVITY_PAGE) break;
	}

	// ---- Daily readings -----------------------------------------------------
	const days = new Map<string, DailyPatch>();
	const merge = (patches: Map<string, DailyPatch>) => {
		for (const [day, patch] of patches) days.set(day, { ...days.get(day), ...dropNulls(patch) });
	};
	const ranged = async (
		what: string,
		maxDays: number,
		read: (from: string, to: string) => Promise<unknown>,
		parse: (raw: unknown) => Map<string, DailyPatch>
	) => {
		for (const range of chunkDays(readingsFrom, today, maxDays)) {
			const raw = await tolerating(outcome.warnings, what, () =>
				read(isoOfDay(range.from), isoOfDay(range.to))
			);
			if (raw === null) break;
			merge(parse(raw));
		}
	};
	await ranged(
		'Daily summaries',
		RANGE_DAYS.summaries,
		(startDate, endDate) => client.get('/usersummary-service/v2/dailysummaries', { startDate, endDate }),
		parseDailySummaries
	);
	await ranged(
		'HRV',
		RANGE_DAYS.hrv,
		(from, to) => client.get(`/hrv-service/hrv/daily/${from}/${to}`),
		parseHrvSummaries
	);
	await ranged(
		'Sleep',
		RANGE_DAYS.sleep,
		(startDate, endDate) =>
			client.get('/sleep-service/sleep/dailySleepSummariesByDate', { startDate, endDate }),
		parseSleepSummaries
	);
	await ranged(
		'VO2 max',
		RANGE_DAYS.vo2,
		(from, to) => client.get(`/metrics-service/metrics/maxmet/daily/${from}/${to}`),
		parseVo2Max
	);
	outcome.daysRead = storeReadings(db, userId, days, now);

	for (const range of chunkDays(readingsFrom, today, RANGE_DAYS.weight)) {
		const raw = await tolerating(outcome.warnings, 'Weight', () =>
			client.get(`/weight-service/weight/all/${isoOfDay(range.from)}/${isoOfDay(range.to)}`)
		);
		if (raw === null) break;
		for (const w of parseWeights(raw)) {
			const inserted = db
				.insert(weightEntries)
				.values({
					id: `garmin:${userId}:${w.measuredAtMs}`,
					userId,
					measuredAt: new Date(w.measuredAtMs),
					day: w.day,
					weightKg: w.weightKg,
					bodyFatPercent: w.bodyFatPercent,
					source: 'garmin',
					createdAt: now
				})
				.onConflictDoNothing()
				.run();
			outcome.weighIns += inserted.changes;
		}
	}

	// ---- Deciding what the activities are -----------------------------------
	const anchors = storeAnchors(db, userId, watchAnchors, now);
	settleActivities(db, userId, anchors, outcome, now);
	// Before the ratings are read: this is what turns an unlogged Strength
	// activity into a session, and its page may hold a rating too.
	outcome.lengthsChanged = settleLiftLengths(db, userId, now);
	await readWatchRatings(db, userId, client, outcome, now);
	outcome.watchOnlyLifts = db
		.select({ id: sessions.id })
		.from(sessions)
		.where(
			and(
				eq(sessions.userId, userId),
				eq(sessions.sport, 'strength'),
				eq(sessions.source, 'garmin'),
				isNull(sessions.deletedAt)
			)
		)
		.all().length;

	const strength = db
		.select({ disposition: garminActivities.disposition })
		.from(garminActivities)
		.where(
			and(
				eq(garminActivities.userId, userId),
				inArray(garminActivities.disposition, ['paired', 'unpaired'])
			)
		)
		.all();
	outcome.paired = strength.filter((s) => s.disposition === 'paired').length;
	outcome.unpaired = strength.length - outcome.paired;

	outcome.requests = client.requests - requestsBefore;
	db.update(garminSync)
		.set({
			backfillFrom,
			activitiesThrough: isoOfDay(today),
			readingsThrough: isoOfDay(today),
			lastAttemptAt: now,
			lastSuccessAt: now,
			lastError: null,
			lastOutcome: JSON.stringify(outcome)
		})
		.where(eq(garminSync.userId, userId))
		.run();
	return outcome;
}

const dropNulls = (patch: DailyPatch): DailyPatch =>
	Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null && v !== undefined));

/** Keeps one activity as Garmin described it. A settled activity keeps its verdict. */
function storeActivity(
	db: AppDb,
	userId: string,
	a: GarminActivity,
	typeParents: ReadonlyMap<string, string | null>,
	raw: unknown,
	now: Date
): void {
	const facts = {
		name: a.name,
		typeKey: a.typeKey,
		parentTypeKey: a.typeKey ? (typeParents.get(a.typeKey.toLowerCase()) ?? null) : null,
		startTime: new Date(a.startMs),
		timerSec: Math.round(a.timerSec),
		elapsedSec: Math.round(a.elapsedSec),
		distanceMeters: a.distanceMeters,
		avgHr: a.avgHr,
		maxHr: a.maxHr,
		zoneSec: zoneText(a),
		aerobicEffect: a.aerobicEffect,
		anaerobicEffect: a.anaerobicEffect,
		trainingLoad: a.trainingLoad,
		vo2max: a.vo2max,
		totalSets: a.totalSets,
		activeSets: a.activeSets,
		raw: JSON.stringify(raw),
		updatedAt: now
	};
	db.insert(garminActivities)
		.values({ userId, activityId: a.activityId, ...facts, createdAt: now })
		.onConflictDoUpdate({
			target: [garminActivities.userId, garminActivities.activityId],
			set: facts
		})
		.run();
}

/** Writes each day's readings over what is there, never replacing a reading with nothing. */
function storeReadings(db: AppDb, userId: string, days: Map<string, DailyPatch>, now: Date): number {
	let written = 0;
	db.transaction((tx) => {
		for (const [day, patch] of days) {
			if (Object.keys(patch).length === 0) continue;
			tx.insert(dailyReadings)
				.values({ userId, day, ...patch, source: 'garmin', updatedAt: now })
				.onConflictDoUpdate({
					target: [dailyReadings.userId, dailyReadings.day],
					set: { ...patch, updatedAt: now }
				})
				.run();
			written++;
		}
	});
	return written;
}

/**
 * Records the heart-rate anchors the watch is using and returns the ones to
 * estimate with. What the athlete typed always outranks what a device says.
 */
function storeAnchors(
	db: AppDb,
	userId: string,
	watch: { restingHr: number | null; maxHr: number | null } | null,
	now: Date
): Anchors {
	const profile = db.select().from(profiles).where(eq(profiles.userId, userId)).get();
	const latestResting = db
		.select({ restingHr: dailyReadings.restingHr })
		.from(dailyReadings)
		.where(and(eq(dailyReadings.userId, userId), isNotNull(dailyReadings.restingHr)))
		.orderBy(desc(dailyReadings.day))
		.limit(1)
		.get();
	const measuredRestingHr =
		watch?.restingHr ?? latestResting?.restingHr ?? profile?.measuredRestingHr ?? null;
	const measuredMaxHr = watch?.maxHr ?? profile?.measuredMaxHr ?? null;

	if (
		measuredRestingHr !== (profile?.measuredRestingHr ?? null) ||
		measuredMaxHr !== (profile?.measuredMaxHr ?? null)
	) {
		db.insert(profiles)
			.values({ userId, measuredRestingHr, measuredMaxHr, createdAt: now, updatedAt: now })
			.onConflictDoUpdate({
				target: profiles.userId,
				set: { measuredRestingHr, measuredMaxHr, updatedAt: now }
			})
			.run();
	}
	return {
		restingHr: effectiveRestingHr({ storedRestingHr: profile?.restingHr, measuredRestingHr }),
		maxHr: effectiveMaxHr({
			storedMaxHr: profile?.maxHr ?? measuredMaxHr,
			birthYear: profile?.birthYear,
			currentYear: now.getUTCFullYear()
		})
	};
}

type Candidate = ImportCandidate & {
	row: typeof garminActivities.$inferSelect;
	sport: Sport;
	declared: Modality | null;
};

/** Classifies every undecided activity and imports the ones that are cardio. */
function settleActivities(
	db: AppDb,
	userId: string,
	anchors: Anchors,
	outcome: SyncOutcome,
	now: Date
): void {
	// `unknownType` is looked at again each time, so a type this app learns
	// about in an update is picked up without asking Garmin again.
	const undecided = db
		.select()
		.from(garminActivities)
		.where(
			and(
				eq(garminActivities.userId, userId),
				inArray(garminActivities.disposition, ['new', 'unknownType'])
			)
		)
		.all();

	const setDisposition = (
		activityId: string,
		disposition: (typeof garminActivities.$inferSelect)['disposition'],
		sessionId: string | null = null
	) =>
		db
			.update(garminActivities)
			.set({ disposition, sessionId, updatedAt: now })
			.where(and(eq(garminActivities.userId, userId), eq(garminActivities.activityId, activityId)))
			.run();

	const candidates: Candidate[] = [];
	for (const row of undecided) {
		const kind = classifyGarminActivity(row.typeKey, row.parentTypeKey);
		if (kind.kind === 'skip') {
			if (kind.reason === 'unknownType') {
				const key = row.typeKey ?? 'unnamed';
				outcome.unknownTypes[key] = (outcome.unknownTypes[key] ?? 0) + 1;
			} else if (row.disposition === 'new') {
				outcome.notTraining++;
			}
			if (row.disposition !== kind.reason) setDisposition(row.activityId, kind.reason);
			continue;
		}
		if (kind.kind === 'strength') {
			// Never a session of its own: `settleLiftLengths` pairs it.
			setDisposition(row.activityId, 'unpaired');
			continue;
		}
		const startMs = row.startTime.getTime();
		candidates.push({
			row,
			sport: kind.sport,
			declared: kind.modality,
			externalId: row.activityId,
			startMs,
			endMs: startMs + row.elapsedSec * 1000,
			durationMin: Math.floor(row.timerSec / 60)
		});
	}
	if (candidates.length === 0) return;

	const first = Math.min(...candidates.map((c) => c.startMs));
	const last = Math.max(...candidates.map((c) => c.endMs));
	const nearby = db
		.select()
		.from(sessions)
		.where(
			and(
				eq(sessions.userId, userId),
				isNull(sessions.deletedAt),
				gte(sessions.startTime, new Date(first - DAY_MS)),
				lte(sessions.startTime, new Date(last + DAY_MS))
			)
		)
		.all();
	// A lifting session made from another watch activity is not a second record
	// of this one: two activities are two workouts, even when one overran.
	const existing: ExistingSpan[] = nearby
		.filter((s) => !(s.source === 'garmin' && s.sport === 'strength'))
		.map((s) => ({
		sessionId: s.id,
		startMs: s.startTime.getTime(),
		endMs: s.startTime.getTime() + s.durationMin * 60_000,
		source: s.source,
		externalId: s.externalId
	}));
	// Deleted imports too: a workout the athlete threw away stays thrown away.
	const knownIds = new Set(
		db
			.select({ externalId: sessions.externalId })
			.from(sessions)
			.where(and(eq(sessions.userId, userId), eq(sessions.source, 'garmin')))
			.all()
			.flatMap((s) => (s.externalId === null ? [] : [s.externalId]))
	);

	const plan = planImport({ candidates, existing, knownIds, source: 'garmin' });
	outcome.tooShort += plan.tooShort.length;
	outcome.duplicate += plan.duplicates.length;
	for (const c of plan.tooShort) setDisposition(c.externalId, 'tooShort');
	for (const d of plan.duplicates) setDisposition(d.candidate.externalId, 'duplicate');

	// A candidate already imported under this id (the activity row was reset, or
	// its session was deleted) settles as imported against whatever is there.
	const planned = new Set([
		...plan.toImport.map((c) => c.externalId),
		...plan.linked.map((l) => l.candidate.externalId),
		...plan.tooShort.map((c) => c.externalId),
		...plan.duplicates.map((d) => d.candidate.externalId)
	]);
	for (const c of candidates) {
		if (!planned.has(c.externalId)) setDisposition(c.externalId, 'imported', c.row.sessionId);
	}

	const byId = new Map(nearby.map((s) => [s.id, s]));
	for (const { candidate, sessionId } of plan.linked) {
		setDisposition(candidate.externalId, 'linked', sessionId);
		outcome.linked++;
		// A session still sitting on a guess, with no heart rate of its own, can
		// take the watch's. One the athlete has edited is theirs and is left.
		const session = byId.get(sessionId);
		const hr = candidate.row.avgHr;
		if (!session || !session.rpeEstimated || session.avgHeartRate !== null || hr === null) continue;
		const estimate = estimateImportedEffort({
			avgHeartRate: hr,
			sport: session.sport,
			durationMin: session.durationMin,
			distanceMeters: session.distanceMeters,
			referenceSpeedMps: null,
			modality: session.modality,
			...anchors
		});
		db.update(sessions)
			.set({
				avgHeartRate: hr,
				rpe: estimate.rpe,
				srpe: sessionLoad(session.durationMin, estimate.rpe),
				rpeSource: estimate.source,
				updatedAt: now
			})
			.where(eq(sessions.id, sessionId))
			.run();
		outcome.reestimated++;
	}

	// One reference speed per sport, from stored history AND this batch: on a
	// first sync the batch is the only evidence of how fast this athlete moves.
	const references = new Map<Sport, number | null>();
	const referenceFor = (sport: Sport): number | null => {
		if (!paceIsMeaningfulFor(sport)) return null;
		if (!references.has(sport)) {
			const since = new Date(now.getTime() - LoadConstants.paceReferenceDays * DAY_MS);
			const stored = db
				.select({
					durationMin: sessions.durationMin,
					distanceMeters: sessions.distanceMeters,
					modality: sessions.modality
				})
				.from(sessions)
				.where(
					and(
						eq(sessions.userId, userId),
						eq(sessions.sport, sport),
						isNull(sessions.deletedAt),
						isNotNull(sessions.distanceMeters),
						gte(sessions.startTime, since)
					)
				)
				.all()
				.filter((s) => s.modality !== 'walk');
			const speeds = [
				...stored,
				...plan.toImport
					.filter((c) => c.sport === sport)
					.map((c) => ({ durationMin: c.durationMin, distanceMeters: c.row.distanceMeters }))
			].flatMap((s) => {
				const speed = paceReferenceCandidate(
					sport,
					speedMps({ meters: s.distanceMeters, durationMin: s.durationMin })
				);
				return speed === null ? [] : [speed];
			});
			references.set(sport, paceReferenceSpeed(speeds));
		}
		return references.get(sport) ?? null;
	};

	for (const c of plan.toImport) {
		const facts = {
			sport: c.sport,
			durationMin: c.durationMin,
			distanceMeters: c.row.distanceMeters,
			avgHeartRate: c.row.avgHr,
			...anchors
		};
		const modality = importedModality({ ...facts, declared: c.declared });
		const estimate = estimateImportedEffort({
			...facts,
			modality,
			referenceSpeedMps: referenceFor(c.sport)
		});
		const id = randomUUID();
		db.transaction((tx) => {
			tx.insert(sessions)
				.values({
					id,
					userId,
					sport: c.sport,
					startTime: c.row.startTime,
					durationMin: c.durationMin,
					distanceMeters: c.row.distanceMeters,
					rpe: estimate.rpe,
					srpe: sessionLoad(c.durationMin, estimate.rpe),
					sessionType: 'endurance',
					source: 'garmin',
					externalId: c.externalId,
					// The average only: Garmin's zone seconds are in Garmin's zones,
					// and Trimodal's zone minutes are never invented from one number.
					avgHeartRate: c.row.avgHr,
					rpeEstimated: true,
					rpeSource: estimate.source,
					modality,
					createdAt: now,
					updatedAt: now
				})
				.run();
			tx.update(garminActivities)
				.set({ disposition: 'imported', sessionId: id, updatedAt: now })
				.where(
					and(eq(garminActivities.userId, userId), eq(garminActivities.activityId, c.externalId))
				)
				.run();
		});
		outcome.imported++;
	}
}

/**
 * Reads each session's activity page once, for the effort the athlete gave on
 * the watch. Where there is one and the session is still on an estimate, the
 * rating replaces it: it is the athlete's own number, so it stops being an
 * estimate. A rating given in this app is never touched.
 */
async function readWatchRatings(
	db: AppDb,
	userId: string,
	client: GarminClient,
	outcome: SyncOutcome,
	now: Date
): Promise<void> {
	const unread = db
		.select({ activityId: garminActivities.activityId, sessionId: garminActivities.sessionId })
		.from(garminActivities)
		.where(
			and(
				eq(garminActivities.userId, userId),
				// Every activity that stands as a session, watch-only lifting included.
				isNotNull(garminActivities.sessionId),
				inArray(garminActivities.disposition, ['imported', 'linked', 'unpaired']),
				isNull(garminActivities.detailCheckedAt)
			)
		)
		.orderBy(desc(garminActivities.startTime))
		.limit(DETAILS_PER_SYNC)
		.all();

	for (const activity of unread) {
		const raw = await tolerating(outcome.warnings, 'Activity ratings', () =>
			client.get(`/activity-service/activity/${activity.activityId}`)
		);
		// Refused once is refused for all of them; the next sync asks again.
		if (raw === null) return;
		const rating = parseActivityRating(raw);
		db.update(garminActivities)
			.set({ watchRpe: rating.rpe, watchFeel: rating.feel, detailCheckedAt: now, updatedAt: now })
			.where(
				and(eq(garminActivities.userId, userId), eq(garminActivities.activityId, activity.activityId))
			)
			.run();
		if (rating.rpe === null || activity.sessionId === null) continue;

		const session = db
			.select({ durationMin: sessions.durationMin, rpeEstimated: sessions.rpeEstimated })
			.from(sessions)
			.where(
				and(eq(sessions.id, activity.sessionId), eq(sessions.userId, userId), isNull(sessions.deletedAt))
			)
			.get();
		if (!session || !session.rpeEstimated) continue;
		db.update(sessions)
			.set({
				rpe: rating.rpe,
				srpe: sessionLoad(session.durationMin, rating.rpe),
				rpeEstimated: false,
				rpeSource: 'watch',
				updatedAt: now
			})
			.where(eq(sessions.id, activity.sessionId))
			.run();
		outcome.ratedOnWatch++;
	}
}

/** What the Garmin page shows about what has been kept so far. */
export function garminCounts(db: AppDb, userId: string) {
	const rows = db
		.select({ disposition: garminActivities.disposition, typeKey: garminActivities.typeKey })
		.from(garminActivities)
		.where(eq(garminActivities.userId, userId))
		.all();
	const unknownTypes: Record<string, number> = {};
	const by: Record<string, number> = {};
	for (const r of rows) {
		by[r.disposition] = (by[r.disposition] ?? 0) + 1;
		if (r.disposition === 'unknownType') {
			const key = r.typeKey ?? 'unnamed';
			unknownTypes[key] = (unknownTypes[key] ?? 0) + 1;
		}
	}
	const days = db
		.select({ day: dailyReadings.day })
		.from(dailyReadings)
		.where(eq(dailyReadings.userId, userId))
		.all().length;
	return { activities: rows.length, by, unknownTypes, days };
}
