// What the Garmin page shows: whether a key is saved, how the last sync went,
// and what has been kept so far. Never includes the key.

import { and, desc, eq, gte } from 'drizzle-orm';
import type { AppDb } from '../db/client.ts';
import { garminActivities } from '../db/schema.ts';
import { readGarminKey } from './key.ts';
import { syncIsRunning } from './schedule.ts';
import { garminCounts, syncState, type SyncOutcome } from './sync.ts';

export interface GarminStatus {
	connected: boolean;
	/** `env`: set by the deployment, and not changeable from the app. */
	keyFrom: 'env' | 'file' | null;
	running: boolean;
	/** The earliest day asked for; null until a first sync has been set up. */
	backfillFrom: string | null;
	lastAttemptMs: number | null;
	lastSuccessMs: number | null;
	lastError: string | null;
	lastOutcome: SyncOutcome | null;
	counts: ReturnType<typeof garminCounts>;
	/** Recent Strength activities on the watch with no lifting session logged near them. */
	unpairedLifts: Array<{ activityId: string; startMs: number; timerMin: number }>;
}

const DAY_MS = 86_400_000;

export function garminStatus(db: AppDb, userId: string, nowMs: number): GarminStatus {
	const key = readGarminKey();
	const state = syncState(db, userId);
	let lastOutcome: SyncOutcome | null = null;
	try {
		lastOutcome = state.lastOutcome ? (JSON.parse(state.lastOutcome) as SyncOutcome) : null;
	} catch {
		lastOutcome = null;
	}
	const unpaired = db
		.select({
			activityId: garminActivities.activityId,
			startTime: garminActivities.startTime,
			timerSec: garminActivities.timerSec
		})
		.from(garminActivities)
		.where(
			and(
				eq(garminActivities.userId, userId),
				eq(garminActivities.disposition, 'unpaired'),
				gte(garminActivities.startTime, new Date(nowMs - 14 * DAY_MS))
			)
		)
		.orderBy(desc(garminActivities.startTime))
		.all();
	return {
		connected: key !== null,
		keyFrom: key?.from ?? null,
		running: syncIsRunning(),
		backfillFrom: state.backfillFrom,
		lastAttemptMs: state.lastAttemptAt?.getTime() ?? null,
		lastSuccessMs: state.lastSuccessAt?.getTime() ?? null,
		lastError: state.lastError,
		lastOutcome,
		counts: garminCounts(db, userId),
		unpairedLifts: unpaired.map((a) => ({
			activityId: a.activityId,
			startMs: a.startTime.getTime(),
			timerMin: Math.max(1, Math.round(a.timerSec / 60))
		}))
	};
}
