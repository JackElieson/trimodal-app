import { describe, expect, it } from 'vitest';
import type { TodayRecovery, TodayWeek } from '../core/today.ts';
import {
	countTicks,
	dayText,
	distanceText,
	durationText,
	effortSourceText,
	loadText,
	minuteTicks,
	monthAxis,
	paceText,
	rangeTicks,
	recoveryParts,
	shareText,
	shortDayText,
	weekParts
} from './format.ts';

const week = (over: Partial<TodayWeek> = {}): TodayWeek => ({
	from: '2026-11-23',
	sports: [],
	lift: { sessions: 0, sets: 0, minutes: 0 },
	minutes: 0,
	usualMinutes: null,
	...over
});
const recovery = (over: Partial<TodayRecovery> = {}): TodayRecovery => ({
	day: '2026-11-26',
	stale: false,
	sleepSeconds: null,
	sleepScore: null,
	hrv: null,
	hrvStatus: null,
	hrvBalancedLow: null,
	hrvBalancedUpper: null,
	restingHr: null,
	restingHrUsual: null,
	...over
});

describe('figures on the Today screen', () => {
	it('writes a length as minutes, then as hours and minutes', () => {
		expect(durationText(45)).toBe('45 min');
		expect(durationText(60)).toBe('1h00');
		expect(durationText(370)).toBe('6h10');
		expect(durationText(432.4)).toBe('7h12');
	});

	it('writes a distance in the athlete\'s units, and a swim in pool units', () => {
		expect(distanceText(24_140, 'metric', 'run')).toBe('24.1 km');
		expect(distanceText(24_140, 'imperial', 'run')).toBe('15.0 mi');
		expect(distanceText(1500, 'metric', 'swim')).toBe('1,500 m');
		expect(distanceText(1371.6, 'imperial', 'swim')).toBe('1,500 yd');
	});

	it('names a day', () => {
		expect(dayText('2026-11-26')).toBe('Thu 26 Nov');
		expect(dayText('2027-01-03')).toBe('Sun 3 Jan');
	});
});

describe('the week line', () => {
	it('gives each sport its distance, lifting its sessions, and the total time last', () => {
		const parts = weekParts(
			week({
				sports: [
					{ sport: 'bike', sessions: 1, minutes: 65, meters: 30_000 },
					{ sport: 'run', sessions: 3, minutes: 124, meters: 24_100 }
				],
				lift: { sessions: 3, sets: 52, minutes: 181 },
				minutes: 370
			}),
			'metric'
		);
		expect(parts).toEqual(['Bike 30.0 km', 'Run 24.1 km', 'Lift 3 sessions', '6h10']);
	});

	it('counts sessions where there is no distance, and says nothing for an empty week', () => {
		expect(weekParts(week({ sports: [{ sport: 'other', sessions: 1, minutes: 30, meters: 0 }], minutes: 30 }), 'metric')).toEqual([
			'Other 1 session',
			'30 min'
		]);
		expect(weekParts(week(), 'metric')).toEqual([]);
	});
});

describe('the recovery line', () => {
	it('shows only what was measured', () => {
		expect(recoveryParts(recovery({ restingHr: 51 }))).toEqual(['Resting HR 51']);
		expect(recoveryParts(recovery())).toEqual([]);
	});

	it('puts each reading beside what it is judged against', () => {
		expect(
			recoveryParts(
				recovery({ sleepSeconds: 25_920, sleepScore: 81, hrv: 48, hrvStatus: 'balanced', restingHr: 51, restingHrUsual: 53 })
			)
		).toEqual(['Sleep 7h12, score 81', 'HRV 48 ms, balanced', 'Resting HR 51 (usual 53)']);
	});
});

describe('the load line', () => {
	it('names the form band, and the ramp only when there is one', () => {
		expect(loadText({ form: -20, formBand: 'highRisk', ramp: 'highRisk' })).toBe(
			'Form -20, deep fatigue · Last 7 days: spiking'
		);
		expect(loadText({ form: 4, formBand: 'fresh', ramp: 'unknown' })).toBe('Form +4, fresh');
	});
});

