// Where the Garmin Personal API key lives.
//
// A key reads everything in a Garmin account, so it is kept out of
// the database: the database gets copied, snapshotted and handed over, and a
// credential should not travel with it. It is one file beside the database,
// readable only by the server's user, or an environment variable.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { defaultDatabasePath } from '../db/client.ts';

type Env = Record<string, string | undefined>;

/** The key file: `TRIMODAL_GARMIN_KEY_FILE`, or `garmin.key` beside the database. */
export function garminKeyPath(env: Env = process.env): string {
	if (env.TRIMODAL_GARMIN_KEY_FILE) return resolve(env.TRIMODAL_GARMIN_KEY_FILE);
	return resolve(dirname(defaultDatabasePath()), 'garmin.key');
}

/** A key as Garmin could plausibly have issued it: one unbroken run of printable characters. */
export function looksLikeKey(value: string): boolean {
	return /^[\x21-\x7e]{16,4096}$/.test(value);
}

export interface StoredKey {
	key: string;
	/** `env` keys are the deployment's and cannot be changed from the app. */
	from: 'env' | 'file';
}

/** The key in use, or null when none has been saved. The environment wins. */
export function readGarminKey(env: Env = process.env): StoredKey | null {
	const fromEnv = env.GARMIN_PERSONAL_API_KEY?.trim();
	if (fromEnv) return { key: fromEnv, from: 'env' };
	const path = garminKeyPath(env);
	if (!existsSync(path)) return null;
	try {
		const key = readFileSync(path, 'utf8').trim();
		return key === '' ? null : { key, from: 'file' };
	} catch {
		return null;
	}
}

/** Saves the key, replacing any there, readable only by the server's user. */
export function writeGarminKey(key: string, env: Env = process.env): void {
	const path = garminKeyPath(env);
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.new`;
	writeFileSync(temp, `${key}\n`, { mode: 0o600 });
	chmodSync(temp, 0o600);
	renameSync(temp, path);
}

/** Forgets the saved key. A key from the environment is not ours to remove. */
export function deleteGarminKey(env: Env = process.env): void {
	rmSync(garminKeyPath(env), { force: true });
}
