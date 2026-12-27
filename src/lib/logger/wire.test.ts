import { describe, expect, it } from 'vitest';
import {
	LIMITS,
	foldExerciseName,
	isId,
	parseBar,
	parseExercise,
	parseStrengthSession
} from './wire.ts';

const NOW = Date.UTC(2026, 10, 26, 16, 0, 0);

const session = (over: Record<string, unknown> = {}) => ({
	id: '0b5c2f6e-9d1a-4c3b-8e7f-1a2b3c4d5e6f',
	startMs: NOW - 3_600_000,
	durationMin: 45,
	rpe: 8,
	notes: null,
	sets: [{ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' }],
	...over
});
const set = (over: Record<string, unknown> = {}) => ({
	exerciseId: 'back-squat',
	reps: 5,
	weightKg: 100,
	rpe: null,
	type: 'working',
	...over
});
const refusal = (raw: unknown) => {
	const parsed = parseStrengthSession(raw, NOW);
	return parsed.ok ? null : parsed.error;
};

describe('a session as received', () => {
	it('is taken as sent when it is sound', () => {
		const parsed = parseStrengthSession(session(), NOW);
		expect(parsed).toEqual({ ok: true, value: { ...session(), durationSource: 'clock' } });
	});

	it('says whether the length was typed, and reads silence as the clock', () => {
		const typed = parseStrengthSession(session({ durationSource: 'athlete' }), NOW);
		expect(typed.ok && typed.value.durationSource).toBe('athlete');
		const silent = parseStrengthSession(session(), NOW);
		expect(silent.ok && silent.value.durationSource).toBe('clock');
		// The watch's time and the estimate are the server's to assign, never the phone's.
		expect(refusal(session({ durationSource: 'watch' }))).toBe('Unknown duration source.');
	});

	it('keeps whole seconds, trims notes, and reads blank notes as none', () => {
		const parsed = parseStrengthSession(session({ startMs: NOW - 1234, notes: '  heavy day \n' }), NOW);
		expect(parsed.ok && parsed.value.startMs).toBe(Math.floor((NOW - 1234) / 1000) * 1000);
		expect(parsed.ok && parsed.value.notes).toBe('heavy day');

		const blank = parseStrengthSession(session({ notes: '   ' }), NOW);
		expect(blank.ok && blank.value.notes).toBeNull();
		const missing = parseStrengthSession({ ...session(), notes: undefined }, NOW);
		expect(missing.ok && missing.value.notes).toBeNull();
	});

	it('carries nothing through that it did not check', () => {
		const parsed = parseStrengthSession(
			{ ...session(), srpe: 9999, userId: 'someone-else', sets: [{ ...set(), id: 'x', tempo: '3010' }] },
			NOW
		);
		expect(parsed.ok && Object.keys(parsed.value).sort()).toEqual(
			['durationMin', 'durationSource', 'id', 'notes', 'rpe', 'sets', 'startMs'].sort()
		);
		expect(parsed.ok && Object.keys(parsed.value.sets[0]).sort()).toEqual(
			['exerciseId', 'reps', 'rpe', 'type', 'weightKg'].sort()
		);
	});

	it('refuses a start time that has not happened, beyond clock skew', () => {
		expect(refusal(session({ startMs: NOW + LIMITS.futureSlackMs }))).toBeNull();
		expect(refusal(session({ startMs: NOW + LIMITS.futureSlackMs + 1000 }))).toBe(
			'The start time is in the future.'
		);
		expect(refusal(session({ startMs: 0 }))).toMatch(/start time/);
		expect(refusal(session({ startMs: 'yesterday' }))).toMatch(/start time/);
		expect(refusal(session({ startMs: Number.NaN }))).toMatch(/start time/);
	});

	it('refuses a header outside what the logger can produce', () => {
		expect(refusal(session({ durationMin: 0 }))).toMatch(/Duration/);
		expect(refusal(session({ durationMin: 12.5 }))).toMatch(/Duration/);
		expect(refusal(session({ durationMin: LIMITS.maxDurationMin + 1 }))).toMatch(/Duration/);
		expect(refusal(session({ durationMin: LIMITS.maxDurationMin }))).toBeNull();
		expect(refusal(session({ rpe: 0 }))).toMatch(/RPE/);
		expect(refusal(session({ rpe: 11 }))).toMatch(/RPE/);
		expect(refusal(session({ rpe: '8' }))).toMatch(/RPE/);
		expect(refusal(session({ notes: 42 }))).toMatch(/Notes/);
		expect(refusal(session({ notes: 'x'.repeat(LIMITS.maxNotes + 1) }))).toMatch(/Notes/);
		expect(refusal(session({ id: '' }))).toMatch(/id/);
		expect(refusal(session({ id: '../../etc/passwd' }))).toMatch(/id/);
	});

	it('refuses a session with no sets, or too many', () => {
		expect(refusal(session({ sets: [] }))).toMatch(/at least one set/);
		expect(refusal(session({ sets: 'none' }))).toMatch(/at least one set/);
		expect(refusal(session({ sets: Array.from({ length: LIMITS.maxSets + 1 }, () => set()) }))).toMatch(/at most/);
	});

	it('says which set is wrong, counting from one', () => {
		const withBad = (bad: unknown) => refusal(session({ sets: [set(), bad] }));
		expect(withBad(set({ reps: -1 }))).toBe(`Set 2: reps must be 0 to ${LIMITS.maxReps}.`);
		expect(withBad(set({ reps: 2.5 }))).toMatch(/^Set 2: reps/);
		expect(withBad(set({ reps: LIMITS.maxReps + 1 }))).toMatch(/^Set 2: reps/);
		expect(withBad(set({ weightKg: -1 }))).toMatch(/^Set 2: weight/);
		expect(withBad(set({ weightKg: Number.POSITIVE_INFINITY }))).toMatch(/^Set 2: weight/);
		expect(withBad(set({ weightKg: '100' }))).toMatch(/^Set 2: weight/);
		expect(withBad(set({ rpe: 0 }))).toMatch(/^Set 2: RPE/);
		expect(withBad(set({ rpe: 7.5 }))).toMatch(/^Set 2: RPE/);
		expect(withBad(set({ type: 'superset' }))).toMatch(/^Set 2: unknown set type/);
		expect(withBad(set({ exerciseId: '' }))).toBe('Set 2 has no exercise.');
		expect(withBad('a set')).toBe('Set 2 is not an object.');
		// An imported set can hold zero reps, and bodyweight is zero kilograms.
		expect(withBad(set({ reps: 0, weightKg: 0, type: 'amrap', rpe: 10 }))).toBeNull();
	});

	it('never throws on something that is not a session', () => {
		for (const junk of [null, undefined, 'x', 3, [], [session()]]) {
			expect(refusal(junk)).toBe('The session is not an object.');
		}
	});
});

describe('a custom exercise as received', () => {
	const exercise = (over: Record<string, unknown> = {}) => ({
		id: 'ex-1',
		name: 'Cellar Press',
		region: 'chest',
		category: 'machine',
		loadingType: 'compound',
		...over
	});

	it('is taken with its name tidied', () => {
		expect(parseExercise(exercise({ name: '  Cellar   Press ' }))).toEqual({ ok: true, value: exercise() });
	});

	it('refuses a blank name, an unknown region, equipment or movement', () => {
		const error = (raw: unknown) => {
			const parsed = parseExercise(raw);
			return parsed.ok ? null : parsed.error;
		};
		expect(error(exercise({ name: '   ' }))).toBe('Give the exercise a name.');
		expect(error(exercise({ name: 7 }))).toBe('Give the exercise a name.');
		expect(error(exercise({ name: 'x'.repeat(LIMITS.maxName + 1) }))).toMatch(/at most/);
		expect(error(exercise({ region: 'legs' }))).toBe('Say where the fatigue lands.');
		expect(error(exercise({ category: 'sandbag' }))).toBe('Unknown equipment.');
		expect(error(exercise({ loadingType: 'plyometric' }))).toBe('Unknown movement type.');
		expect(error(exercise({ id: 'has spaces' }))).toMatch(/id/);
		expect(error(null)).toBe('The exercise is not an object.');
	});
});

describe('a bar as received', () => {
	it('is a weight in kilograms, or null to clear it', () => {
		expect(parseBar({ barKg: 15 })).toEqual({ ok: true, value: { barKg: 15 } });
		expect(parseBar({ barKg: null })).toEqual({ ok: true, value: { barKg: null } });
		expect(parseBar({})).toEqual({ ok: true, value: { barKg: null } });
		for (const bad of [0, -5, 101, Number.NaN, '20']) expect(parseBar({ barKg: bad }).ok).toBe(false);
		expect(parseBar('20').ok).toBe(false);
	});
});

describe('names and ids', () => {
	it('folds a name so case and spacing do not make a second lift', () => {
		expect(foldExerciseName('  Zercher   Squat ')).toBe('zercher squat');
		expect(foldExerciseName('ZERCHER SQUAT')).toBe(foldExerciseName('zercher squat'));
	});

	it('accepts the ids the phone and the library use, and nothing with a path in it', () => {
		for (const good of ['back-squat', '0b5c2f6e-9d1a-4c3b-8e7f-1a2b3c4d5e6f', 'a_b', 'A1']) expect(isId(good)).toBe(true);
		for (const bad of ['', 'a/b', 'a b', '..', 'x'.repeat(65), 7, null]) expect(isId(bad)).toBe(false);
	});
});
