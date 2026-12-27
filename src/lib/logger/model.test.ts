import { describe, expect, it } from 'vitest';
import { exerciseLibrary } from '../core/data/exercise-library.ts';
import { KG_PER_LB } from '../core/strength/plate-math.ts';
import type { LiftEntry } from '../core/strength/lift-history.ts';
import type { LoggerContext, LoggerExercise } from './context.ts';
import {
	addSet,
	agoLabel,
	barAndPlates,
	blockRpe,
	blockStats,
	canSave,
	draftFromSession,
	draftTitle,
	durationDoubt,
	exerciseOption,
	exerciseOptions,
	fmtWeight,
	formatWhen,
	newBlock,
	newDraft,
	parseReps,
	parseWeight,
	readClock,
	removeSet,
	reviveDraft,
	saveLabel,
	setBlockRpe,
	setLabels,
	shortDuration,
	stopwatch,
	syncClock,
	syncRpe,
	toDisplay,
	toKg,
	toSessionInput,
	touch,
	volumeLabel,
	weightText,
	type ExerciseOption,
	type LoggerDraft
} from './model.ts';

const MIN = 60_000;
const T0 = new Date(2026, 10, 20, 17, 0, 0).getTime();

const lib = (id: string): LoggerExercise => {
	const e = exerciseLibrary.find((x) => x.id === id)!;
	return {
		id: e.id,
		name: e.name,
		region: e.region,
		category: e.category,
		loadingType: e.loadingType,
		custom: false
	};
};
const option = (id: string, last?: LiftEntry): ExerciseOption => exerciseOption(lib(id), last);

const keys = () => {
	let n = 0;
	return () => `k${++n}`;
};

const squat = option('back-squat');
const pullUp = option('pull-up');

const lastSquat: LiftEntry = {
	sessionId: 's-prev',
	startMs: T0 - 3 * 86_400_000,
	sets: [
		{ reps: 5, weightKg: 60, rpe: null, type: 'warmup' },
		{ reps: 5, weightKg: 100, rpe: 8, type: 'working' },
		{ reps: 4, weightKg: 102.5, rpe: 9, type: 'working' }
	]
};

function draftWith(...blocks: LoggerDraft['blocks']): LoggerDraft {
	return { ...newDraft({ sessionId: 'sid', units: 'metric', nowMs: T0 }), blocks };
}

describe('a new block', () => {
	it('opens with one row at the bar when the lift has never been trained', () => {
		const block = newBlock({ exercise: squat, last: undefined, units: 'metric', key: keys() });
		expect(block.prefilledFromMs).toBeNull();
		expect(block.sets).toMatchObject([
			{ reps: 5, weight: 20, type: 'working', rpe: null, done: false, last: null }
		]);
		expect(newBlock({ exercise: squat, last: undefined, units: 'imperial', key: keys() }).sets[0].weight).toBe(45);
		expect(newBlock({ exercise: pullUp, last: undefined, units: 'metric', key: keys() }).sets[0].weight).toBe(0);
	});

	it('is prefilled from last time, warm-ups and types included, with no RPE carried over', () => {
		const block = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key: keys() });
		expect(block.prefilledFromMs).toBe(lastSquat.startMs);
		expect(block.sets.map((s) => [s.reps, s.weight, s.type, s.rpe, s.last])).toEqual([
			[5, 60, 'warmup', null, { reps: 5, weight: 60 }],
			[5, 100, 'working', null, { reps: 5, weight: 100 }],
			[4, 102.5, 'working', null, { reps: 4, weight: 102.5 }]
		]);
	});

	it('shows last time in the display unit, rounded to a tenth', () => {
		const lb: LiftEntry = {
			...lastSquat,
			sets: [{ reps: 5, weightKg: 185 * KG_PER_LB, rpe: null, type: 'working' }]
		};
		const block = newBlock({ exercise: squat, last: lb, units: 'imperial', key: keys() });
		expect(block.sets[0].weight).toBe(185);
		expect(block.sets[0].last).toEqual({ reps: 5, weight: 185 });
	});

	it('takes its row count and reps from a routine, and its weight from history', () => {
		const block = newBlock({
			exercise: squat,
			last: lastSquat,
			units: 'metric',
			key: keys(),
			targetSets: 5,
			targetReps: 8
		});
		expect(block.sets.map((s) => [s.reps, s.weight, s.type])).toEqual([
			[8, 60, 'warmup'],
			[8, 100, 'working'],
			[8, 102.5, 'working'],
			// Past the end of history the last set is repeated…
			[8, 102.5, 'working'],
			[8, 102.5, 'working']
		]);
		// …but only a set that really happened has something to go back to.
		expect(block.sets.map((s) => s.last)).toEqual([
			{ reps: 5, weight: 60 },
			{ reps: 5, weight: 100 },
			{ reps: 4, weight: 102.5 },
			null,
			null
		]);

		const fresh = newBlock({ exercise: squat, last: undefined, units: 'metric', key: keys(), targetSets: 3 });
		expect(fresh.sets.map((s) => [s.reps, s.weight])).toEqual([
			[5, 20],
			[5, 20],
			[5, 20]
		]);
	});

	it('gives every row and the block their own key', () => {
		const block = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key: keys() });
		expect(new Set([block.key, ...block.sets.map((s) => s.key)]).size).toBe(4);
	});
});

