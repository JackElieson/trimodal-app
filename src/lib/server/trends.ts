// Gathering what the Running and Lifting pages show out of the database.

import { and, asc, desc, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import { dayOfInstant, isoOfDay } from '../core/days.ts';
import type { Sport } from '../core/enums.ts';
import { LoadConstants } from '../core/load/constants.ts';
import { REGION_LABELS, type Region } from '../core/load/modality-regions.ts';
import {
	e1rmSeries,
	forExercise,
	isWorkingSet,
	records,
	repMaxes,
	type HistorySet,
	type LiftEntry,
	type LiftRecords
} from '../core/strength/lift-history.ts';
import {
	TREND_WEEKS,
	cardioWeeks,
	liftWeeks,
	usualWeek,
	weekStarts,
	type CardioWeek,
	type LiftWeek
} from '../core/trends.ts';
import { deriveForAthlete } from './athlete-log.ts';
import type { AppDb } from './db/client.ts';
import {
	dailyReadings,
	exercises,
	garminActivities,
	profiles,
	sessions,
	sets,
	strengthSessions,
	users
} from './db/schema.ts';

const DAY_MS = 86_400_000;
/** VO2 max is charted over the last year of readings. */
const VO2_DAYS = 365;
const RECENT = 5;

/** A week as a page receives it: its first day as an ISO date, the rest as counted. */
type Dated<W> = Omit<W, 'from'> & { from: string };
const dated = <W extends { from: number }>(week: W): Dated<W> => ({ ...week, from: isoOfDay(week.from) });

interface Athlete {
	timeZone: string;
	weekStartsOn: number;
	today: number;
	/** The first instant that can fall in the oldest week charted, with a day to spare. */
	since: Date;
}

function athlete(db: AppDb, userId: string, nowMs: number): Athlete | null {
	const user = db.select().from(users).where(eq(users.id, userId)).get();
	if (!user) return null;
	const profile = db.select().from(profiles).where(eq(profiles.userId, userId)).get();
	const weekStartsOn = profile?.weekStart ?? LoadConstants.defaultFirstDayOfWeek;
	const today = dayOfInstant(nowMs, user.timeZone);
	const first = weekStarts(today, weekStartsOn, TREND_WEEKS)[0];
	return {
		timeZone: user.timeZone,
		weekStartsOn,
		today,
		since: new Date(nowMs - (today - first + 2) * DAY_MS)
	};
}

export interface CardioPage {
	sport: Sport;
	weeks: Dated<CardioWeek>[];
	/** A usual week: the mean of the four complete weeks before this one. */
	usual: { minutes: number; meters: number } | null;
	/** The watch's running VO2 max over the last year, oldest first. */
	vo2: { day: string; value: number }[];
	recent: {
		id: string;
		startMs: number;
		durationMin: number;
		distanceMeters: number | null;
		avgHeartRate: number | null;
		rpe: number;
		estimated: boolean;
	}[];
}

/** One sport's weeks, the watch's VO2 max, and the latest sessions. */
export function loadCardioPage(db: AppDb, userId: string, nowMs: number, sport: Sport): CardioPage | null {
	const who = athlete(db, userId, nowMs);
	if (!who) return null;

	const rows = db
		.select()
		.from(sessions)
		.where(
			and(
				eq(sessions.userId, userId),
				eq(sessions.sport, sport),
				isNull(sessions.deletedAt),
				gte(sessions.startTime, who.since)
			)
		)
		.orderBy(desc(sessions.startTime))
		.all();

	// The watch's zone times, for the sessions that came from it or were matched to it.
	const zones = new Map<string, number[]>();
	if (rows.length > 0) {
		for (const a of db
			.select({ sessionId: garminActivities.sessionId, zoneSec: garminActivities.zoneSec })
			.from(garminActivities)
			.where(
				and(
					eq(garminActivities.userId, userId),
					// Only an activity that became, or was matched to, a session names one.
					isNotNull(garminActivities.sessionId),
					isNotNull(garminActivities.zoneSec),
					gte(garminActivities.startTime, new Date(who.since.getTime() - DAY_MS))
				)
			)
			.all()) {
			if (a.sessionId === null || a.zoneSec === null || zones.has(a.sessionId)) continue;
			const seconds = a.zoneSec.split(',').map(Number);
			if (seconds.length === 5 && seconds.every(Number.isFinite)) zones.set(a.sessionId, seconds);
		}
	}

	const weeks = cardioWeeks({
		sessions: rows.map((s) => ({
			day: dayOfInstant(s.startTime.getTime(), who.timeZone),
			durationMin: s.durationMin,
			distanceMeters: s.distanceMeters,
			zoneSec: zones.get(s.id) ?? null
		})),
		today: who.today,
		weekStartsOn: who.weekStartsOn
	});
	const usualMinutes = usualWeek(weeks, (w) => w.minutes);
	const usualMeters = usualWeek(weeks, (w) => w.meters);

	const vo2 =
		sport === 'run' || sport === 'bike'
			? db
					.select({
						day: dailyReadings.day,
						run: dailyReadings.vo2max,
						bike: dailyReadings.vo2maxCycling
					})
					.from(dailyReadings)
					.where(
						and(
							eq(dailyReadings.userId, userId),
							gte(dailyReadings.day, isoOfDay(who.today - VO2_DAYS))
						)
					)
					.orderBy(asc(dailyReadings.day))
					.all()
					.flatMap((r) => {
						const value = sport === 'run' ? r.run : r.bike;
						return value === null ? [] : [{ day: r.day, value }];
					})
			: [];

	return {
		sport,
		weeks: weeks.map(dated),
		usual: usualMinutes === null || usualMeters === null ? null : { minutes: usualMinutes, meters: usualMeters },
		vo2,
		recent: rows.slice(0, RECENT).map((s) => ({
			id: s.id,
			startMs: s.startTime.getTime(),
			durationMin: s.durationMin,
			distanceMeters: s.distanceMeters,
			avgHeartRate: s.avgHeartRate,
			rpe: s.rpe,
			estimated: s.rpeEstimated
		}))
	};
}

/** One lift on the Lifting page's list. */
export interface LiftSummary {
	exerciseId: string;
	name: string;
	bodyweight: boolean;
	sessions: number;
	lastMs: number;
	/** The heaviest working set of the latest session. */
	lastTop: { reps: number; weightKg: number } | null;
	bestE1rmKg: number | null;
}

export interface LiftingPage {
	weeks: Dated<LiftWeek>[];
	usual: { sessions: number; sets: number } | null;
	/** Hard sets per muscle over the last seven days, most first. Muscles with none are left out. */
	muscles: { region: Region; label: string; sets: number }[];
	/** Every lift the athlete has logged, the latest first. */
	lifts: LiftSummary[];
	/**
	 * Lifting sessions known from the watch alone, over all time, and how many of
	 * them still count at an estimated effort.
	 */
	watchOnly: { count: number; estimated: number; firstMs: number; lastMs: number } | null;
}

interface LiftRows {
	history: HistorySet[];
	sessionStarts: Map<string, number>;
}

function liftRows(db: AppDb, userId: string, exerciseId?: string): LiftRows {
	const sessionStarts = new Map<string, number>();
	for (const s of db
		.select({ id: strengthSessions.id, startTime: strengthSessions.startTime })
		.from(strengthSessions)
		.where(and(eq(strengthSessions.userId, userId), isNull(strengthSessions.deletedAt)))
		.all()) {
		sessionStarts.set(s.id, s.startTime.getTime());
	}
	const history: HistorySet[] = db
		.select()
		.from(sets)
		.where(
			and(
				eq(sets.userId, userId),
				isNull(sets.deletedAt),
				exerciseId === undefined ? undefined : eq(sets.exerciseId, exerciseId)
			)
		)
		.all()
		.map((s) => ({
			sessionId: s.strengthSessionId,
			exerciseId: s.exerciseId,
			order: s.orderInSession,
			reps: s.reps,
			weightKg: s.weight,
			rpe: s.rpe,
			type: s.setType
		}));
	return { history, sessionStarts };
}

/** The heaviest working set of a session's entry; the first of equals. */
function topSet(entry: LiftEntry): { reps: number; weightKg: number } | null {
	let top: { reps: number; weightKg: number } | null = null;
	for (const set of entry.sets) {
		if (!isWorkingSet(set.type)) continue;
		if (top === null || set.weightKg > top.weightKg) top = { reps: set.reps, weightKg: set.weightKg };
	}
	return top;
}

export function loadLiftingPage(db: AppDb, userId: string, nowMs: number): LiftingPage | null {
	const who = athlete(db, userId, nowMs);
	if (!who) return null;
	const dayOf = (ms: number) => dayOfInstant(ms, who.timeZone);

	const logged = db
		.select({
			id: strengthSessions.id,
			startTime: strengthSessions.startTime,
			durationMin: strengthSessions.durationMin
		})
		.from(strengthSessions)
		.where(
			and(
				eq(strengthSessions.userId, userId),
				isNull(strengthSessions.deletedAt),
				gte(strengthSessions.startTime, who.since)
			)
		)
		.all();
	const { history, sessionStarts } = liftRows(db, userId);
	const setCounts = new Map<string, number>();
	for (const s of history) setCounts.set(s.sessionId, (setCounts.get(s.sessionId) ?? 0) + 1);

	// Lifting known from the watch alone: a session each, with no sets.
	const watchOnly = db
		.select({ startTime: sessions.startTime, durationMin: sessions.durationMin, rpeEstimated: sessions.rpeEstimated })
		.from(sessions)
		.where(
			and(
				eq(sessions.userId, userId),
				eq(sessions.sport, 'strength'),
				eq(sessions.source, 'garmin'),
				isNull(sessions.deletedAt)
			)
		)
		.orderBy(asc(sessions.startTime))
		.all();

	const weeks = liftWeeks({
		logged: logged.map((s) => ({
			day: dayOf(s.startTime.getTime()),
			durationMin: s.durationMin,
			sets: setCounts.get(s.id) ?? 0
		})),
		watchOnly: watchOnly
			.filter((s) => s.startTime >= who.since)
			.map((s) => ({ day: dayOf(s.startTime.getTime()), minutes: s.durationMin })),
		today: who.today,
		weekStartsOn: who.weekStartsOn
	});
	const usualSessions = usualWeek(weeks, (w) => w.logged + w.watchOnly);
	const usualSets = usualWeek(weeks, (w) => w.sets);

	const derived = deriveForAthlete(db, userId, nowMs);
	// Sets are credited to muscles only, so whole-body work adds no row of its own.
	const muscles = Object.entries(derived?.weeklySetsByRegion ?? {})
		.flatMap(([region, count]) =>
			!count || count <= 0
				? []
				: [{ region: region as Region, label: REGION_LABELS[region as Region], sets: count }]
		)
		.sort((a, b) => b.sets - a.sets);

	const named = new Map(
		db
			.select({ id: exercises.id, name: exercises.name, category: exercises.category })
			.from(exercises)
			.all()
			.map((e) => [e.id, e])
	);
	const lifts: LiftSummary[] = [];
	for (const exerciseId of new Set(history.map((s) => s.exerciseId))) {
		const entries = forExercise({ sets: history, sessionStarts, exerciseId });
		if (entries.length === 0) continue;
		const exercise = named.get(exerciseId);
		const bodyweight = exercise?.category === 'bodyweight';
		lifts.push({
			exerciseId,
			name: exercise?.name ?? 'Unknown lift',
			bodyweight,
			sessions: entries.length,
			lastMs: entries[0].startMs,
			lastTop: topSet(entries[0]),
			bestE1rmKg: records(entries, { isBodyweight: bodyweight }).bestE1rm?.valueKg ?? null
		});
	}
	lifts.sort((a, b) => b.lastMs - a.lastMs || a.name.localeCompare(b.name));

	return {
		weeks: weeks.map(dated),
		usual: usualSessions === null || usualSets === null ? null : { sessions: usualSessions, sets: usualSets },
		muscles,
		lifts,
		watchOnly:
			watchOnly.length === 0
				? null
				: {
						count: watchOnly.length,
						estimated: watchOnly.filter((s) => s.rpeEstimated).length,
						firstMs: watchOnly[0].startTime.getTime(),
						lastMs: watchOnly[watchOnly.length - 1].startTime.getTime()
					}
	};
}

export interface LiftPage {
	exerciseId: string;
	name: string;
	bodyweight: boolean;
	records: LiftRecords;
	/** Each session's best estimated one-rep max, oldest first. */
	e1rm: { dateMs: number; e1rmKg: number }[];
	/** The heaviest working set at each rep count. */
	repMaxes: { reps: number; weightKg: number; dateMs: number }[];
	/** Every session with this lift, newest first. */
	history: LiftEntry[];
}

/**
 * One lift's records and history, or null when the athlete has never logged
 * it. Only the athlete's own sets are read, so another athlete's exercise has
 * no history here and is not there either.
 */
export function loadLiftPage(db: AppDb, userId: string, exerciseId: string): LiftPage | null {
	const exercise = db.select().from(exercises).where(eq(exercises.id, exerciseId)).get();
	if (!exercise) return null;
	const { history, sessionStarts } = liftRows(db, userId, exerciseId);
	const entries = forExercise({ sets: history, sessionStarts, exerciseId });
	if (entries.length === 0) return null;
	const isBodyweight = exercise.category === 'bodyweight';
	return {
		exerciseId,
		name: exercise.name,
		bodyweight: isBodyweight,
		records: records(entries, { isBodyweight }),
		e1rm: e1rmSeries(entries, { isBodyweight }),
		repMaxes: [...repMaxes(entries, { isBodyweight })].map(([reps, r]) => ({
			reps,
			weightKg: r.valueKg,
			dateMs: r.dateMs
		})),
		history: entries
	};
}
