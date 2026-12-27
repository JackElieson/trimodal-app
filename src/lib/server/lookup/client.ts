// Asking the lookup server: is it there, a search, one food, a barcode.
//
// Every way it can go wrong becomes a `LookupError` with a kind, and each kind
// has one sentence the phone shows. The token goes in a header and nowhere
// else: not into an error, not into a log.

import { cleanBarcode, readFoodItem, readSearchResults, type FoodItem, type FoodSearchResult } from '../../core/food/food-item.ts';
import { readLookupSettings } from './settings.ts';

export type LookupFailure =
	/** No lookup server has been set. */
	| 'notConfigured'
	/** It answered: there is no such food or barcode. */
	| 'notFound'
	/** It answered: the token is wrong or missing. */
	| 'unauthorized'
	/** It answered: what was asked makes no sense to it. */
	| 'invalid'
	/** Nothing answered, or not in time. */
	| 'unreachable'
	/** It answered with a failure of its own, or of the food database behind it. */
	| 'upstream'
	/** Something answered, but not as a lookup server does. */
	| 'badAnswer';

export class LookupError extends Error {
	constructor(
		readonly failure: LookupFailure,
		/** The lookup server's own words, when it gave any. */
		readonly detail: string | null = null
	) {
		super(failure);
		this.name = 'LookupError';
	}
}

export const MAX_QUERY_LENGTH = 100;
const TIMEOUT_MS = 12_000;

type Fetch = typeof globalThis.fetch;

export class LookupClient {
	readonly #url: string;
	readonly #token: string;
	readonly #fetch: Fetch;
	readonly #timeoutMs: number;

	constructor(options: { url: string; token?: string; fetch?: Fetch; timeoutMs?: number }) {
		this.#url = options.url;
		this.#token = options.token ?? '';
		this.#fetch = options.fetch ?? globalThis.fetch;
		this.#timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
	}

