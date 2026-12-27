// Talking to Garmin's Personal API: read-only, one person's own data.
//
// The key is exchanged for a token that lasts a day; there are no refresh
// tokens, the key is simply exchanged again. Garmin publishes no request
// limit, so this client keeps its own: one request at a time, at most one a
// second, and it backs off when told to or when Garmin is struggling.
//
// Written against Garmin's published document and sample client, not yet
// against a real account.

export const GARMIN_BASE_URL = 'https://personal.connectapi.garmin.com';
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';

/** A token with less than this left is replaced before it is used. */
const TOKEN_REFRESH_WINDOW_MS = 60 * 60_000;
const DEFAULT_TOKEN_LIFE_MS = 23 * 60 * 60_000;

export type GarminFailure =
	/** No key saved. */
	| 'noKey'
	/** Garmin refused the key: wrong, expired or deleted. */
	| 'keyRefused'
	/** Garmin could not be reached, or did not answer in time. */
	| 'unreachable'
	/** Garmin asked us to slow down and kept asking. */
	| 'throttled'
	/** Garmin answered with an error of its own. */
	| 'server'
	/** Garmin refused this particular request (a bad range, an unknown id). */
	| 'refused';

export class GarminError extends Error {
	constructor(
		readonly failure: GarminFailure,
		message: string,
		readonly status: number | null = null
	) {
		super(message);
	}
}

export interface GarminClientOptions {
	/** The key to use, read each time a token is needed, so a new key takes effect at once. */
	key: () => string | null;
	fetch?: typeof fetch;
	baseUrl?: string;
	/** Least time between the starts of two requests. */
	minIntervalMs?: number;
	timeoutMs?: number;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
}

type Query = Record<string, string | number | boolean | undefined>;

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 4;

/** The `exp` claim of a JWT in milliseconds, unverified, or null. */
export function jwtExpiryMs(token: string): number | null {
	try {
		const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
		return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
	} catch {
		return null;
	}
}

export class GarminClient {
	readonly #key: () => string | null;
	readonly #fetch: typeof fetch;
	readonly #baseUrl: string;
	readonly #minIntervalMs: number;
	readonly #timeoutMs: number;
	readonly #now: () => number;
	readonly #sleep: (ms: number) => Promise<void>;

	#token: { value: string; forKey: string; expiresAtMs: number } | null = null;
	#lastStartMs = Number.NEGATIVE_INFINITY;
	/** How many requests have been sent, tokens included. */
	requests = 0;

	constructor(options: GarminClientOptions) {
		this.#key = options.key;
		this.#fetch = options.fetch ?? fetch;
		this.#baseUrl = (options.baseUrl ?? process.env.GARMIN_PERSONAL_API_BASE_URL ?? GARMIN_BASE_URL).replace(
			/\/+$/,
			''
		);
		this.#minIntervalMs = options.minIntervalMs ?? 1000;
		this.#timeoutMs = options.timeoutMs ?? 30_000;
		this.#now = options.now ?? Date.now;
		this.#sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
	}

	/** GETs a path and returns its JSON, or null when the answer is empty. */
	async get(path: string, query: Query = {}): Promise<unknown> {
		const response = await this.#authorised(path, query);
		const text = await response.text();
		if (text.trim() === '') return null;
		try {
			return JSON.parse(text);
		} catch {
			throw new GarminError('server', 'Garmin sent something that is not JSON.', response.status);
		}
	}

	/** Proves the key works by exchanging it. Throws a `GarminError` when it does not. */
	async verifyKey(): Promise<void> {
		this.#token = null;
		await this.#bearer();
	}

	async #authorised(path: string, query: Query): Promise<Response> {
		const url = new URL(this.#baseUrl + path);
		for (const [k, v] of Object.entries(query)) {
			if (v !== undefined) url.searchParams.set(k, String(v));
		}
		let response = await this.#send(url, async () => ({
			Accept: 'application/json',
			Authorization: `Bearer ${await this.#bearer()}`
		}));
		if (response.status === 401) {
			// A token can stop working before it expires. Exchange once more.
			this.#token = null;
			response = await this.#send(url, async () => ({
				Accept: 'application/json',
				Authorization: `Bearer ${await this.#bearer()}`
			}));
		}
		if (response.status === 401 || response.status === 403) {
			throw new GarminError('keyRefused', 'Garmin refused the key.', response.status);
		}
		if (!response.ok) {
			throw new GarminError(
				'refused',
				`Garmin answered ${response.status} for ${path}.`,
				response.status
			);
		}
		return response;
	}

	async #bearer(): Promise<string> {
		const key = this.#key();
		if (!key) throw new GarminError('noKey', 'No Garmin key has been saved.');
		const token = this.#token;
		if (token && token.forKey === key && token.expiresAtMs - this.#now() > TOKEN_REFRESH_WINDOW_MS) {
			return token.value;
		}
		const response = await this.#send(
			new URL(this.#baseUrl + TOKEN_PATH),
			async () => ({ Accept: '*/*', Authorization: `ApiKey ${key}` }),
			'POST'
		);
		if (response.status === 401 || response.status === 403) {
			throw new GarminError(
				'keyRefused',
				'Garmin refused the key. It may be mistyped, expired or deleted.',
				response.status
			);
		}
		if (!response.ok) {
			throw new GarminError('server', `Garmin answered ${response.status} to the key.`, response.status);
		}
		const value = (await response.text()).trim();
		if (value === '') throw new GarminError('server', 'Garmin sent no token.', response.status);
		this.#token = {
			value,
			forKey: key,
			expiresAtMs: jwtExpiryMs(value) ?? this.#now() + DEFAULT_TOKEN_LIFE_MS
		};
		return value;
	}

	/**
	 * One request, paced and retried. A 429 or a 5xx is tried again after a
	 * growing pause (or the pause Garmin names); anything else is returned as
	 * it came. The headers are built per attempt because building them may
	 * itself need a token.
	 */
	async #send(
		url: URL,
		headers: () => Promise<Record<string, string>>,
		method: 'GET' | 'POST' = 'GET'
	): Promise<Response> {
		let last: Response | null = null;
		for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
			const built = await headers();
			const wait = this.#lastStartMs + this.#minIntervalMs - this.#now();
			if (wait > 0) await this.#sleep(wait);
			this.#lastStartMs = this.#now();
			this.requests++;

			let response: Response;
			try {
				response = await this.#fetch(url, {
					method,
					headers: built,
					signal: AbortSignal.timeout(this.#timeoutMs)
				});
			} catch {
				if (attempt === MAX_ATTEMPTS) {
					throw new GarminError('unreachable', 'Garmin could not be reached.');
				}
				await this.#sleep(2 ** attempt * 1000);
				continue;
			}
			if (!RETRY_STATUS.has(response.status)) return response;
			last = response;
			if (attempt === MAX_ATTEMPTS) break;
			const named = Number(response.headers.get('retry-after'));
			await this.#sleep(
				Number.isFinite(named) && named > 0 ? Math.min(named, 120) * 1000 : 2 ** attempt * 2000
			);
		}
		if (last?.status === 429) {
			throw new GarminError('throttled', 'Garmin asked us to slow down. Try again later.', 429);
		}
		throw new GarminError('server', `Garmin is having trouble (${last?.status}).`, last?.status ?? null);
	}
}