describe('adding and removing sets', () => {
	it('copies the last row as a plain working set with nothing to go back to', () => {
		const key = keys();
		const block = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key });
		block.sets[2].type = 'drop';
		block.sets[2].rpe = 9;
		addSet(block, squat, 'metric', key);
		expect(block.sets.at(-1)).toMatchObject({
			reps: 4,
			weight: 102.5,
			type: 'working',
			rpe: null,
			done: false,
			last: null
		});
	});

	it('removes a block with its last set', () => {
		const key = keys();
		const a = newBlock({ exercise: squat, last: undefined, units: 'metric', key });
		const b = newBlock({ exercise: pullUp, last: undefined, units: 'metric', key });
		addSet(a, squat, 'metric', key);
		const draft = draftWith(a, b);

		removeSet(draft, a.key, a.sets[0].key);
		expect(draft.blocks).toHaveLength(2);
		expect(draft.blocks[0].sets).toHaveLength(1);

		removeSet(draft, a.key, draft.blocks[0].sets[0].key);
		expect(draft.blocks.map((x) => x.exerciseId)).toEqual(['pull-up']);
	});
});

describe('set numbering', () => {
	it('numbers only plain sets, so a warm-up or a drop does not use one up', () => {
		const block = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key: keys(), targetSets: 6 });
		const types = ['warmup', 'working', 'drop', 'working', 'failure', 'amrap'] as const;
		block.sets.forEach((s, i) => (s.type = types[i]));
		expect(setLabels(block)).toEqual(['W', '1', 'D', '2', 'F', 'A']);
	});
});

describe('per-lift effort', () => {
	it('is the RPE every non-warm-up set shares, or nothing', () => {
		const block = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key: keys() });
		expect(blockRpe(block)).toBeNull();

		setBlockRpe(block, 8);
		expect(block.sets.map((s) => s.rpe)).toEqual([null, 8, 8]);
		expect(blockRpe(block)).toBe(8);

		block.sets[2].rpe = 9;
		expect(blockRpe(block)).toBeNull();

		// A set added after rating has no RPE, so the chip goes back to unset.
		setBlockRpe(block, 8);
		addSet(block, squat, 'metric', keys());
		expect(blockRpe(block)).toBeNull();

		setBlockRpe(block, null);
		expect(block.sets.every((s) => s.rpe === null)).toBe(true);
	});
});

describe('typed numbers', () => {
	it('accepts reps above zero, capped, and ignores everything else', () => {
		expect(parseReps('8')).toBe(8);
		expect(parseReps(' 12 ')).toBe(12);
		expect(parseReps('5000')).toBe(999);
		for (const bad of ['', '0', '-3', '2.5', 'abc']) expect(parseReps(bad)).toBeNull();
	});

	it('accepts a weight with a comma or a dot, capped; an empty field is bodyweight alone', () => {
		expect(parseWeight('102.5', false)).toBe(102.5);
		expect(parseWeight('102,5', false)).toBe(102.5);
		expect(parseWeight('.5', false)).toBe(0.5);
		expect(parseWeight('0', false)).toBe(0);
		expect(parseWeight('99999', false)).toBe(9999);
		expect(parseWeight('', false)).toBeNull();
		expect(parseWeight('', true)).toBe(0);
		for (const bad of ['abc', '-5', '1.2.3', '1e3']) expect(parseWeight(bad, false)).toBeNull();
	});
});

