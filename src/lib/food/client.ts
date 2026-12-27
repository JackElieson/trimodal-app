// What the Food pages share in the browser: sending a write to the server, and
// handing a meal that is about to be logged from the page that built it to the
// page that reviews it.
//
// Food is not kept on the phone. Every write needs the server and says so when
// it cannot be reached; ids are still minted here, so a write that is sent
// twice (a retry after a timeout) is stored once.

import type { MealDraft } from '../core/food/meal-edit.ts';

const WRITE_TIMEOUT_MS = 20_000;
export const UNREACHABLE = "Can't reach the server, so that was not saved.";

export type Sent<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; message: string; tooLarge?: boolean };

/** Sends JSON (an object, or text that is JSON already) and reads the server's own answer. */
export async function send<T = Record<string, unknown>>(
	method: 'POST' | 'PUT' | 'DELETE',
	url: string,
	body?: unknown
): Promise<Sent<T>> {
	try {
		const response = await fetch(url, {
			method,
			// A string is sent as it is: a backup file's text is already JSON.
			headers: body === undefined ? undefined : { 'content-type': 'application/json' },
			body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
			signal: AbortSignal.timeout(WRITE_TIMEOUT_MS)
		});
		// The server's own limit on what it will accept, answered before the app sees the request.
		if (response.status === 413) return { ok: false, message: 'The server refused a file this large.', tooLarge: true };
		const answer = (await response.json()) as Record<string, unknown>;
		if (answer.ok === true) return answer as { ok: true } & T;
		// Only the server's own sentence is shown; anything else is "not saved".
		return { ok: false, message: typeof answer.message === 'string' ? answer.message : UNREACHABLE };
	} catch {
		return { ok: false, message: UNREACHABLE };
	}
}

/** A meal on its way to being logged, and the day it is for. */
export interface PendingMeal {
	day: string;
	draft: MealDraft;
	/** A line shown under the name while it is reviewed, such as a brand. Not stored with the meal. */
	caption?: string | null;
	/** Something the athlete should know before logging it, such as a portion the model was unsure of. Not stored. */
	note?: string | null;
	/** Names the photo this meal was read from, held by `setPendingPhoto`. Absent for a meal that came any other way. */
	photoToken?: string | null;
}

const PENDING_KEY = 'trimodal.food.pending';

/** Kept for the tab only, so a reload of the review page does not lose the meal. */
export function setPendingMeal(pending: PendingMeal | null): void {
	try {
		if (pending === null) sessionStorage.removeItem(PENDING_KEY);
		else sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
	} catch {
		// Storage can be unavailable (private mode, full): the review page then has nothing to show.
	}
}

export function pendingMeal(): PendingMeal | null {
	try {
		const raw = sessionStorage.getItem(PENDING_KEY);
		if (!raw) return null;
		const read = JSON.parse(raw) as PendingMeal;
		return typeof read?.day === 'string' && typeof read?.draft?.name === 'string' ? read : null;
	} catch {
		return null;
	}
}

// The photo a meal was read from, on its way to being kept with that meal.
// Held in memory only, never in the browser's storage, and under a token the
// pending meal carries: a meal that came any other way has no token, so a
// photo left over from a reading that was abandoned can never be kept with it.
let photoHeld: { token: string; photo: Blob } | null = null;

export function setPendingPhoto(held: { token: string; photo: Blob } | null): void {
	photoHeld = held;
}

/** The photo for the pending meal carrying `token`, or null: no token, another meal's, or lost to a reload. */
export function pendingPhoto(token: string | null | undefined): Blob | null {
	return token && photoHeld?.token === token ? photoHeld.photo : null;
}
