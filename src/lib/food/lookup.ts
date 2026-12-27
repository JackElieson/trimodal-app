// Asking this app's server to look a food up. The server asks the lookup
// server in turn, so the phone holds no token and talks to one place.
//
// A food fetched once is remembered for as long as the page is open: tapping
// a search result twice, or reopening a row's servings, asks nothing.

import type { FoodItem, FoodSearchResult } from '../core/food/food-item.ts';

const LOOKUP_TIMEOUT_MS = 15_000;
const UNREACHABLE = "Can't reach the server, so that could not be looked up.";

/** `failure` is the lookup's own kind of refusal (`notFound`, `unreachable`, ...) when the server gave one. */
export type Asked<T> = ({ ok: true } & T) | { ok: false; message: string; failure?: string };

async function ask<T>(url: string): Promise<Asked<T>> {
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
		const answer = (await response.json()) as Record<string, unknown>;
		if (answer.ok === true) return answer as { ok: true } & T;
		return {
			ok: false,
			message: typeof answer.message === 'string' ? answer.message : UNREACHABLE,
			failure: typeof answer.failure === 'string' ? answer.failure : undefined
		};
	} catch {
		return { ok: false, message: UNREACHABLE };
	}
}

const remembered = new Map<string, FoodItem>();

export const searchFoods = (query: string) =>
	ask<{ results: FoodSearchResult[] }>(`/api/food/lookup/search?q=${encodeURIComponent(query)}`);

export async function foodById(id: string): Promise<Asked<{ food: FoodItem }>> {
	const known = remembered.get(id);
	if (known) return { ok: true, food: known };
	const asked = await ask<{ food: FoodItem }>(`/api/food/lookup/food/${encodeURIComponent(id)}`);
	if (asked.ok) remembered.set(asked.food.id, asked.food);
	return asked;
}

export async function foodByBarcode(code: string): Promise<Asked<{ food: FoodItem }>> {
	const asked = await ask<{ food: FoodItem }>(`/api/food/lookup/barcode/${encodeURIComponent(code)}`);
	if (asked.ok) remembered.set(asked.food.id, asked.food);
	return asked;
}
