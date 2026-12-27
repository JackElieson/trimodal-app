// When the Garmin sync runs: on a timer, when the athlete asks, and never
// twice at once.
//
// One sync at a time per server, one shared client (so its token and its
// pacing are shared too). A sync the athlete asks for runs in the background;
// the page asks how it went.

import { appDb, resolveUserId } from '../app.ts';
import { garminSync } from '../db/schema.ts';
import { eq } from 'drizzle-orm';
import { GarminClient, GarminError } from './client.ts';
import { readGarminKey } from './key.ts';
import { syncGarmin, syncState, type SyncOutcome } from './sync.ts';

/** How often the server syncs by itself. */
export const SYNC_EVERY_MS = 60 * 60_000;
/** The least time between two syncs the athlete asks for. */
export const MANUAL_COOLDOWN_MS = 60_000;
/** A sync asked for on opening the app is skipped when the last one is this fresh. */
export const FRESH_ENOUGH_MS = 15 * 60_000;

interface Runner {
	client: GarminClient;
	running: Promise<SyncOutcome | null> | null;
	lastStartedMs: number;
	timer: ReturnType<typeof setInterval> | null;
}

// On globalThis so the dev server's module reloads keep one runner.
const holder = globalThis as typeof globalThis & { __trimodalGarmin?: Runner };

function runner(): Runner {
	holder.__trimodalGarmin ??= {
		client: new GarminClient({ key: () => readGarminKey()?.key ?? null }),
		running: null,
		lastStartedMs: 0,
		timer: null
	};
	return holder.__trimodalGarmin;
}

export const garminClient = (): GarminClient => runner().client;
export const syncIsRunning = (): boolean => runner().running !== null;

/** The sentence shown for a failed sync. */
export function failureSentence(e: unknown): string {
	if (e instanceof GarminError) return e.message;
	return 'The sync stopped on an error in this app. The server log has the details.';
}

/**
 * Starts a sync unless one is running. Resolves when it ends, with null when
 * it failed; the failure is recorded for the page to show. Never throws.
 */
export function startSync(options: { backfillFrom?: string | null } = {}): Promise<SyncOutcome | null> {
	const r = runner();
	if (r.running) return r.running;
	r.lastStartedMs = Date.now();
	const db = appDb();
	const run = (async () => {
		let userId: string | null = null;
		try {
			userId = resolveUserId(db);
			syncState(db, userId);
			return await syncGarmin(db, userId, r.client, {
				nowMs: Date.now(),
				backfillFrom: options.backfillFrom
			});
		} catch (e) {
			if (!(e instanceof GarminError)) console.error('Garmin sync failed:', e);
			if (userId !== null) {
				db.update(garminSync)
					.set({ lastAttemptAt: new Date(), lastError: failureSentence(e) })
					.where(eq(garminSync.userId, userId))
					.run();
			}
			return null;
		} finally {
			r.running = null;
		}
	})();
	r.running = run;
	return run;
}

/** Why a sync the athlete asked for will not start right now, or null when it may. */
export function manualSyncRefusal(nowMs: number = Date.now()): string | null {
	const r = runner();
	if (r.running) return null;
	const wait = r.lastStartedMs + MANUAL_COOLDOWN_MS - nowMs;
	return wait > 0 ? `Synced a moment ago. Try again in ${Math.ceil(wait / 1000)} s.` : null;
}

/** Whether a background sync is due: a key is saved and a first sync has been set up. */
function due(maxAgeMs: number): boolean {
	if (!readGarminKey()) return false;
	const db = appDb();
	const state = syncState(db, resolveUserId(db));
	if (state.backfillFrom === null) return false;
	const last = state.lastAttemptAt?.getTime() ?? 0;
	return Date.now() - last >= maxAgeMs;
}

/** Syncs in the background when the last attempt is older than `maxAgeMs`. Never throws. */
export function syncIfStale(maxAgeMs: number = FRESH_ENOUGH_MS): void {
	try {
		if (due(maxAgeMs)) void startSync();
	} catch (e) {
		console.error('Garmin sync could not start:', e);
	}
}

/** Starts the hourly sync. Called once when the server starts. */
export function startGarminSchedule(): void {
	const r = runner();
	if (r.timer) return;
	r.timer = setInterval(() => syncIfStale(SYNC_EVERY_MS - 60_000), SYNC_EVERY_MS);
	r.timer.unref();
	// Shortly after start, so a server that was off for a day catches up.
	setTimeout(() => syncIfStale(), 20_000).unref();
}
