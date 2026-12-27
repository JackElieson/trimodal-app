import { describe, expect, it } from 'vitest';
import { classifyGarminActivity } from './activity-types.ts';
import { planImport, type ExistingSpan, type ImportCandidate } from './import-plan.ts';
import {
	chunkDays,
	parseActivity,
	parseActivityTypes,
	parseDailySummaries,
	parseGmt,
	parseHrZones,
	parseHrvSummaries,
	parseSleepSummaries,
	parseVo2Max,
	parseWeights,
	parseActivityRating
} from './parse.ts';

describe('what a Garmin activity type is', () => {
	it('maps the sports the athlete trains', () => {
		expect(classifyGarminActivity('running', null)).toEqual({ kind: 'cardio', sport: 'run', modality: null });
		expect(classifyGarminActivity('cycling', null)).toMatchObject({ sport: 'bike' });
		expect(classifyGarminActivity('lap_swimming', 'swimming')).toMatchObject({ sport: 'swim' });
		expect(classifyGarminActivity('indoor_rowing', 'fitness_equipment')).toMatchObject({ sport: 'row' });
		expect(classifyGarminActivity('rucking', 'hiking')).toMatchObject({ sport: 'ruck' });
	});

	it('lands a child it has never heard of with its family', () => {
		expect(classifyGarminActivity('moonlight_running', 'running')).toMatchObject({ kind: 'cardio', sport: 'run' });
		expect(classifyGarminActivity('gravel_cycling', 'cycling')).toMatchObject({ sport: 'bike' });
		expect(classifyGarminActivity('nordic_walking', 'walking')).toEqual({
			kind: 'cardio',
			sport: 'other',
			modality: 'walk'
		});
	});

	it('costs walking and hiking as walking, not as a run or a ruck', () => {
		for (const key of ['walking', 'casual_walking', 'hiking']) {
			expect(classifyGarminActivity(key, null)).toEqual({ kind: 'cardio', sport: 'other', modality: 'walk' });
		}
	});

	it('never turns lifting into a session of its own', () => {
		expect(classifyGarminActivity('strength_training', 'fitness_equipment')).toEqual({ kind: 'strength' });
	});

	it('skips what is not training, and what it cannot name, and says which', () => {
		for (const key of ['yoga', 'meditation', 'breathwork', 'other', 'multi_sport', 'golf', 'snorkeling']) {
			expect(classifyGarminActivity(key, 'fitness_equipment')).toEqual({ kind: 'skip', reason: 'notTraining' });
		}
		// A fitness_equipment child is not a family: its children share nothing.
		expect(classifyGarminActivity('underwater_basket_weaving', 'fitness_equipment')).toEqual({
			kind: 'skip',
			reason: 'unknownType'
		});
		expect(classifyGarminActivity(null, null)).toEqual({ kind: 'skip', reason: 'unknownType' });
		expect(classifyGarminActivity('RUNNING', null)).toMatchObject({ sport: 'run' });
	});
});

const activity = (over: Record<string, unknown> = {}) => ({
	activityId: 20_000_000_001,
	activityName: 'Morning Run',
	startTimeGMT: '2026-11-20 13:05:09',
	startTimeLocal: '2026-11-20 06:05:09',
	activityType: { typeId: 1, typeKey: 'running', parentTypeId: 17 },
	duration: 1805.4,
	elapsedDuration: 1900,
	movingDuration: 1790,
	distance: 5012.3,
	averageHR: 151,
	maxHR: 172,
	hrTimeInZone_1: 60,
	hrTimeInZone_2: 600,
	hrTimeInZone_3: 900,
	hrTimeInZone_4: 245.4,
	hrTimeInZone_5: 0,
	aerobicTrainingEffect: 3.1,
	activityTrainingLoad: 88.5,
	vO2MaxValue: 52,
	...over
});

