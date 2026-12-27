// The running server's database and the athlete it serves.
//
// One athlete per server for now: it runs on a private network, and there is no sign-in. When a second athlete moves in this is
// where sign-in replaces "the only one".

import { randomUUID } from 'node:crypto';
import { openDatabase, type AppDb } from './db/client.ts';
import { users } from './db/schema.ts';
import { seedExerciseLibrary } from './db/seed.ts';

// Kept on globalThis so the dev server's module reloads reuse one connection
// instead of opening a new one per edit.
const holder = globalThis as typeof globalThis & { __trimodalDb?: AppDb };

/** The server's database, opened and seeded on first use. */
export function appDb(): AppDb {
	if (!holder.__trimodalDb) {
		const db = openDatabase();
		seedExerciseLibrary(db);
		holder.__trimodalDb = db;
	}
	return holder.__trimodalDb;
}

/** The server cannot tell whose data to show. The message says what to set. */
export class SetupError extends Error {}

/**
 * The athlete this server is for.
 *
 * `TRIMODAL_USER_ID` names them when the database holds more than one. With
 * exactly one, it is them. With none (a fresh install with nothing imported),
 * one is created, in `TRIMODAL_TZ` or the server's own zone.
 */
export function resolveUserId(
	db: AppDb,
	env: Record<string, string | undefined> = process.env,
	now: Date = new Date()
): string {
	const all = db.select({ id: users.id }).from(users).all();
	const configured = env.TRIMODAL_USER_ID;
	if (configured) {
		if (!all.some((u) => u.id === configured)) {
			throw new SetupError('TRIMODAL_USER_ID names no athlete in this database.');
		}
		return configured;
	}
	if (all.length === 1) return all[0].id;
	if (all.length > 1) {
		throw new SetupError(
			'This database holds more than one athlete. Set TRIMODAL_USER_ID to the one this server is for.'
		);
	}
	const id = randomUUID();
	const timeZone = env.TRIMODAL_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;
	db.insert(users).values({ id, timeZone, createdAt: now }).run();
	return id;
}