describe('units', () => {
	it('round-trips a pound weight through kilograms', () => {
		for (const lb of [45, 135, 185, 222.5, 405]) {
			expect(toDisplay(toKg(lb, 'imperial'), 'imperial')).toBe(lb);
		}
		expect(toKg(100, 'metric')).toBe(100);
		expect(toDisplay(83.9146, 'imperial')).toBe(185);
	});

	it('formats a weight without a trailing .0', () => {
		expect(fmtWeight(100)).toBe('100');
		expect(fmtWeight(102.5)).toBe('102.5');
		expect(weightText(0, true)).toBe('');
		expect(weightText(0, false)).toBe('0');
		expect(weightText(10, true)).toBe('10');
	});

	it('reads the bar and plates in the display unit, with the standard kit as default', () => {
		const base = { units: 'metric', barKg: null, plateSetKg: null, exerciseBars: {} } as const;
		expect(barAndPlates(base, 'back-squat')).toEqual({ bar: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25] });
		expect(barAndPlates({ ...base, units: 'imperial' }, 'back-squat')).toEqual({
			bar: 45,
			plates: [45, 35, 25, 10, 5, 2.5]
		});

		// Stored kilograms come back as the pounds they were typed as.
		const stored = {
			units: 'imperial',
			barKg: 20.41165665,
			plateSetKg: '20.41165665,15.875732950000002,11.33980925,4.535923700000001,2.2679618500000003,1.1339809250000001',
			exerciseBars: { 'bench-press': 15 * KG_PER_LB }
		} as const;
		expect(barAndPlates(stored, 'back-squat')).toEqual({ bar: 45, plates: [45, 35, 25, 10, 5, 2.5] });
		// A per-exercise bar replaces the bar and keeps the plates.
		expect(barAndPlates(stored, 'bench-press')).toEqual({ bar: 15, plates: [45, 35, 25, 10, 5, 2.5] });
	});
});

describe('what the header and footers read', () => {
	const options = new Map([
		['back-squat', squat],
		['pull-up', pullUp]
	]);

	it('totals volume without warm-ups, and says nothing before there is anything to weigh', () => {
		const key = keys();
		const block = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key });
		const draft = draftWith(block);
		// 100 x 5 + 102.5 x 4; the 60 kg warm-up counts toward neither number.
		expect(volumeLabel(draft, options, null)).toBe('Volume 910 kg · 2 sets');

		block.sets.forEach((s) => (s.type = 'warmup'));
		expect(volumeLabel(draft, options, null)).toBeNull();
		expect(volumeLabel(draftWith(), options, null)).toBeNull();
	});

	it('counts a bodyweight set at the athlete’s own mass plus what was added', () => {
		const block = newBlock({ exercise: pullUp, last: undefined, units: 'metric', key: keys() });
		block.sets[0].reps = 10;
		block.sets[0].weight = 10;
		expect(volumeLabel(draftWith(block), options, 80)).toBe('Volume 900 kg · 1 set');
	});

	it('shows volume and estimated 1RM against last session', () => {
		const block = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key: keys() });
		block.sets[1].weight = 105;
		const stats = blockStats({ block, exercise: squat, last: lastSquat, units: 'metric', bodyweightKg: null });
		expect(stats).toEqual([
			{ label: 'Volume', value: '935 kg', delta: '25 kg', up: true },
			{ label: 'Est. 1RM', value: '118.1 kg', delta: '5.6', up: true }
		]);
	});

	it('shows no delta without a last session, or for a change inside the rounding', () => {
		const block = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key: keys() });
		expect(
			blockStats({ block, exercise: squat, last: undefined, units: 'metric', bodyweightKg: null }).map((s) => s.delta)
		).toEqual([null, null]);
		expect(
			blockStats({ block, exercise: squat, last: lastSquat, units: 'metric', bodyweightKg: null }).map((s) => s.delta)
		).toEqual([null, null]);
	});

	it('gives a bodyweight lift no estimated 1RM, and an empty loaded lift nothing at all', () => {
		const pull = newBlock({ exercise: pullUp, last: undefined, units: 'metric', key: keys() });
		expect(
			blockStats({ block: pull, exercise: pullUp, last: undefined, units: 'metric', bodyweightKg: 80 }).map((s) => s.label)
		).toEqual(['Volume']);

		const empty = newBlock({ exercise: squat, last: undefined, units: 'metric', key: keys() });
		empty.sets[0].weight = 0;
		expect(blockStats({ block: empty, exercise: squat, last: undefined, units: 'metric', bodyweightKg: null })).toEqual([]);
	});

	it('titles the minimised session by its first lift', () => {
		const key = keys();
		const a = newBlock({ exercise: squat, last: undefined, units: 'metric', key });
		const b = newBlock({ exercise: pullUp, last: undefined, units: 'metric', key });
		expect(draftTitle(draftWith(a), options)).toBe('Back Squat');
		expect(draftTitle(draftWith(a, b, b), options)).toBe('Back Squat +2');
		expect(draftTitle(draftWith(), options)).toBe('Strength session');
	});
});

