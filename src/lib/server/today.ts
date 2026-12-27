// Gathering what the Today screen needs out of the database.

import { and, eq, gte, isNull } from 'drizzle-orm';
import { dayFromIso, dayOfInstant, isoOfDay } from '../core/days.ts';
import { LoadConstants } from '../core/load/constants.ts';
import { derive } from '../core/pipeline.ts';
import { buildToday, type TodaySummary } from '../core/today.ts';
import { loadAthleteLog } from './athlete-log.ts';
import type { AppDb } from './db/client.ts';
import { dailyReadings, sessions, sets, strengthSessions } from './db/schema.ts';

const DAY_MS = 86_400_000;
/** This week plus the four before it, with a day to spare for the zone. */
const WINDOW_DAYS = 7 + 28 + 1;
const UNLOGGED_DAYS = 7;

/** What the Today screen shows as of `nowMs`, or null when there is no such athlete. */
export function loadToday(db: AppDb, userId: string, nowMs: number): TodaySummary | null {
	const log = loadAthleteLog(db, userId);
	if (!log) return null;
	const derived = derive(log, nowMs);
	const dayOf = (ms: number) => dayOfInstant(ms, log.timeZone);
	const since = new Date(nowMs - WINDOW_DAYS * DAY_MS);

	const logged = db
		.select({
			id: sessions.id,
			sport: sessions.sport,
			source: sessions.source,
			startTime: sessions.startTime,
			durationMin: sessions.durationMin,
			distanceMeters: sessions.distanceMeters,
			rpe: sessions.rpe,
			rpeEstimated: sessions.rpeEstimated
		})
		.from(sessions)
		.where(and(eq(sessions.userId, userId), isNull(sessions.deletedAt), gte(sessions.startTime, since)))
		.all();
	// A lifting session with no sets (the watch's, or a quick log) is still lifting.
	const cardio = logged.filter((s) => s.sport !== 'strength');
	const setless = logged.filter((s) => s.sport === 'strength');

	const lifts = db
		.select({ id: strengthSessions.id, startTime: strengthSessions.startTime, durationMin: strengthSessions.durationMin })
		.from(strengthSessions)
		.where(
			and(
				eq(strengthSessions.userId, userId),
				isNull(strengthSessions.deletedAt),
				gte(strengthSessions.startTime, since)
			)
		)
		.all();
	const setCounts = new Map<string, number>();
	for (const s of db
		.select({ sessionId: sets.strengthSessionId })
		.from(sets)
		.where(and(eq(sets.userId, userId), isNull(sets.deletedAt)))
		.all()) {
		setCounts.set(s.sessionId, (setCounts.get(s.sessionId) ?? 0) + 1);
	}

	const readings = db
		.select()
		.from(dailyReadings)
		.where(
			and(eq(dailyReadings.userId, userId), gte(dailyReadings.day, isoOfDay(derived.today - WINDOW_DAYS)))
		)
		.all();

	// Lifting the watch recorded in the last week that still rests on an estimate:
	// the athlete has neither logged its sets nor said how hard it was.
	const unloggedSince = nowMs - UNLOGGED_DAYS * DAY_MS;
	const unlogged = setless
		.filter((s) => s.source === 'garmin' && s.rpeEstimated && s.startTime.getTime() >= unloggedSince)
		.sort((a, b) => b.startTime.getTime() - a.startTime.getTime());

	return buildToday({
		derived,
		weekStartsOn: log.profile?.weekStart ?? LoadConstants.defaultFirstDayOfWeek,
		cardio: cardio.map((s) => ({
			sport: s.sport,
			day: dayOf(s.startTime.getTime()),
			durationMin: s.durationMin,
			distanceMeters: s.distanceMeters
		})),
		lifts: [
			...lifts.map((s) => ({
				day: dayOf(s.startTime.getTime()),
				durationMin: s.durationMin,
				sets: setCounts.get(s.id) ?? 0
			})),
			...setless.map((s) => ({ day: dayOf(s.startTime.getTime()), durationMin: s.durationMin, sets: 0 }))
		],
		readings: readings.map((r) => ({
			day: dayFromIso(r.day),
			restingHr: r.restingHr,
			hrvLastNight: r.hrvLastNight,
			hrvStatus: r.hrvStatus,
			hrvBalancedLow: r.hrvBalancedLow,
			hrvBalancedUpper: r.hrvBalancedUpper,
			sleepSeconds: r.sleepSeconds,
			sleepScore: r.sleepScore
		})),
		unloggedLifts: unlogged.map((s) => ({
			id: s.id,
			startMs: s.startTime.getTime(),
			minutes: s.durationMin,
			rpe: s.rpe
		}))
	});
}
