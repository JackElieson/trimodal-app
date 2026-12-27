// What the phone remembers between visits, and the traffic with the server:
// the workout in progress, finished work the server has not confirmed, and the
// last copy of what the logger needs to open with no signal.
//
// Browser only. Kept in localStorage on purpose: a draft is not a session yet,
// it is a few kilobytes, and writing it synchronously on every change means a
// phone call, a lock screen or an evicted tab cannot cost a set.

import { exerciseOptions, type ExerciseOption, type LoggerDraft } from './model.ts';
import type { TodaySummary } from '../core/today.ts';
import { withPending, type LoggerContext, type RecentSession, type Snapshot } from './context.ts';
import { flushOutbox, pendingWork, sendOverHttp, type OutboxEntry, type OutboxOp } from './outbox.ts';

const KEYS = {
	draft: 'trimodal.draft.v1',
	outbox: 'trimodal.outbox.v1',
	snapshot: 'trimodal.snapshot.v1'
} as const;

// A phone with a weak signal, or one that has left the home network, does not
// fail a request quickly: it hangs. Nothing here waits longer than this.
const READ_TIMEOUT_MS = 8_000;
const WRITE_TIMEOUT_MS = 20_000;

/** A new id for a session, an exercise or a queue entry. */
export function newId(): string {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	// `randomUUID` needs a secure context; over plain http on a home network
	// this still gives 122 random bits.
	const b = crypto.getRandomValues(new Uint8Array(16));
	b[6] = (b[6] & 0x0f) | 0x40;
	b[8] = (b[8] & 0x3f) | 0x80;
	const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function read<T>(key: string): T | null {
	try {
		const raw = localStorage.getItem(key);
		return raw === null ? null : (JSON.parse(raw) as T);
	} catch {
		// A blob that will not parse must never stop the logger from opening.
		return null;
	}
}

class LoggerStore {
	/** The session in progress as last stored, or null. Raw: a JSON blob, not live logger state. */
	draft = $state.raw<LoggerDraft | null>(null);
	/** Bumped when something other than the logger rewrote the draft. */
	draftRevision = $state(0);
	outbox = $state.raw<OutboxEntry[]>([]);
	/** The context as the server last gave it. */
	serverContext = $state.raw<LoggerContext | null>(null);
	/** The latest sessions as the server last gave them. */
	recent = $state.raw<RecentSession[]>([]);
	/** The Today screen as the server last worked it out. */
	today = $state.raw<TodaySummary | null>(null);
	/** When the server last answered, or null if this phone has never heard from it. */
	snapshotAtMs = $state<number | null>(null);
	/** Whether the last attempt to reach the server worked. Null before the first attempt. */
	reachable = $state<boolean | null>(null);
	syncing = $state(false);
	/** Set when the phone refused to store something. The athlete has to be told. */
	storageFailed = $state(false);
	/** True once the stored state has been read. */
	ready = $state(false);
	/** Bumped each time queued work reaches the server, so pages showing server data can refetch. */
	delivered = $state(0);

	/** The context as it will read once everything queued has been delivered. */
	context = $derived(
		this.serverContext
			? withPending(
					this.serverContext,
					pendingWork(this.outbox.map((e) => e.op))
				)
			: null
	);
	options: Map<string, ExerciseOption> = $derived(
		this.context ? exerciseOptions(this.context) : new Map()
	);

	#started = false;
	#timer: ReturnType<typeof setInterval> | undefined;
	/** A sync was asked for while one was running; run another when it ends. */
	#again = false;

	/** Reads what is stored and starts talking to the server. Call once, in the browser. */
	start(): void {
		if (this.#started) return;
		this.#started = true;
		this.#hydrate();
		this.ready = true;

		window.addEventListener('online', () => void this.sync());
		window.addEventListener('storage', (e) => {
			// Another tab changed something.
			if (e.key === null || Object.values(KEYS).includes(e.key as (typeof KEYS)[keyof typeof KEYS])) {
				this.#hydrate();
				this.draftRevision++;
			}
		});
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') void this.sync();
		});
		// While something is waiting, keep trying: the signal comes back without an event.
		this.#timer = setInterval(() => {
			if (this.outbox.some((e) => e.error === null)) void this.sync();
		}, 30_000);

		void navigator.storage?.persist?.();
		void this.sync();
	}

	#hydrate(): void {
		this.draft = read<LoggerDraft>(KEYS.draft);
		this.outbox = read<OutboxEntry[]>(KEYS.outbox) ?? [];
		const stored = read<Snapshot & { fetchedAtMs: number }>(KEYS.snapshot);
		if (stored?.context) {
			this.serverContext = stored.context;
			this.recent = stored.recent ?? [];
			this.today = stored.today ?? null;
			this.snapshotAtMs = stored.fetchedAtMs ?? null;
		}
	}

	#write(key: string, value: unknown): void {
		try {
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, JSON.stringify(value));
		} catch {
			this.storageFailed = true;
		}
	}

	/** Stores the session in progress, or clears it with null. */
	setDraft(draft: LoggerDraft | null): void {
		this.draft = draft === null ? null : { ...draft, savedAtMs: Date.now() };
		this.#write(KEYS.draft, this.draft);
	}

	/** Queues work for the server and tries to send it straight away. */
	enqueue(op: OutboxOp): void {
		this.outbox = [...this.outbox, { id: newId(), op, queuedAtMs: Date.now(), error: null }];
		this.#write(KEYS.outbox, this.outbox);
		void this.sync();
	}

	/** Drops a queued entry the server refused. The athlete asked for this. */
	discard(entryId: string): void {
		this.outbox = this.outbox.filter((e) => e.id !== entryId);
		this.#write(KEYS.outbox, this.outbox);
	}

	/** Sends what is queued, then refreshes the context. Safe to call at any time. */
	async sync(): Promise<void> {
		if (this.syncing) {
			// Whatever prompted this (a workout just finished, say) must not wait
			// for the next timer tick.
			this.#again = true;
			return;
		}
		this.syncing = true;
		try {
			if (this.outbox.length > 0) {
				const before = this.outbox;
				const result = await flushOutbox(before, (op) =>
					sendOverHttp(op, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) }))
				);
				// Anything queued while the flush was in flight is still waiting.
				const added = this.outbox.filter((e) => !before.some((b) => b.id === e.id));
				this.outbox = [...result.entries, ...added];
				this.#write(KEYS.outbox, this.outbox);
				this.reachable = result.reachable;

				// The server has these now. Fold them into this phone's copy of the
				// server's state at once: if the refresh below fails, a lift that
				// was just delivered must still be pickable, and a session just
				// delivered must still be "last time".
				if (result.delivered.length > 0 && this.serverContext) {
					this.serverContext = withPending(this.serverContext, pendingWork(result.delivered));
					this.#write(KEYS.snapshot, {
						fetchedAtMs: this.snapshotAtMs,
						context: this.serverContext,
						recent: this.recent,
						today: this.today
					});
				}

				if (result.remaps.length > 0 && this.draft) {
					let draft = this.draft;
					for (const { from, to } of result.remaps) {
						draft = {
							...draft,
							blocks: draft.blocks.map((b) => (b.exerciseId === from ? { ...b, exerciseId: to } : b))
						};
					}
					this.draft = draft;
					this.#write(KEYS.draft, draft);
					this.draftRevision++;
				}
				if (result.sent > 0) this.delivered++;
				if (!result.reachable) return;
			}
			await this.#refreshContext();
		} finally {
			this.syncing = false;
			if (this.#again) {
				this.#again = false;
				void this.sync();
			}
		}
	}

	async #refreshContext(): Promise<void> {
		try {
			const response = await fetch('/api/snapshot', {
				headers: { accept: 'application/json' },
				signal: AbortSignal.timeout(READ_TIMEOUT_MS)
			});
			const body = (await response.json()) as Partial<Snapshot> & { ok?: boolean };
			if (!response.ok || body.ok !== true || !body.context) throw new Error('not the server');
			this.serverContext = body.context;
			this.recent = body.recent ?? [];
			this.today = body.today ?? null;
			this.snapshotAtMs = Date.now();
			this.#write(KEYS.snapshot, {
				fetchedAtMs: this.snapshotAtMs,
				context: body.context,
				recent: this.recent,
				today: this.today
			});
			this.reachable = true;
		} catch {
			this.reachable = false;
		}
	}
}

/** The one logger store for this tab. */
export const logger = new LoggerStore();
