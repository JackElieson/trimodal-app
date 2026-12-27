import { describe, expect, it } from 'vitest';
import { withPending, type LoggerContext } from './context.ts';
import {
	flushOutbox,
	outboxSummary,
	pendingWork,
	sendOverHttp,
	type OutboxEntry,
	type OutboxOp,
	type SendResult
} from './outbox.ts';
import type { ExerciseInput, StrengthSessionInput } from './wire.ts';

const exercise: ExerciseInput = {
	id: 'local-ex',
	name: 'Cellar Press',
	region: 'chest',
	category: 'machine',
	loadingType: 'compound'
};
const session = (id: string, exerciseId = 'back-squat', startMs = 1000): StrengthSessionInput => ({
	id,
	startMs,
	durationMin: 30,
	rpe: 7,
	notes: null,
	sets: [
		{ exerciseId, reps: 5, weightKg: 100, rpe: null, type: 'working' },
		{ exerciseId: 'bench-press', reps: 8, weightKg: 60, rpe: null, type: 'working' }
	]
});
const entry = (id: string, op: OutboxOp, error: string | null = null): OutboxEntry => ({
	id,
	op,
	queuedAtMs: 0,
	error
});

describe('flushing the outbox', () => {
	it('sends everything in order and empties the queue', async () => {
		const seen: string[] = [];
		const result = await flushOutbox(
			[
				entry('1', { kind: 'exercise', exercise }),
				entry('2', { kind: 'session', session: session('a', 'local-ex') }),
				entry('3', { kind: 'bar', exerciseId: 'back-squat', barKg: 15 })
			],
			async (op) => {
				seen.push(op.kind);
				return { outcome: 'done' };
			}
		);
		expect(seen).toEqual(['exercise', 'session', 'bar']);
		expect(result.delivered.map((op) => op.kind)).toEqual(['exercise', 'session', 'bar']);
		expect(result).toMatchObject({ entries: [], sent: 3, reachable: true, remaps: [] });
	});

	it('stops at the first entry it cannot deliver and keeps the rest in order', async () => {
		const answers: SendResult[] = [{ outcome: 'done' }, { outcome: 'unreachable' }];
		let calls = 0;
		const result = await flushOutbox(
			[
				entry('1', { kind: 'session', session: session('a') }),
				entry('2', { kind: 'session', session: session('b') }),
				entry('3', { kind: 'session', session: session('c') })
			],
			async () => answers[calls++]
		);
		expect(calls).toBe(2);
		expect(result.sent).toBe(1);
		expect(result.delivered).toEqual([{ kind: 'session', session: session('a') }]);
		expect(result.reachable).toBe(false);
		expect(result.entries.map((e) => e.id)).toEqual(['2', '3']);
	});

	it('keeps a refused entry with its reason and carries on past it', async () => {
		const result = await flushOutbox(
			[
				entry('1', { kind: 'session', session: session('a') }),
				entry('2', { kind: 'session', session: session('b') })
			],
			async (op) =>
				op.kind === 'session' && op.session.id === 'a'
					? { outcome: 'refused', message: 'Unknown exercise: x.' }
					: { outcome: 'done' }
		);
		expect(result.reachable).toBe(true);
		expect(result.sent).toBe(1);
		expect(result.entries).toEqual([
			entry('1', { kind: 'session', session: session('a') }, 'Unknown exercise: x.')
		]);
	});

	it('follows the server to the lift that already has the name', async () => {
		const sentSessions: StrengthSessionInput[] = [];
		const sentBars: string[] = [];
		const result = await flushOutbox(
			[
				entry('1', { kind: 'exercise', exercise }),
				entry('2', { kind: 'session', session: session('a', 'local-ex') }),
				entry('3', { kind: 'bar', exerciseId: 'local-ex', barKg: 10 })
			],
			async (op) => {
				if (op.kind === 'exercise') return { outcome: 'useInstead', existingId: 'server-ex' };
				if (op.kind === 'session') sentSessions.push(op.session);
				else sentBars.push(op.exerciseId);
				return { outcome: 'done' };
			}
		);
		expect(sentSessions[0].sets.map((s) => s.exerciseId)).toEqual(['server-ex', 'bench-press']);
		expect(sentBars).toEqual(['server-ex']);
		expect(result).toMatchObject({
			entries: [],
			sent: 3,
			reachable: true,
			remaps: [{ from: 'local-ex', to: 'server-ex' }]
		});
		// The lift the server already had is not this phone's to announce.
		expect(result.delivered.map((op) => op.kind)).toEqual(['session', 'bar']);
	});

	it('remembers a replaced id in the entries it could not send yet', async () => {
		const result = await flushOutbox(
			[
				entry('1', { kind: 'exercise', exercise }),
				entry('2', { kind: 'session', session: session('a', 'local-ex') })
			],
			async (op) =>
				op.kind === 'exercise'
					? { outcome: 'useInstead', existingId: 'server-ex' }
					: { outcome: 'unreachable' }
		);
		const left = result.entries[0].op;
		expect(left.kind === 'session' && left.session.sets[0].exerciseId).toBe('server-ex');
	});
});