describe('the session RPE guess', () => {
	it('follows the sets until the athlete sets it, and then never moves', () => {
		const block = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key: keys() });
		const draft = draftWith(block);

		syncRpe(draft, {});
		expect([draft.rpe, draft.rpeSource]).toEqual([7, 'fallback']);

		syncRpe(draft, { 'back-squat': 115 });
		expect(draft.rpeSource).toBe('intensity');

		setBlockRpe(block, 9);
		syncRpe(draft, { 'back-squat': 115 });
		expect([draft.rpe, draft.rpeSource]).toEqual([9, 'taggedSets']);

		draft.rpe = 4;
		draft.rpeSource = 'athlete';
		syncRpe(draft, { 'back-squat': 115 });
		expect([draft.rpe, draft.rpeSource]).toEqual([4, 'athlete']);
	});

	it('judges an imperial session in kilograms', () => {
		const block = newBlock({ exercise: squat, last: undefined, units: 'imperial', key: keys() });
		block.sets[0].weight = 225;
		block.sets[0].reps = 1;
		const draft = { ...newDraft({ sessionId: 'sid', units: 'imperial', nowMs: T0 }), blocks: [block] } as LoggerDraft;
		// 225 lb is 102.06 kg: a single at the athlete's best is a 10.
		syncRpe(draft, { 'back-squat': 225 * KG_PER_LB });
		expect([draft.rpe, draft.rpeSource]).toEqual([10, 'intensity']);
	});
});

describe('the clock', () => {
	const fresh = () => newDraft({ sessionId: 'sid', units: 'metric', nowMs: T0 });

	it('counts whole minutes from the start, never less than one', () => {
		const draft = fresh();
		expect(readClock(draft, T0 + 20_000)).toMatchObject({ minutes: 1, seconds: 20, stopped: false });
		touch(draft, T0 + 12 * MIN);
		expect(readClock(draft, T0 + 12 * MIN + 30_000)).toMatchObject({ minutes: 12, seconds: 750, stopped: false });
	});

	it('stops at the last thing logged once nothing has been logged for half an hour', () => {
		const draft = fresh();
		touch(draft, T0 + 12 * MIN);

		// Still inside the limit: a long rest is training time.
		expect(readClock(draft, T0 + 42 * MIN)).toMatchObject({ minutes: 42, stopped: false });
		// Past it: the session ended at the last set, however long ago that was.
		for (const later of [43, 398, 24 * 60]) {
			expect(readClock(draft, T0 + later * MIN)).toMatchObject({
				minutes: 12,
				stopped: true,
				endMs: T0 + 12 * MIN
			});
		}
	});

	it('leaves a long gap out for good when logging resumes after it', () => {
		const draft = fresh();
		touch(draft, T0 + 10 * MIN);
		// Five hours later, another set.
		touch(draft, T0 + 310 * MIN);
		expect(draft.pausedMs).toBe(300 * MIN);
		expect(readClock(draft, T0 + 315 * MIN)).toMatchObject({ minutes: 15, stopped: false });

		// An ordinary rest takes nothing off.
		touch(draft, T0 + 320 * MIN);
		expect(draft.pausedMs).toBe(300 * MIN);
	});

	it('follows the clock only until the athlete sets a duration', () => {
		const draft = fresh();
		touch(draft, T0 + 25 * MIN);
		syncClock(draft, T0 + 25 * MIN);
		expect(draft.durationMin).toBe(25);

		draft.durationMin = 60;
		draft.durationIsOwn = true;
		syncClock(draft, T0 + 40 * MIN);
		expect(draft.durationMin).toBe(60);
	});

	it('caps at ten hours and survives a start set after the last activity', () => {
		const draft = fresh();
		for (let m = 20; m <= 700; m += 20) touch(draft, T0 + m * MIN);
		expect(readClock(draft, T0 + 700 * MIN).minutes).toBe(600);

		const backwards = fresh();
		backwards.startMs = T0 + 50 * MIN;
		expect(readClock(backwards, T0 + 10 * MIN).minutes).toBe(1);
	});
});

