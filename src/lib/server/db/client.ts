// Opening the database. One SQLite file; migrations are applied on open so a
// fresh checkout, a test and the server all reach the same schema the same way.

import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.ts';

export type AppDb = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/**
 * The migrations folder. From source it sits at the project root, four levels
 * up from this file; in the built server this module is bundled somewhere else
 * entirely, so the folder next to where the server was started is used, or
 * wherever `TRIMODAL_MIGRATIONS` says.
 */
function migrationsFolder(): string {
	const candidates = [
		process.env.TRIMODAL_MIGRATIONS,
		resolve(dirname(fileURLToPath(import.meta.url)), '../../../../drizzle'),
		resolve('drizzle')
	];
	for (const dir of candidates) {
		if (dir && existsSync(resolve(dir, 'meta/_journal.json'))) return resolve(dir);
	}
	throw new Error(
		'No migrations folder found. Start the server from the project root, or set TRIMODAL_MIGRATIONS.'
	);
}

/** Where the database lives unless told otherwise. */
export function defaultDatabasePath(): string {
	return resolve(process.env.TRIMODAL_DB ?? 'data/trimodal.sqlite');
}

/**
 * Opens (creating if needed) the database at `path` and brings it up to the
 * current schema. Pass `:memory:` for a throwaway one.
 */
export function openDatabase(path: string = defaultDatabasePath()): AppDb {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const sqlite = new Database(path);
	sqlite.pragma('journal_mode = WAL');
	sqlite.pragma('foreign_keys = ON');
	const db = drizzle(sqlite, { schema });
	migrate(db, { migrationsFolder: migrationsFolder() });
	return db;
}

/** Closes the underlying connection. */
export function closeDatabase(db: AppDb): void {
	db.$client.close();
}