describe('sending over HTTP', () => {
	const respond = (status: number, body: unknown) => async () =>
		new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
	const op: OutboxOp = { kind: 'session', session: session('a') };

	it('posts to the right place with the entry as JSON', async () => {
		const calls: [string, RequestInit][] = [];
		const fetcher = async (url: string, init: RequestInit) => {
			calls.push([url, init]);
			return new Response('{"ok":true}', { status: 200 });
		};
		await sendOverHttp({ kind: 'exercise', exercise }, fetcher);
		await sendOverHttp(op, fetcher);
		await sendOverHttp({ kind: 'bar', exerciseId: 'a b', barKg: null }, fetcher);
		expect(calls.map(([url, init]) => [init.method, url])).toEqual([
			['POST', '/api/exercises'],
			['POST', '/api/strength-sessions'],
			['PUT', '/api/exercise-bars/a%20b']
		]);
		expect(JSON.parse(calls[1][1].body as string)).toEqual(session('a'));
		expect(JSON.parse(calls[2][1].body as string)).toEqual({ barKg: null });
	});

	it('takes only the server’s own word as success', async () => {
		expect(await sendOverHttp(op, respond(201, { ok: true, status: 'created' }))).toEqual({ outcome: 'done' });
		expect(await sendOverHttp(op, respond(200, { ok: true, status: 'exists' }))).toEqual({ outcome: 'done' });
		// A captive portal or a proxy's page is not the server.
		expect(await sendOverHttp(op, respond(200, '<html>Sign in to Wi-Fi</html>'))).toEqual({ outcome: 'unreachable' });
		expect(await sendOverHttp(op, respond(200, { hello: 'world' }))).toEqual({ outcome: 'unreachable' });
		expect(await sendOverHttp(op, respond(502, '<html>Bad gateway</html>'))).toEqual({ outcome: 'unreachable' });
		expect(await sendOverHttp(op, respond(500, { ok: false, message: 'boom' }))).toEqual({ outcome: 'unreachable' });
		expect(
			await sendOverHttp(op, async () => {
				throw new TypeError('Load failed');
			})
		).toEqual({ outcome: 'unreachable' });
	});

	it('reports a refusal with the server’s sentence, and a taken name with the id to use', async () => {
		expect(await sendOverHttp(op, respond(422, { ok: false, message: 'Set 1: reps must be 0 to 999.' }))).toEqual({
			outcome: 'refused',
			message: 'Set 1: reps must be 0 to 999.'
		});
		expect(
			await sendOverHttp({ kind: 'exercise', exercise }, respond(409, { ok: false, message: 'Taken', existingId: 'x' }))
		).toEqual({ outcome: 'useInstead', existingId: 'x' });
		// A 409 on anything else is a plain refusal.
		expect(await sendOverHttp(op, respond(409, { ok: false, message: 'That session id is taken.' }))).toEqual({
			outcome: 'refused',
			message: 'That session id is taken.'
		});
	});
});

describe('what is waiting', () => {
	const entries = [
		entry('1', { kind: 'exercise', exercise }),
		entry('2', { kind: 'session', session: session('a') }),
		entry('3', { kind: 'session', session: session('b') }, 'refused'),
		entry('4', { kind: 'bar', exerciseId: 'back-squat', barKg: 15 })
	];

	it('counts workouts, not the housekeeping around them', () => {
		expect(outboxSummary(entries)).toEqual({ waiting: 1, refused: 1 });
		expect(outboxSummary([])).toEqual({ waiting: 0, refused: 0 });
	});

	it('is laid over the logger context so an unsent workout is still "last time"', () => {
		const context: LoggerContext = {
			units: 'metric',
			bodyweightKg: null,
			barKg: null,
			plateSetKg: null,
			exercises: [
				{ id: 'back-squat', name: 'Back Squat', region: 'quads', category: 'barbell', loadingType: 'compound', custom: false },
				{ id: 'pull-up', name: 'Pull-Up', region: 'lats', category: 'bodyweight', loadingType: 'compound', custom: false }
			],
			last: {
				'back-squat': { sessionId: 'old', startMs: 500, sets: [{ reps: 5, weightKg: 90, rpe: null, type: 'working' }] },
				'bench-press': { sessionId: 'newer', startMs: 5000, sets: [{ reps: 5, weightKg: 70, rpe: null, type: 'working' }] }
			},
			bestE1rmKg: { 'back-squat': 101, 'bench-press': 200 },
			exerciseBars: { 'bench-press': 20 },
			routines: []
		};
		const pending = pendingWork(
			[
				...entries,
				entry('5', {
					kind: 'session',
					session: {
						...session('c', 'pull-up', 2000),
						sets: [{ exerciseId: 'pull-up', reps: 5, weightKg: 20, rpe: null, type: 'working' }]
					}
				}),
				entry('6', { kind: 'bar', exerciseId: 'bench-press', barKg: null })
			].map((e) => e.op)
		);
		const merged = withPending(context, pending);

		// The lift added in the gym is pickable.
		expect(merged.exercises.at(-1)).toEqual({ ...exercise, custom: true });
		// The queued squat session is newer than the server's, so it is "last time"…
		expect(merged.last['back-squat']).toEqual({
			sessionId: 'a',
			startMs: 1000,
			sets: [{ reps: 5, weightKg: 100, rpe: null, type: 'working' }]
		});
		// …and the server's bench session is newer than the queued one, so it stays.
		expect(merged.last['bench-press'].sessionId).toBe('newer');
		// A heavier set raises the ceiling; a lighter one does not lower it.
		expect(merged.bestE1rmKg['back-squat']).toBeCloseTo(112.5, 1);
		expect(merged.bestE1rmKg['bench-press']).toBe(200);
		// A bodyweight lift gets a "last time" but no e1RM.
		expect(merged.last['pull-up'].sessionId).toBe('c');
		expect(merged.bestE1rmKg['pull-up']).toBeUndefined();
		// Bars follow the queue in order: set, then cleared.
		expect(merged.exerciseBars).toEqual({ 'back-squat': 15 });

		// The original is untouched, and an empty queue changes nothing.
		expect(context.last['back-squat'].sessionId).toBe('old');
		expect(withPending(context, pendingWork([]))).toBe(context);
	});
});
