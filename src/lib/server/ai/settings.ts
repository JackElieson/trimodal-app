// Which model reads a meal from a photo or a description, and how to reach it.
//
// One kind of provider is built so far: anything that speaks OpenAI's
// `/chat/completions` (Ollama, LM Studio, OpenAI itself, OpenRouter, Groq),
// so it can be a model running at home. Vitto also had clients for Anthropic
// and Gemini; those are not ported.
//
// The address, model and key are kept like the Garmin key: one file beside the
// database, readable only by the server's user, or the deployment's
// environment. The key is never in the database, never sent to the phone, and
// never logged.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { defaultDatabasePath } from '../db/client.ts';

type Env = Record<string, string | undefined>;

export const DEFAULT_BASE_URL = 'http://localhost:11434/v1';

/** The settings file: `TRIMODAL_AI_FILE`, or `ai.json` beside the database. */
export function aiFilePath(env: Env = process.env): string {
	if (env.TRIMODAL_AI_FILE) return resolve(env.TRIMODAL_AI_FILE);
	return resolve(dirname(defaultDatabasePath()), 'ai.json');
}

/**
 * A model server's address as it will be used: `http://` assumed when no
 * scheme is typed, trailing slashes dropped, and `/v1` added when there is no
 * path at all. Someone pasting `http://100.x.y.z:11434` means the endpoint at
 * `/v1/chat/completions`; an address that already has a path is left alone,
 * since a proxy may mount the API elsewhere. Null when it is not a plain
 * http(s) address.
 */
export function normalizeBaseUrl(raw: string): string | null {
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
	const path = url.pathname.replace(/\/+$/, '');
	return `${url.origin}${path === '' ? '/v1' : path}`;
}

/** A model's name as a server lists it: no spaces, nothing a URL or a log line could trip on. */
export const looksLikeModel = (value: string): boolean => /^[A-Za-z0-9._:/@-]{1,200}$/.test(value);

/** A key as a provider could have issued it: one unbroken run of printable characters. */
export const looksLikeKey = (value: string): boolean => /^[\x21-\x7e]{1,4096}$/.test(value);

export interface AiSettings {
	baseUrl: string;
	model: string;
	/** Empty when the server asks for none, as a local Ollama does. */
	apiKey: string;
	/**
	 * Whether the model may be loaded ahead of a scan and held about ten
	 * minutes. Off, it loads only when something is scanned and is handed back
	 * soon after: the machine running it may be wanted for something else.
	 */
	keepLoaded: boolean;
	/** `env` settings are the deployment's and cannot be changed from the app. */
	from: 'env' | 'file';
}

const truthy = (v: unknown): boolean => v === true || v === '1' || v === 'true';

/** The settings in use, or null when no model has been set. The environment wins. */
export function readAiSettings(env: Env = process.env): AiSettings | null {
	const fromEnv = env.TRIMODAL_AI_URL ? normalizeBaseUrl(env.TRIMODAL_AI_URL) : null;
	const envModel = env.TRIMODAL_AI_MODEL?.trim() ?? '';
	if (fromEnv && looksLikeModel(envModel)) {
		return { baseUrl: fromEnv, model: envModel, apiKey: env.TRIMODAL_AI_KEY?.trim() ?? '', keepLoaded: truthy(env.TRIMODAL_AI_KEEP_LOADED), from: 'env' };
	}
	const path = aiFilePath(env);
	if (!existsSync(path)) return null;
	try {
		const saved = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
		const baseUrl = typeof saved.baseUrl === 'string' ? normalizeBaseUrl(saved.baseUrl) : null;
		const model = typeof saved.model === 'string' ? saved.model.trim() : '';
		if (!baseUrl || !looksLikeModel(model)) return null;
		return { baseUrl, model, apiKey: typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '', keepLoaded: truthy(saved.keepLoaded), from: 'file' };
	} catch {
		return null;
	}
}

/** Saves the settings, replacing any there, readable only by the server's user. */
export function writeAiSettings(settings: Omit<AiSettings, 'from'>, env: Env = process.env): void {
	const path = aiFilePath(env);
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.new`;
	const { baseUrl, model, apiKey, keepLoaded } = settings;
	writeFileSync(temp, `${JSON.stringify({ baseUrl, model, apiKey, keepLoaded })}\n`, { mode: 0o600 });
	chmodSync(temp, 0o600);
	renameSync(temp, path);
}

/** Forgets the saved settings. Ones from the environment are not ours to remove. */
export function deleteAiSettings(env: Env = process.env): void {
	rmSync(aiFilePath(env), { force: true });
}

/** What the phone may know about the settings: everything but the key. */
export interface AiStatus {
	configured: boolean;
	baseUrl: string | null;
	model: string | null;
	keySaved: boolean;
	keepLoaded: boolean;
	from: 'env' | 'file' | null;
}

export function aiStatus(env: Env = process.env): AiStatus {
	const settings = readAiSettings(env);
	return {
		configured: settings !== null,
		baseUrl: settings?.baseUrl ?? null,
		model: settings?.model ?? null,
		keySaved: (settings?.apiKey ?? '') !== '',
		keepLoaded: settings?.keepLoaded ?? false,
		from: settings?.from ?? null
	};
}