describe('saving', () => {
	const nine = (minutes: number, own = false) => {
		const key = keys();
		const block = newBlock({ exercise: squat, last: undefined, units: 'metric', key, targetSets: 9 });
		const draft = draftWith(block);
		draft.lastActivityMs = T0 + minutes * MIN;
		draft.durationMin = minutes;
		draft.durationIsOwn = own;
		return draft;
	};

	it('needs a set and a start that has happened', () => {
		const draft = draftWith();
		expect(canSave(draft, T0)).toBe(false);
		expect(saveLabel(draft, { nowMs: T0, editing: false })).toBe('Add a set to save');

		const one = draftWith(newBlock({ exercise: squat, last: undefined, units: 'metric', key: keys() }));
		expect(canSave(one, T0)).toBe(true);
		expect(saveLabel(one, { nowMs: T0, editing: false })).toBe('Save · 1 set');
		expect(saveLabel(one, { nowMs: T0, editing: true })).toBe('Save changes');
		expect(saveLabel(nine(30), { nowMs: T0, editing: false })).toBe('Save · 9 sets');

		one.startMs = T0 + MIN;
		expect(canSave(one, T0)).toBe(false);
		expect(saveLabel(one, { nowMs: T0, editing: false })).toBe('Fix the start time to save');
	});

	it('saves an ordinary session without asking', () => {
		expect(durationDoubt(nine(30), { nowMs: T0 + 30 * MIN, editing: false })).toBeNull();
	});

	it('asks when the sets cannot fit in the time, even if the athlete typed it', () => {
		// 9 sets x 5 reps at 1.5 s a rep is 68 s: two minutes at the least.
		for (const own of [false, true]) {
			expect(durationDoubt(nine(1, own), { nowMs: T0 + MIN, editing: false })).toMatchObject({
				reason: 'impossible',
				sets: 9,
				minutes: 1,
				proposed: 23
			});
		}
		expect(durationDoubt(nine(1, true), { nowMs: T0 + MIN, editing: true })?.reason).toBe('impossible');
	});

	it('asks when the clock plainly did not time the session', () => {
		// Nine sets suggest 23 minutes; under 12 on the clock was logged afterwards.
		expect(durationDoubt(nine(5), { nowMs: T0 + 5 * MIN, editing: false })).toMatchObject({
			reason: 'doubtful',
			proposed: 23
		});
		expect(durationDoubt(nine(12), { nowMs: T0 + 12 * MIN, editing: false })).toBeNull();
		// A duration the athlete set is a report, and an edit has no clock.
		expect(durationDoubt(nine(5, true), { nowMs: T0 + 5 * MIN, editing: false })).toBeNull();
		expect(durationDoubt(nine(5), { nowMs: T0 + 5 * MIN, editing: true })).toBeNull();
	});

	it('asks when the clock ran on after the training stopped, proposing the time that was trained', () => {
		// The forgotten workout: last set at 30 minutes, Finish pressed at 398.
		const forgotten = nine(30);
		syncClock(forgotten, T0 + 398 * MIN);
		expect(forgotten.durationMin).toBe(30);
		expect(durationDoubt(forgotten, { nowMs: T0 + 398 * MIN, editing: false })).toEqual({
			reason: 'idle',
			sets: 9,
			minutes: 30,
			proposed: 30,
			wallMinutes: 398
		});

		// A gap in the middle is asked about too, once.
		const gap = nine(30);
		touch(gap, T0 + 200 * MIN);
		syncClock(gap, T0 + 205 * MIN);
		expect(durationDoubt(gap, { nowMs: T0 + 205 * MIN, editing: false })).toMatchObject({
			reason: 'idle',
			minutes: 35,
			wallMinutes: 205
		});

		// Not when the athlete has already said how long it took.
		gap.durationIsOwn = true;
		expect(durationDoubt(gap, { nowMs: T0 + 205 * MIN, editing: false })).toBeNull();
	});

	it('sends sets in block order with weights in kilograms and blank notes as none', () => {
		const key = keys();
		const a = newBlock({ exercise: squat, last: undefined, units: 'imperial', key });
		a.sets[0].weight = 225;
		a.sets[0].rpe = 8;
		const b = newBlock({ exercise: pullUp, last: undefined, units: 'imperial', key });
		b.sets[0].type = 'warmup';
		const draft: LoggerDraft = {
			...newDraft({ sessionId: 'sid', units: 'imperial', nowMs: T0 }),
			blocks: [a, b],
			durationMin: 42,
			rpe: 8,
			notes: '   '
		};
		expect(toSessionInput(draft)).toEqual({
			id: 'sid',
			startMs: T0,
			durationMin: 42,
			durationSource: 'clock',
			rpe: 8,
			notes: null,
			sets: [
				{ exerciseId: 'back-squat', reps: 5, weightKg: 225 * KG_PER_LB, rpe: 8, type: 'working' },
				{ exerciseId: 'pull-up', reps: 5, weightKg: 0, rpe: null, type: 'warmup' }
			]
		});
		draft.notes = '  felt heavy ';
		expect(toSessionInput(draft).notes).toBe('felt heavy');
		// A length the athlete typed says so, so nothing later replaces it.
		draft.durationIsOwn = true;
		expect(toSessionInput(draft).durationSource).toBe('athlete');
	});
});