describe('the load line under the ordinary-week floor', () => {
	it('says why a week above the usual is not being flagged', () => {
		expect(loadText({ form: -32, formBand: 'grey', ramp: 'sweetSpot', ordinary: true })).toBe(
			'Form -32, above your usual but within an ordinary week'
		);
	});

	it('names the bands as before when the floor is not what set them', () => {
		expect(loadText({ form: -32, formBand: 'highRisk', ramp: 'highRisk', ordinary: false })).toBe(
			'Form -32, deep fatigue · Last 7 days: spiking'
		);
		expect(loadText({ form: 4, formBand: 'grey', ramp: 'unknown' })).toBe('Form +4, neutral');
	});
});

describe('what an effort rests on', () => {
	it('has a sentence of its own for lifting counted at a flat effort', () => {
		expect(effortSourceText('assumed', 'strength')).toMatch(/too few of your lifting sessions are rated/);
		expect(effortSourceText('assumed', 'run')).toMatch(/no heart rate or pace/);
		expect(effortSourceText('usual', 'strength')).toBe('Estimated: your usual rating for a lifting session');
		expect(effortSourceText('watch', 'run')).toBe('Your own rating, given on the watch');
	});
});

describe('a pace that is not one', () => {
	it('is left out on foot, and kept in the water and on the bike', () => {
		// 337 m in 52 minutes: the watch counted a few steps.
		expect(paceText(337, 52, 'metric', 'run')).toBeNull();
		// A slow incline walk is still a pace.
		expect(paceText(1603, 30, 'imperial', 'run')).toBe('30:07 /mi');
		expect(paceText(200, 20, 'metric', 'swim')).not.toBeNull();
		expect(paceText(1000, 60, 'metric', 'bike')).not.toBeNull();
	});
});

describe('chart text', () => {
	it('names a week by its first day', () => {
		expect(shortDayText('2026-11-23')).toBe('23 Nov');
		expect(shortDayText('2026-01-05')).toBe('5 Jan');
	});

	it('labels the first week of each month and no other', () => {
		expect(monthAxis(['2026-09-07', '2026-09-14', '2026-09-28', '2026-10-05', '2026-10-26', '2026-11-02', '2026-11-23'])).toEqual([
			'Sep', '', '', 'Oct', '', 'Nov', ''
		]);
		// A chart that opens late in a month does not pretend the month starts there.
		expect(monthAxis(['2026-09-21', '2026-09-28', '2026-10-05'])).toEqual(['', '', 'Oct']);
	});

	it('rules a chart of minutes at round times that reach its tallest week', () => {
		expect(minuteTicks(207).map((t) => t.label)).toEqual(['0 min', '2 h', '4 h']);
		expect(minuteTicks(50).map((t) => t.label)).toEqual(['0 min', '30 min', '1 h']);
		expect(minuteTicks(240).at(-1)!.value).toBe(240);
		expect(minuteTicks(241).at(-1)!.value).toBe(360);
		expect(minuteTicks(0).at(-1)!.value).toBeGreaterThan(0);
		for (const max of [1, 19, 95, 333, 1500, 5000]) expect(minuteTicks(max).at(-1)!.value).toBeGreaterThanOrEqual(max);
	});

	it('rules a chart of counts at whole numbers', () => {
		expect(countTicks(3).map((t) => t.value)).toEqual([0, 2, 4]);
		expect(countTicks(1).map((t) => t.value)).toEqual([0, 1, 2]);
		expect(countTicks(0).map((t) => t.value)).toEqual([0, 1, 2]);
		expect(countTicks(7).map((t) => t.value)).toEqual([0, 5, 10]);
	});

	it('rules a line chart just outside its readings', () => {
		expect(rangeTicks([44.8, 49.3, 47]).map((t) => t.value)).toEqual([44, 50]);
		expect(rangeTicks([45]).map((t) => t.value)).toEqual([45, 46]);
	});

	it('gives a share as a whole percentage, and nothing of nothing', () => {
		expect(shareText(55, 100)).toBe('55%');
		expect(shareText(1, 3)).toBe('33%');
		expect(shareText(0, 0)).toBeNull();
	});
});