describe('reading an activity', () => {
	it('takes the facts and reads the start as GMT', () => {
		const a = parseActivity(activity())!;
		expect(a.activityId).toBe('20000000001');
		expect(a.startMs).toBe(Date.UTC(2026, 10, 20, 13, 5, 9));
		expect(a.typeKey).toBe('running');
		expect(a.timerSec).toBe(1805.4);
		expect(a.elapsedSec).toBe(1900);
		expect(a.distanceMeters).toBe(5012.3);
		expect(a.avgHr).toBe(151);
		expect(a.zoneSec).toEqual([60, 600, 900, 245, 0]);
		expect(a.vo2max).toBe(52);
		expect(a.manual).toBe(false);
	});

	it('drops an entry it cannot place in time', () => {
		expect(parseActivity(activity({ activityId: null }))).toBeNull();
		expect(parseActivity(activity({ startTimeGMT: 'yesterday' }))).toBeNull();
		expect(parseActivity(activity({ duration: 0 }))).toBeNull();
		expect(parseActivity('an activity')).toBeNull();
	});

	it('reads a missing or senseless field as not known, never as zero', () => {
		const a = parseActivity(
			activity({ averageHR: 0, distance: null, hrTimeInZone_1: null, hrTimeInZone_2: 0, hrTimeInZone_3: 0, hrTimeInZone_4: 0, activityType: null, elapsedDuration: undefined })
		)!;
		expect(a.avgHr).toBeNull();
		expect(a.distanceMeters).toBeNull();
		expect(a.zoneSec).toBeNull();
		// All five zones at zero is a reading: the heart rate stayed under zone 1.
		expect(
			parseActivity(activity({ hrTimeInZone_1: 0, hrTimeInZone_2: 0, hrTimeInZone_3: 0, hrTimeInZone_4: 0, hrTimeInZone_5: 0 }))!.zoneSec
		).toEqual([0, 0, 0, 0, 0]);
		expect(a.typeKey).toBeNull();
		expect(a.elapsedSec).toBe(a.timerSec);
	});

	it('never lets the wall-clock length be shorter than the timer, and reads milliseconds as milliseconds', () => {
		expect(parseActivity(activity({ elapsedDuration: 100 }))!.elapsedSec).toBe(1805.4);
		expect(parseActivity(activity({ elapsedDuration: 1_900_000 }))!.elapsedSec).toBe(1900);
	});

	it('accepts the timestamp shapes Garmin uses', () => {
		expect(parseGmt('2026-11-20T13:05:09.0')).toBe(Date.UTC(2026, 10, 20, 13, 5, 9));
		expect(parseGmt('2026-11-20 13:05:09Z')).toBe(Date.UTC(2026, 10, 20, 13, 5, 9));
		expect(parseGmt('20 Nov 2026')).toBeNull();
		expect(parseGmt(1234)).toBeNull();
	});

	it('reads the type tree', () => {
		const types = parseActivityTypes([{ key: 'Trail_Running', parent: 'running' }, { key: 'running' }, 'junk']);
		expect(types.get('trail_running')).toBe('running');
		expect(types.get('running')).toBeNull();
		expect(parseActivityTypes(null).size).toBe(0);
	});
});

