// The ordinary-week floor: a week no bigger than an ordinary active one is not
// read as a strain, however far above the athlete's own recent usual it is.
// Not in the Flutter app, so there is no golden for it.

import { describe, expect, it } from 'vitest';
import { buildToday, ORDINARY_WEEK_SENTENCE } from '../today.ts';
import { derive, type AthleteLog, type CardioSessionRow } from '../pipeline.ts';
import { LoadConstants } from './constants.ts';
import { flooredAcwrZone, flooredFormZone, regionFatigue, systemicReadiness } from './load-math.ts';

const FLOOR = LoadConstants.ordinaryWeekLoad / 7;

describe('Form against an ordinary week', () => {
	it('is 600 a week: 150 minutes at RPE 4', () => {
		expect(LoadConstants.ordinaryWeekLoad).toBe(150 * 4);
	});

	it('reads a small week as neutral, not as deep fatigue, and says the floor did it', () => {
		// Fitness 39, fatigue 70.7: two days of treadmill after a quiet month.
		expect(flooredFormZone({ tsb: -31.7, ctl: 39, floorDaily: 0 })).toEqual({ zone: 'highRisk', floored: false });
		expect(flooredFormZone({ tsb: -31.7, ctl: 39, floorDaily: FLOOR })).toEqual({ zone: 'grey', floored: true });
	});

	it('never turns a strain into freshness: neutral is as far as it goes', () => {
		// Fatigue 45 against a floor of 86 would be "fresh" on its own.
		expect(flooredFormZone({ tsb: -25, ctl: 20, floorDaily: FLOOR }).zone).toBe('grey');
	});

	it('still reads a week above the floor for what it is', () => {
		// Fatigue 100: a sixth above an ordinary week. Productive, not deep.
		expect(flooredFormZone({ tsb: -60, ctl: 40, floorDaily: FLOOR })).toEqual({ zone: 'optimal', floored: true });
		// Fatigue 150: well above it. The athlete's own reading stands.
		expect(flooredFormZone({ tsb: -110, ctl: 40, floorDaily: FLOOR })).toEqual({ zone: 'highRisk', floored: false });
	});

	it('changes nothing for an athlete whose Fitness is at or above the floor', () => {
		expect(flooredFormZone({ tsb: -50, ctl: 120, floorDaily: FLOOR })).toEqual({ zone: 'highRisk', floored: false });
		expect(flooredFormZone({ tsb: -30, ctl: FLOOR, floorDaily: FLOOR })).toEqual({ zone: 'highRisk', floored: false });
	});

	it('leaves the bands that are not fatigue exactly as they were', () => {
		expect(flooredFormZone({ tsb: 0, ctl: 20, floorDaily: FLOOR })).toEqual({ zone: 'grey', floored: false });
		expect(flooredFormZone({ tsb: 4, ctl: 20, floorDaily: FLOOR })).toEqual({ zone: 'fresh', floored: false });
		expect(flooredFormZone({ tsb: 15, ctl: 20, floorDaily: FLOOR })).toEqual({ zone: 'transition', floored: false });
		expect(flooredFormZone({ tsb: 0, ctl: 0, floorDaily: FLOOR })).toEqual({ zone: 'grey', floored: false });
	});
});

describe('the ramp against an ordinary week', () => {
	it('reads a small week as steady, not as a spike', () => {
		// 442 in the last 7 days against 261 a week over the last 28.
		expect(flooredAcwrZone({ acwr: 1.69, acuteDaily: 63.1, floorDaily: 0 })).toEqual({ zone: 'highRisk', floored: false });
		expect(flooredAcwrZone({ acwr: 1.69, acuteDaily: 63.1, floorDaily: FLOOR })).toEqual({ zone: 'sweetSpot', floored: true });
		expect(flooredAcwrZone({ acwr: 1.4, acuteDaily: 60, floorDaily: FLOOR })).toEqual({ zone: 'sweetSpot', floored: true });
	});

	it('still reads a week above the floor for what it is', () => {
		// 840 in the week: 1.4 times an ordinary one.
		expect(flooredAcwrZone({ acwr: 1.69, acuteDaily: 120, floorDaily: FLOOR })).toEqual({ zone: 'caution', floored: true });
		// 1,400 in the week: the athlete's own ratio is the smaller, and stands.
		expect(flooredAcwrZone({ acwr: 1.69, acuteDaily: 200, floorDaily: FLOOR })).toEqual({ zone: 'highRisk', floored: false });
	});

	it('leaves a steady or easing ramp, and an unknown one, alone', () => {
		expect(flooredAcwrZone({ acwr: 1.1, acuteDaily: 10, floorDaily: FLOOR })).toEqual({ zone: 'sweetSpot', floored: false });
		expect(flooredAcwrZone({ acwr: 0.5, acuteDaily: 10, floorDaily: FLOOR })).toEqual({ zone: 'detraining', floored: false });
		expect(flooredAcwrZone({ acwr: null, acuteDaily: 10, floorDaily: FLOOR })).toEqual({ zone: 'unknown', floored: false });
	});
});