	/** `missing` is what a 404 means for this ask: no such food, or no such route (so: not a lookup server). */
	async #get(path: string, missing: 'notFound' | 'badAnswer' = 'badAnswer'): Promise<Record<string, unknown>> {
		let response: Response;
		let body: unknown;
		try {
			response = await this.#fetch(`${this.#url}${path}`, {
				headers: this.#token === '' ? undefined : { authorization: `Bearer ${this.#token}` },
				// An address that redirects is not the lookup server, and the token must not follow it.
				redirect: 'error',
				signal: AbortSignal.timeout(this.#timeoutMs)
			});
			body = await response.json().catch(() => undefined);
		} catch {
			throw new LookupError('unreachable');
		}
		const record = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
		if (response.ok) {
			if (!record) throw new LookupError('badAnswer');
			return record;
		}
		// The server's own sentence: `{ error: { code, message } }`.
		const error = record?.error;
		const said =
			typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string'
				? (error as { message: string }).message.replace(/\s+/g, ' ').trim().slice(0, 200)
				: null;
		// Anything but its own error shape is some other server at that address.
		if (!said) throw new LookupError(response.status >= 500 ? 'upstream' : 'badAnswer');
		if (response.status === 401) throw new LookupError('unauthorized', said);
		if (response.status === 404) throw new LookupError(missing, missing === 'notFound' ? said : null);
		if (response.status === 400) throw new LookupError('invalid', said);
		throw new LookupError('upstream', said);
	}

	/** Whether a lookup server answers at the address, and whether it keeps what it looks up. */
	async health(): Promise<{ keepsFoods: boolean }> {
		const answer = await this.#get('/health');
		if (answer.ok !== true) throw new LookupError('badAnswer');
		return { keepsFoods: answer.db === true };
	}

	/**
	 * Whether the token is accepted. An empty search is answered with no
	 * results after the token has been checked, and costs the food database
	 * nothing.
	 */
	async checkToken(): Promise<void> {
		const answer = await this.#get('/search?q=');
		if (!Array.isArray(answer.results)) throw new LookupError('badAnswer');
	}

	async search(query: string): Promise<FoodSearchResult[]> {
		const q = query.trim().replace(/\s+/g, ' ');
		if (q === '') return [];
		if (q.length > MAX_QUERY_LENGTH) throw new LookupError('invalid');
		const answer = await this.#get(`/search?q=${encodeURIComponent(q)}`);
		if (!Array.isArray(answer.results)) throw new LookupError('badAnswer');
		return readSearchResults(answer);
	}

	async food(id: string): Promise<FoodItem> {
		if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new LookupError('invalid');
		const food = readFoodItem(await this.#get(`/food/${encodeURIComponent(id)}`, 'notFound'));
		if (!food) throw new LookupError('badAnswer');
		return food;
	}

	async barcode(code: string): Promise<FoodItem> {
		const digits = cleanBarcode(code);
		if (!digits) throw new LookupError('invalid');
		const food = readFoodItem(await this.#get(`/barcode/${digits}`, 'notFound'));
		if (!food) throw new LookupError('badAnswer');
		return food;
	}
}

/** The client for the lookup server that has been set, or a `notConfigured` refusal. */
export function lookupClient(env: Record<string, string | undefined> = process.env): LookupClient {
	const settings = readLookupSettings(env);
	if (!settings) throw new LookupError('notConfigured');
	return new LookupClient({ url: settings.url, token: settings.token });
}

export type LookupAsk = 'search' | 'food' | 'barcode';

/** The status and sentence the phone gets for a failed lookup. */
export function lookupRefusal(e: LookupError, ask: LookupAsk): { status: number; message: string } {
	switch (e.failure) {
		case 'notConfigured':
			return { status: 409, message: 'Food lookup is not set up. The lookup server is added under Settings › Food lookup.' };
		case 'notFound':
			return {
				status: 404,
				message: ask === 'barcode' ? 'That barcode is not in the food database.' : 'That food is not in the food database.'
			};
		case 'invalid':
			return {
				status: 422,
				message:
					ask === 'barcode'
						? 'That is not a barcode the food database can look up.'
						: ask === 'search'
							? `A search can be at most ${MAX_QUERY_LENGTH} characters.`
							: 'That food could not be looked up.'
			};
		case 'unauthorized':
			return { status: 502, message: 'The lookup server refused the token saved under Settings › Food lookup.' };
		case 'unreachable':
			return { status: 502, message: 'The lookup server could not be reached.' };
		case 'upstream':
			return {
				status: 502,
				message: e.detail ? `The lookup server reported a problem: ${e.detail}` : 'The lookup server reported a problem.'
			};
		case 'badAnswer':
			return { status: 502, message: 'The lookup server sent an answer that could not be read.' };
	}
}

/** What checking the saved settings found. */
export interface LookupCheck {
	reached: boolean;
	/** Null when the server was not reached. */
	tokenAccepted: boolean | null;
	message: string;
}

/** Asks the lookup server whether it is there and whether it takes the token. Never throws. */
export async function checkLookup(client: LookupClient): Promise<LookupCheck> {
	let keepsFoods: boolean;
	try {
		({ keepsFoods } = await client.health());
	} catch (e) {
		const failure = e instanceof LookupError ? e.failure : 'unreachable';
		return {
			reached: false,
			tokenAccepted: null,
			message:
				failure === 'unreachable'
					? 'No server answered at that address.'
					: 'Something answered at that address, but not as a lookup server.'
		};
	}
	try {
		await client.checkToken();
	} catch (e) {
		const failure = e instanceof LookupError ? e.failure : 'unreachable';
		return {
			reached: true,
			tokenAccepted: failure === 'unauthorized' ? false : null,
			message:
				failure === 'unauthorized'
					? 'The lookup server answered, and refused the token.'
					: 'The lookup server answered, but the token could not be checked.'
		};
	}
	return {
		reached: true,
		tokenAccepted: true,
		message: keepsFoods
			? 'The lookup server answered and accepted the token.'
			: 'The lookup server answered and accepted the token. It is running without a food database, so it keeps nothing it looks up.'
	};
}