describe('reading the daily readings', () => {
	it('reads a day summary, leaving out what was not measured', () => {
		const days = parseDailySummaries({
			data: [
				{
					calendarDate: '2026-11-20',
					heartRate: { restingValue: 51 },
					bodyBattery: { maxValue: 88, minValue: 21 },
					stress: { avgLevel: -1 },
					calories: { burnedResting: 1890, burnedActive: 1060, burnedTotal: 2950 }
				},
				{ calendarDate: 'not a day' }
			]
		});
		expect([...days.keys()]).toEqual(['2026-11-20']);
		expect(days.get('2026-11-20')).toEqual({
			restingHr: 51,
			bodyBatteryHigh: 88,
			bodyBatteryLow: 21,
			stressAvg: null,
			kcalResting: 1890,
			kcalActive: 1060,
			kcalTotal: 2950
		});
	});

	it('reads HRV with the athlete\'s own balanced band', () => {
		const days = parseHrvSummaries({
			hrvSummaries: [
				{ calendarDate: '2026-11-20', lastNightAvg: 48, weeklyAvg: 46, status: 'BALANCED', baseline: { balancedLow: 41, balancedUpper: 55 } }
			]
		});
		expect(days.get('2026-11-20')).toEqual({
			hrvLastNight: 48,
			hrvWeeklyAvg: 46,
			hrvBalancedLow: 41,
			hrvBalancedUpper: 55,
			hrvStatus: 'balanced'
		});
	});

	it('reads sleep, and skips a night with none recorded', () => {
		const days = parseSleepSummaries([
			{ calendarDate: '2026-11-20', sleepTimeSeconds: 25_920, deepSleepSeconds: 4000, remSleepSeconds: 5000, awakeSleepSeconds: 600, sleepScores: { overall: { value: 81 } } },
			{ calendarDate: '2026-11-21', sleepTimeSeconds: 0 }
		]);
		expect(days.size).toBe(1);
		expect(days.get('2026-11-20')).toMatchObject({ sleepSeconds: 25_920, sleepScore: 81 });
	});

	it('reads VO2 max per day, running and cycling apart', () => {
		const days = parseVo2Max([
			{ generic: { calendarDate: '2026-11-20', vo2MaxPreciseValue: 52.3, vo2MaxValue: 52 }, cycling: null },
			{ generic: null, cycling: { calendarDate: '2026-11-20', vo2MaxValue: 49 } }
		]);
		expect(days.get('2026-11-20')).toEqual({ vo2max: 52.3, vo2maxCycling: 49 });
	});

	it('reads the watch\'s heart-rate anchors from its default zones', () => {
		expect(
			parseHrZones([
				{ sport: 'RUNNING', maxHeartRateUsed: 190, restingHeartRateUsed: 50 },
				{ sport: 'DEFAULT', maxHeartRateUsed: 188, restingHeartRateUsed: 52, lactateThresholdHeartRateUsed: 168 }
			])
		).toEqual({ restingHr: 52, maxHr: 188, lactateThresholdHr: 168 });
		expect(parseHrZones([])).toBeNull();
	});

	it('reads weigh-ins in kilograms, whichever unit Garmin sent', () => {
		const at = Date.UTC(2026, 10, 20, 14);
		expect(parseWeights([{ calendarDate: '2026-11-20', weight: 81.4, timestampGMT: at }])[0].weightKg).toBe(81.4);
		expect(parseWeights([{ calendarDate: '2026-11-20', weight: 81_400, timestampGMT: at }])[0].weightKg).toBe(81.4);
		expect(parseWeights([{ calendarDate: '2026-11-20', weight: 3, timestampGMT: at }])).toEqual([]);
	});

	it('cuts a range into pieces Garmin will accept', () => {
		expect(chunkDays(0, 59, 28)).toEqual([
			{ from: 0, to: 27 },
			{ from: 28, to: 55 },
			{ from: 56, to: 59 }
		]);
		expect(chunkDays(5, 5, 28)).toEqual([{ from: 5, to: 5 }]);
		expect(chunkDays(6, 5, 28)).toEqual([]);
	});
});

const HOUR = 3_600_000;
const T = Date.UTC(2026, 10, 20, 12);
const cand = (id: string, startH: number, minutes: number): ImportCandidate => ({
	externalId: id,
	startMs: T + startH * HOUR,
	endMs: T + startH * HOUR + minutes * 60_000,
	durationMin: minutes
});
const span = (id: string, startH: number, minutes: number, over: Partial<ExistingSpan> = {}): ExistingSpan => ({
	sessionId: id,
	startMs: T + startH * HOUR,
	endMs: T + startH * HOUR + minutes * 60_000,
	source: 'manual',
	externalId: null,
	...over
});