describe('the aerobic bar and readiness', () => {
	const reading = { tsb: -30, ctl: 16, trainedRecently: true, historyEstablished: true };

	it('holds the bar at light for a week under the region\'s share of an ordinary one', () => {
		expect(regionFatigue(reading)).toBe('high');
		expect(regionFatigue({ ...reading, floorDaily: 65.7 })).toBe('light');
		// Fatigue 46 against a floor of 40: above it, and read as more than usual.
		expect(regionFatigue({ ...reading, floorDaily: 40 })).toBe('medium');
	});

	it('still lets a poor check-in move it a rung, after the floor', () => {
		expect(regionFatigue({ ...reading, floorDaily: 65.7, wellnessScore: 0.2 })).toBe('medium');
	});

	it('takes settled bands in place of the raw ones', () => {
		const raw = { tsb: -31.7, ctl: 39, hasEnoughData: true, acwr: 1.69 };
		expect(systemicReadiness(raw)).toBe('strained');
		expect(systemicReadiness({ ...raw, zones: { form: 'grey', ramp: 'sweetSpot' } })).toBe('maintaining');
		expect(systemicReadiness({ ...raw, zones: { form: 'grey', ramp: 'highRisk' } })).toBe('strained');
	});
});

describe('through the whole pipeline', () => {
	const DAY = 86_400_000;
	const nowMs = Date.UTC(2026, 10, 26, 18);
	const run = (daysAgo: number, srpe: number): CardioSessionRow => ({ sport: 'run', startMs: nowMs - daysAgo * DAY - 6 * 3_600_000, srpe, modality: null });
	const logOf = (sessions: CardioSessionRow[]): AthleteLog => ({ timeZone: 'UTC', sessions, strengthSessions: [], sets: [], exercises: [], profile: null, latestWellness: null });
	// Ten weeks of three easy half-hours (about 210 a week), then the given last two days.
	const quietThen = (yesterday: number, dayBefore: number) => {
		const sessions: CardioSessionRow[] = [];
		for (let d = 75; d >= 4; d--) if (d % 7 === 1 || d % 7 === 3 || d % 7 === 5) sessions.push(run(d, 70));
		sessions.push(run(2, dayBefore), run(1, yesterday));
		return logOf(sessions);
	};
	const today = (log: AthleteLog, floor: boolean) => {
		const derived = derive(log, nowMs, { ordinaryWeekFloor: floor });
		return { derived, summary: buildToday({ derived, weekStartsOn: 1, cardio: [], lifts: [], readings: [], unloggedLifts: [] }) };
	};

	it('a week of two moderate sessions after a quiet stretch is not a strain', () => {
		const log = quietThen(160, 250);

		const before = today(log, false);
		expect(before.derived.regionFatigue.systemic).toBe('high');
		expect(before.summary.load).toMatchObject({ formBand: 'highRisk', ramp: 'highRisk', ordinary: false });
		expect(before.derived.systemicReadiness).toBe('strained');

		const after = today(log, true);
		expect(after.derived.regionFatigue.systemic).toBe('light');
		expect(after.derived.systemicFloored).toBe(true);
		// The floor is how the app runs unless told otherwise.
		expect(derive(log, nowMs).regionFatigue.systemic).toBe('light');
		expect(after.summary.systemic).toEqual({ band: 'light', sentence: ORDINARY_WEEK_SENTENCE });
		expect(after.summary.load).toMatchObject({ formBand: 'grey', ramp: 'sweetSpot', ordinary: true });
		expect(after.derived.systemicReadiness).not.toBe('strained');
		// The numbers themselves are untouched: only the reading of them changed.
		expect(after.summary.load!.form).toBe(before.summary.load!.form);
		expect(after.derived.loadSeries).toEqual(before.derived.loadSeries);
	});

	it('a week far above an ordinary one still reads as one, floor or no floor', () => {
		const log = quietThen(600, 700);
		for (const floor of [false, true]) {
			const { derived, summary } = today(log, floor);
			expect(derived.regionFatigue.systemic).toBe('high');
			expect(summary.load).toMatchObject({ formBand: 'highRisk', ramp: 'highRisk', ordinary: false });
			expect(summary.systemic.sentence).not.toBe(ORDINARY_WEEK_SENTENCE);
		}
		expect(today(log, true).derived.systemicFloored).toBe(false);
	});

	it('changes nothing for an athlete who trains above the floor', () => {
		const sessions: CardioSessionRow[] = [];
		// Six hours a week at RPE 5 for ten weeks, then a heavy last two days.
		for (let d = 75; d >= 3; d--) if (d % 7 !== 0) sessions.push(run(d, 300));
		sessions.push(run(2, 900), run(1, 900));
		const log = logOf(sessions);
		const [off, on] = [today(log, false), today(log, true)];
		expect(on.derived.regionFatigue).toEqual(off.derived.regionFatigue);
		expect(on.summary.load).toEqual(off.summary.load);
		expect(on.derived.systemicFloored).toBe(false);
	});
});
