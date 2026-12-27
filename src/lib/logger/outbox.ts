// Work finished on the phone that the server has not confirmed yet, and the
// rules for sending it. Pure: the network is an argument.
//
// A finished workout goes here first and to the server second, so finishing
// never waits on a signal. Entries are sent in the order they were made (a
// lift added in the gym has to exist before the session that used it), and
// every one of them is safe to send twice.

import type { PendingWork } from './context.ts';
import type { ExerciseInput, StrengthSessionInput } from './wire.ts';

export type OutboxOp =
	| { kind: 'exercise'; exercise: ExerciseInput }
	| { kind: 'session'; session: StrengthSessionInput }
	| { kind: 'bar'; exerciseId: string; barKg: number | null };

export interface OutboxEntry {
	id: string;
	op: OutboxOp;
	queuedAtMs: number;
	/** Why the server refused it, when it did. A refused entry stays until the athlete deals with it. */
	error: string | null;
}

/** What happened when one entry was sent. */
export type SendResult =
	/** The server has it (now, or already). */
	| { outcome: 'done' }
	/** The server could not be reached, or was not itself. Try again later. */
	| { outcome: 'unreachable' }
	/** The server understood and said no. Sending it again will not help. */
	| { outcome: 'refused'; message: string }
	/** The exercise's name is taken: use the one that has it. */
	| { outcome: 'useInstead'; existingId: string };

export interface FlushResult {
	entries: OutboxEntry[];
	sent: number;
	/**
	 * What the server now has. The phone lays these over its copy of the server's
	 * state straight away, so a lift or a session that was just delivered is not
	 * forgotten if the connection drops before the copy can be refreshed.
	 */
	delivered: OutboxOp[];
	/** False when the flush stopped because the server could not be reached. */
	reachable: boolean;
	/** Exercise ids the server replaced, so drafts and caches can follow. */
	remaps: { from: string; to: string }[];
}

function remapOp(op: OutboxOp, from: string, to: string): OutboxOp {
	switch (op.kind) {
		case 'session':
			return {
				kind: 'session',
				session: {
					...op.session,
					sets: op.session.sets.map((s) => (s.exerciseId === from ? { ...s, exerciseId: to } : s))
				}
			};
		case 'bar':
			return op.exerciseId === from ? { ...op, exerciseId: to } : op;
		case 'exercise':
			return op;
	}
}

/**
 * Sends every entry in order and returns what is left.
 *
 * Stops at the first one the server cannot be reached for, so order is kept.
 * A refused entry is kept with its reason and the rest carry on: one bad
 * session must not hold back the ones after it.
 */
export async function flushOutbox(
	entries: readonly OutboxEntry[],
	send: (op: OutboxOp) => Promise<SendResult>
): Promise<FlushResult> {
	const left: OutboxEntry[] = [];
	const remaps: { from: string; to: string }[] = [];
	const delivered: OutboxOp[] = [];
	let sent = 0;

	for (let i = 0; i < entries.length; i++) {
		let entry = entries[i];
		for (const { from, to } of remaps) entry = { ...entry, op: remapOp(entry.op, from, to) };

		const result = await send(entry.op);
		if (result.outcome === 'unreachable') {
			left.push(entry);
			for (let j = i + 1; j < entries.length; j++) {
				let rest = entries[j];
				for (const { from, to } of remaps) rest = { ...rest, op: remapOp(rest.op, from, to) };
				left.push(rest);
			}
			return { entries: left, sent, delivered, reachable: false, remaps };
		}
		if (result.outcome === 'refused') {
			left.push({ ...entry, error: result.message });
			continue;
		}
		if (result.outcome === 'useInstead' && entry.op.kind === 'exercise') {
			remaps.push({ from: entry.op.exercise.id, to: result.existingId });
		} else {
			delivered.push(entry.op);
		}
		sent++;
	}
	return { entries: left, sent, delivered, reachable: true, remaps };
}

/** Queued work, or work just delivered, in the shape the logger's context overlays. */
export function pendingWork(ops: readonly OutboxOp[]): PendingWork {
	const exercises: ExerciseInput[] = [];
	const sessions: StrengthSessionInput[] = [];
	const bars: { exerciseId: string; barKg: number | null }[] = [];
	for (const op of ops) {
		if (op.kind === 'exercise') exercises.push(op.exercise);
		else if (op.kind === 'session') sessions.push(op.session);
		else bars.push({ exerciseId: op.exerciseId, barKg: op.barKg });
	}
	return { exercises, sessions, bars };
}

/** How many finished workouts are waiting, and how many of those the server refused. */
export function outboxSummary(entries: readonly OutboxEntry[]): { waiting: number; refused: number } {
	let waiting = 0;
	let refused = 0;
	for (const e of entries) {
		if (e.op.kind !== 'session') continue;
		if (e.error === null) waiting++;
		else refused++;
	}
	return { waiting, refused };
}

/**
 * Sends one entry over HTTP and reads the answer.
 *
 * Anything that is not this server's own JSON (a network failure, a proxy's
 * error page, a captive portal) reads as unreachable, never as success: an
 * entry leaves the queue only on the server's word.
 */
export async function sendOverHttp(
	op: OutboxOp,
	fetcher: (url: string, init: RequestInit) => Promise<Response>
): Promise<SendResult> {
	const json = (method: string, body: unknown): RequestInit => ({
		method,
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});

	let response: Response;
	try {
		if (op.kind === 'exercise') response = await fetcher('/api/exercises', json('POST', op.exercise));
		else if (op.kind === 'session') {
			response = await fetcher('/api/strength-sessions', json('POST', op.session));
		} else {
			response = await fetcher(
				`/api/exercise-bars/${encodeURIComponent(op.exerciseId)}`,
				json('PUT', { barKg: op.barKg })
			);
		}
	} catch {
		return { outcome: 'unreachable' };
	}

	let body: unknown;
	try {
		body = await response.json();
	} catch {
		return { outcome: 'unreachable' };
	}
	if (typeof body !== 'object' || body === null || !('ok' in body)) return { outcome: 'unreachable' };
	const answer = body as { ok: unknown; message?: unknown; existingId?: unknown };

	if (response.ok && answer.ok === true) return { outcome: 'done' };
	if (response.status >= 500) return { outcome: 'unreachable' };
	if (response.status === 409 && op.kind === 'exercise' && typeof answer.existingId === 'string') {
		return { outcome: 'useInstead', existingId: answer.existingId };
	}
	return {
		outcome: 'refused',
		message: typeof answer.message === 'string' ? answer.message : `The server refused it (${response.status}).`
	};
}