describe('editing a saved session', () => {
	it('groups sets by exercise in first-appearance order and keeps the record’s numbers', () => {
		const draft = draftFromSession({
			session: {
				id: 'saved',
				startMs: T0,
				durationMin: 398,
				rpe: 7,
				notes: 'note',
				sets: [
					{ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: 8, type: 'working' },
					{ exerciseId: 'pull-up', reps: 8, weightKg: 0, rpe: null, type: 'working' },
					{ exerciseId: 'back-squat', reps: 3, weightKg: 110, rpe: null, type: 'drop' }
				]
			},
			units: 'metric',
			nowMs: T0 + 86_400_000,
			key: keys()
		});
		expect(draft.blocks.map((b) => [b.exerciseId, b.sets.map((s) => [s.reps, s.weight, s.type, s.rpe])])).toEqual([
			['back-squat', [[5, 100, 'working', 8], [3, 110, 'drop', null]]],
			['pull-up', [[8, 0, 'working', null]]]
		]);
		expect(draft).toMatchObject({
			sessionId: 'saved',
			durationMin: 398,
			durationIsOwn: true,
			rpe: 7,
			rpeSource: 'athlete',
			notes: 'note'
		});
		// Neither the clock nor the estimator moves a record.
		syncClock(draft, T0 + 2 * 86_400_000);
		syncRpe(draft, {});
		expect([draft.durationMin, draft.rpe]).toEqual([398, 7]);
	});
});

