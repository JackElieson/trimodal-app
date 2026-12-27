// Where the food lookup server is, and the token it asks for.
//
// The lookup server is vitto-lookup: a self-hosted FatSecret proxy, usually a
// container on the same box. This app asks it for searches and barcodes, so
// the phone never holds its token. The address and token are kept like the
// Garmin key: one file beside the database, readable only by the server's
// user, or the deployment's environment. Never in the database, never sent to
// the phone, never logged.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { defaultDatabasePath } from '../db/client.ts';

type Env = Record<string, string | undefined>;

/** The settings file: `TRIMODAL_LOOKUP_FILE`, or `lookup.json` beside the database. */
export function lookupFilePath(env: Env = process.env): string {
	if (env.TRIMODAL_LOOKUP_FILE) return resolve(env.TRIMODAL_LOOKUP_FILE);
	return resolve(dirname(defaultDatabasePath()), 'lookup.json');
}

/**
 * A server address as it will be used: `http://` assumed when no scheme is
 * typed, trailing slashes dropped. Null when it is not a plain http(s)
 * address (one carrying a password, a query or a fragment is refused).
 */
export function normalizeLookupUrl(raw: string): string | null {
	let text = raw.trim();
	if (text === '' || text.length > 500 || /\s/.test(text)) return null;
	if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		return null;
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	if (url.hostname === '' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return null;
	return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/** A token as the lookup server could have been given one: one unbroken run of printable characters. */
export function looksLikeToken(value: string): boolean {
	return /^[\x21-\x7e]{1,512}$/.test(value);
}

export interface LookupSettings {
	url: string;
	/** Empty when the lookup server asks for none. */
	token: string;
	/** `env` settings are the deployment's and cannot be changed from the app. */
	from: 'env' | 'file';
}

/** The settings in use, or null when no lookup server has been set. The environment wins. */
export function readLookupSettings(env: Env = process.env): LookupSettings | null {
	const fromEnv = env.TRIMODAL_LOOKUP_URL ? normalizeLookupUrl(env.TRIMODAL_LOOKUP_URL) : null;
	if (fromEnv) return { url: fromEnv, token: env.TRIMODAL_LOOKUP_TOKEN?.trim() ?? '', from: 'env' };
	const path = lookupFilePath(env);
	if (!existsSync(path)) return null;
	try {
		const saved = JSON.parse(readFileSync(path, 'utf8')) as { url?: unknown; token?: unknown };
		const url = typeof saved.url === 'string' ? normalizeLookupUrl(saved.url) : null;
		if (!url) return null;
		return { url, token: typeof saved.token === 'string' ? saved.token.trim() : '', from: 'file' };
	} catch {
		return null;
	}
}

/** Saves the address and token, replacing any there, readable only by the server's user. */
export function writeLookupSettings(settings: { url: string; token: string }, env: Env = process.env): void {
	const path = lookupFilePath(env);
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.new`;
	writeFileSync(temp, `${JSON.stringify({ url: settings.url, token: settings.token })}\n`, { mode: 0o600 });
	chmodSync(temp, 0o600);
	renameSync(temp, path);
}

/** Forgets the saved settings. Ones from the environment are not ours to remove. */
export function deleteLookupSettings(env: Env = process.env): void {
	rmSync(lookupFilePath(env), { force: true });
}

/** What the phone may know about the settings: everything but the token. */
export interface LookupStatus {
	configured: boolean;
	url: string | null;
	tokenSaved: boolean;
	from: 'env' | 'file' | null;
}

export function lookupStatus(env: Env = process.env): LookupStatus {
	const settings = readLookupSettings(env);
	return {
		configured: settings !== null,
		url: settings?.url ?? null,
		tokenSaved: (settings?.token ?? '') !== '',
		from: settings?.from ?? null
	};
}