describe('deciding which activities become sessions', () => {
	it('imports what is new, oldest first', () => {
		const plan = planImport({ candidates: [cand('b', 5, 30), cand('a', 1, 30)], existing: [], knownIds: new Set(), source: 'garmin' });
		expect(plan.toImport.map((c) => c.externalId)).toEqual(['a', 'b']);
	});

	it('writes nothing the second time', () => {
		const plan = planImport({
			candidates: [cand('a', 1, 30), cand('gone', 3, 30)],
			existing: [span('s1', 1, 30, { source: 'garmin', externalId: 'a' })],
			// A workout the athlete deleted stays deleted.
			knownIds: new Set(['gone']),
			source: 'garmin'
		});
		expect(plan.toImport).toEqual([]);
		expect(plan.alreadyImported).toBe(2);
	});

	it('links an activity to the session already logged for those minutes, whatever its source', () => {
		const plan = planImport({
			candidates: [cand('a', 1, 30)],
			existing: [span('from-health', 1, 31, { source: 'healthkit', externalId: 'HK-UUID' })],
			knownIds: new Set(),
			source: 'garmin'
		});
		expect(plan.toImport).toEqual([]);
		expect(plan.linked).toEqual([{ candidate: cand('a', 1, 30), sessionId: 'from-health' }]);
	});

	it('does not link sessions that only touch', () => {
		const plan = planImport({ candidates: [cand('a', 1, 30)], existing: [span('s', 1.5, 30)], knownIds: new Set(), source: 'garmin' });
		expect(plan.toImport.length).toBe(1);
	});

	it('drops an accidental start, and one of two devices recording the same ride', () => {
		const plan = planImport({
			candidates: [cand('blip', 0, 4), cand('watch', 2, 60), cand('bike-computer', 2.1, 58)],
			existing: [],
			knownIds: new Set(),
			source: 'garmin'
		});
		expect(plan.tooShort.map((c) => c.externalId)).toEqual(['blip']);
		expect(plan.toImport.map((c) => c.externalId)).toEqual(['watch']);
		expect(plan.duplicates).toEqual([{ candidate: cand('bike-computer', 2.1, 58), ofExternalId: 'watch' }]);
	});
});

describe('the rating given on the watch', () => {
	it('reads Garmin\'s 10 to 100 as 1 to 10', () => {
		expect(parseActivityRating({ summaryDTO: { directWorkoutRpe: 30 } })).toEqual({ rpe: 3, feel: null });
		expect(parseActivityRating({ summaryDTO: { directWorkoutRpe: 70, directWorkoutFeel: 75 } })).toEqual({ rpe: 7, feel: 75 });
		expect(parseActivityRating({ summaryDTO: { directWorkoutRpe: 100 } }).rpe).toBe(10);
		expect(parseActivityRating({ summaryDTO: { directWorkoutRpe: 10 } }).rpe).toBe(1);
	});

	it('reads nothing where there is no rating, or one on a scale it does not know', () => {
		expect(parseActivityRating({ summaryDTO: {} })).toEqual({ rpe: null, feel: null });
		expect(parseActivityRating({})).toEqual({ rpe: null, feel: null });
		expect(parseActivityRating(null)).toEqual({ rpe: null, feel: null });
		expect(parseActivityRating({ summaryDTO: { directWorkoutRpe: 0 } }).rpe).toBeNull();
		expect(parseActivityRating({ summaryDTO: { directWorkoutRpe: 7 } }).rpe).toBeNull();
		expect(parseActivityRating({ summaryDTO: { directWorkoutRpe: 250, directWorkoutFeel: -1 } })).toEqual({ rpe: null, feel: null });
		expect(parseActivityRating({ summaryDTO: { directWorkoutRpe: '70' } }).rpe).toBeNull();
	});
});