describe('bringing a stored draft back', () => {
	const options = new Map([
		['back-squat', squat],
		['pull-up', pullUp]
	]);
	const stored = () => {
		const key = keys();
		const a = newBlock({ exercise: squat, last: lastSquat, units: 'metric', key });
		a.sets[1].done = true;
		const b = newBlock({ exercise: option('bench-press'), last: undefined, units: 'metric', key });
		const draft = draftWith(a, b);
		draft.rpe = 9;
		draft.rpeSource = 'athlete';
		draft.durationIsOwn = true;
		draft.durationMin = 50;
		draft.lastActivityMs = T0 + 40 * MIN;
		return JSON.parse(JSON.stringify(draft)) as unknown;
	};

	it('keeps ticks, the athlete’s own numbers and where the clock was', () => {
		const draft = reviveDraft(stored(), options, 'metric')!;
		expect(draft.blocks[0].sets[1].done).toBe(true);
		expect(draft).toMatchObject({
			rpe: 9,
			rpeSource: 'athlete',
			durationIsOwn: true,
			durationMin: 50,
			lastActivityMs: T0 + 40 * MIN
		});
	});

	it('drops a block whose exercise is gone, and gives up when none is left', () => {
		expect(reviveDraft(stored(), options, 'metric')!.blocks.map((b) => b.exerciseId)).toEqual(['back-squat']);
		expect(reviveDraft(stored(), new Map(), 'metric')).toBeNull();
	});

	it('converts weights when the athlete’s units changed in the meantime', () => {
		const draft = reviveDraft(stored(), options, 'imperial')!;
		expect(draft.units).toBe('imperial');
		expect(draft.blocks[0].sets.map((s) => s.weight)).toEqual([132.3, 220.5, 226]);
		expect(draft.blocks[0].sets[0].last).toEqual({ reps: 5, weight: 132.3 });
	});

	it('never throws on something that is not a draft', () => {
		for (const junk of [null, 'x', 3, {}, { v: 2 }, { v: 1, sessionId: 's', blocks: 'no' }]) {
			expect(reviveDraft(junk, options, 'metric')).toBeNull();
		}
	});
});

describe('words', () => {
	const now = new Date(2026, 10, 26, 9, 0).getTime();

	it('says when a session started', () => {
		expect(formatWhen(new Date(2026, 10, 26, 13, 7).getTime(), now)).toBe('Today 1:07 PM');
		expect(formatWhen(new Date(2026, 10, 25, 18, 40).getTime(), now)).toBe('Yesterday 6:40 PM');
		expect(formatWhen(new Date(2026, 7, 27, 0, 5).getTime(), now)).toBe('Aug 27, 12:05 AM');
		expect(formatWhen(new Date(2025, 7, 27, 12, 0).getTime(), now)).toBe('Aug 27 2025, 12:00 PM');
	});

	it('says how long ago a lift was last trained', () => {
		const at = (daysAgo: number) => new Date(2026, 10, 26 - daysAgo, 23, 30).getTime();
		expect(agoLabel(at(0), now)).toBe('today');
		expect(agoLabel(at(1), now)).toBe('yesterday');
		expect(agoLabel(at(4), now)).toBe('4 days ago');
		expect(agoLabel(at(6), now)).toBe('6 days ago');
		expect(agoLabel(at(7), now)).toBe('Nov 19');
		expect(agoLabel(now + 86_400_000, now)).toBe('today');
	});

	it('formats the stopwatch and a short duration', () => {
		expect(stopwatch(0)).toBe('0:00');
		expect(stopwatch(754)).toBe('12:34');
		expect(stopwatch(4354)).toBe('1:12:34');
		expect(stopwatch(-5)).toBe('0:00');
		expect(shortDuration(0)).toBe('1 min');
		expect(shortDuration(59)).toBe('59 min');
		expect(shortDuration(120)).toBe('2h');
		expect(shortDuration(125)).toBe('2h 5m');
	});
});

describe('exercise options', () => {
	it('carries what the library knows about a lift, and when it was last used', () => {
		const context = {
			exercises: [lib('back-squat'), lib('pull-up'), lib('assisted-pull-up')],
			last: { 'back-squat': lastSquat }
		} as unknown as LoggerContext;
		const options = exerciseOptions(context);
		expect(options.get('back-squat')).toMatchObject({
			isBarbell: true,
			isBodyweight: false,
			lastUsedMs: lastSquat.startMs,
			bodyweightFraction: 1,
			assistedFraction: null
		});
		expect(options.get('pull-up')).toMatchObject({ isBodyweight: true, lastUsedMs: null });
		expect(options.get('assisted-pull-up')!.assistedFraction).toBeGreaterThan(0);
	});
});
